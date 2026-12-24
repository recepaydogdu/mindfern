import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { compile, type Env, FormulaError, type Kind, type Result, type Source } from "./formula";
import {
  DATABASE,
  type DateValue,
  type Field,
  type FieldError,
  type FileValue,
  isDone,
  optionOf,
  type Option,
  readFields,
  TITLE,
  type Value,
  valueOf,
} from "./model";
import { dateLabel, editNumber, momentId } from "./values";

/** İlişki, özet, formül ve kimlik: kayıtta değeri olmayan ya da başka satırlara bakan türler. */
export const isComputed = (type: string) => ["relation", "rollup", "formula", "serial"].includes(type);

/** Şablonlar satır sayılmaz. */
export const rowsOf = (space: Workspace, database: string) => space.children(database).filter((row) => !row.template);

/** Formülde satırın adı iki dildeki yazılışıyla da bulunur. */
const TITLES: Source[] = ["Ad", "Name", "Başlık", "Title"].map((name) => ({ id: TITLE, name, kind: "text" }));

const kindOf = ({ type }: Field): Kind | undefined => {
  switch (type) {
    case "number":
    case "check":
    case "date":
      return type as Kind;
    case "created":
    case "edited":
      return "date";
    case "multi":
    case "person":
    case "relation":
    case "files":
      return "list";
    case "text":
    case "url":
    case "email":
    case "phone":
    case "select":
    case "status":
      return "text";
    default:
      return undefined;
  }
};

/** Alanın değerinin formüldeki hâli. */
function resultOf(row: Page, field: Field): Result {
  const value = valueOf(row, field);
  if (value === undefined) return undefined;
  switch (field.type) {
    case "created":
    case "edited":
      return { start: momentId(value as number) };
    case "select":
    case "status":
      return optionOf(field, value)!.name;
    case "multi":
    case "person":
    case "relation":
      return (value as string[]).map((id) => optionOf(field, id)!.name);
    case "files":
      return (value as FileValue[]).map(({ name }) => name);
    default:
      return value as Result;
  }
}

interface Known {
  version: number;
  minute: number;
  language: string;
  fields: Map<string, Field>;
  lists: Map<string, Field[]>;
}
const known = new WeakMap<Workspace, Known>();

/**
 * Veritabanının alanları; hesaplananlar sonuçlarının türüne bürünür ve değerlerini kendileri verir.
 * Böylece süzgeç, sıralama ve görünümler onları sıradan alan gibi okur. Kayda bu hâlleri yazılmaz.
 */
export function resolveFields(space: Workspace, database: Page, language: string): Field[] {
  const raw = readFields(database.fields);
  if (!raw.some(({ type }) => isComputed(type))) return raw;
  const cache = cacheOf(space, language);
  let list = cache.lists.get(database.id);
  if (!list) cache.lists.set(database.id, (list = raw.map((field) => resolve(space, database.id, field, cache, new Set()))));
  return list;
}

/** Henüz kaydedilmemiş formülü dener; hatası varsa sonuçta durur. */
export function tryFormula(space: Workspace, database: Page, field: Field, language: string): Field {
  const siblings = readFields(database.fields).filter(({ id }) => id !== field.id);
  const cache = { ...cacheOf(space, language), fields: new Map() };
  return formula(field, siblings, (id) => resolve(space, database.id, siblings.find((each) => each.id === id)!, cache, new Set([`${database.id}/${field.id}`])), language);
}

/** Sayfalar ya da dakika değişince hepsi yeniden hesaplanır. */
function cacheOf(space: Workspace, language: string): Known {
  const minute = Math.floor(Date.now() / 60_000);
  const old = known.get(space);
  if (old && old.version === space.version && old.minute === minute && old.language === language) return old;
  const fresh = { version: space.version, minute, language, fields: new Map(), lists: new Map() };
  known.set(space, fresh);
  return fresh;
}

const failed = (field: Field, error: FieldError): Field => ({ ...field, origin: field.type, type: "text", error, compute: () => undefined });

/** Her satırın değeri bir kez hesaplanır. */
function remember(work: (row: Page) => Value | undefined): (row: Page) => Value | undefined {
  const values = new Map<string, Value | undefined>();
  return (row) => {
    if (values.has(row.id)) return values.get(row.id);
    const value = work(row);
    values.set(row.id, value);
    return value;
  };
}

function resolve(space: Workspace, database: string, field: Field, cache: Known, open: Set<string>): Field {
  if (!isComputed(field.type)) return field;
  const key = `${database}/${field.id}`;
  const old = cache.fields.get(key);
  if (old) return old;
  // Kendi sonucuna dönen alan hesaplanamaz.
  if (open.has(key)) return failed(field, { problem: "cycle", part: field.name });
  open.add(key);
  const fresh = build(space, database, field, cache, open);
  open.delete(key);
  // Döngünün ortasında bulunan sonuç, başka yerden bakınca da aynıdır: ikisi de hatalıdır.
  cache.fields.set(key, fresh);
  return fresh;
}

function build(space: Workspace, database: string, field: Field, cache: Known, open: Set<string>): Field {
  const origin = field.type;
  if (origin === "serial") {
    const read = (row: Page) => {
      const number = (row.props as Record<string, unknown> | null)?.[field.id];
      return typeof number === "number" ? number : undefined;
    };
    if (!field.prefix) return { ...field, origin, type: "number", compute: read };
    return {
      ...field,
      origin,
      type: "text",
      compute: (row) => {
        const number = read(row);
        return number === undefined ? undefined : `${field.prefix}-${number}`;
      },
    };
  }
  if (origin === "relation") return relation(space, database, field);
  const siblings = readFields(space.page(database)!.fields);
  const sibling = (id: string | undefined) => {
    const found = siblings.find((each) => each.id === id);
    return found && resolve(space, database, found, cache, open);
  };
  if (origin === "rollup") return rollup(space, field, sibling(field.relation), cache, open);
  return formula(field, siblings, sibling, cache.language);
}

function relation(space: Workspace, database: string, field: Field): Field {
  const target = field.to ? space.page(field.to) : undefined;
  if (target?.kind !== DATABASE || target.trashed_at !== null) return failed(field, { problem: "relation", part: field.name });
  const rows = rowsOf(space, target.id);
  const options: Option[] = rows.map(({ id, title }) => ({ id, name: title, color: "gray" }));
  const linked = (row: Page, key: string) => {
    const ids = (row.props as Record<string, unknown> | null)?.[key];
    return Array.isArray(ids) ? (ids as unknown[]) : [];
  };
  if (!field.mirror) {
    const shown: Field = { ...field, origin: field.type, options };
    return {
      ...shown,
      compute: remember((row) => {
        const ids = linked(row, field.id).filter((id) => optionOf(shown, id)) as string[];
        return ids.length ? ids : undefined;
      }),
    };
  }
  if (!readFields(target.fields).some(({ id, to }) => id === field.mirror && to === database)) {
    return failed(field, { problem: "relation", part: field.name });
  }
  const back = new Map<string, string[]>();
  for (const row of rows) {
    for (const id of linked(row, field.mirror) as string[]) {
      const list = back.get(id);
      if (list) list.push(row.id);
      else back.set(id, [row.id]);
    }
  }
  return { ...field, origin: field.type, options, compute: (row) => back.get(row.id) };
}

function rollup(space: Workspace, field: Field, through: Field | undefined, cache: Known, open: Set<string>): Field {
  const origin = field.type;
  const target = through?.origin === "relation" && !through.error && through.to ? space.page(through.to) : undefined;
  if (!target) return failed(field, { problem: "relation", part: field.name });
  const raw = readFields(target.fields);
  const asked = field.target ?? TITLE;
  const found = raw.find(({ id }) => id === asked);
  if (!found && asked !== TITLE) return failed(field, { problem: "field", part: "?" });
  const read = found && resolve(space, target.id, found, cache, open);
  if (read?.error) return failed(field, read.error);
  const all = raw.map((each) => (each.id === read?.id ? read : each));
  const linked = (row: Page) => ((valueOf(row, through!) ?? []) as string[]).map((id) => space.page(id)!);
  const how = field.how ?? "show";
  if (how === "count") return { ...field, origin, type: "number", compute: (row) => linked(row).length };
  if (how === "percent") {
    // Onay kutusu ya da durum seçildiyse o, seçilmediyse satırın bitip bitmediği sayılır.
    const done = (row: Page) =>
      read?.type === "check" ? valueOf(row, read) === true : read?.type === "status" ? !!optionOf(read, valueOf(row, read))?.done : isDone(row, all) === true;
    return {
      ...field,
      origin,
      type: "number",
      format: field.format ?? "bar",
      compute: remember((row) => {
        const rows = linked(row);
        return rows.length ? Math.round((rows.filter(done).length / rows.length) * 100) : undefined;
      }),
    };
  }
  const results = (row: Page) => linked(row).map((each) => (read ? resultOf(each, read) : each.title || undefined)).filter((value) => value !== undefined);
  const type = read && kindOf(read);
  if (how === "show") {
    const show = (value: Result): string[] => [toWords(value, cache.language)].flat();
    return { ...field, origin, type: "text", compute: remember((row) => results(row).flatMap(show).filter(Boolean).join(", ") || undefined) };
  }
  if (type === "date" && (how === "min" || how === "max")) {
    return {
      ...field,
      origin,
      type: "date",
      compute: remember((row) => {
        const days = (results(row) as DateValue[]).map(({ start, end }) => (how === "max" ? (end ?? start) : start)).sort();
        const day = how === "min" ? days[0] : days.at(-1);
        return day ? { start: day } : undefined;
      }),
    };
  }
  return {
    ...field,
    origin,
    type: "number",
    compute: remember((row) => {
      const numbers = results(row).filter((value) => typeof value === "number");
      if (!numbers.length) return undefined;
      const sum = Number(numbers.reduce((total, value) => total + value, 0).toPrecision(14));
      if (how === "sum") return sum;
      if (how === "average") return Number((sum / numbers.length).toPrecision(12));
      return numbers.reduce((a, b) => (how === "min" ? Math.min(a, b) : Math.max(a, b)));
    }),
  };
}

function toWords(value: Result, language: string): string | string[] {
  if (value === undefined) return "";
  if (typeof value === "number") return editNumber(value, language);
  if (typeof value === "boolean") return value ? "✓" : "";
  return typeof value === "object" && !Array.isArray(value) ? dateLabel(value, language) : value;
}

/** Formülde kullanılabilecek alanlar; adı aynı olanlarda ilk sıradaki seçilir. */
export function sourcesOf(fields: readonly Field[]): Source[] {
  const sources = fields.flatMap((field): Source[] => {
    const kind = field.error ? "text" : (kindOf(field) ?? (isComputed(field.type) ? "text" : undefined));
    return kind ? [{ id: field.id, name: field.name, kind }] : [];
  });
  return [...sources, ...TITLES];
}

function formula(field: Field, siblings: Field[], sibling: (id: string) => Field | undefined, language: string): Field {
  const origin = field.type;
  if (!field.formula) return { ...field, origin, type: "text", compute: () => undefined };
  try {
    // Önce hangi alanların okunduğu bulunur; yalnız onlar çözülür ve sonucun türü onlara göre belli olur.
    const { reads } = compile(field.formula, sourcesOf(siblings));
    const used = new Map(reads.filter((id) => id !== TITLE).map((id) => [id, sibling(id)!]));
    const broken = [...used.values()].find(({ error }) => error);
    if (broken) return failed(field, broken.error!);
    const { kind, run } = compile(field.formula, sourcesOf(siblings.map((each) => used.get(each.id) ?? each)));
    const now = new Date();
    const show: Env["show"] = (value) => (typeof value === "number" ? editNumber(value, language) : dateLabel(value, language, now));
    return {
      ...field,
      origin,
      type: kind === "list" ? "text" : kind,
      compute: remember((row) => {
        const result = run({ now, show, read: (id) => (id === TITLE ? row.title || undefined : resultOf(row, used.get(id)!)) });
        if (kind === "check") return result === true;
        return (Array.isArray(result) ? result.join(", ") : result) || (result === 0 ? 0 : undefined);
      }),
    };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return failed(field, { problem: error.problem, part: error.part, at: error.at });
  }
}
