import { isFileId, readColor, type TagColor, TAG_COLORS } from "../store/look";
import type { Json, Page } from "../store/types";
import type { Problem } from "./formula";

/**
 * Veritabanı bir sayfadır: alan tanımları ve görünümleri kendinde, satırları alt sayfalarında durur.
 * Okuyucular bozuk ya da tanınmayan değeri atlar; kayıtlı hâline dokunmaz.
 */
export const DATABASE = "database";

export const FIELD_TYPES = [
  "text",
  "number",
  "select",
  "multi",
  "status",
  "date",
  "check",
  "files",
  "url",
  "email",
  "phone",
  "person",
  "relation",
  "rollup",
  "formula",
  "serial",
  "created",
  "edited",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const NUMBER_FORMATS = ["plain", "grouped", "percent", "try", "usd", "eur", "gbp", "bar", "stars"] as const;
export type NumberFormat = (typeof NUMBER_FORMATS)[number];

export interface Option {
  id: string;
  name: string;
  color: TagColor;
  /** Bu durumdaki iş bitmiş sayılır. */
  done?: true;
}

export interface Field {
  id: string;
  name: string;
  /** Bu sürümün tanımadığı tür de olduğu gibi taşınır. */
  type: FieldType | (string & {});
  format?: NumberFormat;
  options?: Option[];
  /** İlişkinin bağlandığı veritabanı. */
  to?: string;
  /** Varsa ilişki öbür veritabanındaki bu alandan okunur; bağ yalnız orada saklanır. */
  mirror?: string;
  /** Özetin okuduğu ilişki, öbür satırdaki alan ve hesap. */
  relation?: string;
  target?: string;
  how?: RollupHow;
  formula?: string;
  /** Kendiliğinden artan kimliğin sıradaki sayısı ve ön eki. */
  next?: number;
  prefix?: string;
  /** Metin sütununu asistan yazıyorsa ne yazacağı. */
  ai?: string;
  /** Yeni satırları da kendiliğinden doldurmaya başladığı an. */
  aiSince?: number;

  // Aşağıdakiler saklanmaz; `resolveFields` ekler.
  /** Hesaplanan alanın kayıttaki türü; `type` sonucun türü olur. */
  origin?: string;
  compute?: (row: Page) => Value | undefined;
  error?: FieldError;
}

export const ROLLUPS = ["show", "count", "sum", "average", "min", "max", "percent"] as const;
export type RollupHow = (typeof ROLLUPS)[number];
export type FieldError = { problem: Problem | "cycle" | "relation"; part: string; at?: number };

/** Alt görevin üstündeki satır, alanların yanında bu adla durur. */
export const UNDER = "under";
export const underOf = (row: Page) => text(record(row.props)[UNDER]) || undefined;

/** Satırın adı da bir alan gibi süzülür ve sıralanır. */
export const TITLE = "title";

export const VIEW_TYPES = ["table", "board", "calendar", "timeline", "list", "gallery", "chart", "form"] as const;
export type ViewType = (typeof VIEW_TYPES)[number];

export interface Filter {
  id: string;
  field: string;
  op: string;
  value?: Json;
}
export interface Sort {
  field: string;
  desc?: boolean;
}
export interface View {
  id: string;
  type: ViewType | (string & {});
  /** Boşsa türünün adı gösterilir; dil değişince o da değişir. */
  name: string;
  filters: Filter[];
  match: "all" | "any";
  sorts: Sort[];
  hidden: string[];
  widths: Record<string, number>;
  sums: Record<string, string>;
  /** Panonun sütunlarını, takvimin günlerini belirleyen alan. */
  by?: string;
  /** Satırları bölümlere ayıran alanlar; panoda yalnız `split` kullanılır. */
  group?: string;
  split?: string;
  /** Zaman çizelgesinin ölçeği. */
  scale?: Scale;
  chart?: ChartType;
  /** Grafikte sayılan ya da toplanan alan ve hesap. */
  measure?: ChartMeasure;
  of?: string;
  /** Formun üstündeki açıklama ve gönderince görünen yazı. */
  note?: string;
  thanks?: string;
  /** `false` ise bağlı takvimlerin etkinlikleri bu takvimde görünmez. */
  events?: false;
  /** `false` ise panonun ve galerinin kartlarında kapak görünmez. */
  covers?: false;
}
export const SCALES = ["week", "month", "quarter"] as const;
export type Scale = (typeof SCALES)[number];
export const CHARTS = ["bar", "line", "ring"] as const;
export type ChartType = (typeof CHARTS)[number];
export const MEASURES = ["count", "sum", "average"] as const;
export type ChartMeasure = (typeof MEASURES)[number];

/** `2026-12-25` veya saatiyle `2026-12-25T14:30`; hep yerel saattir. */
export type DateValue = { start: string; end?: string; repeat?: Repeat; remind?: number };
/** Kaç dakika önce hatırlatılacağı: tam vaktinde, 10 dakika, 1 saat, 1 gün önce. */
export const REMINDERS = [0, 10, 60, 1440] as const;
const MOST_REMIND = 366 * 24 * 60;
/** `weekday`: hafta içi her gün. */
export const REPEAT_UNITS = ["day", "weekday", "week", "month", "year"] as const;
export type Repeat = { every: number; unit: (typeof REPEAT_UNITS)[number] };
export type FileValue = { file: string; name: string };
export type Value = string | number | boolean | string[] | DateValue | FileValue[];

const record = (value: unknown) =>
  (typeof value === "object" && value && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);

function readOptions(value: unknown): Option[] {
  return list(value)
    .filter(({ id }) => text(id))
    .map(({ id, name, color, done }) => ({
      id: text(id),
      name: text(name),
      color: readColor(color),
      ...(done === true && { done }),
    }));
}

export const hasOptions = ({ type }: Pick<Field, "type">) => ["select", "multi", "status", "person"].includes(type);
/** Birden çok parçası olan değerler: etiketler, kişiler, bağlı satırlar. */
/** Bölüme bırakınca ya da bölümde satır açınca değeri doğrudan yazılabilir mi? Karşı ilişki öbür satırlarda durur. */
export const canPlace = ({ compute, origin, mirror }: Field) => !compute || (origin === "relation" && !mirror);

export const isMulti = ({ type }: Pick<Field, "type">) => type === "multi" || type === "person" || type === "relation";

/** Kaydın aynısından aynı liste çıkar; ekranda boşuna yeniden çizim olmaz. */
function cached<T>(read: (value: Json) => T): (value: Json) => T {
  const known = new WeakMap<object, T>();
  return (value) => {
    if (typeof value !== "object" || !value) return read(value);
    const old = known.get(value);
    if (old) return old;
    const fresh = read(value);
    known.set(value, fresh);
    return fresh;
  };
}

export const readFields = cached((value): Field[] =>
  list(value)
    .filter(({ id, type }) => text(id) && text(type))
    .map((field) => {
      const { id, name, type, format, options, to, mirror, relation, target, how, formula, next, prefix, ai, aiSince } = field;
      return {
        ...field,
        id: text(id),
        name: text(name),
        type: text(type),
        format: NUMBER_FORMATS.find((known) => known === format),
        options: hasOptions({ type: text(type) }) ? readOptions(options) : undefined,
        to: text(to) || undefined,
        mirror: text(mirror) || undefined,
        relation: text(relation) || undefined,
        target: text(target) || undefined,
        how: ROLLUPS.find((known) => known === how),
        formula: text(formula) || undefined,
        next: Number.isSafeInteger(next) ? (next as number) : undefined,
        prefix: text(prefix) || undefined,
        ai: text(ai) || undefined,
        aiSince: typeof aiSince === "number" ? aiSince : undefined,
      };
    }),
);

export const readViews = cached((value): View[] =>
  list(value)
    .filter(({ id, type }) => text(id) && text(type))
    .map((view) => ({
      ...view,
      id: text(view.id),
      type: text(view.type),
      name: text(view.name),
      filters: list(view.filters)
        .filter(({ id, field, op }) => text(id) && text(field) && text(op))
        .map((filter) => filter as unknown as Filter),
      match: view.match === "any" ? "any" : "all",
      sorts: list(view.sorts)
        .filter(({ field }) => text(field))
        .map(({ field, desc }) => ({ field: text(field), ...(desc === true && { desc }) })),
      hidden: texts(view.hidden),
      widths: Object.fromEntries(Object.entries(record(view.widths)).filter(([, width]) => typeof width === "number")) as Record<
        string,
        number
      >,
      sums: Object.fromEntries(Object.entries(record(view.sums)).filter(([, sum]) => text(sum))) as Record<string, string>,
      by: text(view.by) || undefined,
      group: text(view.group) || undefined,
      split: text(view.split) || undefined,
      scale: SCALES.find((known) => known === view.scale),
      chart: CHARTS.find((known) => known === view.chart),
      measure: MEASURES.find((known) => known === view.measure),
      of: text(view.of) || undefined,
      note: text(view.note) || undefined,
      thanks: text(view.thanks) || undefined,
      events: view.events === false ? false : undefined,
      covers: view.covers === false ? false : undefined,
    })),
);

export const newId = () => crypto.randomUUID().slice(0, 8);

export const newView = (type: ViewType, by?: string): View => ({
  id: newId(),
  type,
  name: "",
  filters: [],
  match: "all",
  sorts: [],
  hidden: [],
  widths: {},
  sums: {},
  ...(by && { by }),
});

/** Yeni seçenek, en az kullanılmış rengi alır. */
export function newOption(name: string, options: Option[]): Option {
  const uses = (color: TagColor) => options.filter((option) => option.color === color).length;
  const colors = TAG_COLORS.slice(1);
  const color = colors.reduce((best, next) => (uses(next) < uses(best) ? next : best));
  return { id: newId(), name, color };
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d)?$/;
export const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value);

/** Satırdaki değer. Alanın türüne uymuyorsa yok sayılır. */
export function valueOf(row: Page, field: Field): Value | undefined {
  if (field.compute) return field.compute(row);
  if (field.type === "created") return row.created_at;
  if (field.type === "edited") return row.edited_at;
  return readValue(record(row.props)[field.id], field);
}

function readValue(value: unknown, field: Field): Value | undefined {
  switch (field.type) {
    case "text":
    case "url":
    case "email":
    case "phone":
      return text(value) || undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "check":
      return value === true;
    case "select":
    case "status":
      return optionOf(field, value) ? (value as string) : undefined;
    case "multi":
    case "person": {
      const known = texts(value).filter((id) => optionOf(field, id));
      return known.length ? known : undefined;
    }
    case "date": {
      const { start, end, repeat, remind } = record(value);
      if (!isDay(start)) return undefined;
      const again = readRepeat(repeat);
      const before = Number.isInteger(remind) && (remind as number) >= 0 && (remind as number) <= MOST_REMIND;
      return { start, ...(isDay(end) && end >= start && { end }), ...(again && { repeat: again }), ...(before && { remind: remind as number }) };
    }
    case "files": {
      const files = list(value).filter(({ file }) => isFileId(file));
      return files.length ? files.map(({ file, name }) => ({ file: file as string, name: text(name) })) : undefined;
    }
    default:
      return undefined;
  }
}

function readRepeat(value: unknown): Repeat | undefined {
  const { every, unit } = record(value);
  const known = REPEAT_UNITS.find((each) => each === unit);
  return known && Number.isInteger(every) && (every as number) >= 1 && (every as number) <= 999 ? { every: every as number, unit: known } : undefined;
}

const byId = new WeakMap<Option[], Map<string, Option>>();
/** İlişkide binlerce satır seçenek olabilir; her değer için liste baştan taranmaz. */
export function optionOf({ options }: Field, id: unknown): Option | undefined {
  if (!options) return undefined;
  let known = byId.get(options);
  if (!known) byId.set(options, (known = new Map(options.map((option) => [option.id, option]))));
  return known.get(id as string);
}

/** İş bitmiş mi? Ne durum ne onay kutusu varsa satır bir iş sayılmaz. */
export function isDone(row: Page, fields: Field[]): boolean | undefined {
  const status = fields.find(({ type }) => type === "status");
  if (status) return !!optionOf(status, valueOf(row, status))?.done;
  const check = fields.find(({ type, compute }) => type === "check" && !compute);
  return check && valueOf(row, check) === true;
}

/** Tarihi geçmiş ve bitmemiş iş. Saat yazılmışsa saat, yazılmamışsa gün sonu beklenir. */
export function isLate(row: Page, field: Field, fields: Field[], now: string): boolean {
  const value = valueOf(row, field) as DateValue | undefined;
  if (field.type !== "date" || !value || isDone(row, fields) !== false) return false;
  const last = value.end ?? value.start;
  return last < now.slice(0, last.length);
}
