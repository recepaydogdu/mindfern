import type { TextFile } from "../store/backend";
import type { Page } from "../store/types";
import { fold } from "../ui/Menu";
import { type DateValue, type Field, type FieldType, hasOptions, newId, type Option, type Value, valueOf } from "./model";
import { isComputed } from "./compute";
import { parseValue, textOf } from "./values";

/**
 * Virgül, noktalı virgül veya sekmeyle ayrılmış metni hücrelere böler; tırnak içindeki satır sonu korunur.
 * Ayraç verilmezse bulunur ve boş satırlar atlanır.
 */
export function parseCsv(source: string, given?: string): string[][] {
  const text = source.replace(/^\uFEFF/, "");
  const mark = given ?? separator(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') cell += text[++at];
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === mark) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at++;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return given ? rows : rows.filter((cells) => cells.some((each) => each.trim()));
}

/** Başlık satırında tırnak dışında en çok geçen ayraç. */
function separator(text: string): string {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (char === "\n" || char === "\r") break;
    else if (char in counts) counts[char as ","]++;
  }
  return (Object.entries(counts) as [string, number][]).reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

export const quote = (cell: string) => (/[",;\t\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

/** Excel'in Türkçe harfleri tanıması için dosyanın başına işaret konur. */
export function toCsv(rows: readonly Page[], fields: Field[], title: string, language: string): string {
  const lines = [[title, ...fields.map(({ name }) => name)], ...rows.map((row) => [row.title, ...fields.map((field) => cellText(row, field, language))])];
  return `\uFEFF${lines.map((cells) => cells.map(quote).join(",")).join("\r\n")}\r\n`;
}
/** Sayılar biçimsiz yazılır ki başka uygulamalar da okusun. */
const cellText = (row: Page, field: Field, language: string) => {
  const value = valueOf(row, field);
  return typeof value === "number" && field.type === "number" ? String(value) : textOf(row, field, language);
};

const TITLE_NAMES = ["ad", "isim", "baslik", "name", "title"];
/** Bu kadar farklı değeri olan ve değerleri yinelenen sütun, seçenekli alan olur. */
const MOST_OPTIONS = 12;

export interface Import {
  fields: Field[];
  rows: { title: string; values: Record<string, Value> }[];
  /** Alanın türüne çevrilemeyen hücreler. */
  lost: number;
}

/** Hücreleri satırlara çevirir. Adı tutan alana yazılır; tutmayan sütun için türü tahmin edilen yeni alan açılır. */
export function readSheet(cells: string[][], known: Field[], language: string): Import {
  const [heads = [], ...lines] = cells;
  const names = heads.map((head) => head.trim());
  const named = names.findIndex((name) => TITLE_NAMES.includes(fold(name)));
  const titleAt = Math.max(0, named);
  const fields = known.map((field) => ({ ...field }));
  const taken = new Set<string>();
  const columns = names.map((name, at) => {
    if (at === titleAt) return undefined;
    const values = lines.map((line) => line[at]?.trim() ?? "").filter(Boolean);
    const old = fields.find((field) => !taken.has(field.id) && fold(field.name) === fold(name));
    // Kendiliğinden dolan alanlara yazılmaz.
    if (old && (isComputed(old.type) || ["files", "created", "edited"].includes(old.type))) return undefined;
    if (!old && !values.length) return undefined;
    const field: Field = old ?? { id: newId(), name: name || `${at + 1}`, type: guess(values, language) };
    if (!old) fields.push(field);
    taken.add(field.id);
    const options: Option[] = [...(field.options ?? [])];
    if (hasOptions(field)) field.options = options;
    return { at, field, options };
  });
  let lost = 0;
  const rows = lines.map((line) => {
    const values: Record<string, Value> = {};
    for (const column of columns) {
      const written = column && line[column.at]?.trim();
      if (!column || !written) continue;
      const value = parseValue(written, column.field, language, column.options);
      if (value !== undefined) values[column.field.id] = value;
      else if (column.field.type !== "check") lost++;
    }
    return { title: line[titleAt]?.trim() ?? "", values };
  });
  return { fields, rows, lost };
}

const CHECKS = new Set(["true", "false", "evet", "hayir", "yes", "no", "✓", "x"]);

function guess(values: string[], language: string): FieldType {
  if (values.every((value) => CHECKS.has(fold(value)))) return "check";
  const fits = (type: FieldType) => values.every((value) => parseValue(value, { id: "", name: "", type }, language, []) !== undefined);
  // Baştaki sıfırı olan kodlar ve telefonlar sayı değildir.
  if (!values.some((value) => /^\+?0\d/.test(value) || value.replace(/\D/g, "").length > 15) && fits("number")) return "number";
  if (fits("date")) return "date";
  if (values.every((value) => /^https?:\/\/\S+$/i.test(value))) return "url";
  if (values.every((value) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value))) return "email";
  const different = new Set(values.map(fold)).size;
  return different <= MOST_OPTIONS && different <= values.length / 2 && values.every((value) => value.length <= 40) ? "select" : "text";
}

export const xml = (text: string) =>
  text
    // XML'de bulunamayan denetim karakterleri dosyayı bozardı.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
/** Excel'in bir hücreye alabildiği en uzun yazı. */
export const LONGEST = 32_767;

/** Excel günleri 1899'un son gününden sayar. */
function serialDate(moment: string): number {
  const [day, clock = "00:00"] = moment.split("T");
  const [hours, minutes] = clock.split(":").map(Number);
  return Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000) + 25_569 + (hours! * 60 + minutes!) / 1440;
}

/** Excel dosyasının içindeki parçalar; zip olarak paketlenir. */
export function toXlsx(rows: readonly Page[], fields: Field[], title: string, name: string, language: string): TextFile[] {
  const words = (text: string, style = 0) =>
    text ? `<c${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xml(text.slice(0, LONGEST))}</t></is></c>` : "<c/>";
  const cell = (row: Page, field: Field) => {
    const value = valueOf(row, field);
    if (value === undefined) return "<c/>";
    if (field.type === "number") return `<c><v>${value as number}</v></c>`;
    if (field.type === "check") return `<c t="b"><v>${value ? 1 : 0}</v></c>`;
    const { start, end } = value as DateValue;
    if (field.type === "date" && !end && start >= "1900-03-01") return `<c s="${start.includes("T") ? 3 : 2}"><v>${serialDate(start)}</v></c>`;
    return words(textOf(row, field, language));
  };
  const lines = [
    [words(title, 1), ...fields.map((field) => words(field.name, 1))],
    ...rows.map((row) => [words(row.title), ...fields.map((field) => cell(row, field))]),
  ].map((cells) => `<row>${cells.join("")}</row>`);
  // Sayfa adında bu işaretler ve 31'den uzun yazı olamaz.
  const sheet = [...name.replace(/[[\]:*?/\\']/g, " ").trim()].slice(0, 31).join("") || "Mindfern";
  const columns = [title, ...fields].map((_, i) => `<col min="${i + 1}" max="${i + 1}" width="${i ? 18 : 32}" customWidth="1"/>`).join("");
  return [
    {
      path: "[Content_Types].xml",
      text: `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      path: "_rels/.rels",
      text: `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      path: "xl/workbook.xml",
      text: `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${xml(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      path: "xl/_rels/workbook.xml.rels",
      text: `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    },
    {
      path: "xl/styles.xml",
      text: `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" numFmtId="14" applyNumberFormat="1"/><xf xfId="0" numFmtId="22" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    },
    {
      path: "xl/worksheets/sheet1.xml",
      text: `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${lines.join("")}</sheetData></worksheet>`,
    },
  ];
}
