import { type DateValue, DATABASE, type Field, isDone, readFields, type Value, valueOf } from "../database/model";
import { nextDate } from "../database/repeat";
import { addDays, dayDate, dayId } from "../editor/dates";
import { isSample } from "../samples/mark";
import type { OpenTask, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { homesOf } from "./capture";

/** Tarihi ya da bitti durumu olan bir veritabanı satırı. */
export interface Item {
  row: Page;
  database: Page;
  fields: Field[];
  date?: Field;
  value?: DateValue;
  done?: boolean;
}

/** `2026-12-25T14:20`; tarih değerleriyle doğrudan karşılaştırılır. */
export const minuteId = (now: Date) =>
  `${dayId(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

const hasTime = (value: DateValue) => value.start.length > 10;

/** Sayfa sahibi "Görevlerini say" seçeneğini kapattıysa işleri ana sayfada görünmez. */
export const isCounted = (page: Page | undefined) => (page?.style as { uncounted?: unknown } | null | undefined)?.uncounted !== true;

export function readItems(space: Workspace): Item[] {
  // Harcamanın tarihi yapılacak bir şey göstermez.
  const { budget } = homesOf(space);
  return space
    .livePages()
    .filter((page) => page.kind === DATABASE && !page.template && page.id !== budget && isCounted(page))
    .flatMap((database) => {
      const fields = readFields(database.fields);
      const date = fields.find(({ type }) => type === "date");
      return space
        .children(database.id)
        .filter((row) => !row.template && !isSample(row))
        .map((row) => ({ row, database, fields, date, value: date && (valueOf(row, date) as DateValue | undefined), done: isDone(row, fields) }));
    });
}

/** Bekleyen işler: günü gelmiş ya da geçmiş olanlar ve hızlı notla eklenen tarihsizler. Geciken başta. */
export function waiting(items: Item[], now: Date, taskHome?: string): Item[] {
  const today = dayId(now);
  return items
    .filter(({ done, value, database }) => done === false && (value ? value.start.slice(0, 10) <= today : database.id === taskHome))
    .sort((a, b) => (a.value?.start ?? "9") .localeCompare(b.value?.start ?? "9") || a.row.created_at - b.row.created_at);
}

export type Coming = Item & { value: DateValue };

/** Bundan sonra olacaklar, en yakını başta. Tekrarlayan etkinliğin sıradaki günü alınır. */
export function upcoming(items: Item[], now: Date): Coming[] {
  const minute = minuteId(now);
  const today = dayId(now);
  return items
    .flatMap((item) => {
      const { value, done } = item;
      if (!value || done === true) return [];
      // Bugünün işi zaten bekleyenlerde durur.
      if (done === false && value.start.slice(0, 10) <= today) return [];
      const last = value.end ?? value.start;
      const over = last < minute.slice(0, last.length);
      if (!over) return [{ ...item, value }];
      if (!value.repeat) return [];
      let turn = nextDate(value, value.repeat, now);
      if (hasTime(turn) && (turn.end ?? turn.start) < minute) turn = nextDate(turn, value.repeat, addDays(now, 1));
      return [{ ...item, value: turn }];
    })
    .sort((a, b) => a.value.start.localeCompare(b.value.start) || a.row.title.localeCompare(b.row.title));
}

const EXAM = /(^|[^\p{L}])(sınav|vize|final|exam|midterm)/iu;
const EXAM_DAYS = 60;
export const daysUntil = (day: string, now: Date) => Math.round((dayDate(day.slice(0, 10)).getTime() - dayDate(dayId(now)).getTime()) / 86_400_000);

/** En yakın sınav ve kalan gün. */
export function nextExam(coming: Coming[], now: Date): { row: Page; days: number } | undefined {
  const found = coming.find(({ row }) => EXAM.test(row.title));
  const days = found && daysUntil(found.value.start, now);
  return found && days! <= EXAM_DAYS ? { row: found.row, days: days! } : undefined;
}

const DAY_STARTS = 9 * 60;
const DAY_ENDS = 21 * 60;
const SLOT = 60;
const MOST_PLANNED = 6;
const toMinutes = (at: string) => Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
const toTime = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Bugüne yerleştirilen iş: var olan bir satır ya da sayfadaki bir yapılacak. */
export interface Planned {
  id: string;
  title: string;
  start: string;
  end: string;
  /** Satırın yeni tarihi. */
  values: Record<string, Value>;
  /** Sayfadaki yapılacaksa kabul edilince kendi satırı açılır. */
  todo?: OpenTask;
}

/** Sayfadaki yapılacaktan açılan satırın, o kutuyu gösterdiği yer. */
export const TODO = "todo";
export const todoKey = ({ page, block }: Pick<OpenTask, "page" | "block">) => `${page} ${block}`;
export const todoOf = (row: Page) => {
  const key = (row.props as Record<string, unknown> | null)?.[TODO];
  return typeof key === "string" ? key : undefined;
};

/** Takvime eklenmiş ve bitmemiş yapılacak, satırıyla birlikte ikinci kez sayılmaz. */
export function unplanned(todos: readonly OpenTask[], items: Item[]): OpenTask[] {
  const taken = new Set(items.flatMap(({ row, done }) => (done === false && todoOf(row)) || []));
  return taken.size ? todos.filter((todo) => !taken.has(todoKey(todo))) : [...todos];
}

/** Sabah özetinde sayılan yapılacakların yazıları. */
export const waitingTodos = (space: Workspace, tasks: readonly OpenTask[], untitled: string): string[] =>
  unplanned(tasks, readItems(space))
    .filter(({ host }) => space.isLive(host) && !space.inTemplate(host) && isCounted(space.page(host)))
    .map(({ text }) => text || untitled);

/** Saati olmayan işleri, sonra sayfalardaki yapılacakları bugünün boş saatlerine birer saatlik yerleştirir. */
export function planDay(items: Item[], now: Date, taskHome?: string, events: { start: string; end?: string }[] = [], todos: readonly OpenTask[] = []): Planned[] {
  const today = dayId(now);
  const busy = [...items, ...events.map((value): Pick<Item, "value" | "done"> => ({ value }))].flatMap(({ value, done }) => {
    if (!value || done === true || !hasTime(value) || value.start.slice(0, 10) !== today) return [];
    const from = toMinutes(value.start);
    const end = value.end && value.end.length > 10 && value.end.slice(0, 10) === today ? toMinutes(value.end) : from + SLOT;
    return [{ from, end }];
  });
  const wanted = [
    // Birkaç güne yayılan işe saat verilmez.
    ...waiting(items, now, taskHome).flatMap(({ row, date, value }) => (!date || row.locked || value?.end || (value && hasTime(value)) ? [] : [{ row, date, value }])),
    ...unplanned(todos, items).filter(({ text }) => text.trim()),
  ].slice(0, MOST_PLANNED);
  let at = Math.max(DAY_STARTS, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30);
  const plan: Planned[] = [];
  for (const each of wanted) {
    for (let clash; (clash = busy.find(({ from, end }) => at < end && at + SLOT > from)); ) at = Math.ceil(clash.end / 30) * 30;
    if (at + SLOT > DAY_ENDS) break;
    const when = { start: `${today}T${toTime(at)}`, end: `${today}T${toTime(at + SLOT)}` };
    if ("row" in each) {
      const { row, date, value } = each;
      plan.push({ id: row.id, title: row.title, ...when, values: { [date.id]: { ...when, ...(value?.repeat && { repeat: value.repeat }), ...(value?.remind !== undefined && { remind: value.remind }) } } });
    } else plan.push({ id: todoKey(each), title: each.text.trim(), ...when, values: {}, todo: each });
    at += SLOT;
  }
  return plan;
}
