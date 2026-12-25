import { isFileId, TAG_COLORS, type TagColor } from "../store/look";
import type { Json } from "../store/types";

/** Tahtanın sayfa türü. */
export const BOARD = "board";

export const SHAPES = ["note", "rect", "oval"] as const;
export const BOXES = [...SHAPES, "text", "image", "page", "draw"] as const;
export type BoxType = (typeof BOXES)[number];
export const SIZES = ["s", "m", "l"] as const;
export type Size = (typeof SIZES)[number];

export interface Point {
  x: number;
  y: number;
}
export interface Rect extends Point {
  w: number;
  h: number;
}
export interface Box extends Rect {
  id: string;
  type: BoxType;
  text?: string;
  color?: TagColor;
  size?: Size;
  file?: string;
  page?: string;
  /** Kalem çizgisi; kutunun içindeki yerler, 0 ile 1 arasında x, y, x, y … */
  points?: number[];
}
/** Okun ucu bir kutuya bağlıdır ya da boşlukta durur. */
export type End = { item: string } | Point;
export interface Arrow {
  id: string;
  type: "arrow";
  from: End;
  to: End;
  text?: string;
  color?: TagColor;
}
/** Dizideki sıra, üst üste gelme sırasıdır; son öğe en üsttedir. */
export type Item = Box | Arrow;

export interface StoredBoard {
  v: 1;
  items: Item[];
}

export const isArrow = (item: Item): item is Arrow => item.type === "arrow";
export const isBox = (item: Item): item is Box => item.type !== "arrow";
/** İçine yazı yazılabilen kutular. */
export const isWritten = (item: Item): item is Box => item.type === "text" || (SHAPES as readonly string[]).includes(item.type);
export const isBoard = (content: unknown): content is StoredBoard => typeof content === "object" && content !== null && "items" in content;

const LEAST = 8;
const FARTHEST = 1e6;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const clamp = (value: number) => Math.max(-FARTHEST, Math.min(FARTHEST, value));

function readEnd(value: unknown, boxes: ReadonlySet<string>): End | undefined {
  const { item, x, y } = (value ?? {}) as Record<string, unknown>;
  if (typeof item === "string") return boxes.has(item) ? { item } : undefined;
  return finite(x) && finite(y) ? { x: clamp(x), y: clamp(y) } : undefined;
}

/** Kayıttaki öğeleri okur. Bozuk öğe atlanır; olmayan kutuya bağlı ok da çizilemez. */
export function readItems(value: unknown): Item[] {
  if (!Array.isArray(value)) return [];
  const all = value.filter((item) => typeof item === "object" && item !== null) as Record<string, unknown>[];
  const seen = new Set<string>();
  const boxes = new Set(all.filter(({ id, type, x, y, w, h }) => typeof id === "string" && (BOXES as readonly unknown[]).includes(type) && [x, y, w, h].every(finite)).map(({ id }) => id as string));
  const items: Item[] = [];
  for (const raw of all) {
    const id = raw.id;
    if (typeof id !== "string" || seen.has(id)) continue;
    const color = TAG_COLORS.find((name) => name === raw.color);
    const shared = { id, ...(typeof raw.text === "string" && raw.text && { text: raw.text }), ...(color && { color }) };
    if (raw.type === "arrow") {
      const [from, to] = [readEnd(raw.from, boxes), readEnd(raw.to, boxes)];
      if (!from || !to) continue;
      items.push({ ...shared, type: "arrow", from, to });
    } else if (boxes.has(id)) {
      const { type, x, y, w, h, size, file, page, points } = raw as unknown as Box;
      if (type === "image" && !isFileId(file)) continue;
      if (type === "page" && typeof page !== "string") continue;
      const line = Array.isArray(points) ? points.filter(finite) : [];
      if (type === "draw" && line.length < 2) continue;
      items.push({
        ...shared,
        type,
        x: clamp(x),
        y: clamp(y),
        w: Math.max(LEAST, clamp(w)),
        h: Math.max(LEAST, clamp(h)),
        ...((size === "s" || size === "l") && { size }),
        ...(type === "image" && { file }),
        ...(type === "page" && { page }),
        ...(type === "draw" && { points: line.slice(0, line.length - (line.length % 2)) }),
      });
    } else continue;
    seen.add(id);
  }
  // Kutusu yukarıda atlanan ok da kalmaz.
  const linked = (end: End) => !("item" in end) || seen.has(end.item);
  return items.filter((item) => !isArrow(item) || (linked(item.from) && linked(item.to)));
}

export const toStoredBoard = (items: readonly Item[]) => ({ v: 1, items }) as unknown as Json;

/** Arama ve geri bağlantılar için tahtadaki yazılar ve sayfa kartları. */
export function summarizeBoard({ items }: StoredBoard): { text: string; links: string[]; tasks: [] } {
  const read = readItems(items);
  return {
    text: read.flatMap(({ text }) => (text?.trim() ? [text] : [])).join("\n"),
    links: [...new Set(read.flatMap((item) => (item.type === "page" ? [item.page!] : [])))],
    tasks: [],
  };
}

export const center = ({ x, y, w, h }: Rect): Point => ({ x: x + w / 2, y: y + h / 2 });
export const contains = (box: Rect, { x, y }: Point, margin = 0) =>
  x >= box.x - margin && x <= box.x + box.w + margin && y >= box.y - margin && y <= box.y + box.h + margin;
export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const between = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export function around(rects: readonly Rect[]): Rect | undefined {
  if (!rects.length) return undefined;
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return { x, y, w: Math.max(...rects.map((rect) => rect.x + rect.w)) - x, h: Math.max(...rects.map((rect) => rect.y + rect.h)) - y };
}

export type Side = "left" | "right" | "top" | "bottom";
export const SIDES: readonly Side[] = ["left", "right", "top", "bottom"];
const OUT: Record<Side, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } };

export function sidePoint({ x, y, w, h }: Rect, side: Side, shift = 0): Point {
  if (side === "left" || side === "right") return { x: side === "left" ? x : x + w, y: y + h / 2 + shift };
  return { x: x + w / 2 + shift, y: side === "top" ? y : y + h };
}

/** Kutunun, verilen yere bakan kenarı. */
function facing(from: Rect, to: Rect): Side {
  const [a, b] = [center(from), center(to)];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  // Aradaki boşluğa bakılır; geniş ve alçak kutularda yalnız merkeze bakmak yanıltır.
  const across = Math.abs(dx) - (from.w + to.w) / 2;
  const down = Math.abs(dy) - (from.h + to.h) / 2;
  if (across >= down) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

export interface Route {
  from: Point;
  to: Point;
  /** Eğrinin iki denetim noktası. */
  a: Point;
  b: Point;
  middle: Point;
}

const TWIN = 11;
/** Okun yolu. `twin`, aynı iki kutu arasında ters yönde bir ok daha olduğunu söyler; ikisi üst üste binmez. */
export function route(from: Rect | Point, to: Rect | Point, twin = false): Route {
  const rect = (end: Rect | Point): Rect => ("w" in end ? end : { ...end, w: 0, h: 0 });
  const [first, second] = [rect(from), rect(to)];
  const [out, into] = [facing(first, second), facing(second, first)];
  const shift = (side: Side) => (!twin ? 0 : (side === "left" || side === "top" ? 1 : -1) * TWIN);
  const [start, end] = [sidePoint(first, out, shift(out)), sidePoint(second, into, -shift(into))];
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const pull = Math.min(160, Math.max(distance * 0.42, Math.min(24, distance / 2)));
  const bend = (point: Point, side: Side, free: boolean, other: Point): Point =>
    free ? { x: point.x + (other.x - point.x) * 0.3, y: point.y + (other.y - point.y) * 0.3 } : { x: point.x + OUT[side].x * pull, y: point.y + OUT[side].y * pull };
  const a = bend(start, out, !("w" in from), end);
  const b = bend(end, into, !("w" in to), start);
  const mix = (key: "x" | "y") => (start[key] + 3 * a[key] + 3 * b[key] + end[key]) / 8;
  return { from: start, to: end, a, b, middle: { x: mix("x"), y: mix("y") } };
}

export const boxesOf = (items: readonly Item[]) => new Map(items.flatMap((item) => (isBox(item) ? [[item.id, item] as const] : [])));
export const endRect = (end: End, boxes: ReadonlyMap<string, Box>): Rect | Point => ("item" in end ? boxes.get(end.item)! : end);
const pair = (a: End, b: End) => ("item" in a && "item" in b ? `${a.item}>${b.item}` : "");
/** Aralarında iki yönde de ok bulunan kutu çiftleri. */
export function twins(items: readonly Item[]): ReadonlySet<string> {
  const pairs = new Set(items.flatMap((item) => (isArrow(item) ? [pair(item.from, item.to)] : [])));
  return new Set(items.flatMap((item) => (isArrow(item) && pair(item.to, item.from) && pairs.has(pair(item.to, item.from)) ? [item.id] : [])));
}

export function arrowRoute(arrow: Arrow, boxes: ReadonlyMap<string, Box>, twin = false): Route {
  return route(endRect(arrow.from, boxes), endRect(arrow.to, boxes), twin);
}

/** Okun kapladığı yer. */
export const routeRect = ({ from, to, a, b }: Route): Rect => around([from, to, a, b].map((point) => ({ ...point, w: 0, h: 0 })))!;

/** Seçilenler ve bütünüyle bu kutular arasında kalan oklar; kopyalamada birlikte gider. */
export function withArrows(items: readonly Item[], chosen: ReadonlySet<string>): Item[] {
  const boxes = boxesOf(items);
  const loose = (end: End, arrow: Arrow, start: boolean): End => {
    if (!("item" in end) || chosen.has(end.item)) return end;
    const path = arrowRoute(arrow, boxes);
    return start ? path.from : path.to;
  };
  return items.flatMap((item): Item[] => {
    if (isBox(item)) return chosen.has(item.id) ? [item] : [];
    const both = "item" in item.from && "item" in item.to && chosen.has(item.from.item) && chosen.has(item.to.item);
    if (!both && !chosen.has(item.id)) return [];
    return [{ ...item, from: loose(item.from, item, true), to: loose(item.to, item, false) }];
  });
}

/** Yeni kimliklerle, kaydırılmış kopyalar. */
export function copies(items: readonly Item[], by: Point): Item[] {
  const ids = new Map(items.map(({ id }) => [id, crypto.randomUUID() as string]));
  const end = (value: End): End => ("item" in value ? { item: ids.get(value.item)! } : { x: value.x + by.x, y: value.y + by.y });
  return items.map((item) =>
    isArrow(item) ? { ...item, id: ids.get(item.id)!, from: end(item.from), to: end(item.to) } : { ...item, id: ids.get(item.id)!, x: item.x + by.x, y: item.y + by.y },
  );
}

/** Seçilenleri kaydırır; boştaki ok uçları da seçiliyse birlikte gider. */
export function moved(items: readonly Item[], chosen: ReadonlySet<string>, by: Point): Item[] {
  const end = (value: End): End => ("item" in value ? value : { x: value.x + by.x, y: value.y + by.y });
  return items.map((item) => {
    if (!chosen.has(item.id)) return item;
    return isArrow(item) ? { ...item, from: end(item.from), to: end(item.to) } : { ...item, x: item.x + by.x, y: item.y + by.y };
  });
}

/** Silinen kutuya bağlı oklar da gider. */
export const without = (items: readonly Item[], gone: ReadonlySet<string>): Item[] =>
  items.filter((item) => !gone.has(item.id) && !(isArrow(item) && [item.from, item.to].some((end) => "item" in end && gone.has(end.item))));

/** Seçilenleri en üste ya da en alta alır; kendi aralarındaki sıra değişmez. */
export function restack(items: readonly Item[], chosen: ReadonlySet<string>, front: boolean): Item[] {
  const [inside, outside] = [items.filter(({ id }) => chosen.has(id)), items.filter(({ id }) => !chosen.has(id))];
  return front ? [...outside, ...inside] : [...inside, ...outside];
}

export const LEAST_SIDE = 24;
export type Corner = "nw" | "ne" | "sw" | "se";
/** Kutunun köşesi çekilince alacağı yer. `keep` oranı korur. */
export function resized(box: Rect, corner: Corner, by: Point, keep: boolean): Rect {
  const [left, top] = [corner.endsWith("w"), corner.startsWith("n")];
  let w = Math.max(LEAST_SIDE, box.w + (left ? -by.x : by.x));
  let h = Math.max(LEAST_SIDE, box.h + (top ? -by.y : by.y));
  if (keep) {
    const scale = Math.max(w / box.w, h / box.h, LEAST_SIDE / box.w, LEAST_SIDE / box.h);
    [w, h] = [box.w * scale, box.h * scale];
  }
  return { x: left ? box.x + box.w - w : box.x, y: top ? box.y + box.h - h : box.y, w, h };
}

/** Çizilen noktalardan kalem öğesi. Birbirine çok yakın noktalar atılır. */
export function stroke(points: readonly Point[], look: Pick<Box, "color" | "size"> = {}): Box | undefined {
  const kept = points.filter((point, i) => i === 0 || i === points.length - 1 || Math.hypot(point.x - points[i - 1]!.x, point.y - points[i - 1]!.y) > 1);
  const box = around(kept.map((point) => ({ ...point, w: 0, h: 0 })));
  if (!box) return undefined;
  const [w, h] = [Math.max(LEAST, box.w), Math.max(LEAST, box.h)];
  const round = (value: number) => Math.round(value * 1e4) / 1e4;
  return { id: crypto.randomUUID(), type: "draw", x: box.x, y: box.y, w, h, points: kept.flatMap(({ x, y }) => [round((x - box.x) / w), round((y - box.y) / h)]), ...look };
}

/** Kalem çizgisinin yumuşatılmış yolu. */
export function strokePath({ points = [], w, h }: Box): string {
  const at = (i: number): [number, number] => [points[i * 2]! * w, points[i * 2 + 1]! * h];
  const count = points.length / 2;
  const text = (...numbers: number[]) => numbers.map((value) => Math.round(value * 100) / 100).join(" ");
  if (!count) return "";
  let path = `M${text(...at(0))}`;
  if (count === 1) return `${path}l.01 0`;
  for (let i = 1; i < count - 1; i++) {
    const [[x, y], [nextX, nextY]] = [at(i), at(i + 1)];
    path += `Q${text(x, y, (x + nextX) / 2, (y + nextY) / 2)}`;
  }
  return `${path}L${text(...at(count - 1))}`;
}

/** Tahtaya eklenen resmin en uzun kenarı. */
const MOST_IMAGE = 420;
/** Resmin tahtadaki boyu; `width` verilirse en boy oranı korunarak o genişliğe getirilir. */
export function imageSize({ w, h }: { w: number; h: number }, width?: number): { w: number; h: number } {
  const scale = width === undefined ? Math.min(1, MOST_IMAGE / Math.max(w, h)) : width / w;
  return { w: Math.max(LEAST_SIDE, w * scale), h: Math.max(LEAST_SIDE, h * scale) };
}
