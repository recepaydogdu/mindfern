import type { Shelf } from "./outbox";
import type { Parcel } from "./sync";
import type { FileShelf } from "./uploads";

const NAME = "mindfern";
const STORE = "parcels";
/** Sayfa kapanırken IndexedDB'ye yetişmeyenlerin bir sonraki açılışa kadar durduğu yer. */
const LAST = "mindfern-last-";
/** Kapanırken parçalara bölünmüş kaydın eskisi; silinmeye yetişilmediyse okunmaz. İçinde yalnız kaydın kimliği vardır. */
const GONE = "mindfern-gone-";
const LOCK = "mindfern-tab-";
/** Yenilenen sayfanın eskisi bu süre içinde kilidini bırakır. */
const HANDOVER = 1500;

/** Dosyalar ayrı veritabanında: aynısına eklenseydi eski sürümle açık kalmış bir sekme yenisini kilitlerdi. */
const FILES = "mindfern-files";

function base(name = NAME, store = STORE, key = "id"): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const asked = indexedDB.open(name, 1);
    asked.onupgradeneeded = () => void asked.result.createObjectStore(store, { keyPath: key });
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => fail(asked.error);
  });
}
const finished = (work: IDBTransaction) =>
  new Promise<void>((done, fail) => {
    work.oncomplete = () => done();
    work.onerror = work.onabort = () => fail(work.error);
  });

/** Açık sekmelerin adları. */
async function aliveTabs(): Promise<Set<string>> {
  const { held = [] } = await navigator.locks.query();
  return new Set(held.flatMap(({ name }) => (name?.startsWith(LOCK) ? [name.slice(LOCK.length)] : [])));
}

/** Silinen hesabın bu tarayıcıda bekleyen yazılarını ve dosyalarını siler. Başka hesabınkine dokunmaz. */
export async function forget(who: string) {
  for (const key of Object.keys(localStorage)) if (key.startsWith(LAST) && (JSON.parse(localStorage.getItem(key)!) as Parcel).who === who) localStorage.removeItem(key);
  for (const [name, store, key] of [[NAME, STORE, "id"], [FILES, FILES, "key"]] as const) {
    const all = await base(name, store, key);
    const work = all.transaction(store, "readwrite");
    const place = work.objectStore(store);
    const asked = place.getAll() as IDBRequest<{ who?: string; id: string; key: string }[]>;
    asked.onsuccess = () => {
      for (const each of asked.result) if (each.who === who) place.delete(each[key]);
    };
    await finished(work);
    all.close();
  }
}

/** Eklenen dosyaların, sunucuya ulaşana kadar durduğu yer. */
export function fileShelf(): FileShelf {
  let opening: Promise<IDBDatabase> | undefined;
  const open = () => (opening ??= base(FILES, FILES, "key").catch((error) => ((opening = undefined), Promise.reject(error))));
  return {
    async put(file) {
      const work = (await open()).transaction(FILES, "readwrite", { durability: "strict" });
      work.objectStore(FILES).put(file);
      await finished(work);
    },
    async all() {
      const work = (await open()).transaction(FILES);
      const asked = work.objectStore(FILES).getAll();
      await finished(work);
      return asked.result;
    },
    async drop(keys) {
      if (!keys.length) return;
      const work = (await open()).transaction(FILES, "readwrite");
      for (const key of keys) work.objectStore(FILES).delete(key);
      await finished(work);
    },
    tabs: aliveTabs,
  };
}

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
    async put(parcels, gone = []) {
      const work = (await open()).transaction(STORE, "readwrite", { durability: "strict" });
      for (const parcel of parcels) work.objectStore(STORE).put(parcel);
      for (const id of gone) work.objectStore(STORE).delete(id);
      await finished(work);
      for (const id of gone) localStorage.removeItem(LAST + id), localStorage.removeItem(GONE + id);
    },
    putNow(parcels, gone = []) {
      try {
        for (const parcel of parcels) localStorage.setItem(LAST + parcel.id, JSON.stringify(parcel));
        for (const id of gone) localStorage.setItem(GONE + id, "");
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
    async left(all = false) {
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
      const gone = Object.keys(localStorage).flatMap((key) => (key.startsWith(GONE) ? [key.slice(GONE.length)] : []));
      for (const id of gone) found.delete(id);
      if (gone.length) await this.put([], gone).catch(() => {});
      const alive = all ? new Set<string>() : await aliveTabs();
      return [...found.values()].filter((parcel) => !alive.has(parcel.tab)).sort((a, b) => a.at - b.at);
    },
  };
}
