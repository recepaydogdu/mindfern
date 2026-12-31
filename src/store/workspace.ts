import { generateKeyBetween } from "fractional-indexing";
import { type StoredContent, summarize } from "../editor/format";
import { ACTIVITY, logActivity, readActivity } from "../home/activity";
import { hasOwn, isSample, ownContent, samplesOf } from "../samples/mark";
import { Saver } from "./saver";
import type { News } from "./sync";
import type { Json, Op, Page, PagePatch, Snapshot, Task } from "./types";

const BLANK: Omit<Page, "id"> = {
  kind: "page",
  title: "",
  icon: null,
  cover: null,
  parent: null,
  position: "a0",
  props: null,
  fields: null,
  views: null,
  style: null,
  pinned: false,
  locked: false,
  template: false,
  created_at: 0,
  edited_at: 0,
  trashed_at: null,
};

/** Birden çok sayfada gösterilen içerik; kendi başına sayfa gibi görünmez. */
export const SYNCED = "synced";

const byPosition = (a: Page, b: Page) =>
  a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1;

/** Satır şablonları veritabanının içindedir; bunlar en üstte durur. */
const isTemplate = ({ template, parent, kind }: Page) => template && parent === null && kind !== SYNCED;

/** Örnekte bunlardan biri değişirse örnek kullanıcının olur. */
const TOUCHED = ["title", "icon", "cover", "props", "fields", "parent"] as const;
const dropSample = (style: Json): Json => {
  const { sample: _, ...rest } = style as Record<string, Json>;
  return rest;
};

type PageChange = { id: string; set: PagePatch };

/** Sayfaların içeriğini veren yer. `contents` varsa birçoğu birden istenir; okunamayan dönmez. */
export interface Io {
  apply: (ops: Op[]) => Promise<void>;
  content: (id: string) => Promise<Json>;
  contents?: ((ids: string[]) => Promise<ReadonlyMap<string, Json>>) | undefined;
}
/** Topluca verilemiyorsa aynı anda okunan sayfa. */
const AT_ONCE = 8;

/** Çöpe birlikte atılanlar: en üstteki sayfa ve onunla giden alt sayfaları. */
export type TrashItem = { page: Page; inside: Page[] };

/** Açık çalışma alanının bellekteki hâli. Değişen her şey kayıt kuyruğuna da girer. */
export class Workspace {
  readonly saver: Saver;
  /** Her değişiklikte artar; ekran bununla yenilenir. */
  version = 0;
  private readonly pages = new Map<string, Page>();
  private readonly settings: Record<string, Json>;
  private readonly contents = new Map<string, Json>();
  /** Süren okumalar: aynı sayfa aynı anda iki kez okunursa ekrana giren ile son okunan ayrı düşmesin. */
  private readonly reading = new Map<string, Promise<Json>>();
  /** Açık sayfalarda yazılıp henüz çevrilmemiş içerikler. */
  private readonly drafts = new Map<string, () => Json>();
  /** Sayfaların son kayıttaki işaretli yapılacakları; yeni işaretlenenler sayılır. */
  private readonly ticked = new Map<string, Set<string>>();
  /** Üst sayfaya göre alt sayfalar; sayfalar değişince yeniden kurulur. */
  private tree: Map<string | null, Page[]> | undefined;
  /** Kendi şablonları ve onların içindekiler; öbür sayfaların arasında görünmezler. */
  private hidden: { roots: Page[]; ids: Set<string> } | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    snapshot: Snapshot,
    private readonly io: Io,
  ) {
    for (const page of snapshot.pages) this.pages.set(page.id, page);
    this.settings = { ...snapshot.settings };
    this.saver = new Saver(
      io.apply,
      () => this.notify(),
      () => this.collect(),
    );
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  page(id: string): Page | undefined {
    return this.pages.get(id);
  }

  setting(id: string): Json | undefined {
    return this.settings[id];
  }

  /** Çöpte olmayan alt sayfalar, sırasıyla. */
  children(parent: string | null): readonly Page[] {
    if (!this.tree) {
      this.tree = new Map();
      for (const page of this.pages.values()) {
        if (page.trashed_at !== null || page.kind === SYNCED || isTemplate(page)) continue;
        const parent = this.parentOf(page);
        const siblings = this.tree.get(parent);
        if (siblings) siblings.push(page);
        else this.tree.set(parent, [page]);
      }
      for (const siblings of this.tree.values()) siblings.sort(byPosition);
    }
    return this.tree.get(parent) ?? [];
  }

  isLive(id: string): boolean {
    return this.pages.get(id)?.trashed_at === null;
  }

  /** Üst sayfası çöpte veya silinmiş olan sayfa ağaçtan kaybolmaz, en üst düzeyde durur. */
  parentOf(page: Page): string | null {
    return page.parent !== null && this.isLive(page.parent) ? page.parent : null;
  }

  livePages(): Page[] {
    return [...this.pages.values()].filter((page) => page.trashed_at === null && page.kind !== SYNCED && !this.inTemplate(page.id));
  }

  private get templated() {
    if (!this.hidden) {
      const roots = [...this.pages.values()].filter((page) => page.trashed_at === null && isTemplate(page));
      this.hidden = { roots: roots.sort((a, b) => b.created_at - a.created_at), ids: new Set(roots.flatMap(({ id }) => [id, ...this.below(id).map((page) => page.id)])) };
    }
    return this.hidden;
  }
  /** Şablon olarak kaydedilen sayfalar, yenisi başta. */
  templates(): readonly Page[] {
    return this.templated.roots;
  }
  /** Sayfa bir şablon mu, ya da bir şablonun içinde mi? */
  inTemplate(id: string): boolean {
    return this.templated.ids.has(id);
  }

  /** Bir sayfanın çöpte olmayan bütün alt sayfaları. */
  below(id: string): Page[] {
    const found = [...this.children(id)];
    for (let i = 0; i < found.length; i++) found.push(...this.children(found[i]!.id));
    return found;
  }

  pinned(): Page[] {
    return [...this.pages.values()].filter((page) => page.pinned && page.trashed_at === null).sort(byPosition);
  }

  /** Çöp, en son atılan başta. */
  trash(): TrashItem[] {
    const items: TrashItem[] = [];
    const inside = new Map<string, Page[]>();
    for (const page of this.pages.values()) {
      if (page.trashed_at === null) continue;
      const parent = page.parent === null ? undefined : this.pages.get(page.parent);
      if (parent?.trashed_at !== page.trashed_at) items.push({ page, inside: [] });
      else inside.set(parent.id, [...(inside.get(parent.id) ?? []), page]);
    }
    for (const item of items) {
      item.inside = [...(inside.get(item.page.id) ?? [])];
      for (let i = 0; i < item.inside.length; i++) item.inside.push(...(inside.get(item.inside[i]!.id) ?? []));
    }
    return items.sort((a, b) => b.page.trashed_at! - a.page.trashed_at! || byPosition(a.page, b.page));
  }

  /** `page`, `ancestor` sayfasının kendisi veya altındaki bir sayfa mı? */
  isInside(page: string, ancestor: string): boolean {
    const seen = new Set<string>();
    for (let id: string | null = page; id && !seen.has(id); id = this.pages.get(id)?.parent ?? null) {
      if (id === ancestor) return true;
      seen.add(id);
    }
    return false;
  }

  /** Verilen yere konacak sayfanın sıra değeri. */
  positionAt(parent: string | null, index: number, moving?: string): string {
    const siblings = this.children(parent).filter((p) => p.id !== moving);
    const before = siblings[Math.min(index, siblings.length) - 1]?.position ?? null;
    // Aynı sıra değerini taşıyan komşular olabilir; arasına girilemeyenler atlanır.
    const after = siblings.slice(Math.max(0, index)).find((p) => before === null || p.position > before);
    return generateKeyBetween(before, after?.position ?? null);
  }

  /** Sayfa kayıtlarını değiştirir ve aynı değişikliği geri alacak kaydı döndürür. */
  putPages(changes: PageChange[]): PageChange[] {
    const inverse: PageChange[] = [];
    const ops: Op[] = [];
    for (const { id, set } of changes) {
      const old = this.pages.get(id);
      inverse.unshift({
        id,
        set: old
          ? Object.fromEntries(Object.keys(set).map((key) => [key, old[key as keyof Page]]))
          : { trashed_at: Date.now() },
      });
      // Kullanıcının olan sayfa, geri alınca yeniden örnek sayılıp aramadan kaybolmaz.
      const next = old && !isSample(old) && (set.style as { sample?: unknown } | null | undefined)?.sample ? { ...set, style: dropSample(set.style!) } : set;
      this.pages.set(id, { ...(old ?? { ...BLANK, id }), ...next });
      ops.push({ op: "put", table: "pages", id, set: next });
      if (old && isSample(old) && TOUCHED.some((key) => key in set && JSON.stringify(set[key]) !== JSON.stringify(old[key]))) ops.push(...this.claim(id));
      this.tree = this.hidden = undefined;
    }
    // Örneğe eklenen satır ya da alt sayfa, onu kullanıcının sayfası yapar.
    for (const { id, set } of changes) if (typeof set.parent === "string" && !isSample(this.pages.get(id))) ops.push(...this.claim(set.parent));
    this.saver.push(ops);
    this.notify();
    return inverse;
  }

  /** Dokunulan örnek artık kullanıcınındır: içinde durduğu örnek veritabanı da öyle. */
  private claim(id: string): Op[] {
    const page = this.pages.get(id);
    if (!page || !isSample(page)) return [];
    const style = dropSample(page.style);
    this.pages.set(id, { ...page, style });
    return [{ op: "put", table: "pages", id, set: { style } }, ...(page.parent === null ? [] : this.claim(page.parent))];
  }

  /** Temizlenen örnek geri gelince yine hiç dokunulmamış sayılır; arada bir şey yazıldıysa sayılmaz. */
  markSample(id: string) {
    const page = this.pages.get(id);
    if (!page || this.children(id).some((row) => !isSample(row))) return;
    const style = { ...(page.style as object), sample: true };
    this.pages.set(id, { ...page, style });
    this.saver.push([{ op: "put", table: "pages", id, set: { style } }]);
    this.notify();
  }

  /** Kalıcı siler; geri alınamaz. */
  erasePages(ids: string[]) {
    for (const id of ids) {
      this.pages.delete(id);
      this.contents.delete(id);
      this.drafts.delete(id);
      this.ticked.delete(id);
    }
    this.saver.push([{ op: "erase", table: "pages", ids }]);
    this.notify();
  }

  putSetting(id: string, value: NonNullable<Json>) {
    this.settings[id] = value;
    this.saver.push([{ op: "put", table: "settings", id, set: { value } }]);
    this.notify();
  }

  /** Haftalık özet için bitirilen işleri sayar. */
  logDone(done: number) {
    this.saver.push([this.log({ done })]);
  }

  private log(change: { done?: number; page?: string }): Op {
    const value = logActivity(readActivity(this.settings[ACTIVITY]), change) as unknown as NonNullable<Json>;
    this.settings[ACTIVITY] = value;
    return { op: "put", table: "settings", id: ACTIVITY, set: { value } };
  }

  /** İçerik değişti; yeni hâli yazılacağı zaman `read` ile alınır. */
  touchContent(id: string, read: () => Json) {
    if (!this.pages.has(id)) return;
    this.drafts.set(id, read);
    this.saver.touch();
  }

  async content(id: string): Promise<Json> {
    const draft = this.drafts.get(id);
    if (draft) return draft();
    if (this.contents.has(id)) return this.contents.get(id)!;
    return this.reading.get(id) ?? this.read(id, this.io.content(id));
  }
  /** Bellekteki son hâl, hiç beklemeden: açık sayfada o an yazılan harf de içindedir. Okunmamış sayfada `undefined`. */
  inMemory(id: string): Json | undefined {
    const draft = this.drafts.get(id);
    return draft ? draft() : this.contents.get(id);
  }
  /** Birçok sayfanın içeriği. Okunamayan sayfa öbürlerini durdurmaz, sonuçta bulunmaz. */
  async contentsOf(ids: readonly string[]): Promise<Map<string, Json>> {
    const { contents } = this.io;
    const asked = contents ? ids.filter((id) => !this.drafts.has(id) && !this.contents.has(id) && !this.reading.has(id)) : [];
    if (asked.length) {
      const all = contents!(asked);
      for (const id of asked) void this.read(id, all.then((found) => (found.has(id) ? found.get(id)! : Promise.reject(new Error("Sayfa okunamadı")))));
    }
    const found = new Map<string, Json>();
    const left = [...ids];
    const work = async () => {
      for (let id; (id = left.shift()) !== undefined; ) {
        const content = await this.content(id).catch(() => undefined);
        if (content !== undefined) found.set(id, content);
      }
    };
    // Topluca istenenler zaten yoldadır; hepsi birden beklenir.
    await Promise.all(Array.from({ length: contents ? ids.length : AT_ONCE }, work));
    return found;
  }
  private read(id: string, content: Promise<Json>): Promise<Json> {
    const reading: Promise<Json> = content.then(
      (loaded) => {
        // Okuma sürerken başka yerde değişmiş (`drop`).
        if (this.reading.get(id) !== reading) return this.content(id);
        this.reading.delete(id);
        // Okuma sürerken yazılan yeni içerik eskisiyle ezilmez.
        if (!this.contents.has(id)) this.contents.set(id, loaded);
        return this.contents.get(id)!;
      },
      (error) => {
        if (this.reading.get(id) === reading) this.reading.delete(id);
        throw error;
      },
    );
    this.reading.set(id, reading);
    return reading;
  }

  /** Şu anki hâli geçmişe ekler; ardından içerik değiştirilebilir. */
  async keepVersion(id: string) {
    await this.saver.flush();
    this.saver.push([{ op: "keep", id }]);
  }

  putContent(id: string, content: Json) {
    if (!this.pages.has(id)) throw new Error("Sayfa bulunamadı");
    this.drafts.delete(id);
    this.saver.push(this.contentOps(id, content));
    this.notify();
  }

  /** Başka sekmeden gelen değişiklikler; kayıt kuyruğuna girmez. */
  take({ pages, settings, erased }: News) {
    for (const page of pages) this.pages.set(page.id, page);
    Object.assign(this.settings, settings);
    for (const id of erased.settings) delete this.settings[id];
    for (const id of erased.pages) {
      this.pages.delete(id);
      this.drafts.delete(id);
      this.drop(id);
    }
    this.notify();
  }
  /** Başka yerde yazılan içerik bu sekmede de son hâl olur; oradaki işaretler yeni bitirilmiş sayılmaz. */
  adopt(id: string, content: Json) {
    this.contents.set(id, content);
    this.ticked.delete(id);
  }
  /** İçerik bir daha istendiğinde yeniden okunur. */
  drop(id: string) {
    this.contents.delete(id);
    this.reading.delete(id);
    this.ticked.delete(id);
  }

  private contentOps(id: string, content: Json): Op[] {
    const old = this.contents.get(id);
    this.contents.set(id, content);
    this.pages.set(id, { ...this.pages.get(id)!, edited_at: Date.now() });
    const page = this.pages.get(id)!;
    const samples = samplesOf(page);
    // Dokunulmamış örnek parçalar aramaya, işlere ve bağlantılara girmez.
    const read = (content: Json) => summarize((samples && content ? ownContent(content, samples) : content) as unknown as StoredContent);
    const summary = read(content);
    const claimed = isSample(page) && hasOwn(content, samples ?? { title: "", parts: {} }) ? this.claim(id) : [];
    const tickedIn = (tasks: Task[]) => new Set(tasks.flatMap(({ block, done }) => (done ? [block] : [])));
    const now = tickedIn(summary.tasks);
    // İçeriğin önceki hâli bilinmiyorsa (kopya, geri yükleme) işaretler yeni sayılmaz.
    const before = this.ticked.get(id) ?? (old === undefined ? now : old === null ? new Set() : tickedIn(read(old).tasks));
    this.ticked.set(id, now);
    const done = [...now].filter((block) => !before.has(block)).length - [...before].filter((block) => summary.tasks.some((task) => task.block === block && !task.done)).length;
    return [{ op: "content", id, content, ...summary }, ...claimed, ...(isSample(this.pages.get(id)) ? [] : [this.log({ done, page: id })])];
  }

  private collect(): Op[] {
    const ops = [...this.drafts].flatMap(([id, read]) => this.contentOps(id, read()));
    this.drafts.clear();
    return ops;
  }

  private notify() {
    this.tree = this.hidden = undefined;
    this.version++;
    for (const listener of this.listeners) listener();
  }
}
