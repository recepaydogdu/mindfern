import type { Json } from "../store/types";
import { Opened, UnreadableContent } from "../store/opened";
import { Steps } from "../store/steps";
import { Calc } from "./calc";
import { isSheets, readSheets, type Sheet, toStoredSheets } from "./model";
import { type Area, areaOf, type Spot } from "./ref";

/** Seçim: `from` başlanan hücre, `to` sürüklenen uç. */
export interface Choice {
  from: Spot;
  to: Spot;
}
interface Step {
  sheets: readonly Sheet[];
  active: string;
  choice: Choice;
}
const FIRST: Choice = { from: { row: 0, col: 0 }, to: { row: 0, col: 0 } };

/** Açık bir hesap tablosu: sekmeler, seçim ve geri alma geçmişi. */
export class Book {
  sheets: readonly Sheet[];
  active: string;
  version = 0;
  private readonly choices = new Map<string, Choice>();
  private readonly steps = new Steps<Step>();
  private lastKey?: string;
  private readonly listeners = new Set<() => void>();
  private calculated?: { sheets: readonly Sheet[]; language: string; day: string; calc: Calc };
  /** Görünümde yazılmakta olan hücreyi kaydeder. */
  settle?: () => void;

  constructor(
    sheets: readonly Sheet[],
    private readonly onChange: () => void = () => {},
  ) {
    this.sheets = sheets;
    this.active = sheets[0]!.id;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  get sheet(): Sheet {
    return this.sheets.find(({ id }) => id === this.active) ?? this.sheets[0]!;
  }
  get choice(): Choice {
    const { from, to } = this.choices.get(this.sheet.id) ?? FIRST;
    const { rows, cols } = this.sheet;
    const inside = ({ row, col }: Spot) => ({ row: Math.min(row, rows - 1), col: Math.min(col, cols - 1) });
    return { from: inside(from), to: inside(to) };
  }
  get area(): Area {
    return areaOf(this.choice.from, this.choice.to);
  }

  choose(from: Spot, to: Spot = from) {
    this.choices.set(this.sheet.id, { from, to });
    this.lastKey = undefined;
    this.notify();
  }
  show(id: string) {
    if (!this.sheets.some((sheet) => sheet.id === id)) return;
    this.active = id;
    this.lastKey = undefined;
    this.notify();
  }

  /** Aynı `key` ile art arda gelen değişiklikler tek adımda geri alınır. */
  change(sheets: readonly Sheet[], { key, active, choice }: { key?: string; active?: string; choice?: Choice } = {}) {
    if (!(key && key === this.lastKey)) this.steps.add(this.step());
    this.put({ sheets, active: active ?? this.active, choice: choice ?? this.choice });
    this.lastKey = key;
    this.onChange();
  }
  /** Görünen sekmeyi değiştirir. */
  edit(change: (sheet: Sheet) => Sheet, options?: { key?: string; choice?: Choice }) {
    const { sheet } = this;
    const next = change(sheet);
    if (next !== sheet) this.change(this.sheets.map((each) => (each === sheet ? next : each)), options);
  }

  private step = (): Step => ({ sheets: this.sheets, active: this.sheet.id, choice: this.choice });
  private put({ sheets, active, choice }: Step) {
    this.sheets = sheets;
    this.active = sheets.some(({ id }) => id === active) ? active : sheets[0]!.id;
    if (this.active === active) this.choices.set(active, choice);
    this.lastKey = undefined;
    this.notify();
  }

  /** Başka sekmede yazılan hâl; seçim yerinde kalır. */
  refresh(sheets: readonly Sheet[]) {
    this.steps.clear();
    this.put({ sheets, active: this.active, choice: this.choice });
  }

  undo() {
    this.travel("undo");
  }
  redo() {
    this.travel("redo");
  }
  private travel(side: "undo" | "redo") {
    const next = this.steps.travel(side, this.step());
    if (!next) return;
    this.put(next);
    this.onChange();
  }

  /** Sonuçlar tablo, dil ya da gün değişince yeniden hesaplanır. */
  calc(language: string): Calc {
    const day = new Date().toDateString();
    const { calculated } = this;
    if (calculated && calculated.sheets === this.sheets && calculated.language === language && calculated.day === day) return calculated.calc;
    const calc = new Calc(this.sheets, language);
    this.calculated = { sheets: this.sheets, language, day, calc };
    return calc;
  }
}

/** Son açılan hesap tabloları. */
export class Books extends Opened<Book> {
  /** Yeni tablonun ilk sekmesinin adı. */
  firstName = "1";

  protected make(content: Json, changed: () => void) {
    return new Book(parse(content, this.firstName), changed);
  }
  protected store(book: Book) {
    return toStoredSheets(book.sheets);
  }
  protected restore(book: Book, content: Json) {
    book.change(parse(content, this.firstName));
  }
  protected refreshed(book: Book, content: Json) {
    book.refresh(parse(content, this.firstName));
  }
}

function parse(content: Json, firstName: string): Sheet[] {
  if (content !== null && (!isSheets(content) || content.v !== 1)) throw new UnreadableContent();
  return readSheets(content === null ? null : content.sheets, firstName);
}
