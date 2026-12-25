import { UnreadableContent } from "../editor/format";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Item, isBoard, readItems, toStoredBoard } from "./model";

/** Geri alınabilen en çok adım. */
export const STEPS = 100;

/** Açık bir tahta: öğeler, seçim ve geri alma geçmişi. */
export class Board {
  items: readonly Item[];
  /** Seçili öğeler. */
  chosen: ReadonlySet<string> = new Set();
  version = 0;
  private before: (readonly Item[])[] = [];
  private after: (readonly Item[])[] = [];
  /** Sürükleme başlarkenki hâl; bitince tek adım olarak geçmişe girer. */
  private held?: readonly Item[];
  private lastKey?: string;
  private readonly listeners = new Set<() => void>();

  constructor(
    items: readonly Item[],
    private readonly onChange: () => void = () => {},
  ) {
    this.items = items;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  get canUndo() {
    return this.before.length > 0;
  }
  get canRedo() {
    return this.after.length > 0;
  }

  choose(ids: Iterable<string>) {
    const next = new Set(ids);
    if (next.size === this.chosen.size && [...next].every((id) => this.chosen.has(id))) return;
    this.chosen = next;
    this.lastKey = undefined;
    this.notify();
  }

  /** Öğeleri değiştirir. Aynı `key` ile art arda gelen değişiklikler tek adımda geri alınır. */
  change(items: readonly Item[], options: { key?: string; choose?: Iterable<string> } = {}) {
    if (this.held) this.cancel();
    if (!(options.key && options.key === this.lastKey)) this.remember(this.items);
    this.lastKey = options.key;
    this.put(items, options.choose);
    this.onChange();
  }

  private remember(items: readonly Item[]) {
    this.before = [...this.before, items].slice(-STEPS);
    this.after = [];
  }

  private put(items: readonly Item[], choose: Iterable<string> = this.chosen) {
    this.items = items;
    const all = new Set(items.map(({ id }) => id));
    this.chosen = new Set([...choose].filter((id) => all.has(id)));
    this.notify();
  }

  /** Sürüklerken gösterilen hâl; bırakılınca `finish`, vazgeçilince `cancel`. */
  show(items: readonly Item[]) {
    this.held ??= this.items;
    this.items = items;
    this.notify();
  }

  /** Sürükleme sırasında başlangıçtaki öğeler. */
  get start(): readonly Item[] {
    return this.held ?? this.items;
  }

  finish() {
    const { held } = this;
    this.held = undefined;
    if (!held || held === this.items) return;
    this.lastKey = undefined;
    this.remember(held);
    this.notify();
    this.onChange();
  }

  cancel() {
    if (!this.held) return;
    this.items = this.held;
    this.held = undefined;
    this.notify();
  }

  undo() {
    this.travel(this.before, this.after);
  }
  redo() {
    this.travel(this.after, this.before);
  }
  private travel(from: (readonly Item[])[], to: (readonly Item[])[]) {
    this.cancel();
    const next = from.pop();
    if (!next) return;
    to.push(this.items);
    this.lastKey = undefined;
    this.put(next);
    this.onChange();
  }
}

const KEPT = 6;

/** Son açılan tahtalar; geri dönünce geri alma geçmişi de durur. */
export class Boards {
  private readonly open = new Map<string, Promise<Board>>();

  /** Okunması bitenler. */
  private readonly ready = new Map<string, Board>();
  /** Yanda açık duran tahta. */
  kept?: string;

  constructor(private readonly space: Workspace) {}

  /** Ekrandaki tahta. */
  now = (id: string): Board | undefined => (this.open.has(id) ? this.ready.get(id) : undefined);

  get(id: string): Promise<Board> {
    const opening = this.open.get(id) ?? this.load(id);
    this.open.delete(id);
    this.open.set(id, opening);
    opening.catch(() => this.open.delete(id));
    for (const old of [...this.open.keys()].slice(0, -KEPT)) if (old !== this.kept) this.open.delete(old);
    return opening;
  }

  /** Geçmişteki bir hâli geri getirir; açık tahtada geri alınabilir. */
  async replace(id: string, content: Json) {
    const items = parse(content);
    (await this.get(id)).change(items);
  }

  private async load(id: string): Promise<Board> {
    const board: Board = new Board(parse(await this.space.content(id)), () => this.space.touchContent(id, () => toStoredBoard(board.items)));
    this.ready.set(id, board);
    return board;
  }
}

function parse(content: Json): Item[] {
  if (content === null) return [];
  if (!isBoard(content) || content.v !== 1) throw new UnreadableContent();
  return readItems(content.items);
}
