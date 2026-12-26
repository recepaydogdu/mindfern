import type { Json } from "../store/types";
import { Opened, UnreadableContent } from "../store/opened";
import { Steps } from "../store/steps";
import { type Drawing, emptyDrawing, isInk, readInk, type Stroke, toStoredInk } from "./model";

/** Açık bir çizim: çizgiler, kâğıt, seçim ve geri alma geçmişi. */
export class Ink {
  chosen: ReadonlySet<string> = new Set();
  version = 0;
  readonly steps = new Steps<Drawing>();
  /** Silerken ya da taşırken başlangıçtaki hâl; bitince tek adım olur. */
  private held?: Drawing;
  private lastKey?: string;
  private readonly listeners = new Set<() => void>();

  constructor(
    public now: Drawing,
    private readonly onChange: () => void = () => {},
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  choose(ids: Iterable<string>) {
    const next = new Set(ids);
    if (!next.size && !this.chosen.size) return;
    this.chosen = next;
    this.lastKey = undefined;
    this.notify();
  }

  private put(drawing: Drawing) {
    this.now = drawing;
    if (this.chosen.size) {
      const all = new Set(drawing.strokes.map(({ id }) => id));
      this.chosen = new Set([...this.chosen].filter((id) => all.has(id)));
    }
    this.notify();
  }

  /** Aynı `key` ile art arda gelen değişiklikler tek adımda geri alınır. */
  change(change: Partial<Drawing>, key?: string) {
    this.finish();
    if (!(key && key === this.lastKey)) this.steps.add(this.now);
    this.lastKey = key;
    this.put({ ...this.now, ...change });
    this.onChange();
  }
  /** Parmak ya da fare kalkana kadar gösterilen hâl. */
  show(strokes: readonly Stroke[]) {
    this.held ??= this.now;
    this.put({ ...this.now, strokes });
  }
  finish() {
    const { held } = this;
    this.held = undefined;
    if (!held || held.strokes === this.now.strokes) return;
    this.lastKey = undefined;
    this.steps.add(held);
    this.notify();
    this.onChange();
  }
  cancel() {
    const { held } = this;
    this.held = undefined;
    if (held) this.put(held);
  }

  /** Başka sekmede yazılan hâl. */
  refresh(drawing: Drawing) {
    this.held = undefined;
    this.lastKey = undefined;
    this.steps.clear();
    this.put(drawing);
  }

  undo() {
    this.travel("undo");
  }
  redo() {
    this.travel("redo");
  }
  private travel(side: "undo" | "redo") {
    this.cancel();
    const next = this.steps.travel(side, this.now);
    if (!next) return;
    this.lastKey = undefined;
    this.put(next);
    this.onChange();
  }
}

/** Son açılan çizimler. */
export class Inks extends Opened<Ink> {
  protected make(content: Json, changed: () => void) {
    return new Ink(parse(content), changed);
  }
  protected store(ink: Ink) {
    return toStoredInk(ink.now);
  }
  protected restore(ink: Ink, content: Json) {
    ink.change(parse(content));
  }
  protected refreshed(ink: Ink, content: Json) {
    ink.refresh(parse(content));
  }
}
function parse(content: Json): Drawing {
  if (content === null) return emptyDrawing;
  if (!isInk(content) || content.v !== 1) throw new UnreadableContent();
  return readInk(content);
}
