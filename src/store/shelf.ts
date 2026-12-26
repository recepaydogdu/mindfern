import type { Shelf } from "./outbox";
import type { Parcel } from "./sync";

const NAME = "mindfern";
const STORE = "parcels";
/** Sayfa kapanırken IndexedDB'ye yetişmeyenlerin bir sonraki açılışa kadar durduğu yer. */
const LAST = "mindfern-last-";
const LOCK = "mindfern-tab-";
/** Yenilenen sayfanın eskisi bu süre içinde kilidini bırakır. */
const HANDOVER = 1500;

function base(): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const asked = indexedDB.open(NAME, 1);
    asked.onupgradeneeded = () => void asked.result.createObjectStore(STORE, { keyPath: "id" });
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });
}
const finished = (work: IDBTransaction) =>
  new Promise<void>((done, fail) => {
    work.oncomplete = () => done();
    work.onerror = work.onabort = () => fail(work.error);
  });

/** Bu sekmenin adı. Yenilenince eskisinin yazdıkları hemen devralınsın diye oturumda durur. */
export function tabShelf(tab: string): Shelf {
  const before = sessionStorage.getItem("tab");
  sessionStorage.setItem("tab", tab);
  // Kilit sekme kapanana kadar durur; başka sekme bununla kimin hâlâ açık olduğunu anlar.
  const held = new Promise<void>((done) => void navigator.locks.request(LOCK + tab, () => (done(), new Promise(() => {}))));
  let opening: Promise<IDBDatabase> | undefined;
  const open = () => (opening ??= base().catch((error) => ((opening = undefined), Promise.reject(error))));
  let waited = false;

  return {
    async put(parcels) {
      const work = (await open()).transaction(STORE, "readwrite", { durability: "strict" });
      for (const parcel of parcels) work.objectStore(STORE).put(parcel);
      await finished(work);
    },
    putNow(parcels) {
      try {
        for (const parcel of parcels) localStorage.setItem(LAST + parcel.id, JSON.stringify(parcel));
        return true;
      } catch {
        return false;
      }
    },
    drop(ids) {
      for (const id of ids) localStorage.removeItem(LAST + id);
      void open()
        .then((all) => {
          const work = all.transaction(STORE, "readwrite");
          for (const id of ids) work.objectStore(STORE).delete(id);
          return finished(work);
        })
        // Kalan kopya yeniden gönderilir; sunucu aynı kaydı ikinci kez yazmaz.
        .catch(() => {});
    },
    async left() {
      await held;
      if (before && !waited) {
        waited = true;
        const patience = AbortSignal.timeout(HANDOVER);
        await navigator.locks.request(LOCK + before, { signal: patience }, () => {}).catch(() => {});
      }
      const found = new Map<string, Parcel>();
      const asked = (await open()).transaction(STORE).objectStore(STORE).getAll() as IDBRequest<Parcel[]>;
      await finished(asked.transaction!);
      const last = Object.keys(localStorage).filter((key) => key.startsWith(LAST));
      for (const parcel of [...asked.result, ...last.map((key) => JSON.parse(localStorage.getItem(key)!) as Parcel)]) if (parcel.v >= (found.get(parcel.id)?.v ?? 0)) found.set(parcel.id, parcel);
      const { held: taken = [] } = await navigator.locks.query();
      const alive = new Set(taken.map(({ name }) => name));
      return [...found.values()].filter((parcel) => !alive.has(LOCK + parcel.tab)).sort((a, b) => a.at - b.at);
    },
  };
}
