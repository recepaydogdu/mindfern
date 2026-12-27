import { localFormula } from "../../export/office/xlsx";
import { functionOf } from "../../sheet/functions";
import { ALIGNS, type Cell, type CellStyle, COL_WIDTH, NARROWEST, newSheet, putCells, SHEET, type Sheet, toStoredSheets, WIDEST } from "../../sheet/model";
import { type Node, parse, shiftRefs, SyntaxProblem } from "../../sheet/parse";
import { colIndex, MOST_COLS, MOST_ROWS, type Spot } from "../../sheet/ref";
import { type Format, serial } from "../../sheet/value";
import { TAG_COLORS } from "../../store/look";
import { type Haul, titleFrom } from "../haul";
import type { Source } from "../zip";
import { attr, isOn, kid, kids, nearestColor, number, Pack, relId } from "./xml";

/** `clock`: yalnız saat ya da süre. Bizde günü olmayan saat yoktur. */
type Shape = Format | "clock" | undefined;
interface Look {
  format: Shape;
  style: CellStyle;
}

/** Kodu dosyada yazmayan hazır biçimler. */
const BUILT_IN: Record<number, Shape> = {
  1: "int", 2: "two", 3: "group", 4: "group", 9: "percent", 10: "percent", 14: "date", 15: "date", 16: "date", 17: "date", 18: "clock", 19: "clock", 20: "clock", 21: "clock", 22: "time",
  37: "group", 38: "group", 39: "group", 40: "group", 41: "group", 43: "group", 45: "clock", 46: "clock", 47: "clock", 49: "text",
};
/** 1904 sistemi günleri dört yıl sonradan sayar. */
const MAC_DAYS = serial(1904, 1, 1);

function shapeOf(id: number, code: string | undefined, language: string): Shape {
  if (code === undefined) return [5, 6, 7, 8, 42, 44].includes(id) ? (language === "tr" ? "try" : "usd") : BUILT_IN[id];
  const main = code.split(";")[0]!;
  const money = main.replace(/\[\$-[^\]]*\]/g, "");
  if (/₺|\bTL\b|\bTRY\b/.test(money)) return "try";
  if (/€|\bEUR\b/.test(money)) return "eur";
  if (/£|\bGBP\b/.test(money)) return "gbp";
  if (/\$|\bUSD\b/.test(money)) return "usd";
  const elapsed = /\[(h+|m+|s+)\]/i.test(main);
  const bare = main.replace(/"[^"]*"|\\.|_.|\*.|\[[^\]]*\]/g, "");
  if (elapsed) return "clock";
  if (!/general/i.test(bare)) {
    const [day, clock] = [/[yd]/i.test(bare) || /m{3}/i.test(bare), /[hs]/i.test(bare)];
    if (day) return clock ? "time" : "date";
    if (clock) return "clock";
  }
  if (bare.includes("%")) return "percent";
  if (/[#0],[#0]/.test(bare)) return "group";
  if (/^[#]*0\.00$/.test(bare.trim())) return "two";
  if (/^[#]*0$/.test(bare.trim())) return "int";
  return bare.trim() === "@" ? "text" : undefined;
}

function readLooks(root: Element | undefined, theme: Element | undefined, language: string): Look[] {
  // Dosyada açık renk koyudan önce sayılır.
  const scheme = [...kids(kid(theme, "themeElements", "clrScheme"))].map((color) => { const [value] = kids(color); return attr(value, "lastClr") ?? attr(value, "val") ?? ""; });
  const themed = [scheme[1], scheme[0], scheme[3], scheme[2], ...scheme.slice(4)];
  const color = (element: Element | undefined, use: "text" | "fill") => {
    if (!element) return undefined;
    const index = number(attr(element, "indexed"));
    if (index !== undefined) return INDEXED[index < 8 ? index + 8 : index];
    const hex = attr(element, "rgb")?.slice(-6) ?? themed[number(attr(element, "theme")) ?? -1];
    return nearestColor(hex, use, number(attr(element, "tint")) ?? 0);
  };
  const codes = new Map([...kids(kid(root, "numFmts"))].map((each) => [number(attr(each, "numFmtId")) ?? 0, attr(each, "formatCode") ?? ""]));
  const fonts = [...kids(kid(root, "fonts"))].map((font): CellStyle => {
    const on = (name: string) => { const found = kid(font, name); return !!found && isOn(attr(found, "val")); };
    const tint = color(kid(font, "color"), "text");
    return { ...(on("b") && { b: true }), ...(on("i") && { i: true }), ...(on("strike") && { x: true }), ...(tint && { color: tint }) };
  });
  const fills = [...kids(kid(root, "fills"))].map((fill) => {
    const pattern = kid(fill, "patternFill");
    return attr(pattern, "patternType") === "solid" ? color(kid(pattern, "fgColor"), "fill") : undefined;
  });
  return [...kids(kid(root, "cellXfs"))].map((each) => {
    const id = number(attr(each, "numFmtId")) ?? 0;
    const format = shapeOf(id, codes.get(id), language);
    const across = attr(kid(each, "alignment"), "horizontal")?.replace("centerContinuous", "center");
    const align = ALIGNS.find((side) => side === across);
    const fill = fills[number(attr(each, "fillId")) ?? 0];
    return {
      format,
      style: { ...fonts[number(attr(each, "fontId")) ?? 0], ...(format && format !== "clock" && { n: format }), ...(align && { a: align }), ...(fill && { fill }) },
    };
  });
}
/** Eski renk çizelgesinin ilk satırı. */
const INDEXED: Record<number, CellStyle["color"]> = Object.fromEntries([[10, 1], [11, 4], [12, 6], [13, 3], [14, 8], [15, 5], [16, 1], [17, 4], [18, 6], [19, 3], [20, 7], [21, 5], [22, 0], [23, 0]].map(([index, color]) => [index!, TAG_COLORS[color!]]));

/** Yazının içindeki `_x000D_` gibi kaçışlar. */
const unescape = (text: string) => text.replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))).replace(/\r\n?/g, "\n");
/** Okunuş yazıları dışında hücrenin bütün yazısı. */
function textOf(item: Element | undefined): string {
  let text = "";
  for (const part of kids(item)) {
    if (part.localName === "t") text += part.textContent ?? "";
    else if (part.localName === "r") text += kid(part, "t")?.textContent ?? "";
  }
  return unescape(text);
}

function clockText(days: number): string {
  const seconds = Math.round(days * 86_400);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(Math.floor(seconds / 3600))}:${two(Math.floor(seconds / 60) % 60)}${seconds % 60 ? `:${two(seconds % 60)}` : ""}`;
}

/** Hesaplayabildiğimiz formül; değilse `undefined`. */
export function readFormula(text: string, tabs: ReadonlySet<string>, language: string): string | undefined {
  const english = `=${text.replace(/_xlfn\.(_xlws\.)?/g, "").trim()}`;
  let node: Node;
  try {
    node = parse(english.slice(1));
  } catch (error) {
    if (error instanceof SyntaxProblem) return undefined;
    throw error;
  }
  const known = (each: Node): boolean => {
    if (each.type === "ref") return each.ref.sheet === undefined || tabs.has(each.ref.sheet.toLocaleLowerCase());
    if (each.type === "math") return known(each.left) && known(each.right);
    if ("of" in each) return known(each.of);
    // Dosyadaki adlar aralık adıdır; bizde yalnız TRUE ve FALSE vardır.
    if (each.type === "name") return /^(true|false)$/i.test(each.name);
    if (each.type !== "call") return each.type === "value";
    const found = functionOf(each.name);
    return !!found && each.args.length >= found.min && each.args.length <= found.max && each.args.every(known);
  };
  return known(node) ? localFormula(node, english, language) : undefined;
}

export async function readXlsx(source: Source, haul: Haul, language: string): Promise<void> {
  const pack = await Pack.open(source);
  const { root, rels } = await pack.main("workbook");
  const target = (type: string) => [...rels.values()].find((rel) => rel.type === type)?.target ?? "";
  const [strings, styles, theme] = await Promise.all(["sharedStrings", "styles", "theme"].map((type) => pack.xml(target(type))));
  const shared = [...kids(strings)].map(textOf);
  const looks = readLooks(styles, theme, language);
  const since = isOn(attr(kid(root, "workbookPr"), "date1904") ?? "0") ? MAC_DAYS : 0;
  const tabs = [...kids(kid(root, "sheets"))].flatMap((tab) => {
    const rel = rels.get(relId(tab));
    return rel?.type === "worksheet" ? [{ name: tab.getAttribute("name") || titleFrom(source.path), path: rel.target }] : [];
  });
  const names = new Set(tabs.map(({ name }) => name.toLocaleLowerCase()));
  const sheets: Sheet[] = [];
  for (const { name, path } of tabs) {
    const page = await pack.xml(path);
    if (!page) {
      haul.skip(`${source.path} · ${name}`, "missing");
      continue;
    }
    const { sheet, cut } = readTab(page, newSheet(name), { shared, looks, since, names, language });
    if (cut) haul.skip(`${source.path} · ${name}`, "tooBig", "part");
    if (kid(page, "drawing")) {
      // Grafik ve resimler hesap tablosunda duramaz; sessizce kaybolmasınlar.
      const drawing = (await pack.rels(path)).get(relId(kid(page, "drawing")))?.target;
      for (const { type, target } of drawing ? (await pack.rels(drawing)).values() : []) if (type === "chart" || type === "image") haul.skip(`${source.path} · ${name}: ${target.split("/").at(-1)}`, "type");
    }
    sheets.push(sheet);
  }
  haul.page({ title: titleFrom(source.path), kind: SHEET, content: toStoredSheets(sheets.length ? sheets : [newSheet(titleFrom(source.path))]) });
}

interface Book {
  shared: string[];
  looks: Look[];
  since: number;
  names: ReadonlySet<string>;
  language: string;
}
function readTab(page: Element, empty: Sheet, { shared, looks, since, names, language }: Book): { sheet: Sheet; cut: boolean } {
  const cells: [Spot, Cell][] = [];
  const masters = new Map<string, { formula: string; row: number; col: number }>();
  let cut = false;
  let row = -1;
  for (const line of kids(kid(page, "sheetData"))) {
    row = (number(line.getAttribute("r") ?? undefined) ?? row + 2) - 1;
    let col = -1;
    for (const element of kids(line)) {
      const place = /^([A-Z]+)/i.exec(element.getAttribute("r") ?? "");
      col = place ? colIndex(place[1]!) : col + 1;
      let raw: string | undefined;
      let written: Element | undefined;
      let inside: Element | undefined;
      for (const part of kids(element)) {
        if (part.localName === "v") raw = part.textContent ?? "";
        else if (part.localName === "f") written = part;
        else if (part.localName === "is") inside = part;
      }
      const look = looks[number(element.getAttribute("s") ?? undefined) ?? 0];
      const type = element.getAttribute("t") ?? "n";
      let value: Cell["v"];
      let format = look?.format;
      if (type === "s") value = raw === undefined ? undefined : shared[Number(raw)];
      else if (type === "inlineStr") value = textOf(inside);
      else if (type === "b") value = raw === undefined ? undefined : raw === "1" || raw === "true";
      else if (type === "d" && raw) {
        const [, year, month, day, hour = "0", minute = "0"] = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(raw) ?? [];
        value = year ? serial(Number(year), Number(month), Number(day)) + (Number(hour) * 60 + Number(minute)) / 1440 : raw;
        if (year && !format) format = raw.includes("T") ? "time" : "date";
      } else if (type === "str" || type === "e") value = raw === undefined ? undefined : unescape(raw);
      else {
        value = number(raw?.trim());
        if (value !== undefined && since && (format === "date" || format === "time")) value += since;
      }

      let formula: string | undefined;
      if (written) {
        const kind = written.getAttribute("t");
        const text = written.textContent ?? "";
        const group = written.getAttribute("si") ?? "";
        if (kind === "shared") {
          if (text) masters.set(group, { formula: `=${text}`, row, col });
          const master = masters.get(group);
          formula = master && shiftRefs(master.formula, row - master.row, col - master.col).slice(1);
        } else if (kind !== "dataTable" && kind !== "array") formula = text;
        const kept = formula && readFormula(formula, names, language);
        // Hesaplanmış değeri de yazılmamış, tanımadığımız formül hiç değilse yazısıyla kalır.
        formula = kept ?? (value === undefined && (formula || text) ? `=${formula || text}` : undefined);
      }
      const style: CellStyle = { ...look?.style };
      if (format && format !== "clock") style.n = format;
      if (formula === undefined && format === "clock" && typeof value === "number" && value >= 0) value = clockText(value);
      const content: Cell = formula === undefined ? (value === undefined || value === "" ? {} : { v: value }) : { f: formula };
      const bare = content.v === undefined && content.f === undefined;
      // Boş hücrenin yalnız zemini görünür.
      if (bare && !style.fill) continue;
      if (row >= MOST_ROWS || col >= MOST_COLS || row < 0) {
        cut ||= !bare;
        continue;
      }
      cells.push([{ row, col }, { ...content, ...(Object.keys(style).length && { s: style }) }]);
    }
  }
  const pane = kid(page, "sheetViews", "sheetView", "pane");
  const frozen = attr(pane, "state")?.startsWith("frozen") === true && (number(attr(pane, "ySplit")) ?? 0) >= 1;
  const last = cells.reduce((most, [{ col }]) => Math.max(most, col), 0);
  const widths: Record<number, number> = {};
  for (const col of kids(kid(page, "cols"))) {
    const width = Math.max(NARROWEST, Math.min(WIDEST, Math.round((number(attr(col, "width")) ?? 0) * 7 + 5)));
    if (isOn(attr(col, "hidden") ?? "0") || !attr(col, "width") || width === COL_WIDTH) continue;
    for (let at = (number(attr(col, "min")) ?? 1) - 1; at < Math.min(number(attr(col, "max")) ?? 0, last + 1); at++) widths[at] = width;
  }
  return { sheet: putCells({ ...empty, frozen, widths }, cells), cut };
}
