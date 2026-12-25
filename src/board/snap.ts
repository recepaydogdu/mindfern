import type { Rect } from "./model";

export interface Guide {
  /** `x` dikey, `y` yatay çizgidir. */
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}

const edges = (rect: Rect, axis: "x" | "y") => {
  const [start, size] = axis === "x" ? [rect.x, rect.w] : [rect.y, rect.h];
  return [start, start + size / 2, start + size];
};

/** Taşınan alanı, yakınındaki kutuların kenar ve ortalarına çeker. */
export function snap(area: Rect, others: readonly Rect[], near: number): { x: number; y: number; guides: Guide[] } {
  const result = { x: 0, y: 0, guides: [] as Guide[] };
  for (const axis of ["x", "y"] as const) {
    let best: number | undefined;
    for (const other of others) {
      for (const to of edges(other, axis)) {
        for (const from of edges(area, axis)) {
          const by = to - from;
          if (Math.abs(by) <= near && (best === undefined || Math.abs(by) < Math.abs(best))) best = by;
        }
      }
    }
    if (best === undefined) continue;
    result[axis] = best;
    const placed = { ...area, [axis]: area[axis] + best };
    const lines = new Map<number, Rect[]>();
    for (const mine of edges(placed, axis)) {
      for (const other of others) {
        if (edges(other, axis).some((edge) => Math.abs(edge - mine) < 0.01)) lines.set(mine, [...(lines.get(mine) ?? [placed]), other]);
      }
    }
    for (const [at, rects] of lines) {
      const cross = axis === "x" ? rects.flatMap(({ y, h }) => [y, y + h]) : rects.flatMap(({ x, w }) => [x, x + w]);
      result.guides.push({ axis, at, from: Math.min(...cross), to: Math.max(...cross) });
    }
  }
  return result;
}
