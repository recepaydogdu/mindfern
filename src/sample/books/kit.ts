import { BOARD, type Box, type Item, toStoredBoard } from "../../board/model";
import { type DateValue, TITLE } from "../../database/model";
import { dayDate } from "../../editor/dates";
import type { StoredBlock, StoredInline } from "../../editor/format";
import { type Cell, type CellStyle, newSheet, putCells, SHEET, toStoredSheets } from "../../sheet/model";
import type { Spot } from "../../sheet/ref";
import type { Cover, TagColor } from "../../store/look";
import type { Json } from "../../store/types";
import { type Options, StarterKit } from "../../starters/parts";
import type { Book } from "../book";

/*
 * Dolu defterleri kısa yazmaya yarayan parçalar. Yazılar (Türkçesi, English) çiftidir. Sayfaların defterde bir adı (`key`) olur;
 * yazının içinde [[ad]] o sayfaya bağlantı, [[@3]] üç gün sonrasının tarihi olur. Olmayan ada verilen bağlantı hata atar.
 */

type Pair = readonly [tr: string, en: string];
type Shape = Parameters<StarterKit["base"]>[1];
interface Place {
  /** Üst sayfanın adı. */
  in?: string;
  /** Kaç gün önce yazıldı. */
  ago?: number;
  pinned?: true;
  /** İçindeki kutular ana sayfada bekleyen iş sayılmaz. */
  uncounted?: true;
  cover?: Cover;
  props?: Json;
}
const DAY = 86_400_000;
const LINK = /(\[\[@?[\w-]+\]\])/;

export class BookKit extends StarterKit {
  private readonly keys = new Map<string, string>();
  private readonly time: number;
  constructor(options: Options) {
    const now = options.now ?? new Date();
    super({ ...options, now });
    this.time = now.getTime();
  }

  idOf = (key: string): string => {
    const id = this.keys.get(key);
    if (!id) throw new Error(`Defterde böyle bir sayfa yok: ${key}`);
    return id;
  };
  private seen = (ago = 0) => ({ created_at: this.time - (ago + 20) * DAY, edited_at: this.time - ago * DAY });
  private place = ({ in: parent, ago, pinned, uncounted, cover, props }: Place) => ({
    ...this.seen(ago),
    parent: parent ? this.idOf(parent) : null,
    ...(pinned && { pinned }),
    ...(uncounted && { style: { uncounted } }),
    ...(cover && { cover: cover as unknown as Json }),
    ...(props && { props }),
  });

  note = (key: string, [tr, en]: Pair, [name, color]: [string, TagColor], where: Place, blocks: StoredBlock[]) => {
    const id = this.add({ kind: "page", title: this.say(tr, en), icon: { name, color }, ...this.place(where) });
    this.keys.set(key, id);
    this.finish(id, blocks);
  };
  /** Veritabanı; satırları son günlerde tek tek eklenmiş görünür. `block`, sayfanın içinde gösterilecekse kullanılır. */
  /** `widths`, tabloda önce adın sonra alanların genişliğidir. */
  list = (key: string, shape: Shape, where: Place = {}, widths: number[] = []): StoredBlock => {
    const from = this.pages.length;
    const block = this.base("", shape);
    const [page, ...rows] = this.pages.slice(from);
    Object.assign(page!, this.place(where));
    rows.forEach((row, i) => Object.assign(row, { ...this.seen(1 + (i % 9)), created_at: this.time - 30 * DAY + i * 60_000 }));
    if (widths.length) {
      const columns = [TITLE, ...(page!.fields as { id: string }[]).map(({ id }) => id)];
      for (const view of page!.views as Record<string, Json>[]) if (view.type === "table") view.widths = Object.fromEntries(widths.map((width, i) => [columns[i]!, width]));
    }
    this.keys.set(key, page!.id);
    return block;
  };
  draw = (key: string, [tr, en]: Pair, color: TagColor, where: Place, items: Item[]) => {
    this.keys.set(key, this.add({ kind: BOARD, title: this.say(tr, en), icon: { name: "board", color }, content: toStoredBoard(items), ...this.place(where) }));
  };
  /** Birden çok sekmeli hesap tablosu. */
  sums = (key: string, [tr, en]: Pair, icon: [string, TagColor], where: Place, tabs: { name: string; lines: (Cell | null)[][]; widths?: Record<number, number> }[]) => {
    const sheets = tabs.map(({ name, lines, widths = {} }) => {
      const cells = lines.flatMap((line, row) => line.flatMap((cell, col): [Spot, Cell][] => (cell ? [[{ row, col }, cell]] : [])));
      return { ...putCells(newSheet(name), cells), widths };
    });
    this.keys.set(key, this.add({ kind: SHEET, title: this.say(tr, en), icon: { name: icon[0], color: icon[1] }, content: toStoredSheets(sheets), ...this.place(where) }));
  };
  /** Tablonun başlık satırı; ilk sütun dışındakiler sağa yaslıdır. */
  top = (fill: TagColor, ...names: string[]): Cell[] => names.map((v, i) => ({ v, s: { b: true, fill, ...(i > 0 && { a: "right" as const }) } }));
  sum = (column: string, from: number, to: number, s: CellStyle = {}): Cell => ({ f: `=${this.say("TOPLA", "SUM")}(${column}${from}:${column}${to})`, s: { ...s, b: true } });
  hint = (tr: string, en: string): Cell => ({ v: this.say(tr, en), s: { i: true } });

  /* Yazı satırları */
  P = (tr: string, en: string) => this.p(this.say(tr, en));
  H = (tr: string, en: string) => this.h(this.say(tr, en));
  L = (tr: string, en: string) => this.li(this.say(tr, en));
  T = (tr: string, en: string, done = false) => this.todo(this.say(tr, en), done);
  N = (tr: string, en: string) => this.step(this.say(tr, en));
  Q = (tr: string, en: string) => this.quote(this.say(tr, en));
  F = (tr: string, en: string, ...inside: StoredBlock[]) => this.fold(this.say(tr, en), ...inside);
  math = (tex: string): StoredBlock => ({ ...this.p(), type: "math", props: { tex } });
  try = () => this.h(this.say("Bunu dene", "Try this"), 3);
  /** "Buradan bak"ın her alanda aynı olan sonu. */
  slash = () =>
    this.touch
      ? this.T("Bir satıra dokun, alttaki çubukta **+** düğmesine bas ve listeden bir şey seç", "Tap a line, press **+** in the bar at the bottom and pick something from the list")
      : this.T("En alttaki boş satıra tıkla, **/** yaz ve listeden bir şey seç", "Click the empty line at the bottom, type **/** and pick something from the list");
  yours = (tr: string, en: string) =>
    this.P(`Burası dolu bir örnek defter: ${tr}. **Her şeyi değiştirebilirsin.** Yazdıkların bu örnekte kalır, kapatınca silinir.`, `This is a sample notebook, already filled in: ${en}. **Change anything you like.** What you type stays in this sample and is erased when you close it.`);

  /* Günler */
  dayOfWeek = (after: number) => dayDate(this.day(after)).getDay();
  isWeekend = (after: number) => [0, 6].includes(this.dayOfWeek(after));
  /** Bugünden önceki iş günleri, yakından uzağa. Hafta sonuna düşen cumaya çekilir, ikisi aynı güne gelmez. */
  before = (...ago: number[]): number[] => {
    const days: number[] = [];
    for (const each of ago) {
      let day = Math.min(-each, (days.at(-1) ?? 0) - 1);
      while (this.isWeekend(day)) day--;
      days.push(day);
    }
    return days;
  };

  /** Haftalık etkinlik. Takvim tekrarı yalnız ilk gününde gösterir; geçmiş haftalar kendi satırlarıyla gelir. */
  weekly = (title: string, weekday: number, from: string, to: string, place: string, weeks = 4): [string, { day: DateValue; place: string }][] => {
    const next = this.next(weekday);
    const past = Array.from({ length: weeks }, (_, i): [string, { day: DateValue; place: string }] => [title, { day: this.at(next - 7 * (i + 1), from, to), place }]);
    return [[title, { day: this.at(next, from, to, "week"), place }], ...past];
  };

  private resolve = (value: Json): Json => {
    if (Array.isArray(value)) return value.flatMap((item) => this.inline(item) ?? [this.resolve(item)]);
    if (typeof value === "string") {
      const [, key] = /^\[\[([\w-]+)\]\]$/.exec(value) ?? [];
      return key ? this.idOf(key) : value;
    }
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, this.resolve(item)]));
  };
  /** Bağlantı ya da tarih geçen yazı parçası bölünür. */
  private inline = (item: Json): Json[] | undefined => {
    if (typeof item !== "object" || item === null || Array.isArray(item) || typeof item.text !== "string" || "type" in item || !LINK.test(item.text)) return undefined;
    return item.text
      .split(LINK)
      .filter(Boolean)
      .map((text): StoredInline => {
        if (!LINK.test(text)) return { ...item, text } as StoredInline;
        const key = text.slice(2, -2);
        return key.startsWith("@") ? { date: this.day(Number(key.slice(1))) } : { page: this.idOf(key) };
      }) as unknown as Json[];
  };

  /** Defteri bitirir; `more` içindeki adlar kimliğe çevrilir. */
  book = (start: string, { homes = {}, busy = [], recent = [], open = [], ...more }: Omit<Book, "pages" | "start" | "settings"> & { /** Ağaçta açık duranlar. */ open?: readonly string[] }): Book => {
    for (const page of this.pages) page.content = this.resolve(page.content);
    return {
      pages: this.done("sample").pages,
      start: this.idOf(start),
      homes: Object.fromEntries(Object.entries(homes).map(([name, key]) => [name, this.idOf(key)])),
      busy: busy.map(this.idOf),
      recent: recent.map(this.idOf),
      settings: { expanded: open.map(this.idOf) },
      ...more,
    };
  };
}

export const page = (id: string, [x, y, w, h]: [number, number, number, number], key: string): Box => ({ id, type: "page", x, y, w, h, page: `[[${key}]]` });
