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
const PLACE = /^\/gonder(?:\/(uzun|yogun|dolu))?\/?$/;
/** Paylaşılan yazı neden kutuda değil? Sunucu ve `sw.js` bunu adresle söyler. */
export type News = "empty" | "long" | "busy" | "full";
const SAID: Record<string, News> = { uzun: "long", yogun: "busy", dolu: "full" };
const HOUR = 60 * 60 * 1000;
/** Kimin olduğu bilinmeyen (girişten önce gelen) yazı daha kısa bekler: ilk giren hesaba sorulur. */
export const AGE = { nobody: HOUR, known: 24 * HOUR };
/**
 * Oturumun bittiği bir istek reddedilince anlaşıldıysa bundan yenisi yutulmaz: kişi oturumunun dolduğunu bilmeden az
 * önce paylaşmıştır ve giriş ekranına bu yüzden gelir.
 */
export const FRESH = 10 * 60 * 1000;
/** Bir hesap için en çok bu kadar yazı bekler. Dolunca yenisi alınmaz: başka bir site bekleyenleri taşırıp düşüremesin. */
export const MOST = 20;

/** Bekleyen kayıt. `id`, kaydedilince satırın kimliği olur: iki sekmede de kaydedilse tek satır çıkar. */
interface Kept extends Parts {
  id: string;
  at: number;
  who?: string;
  /** Kutuda düzeltilmiş hâli. */
  draft?: string;
  /** Paylaşıldıktan sonra oturum bitti: girişten önce gelmiş gibi kısa bekler, yine yalnız bu hesaba sorulur. */
  out?: true;
}
const lifeOf = ({ who, out }: Kept) => (who === undefined || out ? AGE.nobody : AGE.known);
export interface Share {
  id: string;
  text: string;
  /** Çok uzundu, başı alındı. */
  cut: boolean;
}

export class Shares {
  /** Bu açılışta alınamayan yazı için kişiye söylenecek. */
  news: News | undefined;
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
    const place = PLACE.exec(location.pathname);
    if (!place) return;
    const text = decode(location.hash.slice(1));
    // Yazı ne adres çubuğunda ne de "geri"de kalır.
    window.history.replaceState(null, "", "/");
    if (place[1]) this.news = SAID[place[1]];
    else if (text.trim()) void this.put({ text });
    // `sw.js` yazıyı çoktan koyduysa bekleyen vardır, bu söylenmez.
    else this.news = "empty";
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
  /** Süresi geçmemiş hepsi, eskisi başta. Süresi geçenler, sığmayanlar ve aynı yazının sonradan gelenleri silinir. */
  private async all(): Promise<Kept[]> {
    const found = [...((await this.run<Kept[]>("readonly", (store) => store.getAll()).catch(() => undefined)) ?? []), ...this.here.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const seen = new Set<string>();
    const counts = new Map<string | undefined, number>();
    const kept = found.filter((each) => {
      const age = Math.abs(this.now() - each.at);
      const { text } = compose(each);
      const key = JSON.stringify([each.who ?? null, text]);
      if (!text || age > lifeOf(each) || seen.has(key)) return false;
      seen.add(key);
      const count = (counts.get(each.who) ?? 0) + 1;
      if (count > MOST) return void (this.news = "full");
      return counts.set(each.who, count);
    });
    await this.remove(found.filter((each) => !kept.includes(each)).map(({ id }) => id));
    return kept;
  }

  /** Sahibi bilinmeyenler artık bu hesabındır; sonradan başka hesap girerse ona gösterilmez. */
  claim(who: string): Promise<void> {
    return this.queue(async () => {
      for (const each of await this.all()) {
        if (each.who !== undefined) continue;
        each.who = who;
        await this.keep(each);
      }
      // Sahipsizler bu hesabınkilere eklenince sınır aşılmış olabilir.
      await this.all();
    });
  }
  private async keep(each: Kept) {
    if (!this.here.has(each.id)) await this.run("readwrite", (store) => void store.put(each)).catch(() => {});
  }
  /** Bu hesaba sorulacaklar, eskisi başta. */
  async waiting(): Promise<Share[]> {
    const who = this.who();
    if (who === undefined) return [];
    await this.claim(who);
    return this.queue(async () => (await this.all()).filter((each) => each.who === who).map((each) => ({ id: each.id, ...compose(each), ...(each.draft?.trim() && { text: each.draft }) })));
  }
  /** Kutudaki düzeltmeyi saklar. Yazı öbür sekmede yanıtlandıysa geri getirmez, `false` verir. */
  draft(id: string, text: string): Promise<boolean> {
    return this.queue(async () => {
      const found = (await this.all()).find((each) => each.id === id);
      if (found) await this.keep(Object.assign(found, { draft: text }));
      return !!found;
    });
  }
  /** Girişten önce: bekleyenlerin en erken ne zaman silineceği; `known` yalnız sahibine, `nobody` ilk girene sorulur. */
  kept = (): Promise<{ known?: number; nobody?: number }> =>
    this.queue(async () => {
      const until: { known?: number; nobody?: number } = {};
      for (const each of await this.all()) {
        const whose = each.who === undefined ? "nobody" : "known";
        until[whose] = Math.min(until[whose] ?? Infinity, each.at + lifeOf(each));
      }
      return until;
    });
  any = async (): Promise<boolean> => Object.keys(await this.kept()).length > 0;
  /**
   * Bu hesabın oturumu kapandı. Başka yerden çıkıldığı sunucudan duyulduysa (`told`) hepsi silinir. Yalnız istek
   * reddedildiyse süresi dolmuş da olabilir: `FRESH`ten yenisi kalır, ama artık en çok bir saat.
   */
  async leave(who: string, told: boolean) {
    await this.queue(async () => {
      const mine = (await this.all()).filter((each) => each.who === who);
      const stays = (each: Kept) => !told && this.now() - each.at <= FRESH;
      await this.remove(mine.filter((each) => !stays(each)).map(({ id }) => id));
      for (const each of mine.filter(stays)) await this.keep(Object.assign(each, { out: true as const }));
    });
    this.tell();
  }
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
