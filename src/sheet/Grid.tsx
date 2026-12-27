import { onTouch } from "../shell/device";
import { memo, type ReactNode } from "react";
import type { Calc } from "./calc";
import { type Cell, cellAt, COL_WIDTH, type Sheet } from "./model";
import { type Area, colName } from "./ref";
import { Problem, show } from "./value";

export const ROW = onTouch() ? 44 : 30;
export const SIDE = 46;
const PAD = 8;

/** Sütunların sol kenarları; sonuncusu tablonun genişliğidir. */
export function edges({ cols, widths }: Sheet): number[] {
  const list = [0];
  for (let col = 0; col < cols; col++) list.push(list[col]! + (widths[col] ?? COL_WIDTH));
  return list;
}
/** Verilen uzaklıktaki sütun. */
export function colAt(lefts: number[], x: number): number {
  let [low, high] = [0, lefts.length - 2];
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lefts[middle]! <= x) low = middle;
    else high = middle - 1;
  }
  return low;
}

let brush: CanvasRenderingContext2D | null | undefined;
let family = "";
/** Yazının ekrandaki genişliği. */
export function textWidth(text: string, bold = false): number {
  brush ??= document.createElement("canvas").getContext("2d");
  if (!brush) return text.length * 7;
  family ||= getComputedStyle(document.documentElement).getPropertyValue("--font-text") || "sans-serif";
  brush.font = `${bold ? 650 : 400} 13.5px ${family}`;
  return brush.measureText(text).width;
}

/** Sütuna sığan genişlik. */
export function fitting(sheet: Sheet, col: number, calc: Calc, language: string): number {
  let widest = 0;
  for (const [row, line] of sheet.cells) {
    const cell = line.get(col);
    if (cell?.v === undefined && cell?.f === undefined) continue;
    for (const part of show(calc.value(sheet, row, col), calc.format(sheet, row, col), language).split("\n")) widest = Math.max(widest, textWidth(part, cell.s?.b));
  }
  return widest ? Math.ceil(widest) + 2 * PAD + 2 : COL_WIDTH;
}

const holdsText = (cell: Cell | undefined) => cell?.v !== undefined || cell?.f !== undefined || cell?.s?.fill !== undefined;

interface CellsProps {
  sheet: Sheet;
  calc: Calc;
  language: string;
  lefts: number[];
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Görünen satırların dolu hücreleri. Seçim değişince yeniden çizilmez. */
export const Cells = memo(function Cells({ sheet, calc, language, lefts, top, bottom, left, right }: CellsProps) {
  const rows: ReactNode[] = [];
  for (let row = top; row <= bottom; row++) {
    const line = sheet.cells.get(row);
    if (!line) continue;
    const cells: ReactNode[] = [];
    for (const col of [...line.keys()].sort((a, b) => a - b)) {
      if (col > right) break;
      const cell = line.get(col)!;
      // Soldan taşan uzun yazı, kendi sütunu görünmese de çizilir.
      if (col < left && typeof cell.v !== "string") continue;
      const value = calc.value(sheet, row, col);
      const text = show(value, calc.format(sheet, row, col), language).replaceAll("\n", " ");
      const { b, i, x, a, color, fill } = cell.s ?? {};
      const side = a ?? (typeof value === "number" ? "right" : typeof value === "boolean" || value instanceof Problem ? "center" : "left");
      let width = lefts[col + 1]! - lefts[col]!;
      let shown = text;
      if (text.length * 5 > width - 2 * PAD) {
        const wide = textWidth(text, b) + 2 * PAD;
        if (wide > width) {
          // Sığmayan sayı kesik görünüp yanlış okunmasın.
          if (typeof value === "number") shown = "#".repeat(Math.max(1, Math.floor((width - 2 * PAD) / 9)));
          else if (side === "left") for (let next = col + 1; width < wide && next < sheet.cols && !holdsText(cellAt(sheet, row, next)); next++) width = lefts[next + 1]! - lefts[col]!;
        }
      }
      if (col < left && lefts[col]! + width <= lefts[left]!) continue;
      cells.push(
        <span
          key={col}
          className="sheet-cell"
          data-side={side}
          data-bold={b}
          data-italic={i}
          data-strike={x}
          data-problem={value instanceof Problem || undefined}
          title={shown === text ? undefined : text}
          style={{
            left: lefts[col],
            width,
            ...(color && { color: `var(--tag-${color})` }),
            ...(fill && { backgroundColor: `color-mix(in srgb, var(--tag-${fill}-fill) 26%, var(--paper))` }),
          }}
        >
          <span>{shown}</span>
        </span>,
      );
    }
    if (cells.length) {
      rows.push(
        <div key={row} className="sheet-row" style={{ top: row * ROW }}>
          {cells}
        </div>,
      );
    }
  }
  return <>{rows}</>;
});

interface HeadsProps {
  from: number;
  to: number;
  /** Seçimin kapladığı sıra. */
  first: number;
  last: number;
  whole: boolean;
}
export const ColumnHeads = memo(function ColumnHeads({ from, to, first, last, whole, lefts, resizable }: HeadsProps & { lefts: number[]; resizable: boolean }) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i).map((col) => (
    <div key={col} className="sheet-head" data-on={col >= first && col <= last ? (whole ? "whole" : "part") : undefined} style={{ left: lefts[col], width: lefts[col + 1]! - lefts[col]! }}>
      {colName(col)}
      {resizable && <i data-resize={col} />}
    </div>
  ));
});
export const RowHeads = memo(function RowHeads({ from, to, first, last, whole }: HeadsProps) {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i).map((row) => (
    <div key={row} className="sheet-head" data-on={row >= first && row <= last ? (whole ? "whole" : "part") : undefined} style={{ top: row * ROW }}>
      {row + 1}
    </div>
  ));
});

export const boxOf = ({ top, left, bottom, right }: Area, lefts: number[]) => ({ top: top * ROW, left: lefts[left]!, height: (bottom - top + 1) * ROW, width: lefts[Math.min(right + 1, lefts.length - 1)]! - lefts[left]! });
