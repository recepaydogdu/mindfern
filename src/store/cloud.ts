import { same } from "./merge";
import type { Followed, News, SentOp, Sync } from "./sync";
import type { Json, Note, Op, Page, Snapshot } from "./types";

/*
 * Mac uygulamasında arayüzle eşitleme arasındaki katman. Eşitlemeyi Rust yapar ve doğrudan diske yazar;
 * burada iki iş vardır: yazılanlara "neyin üstüne yazdığım" bilgisini eklemek ve web'den gelenleri,
 * o sırada yazılanı ezmeden ekrana almak.
 */

/** Rust'un turdan sonra söylediği; yalnız kimlikler. */
export interface CloudNews {
  pages: string[];
  contents: string[];
  /** Kenar notları değişen sayfalar. */
  comments: string[];
  settings: string[];
  erased: string[];
  conflicts: string[];
  revived: string[];
  moved: string[];
}
export interface Fresh {
  pages: Page[];
  settings: Record<string, Json>;
  comments: Note[];
}
export interface CloudIo {
  /** Diskteki son hâller. İstenip de dönmeyen silinmiştir. */
  fresh(space: string, ask: { pages: string[]; settings: string[]; comments: string[] }): Promise<Fresh>;
  /** İçerik, web'den en son alınan hâlinin numarası ve o numarayı veren web defterinin kimliği. */
  seen(id: string): Promise<[Json, number, string]>;
}

const RETRY = 2000;
type Fields = Record<string, unknown>;
const keyOf = (table: string, id: string) => `${table} ${id}`;
const KINDS = ["pages", "contents", "comments", "settings", "conflicts", "revived"] as const;
type Waiting = Record<(typeof KINDS)[number], Set<string>>;
const nothing = () => Object.fromEntries(KINDS.map((kind) => [kind, new Set<string>()])) as Waiting;

export class CloudSync implements Sync {
  readonly state = "ok" as const;
  private space = "";
  /** Bağlı alanlar. Rust daha söylemediyse hepsi bağlı sayılır: fazladan bilgi zararsızdır, eksiği yazı ezdirebilir. */
  private links: readonly string[] | undefined;
  /** Ekranın bildiği son kayıtlar; üstüne yazılırken `was` buradan gelir. */
  private readonly known = new Map<string, Fields>();
  /**
   * Okunan yazıların numaraları; üstüne yazılırken `base` buradan gelir. Numara yalnız onu veren defterde geçerlidir:
   * alan ayrılıp yeniden bağlanınca numaralar baştan başlar, eskisi yeni defterde "gördüm" demek olurdu.
   */
  private readonly bases = new Map<string, { base: number; born: string }>();
  /** Kayda en son hangi sırada yazıldı? Okuma sürerken yazılan ekranda kalsın diye. */
  private readonly writes = new Map<string, number>();
  private turn = 0;
  private waiting = nothing();
  /** Bekleyenlerin alanı. Haber, o alanın notlarından önce de gelebilir. */
  private heard = "";
  /** Süren okumalar; aynı yazıyı iki kez okuyup numarasını ekrandakinin önüne geçirmesin. */
  private readonly reading = new Map<string, Promise<Json>>();
  private notes: Followed | undefined;
  private pumping = false;

  constructor(private readonly io: CloudIo) {}

  subscribe = () => () => {};
  retry() {}

  start({ pages, settings, space }: Snapshot) {
    this.space = space ?? "";
    this.known.clear();
    this.bases.clear();
    this.reading.clear();
    for (const page of pages) this.known.set(keyOf("pages", page.id), page as unknown as Fields);
    for (const [id, value] of Object.entries(settings)) this.known.set(keyOf("settings", id), { value });
    void this.pump();
  }
  setLinked(ids: readonly string[]) {
    this.links = ids;
  }
  private get linked() {
    return this.links?.includes(this.space) ?? true;
  }

  // ——— Yazılanlar ———

  /** Diske yazılacak işlemler. Yazılınca `done` çağrılır. */
  prepare(ops: Op[]): { ops: SentOp[]; done: () => void } {
    const now = new Map<string, Fields>();
    const sent = ops.map((op): SentOp => {
      this.turn++;
      if (op.op === "content") {
        this.writes.set(keyOf("contents", op.id), this.turn);
        this.writes.set(keyOf("pages", op.id), this.turn);
        const seen = this.bases.get(op.id);
        return this.linked || seen?.base ? { ...op, ...(seen ?? { base: 0, born: "" }) } : op;
      }
      if (op.op !== "put") {
        if (op.op === "erase") for (const id of op.ids) this.writes.set(op.table === "comments" ? "comments" : keyOf(op.table, id), this.turn);
        return op;
      }
      const key = keyOf(op.table, op.id);
      this.writes.set(op.table === "comments" ? "comments" : key, this.turn);
      if (op.table !== "pages" && op.table !== "settings" && op.table !== "comments") return op;
      const before = now.get(key) ?? this.known.get(key);
      now.set(key, { ...before, ...op.set });
      if (!this.linked || (!before && op.table !== "settings")) return op;
      // Bu oturumda açılan sayfanın yalnız yazılmış alanları bilinir; bilinmeyene "boştu" denmez.
      const names = Object.keys(op.set).filter((name) => op.table === "settings" || name in before!);
      return names.length ? { ...op, was: Object.fromEntries(names.map((name) => [name, (before?.[name] ?? null) as Json])) } : op;
    });
    return {
      ops: sent,
      done: () => {
        for (const [key, fields] of now) this.known.set(key, fields);
        for (const op of ops) if (op.op === "erase") for (const id of op.ids) this.known.delete(keyOf(op.table, id));
      },
    };
  }

  content(id: string): Promise<Json> {
    const now = this.reading.get(id);
    if (now) return now;
    const { reading } = this;
    const read: Promise<Json> = this.io.seen(id).then(([content, base, born]) => {
      if (reading.get(id) === read) this.bases.set(id, { base, born });
      return content;
    });
    reading.set(id, read);
    const end = () => void (reading.get(id) === read && reading.delete(id));
    read.then(end, end);
    return read;
  }
  /** Okunan kenar notları; üstüne yazılırken `was` buradan gelir. */
  readNotes(notes: Note[]) {
    for (const note of notes) this.known.set(keyOf("comments", note.id), note as unknown as Fields);
  }
  forget(id: string) {
    this.bases.delete(id);
  }

  // ——— Web'den gelenler ———

  follow(notes: Followed) {
    this.notes = notes;
    void this.pump();
    return () => void (this.notes === notes && (this.notes = undefined));
  }

  hear(space: string, news: CloudNews) {
    // Yalnız açık alanın haberi gelir. Alan değişirken yenisinin haberi, notlarından önce gelebilir.
    if (space !== this.heard) this.waiting = nothing();
    this.heard = space;
    const add = (to: Set<string>, ids: string[] = []) => ids.forEach((id) => to.add(id));
    const { waiting } = this;
    for (const ids of [news.pages, news.contents, news.erased, news.revived, news.moved]) add(waiting.pages, ids);
    add(waiting.contents, news.contents);
    add(waiting.comments, news.comments);
    add(waiting.settings, news.settings);
    add(waiting.conflicts, news.conflicts);
    add(waiting.revived, news.revived);
    void this.pump();
  }

  private isWritten = (key: string, since: number) => (this.writes.get(key) ?? 0) > since;
  get taking() {
    return this.pumping;
  }
  private get isIdle() {
    return KINDS.every((kind) => !this.waiting[kind].size);
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.notes && this.heard === this.space && !this.isIdle) if (!(await this.take(this.notes))) await new Promise((done) => setTimeout(done, RETRY));
    } finally {
      this.pumping = false;
    }
  }

  /** Bekleyenleri ekrana alır. Hiçbiri alınamadıysa `false`. */
  private async take(notes: Followed): Promise<boolean> {
    const asked = this.waiting;
    const { space } = this;
    this.waiting = nothing();
    const { pages: ids, contents, settings, comments, conflicts, revived } = asked;
    const back = () => {
      if (this.heard !== space) return false;
      for (const kind of KINDS) for (const id of asked[kind]) this.waiting[kind].add(id);
      return false;
    };
    // Yarım kalmış okuma eski hâli getirebilir; bitsin ki numarası bilinsin.
    await Promise.allSettled([...contents].map((id) => this.reading.get(id)));
    // Diske yazılamayan yazı varken ekrana dokunulmaz.
    if ((await notes.drain()) === false) return back();
    const since = this.turn;
    let found: Fresh;
    try {
      found = await this.io.fresh(space, { pages: [...ids], settings: [...settings], comments: [...comments] });
    } catch (error) {
      console.error("Web'den gelenler okunamadı", (error as { kind?: string }).kind);
      return back();
    }
    // Okuma sürerken yazılan da diske insin; ona ait okunmuş eski hâl alınmaz, sonra yeniden okunur.
    if ((await notes.drain()) === false || this.notes !== notes) return back();
    // Bu arada başka alana geçildi; oranın notları zaten diskten okundu.
    if (this.space !== space) return true;
    const late = (table: string, id: string) => {
      if (!this.isWritten(table === "comments" ? "comments" : keyOf(table, id), since)) return false;
      this.waiting[table as "pages"].add(id);
      return true;
    };
    const news: News = { pages: [], settings: {}, comments: [], erased: { pages: [], comments: [], settings: [] }, contents: [], threads: [] };
    const here = new Map(found.pages.map((page) => [page.id, page]));
    for (const id of ids) {
      if (late("pages", id)) continue;
      const page = here.get(id);
      const key = keyOf("pages", id);
      if (page) {
        this.known.set(key, page as unknown as Fields);
        news.pages.push(page);
      } else if (this.known.delete(key)) {
        this.bases.delete(id);
        news.erased.pages.push(id);
      }
    }
    for (const id of settings) {
      if (late("settings", id)) continue;
      const key = keyOf("settings", id);
      if (!(id in found.settings)) this.known.delete(key), news.erased.settings.push(id);
      else {
        const value = found.settings[id]!;
        if (!same(this.known.get(key)?.value, value)) news.settings[id] = value;
        this.known.set(key, { value });
      }
    }
    for (const id of comments) if (!late("comments", id)) news.threads!.push(id);
    const whole = new Set(news.threads);
    news.comments = found.comments.filter(({ page }) => whole.has(page));
    if (whole.size) for (const [key, note] of this.known) if (key.startsWith("comments ") && whole.has(note.page as string)) this.known.delete(key);
    this.readNotes(news.comments);
    // Okunmamış sayfanın yazısı açılınca zaten diskten gelir. Burada yazılan, hiç okunmasa da bellektedir: yeni sayfa, hazır örnek, bağlı uygulamanın kurduğu.
    news.contents = [...contents].filter((id) => (this.bases.has(id) || this.writes.has(keyOf("contents", id))) && here.has(id));
    notes.take(news);
    if (conflicts.size) notes.tell("clash", [...conflicts]);
    if (revived.size) notes.tell("revived", [...revived]);
    return this.isIdle || news.pages.length + news.threads!.length + Object.keys(news.settings).length + news.erased.pages.length > 0;
  }

  async fresh(id: string): Promise<{ content: Json } | undefined> {
    for (let tries = 0; tries < 3; tries++) {
      if ((await this.notes?.drain()) === false) return undefined;
      const since = this.turn;
      const [content, taken, born] = await this.io.seen(id);
      await this.notes?.drain();
      // Bu arada burada yazıldı: yeniden bakılır. Yazılan, görülmeyen hâlin üstüneyse o hâl geçmişe girmiştir.
      if (this.isWritten(keyOf("contents", id), since)) continue;
      const seen = this.bases.get(id);
      // Numaralar başka defterdense karşılaştırılamaz; diskteki alınır.
      // Burada kurulup hiç okunmamış sayfanın numarası yoktur; web'den bir şey geldiyse o yenidir.
      if (seen ? seen.born === born && taken <= seen.base : !taken) return undefined;
      this.bases.set(id, { base: taken, born });
      return { content };
    }
    return undefined;
  }
}

// ——— Ekranda gösterilenler ———

/** Bir alanın web'deki eşiyle durumu (`src-tauri/src/cloud/engine.rs`). */
export interface LinkStatus {
  id: string;
  state: "filling" | "taking" | "on" | "paused";
  why: "" | "gone" | "other" | "behind" | "brake-in" | "brake-out" | "restored" | "owner";
  working: boolean;
  fault: "offline" | "busy" | "signedOut" | "locked" | "oldApp" | "tomorrow" | "dayLimit" | "dayFull" | "filesLimit" | "notesFull" | "spaces" | "other" | null;
  /** Günlük hak dolduysa yenileneceği an. */
  until: number | null;
  /** Silinip silinmeyeceği sorulan sayfa sayısı; bilinmiyorsa 0. */
  count: number;
  done: number;
  all: number;
  waiting: boolean;
  /** Son başarılı eşitleme. */
  last: number;
  /** Web'in almadığı kayıtlar. */
  stuck: { kind: string; page: string | null; title: string }[];
  files: { waiting: number; full: { name: string; size: number }[] };
}
export interface Preview {
  pages: number;
  files: number;
  bytes: number;
  left: number;
  /** Yazılar web'deki yere sığmayabilir. */
  tight: boolean;
  /** İlk yüklemenin yaklaşık süresi, gün. */
  days: number;
  /** Web'deki eski kopya duruyor; yeni alan açılmaz, ondan sürer. */
  again: boolean;
}
/** Rust'un söylediği nedenler. */
export type LinkProblem = "offline" | "busy" | "dayLimit" | "dayFull" | "spaces" | "signedOut" | "locked" | "oldApp" | "full" | "backup" | "owner" | "last" | "unseen" | "other";

/** Alanları web'e bağlama; yalnız Mac uygulamasında vardır. */
export interface Links {
  /** Şimdiki hâli ve sonraki her değişikliği söyler; dönen iş dinlemeyi bırakır. */
  watch(run: (all: LinkStatus[]) => void): () => void;
  /** Bağlanırsa ne gideceği; hiçbir şey göndermez. */
  preview(space: string): Promise<Preview>;
  /** Yedek alır ve bağlar. */
  bind(space: string, name: string): Promise<void>;
  /** Ayırır. `erase` web'deki kopyayı da siler; silinemediyse nedeni döner. */
  unbind(space: string, erase: boolean): Promise<LinkProblem | null>;
  /** Toplu silme sorusunun yanıtı. */
  answer(space: string, erase: boolean): Promise<void>;
  retry(space: string): Promise<void>;
}
