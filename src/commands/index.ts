import { relink, type StoredContent } from "../editor/format";
import type { Json } from "../store/types";
import { type PageStyle, readStyle } from "../store/look";
import { SYNCED, type Workspace } from "../store/workspace";

type Changes = Parameters<Workspace["putPages"]>[0];
type Step = { undo: Changes; redo: Changes; key?: string; time: number };

/** Yalnız bu işi geri alır; sonradan yapılanlara dokunmaz. */
export type Revert = () => void;

const HISTORY_LIMIT = 200;
const DAY = 24 * 60 * 60 * 1000;
/** Aynı başlığa art arda yazılanlar tek adımda geri alınır. */
const MERGE_WINDOW = 1000;

/**
 * Bütün değişikliklerin geçtiği tek yer. Düğmeler, kısayollar, asistan ve MCP
 * aynı işleri çağırır.
 */
export class Commands {
  private undone: Step[] = [];
  private done: Step[] = [];

  constructor(private readonly space: Workspace) {}

  createPage(options: { parent?: string | null; title?: string; kind?: string; index?: number } = {}): string {
    const { parent = null, title = "", kind = "page", index } = options;
    if (parent !== null) this.requireLive(parent);
    const id = crypto.randomUUID();
    const now = Date.now();
    const position = this.space.positionAt(parent, index ?? this.space.children(parent).length);
    this.run([{ id, set: { kind, title, parent, position, created_at: now, edited_at: now, trashed_at: null } }]);
    return id;
  }

  /** Eşzamanlı içeriği saklar. Yazının parçasıdır; geri alması da editördedir. */
  createSynced(content: StoredContent): string {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.space.putPages([{ id, set: { kind: SYNCED, created_at: now, edited_at: now } }]);
    this.space.putContent(id, content as unknown as Json);
    return id;
  }

  /** Sayfayı alt sayfalarıyla kopyalar; aralarındaki bağlantılar kopyaları gösterir. */
  async duplicatePage(id: string, name: (title: string) => string): Promise<string> {
    const source = this.requireLive(id);
    const pages = [source, ...this.space.below(id)];
    const contents = await Promise.all(pages.map((page) => this.space.content(page.id)));
    this.requireLive(id);
    const ids = new Map(pages.map((page) => [page.id, crypto.randomUUID() as string]));
    const now = Date.now();
    const place = this.space.children(source.parent).findIndex((page) => page.id === id) + 1;
    this.run(
      pages.map(({ id: old, ...page }) => ({
        id: ids.get(old)!,
        set: {
          ...page,
          pinned: false,
          locked: false,
          created_at: now,
          edited_at: now,
          ...(old === id
            ? { title: name(page.title), position: this.space.positionAt(source.parent, place) }
            : { parent: ids.get(page.parent!)! }),
        },
      })),
    );
    pages.forEach((page, i) => {
      if (contents[i]) this.space.putContent(ids.get(page.id)!, relink(contents[i]!, ids));
    });
    return ids.get(id)!;
  }

  renamePage(id: string, title: string) {
    if (this.requireOpen(id).title === title) return;
    this.run([{ id, set: { title, edited_at: Date.now() } }], `title:${id}`);
  }

  setIcon(id: string, icon: Json) {
    this.requireOpen(id);
    this.run([{ id, set: { icon } }]);
  }

  setCover(id: string, cover: Json) {
    this.requireOpen(id);
    this.run([{ id, set: { cover } }]);
  }

  setStyle(id: string, change: Partial<PageStyle>) {
    const style = { ...readStyle(this.requireOpen(id).style), ...change };
    this.run([{ id, set: { style } }]);
  }

  setPinned(id: string, pinned: boolean) {
    this.requireLive(id);
    this.run([{ id, set: { pinned } }]);
  }

  /** Kilitli sayfanın adı, görünümü ve içeriği değişmez; yeri değişebilir. */
  setLocked(id: string, locked: boolean) {
    this.requireLive(id);
    this.run([{ id, set: { locked } }]);
  }

  movePage(id: string, parent: string | null, index: number): Revert {
    this.requireLive(id);
    if (parent !== null) {
      this.requireLive(parent);
      if (this.space.isInside(parent, id)) throw new Error("Sayfa kendi içine taşınamaz");
    }
    return this.run([{ id, set: { parent, position: this.space.positionAt(parent, index, id) } }]);
  }

  /** Sayfayı bütün alt sayfalarıyla çöpe atar. */
  trashPage(id: string): Revert {
    const pages = [this.requireLive(id), ...this.space.below(id)];
    // Birlikte atılanlar aynı ana sahiptir; daha önce atılmış bir alt sayfa onlara karışmamalı.
    const newest = this.space.trash()[0]?.page.trashed_at ?? 0;
    const trashed_at = Math.max(Date.now(), newest + 1);
    return this.run(pages.map((page) => ({ id: page.id, set: { trashed_at } })));
  }

  /** Birlikte atılanları geri getirir. Üst sayfası artık yoksa en üst düzeyin sonuna koyar. */
  restorePage(id: string) {
    const item = this.space.trash().find(({ page, inside }) => page.id === id || inside.some((p) => p.id === id));
    if (!item) throw new Error("Sayfa çöpte değil");
    const { page, inside } = item;
    const home = page.parent === null || this.space.isLive(page.parent);
    const place = home ? {} : { parent: null, position: this.space.positionAt(null, this.space.children(null).length) };
    this.run([
      { id: page.id, set: { trashed_at: null, ...place } },
      ...inside.map((p) => ({ id: p.id, set: { trashed_at: null } })),
    ]);
  }

  /** Çöptekileri kalıcı siler. Kimlik verilmezse çöpün tamamı boşalır. */
  eraseTrash(id?: string) {
    const items = this.space.trash().filter(({ page }) => id === undefined || page.id === id);
    this.erase(items.flatMap(({ page, inside }) => [page.id, ...inside.map((p) => p.id)]));
  }

  /** Verilen günden uzun süredir çöpte duranlar. */
  expired(days: number) {
    if (!days) return [];
    const limit = Date.now() - days * DAY;
    return this.space.trash().filter(({ page }) => page.trashed_at! < limit);
  }

  eraseExpired(days: number) {
    this.erase(this.expired(days).flatMap(({ page, inside }) => [page.id, ...inside.map((p) => p.id)]));
  }

  undo(): boolean {
    return this.replay(this.done, this.undone, "undo");
  }

  redo(): boolean {
    return this.replay(this.undone, this.done, "redo");
  }

  private erase(ids: string[]) {
    if (!ids.length) return;
    this.space.erasePages(ids);
    // Silinen sayfa geri alma sırasında boş bir sayfa olarak dirilmesin.
    const gone = new Set(ids);
    const clean = (steps: Step[]) =>
      steps
        .map((step) => ({
          ...step,
          undo: step.undo.filter(({ id }) => !gone.has(id)),
          redo: step.redo.filter(({ id }) => !gone.has(id)),
        }))
        .filter((step) => step.redo.length);
    this.done = clean(this.done);
    this.undone = clean(this.undone);
  }

  private run(redo: Changes, key?: string): Revert {
    const undo = this.space.putPages(redo);
    const time = Date.now();
    const last = this.done.at(-1);
    this.undone = [];
    if (key && last?.key === key && time - last.time < MERGE_WINDOW) {
      last.redo = redo;
      last.time = time;
      return () => {};
    }
    const step = { undo, redo, key, time };
    this.done.push(step);
    if (this.done.length > HISTORY_LIMIT) this.done.shift();
    let used = false;
    return () => {
      if (used) return;
      used = true;
      if (this.done.at(-1) === step) this.undo();
      else if (this.done.includes(step) && this.canApply(undo)) this.run(undo);
    };
  }

  private replay(from: Step[], to: Step[], side: "undo" | "redo"): boolean {
    const step = from.pop();
    if (!step) return false;
    this.space.putPages(step[side]);
    to.push({ ...step, key: undefined });
    return true;
  }

  /** Araya başka değişiklikler girdiyse eski yerine dönmek ağacı bozabilir. */
  private canApply(changes: Changes) {
    return changes.every(({ id, set }) => !set.parent || !this.space.isInside(set.parent, id));
  }

  private requireLive(id: string) {
    const page = this.require(id);
    if (page.trashed_at !== null) throw new Error("Sayfa çöpte");
    return page;
  }

  private requireOpen(id: string) {
    const page = this.requireLive(id);
    if (page.locked) throw new Error("Sayfa kilitli");
    return page;
  }

  private require(id: string) {
    const page = this.space.page(id);
    if (!page) throw new Error("Sayfa bulunamadı");
    return page;
  }
}
