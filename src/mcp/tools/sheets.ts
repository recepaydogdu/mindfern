import { Calc, usedSize } from "../../sheet/calc";
import { closeFormula, filledPart, sortArea, sortRows, typedCell } from "../../sheet/edit";
import { functionOf, FUNCTIONS } from "../../sheet/functions";
import {
  ALIGNS,
  type Cell,
  cellAt,
  type CellStyle,
  clearCells,
  fillCells,
  freeName,
  isSheets,
  NARROWEST,
  newSheet,
  putCells,
  readSheets,
  renameSheet,
  resize,
  type Sheet,
  SHEET,
  spots,
  styleCells,
  toStoredSheets,
  WIDEST,
  withContent,
} from "../../sheet/model";
import { parse, shiftRefs, SyntaxProblem, tokenize } from "../../sheet/parse";
import { type Area, areaName, areaSize, colIndex, colName, MOST_COLS, MOST_ROWS, readArea, type Spot, spotName } from "../../sheet/ref";
import { FORMATS, type Format, fromSerial, isSerial, Problem, show } from "../../sheet/value";
import { TAG_COLORS, type TagColor } from "../../store/look";
import type { Page } from "../../store/types";
import { type Schema, ToolError } from "../schema";
import { livePage, nameOf, openPage, tool, type Tools } from "../tool";
import { iconFrom, parentFor } from "./pages";

/** Bir çağrıda değişen en çok hücre. */
const MOST_CELLS = 50_000;
const MOST_TEXT = 40_000;
const MOST_LINES = 20;

const SHEET_ID = { type: "string", description: "Id of the spreadsheet page, from search_notes or list_pages." } as const;
const TAB = { type: "string", description: "Name of the sheet tab. Default: the first tab." } as const;
const CELLS =
  'A cell is a number, true or false, null for empty, or a string. A string is read as if typed: "2026-12-25" and "2026-12-25 14:30" become dates, "20%" a percent (stored as 0.2), "₺100" or "$12.50" an amount; start it with \' to keep it as text. Give plain numbers as JSON numbers. ' +
  'A string that starts with = is a formula: write English function names, commas between values and a dot for decimals, such as =IF(SUM(B2:B9)>1.5, "high", "low"), whatever language the app is in. Another tab is written as Budget!A1 or \'My budget\'!A1. ' +
  `Functions: ${FUNCTIONS.map(({ en }) => en).join(", ")}.`;
const ROWS = { type: "array", maxItems: MOST_ROWS, items: { type: "array", maxItems: MOST_COLS, items: {} }, description: `Rows of cells, from the top left. ${CELLS}` } as const satisfies Schema;

const OPS = ["set", "clear", "format", "insert_rows", "delete_rows", "insert_columns", "delete_columns", "fill", "sort", "freeze", "column_width", "add_tab", "rename_tab", "delete_tab"] as const;
interface Edit {
  op: (typeof OPS)[number];
  tab?: string;
  range?: string;
  value?: unknown;
  values?: unknown[][];
  to?: string;
  at?: string;
  count?: number;
  by?: string;
  descending?: boolean;
  on?: boolean;
  width?: number;
  name?: string;
  number_format?: Format;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  align?: CellStyle["a"] | "auto";
  color?: TagColor | "none";
  fill?: TagColor | "none";
}

const sheetPage = (tools: Tools, id: string, open: (tools: Tools, id: string) => Page): Page => {
  const page = open(tools, id);
  if (page.kind !== SHEET) throw new ToolError(`"${page.title}" is a ${page.kind}, not a spreadsheet. Use create_sheet to make one.`);
  return page;
};

function within<T>(place: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw error instanceof ToolError ? new ToolError(`${place}: ${error.message}`) : error;
  }
}

const quoted = (sheets: readonly Sheet[]) => sheets.map(({ name }) => `"${name}"`).join(", ");
function tabOf(sheets: readonly Sheet[], given: string | undefined): Sheet {
  if (given === undefined) return sheets[0]!;
  const wanted = given.trim().toLocaleLowerCase();
  const found = sheets.find(({ name }) => name.toLocaleLowerCase() === wanted) ?? sheets.find(({ id }) => id === given);
  if (!found) throw new ToolError(`No tab named "${given}". Tabs: ${quoted(sheets)}.`);
  return found;
}
function tabName(sheets: readonly Sheet[], given: string | undefined): string {
  const name = given?.trim();
  if (!name) throw new ToolError("A tab needs a name.");
  if (sheets.some((sheet) => sheet.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new ToolError(`There is already a tab named "${name}".`);
  return name;
}

function areaFrom(given: string | undefined, what = "range"): Area {
  const area = given === undefined ? undefined : readArea(given);
  if (!area) throw new ToolError(`${what} must be a cell or an area such as B2 or B2:D10, within ${colName(MOST_COLS - 1)}${MOST_ROWS}.`);
  if (areaSize(area) > MOST_CELLS) throw new ToolError(`${what} covers ${areaSize(area)} cells; at most ${MOST_CELLS} at once.`);
  return area;
}
function columnFrom(given: string | undefined, what = "at"): number {
  const col = given !== undefined && /^[A-Za-z]{1,3}$/.test(given.trim()) ? colIndex(given.trim()) : -1;
  if (col < 0 || col >= MOST_COLS) throw new ToolError(`${what} must be a column letter such as "C".`);
  return col;
}
function rowFrom(given: string | undefined): number {
  const row = given !== undefined && /^\d{1,6}$/.test(given.trim()) ? Number(given) : 0;
  if (row < 1 || row > MOST_ROWS) throw new ToolError('at must be a row number such as "3".');
  return row - 1;
}

/** Formülü denetler; okunamayan ya da bilinmeyen işlevli formül hücreye yazılmaz. */
function checkFormula(formula: string) {
  try {
    const source = closeFormula(formula).slice(1);
    parse(source);
    const tokens = tokenize(source);
    const unknown = tokens.find((token, i) => {
      const next = tokens[i + 1];
      return token.type === "name" && next?.type === "mark" && next.mark === "(" && !functionOf(token.name);
    });
    if (unknown?.type === "name") throw new ToolError(`There is no function ${unknown.name}. Functions: ${FUNCTIONS.map(({ en }) => en).join(", ")}.`);
  } catch (error) {
    if (error instanceof SyntaxProblem) throw new ToolError(`The formula ${formula} cannot be read. Use English function names, commas between values and a dot for decimals.`);
    throw error;
  }
}

/** Verilen değerin hücrede saklanacak hâli; hücrenin biçimi kalır. Yazılar her dilde aynı okunur. */
function cellFrom(given: unknown, old: Cell | undefined): Cell | undefined {
  if (given === null) return old?.s && { s: old.s };
  if (typeof given === "boolean" || (typeof given === "number" && Number.isFinite(given))) return withContent(old, { v: given });
  if (typeof given !== "string") throw new ToolError("a cell must be a number, a string, true, false or null.");
  if (/^=./s.test(given) && old?.s?.n !== "text") checkFormula(given);
  return typedCell(given, old, "en");
}

function putGrid(sheet: Sheet, { row: top, col: left }: Spot, values: readonly (readonly unknown[])[]): Sheet {
  const wide = Math.max(0, ...values.map((line) => line.length));
  if (values.length * wide > MOST_CELLS) throw new ToolError(`At most ${MOST_CELLS} cells can be written at once.`);
  if (top + values.length > MOST_ROWS || left + wide > MOST_COLS) throw new ToolError(`The values do not fit; a tab has at most ${MOST_ROWS} rows and ${MOST_COLS} columns.`);
  return putCells(
    sheet,
    values.flatMap((line, r) =>
      line.map((given, c): [Spot, Cell | undefined] => {
        const spot = { row: top + r, col: left + c };
        return [spot, within(spotName(spot), () => cellFrom(given, cellAt(sheet, spot.row, spot.col)))];
      }),
    ),
  );
}

function setCells(sheet: Sheet, { range, value, values }: Edit): Sheet {
  const area = areaFrom(range);
  if ((value === undefined) === (values === undefined)) throw new ToolError("Give either value or values.");
  if (values) {
    const [high, wide] = [area.bottom - area.top + 1, area.right - area.left + 1];
    if (areaSize(area) > 1 && (values.length !== high || values.some((line) => line.length !== wide))) throw new ToolError(`values must have ${high} rows of ${wide} cells to fit ${areaName(area)}. Or give only the top left cell as range.`);
    return putGrid(sheet, { row: area.top, col: area.left }, values);
  }
  const start = { row: area.top, col: area.left };
  // Formül, aşağı doldurulmuş gibi her hücrede kayar.
  return putCells(
    sheet,
    [...spots(area)].map((spot): [Spot, Cell | undefined] => {
      const cell = within(spotName(spot), () => cellFrom(value, cellAt(sheet, spot.row, spot.col)));
      return [spot, cell?.f === undefined ? cell : { ...cell, f: shiftRefs(cell.f, spot.row - start.row, spot.col - start.col) }];
    }),
  );
}

const STYLES = ["number_format", "bold", "italic", "strike", "align", "color", "fill"] as const;
function styleFrom(edit: Edit): Partial<Record<keyof CellStyle, unknown>> {
  if (!STYLES.some((key) => edit[key] !== undefined)) throw new ToolError(`format needs at least one of: ${STYLES.join(", ")}.`);
  const { number_format, bold, italic, strike, align, color, fill } = edit;
  return {
    ...(number_format && { n: number_format === "auto" ? undefined : number_format }),
    ...(bold !== undefined && { b: bold }),
    ...(italic !== undefined && { i: italic }),
    ...(strike !== undefined && { x: strike }),
    ...(align && { a: align === "auto" ? undefined : align }),
    ...(color && { color: color === "none" ? undefined : color }),
    ...(fill && { fill: fill === "none" ? undefined : fill }),
  };
}

/** Bir işin sonucu; sekmelerin kendisi değişmez, yenileri döner. */
function apply(sheets: readonly Sheet[], edit: Edit, { language, t }: Tools): readonly Sheet[] {
  if (edit.op === "add_tab") return [...sheets, newSheet(edit.name === undefined ? freeName(sheets, t("sheet.tab")) : tabName(sheets, edit.name))];
  const sheet = tabOf(sheets, edit.tab);
  const put = (next: Sheet) => sheets.map((each) => (each.id === sheet.id ? next : each));
  switch (edit.op) {
    case "set":
      return put(setCells(sheet, edit));
    case "clear":
      return put(clearCells(sheet, areaFrom(edit.range)));
    case "format":
      return put(styleCells(sheet, areaFrom(edit.range), styleFrom(edit)));
    case "insert_rows":
    case "delete_rows":
    case "insert_columns":
    case "delete_columns": {
      const side = edit.op.endsWith("rows") ? "row" : "col";
      const at = side === "row" ? rowFrom(edit.at) : columnFrom(edit.at);
      const count = edit.count ?? 1;
      const size = side === "row" ? sheet.rows : sheet.cols;
      const removing = edit.op.startsWith("delete");
      if (removing ? at + count > size : at > size) throw new ToolError(`The tab has only ${size} ${side === "row" ? "rows" : "columns"}.`);
      const next = resize(sheets, sheet.id, side, at, removing ? -count : count);
      if (!next) throw new ToolError(removing ? "A tab needs at least one row and one column." : `A tab has at most ${MOST_ROWS} rows and ${MOST_COLS} columns.`);
      return next;
    }
    case "fill": {
      const [from, to] = [areaFrom(edit.range), areaFrom(edit.to, "to")];
      const down = from.left === to.left && from.right === to.right;
      const across = from.top === to.top && from.bottom === to.bottom;
      if (!down && !across) throw new ToolError("to must have the same columns as range (filling up or down) or the same rows (filling left or right).");
      return put(fillCells(sheet, from, to));
    }
    case "sort": {
      const area = edit.range === undefined ? sortArea(sheet, { top: 0, left: 0, bottom: 0, right: 0 }) : areaFrom(edit.range);
      const by = columnFrom(edit.by, "by");
      if (by < area.left || by > area.right) throw new ToolError(`Column ${colName(by)} is not in ${areaName(area)}.`);
      return put(sortRows(sheet, area, by, edit.descending === true, new Calc(sheets, language), language));
    }
    case "freeze":
      return put({ ...sheet, frozen: edit.on ?? true });
    case "column_width": {
      const col = columnFrom(edit.at);
      if (edit.width === undefined || edit.width < NARROWEST || edit.width > WIDEST) throw new ToolError(`width must be between ${NARROWEST} and ${WIDEST}.`);
      if (col >= sheet.cols) throw new ToolError(`The tab has only ${sheet.cols} columns.`);
      return put({ ...sheet, widths: { ...sheet.widths, [col]: Math.round(edit.width) } });
    }
    case "rename_tab":
      if (edit.name?.trim() === sheet.name) return sheets;
      return renameSheet(sheets, sheet.id, tabName(sheets.filter(({ id }) => id !== sheet.id), edit.name));
    case "delete_tab":
      if (edit.tab === undefined) throw new ToolError("Give tab, the name of the tab to delete.");
      if (sheets.length === 1) throw new ToolError("A spreadsheet needs at least one tab.");
      return sheets.filter(({ id }) => id !== sheet.id);
  }
}

/** Tablo kapalıyken de yanlış olduğu belli olan işler için kullanıcıya sorulmaz. */
function precheck(edits: readonly Edit[]) {
  edits.forEach((edit, i) =>
    within(`edits[${i}]`, () => {
      const blank = newSheet("");
      if (edit.op === "set") setCells(blank, edit);
      else if (edit.op === "clear") areaFrom(edit.range);
      else if (edit.op === "format") {
        areaFrom(edit.range);
        styleFrom(edit);
      } else if (edit.op === "insert_rows" || edit.op === "delete_rows") rowFrom(edit.at);
      else if (edit.op === "insert_columns" || edit.op === "delete_columns" || edit.op === "column_width") columnFrom(edit.at);
      else if (edit.op === "sort") columnFrom(edit.by, "by");
      else if (edit.op === "rename_tab") tabName([], edit.name);
    }),
  );
}

const cellText = (given: unknown) => (given === null ? "–" : String(given));
function editLine({ t }: Tools, edit: Edit): string {
  const at = `${edit.tab ? `${edit.tab}!` : ""}${edit.range ?? ""}`;
  const place = edit.at ?? "";
  const count = String(edit.count ?? 1);
  switch (edit.op) {
    case "set":
      return `${at}: ${edit.values ? edit.values.map((line) => line.map(cellText).join(" | ")).join("\n") : cellText(edit.value)}`;
    case "clear":
      return t("did.sheetClear", { place: at });
    case "format":
      return `${t("did.sheetFormat", { place: at })}: ${STYLES.flatMap((key) => (edit[key] === undefined ? [] : [`${key} ${String(edit[key])}`])).join(", ")}`;
    case "insert_rows":
      return t("did.sheetRowsAdd", { place, count });
    case "delete_rows":
      return t("did.sheetRowsRemove", { place, count });
    case "insert_columns":
      return t("did.sheetColsAdd", { place, count });
    case "delete_columns":
      return t("did.sheetColsRemove", { place, count });
    case "fill":
      return t("did.sheetFill", { place: at, name: edit.to ?? "" });
    case "sort":
      return `${t("did.sheetSort", { place: at || t("sheet.tab") })}: ${edit.by ?? ""} ${edit.descending ? "↓" : "↑"}`;
    case "freeze":
      return t(edit.on === false ? "did.sheetUnfreeze" : "did.sheetFreeze");
    case "column_width":
      return `${t("did.sheetWidth", { place })}: ${edit.width ?? ""}`;
    case "add_tab":
      return t("did.sheetTabAdd", { place: edit.name ?? "" });
    case "rename_tab":
      return t("did.sheetTabName", { place: edit.tab ?? "", name: edit.name ?? "" });
    case "delete_tab":
      return t("did.sheetTabRemove", { place: edit.tab ?? "" });
  }
}
function shorten({ t }: Tools, text: string): string | undefined {
  const lines = text.split("\n");
  const shown = lines.slice(0, MOST_LINES).map((line) => (line.length > 200 ? `${line.slice(0, 200)}…` : line));
  if (lines.length > shown.length) shown.push(t("did.more", { count: String(lines.length - shown.length) }));
  return shown.join("\n") || undefined;
}

/** Hatalı sonuç veren hücreler; yapay zekâ formülünü düzeltebilsin. */
function errorsIn(sheets: readonly Sheet[], language: string): string {
  const calc = new Calc(sheets, language);
  const found: string[] = [];
  for (const sheet of sheets) {
    for (const [row, line] of sheet.cells) {
      for (const [col, { f }] of line) {
        if (f === undefined) continue;
        const value = calc.value(sheet, row, col);
        if (value instanceof Problem) found.push(`${sheets.length > 1 ? `${sheet.name}!` : ""}${spotName({ row, col })} ${value.code}`);
      }
    }
  }
  return found.length ? `\nCells with an error: ${found.slice(0, 20).join(", ")}${found.length > 20 ? ` and ${found.length - 20} more` : ""}.` : "";
}

/** Görünen değer; biçim sayıyı değiştiriyorsa yanında ham hâli, formül varsa o da yazılır. */
function cellLine(sheet: Sheet, { row, col }: Spot, calc: Calc, language: string): string | undefined {
  const cell = cellAt(sheet, row, col);
  if (cell?.v === undefined && cell?.f === undefined) return undefined;
  const value = calc.value(sheet, row, col);
  const format = calc.format(sheet, row, col);
  const text = show(value, format, language).replace(/\n/g, "\\n");
  const raw =
    typeof value !== "number"
      ? ""
      : (format === "date" || format === "time") && isSerial(value)
        ? fromSerial(value).toISOString().slice(0, format === "date" ? 10 : 16)
        : String(value);
  return `${spotName({ row, col })}: ${text}${raw && raw !== text ? ` (${raw})` : ""}${cell.f === undefined ? "" : ` [${cell.f}]`}`;
}

const normal = (sheets: readonly Sheet[]) => {
  const stored: unknown = toStoredSheets(sheets);
  return JSON.stringify(toStoredSheets(readSheets(isSheets(stored) ? stored.sheets : null, "")));
};

interface TabSpec {
  name?: string;
  rows?: unknown[][];
  header?: boolean;
}
function buildTabs({ t }: Tools, tabs: readonly TabSpec[]): Sheet[] {
  const sheets: Sheet[] = [];
  tabs.forEach(({ name, rows = [], header = false }, i) =>
    within(`tabs[${i}]`, () => {
      const empty = newSheet(name === undefined ? freeName(sheets, t("sheet.tab")) : tabName(sheets, name));
      const filled = putGrid(empty, { row: 0, col: 0 }, rows);
      const wide = usedSize(filled).cols;
      sheets.push(header && wide ? { ...styleCells(filled, { top: 0, left: 0, bottom: 0, right: wide - 1 }, { b: true }), frozen: true } : filled);
    }),
  );
  if (sheets.reduce((total, { cells }) => total + [...cells.values()].reduce((sum, line) => sum + line.size, 0), 0) > MOST_CELLS) throw new ToolError(`At most ${MOST_CELLS} cells can be written at once. Create the spreadsheet with fewer and add the rest with edit_sheet.`);
  return sheets;
}

export const sheetTools = [
  tool<{ title: string; parent_id?: string; icon?: string; tabs?: TabSpec[] }>({
    name: "create_sheet",
    group: "create",
    description: "Create a spreadsheet page with one or more tabs, filled with values and formulas. For a list of things with properties, create_database is usually better.",
    input: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 500 },
        parent_id: { type: "string", description: 'Id of the page to put it in, or "" for the top level.' },
        icon: { type: "string", description: 'An emoji, or an icon name with an optional color such as "chart:blue".' },
        tabs: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: { type: "object", properties: { name: { type: "string", maxLength: 100 }, rows: ROWS, header: { type: "boolean", description: "The first row holds headings: it becomes bold and stays in place." } } },
        },
      },
      required: ["title"],
    },
    about: ({ title, parent_id, icon, tabs = [{}] }, tools) => {
      const parent = parentFor(tools, parent_id);
      if (icon) iconFrom(icon);
      const names = buildTabs(tools, tabs).map(({ name }) => name);
      const text = tabs.map(({ rows = [] }, i) => [names[i]!, ...rows.map((line) => line.map(cellText).join(" | "))].join("\n")).join("\n\n");
      return {
        title: tools.t(parent ? "did.sheetIn" : "did.sheet", { page: title || tools.t("page.untitled"), parent: nameOf(tools, parent ? tools.space.page(parent) : undefined) }),
        detail: shorten(tools, text),
      };
    },
    run: ({ title, parent_id, icon, tabs = [{}] }, tools) => {
      const { commands, space, language } = tools;
      const sheets = buildTabs(tools, tabs);
      const id = commands.createPage({ title, parent: parentFor(tools, parent_id), kind: SHEET, icon: icon ? iconFrom(icon) : { name: "sheet", color: "green" } });
      space.putContent(id, toStoredSheets(sheets));
      return { text: `Created the spreadsheet "${title}" (id: ${id}) with the tabs ${quoted(sheets)}.${errorsIn(sheets, language)}`, page: id, undo: () => space.isLive(id) && commands.trashPage(id) && true };
    },
  }),

  tool<{ page_id: string; tab?: string; range?: string }>({
    name: "read_sheet",
    group: "read",
    description: `Read cells of a spreadsheet. Each filled cell is written as "B2: shown value (plain value) [formula]"; the plain value is given when the number is formatted, and dates as 2026-12-25. Empty cells are left out. At most ${MOST_TEXT} characters at a time; continue with the range it gives.`,
    input: { type: "object", properties: { page_id: SHEET_ID, tab: TAB, range: { type: "string", description: "Area such as A1:F50. Default: everything that is filled." } }, required: ["page_id"] },
    run: async ({ page_id, tab, range }, tools) => {
      const { books, language } = tools;
      const page = sheetPage(tools, page_id, livePage);
      const book = await books.get(page.id);
      const sheet = tabOf(book.sheets, tab);
      const wanted = range === undefined ? { top: 0, left: 0, bottom: MOST_ROWS - 1, right: MOST_COLS - 1 } : readArea(range);
      if (!wanted) throw new ToolError("range must be a cell or an area such as B2 or A1:F50.");
      const area = filledPart(sheet, wanted);
      const calc = book.calc(language);
      const lines: string[] = [];
      let size = 0;
      let next: number | undefined;
      for (let row = area?.top ?? 0; area && row <= area.bottom; row++) {
        const cells: string[] = [];
        for (let col = area.left; col <= area.right; col++) {
          const line = sheet.cells.has(row) ? cellLine(sheet, { row, col }, calc, language) : undefined;
          if (line !== undefined) cells.push(line);
        }
        if (!cells.length) continue;
        const line = cells.join(" | ");
        size += line.length + 1;
        // Tek başına sığmayan satır kesilir; yoksa aynı yerden sonsuza kadar okunurdu.
        if (size > MOST_TEXT && lines.length) {
          next = row;
          break;
        }
        lines.push(line.length > MOST_TEXT ? `${line.slice(0, MOST_TEXT)}… (this row is cut; ask for fewer columns)` : line);
      }
      const tabs = book.sheets.map((each) => {
        const { rows, cols } = usedSize(each);
        return `"${each.name}" (${rows ? `A1:${spotName({ row: rows - 1, col: cols - 1 })}` : "empty"}${each.frozen ? ", first row stays in place" : ""})`;
      });
      return {
        text: [
          `# ${nameOf(tools, page)}`,
          `id: ${page.id}${page.locked ? " · locked" : ""}`,
          `Tabs with their filled area: ${tabs.join(", ")}`,
          `\n"${sheet.name}"${area ? ` ${areaName(area)}` : ""}:`,
          ...(lines.length ? lines : ["(empty)"]),
          ...(next === undefined ? [] : [`(More rows follow. Read on with range: ${areaName({ ...area!, top: next })})`]),
        ].join("\n"),
      };
    },
  }),

  tool<{ page_id: string; edits: Edit[] }>({
    name: "edit_sheet",
    group: "edit",
    description:
      "Change a spreadsheet. edits are done in order, as one step; if one is wrong, nothing changes. Inserting or deleting rows moves the addresses that later edits use. Formulas elsewhere follow moved cells.\n" +
      '- set: range + value (the same for every cell; a formula shifts as if filled down) or values (rows of cells; range is the top left cell or an area of the same size). null empties a cell.\n' +
      "- clear: range. Empties cells and keeps their format.\n" +
      "- format: range + any of number_format, bold, italic, strike, align, color, fill.\n" +
      '- insert_rows, delete_rows: at = row number ("3"), count. New rows go above that row.\n' +
      '- insert_columns, delete_columns: at = column letter ("C"), count. New columns go left of it.\n' +
      "- fill: range = the source cells, to = the larger area to fill; series such as 1, 2 go on.\n" +
      "- sort: by = column letter, descending, range (default: all filled rows; a first row that stays in place is not sorted).\n" +
      "- freeze: on. Keeps the first row in place. - column_width: at = column letter, width in pixels.\n" +
      "- add_tab: name. - rename_tab: tab, name. - delete_tab: tab.",
    input: {
      type: "object",
      properties: {
        page_id: SHEET_ID,
        edits: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: OPS },
              tab: TAB,
              range: { type: "string", description: "Cell or area, such as B2 or B2:D10." },
              value: { description: CELLS },
              values: { type: "array", maxItems: MOST_ROWS, items: { type: "array", maxItems: MOST_COLS, items: {} }, description: "Rows of cells, each written like value." },
              to: { type: "string" },
              at: { type: "string" },
              count: { type: "integer", minimum: 1, maximum: MOST_ROWS, description: "Default 1." },
              by: { type: "string" },
              descending: { type: "boolean" },
              on: { type: "boolean" },
              width: { type: "integer", minimum: NARROWEST, maximum: WIDEST },
              name: { type: "string", maxLength: 100 },
              number_format: { type: "string", enum: FORMATS, description: "int: 1235, two: 1234.50, group: 1,234.5, percent: 0.2 is shown as 20%, time: date and time, text: kept as typed." },
              bold: { type: "boolean" },
              italic: { type: "boolean" },
              strike: { type: "boolean" },
              align: { type: "string", enum: [...ALIGNS, "auto"] },
              color: { type: "string", enum: [...TAG_COLORS, "none"], description: "Text color." },
              fill: { type: "string", enum: [...TAG_COLORS, "none"], description: "Background color." },
            },
            required: ["op"],
          },
        },
      },
      required: ["page_id", "edits"],
    },
    about: ({ page_id, edits }, tools) => {
      const page = sheetPage(tools, page_id, openPage);
      precheck(edits);
      // Tablo açıksa işlerin tamamı denenir; değilse kalan denetim yazarken yapılır.
      const book = tools.books.now(page.id);
      if (book) applyAll(book.sheets, edits, tools);
      return { title: tools.t("did.sheetEdit", { page: nameOf(tools, page) }), detail: shorten(tools, edits.map((edit) => editLine(tools, edit)).join("\n")) };
    },
    run: async ({ page_id, edits }, tools) => {
      const { books, space, language } = tools;
      const { id } = sheetPage(tools, page_id, openPage);
      const opened = await books.get(id);
      // Kullanıcının o anda yazdığı hücre kaybolmasın.
      opened.settle?.();
      applyAll(opened.sheets, edits, tools);
      if ((await space.content(id)) !== null) await space.keepVersion(id);
      const page = sheetPage(tools, page_id, openPage);
      const book = await books.get(id);
      const before = book.sheets;
      const after = applyAll(before, edits, tools);
      if (after === before) throw new ToolError("Nothing changed.");
      book.change(after);
      return {
        text: `Changed "${page.title}".${errorsIn(after, language)}`,
        page: id,
        undo: async () => {
          if (!space.isLive(id) || space.page(id)!.locked) return false;
          const now = await books.get(id);
          now.settle?.();
          if (now.sheets !== after && normal(now.sheets) !== normal(after)) return false;
          now.change(before);
          return true;
        },
      };
    },
  }),
];

const applyAll = (sheets: readonly Sheet[], edits: readonly Edit[], tools: Tools) => edits.reduce((now, edit, i) => within(`edits[${i}]`, () => apply(now, edit, tools)), sheets);
