import { isComputed, resolveFields, rowsOf, sourcesOf } from "../../database/compute";
import { starter } from "../../database/DatabaseView";
import { compile, FormulaError, FUNCTION_NAMES, type Source, toShown, toStored } from "../../database/formula";
import { groundsOf, newField, statusOptions } from "../../database/menus";
import {
  CHARTS,
  DATABASE,
  type DateValue,
  type Field,
  FIELD_TYPES,
  type FieldType,
  type FileValue,
  type Filter,
  hasOptions,
  isMulti,
  MEASURES,
  newId,
  newOption,
  newView,
  NUMBER_FORMATS,
  type Option,
  readFields,
  readViews,
  type Repeat,
  REPEAT_UNITS,
  ROLLUPS,
  SCALES,
  TITLE,
  underOf,
  type Value,
  valueOf,
  type View,
  VIEW_TYPES,
} from "../../database/model";
import { canGroup, needsValue, OPERATORS, selectRows, SUMMARIES, summariesOf } from "../../database/query";
import { momentId, textOf } from "../../database/values";
import { dayDate, dayId } from "../../editor/dates";
import { TAG_COLORS, type TagColor } from "../../store/look";
import { isStarterRow } from "../../samples/starter";
import type { Json, Page } from "../../store/types";
import { fold } from "../../ui/Menu";
import { type Schema, ToolError } from "../schema";
import { blocksFrom } from "../text";
import { livePage, nameOf, openPage, tool, type Tools, tracked } from "../tool";
import { iconFrom, parentFor } from "./pages";

const MOST_ADDED = 500;
/** Süzgeçle ya da sütun doldurarak bir kerede değişen en çok satır. */
const MOST_CHANGED = 5000;
const MOST_READ = 200;
const MOST_TEXT = 60_000;
const MOST_LINES = 20;

const DATABASE_ID = { type: "string", description: "Id of the database, from search_notes or list_pages." } as const;
const ROW_ID = { type: "string", description: "Row id, from read_database." } as const;
const VALUES = {
  type: "object",
  additionalProperties: true,
  description:
    'Values by field name (or field id), for example {"Status": "Done", "Due": "2026-12-25", "Tags": ["a", "b"], "Cost": 12.5}. ' +
    'text, url, email, phone: a string. number: a number (percent fields: 12 means 12%). check: true or false. select, status: an option name. multi, person: a list of option names. ' +
    'date: "2026-12-25" or "2026-12-25T14:30" in local time, or {"start", "end", "repeat": {"every": 1, "unit": "day|weekday|week|month|year"}, "remind": minutes before}. ' +
    "relation: a list of row ids or exact row titles of the related database. null clears a value. The row's own name is not a field; use title. formula, rollup, serial, created, edited and files fields cannot be set.",
} as const;
const ADD_OPTIONS = { type: "boolean", description: "Create options that do not exist yet. Default false: an unknown option is an error." } as const;
const FILTERS = {
  type: "array",
  maxItems: 30,
  description:
    'Conditions such as {"field": "Status", "op": "is", "value": ["To do"]}. field is a field name or "title". Operators: ' +
    "text and title: contains, notContains, is, isNot, starts, ends. number: is, isNot, gt, lt, gte, lte. select, status: is, isNot (one option or a list, any of them matches). multi, person, relation: contains, notContains (one or a list). " +
    "check: is (true or false). date: is, before, after, until (on or before), since (on or after) with a day such as 2026-12-25, and today, past, future, thisWeek, thisMonth, late without a value. All except check also have empty and notEmpty, without a value.",
  items: { type: "object", properties: { field: { type: "string" }, op: { type: "string" }, value: {} }, required: ["field", "op"] },
} as const satisfies Schema;
const MATCH = { type: "string", enum: ["all", "any"], description: "Whether all conditions must be true or any one of them. Default all." } as const;
const SORTS = {
  type: "array",
  maxItems: 10,
  items: { type: "object", properties: { field: { type: "string", description: 'Field name or "title".' }, desc: { type: "boolean", description: "Largest or latest first." } }, required: ["field"] },
} as const satisfies Schema;
const SETUP = {
  options: {
    type: "array",
    maxItems: 200,
    description: `For select, multi, status and person: option names, or objects {"name", "color", "done"}. Colors: ${TAG_COLORS.join(", ")}. done is for status and marks finished work; if no option has it, the last one gets it. A status without options gets to do, in progress and done.`,
    items: {},
  },
  format: { type: "string", enum: NUMBER_FORMATS, description: "How numbers look, for number, formula and rollup. bar and stars draw the number." },
  relation: { type: "string", description: "For rollup: the relation field of this database to follow." },
  target: { type: "string", description: 'For rollup: the field of the related rows to read. Default "title". Not needed for count.' },
  how: { type: "string", enum: ROLLUPS, description: "For rollup. show lists the values. percent is the share of related rows that are done. Default show." },
  formula: {
    type: "string",
    maxLength: 5000,
    description: `For formula. Write field names in square brackets: if([Price] * [Count] > 100, "big", "small"). Use a dot for decimals and commas between values, whatever the app language. The row name is [Title]. Operators: + - * / % ^ = != < > <= >= and or not. Functions: ${FUNCTION_NAMES.join(", ")}. Units for dateadd and datebetween: "day", "week", "month", "year", "hour", "minute".`,
  },
  prefix: { type: "string", maxLength: 20, description: 'For serial: text before the number, such as "TASK" for TASK-12.' },
} as const satisfies Record<string, Schema>;
const NEW_FIELD = {
  name: { type: "string", maxLength: 200 },
  type: { type: "string", enum: FIELD_TYPES, description: "check is a checkbox, multi is a multi-select, serial is an automatic number, created and edited are automatic times." },
  ...SETUP,
  related_database: { type: "string", description: 'For relation: id of the database to link to, or "self". The other database gets a matching field by itself.' },
} as const satisfies Record<string, Schema>;

interface Setup {
  options?: unknown[];
  format?: Field["format"];
  relation?: string;
  target?: string;
  how?: Field["how"];
  formula?: string;
  prefix?: string;
}
interface FieldSpec extends Setup {
  name: string;
  type: FieldType;
  related_database?: string;
}
interface FilterSpec {
  field: string;
  op: string;
  value?: unknown;
}
interface SortSpec {
  field: string;
  desc?: boolean;
}
type Given = Record<string, unknown>;

// --- Sayfalar

function readable(tools: Tools, id: string): Page {
  const page = livePage(tools, id);
  if (page.kind !== DATABASE) throw new ToolError(`"${page.title}" is a ${page.kind}, not a database. Use list_pages or search_notes to find a database.`);
  return page;
}
const writable = (tools: Tools, id: string): Page => openPage(tools, readable(tools, id).id);

/** Değiştirilebilen satır ve veritabanı. */
function rowFor(tools: Tools, id: string, home?: Page): { row: Page; database: Page } {
  const row = openPage(tools, id);
  const above = row.parent === null ? undefined : tools.space.page(row.parent);
  if (above?.kind !== DATABASE) throw new ToolError(`"${row.title}" is not a database row. Use update_page or the tools for its kind.`);
  if (home && above.id !== home.id) throw new ToolError(`"${row.title}" (id: ${row.id}) is not a row of "${home.title}". Use read_database for the row ids.`);
  return { row, database: openPage(tools, above.id) };
}

const quoted = (names: readonly string[]) => names.map((name) => `"${name}"`).join(", ") || "none";
const record = (value: unknown): Given | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Given) : undefined);

/** Hatanın başına, girdinin neresinde olduğunu yazar. */
function within<T>(place: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw error instanceof ToolError ? new ToolError(`${place}: ${error.message}`) : error;
  }
}

/** Alanı adıyla ya da kimliğiyle bulur. */
export function fieldOf(fields: readonly Field[], given: string): Field {
  const exact = fields.find(({ id }) => id === given) ?? fields.find(({ name }) => name === given);
  if (exact) return exact;
  const close = fields.filter(({ name }) => fold(name.trim()) === fold(given.trim()));
  if (close.length > 1) throw new ToolError(`More than one field is named "${given}". Use the field id: ${close.map(({ id, name }) => `${name} = ${id}`).join(", ")}.`);
  if (!close.length) throw new ToolError(`No field named "${given}". Fields: ${quoted(fields.map(({ name }) => name))}.`);
  return close[0]!;
}
/** Satırın adı da olabilen alan; ad için `undefined`. */
function placeOf(tools: Tools, fields: readonly Field[], given: string): Field | undefined {
  try {
    return fieldOf(fields, given);
  } catch (error) {
    if ([TITLE, "name", "ad", fold(tools.t("field.title"))].includes(fold(given.trim()))) return undefined;
    throw error;
  }
}

// --- Geri alma

/** Eklenen satırları geri alır; veritabanı o sırada değiştiyse satırlar yalnız çöpe gider. */
const undoAdded = ({ space, commands }: Tools, ids: readonly string[], undo: () => boolean) => () => {
  if (undo()) return true;
  const left = ids.filter((id) => space.isLive(id));
  if (!left.length) return false;
  commands.group(() => left.forEach((id) => commands.trashPage(id)));
  return true;
};

// --- Değerler

type Entry = { field: Field; value: Value | undefined };

const MOMENT = /^(\d{4}-\d\d-\d\d)(?:[T ](([01]\d|2[0-3]):[0-5]\d)(?::00)?)?$/;
function momentFrom(given: unknown, what: string): string {
  const [, day, clock] = (typeof given === "string" && MOMENT.exec(given.trim())) || [];
  if (!day || dayId(dayDate(day)) !== day) throw new ToolError(`${what} must be a real local date such as "2026-12-25" or "2026-12-25T14:30", without a time zone.`);
  return clock ? `${day}T${clock}` : day;
}

function dateFrom(given: unknown, name: string, old: DateValue | undefined): DateValue {
  if (typeof given === "string") {
    // Yalnız günü değişen tarihin tekrarı ve hatırlatması kalır.
    const { repeat, remind } = old ?? {};
    return { start: momentFrom(given, name), ...(repeat && { repeat }), ...(remind !== undefined && { remind }) };
  }
  const parts = record(given);
  if (!parts) throw new ToolError(`${name} must be a date string or an object with start, end, repeat and remind.`);
  const unknown = Object.keys(parts).find((key) => !["start", "end", "repeat", "remind"].includes(key));
  if (unknown) throw new ToolError(`${name}.${unknown} is not known. Known: start, end, repeat, remind.`);
  const start = momentFrom(parts.start, `${name}.start`);
  const end = parts.end == null ? undefined : momentFrom(parts.end, `${name}.end`);
  if (end !== undefined && end < start) throw new ToolError(`${name}.end is before its start.`);
  let repeat: Repeat | undefined;
  if (parts.repeat != null) {
    const { every = 1, unit } = record(parts.repeat) ?? { unit: parts.repeat };
    const known = REPEAT_UNITS.find((each) => each === unit);
    if (!known || !Number.isInteger(every) || (every as number) < 1 || (every as number) > 999) throw new ToolError(`${name}.repeat must look like {"every": 2, "unit": "week"}. Units: ${REPEAT_UNITS.join(", ")}.`);
    repeat = { every: every as number, unit: known };
  }
  const { remind } = parts;
  if (remind != null && (!Number.isInteger(remind) || (remind as number) < 0 || (remind as number) > 527_040)) throw new ToolError(`${name}.remind must be a whole number of minutes before the start, at most 527040.`);
  return { start, ...(end !== undefined && { end }), ...(repeat && { repeat }), ...(remind != null && { remind: remind as number }) };
}

const READ_ONLY = ["rollup", "formula", "serial", "created", "edited"];

/** Verilen değerleri alanların türüne çevirir. Eklenmesine izin verilen seçenekler `fields` içinde birikir. */
class Draft {
  readonly fields: Field[];
  /** Yeni seçeneği olan alanlar. */
  readonly grown = new Set<string>();
  private readonly related = new Map<string, { ids: Set<string>; names: Map<string, string[]> }>();

  constructor(
    private readonly tools: Tools,
    fields: readonly Field[],
    private readonly grow = false,
  ) {
    this.fields = fields.map((field) => ({ ...field, ...(field.options && { options: [...field.options] }) }));
  }

  entries(values: Given, row?: Page): Entry[] {
    const seen = new Set<string>();
    return Object.entries(values).map(([name, given]) => {
      const field = fieldOf(this.fields, name);
      if (seen.has(field.id)) throw new ToolError(`"${field.name}" is given twice.`);
      seen.add(field.id);
      return { field, value: this.value(field, given, row) };
    });
  }

  value(field: Field, given: unknown, row?: Page): Value | undefined {
    const { name, type } = field;
    if (READ_ONLY.includes(type)) throw new ToolError(`"${name}" is a ${type} field. It is filled in by itself and cannot be set.`);
    if (type === "files") throw new ToolError(`"${name}" is a files field. Use add_image with field to add a picture; other files can only be added in Mindfern.`);
    if (type === "relation") this.reachable(field);
    if (given === null) return undefined;
    switch (type) {
      case "text":
      case "url":
      case "email":
      case "phone":
        if (typeof given !== "string" && typeof given !== "number") throw new ToolError(`"${name}" must be a string.`);
        return String(given).trim() || undefined;
      case "number": {
        const number = typeof given === "string" && /^[+-]?\d+(\.\d+)?$/.test(given.trim()) ? Number(given) : given;
        if (typeof number !== "number" || !Number.isFinite(number)) throw new ToolError(`"${name}" must be a number such as 1234.5, without units or thousands separators.`);
        return number;
      }
      case "check":
        if (typeof given !== "boolean") throw new ToolError(`"${name}" must be true or false.`);
        return given;
      case "select":
      case "status":
        return given === "" ? undefined : this.option(field, given);
      case "date":
        return given === "" ? undefined : dateFrom(given, `"${name}"`, row && (valueOf(row, field) as DateValue | undefined));
      case "multi":
      case "person":
      case "relation": {
        const list = Array.isArray(given) ? given : given === "" ? [] : [given];
        const ids = [...new Set(list.map((each: unknown) => (type === "relation" ? this.row(field, each) : this.option(field, each))))];
        return ids.length ? ids : undefined;
      }
      default:
        throw new ToolError(`"${name}" has a type this version does not know. It cannot be set.`);
    }
  }

  option(field: Field, given: unknown): string {
    const options = field.options!;
    if (typeof given !== "string" || !given.trim()) throw new ToolError(`"${field.name}" takes option names. Known options: ${quoted(options.map(({ name }) => name))}.`);
    const name = given.trim();
    const known = options.find(({ id }) => id === name) ?? options.find((each) => each.name === name) ?? options.find((each) => fold(each.name) === fold(name));
    if (known) return known.id;
    if (!this.grow) throw new ToolError(`"${field.name}" has no option "${name}". Known options: ${quoted(options.map((each) => each.name))}. Use one of them, or set add_options to true to create it.`);
    if (isMulti(field) && name.includes(",")) throw new ToolError(`An option of "${field.name}" cannot contain a comma. Give a list of names.`);
    const added = newOption(name, options);
    options.push(added);
    this.grown.add(field.id);
    return added.id;
  }

  /** Karşı taraftan okunan ilişki öbür veritabanına yazılır; o da açık olmalı. */
  private reachable({ name, to = "", mirror }: Field) {
    const target = this.tools.space.page(to);
    if (to !== SELF && (target?.kind !== DATABASE || target.trashed_at !== null)) throw new ToolError(`The database that "${name}" links to no longer exists.`);
    if (mirror) openPage(this.tools, to);
  }

  row({ name, to = "" }: Field, given: unknown): string {
    if (typeof given !== "string" || !given.trim()) throw new ToolError(`"${name}" takes row ids or exact row titles.`);
    let known = this.related.get(to);
    if (!known) {
      const rows = rowsOf(this.tools.space, to);
      known = { ids: new Set(rows.map(({ id }) => id)), names: new Map() };
      for (const { id, title } of rows) known.names.set(fold(title.trim()), [...(known.names.get(fold(title.trim())) ?? []), id]);
      this.related.set(to, known);
    }
    const id = given.trim().replace(/^mindfern:\/\/page\//, "");
    if (known.ids.has(id)) return id;
    const found = known.names.get(fold(given.trim())) ?? [];
    if (found.length === 1) return found[0]!;
    if (!found.length) throw new ToolError(`"${name}": the related database has no row "${given}". Use read_database with id ${to} to see its rows, or add_row to create it first.`);
    throw new ToolError(`"${name}": ${found.length} rows are named "${given}". Use a row id: ${found.slice(0, 10).join(", ")}.`);
  }

  /** Yeni seçenekleri kaydeder. */
  save(database: string) {
    if (!this.grown.size) return;
    const options = new Map(this.fields.map((field) => [field.id, field.options]));
    this.tools.commands.setFields(database, (all) => all.map((field) => (this.grown.has(field.id) ? { ...field, options: options.get(field.id) } : field)));
  }
}

/** Değerleri satıra yazar. Biten tekrarlı işin oluşan bir sonraki satırlarını döndürür. */
function write({ commands }: Tools, row: string, entries: readonly Entry[]): string[] {
  // Karşı ilişki öbür satırlara yazılır; durum ve kutu, işin bitişini saymak için ayrı değişir.
  const alone = ({ field }: Entry) => !!field.mirror || field.type === "status" || field.type === "check";
  const together = entries.filter((entry) => !alone(entry));
  if (together.length) commands.setValues(row, Object.fromEntries(together.map(({ field, value }) => [field.id, value])));
  return entries.filter(alone).flatMap(({ field, value }) => commands.setValue(row, field.id, value) ?? []);
}

interface Job {
  row: Page;
  title?: string;
  entries: Entry[];
}
/** Satırları tek adımda değiştirir. */
function changeRows(tools: Tools, database: Page, draft: Draft, jobs: readonly Job[]) {
  const { commands, space } = tools;
  const { result: next, undo } = tracked(tools, () => {
    draft.save(database.id);
    const made: string[] = [];
    for (const { row, title, entries } of jobs) {
      if (title !== undefined) commands.renamePage(row.id, title);
      made.push(...write(tools, row.id, entries));
    }
    return made;
  });
  const repeated = next.length ? ` ${next.length === 1 ? "A repeating task was finished, so its next row was created" : "Repeating tasks were finished, so their next rows were created"}: ${next.slice(0, 20).map((id) => `"${space.page(id)!.title}" (id: ${id})`).join(", ")}.` : "";
  return { undo, repeated };
}

/** Yeni satırların hemen yazılan ve satır oluştuktan sonra yazılacak değerleri. */
function split(entries: readonly Entry[], templated = false) {
  const later = entries.filter(({ field, value }) => (field.mirror ? value !== undefined : templated && (value === undefined || value === false)));
  const values = Object.fromEntries(entries.flatMap(({ field, value }) => (field.mirror || value === undefined || value === false ? [] : [[field.id, value]]))) as Record<string, Value>;
  return { values, later };
}

interface NewRow {
  title: string;
  values?: Given;
}
const planRows = (draft: Draft, rows: readonly NewRow[]) => rows.map(({ title, values = {} }, i) => within(`rows[${i}]`, () => ({ title, entries: draft.entries(values) })));

/** Satırları sona ekler ve kimliklerini döndürür. Bir grubun içinde çağrılır. */
function insertRows(tools: Tools, database: string, draft: Draft, rows: readonly { title: string; entries: Entry[] }[]): string[] {
  if (!rows.length) return [];
  const { commands, space } = tools;
  draft.save(database);
  const parts = rows.map(({ entries }) => split(entries));
  commands.addRows(database, rows.map(({ title }, i) => ({ title, values: parts[i]!.values })));
  const ids = space.children(database).slice(-rows.length).map(({ id }) => id);
  ids.forEach((id, i) => write(tools, id, parts[i]!.later));
  return ids;
}

// --- Onay kartındaki yazılar

function shorten({ t }: Tools, lines: readonly string[]): string | undefined {
  const shown = lines.slice(0, MOST_LINES).map((line) => (line.length > 200 ? `${line.slice(0, 200)}…` : line));
  if (lines.length > shown.length) shown.push(t("did.more", { count: String(lines.length - shown.length) }));
  return shown.join("\n") || undefined;
}

/** Değerin kullanıcının dilindeki yazılışı. */
function written(tools: Tools, field: Field, value: Value | undefined): string {
  if (field.type === "check") return value === true ? "✓" : "–";
  if (value === undefined) return "–";
  if (field.type === "relation") return (value as string[]).map((id) => nameOf(tools, tools.space.page(id))).join(", ");
  // Seçenek listesi büyümüş olabilir; okuyucu eski listeyi hatırlamasın diye kopyası verilir.
  const shown = { ...field, ...(field.options && { options: [...field.options] }) };
  return textOf({ props: { [field.id]: value } as Json } as Page, shown, tools.language);
}
const pairs = (tools: Tools, entries: readonly Entry[]) => entries.map(({ field, value }) => `${field.name}: ${written(tools, field, value)}`);
const rowLine = (tools: Tools, title: string, entries: readonly Entry[]) => [title || tools.t("page.untitled"), ...pairs(tools, entries)].join(" · ");

// --- Alan tanımları

/** Kurulmakta olan veritabanının henüz kimliği yokken kendisi. */
const SELF = "self";
interface Home {
  id: string;
  fields: readonly Field[];
}

const USED_BY: Record<keyof Setup | "related_database", readonly string[]> = {
  options: ["select", "multi", "status", "person"],
  format: ["number", "formula", "rollup"],
  relation: ["rollup"],
  target: ["rollup"],
  how: ["rollup"],
  formula: ["formula"],
  prefix: ["serial"],
  related_database: ["relation"],
};

function nameFor(given: string, others: readonly Field[]): string {
  const name = given.trim();
  if (!name) throw new ToolError("A field needs a name.");
  if (others.some((field) => fold(field.name) === fold(name))) throw new ToolError(`There is already a field named "${name}". Choose another name, or use change_property.`);
  return name;
}

/** Verilen seçenekler; adı tutan eski seçeneğin kimliği ve rengi kalır. */
function optionsFrom(given: readonly unknown[], old: readonly Option[], type: string): Option[] {
  const list: Option[] = [];
  given.forEach((each, i) => {
    const { name: raw, color, done, was, ...rest } = typeof each === "string" ? { name: each } : (record(each) ?? {});
    const bad = (text: string): never => {
      throw new ToolError(`options[${i}] ${text}`);
    };
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name) return bad('must be a name, or an object with "name".');
    if (Object.keys(rest).length) return bad(`has an unknown key "${Object.keys(rest)[0]}". Known: name, color, done, was.`);
    if (color !== undefined && !TAG_COLORS.includes(color as TagColor)) return bad(`has an unknown color. Colors: ${TAG_COLORS.join(", ")}.`);
    if (done !== undefined && (typeof done !== "boolean" || type !== "status")) return bad("has done, which must be true or false and is only for status fields.");
    if (isMulti({ type }) && name.includes(",")) return bad("cannot contain a comma.");
    const from = was ?? name;
    const known = old.find((option) => option.name === from) ?? old.find((option) => typeof from === "string" && fold(option.name) === fold(from));
    if (was !== undefined && !known) return bad(`renames "${String(was)}", which does not exist. Options: ${quoted(old.map((option) => option.name))}.`);
    if (list.some((option) => fold(option.name) === fold(name) || option.id === known?.id)) return bad(`"${name}" is listed twice.`);
    const { done: finished, ...option } = known ?? newOption(name, [...old, ...list]);
    list.push({ ...option, name, ...(color !== undefined && { color: color as TagColor }), ...((done ?? finished) === true && { done: true }) });
  });
  if (type === "status" && list.length && !list.some(({ done }) => done)) list[list.length - 1] = { ...list.at(-1)!, done: true };
  return list;
}

function formulaProblem({ problem, part }: { problem: string; part: string }, sources: readonly Source[]): string {
  const say: Record<string, string> = {
    field: `There is no field [${part}]. Fields: ${quoted(sources.map(({ name }) => name))}.`,
    function: `"${part}" is not a function. Functions: ${FUNCTION_NAMES.join(", ")}. Field names go in square brackets.`,
    arguments: `${part} was given the wrong number of values.`,
    unit: `"${part}" is not a unit. Use day, week, month, year, hour or minute.`,
    incomplete: `The formula ends too early${part && `; "${part}" is missing`}.`,
    unexpected: `"${part}" is not expected there. Text goes in double quotes.`,
    tooDeep: "It is nested too deeply.",
    cycle: `It depends on itself through "${part}".`,
    relation: `The relation behind "${part}" does not work.`,
  };
  return say[problem] ?? problem;
}

function formulaFrom(given: string, others: readonly Field[]): string {
  const sources = sourcesOf(others);
  const source = given.trim().replace(/^=/, "").trim();
  if (!source) throw new ToolError("formula is empty.");
  try {
    compile(source, sources);
  } catch (error) {
    if (error instanceof FormulaError) throw new ToolError(`The formula cannot be read. ${formulaProblem(error, sources)}`);
    throw error;
  }
  return toStored(source, sources);
}

/** Alanın türüne özgü ayarları; öbür alanlara göre denetlenir. `old`, eldeki ayarlardır. */
function setupOf(tools: Tools, given: Setup & { related_database?: string }, old: Field, home: Home): Partial<Field> {
  const { type } = old;
  for (const [key, types] of Object.entries(USED_BY)) {
    if (given[key as keyof Setup] !== undefined && !types.includes(type)) throw new ToolError(`${key} is only for ${types.join(", ")} fields; "${old.name}" is a ${type} field.`);
  }
  const others = home.fields.filter(({ id }) => id !== old.id);
  const set: Partial<Field> = {};
  if (given.options) set.options = optionsFrom(given.options, old.options ?? [], type);
  if (given.format) set.format = given.format;
  if (given.prefix !== undefined) set.prefix = given.prefix.trim() || undefined;
  if (given.formula !== undefined) set.formula = formulaFrom(given.formula, others);
  else if (type === "formula" && !old.formula) throw new ToolError("A formula field needs formula.");
  if (type !== "rollup") return set;

  const relations = others.filter((field) => field.type === "relation");
  const through = given.relation === undefined ? relations.find(({ id }) => id === old.relation) : fieldOf(relations, given.relation);
  if (!through) throw new ToolError(`A rollup needs relation, a relation field of this database. Relation fields: ${quoted(relations.map(({ name }) => name))}.`);
  const far = through.to === home.id ? others : readFields(tools.space.page(through.to ?? "")?.fields ?? null);
  const how = given.how ?? old.how ?? "show";
  // İlişki değişince eski hedefin anlamı kalmaz.
  const kept = through.id === old.relation ? old.target : undefined;
  const target = given.target === undefined ? kept : placeOf(tools, far, given.target)?.id;
  const kind = far.find(({ id }) => id === target)?.type;
  const numeric = ["number", "formula", "rollup", "serial"];
  if (["sum", "average"].includes(how) && !numeric.includes(kind ?? "")) throw new ToolError(`${how} needs target to be a number field of the related database. Its fields: ${quoted(far.map(({ name }) => name))}.`);
  if (["min", "max"].includes(how) && ![...numeric, "date", "created", "edited"].includes(kind ?? "")) throw new ToolError(`${how} needs target to be a number or date field of the related database. Its fields: ${quoted(far.map(({ name }) => name))}.`);
  return { ...set, relation: through.id, target, how };
}

function fieldFrom(tools: Tools, spec: FieldSpec, home: Home): Field {
  const field = newField(spec.type, tools.t, { name: nameFor(spec.name, home.fields) });
  const set = setupOf(tools, spec, field, home);
  if (spec.type !== "relation") return { ...field, ...set };
  if (spec.related_database === undefined) throw new ToolError(`"${field.name}" is a relation; give related_database, the id of the database to link to, or "self".`);
  const to = spec.related_database === SELF ? home.id : writable(tools, spec.related_database).id;
  return { ...field, to };
}

/** Hesaplanan alan çalışmıyorsa hata verir; içinde olduğu iş geri alınır. */
function mustWork(tools: Tools, database: string, field: string) {
  const fields = resolveFields(tools.space, tools.space.page(database)!, tools.language);
  const { error } = fields.find(({ id }) => id === field)!;
  if (error) throw new ToolError(`This field would not work. ${formulaProblem(error, sourcesOf(fields))}`);
}

const typeName = ({ t }: Tools, type: string) => (FIELD_TYPES.includes(type as FieldType) ? t(`field.${type as FieldType}`) : type);
/** Kartta alanın ne olduğu: "Durum: Durum (Yapılacak, Bitti)". */
function fieldLine(tools: Tools, field: Field, home: Home): string {
  const more = field.options?.map(({ name }) => name).join(", ") || (field.formula && toShown(field.formula, sourcesOf(home.fields))) || (field.to && (field.to === SELF ? "↩" : nameOf(tools, tools.space.page(field.to))));
  return `${field.name}: ${typeName(tools, field.type)}${more ? ` (${more})` : ""}`;
}

/** Yapay zekâya verilen alan tanımı. */
function describe(tools: Tools, field: Field, home: Home): string {
  const { space } = tools;
  const parts: string[] = [`id: ${field.id}`];
  if (field.options) parts.push(`options: ${field.options.map(({ name, done }) => `"${name}"${done ? " [done]" : ""}`).join(", ") || "none yet"}`);
  if (field.format) parts.push(`format: ${field.format}`);
  if (field.type === "relation") parts.push(`related database: ${field.to === home.id ? "this one" : `"${nameOf(tools, space.page(field.to ?? ""))}" (id: ${field.to})`}`);
  if (field.type === "rollup") {
    const through = home.fields.find(({ id }) => id === field.relation);
    const far = readFields(space.page(through?.to ?? "")?.fields ?? null).find(({ id }) => id === field.target);
    parts.push(`${field.how ?? "show"} of "${far?.name ?? TITLE}" through "${through?.name ?? "?"}"`);
  }
  if (field.formula) parts.push(`formula: ${toShown(field.formula, sourcesOf(home.fields))}`);
  if (field.prefix) parts.push(`prefix: ${field.prefix}`);
  if (READ_ONLY.includes(field.type)) parts.push("read-only");
  const { error } = resolveFields(space, space.page(home.id)!, tools.language).find(({ id }) => id === field.id) ?? {};
  if (error) parts.push(`BROKEN: ${formulaProblem(error, sourcesOf(home.fields))}`);
  return `- "${field.name}" (${field.type}, ${parts.join("; ")})`;
}

// --- Süzgeç ve görünüm

/** `fields`, hesaplanmış alanlardır. */
function filtersFrom(tools: Tools, fields: Field[], given: readonly FilterSpec[]): Filter[] {
  const draft = new Draft(tools, fields);
  return given.map(({ field: name, op, value }, i) =>
    within(`filters[${i}]`, () => {
      const field = placeOf(tools, fields, name);
      const type = field?.type ?? TITLE;
      const known = OPERATORS[type];
      if (!known || field?.error) throw new ToolError(`"${name}" cannot be filtered.`);
      if (!known.includes(op)) throw new ToolError(`"${op}" does not work on "${name}" (${type}). Use one of: ${known.join(", ")}.`);
      const filter: Filter = { id: newId(), field: field?.id ?? TITLE, op };
      if (!needsValue(op)) return filter;
      if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) throw new ToolError(`"${op}" needs a value.`);
      const put = (wanted: Json): Filter => ({ ...filter, value: wanted });
      if (field && (hasOptions(field) || type === "relation")) {
        const own = draft.fields.find(({ id }) => id === field.id)!;
        return put([value].flat().map((each: unknown) => (type === "relation" ? draft.row(own, each) : draft.option(own, each))));
      }
      if (type === "number") {
        if (typeof value !== "number") throw new ToolError("value must be a number.");
        return put(value);
      }
      if (type === "check") {
        if (typeof value !== "boolean") throw new ToolError("value must be true or false.");
        return put(value);
      }
      if (["date", "created", "edited"].includes(type)) return put(momentFrom(value, "value").slice(0, 10));
      if (typeof value !== "string") throw new ToolError("value must be a string.");
      return put(value);
    }),
  );
}
const sortsFrom = (tools: Tools, fields: Field[], given: readonly SortSpec[]): View["sorts"] =>
  given.map(({ field, desc }) => {
    const found = placeOf(tools, fields, field);
    if (found && !OPERATORS[found.type]) throw new ToolError(`"${field}" cannot be sorted.`);
    return { field: found?.id ?? TITLE, ...(desc && { desc }) };
  });

const nameIn = (fields: readonly Field[], id: string) => (id === TITLE ? TITLE : (fields.find((field) => field.id === id)?.name ?? "(deleted field)"));
function filterText(tools: Tools, fields: readonly Field[], { field: id, op, value }: Filter): string {
  const field = fields.find((each) => each.id === id);
  const shown = field?.options ? [value ?? []].flat().map((each) => field.options!.find((option) => option.id === each)?.name ?? "?").join(" / ") : value === undefined ? "" : String(value);
  return `${id === TITLE ? tools.t("field.title") : (field?.name ?? "?")} ${op}${needsValue(op) ? ` ${shown}` : ""}`;
}

const viewName = ({ t }: Tools, { name, type }: Pick<View, "name" | "type">) => name || (VIEW_TYPES.includes(type as (typeof VIEW_TYPES)[number]) ? t(`view.${type as (typeof VIEW_TYPES)[number]}`) : type);
function viewOf(tools: Tools, database: Page, given: string): View {
  const views = readViews(database.views);
  const exact = views.find(({ id }) => id === given);
  const found = exact ? [exact] : views.filter((view) => fold(viewName(tools, view)) === fold(given.trim()) || (!view.name && view.type === given));
  if (found.length === 1) return found[0]!;
  const list = views.map((view) => `"${viewName(tools, view)}" (${view.type}, id: ${view.id})`).join(", ") || "none";
  throw new ToolError(`${found.length ? `More than one view is named "${given}"` : `No view "${given}"`}. Views: ${list}.`);
}

function viewLine(tools: Tools, view: View, fields: readonly Field[]): string {
  const parts = [view.type, `id: ${view.id}`];
  if (view.by) parts.push(`by "${nameIn(fields, view.by)}"`);
  if (view.group) parts.push(`grouped by "${nameIn(fields, view.group)}"`);
  if (view.split) parts.push(`split by "${nameIn(fields, view.split)}"`);
  if (view.filters.length) parts.push(`filters (${view.match}): ${view.filters.map((filter) => filterText(tools, fields, filter)).join("; ")}`);
  if (view.sorts.length) parts.push(`sorted by ${view.sorts.map(({ field, desc }) => `"${nameIn(fields, field)}"${desc ? " descending" : ""}`).join(", ")}`);
  if (view.hidden.length) parts.push(`hidden: ${quoted(view.hidden.map((id) => nameIn(fields, id)))}`);
  return `- "${viewName(tools, view)}" (${parts.join("; ")})`;
}

interface ViewSpec {
  database_id: string;
  action: "add" | "change" | "remove";
  view?: string;
  type?: (typeof VIEW_TYPES)[number];
  name?: string;
  filters?: FilterSpec[];
  match?: View["match"];
  sorts?: SortSpec[];
  hidden?: string[];
  by?: string;
  group?: string;
  split?: string;
  sums?: Record<string, unknown>;
  chart?: View["chart"];
  measure?: View["measure"];
  of?: string;
  scale?: View["scale"];
  note?: string;
  thanks?: string;
}

/** İstenen görünüm işi: eski hâli ve yeni hâli. */
function planView(tools: Tools, args: ViewSpec): { database: Page; fields: Field[]; old?: View; next?: View } {
  const database = writable(tools, args.database_id);
  const fields = resolveFields(tools.space, database, tools.language);
  if (args.action === "add" && !args.type) throw new ToolError(`A new view needs type: ${VIEW_TYPES.join(", ")}.`);
  if (args.action !== "add" && args.view === undefined) throw new ToolError(`Give view, the name or id of the view to ${args.action}. read_database lists the views.`);
  const old = args.action === "add" ? undefined : viewOf(tools, database, args.view!);
  if (args.action === "remove") return { database, fields, old };

  const next: View = { ...(old ?? newView(args.type!)) };
  if (args.type && args.type !== next.type) {
    next.type = args.type;
    // Eski türün ölçü alanı yeni türde geçerli olmayabilir.
    delete next.by;
  }
  if (args.name !== undefined) next.name = args.name.trim();
  if (args.filters) next.filters = filtersFrom(tools, fields, args.filters);
  if (args.match) next.match = args.match;
  if (args.sorts) next.sorts = sortsFrom(tools, fields, args.sorts);
  if (args.hidden) next.hidden = args.hidden.map((name) => fieldOf(fields, name).id);
  if (args.sums) {
    next.sums = Object.fromEntries(
      Object.entries(args.sums).map(([name, sum]) => {
        const field = placeOf(tools, fields, name);
        const known: readonly string[] = summariesOf(field?.type ?? TITLE);
        if (typeof sum !== "string" || !known.includes(sum)) throw new ToolError(`sums: "${name}" can have one of: ${known.join(", ")}.`);
        return [field?.id ?? TITLE, sum];
      }),
    );
  }
  const grounds = groundsOf(next.type, fields);
  if (grounds) {
    if (!grounds.length) throw new ToolError(`A ${next.type} view needs a ${next.type === "board" ? "status, select, multi, person or check" : next.type === "chart" ? "groupable" : "date"} field. Add one with add_property first.`);
    if (args.by !== undefined) next.by = fieldOf(grounds, args.by).id;
    else if (!grounds.some(({ id }) => id === next.by)) next.by = grounds[0]!.id;
  } else if (args.by !== undefined) throw new ToolError(`by is only for board, calendar, timeline and chart views. Use group for a ${next.type}.`);
  if (args.group && next.type === "board") throw new ToolError("A board is already grouped by its columns (by). Use split for a second grouping.");
  for (const key of ["group", "split"] as const) {
    if (args[key] === undefined) continue;
    const field = args[key] ? fieldOf(fields, args[key]) : undefined;
    if (field && !canGroup(field)) throw new ToolError(`Rows cannot be grouped by "${field.name}".`);
    next[key] = field?.id;
  }
  if (args.of !== undefined) next.of = fieldOf(fields.filter(({ type }) => type === "number"), args.of).id;
  if (args.measure) next.measure = args.measure;
  if (next.type === "chart" && ["sum", "average"].includes(next.measure ?? "") && !fields.some(({ type }) => type === "number")) throw new ToolError("sum and average need a number field.");
  if (args.chart) next.chart = args.chart;
  if (args.scale) next.scale = args.scale;
  if (args.note !== undefined) next.note = args.note || undefined;
  if (args.thanks !== undefined) next.thanks = args.thanks || undefined;
  return { database, fields, old, next };
}

/** Süzgece uyan satırlar, veritabanındaki sırasıyla. */
function rowsIn(tools: Tools, database: Page, { filters = [], match = "all", sorts = [], search }: { filters?: Filter[]; match?: View["match"]; sorts?: View["sorts"]; search?: string }): Page[] {
  const fields = resolveFields(tools.space, database, tools.language);
  return selectRows(rowsOf(tools.space, database.id), { ...newView("table"), filters, match, sorts }, { fields, language: tools.language, now: new Date() }, search);
}

/** Yapay zekânın okuyacağı değer; aynısı yazan araçlara geri verilebilir. */
function plainValue({ space }: Tools, row: Page, field: Field): Json | undefined {
  const value = valueOf(row, field);
  if (value === undefined || value === false) return undefined;
  switch (field.type) {
    case "select":
    case "status":
      return field.options!.find(({ id }) => id === value)!.name;
    case "multi":
    case "person":
      return (value as string[]).map((id) => field.options!.find((option) => option.id === id)!.name);
    case "relation":
      return (value as string[]).map((id) => {
        // Adı boş ya da başka satırla aynıysa kimliği verilir.
        const { title } = space.page(id)!;
        return title && field.options!.filter(({ name }) => fold(name) === fold(title)).length === 1 ? title : id;
      });
    case "date": {
      const date = value as DateValue;
      return Object.keys(date).length === 1 ? date.start : (date as unknown as Json);
    }
    case "created":
    case "edited":
      return momentId(value as number);
    case "files":
      return (value as FileValue[]).map(({ name }) => name);
    default:
      return value as Json;
  }
}

// --- Araçların denetimleri; hem kart hem iş aynısını kullanır

interface CreateArgs {
  title: string;
  parent_id?: string;
  icon?: string;
  fields?: FieldSpec[];
  rows?: NewRow[];
  add_options?: boolean;
}

function planChange(tools: Tools, args: ChangeArgs) {
  const { type, name } = args;
  const database = writable(tools, args.database_id);
  const all = readFields(database.fields);
  const raw = fieldOf(all, args.property);
  const turned = type !== undefined && type !== raw.type;
  if (turned && isComputed(type)) throw new ToolError(`A field cannot be turned into a ${type}. Add a new one with add_property.`);
  if (turned && raw.type === "relation" && raw.to && tools.space.isLive(raw.to)) openPage(tools, raw.to);
  const field: Field = turned ? { id: raw.id, name: raw.name, type, ...(hasOptions({ type }) && { options: raw.options ?? [] }) } : raw;
  const set = setupOf(tools, args, field, { id: database.id, fields: all });
  if (name !== undefined) set.name = nameFor(name, all.filter(({ id }) => id !== raw.id));
  if (!turned && !["name", "options", "format", "relation", "target", "how", "formula", "prefix"].some((key) => args[key as keyof ChangeArgs] !== undefined)) throw new ToolError("Nothing to change. Give name, type, options, format, formula, relation, target, how or prefix.");
  const gone = turned || !set.options ? [] : (raw.options ?? []).filter(({ id }) => !set.options!.some((option) => option.id === id));
  return { database, all, raw, turned, field, set, gone };
}
interface ChangeArgs extends Setup {
  database_id: string;
  property: string;
  name?: string;
  type?: FieldType;
}

interface AddRowArgs {
  database_id: string;
  title: string;
  values?: Given;
  markdown?: string;
  template?: string;
  parent_row?: string;
  add_options?: boolean;
}
function planRow(tools: Tools, { database_id, values = {}, markdown, template, parent_row, add_options }: AddRowArgs) {
  const database = writable(tools, database_id);
  const draft = new Draft(tools, readFields(database.fields), add_options);
  const entries = draft.entries(values);
  if (template !== undefined && markdown?.trim()) throw new ToolError("Give template or markdown, not both. After adding the row, use append_to_page with its id.");
  let from: Page | undefined;
  if (template !== undefined) {
    const templates = tools.space.children(database.id).filter((row) => row.template);
    from = templates.find(({ id }) => id === template) ?? templates.find(({ title }) => fold(title) === fold(template.trim()));
    if (!from) throw new ToolError(`No row template "${template}" in this database. Templates: ${quoted(templates.map(({ title }) => title))}.`);
  }
  const under = parent_row === undefined ? undefined : rowFor(tools, parent_row, database).row;
  return { database, draft, entries, from, under };
}

interface UpdateRowsArgs {
  database_id: string;
  row_ids?: string[];
  filters?: FilterSpec[];
  match?: View["match"];
  values: Given;
  add_options?: boolean;
}
function planSame(tools: Tools, { database_id, row_ids, filters, match, values, add_options }: UpdateRowsArgs) {
  const database = writable(tools, database_id);
  if (!Object.keys(values).length) throw new ToolError("values is empty.");
  if ((row_ids === undefined) === (filters === undefined)) throw new ToolError("Give either row_ids or filters. filters: [] means every row.");
  const fields = resolveFields(tools.space, database, tools.language);
  const found = row_ids ? [...new Map(row_ids.map((id) => rowFor(tools, id, database).row).map((row) => [row.id, row])).values()] : rowsIn(tools, database, { filters: filtersFrom(tools, fields, filters!), match });
  const rows = found.filter(({ locked }) => !locked);
  if (!rows.length) throw new ToolError(found.length ? "Every matching row is locked. Only the user can unlock them." : "No row matches.");
  if (rows.length > MOST_CHANGED) throw new ToolError(`${rows.length} rows match; at most ${MOST_CHANGED} can be changed at once. Narrow the filters.`);
  const draft = new Draft(tools, readFields(database.fields), add_options);
  return { database, draft, jobs: rows.map((row): Job => ({ row, entries: draft.entries(values, row) })), skipped: found.length - rows.length };
}

interface EditRowsArgs {
  database_id: string;
  rows: { row_id: string; title?: string; values?: Given }[];
  add_options?: boolean;
}
function planEdits(tools: Tools, { database_id, rows, add_options }: EditRowsArgs) {
  const database = writable(tools, database_id);
  const draft = new Draft(tools, readFields(database.fields), add_options);
  const seen = new Set<string>();
  const jobs = rows.map(({ row_id, title, values = {} }, i) =>
    within(`rows[${i}]`, (): Job => {
      const { row } = rowFor(tools, row_id, database);
      if (seen.has(row.id)) throw new ToolError(`"${row.title}" (id: ${row.id}) is listed twice.`);
      seen.add(row.id);
      if (title === undefined && !Object.keys(values).length) throw new ToolError("Give title or values.");
      return { row, title, entries: draft.entries(values, row) };
    }),
  );
  return { database, draft, jobs };
}

interface FillArgs {
  database_id: string;
  property: string;
  value?: unknown;
  values?: unknown[];
  only_empty?: boolean;
  add_options?: boolean;
}
function planFill(tools: Tools, args: FillArgs) {
  const { database_id, property, value, values, only_empty = false, add_options } = args;
  const database = writable(tools, database_id);
  if ((value === undefined) === (values === undefined)) throw new ToolError("Give either value (the same for every row) or values (one for each row).");
  const draft = new Draft(tools, readFields(database.fields), add_options);
  const field = fieldOf(draft.fields, property);
  const known = resolveFields(tools.space, database, tools.language).find(({ id }) => id === field.id)!;
  const empty = (row: Page) => [undefined, false].includes(valueOf(row, known) as undefined | false);
  const found = rowsOf(tools.space, database.id).filter((row) => !only_empty || empty(row));
  // Liste satırlarla sırayla eşleşir; aradan bir satır atlanırsa değerler kayardı.
  const rows = values ? found : found.filter(({ locked }) => !locked);
  const locked = found.find((row) => row.locked);
  if (values && locked) throw new ToolError(`"${locked.title}" is locked. Use edit_rows for the other rows.`);
  if (!rows.length) throw new ToolError(only_empty ? `No row has an empty "${field.name}".` : "This database has no rows to fill.");
  if (rows.length > MOST_CHANGED) throw new ToolError(`At most ${MOST_CHANGED} rows can be filled at once; this would fill ${rows.length}.`);
  if (values && values.length !== rows.length) throw new ToolError(`values has ${values.length} items but there are ${rows.length} rows to fill. Give exactly one value for each, in the order of read_database without sorts, or use edit_rows.`);
  const jobs = rows.map((row, i): Job => ({ row, entries: [{ field, value: values ? within(`values[${i}]`, () => draft.value(field, values[i], row)) : draft.value(field, value, row) }] }));
  return { database, draft, field, jobs, skipped: found.length - rows.length };
}

const jobLines = (tools: Tools, jobs: readonly Job[]) => {
  // Kartta yalnız ilk satırlar görünür; kalanını yazmaya gerek yok, sayısı yeter.
  const shown = jobs.slice(0, MOST_LINES).map(({ row, title, entries }) => rowLine(tools, title === undefined ? row.title : `${nameOf(tools, row)} → ${title}`, entries));
  return shorten(tools, [...shown, ...jobs.slice(MOST_LINES).map(() => "")]);
};
const newLines = (tools: Tools, rows: readonly { title: string; entries: Entry[] }[]) =>
  shorten(tools, [...rows.slice(0, MOST_LINES).map(({ title, entries }) => rowLine(tools, title, entries)), ...rows.slice(MOST_LINES).map(() => "")]);
const locks = (count: number) => (count ? ` ${count} locked row${count > 1 ? "s were" : " was"} skipped.` : "");
const rowCount = (count: number) => `${count} row${count === 1 ? "" : "s"}`;

export const databaseTools = [
  tool<{ database_id: string; view?: string; filters?: FilterSpec[]; match?: View["match"]; sorts?: SortSpec[]; search?: string; limit?: number; offset?: number }>({
    name: "read_database",
    group: "read",
    description: `Read a database: its fields with types and options, its views, its row templates, and its rows as JSON with their ids. The values can be given back to add_row, update_row and edit_rows as they are; empty values and unchecked boxes are left out. Use this before changing a database. Default 50 rows, at most ${MOST_READ}; continue with offset. To read the text inside a row, use read_page with the row id. A row with sample: true is an example that came with the app, not the user's own data.`,
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        view: { type: "string", description: "Name or id of a view, to use its filters and sorting. filters and sorts given here replace those of the view." },
        filters: FILTERS,
        match: MATCH,
        sorts: SORTS,
        search: { type: "string", description: "Only rows with this text in the title or any value." },
        limit: { type: "integer", minimum: 0, maximum: MOST_READ, description: "0 returns only the fields and views." },
        offset: { type: "integer", minimum: 0 },
      },
      required: ["database_id"],
    },
    run: ({ database_id, view: wanted, filters, match, sorts, search, limit = 50, offset = 0 }, tools) => {
      const { space, language } = tools;
      const database = readable(tools, database_id);
      const raw = readFields(database.fields);
      const fields = resolveFields(space, database, language);
      const view = wanted === undefined ? undefined : viewOf(tools, database, wanted);
      const rows = rowsIn(tools, database, {
        filters: filters ? filtersFrom(tools, fields, filters) : view?.filters,
        match: match ?? view?.match,
        sorts: sorts ? sortsFrom(tools, fields, sorts) : view?.sorts,
        search,
      });
      const home = { id: database.id, fields: raw };
      const views = readViews(database.views);
      const templates = space.children(database.id).filter((row) => row.template);
      const keys = fields.map((field) => ({ field, key: fields.filter(({ name }) => fold(name) === fold(field.name)).length > 1 ? field.id : field.name }));
      const lines: string[] = [];
      let size = 0;
      for (const row of rows.slice(offset, offset + limit)) {
        const values = Object.fromEntries(keys.flatMap(({ field, key }) => (plainValue(tools, row, field) === undefined ? [] : [[key, plainValue(tools, row, field)]])));
        const under = underOf(row);
        const line = JSON.stringify({ id: row.id, title: row.title, ...(under && space.isLive(under) && { parent_row: under }), ...(row.locked && { locked: true }), ...(isStarterRow(row) && { sample: true }), values });
        size += line.length;
        if (lines.length && size > MOST_TEXT) break;
        lines.push(line);
      }
      const total = rowsOf(space, database.id).length;
      const next = offset + lines.length;
      const text = [
        `# ${nameOf(tools, database)}`,
        `id: ${database.id} · ${rowCount(total)}${database.locked ? " · locked" : ""}`,
        `\nFields (every row also has a title):\n${raw.map((field) => describe(tools, field, home)).join("\n") || "none"}`,
        `\nViews:\n${views.map((each) => viewLine(tools, each, fields)).join("\n") || "none"}`,
        ...(templates.length ? [`\nRow templates:\n${templates.map((row) => `- "${row.title}" (id: ${row.id})`).join("\n")}`] : []),
        ...(limit ? [`\nRows${rows.length === total ? "" : `, ${rows.length} match`}${lines.length ? ` (${offset + 1}-${next} of ${rows.length})` : ": none"}:`, ...lines] : []),
        ...(limit && next < rows.length ? [`(${rows.length - next} more. Read on with offset: ${next})`] : []),
      ];
      return { text: text.join("\n") };
    },
  }),

  tool<CreateArgs>({
    name: "create_database",
    group: "create",
    description: `Create a database, optionally with its first rows (at most ${MOST_ADDED}). Every row has a title, so do not add a field for the name. Without fields it gets a status, a date and tags. It gets a table view, a board if it has a status, and a calendar if it has a date; use set_view for other views. List the fields a formula or rollup uses before it.`,
    input: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 500 },
        parent_id: { type: "string", description: 'Id of the page to put it in, or "" for the top level.' },
        icon: { type: "string", description: 'An emoji, or an icon name with an optional color such as "book:blue".' },
        fields: { type: "array", maxItems: 100, items: { type: "object", properties: NEW_FIELD, required: ["name", "type"] } },
        rows: { type: "array", maxItems: MOST_ADDED, items: { type: "object", properties: { title: { type: "string", maxLength: 2000 }, values: VALUES }, required: ["title"] } },
        add_options: ADD_OPTIONS,
      },
      required: ["title"],
    },
    about: ({ title, parent_id, icon, fields: specs, rows = [], add_options }, tools) => {
      const parent = parentFor(tools, parent_id);
      if (icon) iconFrom(icon);
      const fields: Field[] = specs ? [] : starter(tools.t).fields;
      specs?.forEach((spec, i) => within(`fields[${i}]`, () => {
        const field = fieldFrom(tools, spec, { id: SELF, fields });
        fields.push(field);
        if (field.to === SELF) fields.push({ id: newId(), name: `${field.name} ↩`, type: "relation", to: SELF, mirror: field.id });
      }));
      const planned = planRows(new Draft(tools, fields, add_options), rows);
      const home = { id: SELF, fields };
      return {
        title: tools.t(parent ? "did.databaseIn" : "did.database", { page: title || tools.t("page.untitled"), parent: nameOf(tools, parent ? tools.space.page(parent) : undefined) }),
        detail: [shorten(tools, fields.map((field) => fieldLine(tools, field, home))), newLines(tools, planned)].filter(Boolean).join("\n\n"),
      };
    },
    run: ({ title, parent_id, icon, fields: specs, rows = [], add_options }, tools) => {
      const { commands, space, t } = tools;
      const parent = parentFor(tools, parent_id);
      const look = icon ? iconFrom(icon) : { name: "table", color: "blue" };
      const { result } = commands.group(() => {
        const start = specs ? { fields: [], views: [newView("table")] } : starter(t);
        const id = commands.createDatabase({ title, parent, icon: look, ...start });
        const now = () => readFields(space.page(id)!.fields);
        specs?.forEach((spec, i) => within(`fields[${i}]`, () => {
          const field = fieldFrom(tools, spec, { id, fields: now() });
          commands.addField(id, field);
          if (field.type === "formula" || field.type === "rollup") mustWork(tools, id, field.id);
        }));
        if (specs) {
          const by = (type: string) => now().find((field) => field.type === type)?.id;
          const [status, date] = [by("status"), by("date")];
          commands.setViews(id, (views) => [...views, ...(status ? [newView("board", status)] : []), ...(date ? [newView("calendar", date)] : [])]);
        }
        const draft = new Draft(tools, now(), add_options);
        return { id, rows: insertRows(tools, id, draft, planRows(draft, rows)) };
      });
      const { id } = result;
      const home = { id, fields: readFields(space.page(id)!.fields) };
      return {
        text: [
          `Created the database "${title}" (id: ${id}).`,
          `Fields:\n${home.fields.map((field) => describe(tools, field, home)).join("\n") || "none"}`,
          `Views: ${readViews(space.page(id)!.views).map((view) => viewName(tools, view)).join(", ")}`,
          ...(result.rows.length ? [`Row ids, in order: ${result.rows.join(", ")}`] : []),
        ].join("\n"),
        page: id,
        undo: () => {
          if (!space.isLive(id)) return false;
          commands.group(() => {
            // Öbür veritabanlarına eklenen karşılıklar da kalkar.
            for (const target of new Set(home.fields.flatMap(({ to }) => (to && to !== id ? [to] : [])))) {
              const page = space.page(target);
              if (page?.trashed_at === null && !page.locked) commands.setFields(target, (all) => all.filter(({ to, mirror }) => !(to === id && mirror)));
            }
            commands.trashPage(id);
          });
          return true;
        },
      };
    },
  }),

  tool<FieldSpec & { database_id: string }>({
    name: "add_property",
    group: "edit",
    description: "Add a field (column) to a database.",
    input: { type: "object", properties: { database_id: DATABASE_ID, ...NEW_FIELD }, required: ["database_id", "name", "type"] },
    about: ({ database_id, ...spec }, tools) => {
      const database = writable(tools, database_id);
      const home = { id: database.id, fields: readFields(database.fields) };
      const field = fieldFrom(tools, spec, home);
      return { title: tools.t("did.field", { page: nameOf(tools, database), field: field.name }), detail: fieldLine(tools, field, home) };
    },
    run: ({ database_id, ...spec }, tools) => {
      const { commands, space } = tools;
      const database = writable(tools, database_id);
      const field = fieldFrom(tools, spec, { id: database.id, fields: readFields(database.fields) });
      const { undo } = tracked(tools, () => {
        commands.addField(database.id, field);
        if (field.type === "formula" || field.type === "rollup") mustWork(tools, database.id, field.id);
      });
      return { text: `Added to "${database.title}":\n${describe(tools, field, { id: database.id, fields: readFields(space.page(database.id)!.fields) })}`, page: database.id, undo };
    },
  }),

  tool<ChangeArgs>({
    name: "change_property",
    group: "edit",
    description:
      'Change a field of a database: rename it, change its type, options, number format, formula, rollup or serial prefix. Give only what should change. options is the COMPLETE new list in order; an option left out is removed from the rows that use it. Rename an option with {"name": "New", "was": "Old"}. With a new type the values are converted, and the answer says how many could not be. A field cannot be turned into a relation, rollup, formula or serial; add a new one instead.',
    input: {
      type: "object",
      properties: { database_id: DATABASE_ID, property: { type: "string", description: "Current name or id of the field." }, name: { type: "string", maxLength: 200, description: "New name." }, type: { type: "string", enum: FIELD_TYPES }, ...SETUP },
      required: ["database_id", "property"],
    },
    about: (args, tools) => {
      const { database, all, raw, turned, field, set, gone } = planChange(tools, args);
      const { t } = tools;
      const sources = sourcesOf(all);
      return {
        title: t("did.fieldChange", { page: nameOf(tools, database), field: raw.name }),
        detail: shorten(tools, [
          ...(set.name !== undefined ? [`${raw.name} → ${set.name}`] : []),
          ...(turned ? [`${t("field.type")}: ${typeName(tools, raw.type)} → ${typeName(tools, field.type)}`] : []),
          ...(set.options?.map(({ id, name }) => {
            const old = raw.options?.find((option) => option.id === id);
            return !old ? `+ ${name}` : old.name === name ? name : `${old.name} → ${name}`;
          }) ?? []),
          ...gone.map(({ name }) => `− ${name}`),
          ...(set.format ? [`${t("field.format")}: ${t(`number.${set.format}`)}`] : []),
          ...(set.formula ? [`${t("field.formula")}: ${toShown(set.formula, sources)}`] : []),
          ...(set.how ? [`${t("field.rollup")}: ${t(`rollup.${set.how}`)}`] : []),
          ...("prefix" in set ? [`${t("field.serial")}: ${set.prefix ?? "–"}`] : []),
        ]),
      };
    },
    run: (args, tools) => {
      const { commands, space, language } = tools;
      const { database, raw, turned, field, set, gone } = planChange(tools, args);
      const { id } = database;
      const dropped = new Set(gone.map((option) => option.id));
      const used = dropped.size ? rowsOf(space, id).filter((row) => [valueOf(row, raw) ?? []].flat().some((each) => dropped.has(each as string))).length : 0;
      const { result: lost, undo } = tracked(tools, () => {
        const { lost } = turned ? commands.changeType(id, raw.id, field.type, language, statusOptions(tools.t)) : { lost: 0 };
        commands.setFields(id, (all) =>
          all.map((each) => {
            if (each.id !== raw.id) return each;
            const next = { ...each, ...set };
            if (!turned || !each.options) return next;
            // Eldeki değerlerden çıkan seçenekler, istenen listede yoksa da kalır.
            const wanted = args.options ? optionsFrom(args.options, each.options, field.type) : each.options;
            next.options = [...wanted, ...each.options.filter((old) => !wanted.some((option) => option.id === old.id))];
            if (field.type === "status" && !next.options.length) next.options = newField("status", tools.t).options;
            return next;
          }),
        );
        if (set.formula !== undefined || set.relation !== undefined) mustWork(tools, id, raw.id);
        return lost;
      });
      const home = { id, fields: readFields(space.page(id)!.fields) };
      const notes = [lost && `${lost} value${lost > 1 ? "s" : ""} could not be converted and ${lost > 1 ? "were" : "was"} cleared.`, used && `${rowCount(used)} used a removed option and lost that value.`].filter(Boolean);
      return { text: [`Changed:\n${describe(tools, home.fields.find((each) => each.id === raw.id)!, home)}`, ...notes].join("\n"), page: id, undo };
    },
  }),

  tool<{ database_id: string; property: string }>({
    name: "remove_property",
    group: "edit",
    description: "Delete a field of a database with its values in every row. The matching field of a relation in the other database is deleted too.",
    input: { type: "object", properties: { database_id: DATABASE_ID, property: { type: "string", description: "Name or id of the field." } }, required: ["database_id", "property"] },
    about: ({ database_id, property }, tools) => {
      const { database, field } = doomed(tools, database_id, property);
      const known = resolveFields(tools.space, database, tools.language).find(({ id }) => id === field.id)!;
      const count = rowsOf(tools.space, database.id).filter((row) => ![undefined, false].includes(valueOf(row, known) as undefined | false)).length;
      return { title: tools.t("did.fieldRemove", { page: nameOf(tools, database), field: field.name }), detail: count ? tools.t("did.fieldValues", { count: String(count) }) : undefined };
    },
    run: ({ database_id, property }, tools) => {
      const { database, field } = doomed(tools, database_id, property);
      const { undo } = tracked(tools, () => void tools.commands.removeField(database.id, field.id));
      return { text: `Deleted the field "${field.name}" from "${database.title}".`, page: database.id, undo };
    },
  }),

  tool<AddRowArgs>({
    name: "add_row",
    group: "create",
    description: "Add one row to a database. Use add_rows for more than a few.",
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        title: { type: "string", maxLength: 2000 },
        values: VALUES,
        markdown: { type: "string", maxLength: 400_000, description: "Text of the row's own page, as Markdown." },
        template: { type: "string", description: "Name or id of a row template from read_database. Its values and text are copied; values given here win." },
        parent_row: { type: "string", description: "Id of another row of this database, to make this one its subtask." },
        add_options: ADD_OPTIONS,
      },
      required: ["database_id", "title"],
    },
    about: (args, tools) => {
      const { database, entries, from, under } = planRow(tools, args);
      return {
        title: tools.t("did.row", { page: nameOf(tools, database), row: args.title || tools.t("page.untitled") }),
        detail: [shorten(tools, [...(under ? [`↳ ${nameOf(tools, under)}`] : []), ...(from ? [`${tools.t("did.rowTemplate")}: ${from.title}`] : []), ...pairs(tools, entries)]), args.markdown?.trim()].filter(Boolean).join("\n\n") || undefined,
      };
    },
    run: async (args, tools) => {
      const { commands, space } = tools;
      const { from: template } = planRow(tools, args);
      // Şablonun yazısı önceden okunur ki satırla birlikte gelsin.
      if (template) await space.content(template.id);
      const { database, draft, entries, from, under } = planRow(tools, args);
      const { values, later } = split(entries, !!from);
      const { result: id, undo } = tracked(tools, () => {
        draft.save(database.id);
        const id = commands.addRow(database.id, { title: args.title, values, template: from?.id, under: under?.id });
        write(tools, id, later);
        if (args.markdown?.trim()) space.putContent(id, { v: 1, blocks: blocksFrom(tools, args.markdown) } as unknown as Json);
        return id;
      });
      return { text: `Added "${args.title}" to "${database.title}" (row id: ${id}).`, page: id, undo: undoAdded(tools, [id], undo) };
    },
  }),

  tool<{ database_id: string; rows: NewRow[]; add_options?: boolean }>({
    name: "add_rows",
    group: "bulk",
    description: `Add many rows to a database at once, at most ${MOST_ADDED}. If one row is wrong, none are added.`,
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        rows: { type: "array", minItems: 1, maxItems: MOST_ADDED, items: { type: "object", properties: { title: { type: "string", maxLength: 2000 }, values: VALUES }, required: ["title"] } },
        add_options: ADD_OPTIONS,
      },
      required: ["database_id", "rows"],
    },
    about: ({ database_id, rows, add_options }, tools) => {
      const database = writable(tools, database_id);
      const planned = planRows(new Draft(tools, readFields(database.fields), add_options), rows);
      return { title: tools.t("did.rows", { page: nameOf(tools, database), count: String(rows.length) }), detail: newLines(tools, planned) };
    },
    run: ({ database_id, rows, add_options }, tools) => {
      const database = writable(tools, database_id);
      const draft = new Draft(tools, readFields(database.fields), add_options);
      const planned = planRows(draft, rows);
      const { result: ids, undo } = tracked(tools, () => insertRows(tools, database.id, draft, planned));
      return { text: `Added ${rowCount(ids.length)} to "${database.title}". Row ids, in order: ${ids.join(", ")}`, page: database.id, undo: undoAdded(tools, ids, undo) };
    },
  }),

  tool<{ row_id: string; title?: string; values?: Given; add_options?: boolean }>({
    name: "update_row",
    group: "edit",
    description: "Change the title or values of one database row. Fields that are not given stay as they are. A date given as a plain string keeps the repeat and reminder of the old date. Finishing a repeating task creates the next row.",
    input: { type: "object", properties: { row_id: ROW_ID, title: { type: "string", maxLength: 2000 }, values: VALUES, add_options: ADD_OPTIONS }, required: ["row_id"] },
    about: (args, tools) => {
      const { row, database, entries } = planOne(tools, args);
      const fields = resolveFields(tools.space, database, tools.language);
      const old = (id: string) => textOf(row, fields.find((field) => field.id === id)!, tools.language) || "–";
      return {
        title: tools.t("did.rowChange", { page: nameOf(tools, database), row: nameOf(tools, row) }),
        detail: shorten(tools, [...(args.title !== undefined ? [`${nameOf(tools, row)} → ${args.title}`] : []), ...entries.map(({ field, value }) => `${field.name}: ${old(field.id)} → ${written(tools, field, value)}`)]),
      };
    },
    run: (args, tools) => {
      const { row, database, draft, entries } = planOne(tools, args);
      const { undo, repeated } = changeRows(tools, database, draft, [{ row, title: args.title, entries }]);
      return { text: `Updated "${args.title ?? row.title}".${repeated}`, page: row.id, undo };
    },
  }),

  tool<UpdateRowsArgs>({
    name: "update_rows",
    group: "bulk",
    description: `Write the same values into many rows of a database, chosen by row_ids or by filters. Use edit_rows when the values differ. At most ${MOST_CHANGED} rows.`,
    input: {
      type: "object",
      properties: { database_id: DATABASE_ID, row_ids: { type: "array", minItems: 1, maxItems: MOST_CHANGED, items: { type: "string" } }, filters: { ...FILTERS, description: `Instead of row_ids; [] means every row. ${FILTERS.description}` }, match: MATCH, values: VALUES, add_options: ADD_OPTIONS },
      required: ["database_id", "values"],
    },
    about: (args, tools) => {
      const { database, jobs } = planSame(tools, args);
      const names = jobs.slice(0, MOST_LINES).map(({ row }) => nameOf(tools, row));
      return {
        title: tools.t("did.rowsChange", { page: nameOf(tools, database), count: String(jobs.length) }),
        detail: [shorten(tools, pairs(tools, jobs[0]!.entries)), shorten(tools, [...names, ...jobs.slice(MOST_LINES).map(() => "")])].join("\n\n"),
      };
    },
    run: (args, tools) => {
      const { database, draft, jobs, skipped } = planSame(tools, args);
      const { undo, repeated } = changeRows(tools, database, draft, jobs);
      return { text: `Changed ${rowCount(jobs.length)} in "${database.title}".${locks(skipped)}${repeated}`, page: database.id, undo };
    },
  }),

  tool<EditRowsArgs>({
    name: "edit_rows",
    group: "bulk",
    description: `Change many rows of a database, each with its own title or values. At most ${MOST_ADDED} rows. If one is wrong, none are changed.`,
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        rows: { type: "array", minItems: 1, maxItems: MOST_ADDED, items: { type: "object", properties: { row_id: ROW_ID, title: { type: "string", maxLength: 2000 }, values: VALUES }, required: ["row_id"] } },
        add_options: ADD_OPTIONS,
      },
      required: ["database_id", "rows"],
    },
    about: (args, tools) => {
      const { database, jobs } = planEdits(tools, args);
      return { title: tools.t("did.rowsChange", { page: nameOf(tools, database), count: String(jobs.length) }), detail: jobLines(tools, jobs) };
    },
    run: (args, tools) => {
      const { database, draft, jobs } = planEdits(tools, args);
      const { undo, repeated } = changeRows(tools, database, draft, jobs);
      return { text: `Changed ${rowCount(jobs.length)} in "${database.title}".${repeated}`, page: database.id, undo };
    },
  }),

  tool<FillArgs>({
    name: "fill_column",
    group: "bulk",
    description: `Fill one field in all rows of a database, or only where it is empty: with the same value, or with a list that has one value for each row. At most ${MOST_CHANGED} rows.`,
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        property: { type: "string", description: "Name or id of the field." },
        value: { description: "One value for every row, written as in add_row. null clears the field." },
        values: { type: "array", maxItems: MOST_CHANGED, items: {}, description: "One value for each row to fill, in the order of read_database without view and sorts." },
        only_empty: { type: "boolean", description: "Leave rows that already have a value alone. Default false." },
        add_options: ADD_OPTIONS,
      },
      required: ["database_id", "property"],
    },
    about: (args, tools) => {
      const { database, field, jobs } = planFill(tools, args);
      return { title: tools.t("did.fill", { page: nameOf(tools, database), field: field.name, count: String(jobs.length) }), detail: jobLines(tools, jobs) };
    },
    run: (args, tools) => {
      const { database, draft, field, jobs, skipped } = planFill(tools, args);
      const { undo, repeated } = changeRows(tools, database, draft, jobs);
      return { text: `Filled "${field.name}" in ${rowCount(jobs.length)} of "${database.title}".${locks(skipped)}${repeated}`, page: database.id, undo };
    },
  }),

  tool<ViewSpec>({
    name: "set_view",
    group: "edit",
    description: "Add, change or remove a view of a database. The rows stay the same; a view only decides how they are shown. When changing, give only what should change; filters, sorts, hidden and sums replace the old ones, and an empty list clears them.",
    input: {
      type: "object",
      properties: {
        database_id: DATABASE_ID,
        action: { type: "string", enum: ["add", "change", "remove"] },
        view: { type: "string", description: "Name or id of the view to change or remove." },
        type: { type: "string", enum: VIEW_TYPES },
        name: { type: "string", maxLength: 200, description: '"" shows the name of the type.' },
        filters: FILTERS,
        match: MATCH,
        sorts: SORTS,
        hidden: { type: "array", items: { type: "string" }, description: "Names of the fields not shown in this view." },
        by: { type: "string", description: "Board: the status, select, multi, person or check field that makes the columns. Calendar and timeline: the date field (a calendar can also use the created field). Chart: the field that makes the parts." },
        group: { type: "string", description: 'Field that divides the rows into sections. "" removes it. Not for boards.' },
        split: { type: "string", description: 'Second field to divide by. "" removes it.' },
        sums: { type: "object", additionalProperties: true, description: `Calculation under a table column, by field name: {"Price": "sum"}. Known: ${SUMMARIES.join(", ")}.` },
        chart: { type: "string", enum: CHARTS },
        measure: { type: "string", enum: MEASURES, description: "Chart: count the rows, or add up or average the number field given in of." },
        of: { type: "string", description: "Chart: the number field to measure." },
        scale: { type: "string", enum: SCALES, description: "Timeline scale." },
        note: { type: "string", maxLength: 2000, description: "Form: the text above the questions." },
        thanks: { type: "string", maxLength: 500, description: "Form: the text shown after an answer is sent." },
      },
      required: ["database_id", "action"],
    },
    about: (args, tools) => {
      const { database, fields, old, next } = planView(tools, args);
      const view = next ?? old!;
      const key = { add: "did.viewAdd", change: "did.viewChange", remove: "did.viewRemove" } as const;
      const named = (id: string) => (id === TITLE ? tools.t("field.title") : nameIn(fields, id));
      const lines = next
        ? [
            ...(old && viewName(tools, old) !== viewName(tools, next) ? [`${viewName(tools, old)} → ${viewName(tools, next)}`] : []),
            ...(next.by && (args.by !== undefined || !old) ? [`${tools.t(next.type === "board" ? "view.byColumn" : next.type === "chart" ? "view.group" : "view.byDay")}: ${named(next.by)}`] : []),
            ...(args.group ? [`${tools.t("view.group")}: ${named(next.group!)}`] : []),
            ...(args.split ? [`${tools.t("view.split")}: ${named(next.split!)}`] : []),
            ...(args.filters ? next.filters.map((filter) => `${tools.t("filter.title")}: ${filterText(tools, fields, filter)}`) : []),
            ...(args.sorts ? next.sorts.map(({ field, desc }) => `${tools.t("sort.title")}: ${named(field)} ${desc ? "↓" : "↑"}`) : []),
            ...(args.hidden?.length ? [`${tools.t("field.hide")}: ${next.hidden.map(named).join(", ")}`] : []),
          ]
        : [];
      return { title: tools.t(key[args.action], { page: nameOf(tools, database), view: viewName(tools, view) }), detail: shorten(tools, lines) };
    },
    run: (args, tools) => {
      const { commands } = tools;
      const { database, fields, old, next } = planView(tools, args);
      const { undo } = tracked(tools, () =>
        void commands.setViews(database.id, (views) => (!old ? [...views, next!] : next ? views.map((view) => (view.id === old.id ? next : view)) : views.filter(({ id }) => id !== old.id))),
      );
      const done = { add: "Added", change: "Changed", remove: "Removed" }[args.action];
      return { text: `${done} the view:\n${viewLine(tools, next ?? old!, fields)}`, page: database.id, undo };
    },
  }),
];

function doomed(tools: Tools, id: string, property: string) {
  const database = writable(tools, id);
  const field = fieldOf(readFields(database.fields), property);
  // İlişkinin öbür veritabanındaki karşılığı da silinir; o kilitliyse dokunulmaz.
  if (field.type === "relation" && !field.mirror && field.to && tools.space.isLive(field.to)) openPage(tools, field.to);
  return { database, field };
}

function planOne(tools: Tools, { row_id, title, values = {}, add_options }: { row_id: string; title?: string; values?: Given; add_options?: boolean }) {
  const { row, database } = rowFor(tools, row_id);
  if (title === undefined && !Object.keys(values).length) throw new ToolError("Nothing to change. Give title or values.");
  const draft = new Draft(tools, readFields(database.fields), add_options);
  return { row, database, draft, entries: draft.entries(values, row) };
}
