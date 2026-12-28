import { compose, decode, type Parts } from "./text";

/*
 * Telefondan gönderilen yazının, kişi "Kaydet" ya da "Vazgeç" diyene kadar beklediği yer. Yalnız bu tarayıcıdadır
 * (IndexedDB); sunucuya gitmez. Android'de yazıyı `server/sw.js` koyar, iPhone'da adresin `#` sonrasından `arrive` alır.
 *
 * Hiçbir yazı kendiliğinden kaydolmaz: `/gonder#…` bağlantısını herhangi bir site de açtırabilir.
 */

/** `server/sw.js` de bu adlarla yazar. */
const NAME = "mindfern-gonder";
const STORE = "shares";
export const PLACE = /^\/gonder\/?$/;
const HOUR = 60 * 60 * 1000;
/** Kimin olduğu bilinmeyen (girişten önce gelen) yazı daha kısa bekler: ilk giren hesaba sorulur. */
export const AGE = { nobody: HOUR, known: 24 * HOUR };
/** En çok bu kadar yazı bekler; fazlasında en eskisi düşer. */
export const MOST = 20;

/** Bekleyen kayıt. `id`, kaydedilince satırın kimliği olur: iki sekmede de kaydedilse tek satır çıkar. */
interface Kept extends Parts {
  id: string;
  at: number;
  who?: string;
}
export interface Share {
  id: string;
  text: string;
  /** Çok uzundu, başı alındı. */
  cut: boolean;
}

export class Shares {
  /** Bu açılış bir paylaşma için miydi? Yazı gelmediyse bu da söylenir. */
  arrived = false;
  /** Tarayıcı saklama yeri vermezse yazılar yalnız bu sekmede durur. */
  private readonly here = new Map<string, Kept>();
  private lane: Promise<unknown> = Promise.resolve();
  private channel: BroadcastChannel | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly who: () => string | undefined,
    private readonly now: () => number = Date.now,
  ) {}

  /** Sayfa açılırken, başka her şeyden önce: yazı adresten alınır ve adres hemen temizlenir. */
  arrive() {
    if (!PLACE.test(location.pathname)) return;
    this.arrived = true;
    const text = decode(location.hash.slice(1));
    // Yazı ne adres çubuğunda ne de "geri"de kalır.
    window.history.replaceState(null, "", "/");
    if (text.trim()) void this.put({ text });
  }
  put(parts: Parts): Promise<void> {
    const kept: Kept = { id: crypto.randomUUID(), at: this.now(), ...parts };
    return this.queue(() => this.run("readwrite", (store) => void store.put(kept)).then(() => {}, () => void this.here.set(kept.id, kept)));
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lane.then(work, work);
    this.lane = next.catch(() => {});
    return next;
  }
  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const base = await new Promise<IDBDatabase>((done, fail) => {
      const asked = indexedDB.open(NAME, 1);
      asked.onupgradeneeded = () => void asked.result.createObjectStore(STORE, { keyPath: "id" });
      asked.onsuccess = () => done(asked.result);
      asked.onerror = () => fail(asked.error);
    });
    try {
      return await new Promise((done, fail) => {
        const now = base.transaction(STORE, mode);
        const asked = work(now.objectStore(STORE));
        now.oncomplete = () => done(asked?.result);
        now.onerror = now.onabort = () => fail(now.error);
      });
    } finally {
      base.close();
    }
  }
  private async remove(ids: string[]) {
    for (const id of ids) this.here.delete(id);
    if (ids.length) await this.run("readwrite", (store) => ids.forEach((id) => void store.delete(id))).catch(() => {});
  }
  /** Süresi geçmemiş hepsi, eskisi başta. Süresi geçenler, fazlası ve aynı yazının sonradan gelenleri silinir. */
  private async all(): Promise<Kept[]> {
    const found = [...((await this.run<Kept[]>("readonly", (store) => store.getAll()).catch(() => undefined)) ?? []), ...this.here.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const seen = new Set<string>();
    const live = found.filter((each) => {
      const age = Math.abs(this.now() - each.at);
      const { text } = compose(each);
      const key = JSON.stringify([each.who ?? null, text]);
      if (!text || age > (each.who === undefined ? AGE.nobody : AGE.known) || seen.has(key)) return false;
      return seen.add(key);
    });
    const kept = live.slice(-MOST);
    await this.remove(found.filter((each) => !kept.includes(each)).map(({ id }) => id));
    return kept;
  }

  /** Sahibi bilinmeyenler artık bu hesabındır; sonradan başka hesap girerse ona gösterilmez. */
  claim(who: string): Promise<void> {
    return this.queue(async () => {
      for (const each of await this.all()) {
        if (each.who !== undefined) continue;
        each.who = who;
        if (!this.here.has(each.id)) await this.run("readwrite", (store) => void store.put(each)).catch(() => {});
      }
    });
  }
  /** Bu hesaba sorulacaklar, eskisi başta. */
  async waiting(): Promise<Share[]> {
    const who = this.who();
    if (who === undefined) return [];
    await this.claim(who);
    return this.queue(async () => (await this.all()).filter((each) => each.who === who).map((each) => ({ id: each.id, ...compose(each) })));
  }
  /** Girişten önce: bu cihazda bekleyen bir yazı var mı? */
  any = (): Promise<boolean> => this.queue(async () => (await this.all()).length > 0);
  /** Kaydedildi ya da vazgeçildi; öbür sekmelerdeki kutu da kapanır. */
  async drop(id: string) {
    await this.queue(() => this.remove([id]));
    this.tell();
  }
  /** Çıkışta ve hesap silinince: bu cihazda bekleyen hiçbir yazı kalmaz. */
  async erase() {
    await this.queue(async () => {
      this.here.clear();
      await this.run("readwrite", (store) => void store.clear()).catch(() => {});
    });
    this.tell();
  }

  private tell() {
    for (const run of this.listeners) run();
    this.connected()?.postMessage("changed");
  }
  private connected() {
    if (!this.channel && globalThis.BroadcastChannel) {
      this.channel = new BroadcastChannel(NAME);
      this.channel.onmessage = () => {
        for (const run of this.listeners) run();
      };
    }
    return this.channel;
  }
  /** Bekleyenler değişince: bu sekmede ya da başka sekmede. */
  subscribe(run: () => void) {
    this.connected();
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  }
}
