/** Hesap tablosunun sınırları. */
export const MOST_ROWS = 20_000;
export const MOST_COLS = 256;

export interface Spot {
  row: number;
  col: number;
}
/** İki ucu da içinde olan dikdörtgen. */
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export const areaOf = (a: Spot, b: Spot = a): Area => ({
  top: Math.min(a.row, b.row),
  left: Math.min(a.col, b.col),
  bottom: Math.max(a.row, b.row),
  right: Math.max(a.col, b.col),
});
export const holds = ({ top, left, bottom, right }: Area, { row, col }: Spot) => row >= top && row <= bottom && col >= left && col <= right;
export const areaSize = ({ top, left, bottom, right }: Area) => (bottom - top + 1) * (right - left + 1);

/** 0 → A, 25 → Z, 26 → AA. */
export function colName(col: number): string {
  let name = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
export const colIndex = (name: string) => [...name.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

export const spotName = ({ row, col }: Spot) => `${colName(col)}${row + 1}`;
export const areaName = ({ top, left, bottom, right }: Area) =>
  top === bottom && left === right ? spotName({ row: top, col: left }) : `${spotName({ row: top, col: left })}:${spotName({ row: bottom, col: right })}`;

/** "b12" veya "B2:D5"; tablo dışındaysa `undefined`. */
export function readArea(text: string): Area | undefined {
  const found = /^\s*\$?([a-z]{1,3})\$?(\d{1,6})(?::\$?([a-z]{1,3})\$?(\d{1,6}))?\s*$/i.exec(text);
  if (!found) return undefined;
  const [, col, row, col2 = col, row2 = row] = found as unknown as string[];
  const area = areaOf({ row: Number(row) - 1, col: colIndex(col!) }, { row: Number(row2) - 1, col: colIndex(col2!) });
  return area.top >= 0 && area.bottom < MOST_ROWS && area.right < MOST_COLS ? area : undefined;
}
