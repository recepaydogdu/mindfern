import { addDays, dayId } from "../editor/dates";
import type { Json, Page } from "../store/types";
import { fold } from "../ui/Menu";
import {
  type DateValue,
  type Field,
  type Filter,
  isDay,
  isLate,
  optionOf,
  TITLE,
  type Value,
  valueOf,
  type View,
} from "./model";
import { momentId, textOf } from "./values";

const EMPTINESS = ["empty", "notEmpty"];
const TEXT = ["contains", "notContains", "is", "isNot", "starts", "ends", ...EMPTINESS];
const DATE = ["is", "before", "after", "until", "since", "today", "thisWeek", "thisMonth", "late", ...EMPTINESS];

/** Her alan türünde kullanılabilen süzgeç işleçleri; ilki öntanımlıdır. */
export const OPERATORS: Record<string, readonly string[]> = {
  title: TEXT,
  text: TEXT,
  url: TEXT,
  email: TEXT,
  phone: TEXT,
  number: ["is", "isNot", "gt", "lt", "gte", "lte", ...EMPTINESS],
  select: ["is", "isNot", ...EMPTINESS],
  status: ["is", "isNot", ...EMPTINESS],
  multi: ["contains", "notContains", ...EMPTINESS],
  check: ["is"],
  files: EMPTINESS,
  date: DATE,
  created: DATE.filter((op) => op !== "late" && !EMPTINESS.includes(op)),
  edited: DATE.filter((op) => op !== "late" && !EMPTINESS.includes(op)),
};

/** Yanına bir değer yazılması gerekmeyen işleçler. */
export const needsValue = (op: string) => !["today", "thisWeek", "thisMonth", "late", ...EMPTINESS].includes(op);

export interface Context {
  fields: Field[];
  language: string;
  now: Date;
}

/** Haftanın ilk günü: 1 pazartesi, 7 pazar. */
export function firstDayOfWeek(language: string): number {
  const locale = new Intl.Locale(language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}

export function weekStart(date: Date, language: string): Date {
  return addDays(date, -((date.getDay() - (firstDayOfWeek(language) % 7) + 7) % 7));
}

function matchesDate(op: string, wanted: Json | undefined, value: DateValue, { now, language }: Context) {
  const start = value.start.slice(0, 10);
  const end = (value.end ?? value.start).slice(0, 10);
  // Birkaç gün süren iş, o günlerin hepsinde sayılır.
  const within = (from: string, to: string) => start <= to && end >= from;
  if (op === "today") return within(dayId(now), dayId(now));
  if (op === "thisWeek") {
    const first = weekStart(now, language);
    return within(dayId(first), dayId(addDays(first, 6)));
  }
  if (op === "thisMonth") {
    const month = dayId(now).slice(0, 7);
    return within(`${month}-01`, `${month}-31`);
  }
  if (!isDay(wanted)) return true;
  if (op === "is") return within(wanted, wanted);
  if (op === "before") return start < wanted;
  if (op === "after") return end > wanted;
  if (op === "until") return start <= wanted;
  return end >= wanted;
}

function matchesText(op: string, wanted: string, value: string) {
  const [a, b] = [fold(value), fold(wanted)];
  if (op === "contains") return a.includes(b);
  if (op === "notContains") return !a.includes(b);
  if (op === "is") return a === b;
  if (op === "isNot") return a !== b;
  if (op === "starts") return a.startsWith(b);
  return a.endsWith(b);
}

function matchesNumber(op: string, wanted: number, value: number | undefined) {
  if (op === "isNot") return value !== wanted;
  if (value === undefined) return false;
  if (op === "is") return value === wanted;
  if (op === "gt") return value > wanted;
  if (op === "lt") return value < wanted;
  return op === "gte" ? value >= wanted : value <= wanted;
}

/** Değeri henüz seçilmemiş süzgeç hiçbir satırı gizlemez. */
export const isComplete = ({ op, value }: Filter) =>
  !needsValue(op) || (value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && !value.length));

export function matches(row: Page, filter: Filter, context: Context): boolean {
  const { op, value: wanted } = filter;
  const title = filter.field === TITLE;
  const field = context.fields.find(({ id }) => id === filter.field);
  const type = title ? TITLE : field?.type;
  // Silinmiş alanın veya bu türde olmayan işlecin süzgeci uygulanmaz.
  if (!type || !OPERATORS[type]?.includes(op) || !isComplete(filter)) return true;
  const value = title ? row.title || undefined : valueOf(row, field!);
  if (op === "empty") return value === undefined;
  if (op === "notEmpty") return value !== undefined;
  switch (type) {
    case "number":
      return typeof wanted !== "number" || matchesNumber(op, wanted, value as number | undefined);
    case "check":
      return value === (wanted === true);
    case "select":
    case "status":
    case "multi": {
      const chosen = [value ?? []].flat() as string[];
      const asked = [wanted].flat();
      return asked.some((id) => chosen.includes(id as string)) === (op === "is" || op === "contains");
    }
    case "date":
      if (op === "late") return isLate(row, field!, context.fields, momentId(context.now));
      return value !== undefined && matchesDate(op, wanted, value as DateValue, context);
    case "created":
    case "edited":
      return matchesDate(op, wanted, { start: momentId(value as number) }, context);
    default:
      return typeof wanted !== "string" || matchesText(op, wanted, (value as string | undefined) ?? "");
  }
}

const collators = new Map<string, Intl.Collator>();
const collator = (language: string) => {
  let found = collators.get(language);
  if (!found) collators.set(language, (found = new Intl.Collator(language, { numeric: true, sensitivity: "base" })));
  return found;
};

/** Sıralamada karşılaştırılan değer. Boşlar `undefined` olur ve hep sonda durur. */
function sortKey(row: Page, field: Field | undefined): string | number | undefined {
  if (!field) return row.title || undefined;
  const value = valueOf(row, field);
  if (value === undefined) return undefined;
  switch (field.type) {
    case "select":
    case "status":
      return field.options!.findIndex(({ id }) => id === value);
    case "multi":
      return (value as string[]).map((id) => optionOf(field, id)!.name).join(", ");
    case "date":
      return (value as DateValue).start;
    case "check":
      return value ? 1 : 0;
    case "files":
      return (value as unknown[]).length;
    default:
      return value as string | number;
  }
}

/** Görünümün satırları: önce süzgeç, sonra arama, sonra sıralama. Sıralama yoksa eldeki sıra korunur. */
export function selectRows(rows: readonly Page[], view: View, context: Context, search = ""): Page[] {
  const active = view.filters.filter(isComplete);
  const wanted = fold(search.trim());
  const { fields, language } = context;
  const found = rows.filter((row) => {
    if (row.template) return false;
    if (active.length) {
      const test = (filter: Filter) => matches(row, filter, context);
      if (!(view.match === "any" ? active.some(test) : active.every(test))) return false;
    }
    if (!wanted) return true;
    return fold(row.title).includes(wanted) || fields.some((field) => fold(textOf(row, field, language)).includes(wanted));
  });
  const sorts = view.sorts
    .map(({ field, desc }) => ({ field: fields.find(({ id }) => id === field), title: field === TITLE, desc }))
    .filter(({ field, title }) => field || title);
  if (!sorts.length) return found;
  const { compare } = collator(language);
  const keys = new Map(found.map((row) => [row, sorts.map(({ field }) => sortKey(row, field))]));
  return found.sort((a, b) => {
    const [left, right] = [keys.get(a)!, keys.get(b)!];
    for (const [i, { desc }] of sorts.entries()) {
      const [x, y] = [left[i], right[i]];
      if (x === y) continue;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      const order = typeof x === "number" && typeof y === "number" ? x - y : compare(String(x), String(y));
      if (order) return desc ? -order : order;
    }
    return 0;
  });
}

/** Eşitlik süzgeçli görünüme eklenen yeni satır, hemen gözden kaybolmasın diye o değerleri alır. */
export function valuesForNew(view: View, fields: Field[]): Record<string, Value> {
  const values: Record<string, Value> = {};
  if (view.match === "any" && view.filters.length > 1) return values;
  for (const filter of view.filters.filter(isComplete)) {
    const type = fields.find(({ id }) => id === filter.field)?.type;
    const first = Array.isArray(filter.value) ? filter.value[0] : filter.value;
    if (type === "multi" && filter.op === "contains") values[filter.field] = [filter.value].flat().slice(0, 1) as string[];
    else if (filter.op !== "is") continue;
    else if (type === "date") values[filter.field] = { start: first as string };
    else if (type && ["select", "status", "check", "number"].includes(type)) values[filter.field] = first as Value;
  }
  return values;
}

export const SUMMARIES = [
  "count",
  "filled",
  "empty",
  "unique",
  "sum",
  "average",
  "median",
  "min",
  "max",
  "checked",
  "checkedPercent",
] as const;
export type Summary = (typeof SUMMARIES)[number];

export function summariesOf(type: string): readonly Summary[] {
  if (type === "check") return ["count", "checked", "checkedPercent"];
  if (type === "number") return SUMMARIES.slice(0, 9);
  if (type === "date" || type === "created" || type === "edited") return ["count", "filled", "empty", "unique", "min", "max"];
  return SUMMARIES.slice(0, 4);
}

/** Sütunun altındaki hesap. Hesaplanacak değer yoksa `undefined`. */
export function summarize(rows: readonly Page[], field: Field | undefined, summary: string): number | string | undefined {
  if (summary === "count") return rows.length;
  const all = rows.map((row) => (field ? valueOf(row, field) : row.title || undefined));
  if (summary === "checked") return all.filter((value) => value === true).length;
  if (summary === "checkedPercent") return rows.length ? (all.filter((value) => value === true).length / rows.length) * 100 : undefined;
  const values = all.filter((value) => value !== undefined);
  if (summary === "filled") return values.length;
  if (summary === "empty") return all.length - values.length;
  if (summary === "unique") {
    // Çoklu seçimde tek tek etiketler sayılır.
    const parts = field?.type === "multi" ? (values as string[][]).flat() : values;
    return new Set(parts.map((value) => (typeof value === "object" ? JSON.stringify(value) : value))).size;
  }
  if (field?.type === "date" || field?.type === "created" || field?.type === "edited") {
    const days = values.map((value) => (typeof value === "number" ? momentId(value) : (value as DateValue).start)).sort();
    return summary === "min" ? days[0] : days.at(-1);
  }
  const numbers = (values as number[]).sort((a, b) => a - b);
  if (!numbers.length) return undefined;
  const sum = numbers.reduce((total, value) => total + value, 0);
  const middle = numbers.length >> 1;
  switch (summary) {
    case "sum":
      return tidy(sum);
    case "average":
      return tidy(sum / numbers.length);
    case "median":
      return numbers.length % 2 ? numbers[middle] : tidy((numbers[middle - 1]! + numbers[middle]!) / 2);
    case "min":
      return numbers[0];
    case "max":
      return numbers.at(-1);
    default:
      return undefined;
  }
}

/** 0,1 + 0,2 sonucu 0,30000000000000004 görünmesin. */
const tidy = (value: number) => Number(value.toPrecision(12));
