import { LONGEST, MAIN, OFFICE, quote, xml } from "../../database/sheet";
import { Calc, usedSize } from "../../sheet/calc";
import { functionOf } from "../../sheet/functions";
import { type CellStyle, COL_WIDTH, type Sheet } from "../../sheet/model";
import { type Node, parse, refText, sheetPrefix, SyntaxProblem } from "../../sheet/parse";
import { colName } from "../../sheet/ref";
import { type Format, fromSerial, isSerial, Problem, readTyped, show, type Value } from "../../sheet/value";
import type { Package } from "../pictures";
import { pack, Rels, textColor, wash } from "./parts";

/** Excel'e sonradan gelen işlevler dosyada bu ön ekle durur. */
const NEWER = new Set(["CONCAT", "TEXTJOIN", "IFS", "XLOOKUP", "DAYS"]);
/** Bu sıradaki değerleri yalnız hücre aralığı olabilir; başka bir şey yazılırsa Excel dosyayı bozuk sayar. */
const AREAS: Record<string, (at: number) => boolean> = {
  COUNTBLANK: (at) => at === 0,
  COUNTIF: (at) => at === 0,
  COUNTIFS: (at) => at % 2 === 0,
  SUMIF: (at) => at !== 1,
  SUMIFS: (at) => at === 0 || at % 2 === 1,
  AVERAGEIF: (at) => at !== 1,
  AVERAGEIFS: (at) => at === 0 || at % 2 === 1,
  RANK: (at) => at === 1,
};
const LEVELS: Record<string, number> = { "=": 0, "<>": 0, "<": 0, ">": 0, "<=": 0, ">=": 0, "&": 1, "+": 2, "-": 2, "*": 3, "/": 3, "^": 4 };

interface Spelling {
  separator: string;
  decimal: string;
  call: (name: string) => string;
  bool: (value: boolean) => string;
  /** Sekmenin formüldeki yazılışı; yoksa formül yazılamaz. */
  sheet: (name: string) => string | undefined;
}

/** Çözülmüş formülü istenen dilde yazar; karşılığı yoksa `undefined`. */
export function spell(root: Node, how: Spelling): string | undefined {
  class Impossible extends Error {}
  const write = (node: Node): string => {
    switch (node.type) {
      case "value":
        if (node.value === null) return "";
        if (typeof node.value === "string") return `"${node.value.replaceAll('"', '""')}"`;
        return typeof node.value === "number" ? String(node.value).replace(".", how.decimal) : how.bool(node.value);
      case "ref": {
        const { sheet, ...ref } = node.ref;
        const home = sheet === undefined ? "" : how.sheet(sheet);
        if (home === undefined) throw new Impossible();
        return home + refText(ref);
      }
      case "name": {
        const { value } = readTyped(node.name, "tr");
        if (typeof value !== "boolean") throw new Impossible();
        return how.bool(value);
      }
      case "sign":
        return `-${node.of.type === "math" ? `(${write(node.of)})` : write(node.of)}`;
      case "percent":
        return `${node.of.type === "math" || node.of.type === "sign" ? `(${write(node.of)})` : write(node.of)}%`;
      case "math": {
        const own = LEVELS[node.mark]!;
        const side = (each: Node, least: number) => (each.type === "math" && LEVELS[each.mark]! < least ? `(${write(each)})` : write(each));
        return side(node.left, own) + node.mark + side(node.right, own + 1);
      }
      case "call": {
        const found = functionOf(node.name);
        if (!found || node.args.length < found.min || node.args.length > Math.min(found.max, 255)) throw new Impossible();
        return `${how.call(found.en)}(${node.args.map(write).join(how.separator)})`;
      }
      case "error":
        throw new Impossible();
    }
  };
  try {
    return write(root);
  } catch (error) {
    if (error instanceof Impossible) return undefined;
    throw error;
  }
}

/** Formülün Excel dosyasındaki hâli; Excel'in kabul etmeyeceği formülde `undefined`. */
function toExcel(formula: string, names: ReadonlyMap<string, string>): string | undefined {
  let node: Node;
  try {
    node = parse(formula.slice(1));
  } catch (error) {
    if (error instanceof SyntaxProblem) return undefined;
    throw error;
  }
  const fits = (each: Node): boolean => {
    if (each.type === "value") return typeof each.value !== "string" || each.value.length <= 255;
    if (each.type === "math") return fits(each.left) && fits(each.right);
    if ("of" in each) return fits(each.of);
    if (each.type !== "call") return true;
    const area = AREAS[functionOf(each.name)?.en ?? ""];
    return each.args.every((arg, at) => fits(arg) && (!area?.(at) || arg.type === "ref"));
  };
  if (!fits(node)) return undefined;
  // Excel'de basamak sayısı yazılmadan yuvarlanmaz.
  const whole = (each: Node): Node => {
    if (each.type === "math") return { ...each, left: whole(each.left), right: whole(each.right) };
    if ("of" in each) return { ...each, of: whole(each.of) };
    if (each.type !== "call") return each;
    const args = each.args.map(whole);
    return { ...each, args: args.length === 1 && /^ROUND/.test(functionOf(each.name)?.en ?? "") ? [...args, { type: "value", value: 0 }] : args };
  };
  const text = spell(whole(node), {
    separator: ",",
    decimal: ".",
    call: (name) => (NEWER.has(name) ? `_xlfn.${name}` : name),
    bool: (value) => (value ? "TRUE" : "FALSE"),
    sheet: (name) => { const known = names.get(name.toLocaleLowerCase()); return known === undefined ? undefined : `'${known.replaceAll("'", "''")}'!`; },
  });
  return text !== undefined && text.length <= 8000 ? text : undefined;
}

/** Excel'in kendi biçimleri 0-49, bizim eklediklerimiz 164'ten başlar. */
const MONEY: Partial<Record<Format, { id: number; code: string }>> = {
  try: { id: 164, code: "[$₺-41F]#,##0.00" },
  usd: { id: 165, code: "[$$-409]#,##0.00" },
  eur: { id: 166, code: "[$€-2]#,##0.00" },
  gbp: { id: 167, code: "[$£-809]#,##0.00" },
};
function formatId(format: Format, value: Value, formula: boolean): number {
  const whole = (by: number) => typeof value === "number" && Number.isInteger(Number((value * by).toPrecision(14)));
  switch (format) {
    case "int":
      return 1;
    case "two":
      return 2;
    case "group":
      return whole(1) ? 3 : 4;
    case "percent":
      return whole(100) ? 9 : 10;
    case "date":
      return 14;
    case "time":
      return 22;
    // Yazı biçimli hücredeki formül, Excel'de düzenlenince yazıya dönüşürdü.
    case "text":
      return formula ? 0 : 49;
    default:
      return MONEY[format]?.id ?? 0;
  }
}

/** Aynı kaydı bir kez yazıp sırasını verir. */
class Shelf {
  readonly items: string[];
  private readonly known: Map<string, number>;
  constructor(...first: string[]) {
    this.items = first;
    this.known = new Map(first.map((item, i) => [item, i]));
  }
  put(item: string): number {
    let at = this.known.get(item);
    if (at === undefined) {
      at = this.items.push(item) - 1;
      this.known.set(item, at);
    }
    return at;
  }
}

/** Sekme adında bu işaretler, 31'den uzun yazı ve yinelenen ad olamaz. */
function sheetNames(sheets: readonly Sheet[]): string[] {
  const used = new Set<string>();
  return sheets.map(({ name }) => {
    const clean = name.replace(/[[\]:*?/\\\p{C}]/gu, " ").replace(/^['\s]+|['\s]+$/g, "") || "Mindfern";
    for (let n = 1; ; n++) {
      const end = n > 1 ? ` ${n}` : "";
      const made = clean.slice(0, 31 - end.length).replace(/[\ud800-\udbff]$/, "") + end;
      if (used.has(made.toLocaleLowerCase()) || made.toLowerCase() === "history") continue;
      used.add(made.toLocaleLowerCase());
      return made;
    }
  });
}

const ERRORS = new Set(["#N/A", "#NAME?", "#VALUE!", "#DIV/0!", "#REF!", "#NUM!"]);

/** Hesap tablosu sayfasının Excel dosyası: her sekme ayrı, formüller çalışır hâlde. */
export function sheetsToXlsx(sheets: Sheet[], language: string): Package {
  const calc = new Calc(sheets, language);
  const names = sheetNames(sheets);
  const byName = new Map(sheets.map(({ name }, i) => [name.toLocaleLowerCase(), names[i]!]));
  const usual = '<sz val="11"/>';
  const fonts = new Shelf(`<font>${usual}<name val="Calibri"/></font>`);
  const fills = new Shelf('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>');
  const looks = new Shelf('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');

  const look = (style: CellStyle | undefined, format: number, wrap: boolean) => {
    const { b, i, x, a, color, fill } = style ?? {};
    const tint = textColor(color);
    const under = wash(fill);
    const font = fonts.put(`<font>${b ? "<b/>" : ""}${i ? "<i/>" : ""}${x ? "<strike/>" : ""}${usual}${tint ? `<color rgb="FF${tint}"/>` : ""}<name val="Calibri"/></font>`);
    const ground = under ? fills.put(`<fill><patternFill patternType="solid"><fgColor rgb="FF${under}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const align = a || wrap ? `<alignment${a ? ` horizontal="${a}"` : ""}${wrap ? ' vertical="top" wrapText="1"' : ""}/>` : "";
    return looks.put(`<xf numFmtId="${format}" fontId="${font}" fillId="${ground}" borderId="0" xfId="0"${format ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${ground ? ' applyFill="1"' : ""}${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`);
  };

  const pages = sheets.map((sheet, at) => {
    const lines = [...sheet.cells].sort(([a], [b]) => a - b).map(([row, line]) => {
      const cells = [...line].sort(([a], [b]) => a - b).map(([col, { f, s }]) => {
        const value = calc.value(sheet, row, col);
        const place = `r="${colName(col)}${row + 1}"`;
        const id = look(s, formatId(calc.format(sheet, row, col), value, f !== undefined), typeof value === "string" && value.includes("\n"));
        const styled = `${place}${id ? ` s="${id}"` : ""}`;
        if (value === null) return `<c ${styled}/>`;
        const broken = value instanceof Problem;
        const kept = f !== undefined && !(broken && !ERRORS.has(value.code)) ? toExcel(f, byName) : undefined;
        const formula = kept === undefined ? "" : `<f>${xml(kept)}</f>`;
        if (broken && ERRORS.has(value.code)) return `<c ${styled} t="e">${formula}<v>${value.code}</v></c>`;
        if (typeof value === "number") return `<c ${styled}>${formula}<v>${value}</v></c>`;
        if (typeof value === "boolean") return `<c ${styled} t="b">${formula}<v>${value ? 1 : 0}</v></c>`;
        const text = xml((broken ? value.code : value).slice(0, LONGEST));
        return formula ? `<c ${styled} t="str">${formula}<v>${text}</v></c>` : `<c ${styled} t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
      });
      return `<row r="${row + 1}">${cells.join("")}</row>`;
    });
    const chars = (width: number) => ((width - 5) / 7).toFixed(2);
    const widths = Object.entries(sheet.widths).sort(([a], [b]) => Number(a) - Number(b)).map(([col, width]) => `<col min="${Number(col) + 1}" max="${Number(col) + 1}" width="${chars(width)}" customWidth="1"/>`).join("");
    const pane = sheet.frozen ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : "";
    return `<worksheet xmlns="${MAIN}"><sheetViews><sheetView${at ? "" : ' tabSelected="1"'} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultColWidth="${chars(COL_WIDTH)}" defaultRowHeight="15"/>${widths && `<cols>${widths}</cols>`}<sheetData>${lines.join("")}</sheetData></worksheet>`;
  });

  const list = (name: string, items: string[]) => `<${name} count="${items.length}">${items.join("")}</${name}>`;
  const money = Object.values(MONEY).map(({ id, code }) => `<numFmt numFmtId="${id}" formatCode="${xml(code)}"/>`);
  const styles = `<styleSheet xmlns="${MAIN}">${list("numFmts", money)}${list("fonts", fonts.items)}${list("fills", fills.items)}<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>${list("cellXfs", looks.items)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const rels = new Rels();
  const tabs = names.map((name, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="${rels.add("worksheet", `worksheets/sheet${i + 1}.xml`)}"/>`).join("");
  rels.add("styles", "styles.xml");
  const kind = "spreadsheetml";
  return pack(
    names[0] ?? "",
    [
      { path: "xl/workbook.xml", type: `${kind}.sheet.main+xml`, text: `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><bookViews><workbookView/></bookViews><sheets>${tabs}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
      { path: "xl/styles.xml", type: `${kind}.styles+xml`, text: styles },
      ...pages.map((text, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, type: `${kind}.worksheet+xml`, text })),
    ],
    new Map([["xl/workbook.xml", rels]]),
  );
}

/** Tek sekme. Sayılar biçimsiz, tarihler yıl-ay-gün yazılır ki başka uygulamalar da okusun. */
export function sheetToCsv(sheet: Sheet, sheets: Sheet[], language: string): string {
  const calc = new Calc(sheets, language);
  const { rows, cols } = usedSize(sheet);
  const text = (row: number, col: number) => {
    const value = calc.value(sheet, row, col);
    if (typeof value !== "number") return show(value, "auto", language);
    const format = calc.format(sheet, row, col);
    if ((format !== "date" && format !== "time") || !isSerial(value)) return String(value);
    const moment = fromSerial(value).toISOString();
    return format === "date" ? moment.slice(0, 10) : moment.slice(0, 16).replace("T", " ");
  };
  return `\uFEFF${Array.from({ length: rows }, (_, row) => `${Array.from({ length: cols }, (_, col) => quote(text(row, col))).join(",")}\r\n`).join("")}`;
}

/** Excel dosyasındaki formülü kullanıcının dilinde yazar. Türkçede aynı anlama gelmeyecekse İngilizcesi kalır. */
export function localFormula(node: Node, english: string, language: string): string {
  if (language !== "tr") return english;
  const names = (name: string) => sheetPrefix(name);
  const how: Spelling = { separator: ";", decimal: ",", call: (name) => functionOf(name)!.tr, bool: (value) => (value ? "DOĞRU" : "YANLIŞ"), sheet: names };
  const plain: Spelling = { separator: ",", decimal: ".", call: (name) => name, bool: (value) => (value ? "TRUE" : "FALSE"), sheet: names };
  const text = spell(node, how);
  if (text === undefined) return english;
  try {
    return spell(parse(text), plain) === spell(node, plain) ? `=${text}` : english;
  } catch (error) {
    if (error instanceof SyntaxProblem) return english;
    throw error;
  }
}
