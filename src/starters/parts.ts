import { generateNKeysBetween } from "fractional-indexing";
import { type Arrow, BOARD, type Box, type Item, toStoredBoard } from "../board/model";
import type { DateValue } from "../database/model";
import { dayDate } from "../editor/dates";
import type { StoredBlock, StoredInline } from "../editor/format";
import type { StarterSet } from "../samples/plant";
import { type Cell, newSheet, putCells, SHEET, toStoredSheets } from "../sheet/model";
import type { Spot } from "../sheet/ref";
import type { TagColor } from "../store/look";
import type { Json } from "../store/types";
import { Kit } from "../templates/kit";

/*
 * Alan seçilince gelen örnek takımların ortak parçaları. Takım biçimi `src/samples/plant.ts` başında anlatılır:
 * `keep` ile işaretlenen her şey temizlemeden sonra da kalır, gerisi örnektir.
 */

export interface Options {
  turkish: boolean;
  now?: Date;
  /** Parmakla kullanılıyor; tuş, fare ve tutamak anlatılmaz. */
  touch?: boolean;
}

/** `daily`, günlük sayfaların yeridir; verilmezse "Bugün"e basınca ikinci bir Günlük açılırdı. */
export type Starter = StarterSet & { homes?: { daily?: string } };

type BaseShape = Parameters<Kit["base"]>[1];

export class StarterKit extends Kit {
  readonly stays: string[] = [];
  readonly touch: boolean;
  private readonly today: Date;

  constructor({ turkish, now = new Date(), touch = false }: Options) {
    super(turkish, now);
    this.today = now;
    this.touch = touch;
  }

  /** Temizlemeden sonra da kalacak blok. */
  keep = (block: StoredBlock): StoredBlock => (this.stays.push(block.id), block);
  /** Kalan başlık. */
  head = (tr: string, en: string) => this.keep(this.h(this.say(tr, en)));

  page = (title: string, icon: [name: string, color: TagColor], more: { parent?: string; props?: Json; style?: Json } = {}): string => {
    const id = this.add({ kind: "page", title, icon: { name: icon[0], color: icon[1] }, ...more });
    this.stays.push(id);
    return id;
  };

  /** Kendi başına duran veritabanı; sütunları kalır, satırları örnektir. `block`, bir sayfanın içinde gösterilecekse kullanılır. */
  database = (shape: BaseShape, parent: string | null = null): { id: string; block: StoredBlock } => {
    const block = this.base("", shape);
    const id = block.props!.page as string;
    this.pages.find((page) => page.id === id)!.parent = parent;
    this.stays.push(id);
    return { id, block };
  };

  /** Yapılacak, Sürüyor, Bitti. */
  state = () => ({
    type: "status" as const,
    name: this.say("Durum", "Status"),
    choices: [
      [this.say("Yapılacak", "To do"), "gray"],
      [this.say("Sürüyor", "In progress"), "blue"],
      [this.say("Bitti", "Done"), "green", true],
    ] as [string, TagColor, true?][],
  });
  stateOf = (which: "todo" | "doing" | "done") => ({ todo: this.say("Yapılacak", "To do"), doing: this.say("Sürüyor", "In progress"), done: this.say("Bitti", "Done") })[which];
  date = () => ({ type: "date" as const, name: this.say("Tarih", "Date") });
  /** Seçenekleri kişi yazar. */
  tags = () => ({ type: "multi" as const, name: this.say("Etiketler", "Tags"), choices: [] });

  board = (title: string, color: TagColor, items: Item[], parent: string | null = null): string => {
    const id = this.add({ kind: BOARD, title, icon: { name: "board", color }, parent, content: toStoredBoard(items) });
    this.stays.push(id);
    return id;
  };

  /** `null` hücre boştur. */
  sheet = (title: string, icon: string, lines: (Cell | null)[][], widths: Record<number, number>, parent: string | null = null): string => {
    const cells = lines.flatMap((line, row) => line.flatMap((cell, col): [Spot, Cell][] => (cell ? [[{ row, col }, cell]] : [])));
    const sheet = { ...putCells(newSheet(this.say("Tablo 1", "Sheet 1")), cells), widths };
    const id = this.add({ kind: SHEET, title, icon: { name: icon, color: "green" }, parent, content: toStoredSheets([sheet]) });
    this.stays.push(id);
    return id;
  };

  /** İçinde sayfa bağlantısı olan satır. */
  linked = (block: StoredBlock, ...content: StoredInline[]): StoredBlock => ({ ...block, content });

  private weekday = (after: number) => dayDate(this.day(after)).getDay();
  /** Hafta sonuna düşen gün pazartesiye kayar. İş ve Eğitim'de bugünden sonraki günler böyle verilir. */
  workday = (after: number): number => after + (after > 0 ? ({ 6: 2, 0: 1 }[this.weekday(after)] ?? 0) : 0);
  /** Sıralarını koruyan iş günleri: ikisi aynı güne kayarsa sonraki bir gün ileri gider. */
  workdays = (...after: number[]): number[] => {
    const days: number[] = [];
    for (const each of after) days.push(this.workday(Math.max(each, (days.at(-1) ?? 0) + 1)));
    return days;
  };
  /** Verilen günden önceki son iş günü; bugünden erkeni verilmez. */
  dayBefore = (after: number): number => {
    let day = after - 1;
    while (day > 0 && [0, 6].includes(this.weekday(day))) day--;
    return Math.max(0, day);
  };
  /** Bugünden sonraki ilk pazartesi (1), çarşamba (3) ... */
  next = (weekday: number): number => ((weekday - this.today.getDay() + 6) % 7) + 1;
  /** Saatli etkinlik. */
  at = (after: number, start: string, end: string, unit?: "week"): DateValue & { end: string } => ({ start: this.day(after, start), end: this.day(after, end), ...(unit && { repeat: { every: 1, unit } }) });

  /** Takımı bitirir: yan yana duran sayfalar yazıldıkları sırayla dizilir. */
  done = (id: string, homes?: Starter["homes"]): Starter => {
    for (const parent of new Set(this.pages.map((page) => page.parent))) {
      const beside = this.pages.filter((page) => page.parent === parent);
      const places = generateNKeysBetween(null, null, beside.length);
      beside.forEach((page, i) => (page.position = places[i]!));
    }
    return { id, pages: this.pages, stays: this.stays, ...(homes && { homes }) };
  };
}

export const box = (id: string, type: Box["type"], [x, y, w, h]: [number, number, number, number], text: string, color: TagColor): Box => ({ id, type, x, y, w, h, text, color });
export const arrow = (from: string, to: string): Arrow => ({ id: `${from}-${to}`, type: "arrow", from: { item: from }, to: { item: to } });
