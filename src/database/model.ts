import { isFileId, readColor, type TagColor, TAG_COLORS } from "../store/look";
import type { Json, Page } from "../store/types";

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
}

/** Satırın adı da bir alan gibi süzülür ve sıralanır. */
export const TITLE = "title";

export const VIEW_TYPES = ["table", "board", "calendar", "list", "gallery"] as const;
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
}

/** `2026-12-25` veya saatiyle `2026-12-25T14:30`; hep yerel saattir. */
export type DateValue = { start: string; end?: string };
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

export const hasOptions = ({ type }: Pick<Field, "type">) => type === "select" || type === "multi" || type === "status";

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
      const { id, name, type, format, options } = field;
      return {
        ...field,
        id: text(id),
        name: text(name),
        type: text(type),
        format: NUMBER_FORMATS.find((known) => known === format),
        options: hasOptions({ type: text(type) }) ? readOptions(options) : undefined,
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
      return field.options!.some(({ id }) => id === value) ? (value as string) : undefined;
    case "multi": {
      const known = texts(value).filter((id) => field.options!.some((option) => option.id === id));
      return known.length ? known : undefined;
    }
    case "date": {
      const { start, end } = record(value);
      if (!isDay(start)) return undefined;
      return isDay(end) && end >= start ? { start, end } : { start };
    }
    case "files": {
      const files = list(value).filter(({ file }) => isFileId(file));
      return files.length ? files.map(({ file, name }) => ({ file: file as string, name: text(name) })) : undefined;
    }
    default:
      return undefined;
  }
}

export const optionOf = (field: Field, id: unknown) => field.options?.find((option) => option.id === id);

/** İş bitmiş mi? Ne durum ne onay kutusu varsa satır bir iş sayılmaz. */
export function isDone(row: Page, fields: Field[]): boolean | undefined {
  const status = fields.find(({ type }) => type === "status");
  if (status) return !!optionOf(status, valueOf(row, status))?.done;
  const check = fields.find(({ type }) => type === "check");
  return check && valueOf(row, check) === true;
}

/** Tarihi geçmiş ve bitmemiş iş. Saat yazılmışsa saat, yazılmamışsa gün sonu beklenir. */
export function isLate(row: Page, field: Field, fields: Field[], now: string): boolean {
  const value = valueOf(row, field) as DateValue | undefined;
  if (field.type !== "date" || !value || isDone(row, fields) !== false) return false;
  const last = value.end ?? value.start;
  return last < now.slice(0, last.length);
}
