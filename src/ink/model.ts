import { TAG_COLORS, type TagColor } from "../store/look";
import type { Json } from "../store/types";

/** El yazısı sayfasının türü. */
export const INK = "ink";
export const PENS = ["ballpoint", "fountain", "pencil", "highlighter"] as const;
export type Pen = (typeof PENS)[number];
export const PAPERS = ["plain", "lined", "grid", "dots"] as const;
export type Paper = (typeof PAPERS)[number];
/** Yazının rengi, etiket renkleri ya da kendi seçtiğin renk. */
export type InkColor = "text" | TagColor | `#${string}`;

export interface Stroke {
  id: string;
  pen: Pen;
  color: InkColor;
  size: number;
  /** x, y, basınç, x, y, basınç … */
  points: readonly number[];
}
export interface Drawing {
  strokes: readonly Stroke[];
  paper: Paper;
  /** Sayfa içindeki alanın yüksekliği. */
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Box extends Point {
  w: number;
  h: number;
}

/** Kâğıdın genişliği; çizimler bu ölçüyle saklanır, ekranda büyütülüp küçültülür. */
export const WIDTH = 794;
export const LEAST_HEIGHT = 120;
export const MOST_HEIGHT = 2400;
const FIRST_HEIGHT = 320;
const LOWEST = 200_000;
export const SIZE_RANGE: Record<Pen | "eraser", [number, number]> = { ballpoint: [1, 12], fountain: [2, 20], pencil: [1, 12], highlighter: [8, 48], eraser: [6, 60] };

export const emptyDrawing: Drawing = { strokes: [], paper: "lined", height: FIRST_HEIGHT };
export const isInkColor = (value: unknown): value is InkColor => value === "text" || TAG_COLORS.includes(value as TagColor) || (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value));

const boxes = new WeakMap<Stroke, Box>();
export function boxOf(stroke: Stroke): Box {
  let box = boxes.get(stroke);
  if (!box) {
    const { points, size } = stroke;
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i += 3) {
      left = Math.min(left, points[i]!);
      right = Math.max(right, points[i]!);
      top = Math.min(top, points[i + 1]!);
      bottom = Math.max(bottom, points[i + 1]!);
    }
    box = { x: left - size / 2, y: top - size / 2, w: right - left + size, h: bottom - top + size };
    boxes.set(stroke, box);
  }
  return box;
}
export function around(strokes: readonly Stroke[]): Box | undefined {
  if (!strokes.length) return undefined;
  const all = strokes.map(boxOf);
  const [x, y] = [Math.min(...all.map((box) => box.x)), Math.min(...all.map((box) => box.y))];
  return { x, y, w: Math.max(...all.map((box) => box.x + box.w)) - x, h: Math.max(...all.map((box) => box.y + box.h)) - y };
}
/** Çizimin indiği en alt yer. */
export const bottomOf = (strokes: readonly Stroke[]) => strokes.reduce((low, stroke) => Math.max(low, boxOf(stroke).y + boxOf(stroke).h), 0);

const newId = () => crypto.randomUUID().slice(0, 8);
export const newStroke = (look: Pick<Stroke, "pen" | "color" | "size">, points: readonly number[]): Stroke => ({ ...look, id: newId(), points });

const toSegment = (p: Point, ax: number, ay: number, bx: number, by: number) => {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / length)) : 0;
  return Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy);
};
/** Çizgi, `from` ile `to` arasında gezen yuvarlağa değiyor mu? */
export function touches(stroke: Stroke, from: Point, to: Point, radius: number): boolean {
  const reach = radius + stroke.size / 2;
  const box = boxOf(stroke);
  if (Math.max(from.x, to.x) + radius < box.x || Math.min(from.x, to.x) - radius > box.x + box.w || Math.max(from.y, to.y) + radius < box.y || Math.min(from.y, to.y) - radius > box.y + box.h) return false;
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)));
  const { points } = stroke;
  for (let step = 0; step <= steps; step++) {
    const at = { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps };
    if (points.length === 3 && Math.hypot(points[0]! - at.x, points[1]! - at.y) <= reach) return true;
    for (let i = 3; i < points.length; i += 3) if (toSegment(at, points[i - 3]!, points[i - 2]!, points[i]!, points[i + 1]!) <= reach) return true;
  }
  return false;
}

/** Bütün çizgiyi siler. */
export function eraseWhole(strokes: readonly Stroke[], from: Point, to: Point, radius: number): readonly Stroke[] {
  const left = strokes.filter((stroke) => !touches(stroke, from, to, radius));
  return left.length === strokes.length ? strokes : left;
}
/** Yalnız değdiği yeri siler; çizgi gerekirse parçalara ayrılır. */
export function erasePart(strokes: readonly Stroke[], from: Point, to: Point, radius: number): readonly Stroke[] {
  let changed = false;
  const left = strokes.flatMap((stroke) => {
    if (!touches(stroke, from, to, radius)) return [stroke];
    changed = true;
    const pieces: number[][] = [[]];
    const reach = radius + stroke.size / 2;
    const dense = resample(stroke.points, Math.max(1, radius / 4));
    for (let i = 0; i < dense.length; i += 3) {
      const at = { x: dense[i]!, y: dense[i + 1]! };
      if (toSegment(at, from.x, from.y, to.x, to.y) <= reach) {
        if (pieces.at(-1)!.length) pieces.push([]);
      } else pieces.at(-1)!.push(at.x, at.y, dense[i + 2]!);
    }
    return pieces.filter((points) => points.length > 3).map((points) => newStroke(stroke, thin(points)));
  });
  return changed ? left : strokes;
}
/** Uzun düz parçalara ara noktalar ekler. */
function resample(points: readonly number[], gap: number): number[] {
  const all = points.slice(0, 3);
  for (let i = 3; i < points.length; i += 3) {
    const [ax, ay, ap] = [points[i - 3]!, points[i - 2]!, points[i - 1]!];
    const [bx, by, bp] = [points[i]!, points[i + 1]!, points[i + 2]!];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / gap));
    for (let step = 1; step <= steps; step++) all.push(ax + ((bx - ax) * step) / steps, ay + ((by - ay) * step) / steps, ap + ((bp - ap) * step) / steps);
  }
  return all;
}
/** Aynı doğrultudaki fazla noktaları atar; silinen çizgiler kaydı şişirmesin. */
function thin(points: readonly number[]): number[] {
  const kept = points.slice(0, 3);
  for (let i = 3; i < points.length - 3; i += 3) {
    const [ax, ay] = kept.slice(-3) as [number, number];
    const [x, y, nx, ny] = [points[i]!, points[i + 1]!, points[i + 3]!, points[i + 4]!];
    const bent = Math.abs((x - ax) * (ny - ay) - (y - ay) * (nx - ax)) > 0.05 * Math.max(1, Math.hypot(nx - ax, ny - ay));
    if (bent || Math.hypot(x - ax, y - ay) > 40) kept.push(...points.slice(i, i + 3));
  }
  return [...kept, ...points.slice(-3)];
}

export function insideLasso(loop: readonly Point[], { x, y }: Point): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i]!, loop[j]!];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Kementin içinde en az yarısı kalan çizgiler. */
export function lassoed(strokes: readonly Stroke[], loop: readonly Point[]): string[] {
  return strokes
    .filter(({ points }) => {
      const dense = resample(points, 6);
      let count = 0;
      for (let i = 0; i < dense.length; i += 3) if (insideLasso(loop, { x: dense[i]!, y: dense[i + 1]! })) count++;
      return count * 3 * 2 >= dense.length;
    })
    .map(({ id }) => id);
}

export const moved = (stroke: Stroke, dx: number, dy: number): Stroke => ({ ...stroke, points: stroke.points.map((value, i) => (i % 3 === 0 ? value + dx : i % 3 === 1 ? value + dy : value)) });
export const copyStrokes = (strokes: readonly Stroke[], by: number) => strokes.map((stroke) => ({ ...moved(stroke, by, by), id: newId() }));

const LEVEL = Math.tan((4 * Math.PI) / 180);
/** Cetvelle çizilen çizginin ucu; yataya ya da dikeye çok yakınsa tam oturur. */
export function straightEnd(from: Point, to: Point): Point {
  const [dx, dy] = [Math.abs(to.x - from.x), Math.abs(to.y - from.y)];
  return dy < dx * LEVEL ? { x: to.x, y: from.y } : dx < dy * LEVEL ? { x: from.x, y: to.y } : to;
}

interface StoredInk {
  v: number;
  strokes: unknown;
  paper?: unknown;
  height?: unknown;
}
export const isInk = (content: unknown): content is StoredInk => typeof content === "object" && content !== null && "strokes" in content;
const round = (value: number, digits: number) => Number(value.toFixed(digits));
export const toStoredInk = ({ strokes, paper, height }: Drawing) =>
  ({ v: 1, paper, height, strokes: strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((value, i) => round(value, i % 3 === 2 ? 2 : 1)) })) }) as unknown as Json;

const clamp = (value: unknown, [least, most]: readonly [number, number], fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.max(least, Math.min(most, value)) : fallback);
/** Kayıttaki çizimi okur; bozuk çizgi atlanır. */
export function readInk({ strokes, paper, height }: StoredInk): Drawing {
  const seen = new Set<string>();
  return {
    paper: PAPERS.find((each) => each === paper) ?? emptyDrawing.paper,
    height: clamp(height, [LEAST_HEIGHT, MOST_HEIGHT], FIRST_HEIGHT),
    strokes: (Array.isArray(strokes) ? strokes : []).flatMap((raw): Stroke[] => {
      const { id, pen, color, size, points } = (raw ?? {}) as Record<string, unknown>;
      const kind = PENS.find((each) => each === pen);
      if (!kind || !Array.isArray(points) || points.length < 3 || points.length % 3 || !points.every((value) => typeof value === "number" && Math.abs(value) <= LOWEST)) return [];
      const own = typeof id === "string" && id && !seen.has(id) ? id : newId();
      seen.add(own);
      return [{ id: own, pen: kind, color: isInkColor(color) ? color : "text", size: clamp(size, SIZE_RANGE[kind], 3), points: points as number[] }];
    }),
  };
}
