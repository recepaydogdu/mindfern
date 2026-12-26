import { Opened, UnreadableContent } from "../store/opened";
import type { Json } from "../store/types";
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

  /** Başka sekmede yazılan hâl. */
  refresh(items: readonly Item[]) {
    this.cancel();
    this.before = [];
    this.after = [];
    this.lastKey = undefined;
    this.put(items);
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

/** Son açılan tahtalar. */
export class Boards extends Opened<Board> {
  protected make(content: Json, changed: () => void) {
    return new Board(parse(content), changed);
  }
  protected store(board: Board) {
    return toStoredBoard(board.items);
  }
  protected restore(board: Board, content: Json) {
    board.change(parse(content));
  }
  protected refreshed(board: Board, content: Json) {
    board.refresh(parse(content));
  }
}

function parse(content: Json): Item[] {
  if (content === null) return [];
  if (!isBoard(content) || content.v !== 1) throw new UnreadableContent();
  return readItems(content.items);
}
