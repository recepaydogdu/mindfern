import type { Json, Page, SpaceList } from "./types";

/*
 * Notların bu cihazdaki okunur kopyası (IndexedDB). İnternet yokken uygulama bununla açılır; internet varken okunan her
 * şey yine sunucudan gelir. Gönderilmemiş yazılar burada değil `shelf.ts`tedir: bu kopya silinse de hiçbir yazı kaybolmaz.
 * Aynı anda yalnız bir hesabın kopyası durur; çıkışta ve başka hesapla girilince bütünü silinir.
 */

const NAME = "mindfern-copy";
/** Kayıtların kendisi ve boyu, yaşı. Yer açarken yazıların okunması gerekmesin diye ayrı durur. */
const KEPT = "kept";
const ABOUT = "about";
/** Oturum da bu kadar süre kullanılmazsa kapanır (`server/src/sessions.ts`). */
const DAY = 24 * 60 * 60 * 1000;
export const COPY_AGE = 30 * DAY;
/** En çok bu kadar yazı tutulur; dolunca en uzun süredir bakılmayan düşer. */
export const COPY_LIMIT = { count: 500, size: 40 * 1024 * 1024 };

/** Kopyanın sahibi. Yalnız sunucu oturumu doğrulayınca yazılır. */
export interface Owner {
  who: string;
  email: string | null;
  /** Oturumun son doğrulandığı an. */
  seen: number;
  /** Son açılan alan. */
  space?: string;
}
export interface KeptSpace {
  pages: Page[];
  settings: Record<string, Json>;
  rev: number;
  at: number;
}
interface About {
  key: string;
  at: number;
  size: number;
  /** Sunucudaki numarası; eskisi yenisinin üstüne yazılmaz. */
  rev: number;
  /** Sayfanın kopyalandığı andaki `edited_at`i; sayfanınki bundan başkaysa kopya eskimiştir. */
  stamp: number;
}
const OWNER = "owner";
const LIST = "spaces";
const snapshotOf = (space: string) => `snapshot ${space}`;
/** Yeri dolunca düşebilenler: sayfa yazıları, kenar notları, listeler. */
const isLoose = (key: string) => key !== OWNER && key !== LIST && !key.startsWith("snapshot ");
export const contentKey = (space: string, page: string) => `content ${space} ${page}`;

/** Yer açmak için silinecekler, en eskisi başta. */
export function overflow(all: readonly Pick<About, "key" | "at" | "size">[], limit = COPY_LIMIT): string[] {
  const loose = all.filter(({ key }) => isLoose(key)).sort((a, b) => a.at - b.at);
  let [count, size] = [loose.length, loose.reduce((sum, each) => sum + each.size, 0)];
  const out: string[] = [];
  for (const each of loose) {
    if (count <= limit.count && size <= limit.size) break;
    out.push(each.key);
    count--;
    size -= each.size;
  }
  return out;
}
/** Artık olmayan alanların ve kalıcı silinen sayfaların kopyaları. `pages` verilmezse yalnız alanlara bakılır. */
export function orphans(keys: readonly string[], spaces: ReadonlySet<string>, inside?: { space: string; pages: ReadonlySet<string> }): string[] {
  return keys.filter((key) => {
    if (key === OWNER || key === LIST) return false;
    const [, space, page] = key.split(" ");
    return !spaces.has(space!) || (inside !== undefined && page !== undefined && inside.space === space && !inside.pages.has(page));
  });
}

export class Copy {
  private opening: Promise<IDBDatabase> | undefined;
  private who = "";
  /** Tarayıcı yer vermiyor ya da saklamıyor; uygulama kopyasız sürer. */
  private broken = false;

  private open(): Promise<IDBDatabase> {
    return (this.opening ??= new Promise<IDBDatabase>((done, fail) => {
      const asked = indexedDB.open(NAME, 1);
      asked.onupgradeneeded = () => {
        for (const store of [KEPT, ABOUT]) asked.result.createObjectStore(store, { keyPath: "key" });
      };
      asked.onsuccess = () => done(asked.result);
      asked.onerror = () => fail(asked.error);
    }).catch((error) => {
      this.opening = undefined;
      throw error;
    }));
  }
  private async run<T>(mode: IDBTransactionMode, work: (kept: IDBObjectStore, about: IDBObjectStore) => (() => T) | void): Promise<T | undefined> {
    const base = await this.open();
    return new Promise((done, fail) => {
      const now = base.transaction([KEPT, ABOUT], mode);
      const answer = work(now.objectStore(KEPT), now.objectStore(ABOUT));
      now.oncomplete = () => done(answer?.());
      now.onerror = now.onabort = () => fail(now.error);
    });
  }

  /** Bu tarayıcıda kimin kopyası var? */
  async owner(): Promise<Owner | undefined> {
    if (!globalThis.indexedDB) return undefined;
    return this.run<Owner | undefined>("readonly", (kept) => {
      const asked = kept.get(OWNER) as IDBRequest<{ value: Owner } | undefined>;
      return () => asked.result?.value;
    }).catch(() => undefined);
  }
  /** Oturum doğrulandı. Başka hesaptan kalan her şey silinir. */
  async enter(owner: Owner) {
    if (!globalThis.indexedDB) return void (this.broken = true);
    this.who = owner.who;
    await this.run("readwrite", (kept, about) => {
      const asked = kept.get(OWNER) as IDBRequest<{ value: Owner } | undefined>;
      asked.onsuccess = () => {
        const old = asked.result?.value;
        if (old && old.who !== owner.who) kept.clear(), about.clear();
        kept.put({ key: OWNER, value: { ...(old?.who === owner.who && old), ...owner } });
      };
    }).catch((error) => this.fail(error));
  }
  /** Kopya internetsiz açıldı; sahibi değişmez. */
  resume({ who }: Owner) {
    this.who = who;
  }
  private fail(error: unknown) {
    this.broken = true;
    console.error("Cihazdaki kopya yazılamadı", (error as Error | null)?.name);
  }

  /** Saklar. Hesaptan arada çıkıldıysa hiçbir şey yazmaz: silinen kopya, geç kalan bir sekmeden geri gelmesin. */
  async put(key: string, value: unknown, { rev = 0, stamp = 0 } = {}): Promise<void> {
    if (this.broken || !this.who) return;
    const who = this.who;
    const size = JSON.stringify(value)?.length ?? 0;
    const write = () =>
      this.run("readwrite", (kept, about) => {
        const owner = kept.get(OWNER) as IDBRequest<{ value: Owner } | undefined>;
        owner.onsuccess = () => {
          if (owner.result?.value.who !== who) return;
          const old = about.get(key) as IDBRequest<About | undefined>;
          old.onsuccess = () => {
            if ((old.result?.rev ?? 0) > rev) return;
            kept.put({ key, value });
            about.put({ key, at: Date.now(), size, rev, stamp } satisfies About);
          };
        };
      });
    try {
      await write();
    } catch {
      // Yer kalmamış olabilir: eskilerin yarısı bırakılır, bir kez daha denenir.
      await this.makeRoom()
        .then(write)
        .catch((error) => this.fail(error));
    }
  }
  async get<T>(key: string): Promise<T | undefined> {
    if (!this.who) return undefined;
    const who = this.who;
    return this.run<T | undefined>("readonly", (kept) => {
      const [owner, asked] = [kept.get(OWNER) as IDBRequest<{ value: Owner } | undefined>, kept.get(key) as IDBRequest<{ value: T } | undefined>];
      return () => (owner.result?.value.who === who ? asked.result?.value : undefined);
    }).catch(() => undefined);
  }
  private async drop(pick: (all: About[]) => string[]) {
    await this.run("readwrite", (kept, about) => {
      const asked = about.getAll() as IDBRequest<About[]>;
      asked.onsuccess = () => {
        for (const key of pick(asked.result)) kept.delete(key), about.delete(key);
      };
    });
  }
  /** Yarısını bırakır. Gönderilmemiş yazı saklanamayınca da çağrılır: yazılan, kopyadan önce gelir. */
  makeRoom = () => this.drop((all) => overflow(all, { count: Math.floor(all.length / 2), size: Math.floor(all.reduce((sum, { size }) => sum + size, 0) / 2) }));

  /** Alanın sayfaları ve ayarları, sunucunun bildiği hâliyle. Kalıcı silinen sayfaların yazıları da bırakılır. */
  async putSpace(space: string, { pages, settings, rev }: Omit<KeptSpace, "at">) {
    await this.put(snapshotOf(space), { pages, settings, rev, at: Date.now() } satisfies KeptSpace, { rev });
    const alive = new Set(pages.map(({ id }) => id));
    await this.drop((all) => {
      const keys = all.map(({ key }) => key);
      const gone = new Set(orphans(keys, new Set(keys.map((key) => key.split(" ")[1]!)), { space, pages: alive }));
      return [...gone, ...overflow(all.filter(({ key }) => !gone.has(key)))];
    }).catch(() => {});
  }
  space = (space: string) => this.get<KeptSpace>(snapshotOf(space));
  /** Alanların listesi; silinmiş alanların kopyaları bırakılır. */
  async putSpaces(list: SpaceList) {
    await this.put(LIST, list);
    const alive = new Set(list.list.map(({ id }) => id));
    await this.drop((all) => orphans(all.map(({ key }) => key), alive)).catch(() => {});
  }
  spaces = () => this.get<SpaceList>(LIST);
  /** Saklanan yazıların damgaları; `prefix`ten sonraki adlarıyla. */
  async stamps(prefix: string): Promise<Map<string, number>> {
    const all = await this.run<About[]>("readonly", (_, about) => {
      const asked = about.getAll() as IDBRequest<About[]>;
      return () => asked.result;
    }).catch(() => undefined);
    return new Map((all ?? []).flatMap(({ key, stamp }) => (key.startsWith(prefix) ? [[key.slice(prefix.length), stamp] as const] : [])));
  }

  /**
   * Bu cihazdaki kopyanın bütünü. Bundan sonra bu sekme de bir şey yazmaz. `who` verilirse yalnız onunki silinir:
   * eski hesapla açık kalmış sekme, sonradan girenin kopyasına dokunmasın.
   */
  async erase(who?: string) {
    this.who = "";
    if (!globalThis.indexedDB) return;
    await this.run("readwrite", (kept, about) => {
      const asked = kept.get(OWNER) as IDBRequest<{ value: Owner } | undefined>;
      asked.onsuccess = () => {
        if (who !== undefined && asked.result && asked.result.value.who !== who) return;
        kept.clear();
        about.clear();
      };
    }).catch((error) => console.error("Cihazdaki kopya silinemedi", (error as Error | null)?.name));
  }
}
