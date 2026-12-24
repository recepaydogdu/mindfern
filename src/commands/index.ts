import type { PagePatch } from "../store/types";
import type { Workspace } from "../store/workspace";

type Changes = Parameters<Workspace["putPages"]>[0];
type Step = { undo: Changes; redo: Changes; key?: string; time: number };

const HISTORY_LIMIT = 200;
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
    if (parent !== null) this.require(parent);
    const id = crypto.randomUUID();
    const now = Date.now();
    const position = this.space.positionAt(parent, index ?? this.space.children(parent).length);
    this.run([{ id, set: { kind, title, parent, position, created_at: now, edited_at: now, trashed_at: null } }]);
    return id;
  }

  renamePage(id: string, title: string) {
    if (this.require(id).title === title) return;
    this.run([{ id, set: { title, edited_at: Date.now() } }], `title:${id}`);
  }

  updatePage(id: string, set: Omit<PagePatch, "parent" | "position" | "trashed_at">) {
    this.require(id);
    this.run([{ id, set }]);
  }

  movePage(id: string, parent: string | null, index: number) {
    this.require(id);
    if (parent !== null) {
      this.require(parent);
      if (this.space.isInside(parent, id)) throw new Error("Sayfa kendi içine taşınamaz");
    }
    this.run([{ id, set: { parent, position: this.space.positionAt(parent, index, id) } }]);
  }

  undo(): boolean {
    return this.replay(this.done, this.undone, "undo");
  }

  redo(): boolean {
    return this.replay(this.undone, this.done, "redo");
  }

  private run(redo: Changes, key?: string) {
    const undo = this.space.putPages(redo);
    const time = Date.now();
    const last = this.done.at(-1);
    this.undone = [];
    if (key && last?.key === key && time - last.time < MERGE_WINDOW) {
      last.redo = redo;
      last.time = time;
      return;
    }
    this.done.push({ undo, redo, key, time });
    if (this.done.length > HISTORY_LIMIT) this.done.shift();
  }

  private replay(from: Step[], to: Step[], side: "undo" | "redo"): boolean {
    const step = from.pop();
    if (!step) return false;
    this.space.putPages(step[side]);
    to.push({ ...step, key: undefined });
    return true;
  }

  private require(id: string) {
    const page = this.space.page(id);
    if (!page) throw new Error("Sayfa bulunamadı");
    return page;
  }
}
