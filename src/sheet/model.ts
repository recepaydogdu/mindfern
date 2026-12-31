import type { Json } from "../store/types";
import { TAG_COLORS, type TagColor } from "../store/look";
import { type End, rewrite, shiftRefs } from "./parse";
import { type Area, colIndex, colName, MOST_COLS, MOST_ROWS, type Spot } from "./ref";
import { type Format, FORMATS } from "./value";

/** Hesap tablosu sayfasının türü. */
export const SHEET = "sheet";

export const ALIGNS = ["left", "center", "right"] as const;
export interface CellStyle {
  /** Sayı biçimi. */
  n?: Format;
  b?: true;
  i?: true;
  /** Üstü çizili. */
  x?: true;
  a?: (typeof ALIGNS)[number];
  color?: TagColor;
  fill?: TagColor;
}
/** `f` formülün yazıldığı gibi hâli (`=TOPLA(A1:A3)`), `v` doğrudan yazılan değer. */
export interface Cell {
  v?: number | string | boolean;
  f?: string;
  s?: CellStyle;
  /** "+" ile gelen örneğin dokunulmamış hücresi. */
  e?: true;
}
type Line = ReadonlyMap<number, Cell>;
export interface Sheet {
  id: string;
  name: string;
  rows: number;
  cols: number;
  /** Değiştirilmiş sütun genişlikleri. */
  widths: Readonly<Record<number, number>>;
  /** İlk satır yerinde durur. */
  frozen: boolean;
  cells: ReadonlyMap<number, Line>;
}

export const COL_WIDTH = 112;
export const NARROWEST = 40;
export const WIDEST = 700;
const FIRST_ROWS = 100;
const FIRST_COLS = 12;

export const newSheet = (name: string): Sheet => ({ id: crypto.randomUUID().slice(0, 8), name, rows: FIRST_ROWS, cols: FIRST_COLS, widths: {}, frozen: false, cells: new Map() });
export const cellAt = (sheet: Sheet, row: number, col: number): Cell | undefined => sheet.cells.get(row)?.get(col);

/** Kopyalanan ya da çekilen hücre kullanıcınındır, örnek sayılmaz. */
export const ownCell = (cell: Cell | undefined): Cell | undefined => {
  if (!cell?.e) return cell;
  const { e: _, ...rest } = cell;
  return rest;
};

const isEmpty = (cell: Cell | undefined) => !cell || (cell.v === undefined && cell.f === undefined && !cell.s);

/** Verilen hücreleri değiştirir; tablo gerekirse büyür. */
export function putCells(sheet: Sheet, changes: Iterable<[Spot, Cell | undefined]>): Sheet {
  const cells = new Map(sheet.cells);
  const copied = new Map<number, Map<number, Cell>>();
  let { rows, cols } = sheet;
  for (const [{ row, col }, cell] of changes) {
    if (row < 0 || col < 0 || row >= MOST_ROWS || col >= MOST_COLS) continue;
    let line = copied.get(row);
    if (!line) {
      line = new Map(cells.get(row));
      copied.set(row, line);
      cells.set(row, line);
    }
    if (isEmpty(cell)) line.delete(col);
    else {
      line.set(col, cell!);
      rows = Math.max(rows, row + 1);
      cols = Math.max(cols, col + 1);
    }
  }
  for (const [row, line] of copied) if (!line.size) cells.delete(row);
  return { ...sheet, rows, cols, cells };
}

export function* spots({ top, left, bottom, right }: Area): Generator<Spot> {
  for (let row = top; row <= bottom; row++) for (let col = left; col <= right; col++) yield { row, col };
}

export const withContent = (cell: Cell | undefined, content: Pick<Cell, "v" | "f">, format?: Format): Cell => {
  const style = format && !cell?.s?.n ? { ...cell?.s, n: format } : cell?.s;
  return { ...content, ...(style && { s: style }) };
};

/** `undefined` verilen özellik kalkar. */
export function styleCells(sheet: Sheet, area: Area, change: Partial<Record<keyof CellStyle, unknown>>): Sheet {
  return putCells(
    sheet,
    [...spots(area)].map((spot) => {
      const { s, ...rest } = cellAt(sheet, spot.row, spot.col) ?? {};
      const style = Object.fromEntries(Object.entries({ ...s, ...change }).filter(([, value]) => value !== undefined && value !== false)) as CellStyle;
      return [spot, { ...rest, ...(Object.keys(style).length && { s: style }) }];
    }),
  );
}

export const clearCells = (sheet: Sheet, area: Area) =>
  putCells(sheet, [...spots(area)].flatMap((spot) => { const cell = cellAt(sheet, spot.row, spot.col); return cell ? [[spot, cell.s && { s: cell.s }] as [Spot, Cell | undefined]] : []; }));

/** Eklenen ya da silinen satır ve sütunlardan sonra formüllerdeki adresler. */
function moveRefs(sheets: readonly Sheet[], target: Sheet, side: "row" | "col", at: number, count: number): Sheet[] {
  const most = side === "row" ? MOST_ROWS : MOST_COLS;
  const step = (end: End, last: boolean): End | undefined => {
    const now = end[side];
    if (now === undefined) return end;
    let next = now;
    if (count > 0) next = now >= at ? now + count : now;
    else if (now >= at - count) next = now + count;
    // Silinen uç, aralığın kalan komşusuna çekilir.
    else if (now >= at) next = last ? at - 1 : at;
    return next === now ? end : next < 0 || next >= most ? undefined : { ...end, [side]: next };
  };
  const removed = (end: End) => count < 0 && end[side] !== undefined && end[side]! >= at && end[side]! < at - count;
  return sheets.map((sheet) => {
    const changes: [Spot, Cell][] = [];
    for (const [row, line] of sheet.cells) {
      for (const [col, cell] of line) {
        if (cell.f === undefined) continue;
        const f = rewrite(cell.f, (ref) => {
          const home = ref.sheet === undefined ? sheet.id === target.id : ref.sheet.toLocaleLowerCase() === target.name.toLocaleLowerCase();
          if (!home) return ref;
          if (!ref.to) {
            const from = removed(ref.from) ? undefined : step(ref.from, false);
            return from === ref.from ? ref : from && { ...ref, from };
          }
          if (removed(ref.from) && removed(ref.to)) return undefined;
          const [from, to] = [step(ref.from, false), step(ref.to, true)];
          if (from === ref.from && to === ref.to) return ref;
          return from && to ? { ...ref, from, to } : undefined;
        });
        if (f !== cell.f) changes.push([{ row, col }, { ...cell, f }]);
      }
    }
    return changes.length ? putCells(sheet, changes) : sheet;
  });
}

/** `count` artıysa `at` sırasına boş satır ya da sütun ekler, eksiyse siler. Yer kalmadıysa `undefined`. */
export function resize(sheets: readonly Sheet[], id: string, side: "row" | "col", at: number, count: number): Sheet[] | undefined {
  const target = sheets.find((sheet) => sheet.id === id)!;
  const size = side === "row" ? target.rows : target.cols;
  if (size + count > (side === "row" ? MOST_ROWS : MOST_COLS) || size + count < 1) return undefined;
  const move = <T>(entries: Iterable<[number, T]>): [number, T][] => [...entries].flatMap(([i, value]) => (i < at ? [[i, value]] : count < 0 && i < at - count ? [] : [[i + count, value]]) as [number, T][]);
  return moveRefs(sheets, target, side, at, count).map((sheet) => {
    if (sheet.id !== id) return sheet;
    if (side === "row") return { ...sheet, rows: size + count, cells: new Map(move(sheet.cells)) };
    const widths = Object.fromEntries(move(Object.entries(sheet.widths).map(([col, width]) => [Number(col), width] as [number, number])));
    return { ...sheet, cols: size + count, widths, cells: new Map([...sheet.cells].map(([row, line]) => [row, new Map(move(line))] as const).filter(([, line]) => line.size)) };
  });
}

/** Satırların yerini değiştirir: `order[i]`, `top + i` sırasına gelecek satırdır. Aynı satırı gösteren formüller birlikte taşınır. */
export function reorderRows(sheet: Sheet, { top, left, right }: Area, order: number[]): Sheet {
  const changes: [Spot, Cell | undefined][] = [];
  order.forEach((from, i) => {
    const row = top + i;
    if (from === row) return;
    for (let col = left; col <= right; col++) {
      const cell = cellAt(sheet, from, col);
      changes.push([{ row, col }, cell?.f === undefined ? cell : { ...cell, f: shiftRefs(cell.f, row - from, 0) }]);
    }
  });
  return putCells(sheet, changes);
}

export function renameSheet(sheets: readonly Sheet[], id: string, name: string): Sheet[] {
  const old = sheets.find((sheet) => sheet.id === id)!.name.toLocaleLowerCase();
  return sheets.map((sheet) => {
    const changes: [Spot, Cell][] = [];
    for (const [row, line] of sheet.cells) {
      for (const [col, cell] of line) {
        const f = cell.f && cell.f.includes("!") ? rewrite(cell.f, (ref) => (ref.sheet?.toLocaleLowerCase() === old ? { ...ref, sheet: name } : ref)) : cell.f;
        if (f !== cell.f) changes.push([{ row, col }, { ...cell, f }]);
      }
    }
    const next = changes.length ? putCells(sheet, changes) : sheet;
    return sheet.id === id ? { ...next, name } : next;
  });
}
export const freeName = (sheets: readonly Sheet[], base: string) => {
  const taken = new Set(sheets.map(({ name }) => name.toLocaleLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`.toLocaleLowerCase())) return `${base} ${n}`;
};

function uniqueName(sheets: readonly Sheet[], name: string): string {
  const base = name.replace(/ \d+$/, "");
  return freeName(sheets, base);
}

/** Sekmenin kopyası kullanıcınındır; hiçbir hücresi örnek sayılmaz. */
export function copySheet(sheets: readonly Sheet[], id: string): Sheet {
  const target = sheets.find((sheet) => sheet.id === id)!;
  const cells = new Map([...target.cells].map(([row, line]) => [row, new Map([...line].map(([col, cell]) => [col, ownCell(cell)!]))]));
  return { ...target, id: newSheet("").id, name: uniqueName(sheets, target.name), cells };
}

/** Seçili hücreleri `to` alanına yayar: dizi varsa sürdürür, yoksa yineler; formüller kayar. */
export function fillCells(sheet: Sheet, from: Area, to: Area, continued = true): Sheet {
  const down = to.left === from.left && to.right === from.right;
  const changes: [Spot, Cell | undefined][] = [];
  const [start, end] = down ? [from.top, from.bottom] : [from.left, from.right];
  const [first, last] = down ? [to.top, to.bottom] : [to.left, to.right];
  const [side, sideEnd] = down ? [from.left, from.right] : [from.top, from.bottom];
  const length = end - start + 1;
  const spot = (at: number, across: number): Spot => (down ? { row: at, col: across } : { row: across, col: at });
  for (let across = side; across <= sideEnd; across++) {
    const source = Array.from({ length }, (_, i) => { const { row, col } = spot(start + i, across); return ownCell(cellAt(sheet, row, col)); });
    const next = continued ? series(source) : undefined;
    for (let at = first; at <= last; at++) {
      if (at >= start && at <= end) continue;
      const step = at - start;
      const i = ((step % length) + length) % length;
      const cell = source[i];
      const target = spot(at, across);
      if (cell?.f !== undefined) changes.push([target, { ...cell, f: shiftRefs(cell.f, down ? step - i : 0, down ? 0 : step - i) }]);
      else changes.push([target, next && cell ? { ...cell, v: next(step, i) } : cell]);
    }
  }
  return putCells(sheet, changes);
}

/** Sürdürülebilen dizi: 1, 2 → 3; tek tarih → ertesi gün; "Hafta 1" → "Hafta 2". */
function series(cells: (Cell | undefined)[]): ((step: number, i: number) => number | string) | undefined {
  const values = cells.map((cell) => (cell?.f === undefined ? cell?.v : undefined));
  const steady = (numbers: number[]) => {
    const step = numbers.length > 1 ? numbers[1]! - numbers[0]! : 1;
    return numbers.every((n, i) => i === 0 || Math.abs(n - numbers[i - 1]! - step) < 1e-9) ? step : undefined;
  };
  if (values.every((value) => typeof value === "number")) {
    const dated = cells.every((cell) => cell?.s?.n === "date" || cell?.s?.n === "time");
    if (values.length === 1 && !dated) return undefined;
    const by = steady(values);
    return by === undefined ? undefined : (step) => Number((values[0]! + by * step).toPrecision(14));
  }
  const ends = values.map((value) => (typeof value === "string" ? /^(.*?)(\d{1,9})$/s.exec(value) : null));
  if (!ends.every((end) => end !== null) || ends.some((end) => end[1] !== ends[0]![1])) return undefined;
  const by = steady(ends.map((end) => Number(end[2])));
  if (by === undefined) return undefined;
  const width = ends[0]![2]!.startsWith("0") ? ends[0]![2]!.length : 0;
  return (step) => `${ends[0]![1]}${String(Math.max(0, Number(ends[0]![2]) + by * step)).padStart(width, "0")}`;
}

interface StoredSheets {
  v: number;
  sheets: unknown;
}
export const isSheets = (content: unknown): content is StoredSheets => typeof content === "object" && content !== null && "sheets" in content;

export const toStoredSheets = (sheets: readonly Sheet[]) =>
  ({
    v: 1,
    sheets: sheets.map(({ cells, ...sheet }) => ({
      ...sheet,
      cells: Object.fromEntries([...cells].sort(([a], [b]) => a - b).flatMap(([row, line]) => [...line].sort(([a], [b]) => a - b).map(([col, cell]) => [`${colName(col)}${row + 1}`, cell]))),
    })),
  }) as unknown as Json;

const record = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
const whole = (value: unknown, least: number, most: number, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.max(least, Math.min(most, Math.round(value))) : fallback);

function readStyle(value: unknown): CellStyle | undefined {
  const { n, b, i, x, a, color, fill } = record(value);
  const style: CellStyle = {
    ...(FORMATS.includes(n as Format) && { n: n as Format }),
    ...(b === true && { b }),
    ...(i === true && { i }),
    ...(x === true && { x }),
    ...(ALIGNS.includes(a as "left") && { a: a as "left" }),
    ...(TAG_COLORS.includes(color as TagColor) && { color: color as TagColor }),
    ...(TAG_COLORS.includes(fill as TagColor) && { fill: fill as TagColor }),
  };
  return Object.keys(style).length ? style : undefined;
}

/** Kayıttaki tabloları okur; bozuk hücre atlanır. */
export function readSheets(value: unknown, fallbackName: string): Sheet[] {
  const seen = new Set<string>();
  const sheets = (Array.isArray(value) ? value : []).map((each): Sheet => {
    const { id, name, rows, cols, widths, frozen, cells } = record(each);
    const own = typeof id === "string" && id && !seen.has(id) ? id : crypto.randomUUID().slice(0, 8);
    seen.add(own);
    const empty: Sheet = {
      id: own,
      name: typeof name === "string" && name.trim() ? name : fallbackName,
      rows: whole(rows, 1, MOST_ROWS, FIRST_ROWS),
      cols: whole(cols, 1, MOST_COLS, FIRST_COLS),
      widths: Object.fromEntries(Object.entries(record(widths)).flatMap(([col, width]) => (/^\d+$/.test(col) ? [[col, whole(width, NARROWEST, WIDEST, COL_WIDTH)]] : []))),
      frozen: frozen === true,
      cells: new Map(),
    };
    return putCells(
      empty,
      Object.entries(record(cells)).flatMap(([place, raw]): [Spot, Cell][] => {
        const at = /^([A-Z]{1,3})([1-9]\d{0,5})$/.exec(place);
        if (!at) return [];
        const { v, f, s, e } = record(raw);
        const style = readStyle(s);
        const content = typeof f === "string" && f.startsWith("=") ? { f } : (typeof v === "number" && Number.isFinite(v)) || typeof v === "string" || typeof v === "boolean" ? { v } : {};
        return [[{ row: Number(at[2]) - 1, col: colIndex(at[1]!) }, { ...content, ...(style && { s: style }), ...(e === true && { e }) } as Cell]];
      }),
    );
  });
  return sheets.length ? sheets : [newSheet(fallbackName)];
}

/** Arama için tablodaki yazılar ve sayılar, satır satır. */
export function summarizeSheets({ sheets }: StoredSheets): { text: string; links: string[]; tasks: [] } {
  const text = readSheets(sheets, "").flatMap(({ cells }) =>
    [...cells].sort(([a], [b]) => a - b).flatMap(([, line]) => {
      const words = [...line].sort(([a], [b]) => a - b).flatMap(([, { v }]) => (v === undefined || typeof v === "boolean" ? [] : [String(v)]));
      return words.length ? [words.join(" ")] : [];
    }),
  );
  return { text: text.join("\n"), links: [], tasks: [] };
}
