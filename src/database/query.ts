import { addDays, dayId } from "../editor/dates";
import { firstDayOfWeek } from "../i18n/region";
import type { Json, Page } from "../store/types";
import { fold } from "../ui/Menu";
import { canPlace,
  type DateValue,
  type Field,
  type Filter,
  isDay,
  isDone,
  isLate,
  isMulti,
  optionOf,
  TITLE,
  type Option,
  underOf,
  type Value,
  valueOf,
  type View,
} from "./model";
import { monthName } from "./month";
import { momentId, textOf } from "./values";

const EMPTINESS = ["empty", "notEmpty"];
const TEXT = ["contains", "notContains", "is", "isNot", "starts", "ends", ...EMPTINESS];
const DATE = ["is", "before", "after", "until", "since", "today", "past", "future", "thisWeek", "thisMonth", "late", ...EMPTINESS];

const MULTI = ["contains", "notContains", ...EMPTINESS];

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
  multi: MULTI,
  person: MULTI,
  relation: MULTI,
  check: ["is"],
  files: EMPTINESS,
  date: DATE,
  created: DATE.filter((op) => op !== "late" && !EMPTINESS.includes(op)),
  edited: DATE.filter((op) => op !== "late" && !EMPTINESS.includes(op)),
};

/** Yanına bir değer yazılması gerekmeyen işleçler. */
export const needsValue = (op: string) => !["today", "past", "future", "thisWeek", "thisMonth", "late", ...EMPTINESS].includes(op);

export interface Context {
  fields: Field[];
  language: string;
  now: Date;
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
  if (op === "past") return end < dayId(now);
  if (op === "future") return start > dayId(now);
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
    case "multi":
    case "person":
    case "relation": {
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
    case "person":
    case "relation":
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
export function valuesForNew(view: View, fields: Field[], now = new Date()): Record<string, Value> {
  const values: Record<string, Value> = {};
  if (view.match === "any" && view.filters.length > 1) return values;
  for (const filter of view.filters.filter(isComplete)) {
    const field = fields.find(({ id }) => id === filter.field);
    if (!field || !canPlace(field)) continue;
    const { type } = field;
    const first = Array.isArray(filter.value) ? filter.value[0] : filter.value;
    if (isMulti(field) && filter.op === "contains") values[filter.field] = [filter.value].flat().slice(0, 1) as string[];
    else if (type === "date" && ["today", "thisWeek", "thisMonth"].includes(filter.op)) values[filter.field] = { start: dayId(now) };
    else if (filter.op !== "is") continue;
    else if (type === "date") values[filter.field] = { start: first as string };
    else if (type && ["select", "status", "check", "number", "text", "url", "email", "phone"].includes(type)) values[filter.field] = first as Value;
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
    const parts = field && isMulti(field) ? (values as string[][]).flat() : values;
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

export interface Group {
  key: string;
  /** Boş değerlerin bölümünde ad yoktur. */
  name?: string;
  option?: Option;
  rows: Page[];
  /** Bu bölüme eklenen satırın alacağı değer. */
  value?: Value;
}

export const canGroup = ({ type, error }: Field) => !error && type !== "files" && type in OPERATORS;

/** Satırları alanın değerine göre böler. Birden çok etiketi olan satır her birinde görünür; boşlar sondadır. */
export function groupRows(rows: readonly Page[], field: Field, language: string): Group[] {
  const groups = new Map<string, Group>();
  const { type } = field;
  const writable = canPlace(field);
  if (type === "select" || type === "status") {
    for (const option of field.options!) groups.set(option.id, { key: option.id, name: option.name, option, rows: [], value: option.id });
  }
  const blank: Group = { key: "", rows: [] };
  const put = (row: Page, key: string, make: () => Omit<Group, "key" | "rows">) => {
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { key, rows: [], ...make() }));
    group.rows.push(row);
  };
  for (const row of rows) {
    const value = valueOf(row, field);
    if (value === undefined) blank.rows.push(row);
    else if (isMulti(field)) {
      for (const id of value as string[]) {
        const option = optionOf(field, id)!;
        put(row, id, () => ({ name: option.name, ...(type !== "relation" && { option }), ...(writable && { value: [id] }) }));
      }
    } else if (type === "check") put(row, String(value), () => ({ name: value ? "✓" : "–", ...(writable && { value }) }));
    else if (["date", "created", "edited"].includes(type)) {
      const month = (typeof value === "number" ? momentId(value) : (value as DateValue).start).slice(0, 7);
      put(row, month, () => ({ name: monthName(month, language) }));
    } else put(row, String(value), () => ({ name: textOf(row, field, language), ...(writable && { value }) }));
  }
  const list = [...groups.values()];
  if (type === "multi" || type === "person") {
    const order = new Map(field.options!.map(({ id }, i) => [id, i]));
    list.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
  } else if (type === "number") list.sort((a, b) => Number(a.key) - Number(b.key));
  else if (type === "check" || ["date", "created", "edited"].includes(type)) list.sort((a, b) => (a.key < b.key ? -1 : 1));
  else if (type !== "select" && type !== "status") list.sort((a, b) => collator(language).compare(a.name!, b.name!));
  return blank.rows.length ? [...list, blank] : list;
}

export interface Branch {
  row: Page;
  depth: number;
  /** Bütün alt görevler ve bitenleri; alt görevi yoksa boş. */
  under?: { all: number; done: number };
}

/** Alt görevleri üstlerinin altına dizer. Üstü görünmeyen satır kendi başına durur. */
export function branches(rows: readonly Page[], all: readonly Page[], fields: Field[], folded: ReadonlySet<string>): Branch[] {
  const inside = (list: readonly Page[]) => {
    const map = new Map<string, Page[]>();
    for (const row of list) {
      const under = underOf(row);
      if (!under) continue;
      const known = map.get(under);
      if (known) known.push(row);
      else map.set(under, [row]);
    }
    return map;
  };
  const every = inside(all);
  if (!every.size) return rows.map((row) => ({ row, depth: 0 }));
  const shown = inside(rows);
  const seen = new Set(rows.map(({ id }) => id));
  const result: Branch[] = [];
  const placed = new Set<string>();
  const walk = (row: Page, depth: number) => {
    if (placed.has(row.id)) return;
    placed.add(row.id);
    const under = every.get(row.id);
    result.push({ row, depth, ...(under && { under: { all: under.length, done: under.filter((each) => isDone(each, fields)).length } }) });
    if (!folded.has(row.id)) for (const child of shown.get(row.id) ?? []) walk(child, depth + 1);
  };
  for (const row of rows) if (!seen.has(underOf(row) ?? "")) walk(row, 0);
  return result;
}
