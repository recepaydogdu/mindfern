import type { StoredBlock, StoredContent } from "../editor/format";
import { type Arrow, around, type Box, center, isArrow, isBox, type Item, type Rect } from "./model";

export const ALIGNS = ["left", "center", "right", "top", "middle", "bottom"] as const;
export type Align = (typeof ALIGNS)[number];
export const DIRECTIONS = ["right", "down", "left", "up"] as const;
export type Direction = (typeof DIRECTIONS)[number];

const GRID_GAP = 24;
const LAYER_GAP = 90;
const ROW_GAP = 26;

type Place = { x: number; y: number };
const put = (items: readonly Item[], places: ReadonlyMap<string, Place>): Item[] =>
  items.map((item) => (isBox(item) && places.has(item.id) ? { ...item, ...places.get(item.id)! } : item));
const picked = (items: readonly Item[], chosen: ReadonlySet<string>) => items.filter((item): item is Box => isBox(item) && chosen.has(item.id));

/** Seçilen kutuları, birlikte kapladıkları alanın bir kenarına ya da ortasına hizalar. */
export function align(items: readonly Item[], chosen: ReadonlySet<string>, to: Align): Item[] {
  const boxes = picked(items, chosen);
  const area = around(boxes);
  if (!area) return [...items];
  const place = ({ x, y, w, h }: Rect): Place =>
    ({
      left: { x: area.x, y },
      center: { x: area.x + (area.w - w) / 2, y },
      right: { x: area.x + area.w - w, y },
      top: { x, y: area.y },
      middle: { x, y: area.y + (area.h - h) / 2 },
      bottom: { x, y: area.y + area.h - h },
    })[to];
  return put(items, new Map(boxes.map((box) => [box.id, place(box)])));
}

/** Kutuları okuma sırasıyla kareye yakın bir ızgaraya dizer. */
export function grid(items: readonly Item[], chosen: ReadonlySet<string>): Item[] {
  const boxes = picked(items, chosen);
  const area = around(boxes);
  if (!area) return [...items];
  const width = Math.max(...boxes.map(({ w }) => w)) + GRID_GAP;
  const sorted = boxes.toSorted((a, b) => (Math.abs(a.y - b.y) > Math.min(a.h, b.h) / 2 ? a.y - b.y : a.x - b.x));
  const columns = Math.ceil(Math.sqrt(boxes.length));
  const places = new Map<string, Place>();
  let { y } = area;
  for (let i = 0; i < sorted.length; i += columns) {
    const row = sorted.slice(i, i + columns);
    row.forEach((box, column) => places.set(box.id, { x: area.x + column * width, y }));
    y += Math.max(...row.map(({ h }) => h)) + GRID_GAP;
  }
  return put(items, places);
}

/** Kutuları oklara göre katman katman dizer: ok hangi yöne giderse sonraki kutu o yanda durur. */
export function flow(items: readonly Item[], chosen: ReadonlySet<string>, direction: Direction): Item[] {
  const boxes = picked(items, chosen);
  const area = around(boxes);
  if (!area) return [...items];
  const across = direction === "right" || direction === "left";
  const back = direction === "left" || direction === "up";
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const next = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const item of items) {
    if (!isArrow(item) || !("item" in item.from) || !("item" in item.to)) continue;
    const [from, to] = [item.from.item, item.to.item];
    if (from === to || !byId.has(from) || !byId.has(to)) continue;
    next.set(from, [...(next.get(from) ?? []), to]);
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
  }
  const along = (box: Rect) => (across ? center(box).y : center(box).x);
  const order = boxes.toSorted((a, b) => along(a) - along(b));
  // Her kutu, ona ilk varan kutunun altına girer; döngüde kalanlar da birinden başlatılır.
  const seen = new Set<string>();
  const layers = new Map<string, number>();
  const inside = new Map<string, string[]>();
  const roots: string[] = [];
  const spread = (root: string) => {
    roots.push(root);
    seen.add(root);
    layers.set(root, 0);
    const queue = [root];
    for (const id of queue) {
      const fresh = [...new Set(next.get(id) ?? [])].filter((other) => !seen.has(other)).sort((a, b) => along(byId.get(a)!) - along(byId.get(b)!));
      for (const other of fresh) {
        seen.add(other);
        layers.set(other, layers.get(id)! + 1);
        queue.push(other);
      }
      inside.set(id, fresh);
    }
  };
  for (const { id } of order) if (!incoming.get(id)) spread(id);
  for (const { id } of order) if (!seen.has(id)) spread(id);

  const thickness: number[] = [];
  for (const [id, layer] of layers) thickness[layer] = Math.max(thickness[layer] ?? 0, across ? byId.get(id)!.w : byId.get(id)!.h);
  const starts = thickness.map((_, layer) => thickness.slice(0, layer).reduce((sum, size) => sum + size + LAYER_GAP, 0));
  const breadth = (id: string) => (across ? byId.get(id)!.h : byId.get(id)!.w);
  const spans = new Map<string, number>();
  // Alt dallar üstlerinden sonra eklendiği için tersten gidince her dalın genişliği hazırdır.
  for (const id of [...layers.keys()].reverse()) {
    const children = inside.get(id)!;
    const below = children.reduce((sum, child) => sum + spans.get(child)! + ROW_GAP, -ROW_GAP);
    spans.set(id, Math.max(breadth(id), children.length ? below : 0));
  }
  const places = new Map<string, Place>();
  const lay = (id: string, from: number) => {
    const box = byId.get(id)!;
    const layer = layers.get(id)!;
    const size = across ? box.w : box.h;
    // Aynı katmandakiler ortalanır.
    const main = starts[layer]! + (thickness[layer]! - size) / 2;
    const cross = from + (spans.get(id)! - breadth(id)) / 2;
    const main2 = back ? -main - size : main;
    places.set(id, across ? { x: main2, y: cross } : { x: cross, y: main2 });
    const children = inside.get(id)!;
    const below = children.reduce((sum, child) => sum + spans.get(child)! + ROW_GAP, -ROW_GAP);
    let at = from + (spans.get(id)! - below) / 2;
    for (const child of children) {
      todo.push([child, at]);
      at += spans.get(child)! + ROW_GAP;
    }
  };
  const todo: [string, number][] = [];
  let at = 0;
  for (const root of roots) {
    todo.push([root, at]);
    at += spans.get(root)! + ROW_GAP;
  }
  for (let i = 0; i < todo.length; i++) lay(...todo[i]!);

  // Dizilen kutular eskisiyle aynı yerde başlar.
  const now = around(boxes.map((box) => ({ ...box, ...places.get(box.id)! })))!;
  for (const [id, { x, y }] of places) places.set(id, { x: x - now.x + area.x, y: y - now.y + area.y });
  return put(items, places);
}

/** En çok dalı olan kutuyu ortada tutar; dallarının yarısını sağa, yarısını sola dizer. */
export function outward(items: readonly Item[]): Item[] {
  const next = new Map<string, string[]>();
  const aimed = new Set<string>();
  for (const item of items) {
    if (!isArrow(item) || !("item" in item.from) || !("item" in item.to) || item.from.item === item.to.item) continue;
    next.set(item.from.item, [...(next.get(item.from.item) ?? []), item.to.item]);
    aimed.add(item.to.item);
  }
  const roots = [...next.keys()].filter((id) => !aimed.has(id));
  const root = (roots.length ? roots : [...next.keys()]).sort((a, b) => next.get(b)!.length - next.get(a)!.length)[0];
  if (root === undefined) return grid(items, new Set(items.map(({ id }) => id)));
  const seen = new Set([root]);
  const sides = [new Set([root]), new Set([root])] as const;
  // Her yeni dal, o an az kutusu olan yana gider.
  for (const branch of next.get(root)!) {
    if (seen.has(branch)) continue;
    const side = sides[0].size <= sides[1].size ? sides[0] : sides[1];
    seen.add(branch);
    const queue = [branch];
    for (const id of queue) {
      side.add(id);
      for (const other of next.get(id) ?? []) if (!seen.has(other)) (seen.add(other), queue.push(other));
    }
  }
  const find = (list: readonly Item[]) => list.find(({ id }) => id === root) as Box;
  const right = flow(items, sides[0], "right");
  const left = flow(right, sides[1], "left");
  const [to, from] = [find(right), find(left)];
  return left.map((item) => (isBox(item) && sides[1].has(item.id) ? { ...item, x: item.x + to.x - from.x, y: item.y + to.y - from.y } : item));
}

/** Haritaya dökülen en çok madde. */
const MOST = 300;
const LISTS = new Set(["bullet", "number", "todo", "toggle"]);

/** Sayfanın başlıkları ve maddeleri, oklarla bağlı kutular olur. */
export function outline(title: string, content: StoredContent | null, titleOf: (page: string) => string): Item[] {
  const items: Item[] = [];
  const text = ({ content: line = [] }: StoredBlock) =>
    line
      .map((part) => ("text" in part ? part.text : "date" in part ? part.date : titleOf(part.page)))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
  const add = (words: string, parent: string | undefined, look: Partial<Box> = {}) => {
    const id = crypto.randomUUID();
    const shown = words.length > 140 ? `${words.slice(0, 139)}…` : words;
    items.push({ id, type: "rect", x: 0, y: items.length, w: 200, h: 48 + 19 * Math.floor(shown.length / 27), text: shown, ...look });
    if (parent) items.push({ id: crypto.randomUUID(), type: "arrow", from: { item: parent }, to: { item: id } } satisfies Arrow);
    return id;
  };
  const root = add(title, undefined, { type: "oval", w: 220, h: 84, color: "green" });
  const boxes = () => items.filter(isBox).length;
  const visit = (blocks: readonly StoredBlock[], parent: string, all: boolean) => {
    // Her düzeyin son başlığı; alttaki maddeler ona bağlanır.
    const heads: { level: number; id: string }[] = [];
    for (const block of blocks) {
      if (boxes() >= MOST) return;
      const words = text(block);
      const under = heads.at(-1)?.id ?? parent;
      if (block.type === "heading" && words) {
        const level = Number(block.props?.level ?? 1);
        while (heads.length && heads.at(-1)!.level >= level) heads.pop();
        const id = add(words, heads.at(-1)?.id ?? parent, { color: "teal" });
        heads.push({ level, id });
        if (block.children) visit(block.children, id, all);
      } else if (words && (LISTS.has(block.type) || (all && block.type === "text"))) {
        const id = add(words, under);
        if (block.children) visit(block.children, id, all);
      } else if (block.children) visit(block.children, under, all);
    }
  };
  const blocks = content?.blocks ?? [];
  visit(blocks, root, false);
  // Başlığı ve maddesi olmayan sayfada paragraflar kullanılır.
  if (boxes() === 1) visit(blocks, root, true);
  return flow(items, new Set(items.map(({ id }) => id)), "right");
}
