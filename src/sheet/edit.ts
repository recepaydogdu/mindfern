import { parseCsv } from "../database/sheet";
import { fold } from "../ui/Menu";
import { type Calc, usedSize } from "./calc";
import { compare, FUNCTIONS, type SheetFunction } from "./functions";
import { type Cell, cellAt, type CellStyle, ownCell, putCells, readSheets, reorderRows, type Sheet, spots, withContent } from "./model";
import { parse, type Ref, refText, shiftRefs, SyntaxProblem, tokenize } from "./parse";
import { type Area, type Spot } from "./ref";
import { type Format, Problem, readTyped, show, tidy, type Value } from "./value";

/** Kapatılmamış parantezleri tamamlar; yine de çözülmeyen formül yazıldığı gibi kalır. */
export function closeFormula(typed: string): string {
  const works = (text: string) => {
    try {
      parse(text.slice(1));
      return true;
    } catch (error) {
      if (error instanceof SyntaxProblem) return false;
      throw error;
    }
  };
  if (works(typed)) return typed;
  for (let closed = `${typed})`, i = 0; i < 20; i++, closed += ")") if (works(closed)) return closed;
  return typed;
}

/** Hücreye yazılanın saklanacak hâli. */
export function typedCell(typed: string, cell: Cell | undefined, language: string): Cell {
  if (cell?.s?.n === "text") return withContent(cell, typed === "" ? {} : { v: typed });
  if (/^=./s.test(typed)) return withContent(cell, { f: closeFormula(typed) });
  const { value, format } = readTyped(typed, language);
  if (value === null || value instanceof Problem) return withContent(cell, {});
  // Yüzde biçimli hücreye yazılan 5, %5'tir.
  const inPercent = typeof value === "number" && cell?.s?.n === "percent" && !format;
  return withContent(cell, { v: inPercent ? tidy(value / 100) : value }, format);
}

/** Yazılan formülde imlecin yeri: önerilecek işlev adı ya da hücre tıklanınca adresin konacağı yer. */
export interface Caret {
  name?: { text: string; at: number };
  /** Adresin yazılacağı aralık (`=` dahil sıralar). */
  point?: { at: number; end: number };
}
export function caretIn(text: string, at: number): Caret {
  if (!text.startsWith("=")) return {};
  const before = text.slice(1, at);
  if ((before.match(/"/g)?.length ?? 0) % 2) return {};
  const name = /(?:^|[^\p{L}\p{N}_.$!'])(\p{L}[\p{L}\p{N}\p{M}_.]*)$/u.exec(before)?.[1];
  const ready = /(?:^|[-+*/^&=<>(;,:])\s*$/.test(before);
  return { ...(name && { name: { text: name, at: at - name.length } }), ...(ready && { point: { at, end: at } }) };
}

const SUGGESTED = 6;
export const functionName = ({ en, tr }: SheetFunction, language: string) => (language === "tr" ? tr : en);
/** Yazılanla başlayan işlevler; kullanıcının dilindekiler önce gelir. */
export function suggest(typed: string, language: string): { fn: SheetFunction; name: string }[] {
  const wanted = fold(typed);
  const names = FUNCTIONS.flatMap((fn) => {
    const own = functionName(fn, language);
    const other = own === fn.tr ? fn.en : fn.tr;
    const name = [own, other].find((each) => fold(each).startsWith(wanted));
    return name ? [{ fn, name, rank: Number(name !== own) }] : [];
  });
  return names.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name, language)).slice(0, SUGGESTED);
}

/** Formülün gösterdiği aralıklar; yalnız `home` sekmesindekiler. */
export function pointedAreas(text: string, home: Sheet): Area[] {
  if (!text.startsWith("=")) return [];
  try {
    return tokenize(text.slice(1)).flatMap((token) => (token.type === "ref" && (token.ref.sheet === undefined || token.ref.sheet.toLocaleLowerCase() === home.name.toLocaleLowerCase()) ? [refArea(token.ref, home)] : []));
  } catch {
    return [];
  }
}
function refArea({ from, to = from }: Ref, { rows }: Sheet): Area {
  const [a, b] = [from.row ?? 0, to.row ?? rows - 1];
  return { top: Math.min(a, b), bottom: Math.max(a, b), left: Math.min(from.col, to.col), right: Math.max(from.col, to.col) };
}
export const areaRef = ({ top, left, bottom, right }: Area, sheet?: string) => {
  const end = (row: number, col: number) => ({ row, col, rowFixed: false, colFixed: false });
  return refText({ ...(sheet !== undefined && { sheet }), from: end(top, left), ...((top !== bottom || left !== right) && { to: end(bottom, right) }) });
};

/** Alanın dolu olabilecek kısmı. */
export function filledPart(sheet: Sheet, area: Area): Area | undefined {
  const { rows, cols } = usedSize(sheet);
  const part = { ...area, bottom: Math.min(area.bottom, rows - 1), right: Math.min(area.right, cols - 1) };
  return part.bottom >= part.top && part.right >= part.left ? part : undefined;
}

export interface Summary {
  count: number;
  sum?: string;
  average?: string;
}
/** Seçimin altta görünen özeti. */
export function summary(sheet: Sheet, area: Area, calc: Calc, language: string): Summary {
  const part = filledPart(sheet, area);
  const numbers: number[] = [];
  let count = 0;
  let format: Format | undefined;
  for (const [row, line] of sheet.cells) {
    if (!part || row < part.top || row > part.bottom) continue;
    for (const [col, cell] of line) {
      if (col < part.left || col > part.right || (cell.v === undefined && cell.f === undefined)) continue;
      count++;
      const value = calc.value(sheet, row, col);
      if (typeof value !== "number") continue;
      const own = calc.format(sheet, row, col);
      // Tarihlerin toplamı bir şey anlatmaz.
      if (own === "date" || own === "time") continue;
      numbers.push(value);
      format ??= own;
    }
  }
  if (!numbers.length) return { count };
  const total = numbers.reduce((a, b) => a + b, 0);
  return { count, sum: show(total, format ?? "auto", language), average: show(Number((total / numbers.length).toPrecision(8)), format ?? "auto", language) };
}

/** Satırları bir sütuna göre dizer; boşlar hep sonda kalır. */
export function sortRows(sheet: Sheet, area: Area, by: number, down: boolean, calc: Calc, language: string): Sheet {
  const part = filledPart(sheet, area);
  if (!part) return sheet;
  const rank = (value: Value) => (value === null ? 2 : value instanceof Problem ? 1 : 0);
  const rows = Array.from({ length: part.bottom - part.top + 1 }, (_, i) => ({ row: part.top + i, value: calc.value(sheet, part.top + i, by) }));
  const order = rows
    .sort((a, b) => {
      const [x, y] = [rank(a.value), rank(b.value)];
      if (x || y) return x - y;
      return (down ? -1 : 1) * compare(a.value as number, b.value as number, language) || a.row - b.row;
    })
    .map(({ row }) => row);
  return reorderRows(sheet, { ...part, left: area.left, right: Math.min(area.right, sheet.cols - 1) }, order);
}
/** Tek hücre seçiliyken sıralanacak yer: dolu bütün satırlar, dondurulan başlık dışında. */
export function sortArea(sheet: Sheet, area: Area): Area {
  const { rows, cols } = usedSize(sheet);
  const first = sheet.frozen ? 1 : 0;
  if (area.top !== area.bottom) return { ...area, top: area.top === 0 ? Math.min(first, area.bottom) : area.top };
  return { top: Math.min(first, Math.max(0, rows - 1)), left: 0, bottom: Math.max(0, rows - 1), right: Math.max(0, cols - 1) };
}

/** Bu uygulamanın kopyaladığı hücreler. */
export interface Clip {
  rows: number;
  cols: number;
  /** Kopyalandığı yer; formüller buna göre kayar. */
  from: Spot;
  cut: boolean;
  cells: (Cell | undefined)[][];
}
export const PASTE_WARNING = 50_000;

const quote = (text: string) => (/[\t\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
const plain = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** Kopyalanan alanın üç yazılışı. `paint` renk adını gerçek renge çevirir. */
export function copyArea(sheet: Sheet, area: Area, cut: boolean, calc: Calc, language: string, paint: (color: string, fill: boolean) => string) {
  const part = filledPart(sheet, area) ?? { ...area, bottom: area.top, right: area.left };
  const { top, left, bottom, right } = part;
  const lines = Array.from({ length: bottom - top + 1 }, (_, r) => Array.from({ length: right - left + 1 }, (_, c) => ({ row: top + r, col: left + c })));
  const text = ({ row, col }: Spot) => show(calc.value(sheet, row, col), calc.format(sheet, row, col), language);
  const look = ({ b, i, x, a, color, fill }: CellStyle = {}) =>
    [b && "font-weight:bold", i && "font-style:italic", x && "text-decoration:line-through", a && `text-align:${a}`, color && `color:${paint(color, false)}`, fill && `background:${paint(fill, true)}`].filter(Boolean).join(";");
  const clip: Clip = { rows: lines.length, cols: lines[0]!.length, from: { row: top, col: left }, cut, cells: lines.map((line) => line.map(({ row, col }) => cellAt(sheet, row, col))) };
  return {
    clip,
    text: lines.map((line) => line.map((spot) => quote(text(spot))).join("\t")).join("\n"),
    html: `<table>${lines.map((line) => `<tr>${line.map((spot) => `<td style="${plain(look(cellAt(sheet, spot.row, spot.col)?.s))}">${plain(text(spot)).replaceAll("\n", "<br>")}</td>`).join("")}</tr>`).join("")}</table>`,
  };
}

/** Panodaki kendi hücrelerimiz; bozuksa `undefined`. */
export function readClip(source: string): Clip | undefined {
  try {
    const { from, cut, cells } = JSON.parse(source) as Clip;
    if (!Array.isArray(cells) || !cells.length || !cells.every(Array.isArray) || !Number.isInteger(from?.row) || !Number.isInteger(from.col)) return undefined;
    // Kayıttaki okuma kuralları burada da geçerlidir.
    const table = Object.fromEntries(cells.flatMap((line, row) => line.map((cell, col) => [`${letters(col)}${row + 1}`, cell ?? {}])));
    const [sheet] = readSheets([{ cells: table }], "");
    const cols = Math.max(...cells.map((line) => line.length));
    return { rows: cells.length, cols, from, cut: cut === true, cells: cells.map((_, row) => Array.from({ length: cols }, (_, col) => cellAt(sheet!, row, col))) };
  } catch {
    return undefined;
  }
}
const letters = (col: number): string => (col < 26 ? "" : letters(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + (col % 26));

/** Excel'den ya da bir web sayfasından kopyalanan tablo. */
export function readTable(html: string, language: string): Clip | undefined {
  const table = new DOMParser().parseFromString(html, "text/html").querySelector("table");
  if (!table) return undefined;
  const cells: (Cell | undefined)[][] = [];
  [...table.rows].forEach((row, r) => {
    const line = (cells[r] ??= []);
    let col = 0;
    for (const cell of row.cells) {
      while (col in line) col++;
      for (const br of cell.querySelectorAll("br")) br.replaceWith("\n");
      const text = (cell.textContent ?? "").replace(/\u00a0/g, " ").replace(/[ \t\r]*\n[ \t\r]*/g, "\n").trim();
      const bold = cell.tagName === "TH" || cell.querySelector("b, strong") || Number.parseInt(cell.style.fontWeight) >= 600 || cell.style.fontWeight === "bold";
      const style: CellStyle = {
        ...(bold && { b: true }),
        ...((cell.style.fontStyle === "italic" || cell.querySelector("i, em")) && { i: true }),
        ...((cell.style.textDecoration.includes("line-through") || cell.querySelector("s, del")) && { x: true }),
        ...(["center", "right"].includes(cell.style.textAlign) && { a: cell.style.textAlign as "center" }),
      };
      // Web sayfasından gelen = işareti formül çalıştırmaz.
      const read = text.startsWith("=") ? { v: text } : typedCell(text, undefined, language);
      const merged = { ...style, ...read.s };
      line[col] = { ...read, ...(Object.keys(merged).length && { s: merged }) };
      // Birleşik hücrenin kapladığı yerler boş kalır.
      for (let r2 = 0; r2 < Math.min(cell.rowSpan || 1, table.rows.length - r); r2++) for (let c2 = 0; c2 < cell.colSpan; c2++) if (r2 || c2) (cells[r + r2] ??= [])[col + c2] = undefined;
      col += cell.colSpan;
    }
  });
  const cols = Math.max(0, ...cells.map((line) => line.length));
  if (!cols) return undefined;
  return { rows: cells.length, cols, from: { row: 0, col: 0 }, cut: false, cells: cells.map((line) => Array.from({ length: cols }, (_, col) => line[col])) };
}

/** Düz metin: sekmeyle ayrılmış hücreler; tek satırlık yazı tek hücredir. */
export function readPlain(text: string, language: string): Clip | undefined {
  const trimmed = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!trimmed) return undefined;
  const lines = trimmed.includes("\t") ? parseCsv(trimmed, "\t") : trimmed.split("\n").map((line) => [line.replace(/^"([^]*)"$/, (_, inner: string) => inner.replaceAll('""', '"'))]);
  const cols = Math.max(...lines.map((line) => line.length));
  return { rows: lines.length, cols, from: { row: 0, col: 0 }, cut: false, cells: lines.map((line) => Array.from({ length: cols }, (_, col) => (line[col] ? typedCell(line[col], undefined, language) : undefined))) };
}
/** Panodakinin kaplayacağı alan: seçim tam katıysa bütün seçim. */
export function pasteArea({ rows, cols }: Pick<Clip, "rows" | "cols">, { top, left, bottom, right }: Area): Area {
  const [high, wide] = [bottom - top + 1, right - left + 1];
  const [h, w] = [high % rows ? rows : high, wide % cols ? cols : wide];
  return { top, left, bottom: top + h - 1, right: left + w - 1 };
}
export function pasteCells(sheet: Sheet, { rows, cols, from, cut, cells }: Clip, to: Area): Sheet {
  return putCells(
    sheet,
    [...spots(to)].map((spot): [Spot, Cell | undefined] => {
      const [r, c] = [(spot.row - to.top) % rows, (spot.col - to.left) % cols];
      const cell = cut ? cells[r]![c] : ownCell(cells[r]![c]);
      // Kesilip taşınan formül aynı hücreleri göstermeyi sürdürür.
      return [spot, cell?.f === undefined || cut ? cell : { ...cell, f: shiftRefs(cell.f, spot.row - from.row - r, spot.col - from.col - c) }];
    }),
  );
}

/** ⌘+ok: dolu bölgenin ucuna, oradaysa sonraki dolu hücreye ya da tablonun kenarına. */
export function jump(sheet: Sheet, { row, col }: Spot, down: number, right: number): Spot {
  const full = (r: number, c: number) => {
    const cell = cellAt(sheet, r, c);
    return cell?.v !== undefined || cell?.f !== undefined;
  };
  const inside = (r: number, c: number) => r >= 0 && c >= 0 && r < sheet.rows && c < sheet.cols;
  let [r, c] = [row, col];
  if (!inside(r + down, c + right)) return { row, col };
  const run = full(r, c) && full(r + down, c + right);
  do [r, c] = [r + down, c + right];
  while (inside(r + down, c + right) && (run ? full(r + down, c + right) : !full(r, c)));
  return { row: r, col: c };
}
