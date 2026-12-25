import { align, ALIGNS, type Align, type Direction, DIRECTIONS, grid } from "../../board/arrange";
import type { Board } from "../../board/board";
import {
  around,
  type Arrow,
  arrowRoute,
  BOARD,
  type Box,
  type BoxType,
  boxesOf,
  BOXES,
  contains,
  copies,
  type End,
  isArrow,
  isBoard,
  isBox,
  isWritten,
  type Item,
  moved,
  overlaps,
  type Point,
  readItems,
  type Rect,
  restack,
  route,
  type Route,
  routeRect,
  SHAPES,
  type Size,
  SIZES,
  stroke,
  toStoredBoard,
  twins,
  withArrows,
  without,
} from "../../board/model";
import { wrap } from "../../board/png";
import { UnreadableContent } from "../../store/opened";
import { TAG_COLORS, type TagColor } from "../../store/look";
import type { Page } from "../../store/types";
import { check, type Schema, ToolError } from "../schema";
import { type About, livePage, nameOf, openPage, type Outcome, PAGE_ID, tool, type Tools } from "../tool";
import { iconFrom, parentFor } from "./pages";

/** Bir çağrıda çizilen ya da değişen en çok öğe. */
const MOST_ITEMS = 500;
const MOST_ARROWS = 1000;
const MOST_ON_BOARD = 5000;
const FARTHEST = 100_000;
const MOST_READ = 40_000;
const MOST_LINES = 20;

const BOARD_ID = { type: "string", description: "Id of the whiteboard page, from search_notes or list_pages." } as const;
const COLOR = { type: "string", enum: [...TAG_COLORS, "none"] } as const;
const PLACE = { type: "number", minimum: -FARTHEST, maximum: FARTHEST } as const;
const SIDE = { type: "number", minimum: 24, maximum: 10_000 } as const;
const TEXT_SIZE = { type: "string", enum: SIZES, description: "Text size. Default m." } as const;
const NEW_BOARD = {
  title: { type: "string", maxLength: 500, description: "Title of the new board. Leave it out when you give page_id." },
  page_id: { ...BOARD_ID, description: "Existing whiteboard to add to. Leave it out to make a new board." },
  parent_id: { type: "string", description: "For a new board: id of the page to put it in. Default: the top level." },
  icon: { type: "string", description: 'For a new board: an emoji, or an icon name with an optional color such as "board:blue".' },
} as const;

type Color = TagColor | "none";
const colored = (color: Color | undefined) => (color && color !== "none" ? { color } : {});

function within<T>(place: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw error instanceof ToolError ? new ToolError(`${place}: ${error.message}`) : error;
  }
}

/* Yazı ölçüsü */

const FONT: Record<Size, number> = { s: 12, m: 15, l: 23 };
const LINE = 1.4;
// Tahtanın yazı tipindeki harflerin eni, yazı boyuna oranla. Tuval olmayan yerde de aynı sonucu verir.
const NARROW = /[\sıijl.,:;!'|’‘·]/;
const SLIM = /[Ifrt()[\]{}\-/"“”*]/;
const LETTER = /[a-z0-9$€₺?+=<>_–]/;
const letterWidth = (char: string): number => {
  const plain = char.normalize("NFD")[0]!;
  if (NARROW.test(plain)) return 0.27;
  if (SLIM.test(plain)) return 0.41;
  if (/[mwMW@%&…—→]/.test(plain)) return 1.02;
  if (LETTER.test(plain)) return 0.65;
  if (/[A-Z]/.test(plain)) return 0.83;
  return plain.codePointAt(0)! < 0x2000 ? 0.85 : 1.3;
};
const textWidth = (text: string, font: number) => [...text].reduce((sum, char) => sum + letterWidth(char), 0) * font;

const LABEL_HEIGHT = 21;
const labelWidth = (text: string) => textWidth(text, 12.5) + 14;

/** Yazıya kalan en. */
const inner = (type: BoxType, w: number) => (type === "text" ? w - 14 : type === "oval" ? Math.min(w - 48, w * 0.78) : w - 30);
/** Yazının, eni belli bir kutuda istediği boy. */
function heightFor(type: BoxType, text: string, w: number, size: Size = "m"): number {
  const font = FONT[size];
  const high = wrap(text, Math.max(font, inner(type, w)), (part) => textWidth(part, font)).length * font * LINE;
  const wanted = type === "text" ? high + 8 : type === "oval" ? Math.max(high + 24, high * 1.8 + 12) : high + 24;
  return 2 * Math.ceil(wanted / 2);
}
/** Yazıya uygun kutu: kısa yazı tek satır kalır, uzun yazı kabaca altı satıra bölünür. */
function sizeFor(type: BoxType, text: string, size: Size = "m"): { w: number; h: number } {
  const least = type === "text" ? 40 : 140;
  const line = Math.max(...text.split("\n").map((part) => textWidth(part, FONT[size])));
  const scale = FONT[size] / FONT.m;
  const natural = type === "text" ? line + 16 : type === "oval" ? Math.max(line + 50, line / 0.76) : line + 32;
  const widths = [240, 320, 440].map((w) => w * scale);
  const w = 2 * Math.ceil(Math.max(least, Math.min(natural, widths.find((width) => heightFor(type, text, width, size) <= 7 * FONT[size] * LINE + 24) ?? widths[2]!)) / 2);
  return { w, h: Math.max(type === "text" ? 24 : type === "oval" ? 64 : 48, heightFor(type, text, w, size)) };
}
/** Yazı kutudan taşmaz. */
const fitted = (box: Box): Box => (isWritten(box) && box.text ? { ...box, h: box.type === "text" ? heightFor("text", box.text, box.w, box.size) : Math.max(box.h, heightFor(box.type, box.text, box.w, box.size)) } : box);

/* Dizme */

interface Tie {
  from: string;
  to: string;
  label?: string;
}
/** Dizilirken `m` okların gittiği yön, `c` ona dik olan yöndür. */
interface Spot {
  box?: Box;
  m: number;
  c: number;
  /** Yanındakilerle arasında kalan yer hesaplanırken sayılan en; ok yazıları da sığar. */
  room: number;
  layer: number;
  at: number;
  before: Spot[];
  after: Spot[];
}
const LAYER_GAP = 76;
const LONGEST_LANE = 30;
/** Okun, kutunun yan kenarından değil karşı kenarından çıkması için gereken fazlalık. */
const FACING = 8;

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
/** Eğrinin noktaları. */
const along = ({ from, to, a, b }: Route): Point[] =>
  Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    const mix = (key: "x" | "y") => (1 - t) ** 3 * from[key] + 3 * (1 - t) ** 2 * t * a[key] + 3 * (1 - t) * t ** 2 * b[key] + t ** 3 * to[key];
    return { x: mix("x"), y: mix("y") };
  });
/** Çizginin kutuda kalan parçalarının uçları; kutuya değmiyorsa boştur. */
function inside(points: readonly Point[], { x, y, w, h }: Rect): Point[] {
  const found: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    if ((a.x < x && b.x < x) || (a.x > x + w && b.x > x + w) || (a.y < y && b.y < y) || (a.y > y + h && b.y > y + h)) continue;
    let [start, end] = [0, 1];
    for (const [from, by, least, most] of [[a.x, b.x - a.x, x, x + w], [a.y, b.y - a.y, y, y + h]] as const) {
      if (!by) {
        if (from < least || from > most) end = -1;
        continue;
      }
      const [one, other] = [(least - from) / by, (most - from) / by];
      start = Math.max(start, Math.min(one, other));
      end = Math.min(end, Math.max(one, other));
    }
    if (start <= end) found.push(...[start, end].map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })));
  }
  return found;
}
const grown = ({ x, y, w, h }: Rect, by: number): Rect => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by });
const labelRect = ({ middle }: Route, label: string): Rect => ({ x: middle.x - labelWidth(label) / 2, y: middle.y - LABEL_HEIGHT / 2, w: labelWidth(label), h: LABEL_HEIGHT });

/** Sırası belli olanları, istedikleri yere en yakın ve üst üste gelmeyecek biçimde yerleştirir. */
function settle(line: readonly Spot[], wanted: readonly number[], gap: number) {
  const blocks: { sum: number; count: number }[] = [];
  const offsets: number[] = [];
  line.forEach((spot, i) => {
    offsets.push(i ? offsets[i - 1]! + (line[i - 1]!.room + spot.room) / 2 + gap : 0);
    let block = { sum: wanted[i]! - offsets[i]!, count: 1 };
    for (let last = blocks.at(-1); last && last.sum / last.count >= block.sum / block.count; last = blocks.at(-1)) {
      block = { sum: block.sum + last.sum, count: block.count + last.count };
      blocks.pop();
    }
    blocks.push(block);
  });
  let i = 0;
  for (const { sum, count } of blocks) for (let left = count; left > 0; left--, i++) line[i]!.at = sum / count + offsets[i]!;
}

/** Birbirine bağlı kutuları katmanlara dizer; döngüyü kapatan oklar ters çevrilmiş sayılır. */
function layComponent(boxes: readonly Box[], ties: readonly Tie[], across: boolean): Box[] {
  const spots = new Map<string, Spot>();
  for (const box of boxes) {
    const [m, c] = across ? [box.w, box.h] : [box.h, box.w];
    // Okun yazısı okun ortasındadır; yan yana iki kutunun arası iki yazıyı da almalı.
    const labels = across ? [] : ties.flatMap(({ from, to, label }) => (label && (from === box.id || to === box.id) ? [2 * labelWidth(label) + 12] : []));
    spots.set(box.id, { box, m, c, room: Math.max(c, ...labels), layer: 0, at: 0, before: [], after: [] });
  }
  const next = new Map<string, string[]>(boxes.map(({ id }) => [id, []]));
  const entered = new Set<string>();
  for (const { from, to } of ties) {
    next.get(from)!.push(to);
    entered.add(to);
  }
  const state = new Map<string, "open" | "done">();
  const order: string[] = [];
  const turned = new Set<string>();
  const visit = (id: string) => {
    state.set(id, "open");
    for (const to of next.get(id)!) {
      if (state.get(to) === "open") turned.add(`${id}>${to}`);
      else if (!state.has(to)) visit(to);
    }
    state.set(id, "done");
    order.push(id);
  };
  for (const { id } of [...boxes.filter(({ id }) => !entered.has(id)), ...boxes]) if (!state.has(id)) visit(id);
  order.reverse();

  const links = ties.map((tie) => {
    const back = turned.has(`${tie.from}>${tie.to}`);
    return { ...tie, start: spots.get(back ? tie.to : tie.from)!, end: spots.get(back ? tie.from : tie.to)! };
  });
  const [into, out] = [new Map<Spot, Spot[]>(), new Map<Spot, Spot[]>()];
  for (const { start, end } of links) {
    out.set(start, [...(out.get(start) ?? []), end]);
    into.set(end, [...(into.get(end) ?? []), start]);
  }
  for (const id of order) {
    const spot = spots.get(id)!;
    for (const end of out.get(spot) ?? []) end.layer = Math.max(end.layer, spot.layer + 1);
  }
  // Başlangıç kutuları, bağlandıkları kutunun hemen önünde durur.
  for (const spot of spots.values()) if (!into.has(spot) && out.has(spot)) spot.layer = Math.min(...out.get(spot)!.map(({ layer }) => layer)) - 1;

  const layers: Spot[][] = [];
  const add = (spot: Spot) => (layers[spot.layer] ??= []).push(spot);
  for (const id of order) add(spots.get(id)!);
  // Katman atlayan okun geçeceği yer de ayrılır.
  for (const { start, end, label } of links) {
    let last = start;
    const span = end.layer - start.layer;
    for (let layer = start.layer + 1; span <= LONGEST_LANE && layer < end.layer; layer++) {
      const c = label && layer === start.layer + Math.floor(span / 2) ? (across ? LABEL_HEIGHT : labelWidth(label)) : 20;
      const lane: Spot = { m: 0, c, room: c, layer, at: 0, before: [last], after: [] };
      last.after.push(lane);
      add(lane);
      last = lane;
    }
    if (span > LONGEST_LANE) continue;
    last.after.push(end);
    end.before.push(last);
  }

  // Kesişmeyi azaltmak için her katman, komşularının ortalamasına göre sıralanır.
  const small = layers.reduce((sum, line) => sum + line.length, 0) <= 150 && ties.length <= 150;
  const crossings = () => {
    let count = 0;
    for (const line of layers.slice(0, -1)) {
      const place = new Map(layers[line[0]!.layer + 1]!.map((spot, i) => [spot, i]));
      const ends: number[] = [];
      for (const spot of line) {
        const mine = spot.after.map((other) => place.get(other)!);
        for (const end of mine) for (const other of ends) if (other > end) count++;
        ends.push(...mine);
      }
    }
    return count;
  };
  const sort = () => {
    let best = { count: crossings(), order: layers.map((line) => [...line]) };
    for (let sweep = 0; sweep < 12 && best.count; sweep++) {
      const down = sweep % 2 === 0;
      const place = new Map(layers.flatMap((line) => line.map((spot, i) => [spot, i] as const)));
      for (const line of down ? layers : layers.toReversed()) {
        const near = new Map(line.map((spot) => {
          const others = down ? spot.before : spot.after;
          return [spot, others.length ? mean(others.map((other) => place.get(other)!)) : place.get(spot)!];
        }));
        line.sort((a, b) => near.get(a)! - near.get(b)!);
        line.forEach((spot, i) => place.set(spot, i));
      }
      const count = crossings();
      if (count < best.count) best = { count, order: layers.map((line) => [...line]) };
    }
    best.order.forEach((line, i) => (layers[i] = line));
    // Küçük çizimlerde yan yana duranların yer değiştirmesi de denenir.
    for (let pass = 0; small && pass < 6 && best.count; pass++) {
      const start = best.count;
      for (const line of layers) {
        for (let i = 1; i < line.length; i++) {
          const swap = () => ([line[i - 1], line[i]] = [line[i]!, line[i - 1]!]);
          swap();
          const count = crossings();
          if (count < best.count) best.count = count;
          else swap();
        }
      }
      if (best.count === start) break;
    }
  };

  const gap = across ? 28 : 36;
  const spread = () => {
    for (const line of layers) settle(line, line.map(() => 0), gap);
    for (let sweep = 0; sweep < 16; sweep++) {
      const down = sweep % 2 === 0;
      for (const line of down ? layers : layers.toReversed()) {
        settle(line, line.map((spot) => {
          const others = sweep > 11 ? [...spot.before, ...spot.after] : down ? spot.before : spot.after;
          return others.length ? mean(others.map(({ at }) => at)) : spot.at;
        }), gap);
      }
    }
  };

  const thick = layers.map((line) => Math.max(...line.map(({ m }) => m)));
  const real = [...spots.values()];
  const doubles = new Set(ties.map(({ from, to }) => `${from}>${to}`));
  /** Kutuların yeri ve bir okun ya da yazısının üstünden geçtiği kutular. */
  const measure = () => {
    const gaps = thick.map(() => LAYER_GAP);
    for (const { start, end, label } of links) {
      const main = label ? (across ? labelWidth(label) : LABEL_HEIGHT) + 44 : 0;
      if (end.layer === start.layer + 1) gaps[start.layer] = Math.max(gaps[start.layer]!, main);
    }
    for (const { start, end } of links.toSorted((a, b) => a.end.layer - a.start.layer - (b.end.layer - b.start.layer))) {
      let room = -(start.m + end.m) / 2 + (thick[start.layer]! + thick[end.layer]!) / 2;
      for (let layer = start.layer; layer < end.layer; layer++) room += gaps[layer]! + (layer > start.layer ? thick[layer]! : 0);
      gaps[end.layer - 1]! += Math.max(0, Math.abs(start.at - end.at) - (start.c + end.c) / 2 + FACING - room);
    }
    const starts = thick.map(() => 0);
    for (let i = 1; i < thick.length; i++) starts[i] = starts[i - 1]! + thick[i - 1]! + gaps[i - 1]!;
    const placed = new Map(real.map((spot) => {
      const [main, cross] = [Math.round(starts[spot.layer]! + (thick[spot.layer]! - spot.m) / 2), Math.round(spot.at - spot.c / 2)];
      return [spot, { ...spot.box!, ...(across ? { x: main, y: cross } : { x: cross, y: main }) }];
    }));
    const paths: Path[] = [];
    const hits: { key: string; spot: Spot; weight: number; low: number; high: number }[] = [];
    links.forEach(({ from, to, label }, i) => {
      const [one, other] = [spots.get(from)!, spots.get(to)!];
      const path = route(placed.get(one)!, placed.get(other)!, doubles.has(`${to}>${from}`));
      const area = grown(routeRect(path), 8);
      const words = label ? labelRect(path, label) : undefined;
      const points = along(path);
      paths.push({ from, to, points, area, words });
      for (const [spot, box] of placed) {
        const spans: number[] = [];
        // Kutuya yalnız yaklaşan ok, üstünden geçen kadar kötü değildir.
        let weight = 4;
        if (spot !== one && spot !== other && overlaps(area, box)) {
          if (inside(points, box).length) weight = 25;
          spans.push(...inside(points, grown(box, 8)).map((point) => (across ? point.y : point.x)));
        }
        if (words && overlaps(words, box)) {
          weight = 25;
          spans.push(...(across ? [words.y, words.y + words.h] : [words.x, words.x + words.w]));
        }
        if (spans.length) hits.push({ key: `${i}>${spot.box!.id}`, spot, weight, low: Math.min(...spans), high: Math.max(...spans) });
      }
    });
    return { placed, hits, paths };
  };

  const repair = () => {
    let now = measure();
    const hopeless = new Set<string>();
    // Okun altında kalan kutu, katmanındaki komşularıyla birlikte kenara çekilir.
    const most = Math.min(60, 1_500_000 / (boxes.length * ties.length));
    for (let tries = 0; tries < most; tries++) {
      const hit = now.hits.find(({ key }) => !hopeless.has(key));
      if (!hit) break;
      const shifts = [hit.high + 14 - (hit.spot.at - hit.spot.c / 2), hit.low - 14 - (hit.spot.at + hit.spot.c / 2)].sort((a, b) => Math.abs(a) - Math.abs(b));
      const line = layers[hit.spot.layer]!;
      const index = line.indexOf(hit.spot);
      const fixed = shifts.some((shift) => {
        const moving = shift > 0 ? line.slice(index) : line.slice(0, index + 1);
        for (const spot of moving) spot.at += shift;
        const after = measure();
        if (after.hits.length < now.hits.length) {
          now = after;
          return true;
        }
        for (const spot of moving) spot.at -= shift;
        return false;
      });
      if (fixed) hopeless.clear();
      else hopeless.add(hit.key);
    }
    return now;
  };

  const costOf = ({ hits, paths }: ReturnType<typeof measure>) => hits.reduce((sum, { weight }) => sum + weight, 0) + tangle(paths, across);
  /** Kutuları tek tek kaydırıp yer değiştirerek çizimi sadeleştirir; sıralama okların gerçek yolunu bilmez. */
  const polish = (start: ReturnType<typeof measure>) => {
    let now = start;
    let cost = costOf(now);
    let left = Math.min(600, Math.floor(60_000 / (boxes.length + ties.length) ** 1.3));
    const lines = layers.map((line) => line.filter(({ box }) => box));
    const near = new Map(real.map((spot) => [spot, [...(into.get(spot) ?? []), ...(out.get(spot) ?? [])]]));
    /** Kutuyu taşır; önüne gelenleri aynı yöne iter. */
    const push = (line: readonly Spot[], index: number, to: number) => {
      const step = to > line[index]!.at ? 1 : -1;
      line[index]!.at = to;
      for (let i = index + step; line[i]; i += step) {
        const least = line[i - step]!.at + step * ((line[i - step]!.room + line[i]!.room) / 2 + gap);
        if ((line[i]!.at - least) * step >= 0) break;
        line[i]!.at = least;
      }
    };
    for (let better = true; better && left > 0; ) {
      better = false;
      for (const line of lines) {
        for (let index = 0; index < line.length; index++) {
          const { at } = line[index]!;
          const moves: (() => void)[] = [...new Set([...near.get(line[index]!)!.map((other) => other.at), at - 60, at + 60, at - 150, at + 150, ...(now.hits.length ? [at - 300, at + 300] : [])])].filter((to) => Math.abs(to - at) > 0.5).map((to) => () => push(line, index, to));
          if (line[index + 1]) {
            moves.push(() => {
              const [one, other] = [line[index]!, line[index + 1]!];
              const [low, high] = [one.at - one.room / 2, other.at + other.room / 2];
              [line[index], line[index + 1]] = [other, one];
              other.at = low + other.room / 2;
              one.at = high - one.room / 2;
            });
          }
          for (const move of moves) {
            if (left-- <= 0) return now;
            const old = line.map((spot) => [spot, spot.at] as const);
            move();
            const after = measure();
            const price = costOf(after);
            if (price < cost - 0.02) {
              [now, cost, better] = [after, price, true];
              break;
            }
            old.forEach(([spot, was], i) => {
              line[i] = spot;
              spot.at = was;
            });
          }
        }
      }
    }
    return now;
  };

  sort();
  const sorted = layers.map((line) => [...line]);
  const lane = ({ box }: Spot) => Number(!box);
  // Uzun okların kenardan mı ortadan mı geçeceği baştan bilinmez; üçü de denenip en temizi seçilir.
  const orders = small ? [sorted, sorted.map((line) => line.toSorted((a, b) => lane(b) - lane(a))), sorted.map((line) => line.toSorted((a, b) => lane(a) - lane(b)))] : [sorted];
  const tried = orders.map((order) => {
    order.forEach((line, i) => (layers[i] = [...line]));
    spread();
    const done = small ? polish(repair()) : repair();
    return { boxes: [...done.placed.values()], cost: small ? costOf(done) : 0 };
  });
  return tried.reduce((best, each) => (each.cost < best.cost ? each : best)).boxes;
}

interface Path {
  from: string;
  to: string;
  points: readonly Point[];
  area: Rect;
  /** Yazısının kapladığı yer. */
  words: Rect | undefined;
}
/** Çizimin karışıklığı: kesişen oklar, okun üstünden geçtiği yazılar ve eğrilik. */
function tangle(paths: readonly Path[], across: boolean): number {
  const turn = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const cross = (one: readonly Point[], other: readonly Point[]) =>
    one.some((a, i) => {
      const b = one[i + 1];
      return b && other.some((c, j) => {
        const d = other[j + 1];
        return d && turn(a, b, c) !== turn(a, b, d) && turn(c, d, a) !== turn(c, d, b);
      });
    });
  const rough = paths.map(({ points }) => points.filter((_, i) => i % 3 === 0));
  let sum = 0;
  paths.forEach((one, i) => {
    const [start, end] = [one.points[0]!, one.points.at(-1)!];
    sum += Math.abs(across ? start.y - end.y : start.x - end.x) / 200;
    paths.forEach((other, j) => {
      if (i === j || !overlaps(one.area, other.area)) return;
      if (one.words && inside(other.points, one.words).length) sum += 3;
      if (j > i && !meet(one, other) && cross(rough[i]!, rough[j]!)) sum += 1;
    });
  });
  return sum;
}
/** Ortak kutusu olan oklar orada zaten buluşur. */
const meet = (a: Path, b: Path) => [a.from, a.to].some((id) => id === b.from || id === b.to);

/** Ayrı parçaları, kareye yakın bir alana sıra sıra koyar. */
function shelve(parts: readonly (readonly Item[])[], widest: number, gap: number): Item[] {
  let [x, y, high] = [0, 0, 0];
  return parts.flatMap((part) => {
    const area = around(part.filter(isBox))!;
    if (x && x + area.w > widest) [x, y, high] = [0, y + high + gap, 0];
    const by = { x: x - area.x, y: y - area.y };
    x += area.w + gap;
    high = Math.max(high, area.h);
    return moved(part, new Set(part.map(({ id }) => id)), by);
  });
}

/** Kutuları oklara göre dizer; birbirine bağlı olmayanlar ayrı ayrı dizilir. */
function layered(boxes: readonly Box[], ties: readonly Tie[], across: boolean): Box[] {
  const near = new Map<string, string[]>(boxes.map(({ id }) => [id, []]));
  for (const { from, to } of ties) {
    near.get(from)!.push(to);
    near.get(to)!.push(from);
  }
  const seen = new Set<string>();
  const parts: Box[][] = [];
  for (const { id } of boxes) {
    if (seen.has(id)) continue;
    const reached = new Set([id]);
    for (const each of reached) for (const other of near.get(each)!) reached.add(other);
    for (const each of reached) seen.add(each);
    parts.push(layComponent(boxes.filter((box) => reached.has(box.id)), ties.filter(({ from }) => reached.has(from)), across));
  }
  parts.sort((a, b) => Number(a.length === 1) - Number(b.length === 1));
  const areas = parts.map((part) => around(part)!);
  const widest = Math.max(...areas.map(({ w }) => w), Math.sqrt(areas.reduce((sum, { w, h }) => sum + (w + 56) * (h + 56), 0)) * 1.4);
  return shelve(parts, widest, 56).filter(isBox);
}

/** `left` ve `up`, `right` ile `down`ın aynadaki hâlidir. */
function arranged(items: readonly Item[], chosen: ReadonlySet<string>, direction: Direction): Item[] {
  const boxes = items.filter((item): item is Box => isBox(item) && chosen.has(item.id));
  const area = around(boxes);
  if (!area) return [...items];
  const seen = new Set<string>();
  const ties = items.flatMap((item): Tie[] => {
    if (!isArrow(item) || !("item" in item.from) || !("item" in item.to)) return [];
    const [from, to] = [item.from.item, item.to.item];
    const key = `${from}>${to}`;
    if (from === to || !chosen.has(from) || !chosen.has(to) || seen.has(key)) return [];
    seen.add(key);
    return [{ from, to, label: item.text }];
  });
  const across = direction === "right" || direction === "left";
  const back = direction === "left" || direction === "up";
  const placed = layered(boxes, ties, across).map((box) => (!back ? box : across ? { ...box, x: -box.x - box.w } : { ...box, y: -box.y - box.h }));
  const now = around(placed)!;
  const places = new Map(placed.map(({ id, x, y }) => [id, { x: Math.round(x - now.x + area.x), y: Math.round(y - now.y + area.y) }]));
  return items.map((item) => (isBox(item) && places.has(item.id) ? { ...item, ...places.get(item.id)! } : item));
}

/* Taslaktan çizim */

const OUTLINE_SHAPES = ["rect", "oval", "note"] as const;
type Shape = (typeof OUTLINE_SHAPES)[number];
const LAYOUTS = ["mind_map", "right", "down"] as const;
interface TreeNode {
  text: string;
  color?: Color;
  shape?: Shape;
  children?: TreeNode[];
}
interface FlowNode {
  key: string;
  text: string;
  color?: Color;
  shape?: Shape;
}
interface Outline {
  title?: string;
  page_id?: string;
  parent_id?: string;
  icon?: string;
  tree?: TreeNode;
  nodes?: FlowNode[];
  edges?: { from: string; to: string; label?: string; color?: Color }[];
  columns?: { title: string; color?: Color; cards?: { text: string; color?: Color }[] }[];
  layout?: (typeof LAYOUTS)[number];
}
const WORDS = { type: "string", maxLength: 1000 } as const;
const SHAPE = { type: "string", enum: OUTLINE_SHAPES, description: "Default rect." } as const;
const TREE = {
  type: "object",
  properties: { text: WORDS, color: COLOR, shape: SHAPE, children: { type: "array", maxItems: MOST_ITEMS, items: { description: "A node of the same form: { text, color?, shape?, children? }." } } },
  required: ["text"],
} as const satisfies Schema;

const PALETTE: readonly TagColor[] = ["teal", "blue", "purple", "amber", "pink", "green", "orange", "red"];

function newBox(type: BoxType, text: string, color: Color | undefined): Box {
  const words = text.trim();
  if (!words) throw new ToolError("text is empty.");
  return { id: crypto.randomUUID(), type, x: 0, y: 0, ...sizeFor(type, words), text: words, ...colored(color) };
}
const arrowOf = (from: string, to: string, more: Pick<Arrow, "text" | "color"> = {}): Arrow => ({ id: crypto.randomUUID(), type: "arrow", from: { item: from }, to: { item: to }, ...more });

interface Branch {
  box: Box;
  kids: Branch[];
}
/** Dalları düzgün aralıklarla dizer; kök `0` çizgisinin ortasında kalır. */
function tidy(root: Branch, across: boolean) {
  const levels: Branch[][] = [[root]];
  for (const level of levels) {
    const below = level.flatMap(({ kids }) => kids);
    if (below.length) levels.push(below);
  }
  // Aynı düzeydeki kutular aynı enden (aşağı dizerken aynı boydan) olur.
  for (const level of levels.slice(1)) {
    const most = Math.max(...level.map(({ box }) => (across ? box.w : box.h)));
    for (const { box } of level) Object.assign(box, across ? { w: most, h: Math.max(48, heightFor(box.type, box.text!, most)) } : { h: most });
  }
  const cross = ({ box }: Branch) => (across ? box.h : box.w);
  const spans = new Map<Branch, number>();
  const between = (level: number) => (level === 0 ? 34 : 20);
  const below = ({ kids }: Branch, level: number) => kids.reduce((sum, kid) => sum + spans.get(kid)! + between(level), -between(level));
  levels.toReversed().forEach((line, i) => {
    for (const branch of line) spans.set(branch, Math.max(cross(branch), branch.kids.length ? below(branch, levels.length - 1 - i) : 0));
  });
  const centers = new Map<Branch, number>([[root, 0]]);
  levels.forEach((line, level) => {
    for (const branch of line) {
      let at = centers.get(branch)! - below(branch, level) / 2;
      for (const kid of branch.kids) {
        centers.set(kid, at + spans.get(kid)! / 2);
        at += spans.get(kid)! + between(level);
      }
    }
  });
  let main = 0;
  levels.forEach((line) => {
    for (const branch of line) Object.assign(branch.box, across ? { x: main, y: Math.round(centers.get(branch)! - branch.box.h / 2) } : { x: Math.round(centers.get(branch)! - branch.box.w / 2), y: main });
    // Ok hep karşı kenara varsın diye, geniş yelpazede düzeylerin arası da açılır.
    const needed = line.flatMap((branch) => branch.kids.map((kid) => Math.abs(centers.get(kid)! - centers.get(branch)!) - (cross(kid) + cross(branch)) / 2 + FACING));
    main += (across ? line[0]!.box.w : line[0]!.box.h) + Math.ceil(Math.max(across ? 72 : 60, ...needed));
  });
}

function drawTree(given: TreeNode, layout: (typeof LAYOUTS)[number]): Item[] {
  let count = 0;
  const arrows: Arrow[] = [];
  const boxes: Box[] = [];
  const grow = (node: TreeNode, at: string, level: number, inherited: Color | undefined): Branch => {
    check(node, TREE, at);
    if (++count > MOST_ITEMS) throw new ToolError(`At most ${MOST_ITEMS} nodes at once. Draw the rest with another call.`);
    if (level > 60) throw new ToolError("The tree is more than 60 levels deep.");
    const color = node.color ?? inherited;
    const box = within(at, () => newBox(node.shape ?? (level === 0 && layout === "mind_map" ? "oval" : "rect"), node.text, color));
    boxes.push(box);
    const kids = (node.children ?? []).map((child, i) => {
      const kid = grow(child, `${at}.children[${i}]`, level + 1, level === 0 ? PALETTE[i % PALETTE.length] : color);
      arrows.push(arrowOf(box.id, kid.box.id, { color: kid.box.color }));
      return kid;
    });
    return { box, kids };
  };
  const root = grow(given, "tree", 0, "green");
  if (layout !== "mind_map") tidy(root, layout === "right");
  else {
    // Dallar iki yana, yaprak sayıları denk olacak biçimde bölünür.
    const leaves = ({ kids }: Branch): number => kids.reduce((sum, kid) => sum + leaves(kid), 0) || 1;
    const half = leaves(root) / 2;
    let sum = 0;
    const right: Branch[] = [];
    for (const kid of root.kids) {
      if (right.length && sum + leaves(kid) / 2 > half) break;
      sum += leaves(kid);
      right.push(kid);
    }
    const left = { box: { ...root.box }, kids: root.kids.slice(right.length) };
    tidy({ box: root.box, kids: right }, true);
    tidy(left, true);
    const mirror = ({ box, kids }: Branch) => {
      box.x = root.box.w - box.x - box.w;
      kids.forEach(mirror);
    };
    left.kids.forEach(mirror);
  }
  return [...arrows.map(tidyArrow), ...boxes];
}
const tidyArrow = ({ text, color, ...arrow }: Arrow): Arrow => ({ ...arrow, ...(text && { text }), ...(color && { color }) });

function drawFlow(nodes: readonly FlowNode[], edges: NonNullable<Outline["edges"]>, across: boolean): Item[] {
  const byKey = new Map<string, Box>();
  const merged = new Map<string, { from: string; to: string; label?: string; color?: Color }>();
  const keys = new Set(nodes.map(({ key }) => key));
  edges.forEach(({ from, to, label, color }, i) => {
    const unknown = [from, to].find((key) => !keys.has(key));
    if (unknown !== undefined) throw new ToolError(`edges[${i}]: there is no node with key "${unknown}". Keys: ${[...keys].slice(0, 30).join(", ")}.`);
    if (from === to) throw new ToolError(`edges[${i}]: an arrow cannot go from "${from}" to itself. Say it in the text of the node instead.`);
    const old = merged.get(`${from}>${to}`);
    const words = [old?.label, label?.trim()].filter(Boolean).join(" / ");
    merged.set(`${from}>${to}`, { from, to, color: old?.color ?? color, ...(words && { label: words }) });
  });
  if (!across) {
    // Aşağı inen karşılıklı iki okun yazıları üst üste binerdi; ikisi tek yazıda toplanır.
    for (const edge of merged.values()) {
      const other = merged.get(`${edge.to}>${edge.from}`);
      if (!edge.label || !other?.label) continue;
      edge.label = `${edge.label} ⇄ ${other.label}`;
      delete other.label;
    }
  }
  const list = [...merged.values()];
  nodes.forEach(({ key, text, color, shape = "rect" }, i) =>
    within(`nodes[${i}]`, () => {
      if (byKey.has(key)) throw new ToolError(`the key "${key}" is used twice.`);
      // Rengi verilmeyenlerde başlangıç yeşil, yol ayrımı sarı, son mavi olur.
      const out = list.filter(({ from }) => from === key).length;
      const into = list.some(({ to }) => to === key);
      const own: Color | undefined = !into && out ? "green" : out > 1 ? "amber" : into && !out ? "blue" : undefined;
      byKey.set(key, newBox(shape, text, color ?? own));
    }),
  );
  const ties = list.map(({ from, to, label }) => ({ from: byKey.get(from)!.id, to: byKey.get(to)!.id, label }));
  const arrows = list.map(({ label, color }, i) => tidyArrow(arrowOf(ties[i]!.from, ties[i]!.to, { text: label, ...colored(color) })));
  return [...arrows, ...layered([...byKey.values()], ties, across)];
}

const CARD = 240;
function drawColumns(columns: NonNullable<Outline["columns"]>): Item[] {
  if (columns.reduce((sum, { cards = [] }) => sum + 1 + cards.length, 0) > MOST_ITEMS) throw new ToolError(`At most ${MOST_ITEMS} titles and cards at once. Draw the rest with another call.`);
  const parts = columns.map(({ title, color, cards = [] }, i) =>
    within(`columns[${i}]`, () => {
      const own = color ?? PALETTE[i % PALETTE.length];
      let y = 0;
      return [{ text: title, color: own }, ...cards].map((card, at) => {
        const box = within(at ? `cards[${at - 1}]` : "title", () => newBox(at ? "note" : "rect", card.text, card.color ?? own));
        const h = Math.max(at ? 64 : 48, heightFor(box.type, box.text!, CARD));
        const placed = { ...box, y, w: CARD, h };
        y += h + (at ? 14 : 18);
        return placed;
      });
    }),
  );
  return shelve(parts, 8 * (CARD + 40), 40);
}

function drawOutline({ tree, nodes, edges, columns, layout }: Outline): Item[] {
  if ([tree, nodes, columns].filter(Boolean).length !== 1) throw new ToolError("Give exactly one of: tree, nodes (with edges), columns.");
  if (edges && !nodes) throw new ToolError("edges need nodes.");
  if (layout === "mind_map" && !tree) throw new ToolError("mind_map is only for tree. Use right or down.");
  if (tree) return drawTree(tree, layout ?? "mind_map");
  return nodes ? drawFlow(nodes, edges ?? [], layout !== "down") : drawColumns(columns!);
}

/* Tahta sayfası */

export const boardPage = (tools: Tools, id: string, open: (tools: Tools, id: string) => Page): Page => {
  const page = open(tools, id);
  if (page.kind !== BOARD) throw new ToolError(`"${page.title}" is a ${page.kind}, not a whiteboard. Use draw_outline or draw_board without page_id to make one.`);
  return page;
};

async function boardOf({ boards }: Tools, page: Page): Promise<Board> {
  try {
    return await boards.get(page.id);
  } catch (error) {
    if (error instanceof UnreadableContent) throw new ToolError(`"${page.title}" cannot be read by this version of Mindfern. Tell the user.`);
    throw error;
  }
}

const KNOWN: ReadonlySet<unknown> = new Set([...BOXES, "arrow"]);
const normal = (items: readonly Item[]) => JSON.stringify(readItems(items));

/** Tahtayı tek adımda değiştirir. Önceki hâl geçmişe eklenir; sonradan değişen tahtada geri alma bir şey yapmaz. */
export async function changeBoard(tools: Tools, id: string, work: (items: readonly Item[]) => readonly Item[]): Promise<{ page: Page; undo: () => Promise<boolean> }> {
  const { space } = tools;
  const make = async () => {
    const page = boardPage(tools, id, openPage);
    const board = await boardOf(tools, page);
    const before = board.start;
    const after = work(before);
    if (after.length > MOST_ON_BOARD) throw new ToolError(`A board can hold at most ${MOST_ON_BOARD} items. Use another board.`);
    if (after.some((item) => isBox(item) && [item.x, item.y, item.w, item.h].some((value) => !Number.isFinite(value) || Math.abs(value) > 2 * FARTHEST))) throw new ToolError(`Items must stay between ${-FARTHEST} and ${FARTHEST}.`);
    if (normal(after) === normal(before)) throw new ToolError("Nothing changed.");
    return { page, board, before, after };
  };
  await make();
  const stored = await space.content(id);
  // Daha yeni bir sürümün öğeleri okunurken atlanır; yazılırsa kaybolurlardı.
  if (isBoard(stored) && Array.isArray(stored.items) && (stored.items as unknown[]).some((item) => typeof item === "object" && item !== null && "type" in item && !KNOWN.has(item.type)))
    throw new ToolError("This board holds items that this version of Mindfern does not know, and changing it would lose them. Make a new board instead, or tell the user to update Mindfern.");
  if (stored !== null) await space.keepVersion(id);
  const { page, board, before, after } = await make();
  board.change(after);
  // Kilit, beklerken konmuş olabilir; `make` onu yeniden denetler.
  const done = normal(after);
  return {
    page,
    undo: async () => {
      if (!space.isLive(id) || space.page(id)!.locked) return false;
      const now = await tools.boards.get(id);
      if (normal(now.start) !== done) return false;
      now.change(before);
      return true;
    },
  };
}

interface Where {
  title?: string;
  page_id?: string;
  parent_id?: string;
  icon?: string;
}
function checkWhere(tools: Tools, { title, page_id, parent_id, icon }: Where): Page | undefined {
  if (page_id !== undefined) {
    if (title !== undefined || parent_id !== undefined || icon !== undefined) throw new ToolError("title, parent_id and icon are only for a new board. Leave them out, or leave out page_id.");
    return boardPage(tools, page_id, openPage);
  }
  if (title === undefined) throw new ToolError("Give title for a new board, or page_id to add to an existing one.");
  parentFor(tools, parent_id);
  if (icon) iconFrom(icon);
  return undefined;
}
function aboutDrawing(tools: Tools, where: Where, lines: readonly string[]): About {
  const { t, space } = tools;
  const page = checkWhere(tools, where);
  const parent = page ? null : parentFor(tools, where.parent_id);
  const title = page ? t("did.boardAdd", { page: nameOf(tools, page) }) : t(parent ? "did.boardIn" : "did.board", { page: where.title || t("page.untitled"), parent: nameOf(tools, parent ? space.page(parent) : undefined) });
  return { title, detail: brief(tools, lines) };
}

/** Yeni tahtayı açar ya da var olana ekler. */
async function putDrawing(tools: Tools, where: Where, make: (old: readonly Item[]) => readonly Item[]): Promise<Outcome & { page: string }> {
  const { space, commands } = tools;
  if (checkWhere(tools, where)) {
    const { page, undo } = await changeBoard(tools, boardPage(tools, where.page_id!, openPage).id, (old) => [...old, ...make(old)]);
    return { text: `Added to the board "${page.title}" (id: ${page.id}).`, page: page.id, undo };
  }
  const items = make([]);
  const { title = "", parent_id, icon } = where;
  const id = commands.createPage({ title, parent: parentFor(tools, parent_id), kind: BOARD, icon: icon ? iconFrom(icon) : { name: "board", color: "orange" } });
  space.putContent(id, toStoredBoard(items));
  const undo = async () => {
    if (!space.isLive(id) || space.children(id).length) return false;
    const now = await space.content(id);
    if (!isBoard(now) || normal(now.items) !== normal(items)) return false;
    commands.trashPage(id);
    return true;
  };
  return { text: `Created the board "${title}" (id: ${id}).`, page: id, undo };
}

const oneLine = (text: string, most = 200) => {
  const line = text.replace(/\s*\n\s*/g, " ").trim();
  return line.length > most ? `${line.slice(0, most)}…` : line;
};
function brief({ t }: Tools, lines: readonly string[]): string | undefined {
  const shown = lines.slice(0, MOST_LINES).map((line) => oneLine(line));
  if (lines.length > shown.length) shown.push(t("did.more", { count: String(lines.length - shown.length) }));
  return shown.join("\n") || undefined;
}
/** Çizilecek yazılar, sonra yazılı oklar. */
function textsOf(items: readonly Item[]): string[] {
  const boxes = boxesOf(items);
  const name = (end: End) => ("item" in end && boxes.get(end.item)?.text) || "…";
  return [
    ...items.flatMap((item) => (isBox(item) && item.text ? [`• ${item.text}`] : [])),
    ...items.flatMap((item) => (isArrow(item) && item.text ? [`${oneLine(name(item.from), 60)} → ${oneLine(name(item.to), 60)}: ${item.text}`] : [])),
  ];
}

/* Yerleri verilen öğeler */

const KINDS = [...SHAPES, "text", "page", "arrow", "pen"] as const;
interface Drawn {
  key?: string;
  type: (typeof KINDS)[number];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  text?: string;
  color?: Color;
  size?: Size;
  page_id?: string;
  from?: unknown;
  to?: unknown;
  points?: number[][];
}
const POINT = { type: "object", properties: { x: PLACE, y: PLACE }, required: ["x", "y"] } as const satisfies Schema;

function endFrom(given: unknown, what: string, find: (name: string) => string | undefined): End {
  if (typeof given === "string") {
    const item = find(given);
    if (item === undefined) throw new ToolError(`${what}: there is no box with key or id "${given}". Use read_board for the ids; arrows cannot be attached to arrows.`);
    return { item };
  }
  if (typeof given !== "object") throw new ToolError(`An arrow needs ${what}: the key or id of a box, or a point such as {"x": 0, "y": 0}.`);
  check(given, POINT, what);
  const { x, y } = given as Point;
  return { x, y };
}
const apart = (from: End, to: End) => {
  if ("item" in from && "item" in to && from.item === to.item) throw new ToolError("An arrow cannot start and end at the same box.");
};

/** Verilen öğeleri tahtanın öğelerine çevirir. `old` yoksa var olan öğelere bağlanan oklar denetlenmez. */
function drawItems(tools: Tools, given: readonly Drawn[], old: readonly Item[] | undefined): { items: Item[]; keys: Map<string, string> } {
  const keys = new Map<string, string>();
  const used = new Set<string>();
  const boxes = new Set(old?.filter(isBox).map(({ id }) => id));
  const find = (name: string) => keys.get(name) ?? (!old || boxes.has(name) ? name : undefined);
  const made = given.map((item, i) =>
    within(`items[${i}]`, (): Item | undefined => {
      const { key, type, x, y, w, h, text: raw = "", size, page_id, points } = item;
      let drawn: Box | undefined;
      const look = { ...colored(item.color), ...(size && size !== "m" && { size }) };
      if (type !== "arrow" && type !== "pen") {
        if (x === undefined || y === undefined) throw new ToolError("x and y are required.");
        if (type === "page") {
          if (page_id === undefined) throw new ToolError("a page card needs page_id.");
          drawn = { id: crypto.randomUUID(), type, x, y, w: w ?? 220, h: h ?? 56, page: livePage(tools, page_id).id, ...colored(item.color) };
        } else {
          const text = raw.trim();
          if (type === "text" && !text) throw new ToolError("text is empty.");
          const own = text ? sizeFor(type, text, size) : { w: 180, h: 90 };
          drawn = fitted({ id: crypto.randomUUID(), type, x, y, w: w ?? own.w, h: h ?? (w === undefined ? own.h : 48), ...(text && { text }), ...look });
        }
      } else if (type === "pen") {
        if (!points || points.length < 2) throw new ToolError("a pen line needs at least two points.");
        drawn = stroke(points.map(([left = Number.NaN, top = Number.NaN, ...rest], at) => {
          if (rest.length || Number.isNaN(left) || Number.isNaN(top)) throw new ToolError(`points[${at}] must be [x, y].`);
          return { x: left, y: top };
        }), colored(item.color));
      }
      if (type !== "page" && page_id !== undefined) throw new ToolError("page_id is only for page cards.");
      if ((type === "page" || type === "pen") && raw) throw new ToolError(`a ${type} item has no text. Put a text item next to it.`);
      if (key !== undefined) {
        if (used.has(key)) throw new ToolError(`the key "${key}" is used twice.`);
        used.add(key);
        if (drawn) keys.set(key, drawn.id);
      }
      return drawn;
    }),
  );
  const items = given.map((item, i) => made[i] ?? within(`items[${i}]`, () => {
    const [from, to] = [endFrom(item.from, "from", find), endFrom(item.to, "to", find)];
    apart(from, to);
    return tidyArrow({ id: crypto.randomUUID(), type: "arrow", from, to, text: item.text?.trim(), ...colored(item.color) });
  }));
  given.forEach(({ key }, i) => key !== undefined && keys.set(key, items[i]!.id));
  return { items, keys };
}

/** Birbirinin üstüne binen, ama biri öbürünün içinde olmayan kutular. */
function clashes(fresh: readonly Item[], all: readonly Item[]): string {
  const found: string[] = [];
  const name = (box: Box) => (box.text ? `"${oneLine(box.text, 30)}"` : box.id);
  const holds = (b: Rect, a: Rect) => contains(b, a) && contains(b, { x: a.x + a.w, y: a.y + a.h });
  const boxes = all.filter((item): item is Box => isBox(item) && item.type !== "draw");
  const news = new Set(fresh.map(({ id }) => id));
  boxes.forEach((box, i) => {
    if (!news.has(box.id)) return;
    boxes.forEach((other, j) => {
      if ((news.has(other.id) && j <= i) || !overlaps(box, other) || holds(box, other) || holds(other, box)) return;
      found.push(`${name(box)} and ${name(other)}`);
    });
  });
  return found.length ? `\nThese overlap: ${found.slice(0, 10).join("; ")}${found.length > 10 ? ` and ${found.length - 10} more pairs` : ""}. If that is not intended, move them with edit_board.` : "";
}

/* Var olan öğeleri değiştirme */

const OPS = ["change", "move", "delete", "duplicate", "front", "back", "arrange"] as const;
const WAYS = [...DIRECTIONS, "grid", ...ALIGNS.map((name) => `align_${name}` as const)] as const;
interface Edit {
  op: (typeof OPS)[number];
  ids?: string[];
  text?: string;
  color?: Color;
  size?: Size;
  shape?: "note" | "rect" | "oval" | "text";
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  from?: unknown;
  to?: unknown;
  dx?: number;
  dy?: number;
  how?: string;
}
const CHANGES = ["text", "color", "size", "shape", "x", "y", "w", "h", "from", "to"] as const;

/** Tahta okunmadan da yanlış olduğu belli olan işler. */
function precheck({ op, ids, text, how, dx, dy, ...edit }: Edit) {
  if (op !== "arrange" && !ids?.length) throw new ToolError(`${op} needs ids.`);
  if (op === "change") {
    if (text === undefined && !CHANGES.some((key) => key !== "text" && edit[key as keyof typeof edit] !== undefined)) throw new ToolError(`change needs at least one of: ${CHANGES.join(", ")}.`);
    if (ids!.length > 1 && (text !== undefined || edit.from !== undefined || edit.to !== undefined)) throw new ToolError("text, from and to can be changed for one id at a time.");
  }
  if (op === "move" && dx === undefined && dy === undefined) throw new ToolError("move needs dx or dy.");
  if (op === "arrange" && how === undefined) throw new ToolError(`arrange needs how: ${WAYS.join(", ")}.`);
}

function changed(item: Item, { text, color, size, shape, x, y, w, h, from, to }: Edit, find: (name: string) => string | undefined): Item {
  const kind = item.type === "draw" ? "pen" : item.type;
  const refuse = (what: string) => {
    throw new ToolError(`${what} cannot be changed on this item (${item.id}); its kind is ${kind}.`);
  };
  const { color: oldColor, ...plain } = item;
  let next = (color === undefined ? item : { ...plain, ...colored(color) }) as Item;
  if (text !== undefined) {
    if (!isArrow(next) && !isWritten(next)) refuse("text");
    const { text: _, ...rest } = next;
    if (next.type === "text" && !text.trim()) throw new ToolError("a text item cannot be empty. Delete it instead.");
    next = { ...rest, ...(text.trim() && { text: text.trim() }) } as Item;
  }
  if (isArrow(next)) {
    if ([size, shape, x, y, w, h].some((value) => value !== undefined)) refuse("size, shape and position");
    const arrow = { ...next, ...(from !== undefined && { from: endFrom(from, "from", find) }), ...(to !== undefined && { to: endFrom(to, "to", find) }) };
    apart(arrow.from, arrow.to);
    return arrow;
  }
  if (from !== undefined || to !== undefined) refuse("from and to");
  if (size !== undefined || shape !== undefined) {
    if (!isWritten(next)) refuse("size and shape");
    const { size: old = "m", ...rest } = next;
    const wanted = size ?? old;
    next = { ...rest, type: shape ?? next.type, ...(wanted !== "m" && { size: wanted }) };
  }
  next = { ...next, x: x ?? next.x, y: y ?? next.y, w: w ?? next.w, h: h ?? next.h };
  return [text, size, shape, w, h].some((value) => value !== undefined) ? fitted(next) : next;
}

/** İşi yapar; çoğaltılanların yeni kimliklerini `fresh` içine yazar. */
function apply(items: readonly Item[], edit: Edit, fresh?: Map<string, string>): readonly Item[] {
  precheck(edit);
  const known = new Map(items.map((item) => [item.id, item]));
  const ids = new Set(edit.ids ?? known.keys());
  const missing = [...ids].filter((id) => !known.has(id));
  if (missing.length) throw new ToolError(`There is no item with id "${missing[0]}" on this board. Use read_board for the ids.`);
  const by = { x: edit.dx ?? 0, y: edit.dy ?? 0 };
  switch (edit.op) {
    case "change": {
      const find = (name: string) => (known.has(name) && isBox(known.get(name)!) ? name : undefined);
      return items.map((item) => (ids.has(item.id) ? changed(item, edit, find) : item));
    }
    case "move":
      return moved(items, ids, by);
    case "delete":
      return without(items, ids);
    case "duplicate": {
      const chosen = withArrows(items, ids);
      const made = copies(chosen, edit.dx === undefined && edit.dy === undefined ? { x: 24, y: 24 } : by);
      chosen.forEach(({ id }, i) => fresh?.set(id, made[i]!.id));
      return [...items, ...made];
    }
    case "front":
    case "back":
      return restack(items, ids, edit.op === "front");
    case "arrange": {
      const how = edit.how!;
      if (how === "grid") return grid(items, ids);
      if (how.startsWith("align_")) return align(items, ids, how.slice(6) as Align);
      if ([...ids].filter((id) => isBox(known.get(id)!)).length > MOST_ITEMS) throw new ToolError(`At most ${MOST_ITEMS} boxes can be arranged by arrows at once. Give ids.`);
      return arranged(items, ids, how as Direction);
    }
  }
}
const applyAll = (items: readonly Item[], edits: readonly Edit[], fresh?: Map<string, string>) => edits.reduce((now, edit, i) => within(`edits[${i}]`, () => apply(now, edit, fresh)), items);

const DID = { change: "did.boardChange", move: "did.boardMove", delete: "did.boardDelete", duplicate: "did.boardCopy", front: "did.boardFront", back: "did.boardBack", arrange: "did.boardArrange" } as const;
function editLine({ t }: Tools, edit: Edit, items: readonly Item[] | undefined): string {
  const { op, ids } = edit;
  const names = ids && items ? items.flatMap((item) => (ids.includes(item.id) && item.text ? [`“${oneLine(item.text, 40)}”`] : [])) : [];
  const count = ids ? t("did.boardItems", { count: String(ids.length) }) : t("did.boardAll");
  const line = `${t(DID[op])}: ${count}${names.length ? ` (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""})` : ""}`;
  return edit.text === undefined ? line : `${line} → “${oneLine(edit.text, 120)}”`;
}

const spotText = ({ x, y }: Point) => `(${Math.round(x)}, ${Math.round(y)})`;
function itemLine(tools: Tools, item: Item): string {
  const text = item.text ? ` ${JSON.stringify(item.text.length > 1000 ? `${item.text.slice(0, 1000)}…` : item.text)}` : "";
  const color = item.color ? ` ${item.color}` : "";
  if (isArrow(item)) {
    const end = (value: End) => ("item" in value ? value.item : spotText(value));
    return `- ${item.id} arrow${text}${color} from ${end(item.from)} to ${end(item.to)}`;
  }
  const page = item.type === "page" ? tools.space.page(item.page!) : undefined;
  const more = item.type === "page" ? ` ${page?.trashed_at === null ? `"${nameOf(tools, page)}" (page id: ${page.id})` : "(the page is gone)"}` : "";
  return `- ${item.id} ${item.type === "draw" ? "pen" : item.type}${text}${more}${color}${item.size ? ` size ${item.size}` : ""} at ${spotText(item)}, ${Math.round(item.w)}x${Math.round(item.h)}`;
}

/** Çizimin kapladığı yer ve kutuların üstünden geçen oklar. */
function report(items: readonly Item[]): string {
  const boxes = boxesOf(items);
  const area = around([...boxes.values()])!;
  const double = twins(items);
  const crossing = items.filter((item) => {
    if (!isArrow(item) || !("item" in item.from) || !("item" in item.to)) return false;
    const [from, to] = [item.from.item, item.to.item];
    const path = along(arrowRoute(item, boxes, double.has(item.id)));
    return [...boxes.values()].some((box) => box.id !== from && box.id !== to && inside(path, box).length > 0);
  }).length;
  return `${boxes.size} boxes and ${items.length - boxes.size} arrows, ${Math.round(area.w)}x${Math.round(area.h)} at ${spotText(area)}.${crossing ? ` Arrows passing behind a box: ${crossing}; fewer arrows or the other layout may look cleaner.` : ""} Use read_board for the ids.`;
}

const OUTLINE_GAP = 120;

export const boardTools = [
  tool<{ page_id: string; area?: Rect; offset?: number; limit?: number }>({
    name: "read_board",
    group: "read",
    description:
      "Read a whiteboard: every item with its id, kind, text, color, top left corner and size, and which boxes each arrow connects. x grows to the right and y grows downwards. Items are listed from back to front. Kinds: note (sticky note), rect, oval, text, page (card that opens a page), image, pen, arrow.",
    input: {
      type: "object",
      properties: {
        page_id: BOARD_ID,
        area: { type: "object", description: "Only items that touch this area.", properties: { x: PLACE, y: PLACE, w: { type: "number", minimum: 1 }, h: { type: "number", minimum: 1 } }, required: ["x", "y", "w", "h"] },
        offset: { type: "integer", minimum: 0, description: "How many items to skip." },
        limit: { type: "integer", minimum: 1, maximum: MOST_ITEMS, description: "Default 200." },
      },
      required: ["page_id"],
    },
    run: async ({ page_id, area, offset = 0, limit = 200 }, tools) => {
      const page = boardPage(tools, page_id, livePage);
      const { start: items } = await boardOf(tools, page);
      const boxes = boxesOf(items);
      const double = twins(items);
      const found = area ? items.filter((item) => overlaps(area, isArrow(item) ? routeRect(arrowRoute(item, boxes, double.has(item.id))) : item)) : items;
      const lines: string[] = [];
      let size = 0;
      for (const item of found.slice(offset, offset + limit)) {
        const line = itemLine(tools, item);
        size += line.length + 1;
        if (size > MOST_READ && lines.length) break;
        lines.push(line);
      }
      const whole = around([...boxes.values()]);
      const end = offset + lines.length;
      return {
        text: [
          `# ${nameOf(tools, page)}`,
          `id: ${page.id}${page.locked ? " · locked" : ""} · ${items.length} items${whole ? ` · boxes cover ${Math.round(whole.w)}x${Math.round(whole.h)} at ${spotText(whole)}` : ""}${area ? ` · ${found.length} in this area` : ""}`,
          "",
          ...(lines.length ? lines : ["(nothing here)"]),
          ...(end < found.length ? [`(${found.length - end} more items. Read on with offset: ${end})`] : []),
        ].join("\n"),
      };
    },
  }),

  tool<Outline>({
    name: "draw_outline",
    group: "create",
    // Var olan tahtaya eklemek, yeni sayfa açmak sayılmaz.
    groupFor: ({ page_id }) => (page_id === undefined ? "create" : "draw"),
    description:
      "Draw a diagram on a whiteboard from its structure; Mindfern works out the sizes and positions. This is the best way to make a mind map, org chart, flowchart, process, decision tree, kanban or grouped sticky notes. Makes a new board (title), or adds to an existing one (page_id) to the right of what is there. Give exactly one of:\n" +
      '- tree: one root node with nested children, such as {"text": "Trip", "children": [{"text": "Hotel"}, {"text": "Food", "children": [{"text": "Fish"}]}]}. layout: mind_map (branches on both sides, default), right (tree to the right) or down (org chart).\n' +
      '- nodes and edges: a flow. Each node has a key; edges are arrows between keys, with an optional short label such as "yes". Loops are fine. layout: right (default) or down.\n' +
      "- columns: titles with cards under them.\n" +
      "Keep texts short: a few words per box, one to three words per label. Up to about ten children per node looks best; group longer lists. Colors are chosen for you; set color only when it has a meaning.",
    input: {
      type: "object",
      properties: {
        ...NEW_BOARD,
        tree: TREE,
        nodes: { type: "array", minItems: 1, maxItems: MOST_ITEMS, items: { type: "object", properties: { key: { type: "string", maxLength: 100, description: "Any short name, used in edges." }, text: WORDS, color: COLOR, shape: SHAPE }, required: ["key", "text"] } },
        edges: { type: "array", maxItems: MOST_ARROWS, items: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string", maxLength: 60 }, color: COLOR }, required: ["from", "to"] } },
        columns: {
          type: "array",
          minItems: 1,
          maxItems: 60,
          items: { type: "object", properties: { title: WORDS, color: COLOR, cards: { type: "array", maxItems: MOST_ITEMS, items: { type: "object", properties: { text: WORDS, color: COLOR }, required: ["text"] } } }, required: ["title"] },
        },
        layout: { type: "string", enum: LAYOUTS },
      },
    },
    about: (args, tools) => {
      checkWhere(tools, args);
      return aboutDrawing(tools, args, textsOf(drawOutline(args)));
    },
    run: async (args, tools) => {
      checkWhere(tools, args);
      const drawn = drawOutline(args);
      const from = around(drawn.filter(isBox))!;
      let items: Item[] = [];
      const outcome = await putDrawing(tools, args, (old) => {
        const area = around(old.filter(isBox));
        const by = { x: (area ? area.x + area.w + OUTLINE_GAP : 0) - from.x, y: (area?.y ?? 0) - from.y };
        items = moved(drawn, new Set(drawn.map(({ id }) => id)), { x: Math.round(by.x), y: Math.round(by.y) });
        return items;
      });
      return { ...outcome, text: `${outcome.text} ${report(items)}` };
    },
  }),

  tool<Where & { items: Drawn[] }>({
    name: "draw_board",
    group: "draw",
    description:
      "Draw items at exact places on a whiteboard: a new one (title) or an existing one (page_id). For mind maps, flowcharts and columns use draw_outline, which finds the places itself. x grows to the right, y grows downwards, x and y are the top left corner, and later items lie on top. Call read_board first to find free space on an existing board. Kinds:\n" +
      "- note (sticky note), rect, oval, text (plain text without a box): x, y, text. Without w and h they are sized to the text; h grows when the text does not fit. A normal box is about 180x60; leave at least 60 between boxes joined by arrows.\n" +
      "- page: a card that opens a page: x, y, page_id.\n" +
      '- arrow: from and to, each the key of an item in this call, the id of a box already on the board, or a point {"x": 0, "y": 0}; text is its label. Attached arrows follow their boxes. It leaves from the side that faces the other box.\n' +
      "- pen: a freehand line through points, [[x, y], …].",
    input: {
      type: "object",
      properties: {
        ...NEW_BOARD,
        items: {
          type: "array",
          minItems: 1,
          maxItems: MOST_ITEMS,
          items: {
            type: "object",
            properties: {
              key: { type: "string", maxLength: 100, description: "Any short name, so that arrows in this call can refer to it." },
              type: { type: "string", enum: KINDS },
              x: PLACE,
              y: PLACE,
              w: SIDE,
              h: SIDE,
              text: { type: "string", maxLength: 10_000 },
              color: COLOR,
              size: TEXT_SIZE,
              page_id: PAGE_ID,
              from: { description: "Key, id or {x, y}." },
              to: { description: "Key, id or {x, y}." },
              points: { type: "array", maxItems: 2000, items: { type: "array", minItems: 2, maxItems: 2, items: PLACE } },
            },
            required: ["type"],
          },
        },
      },
      required: ["items"],
    },
    about: async ({ items, ...where }, tools) => {
      const page = checkWhere(tools, where);
      const drawn = drawItems(tools, items, page ? (await boardOf(tools, page)).items : []);
      const texts = textsOf(drawn.items);
      const cards = drawn.items.flatMap((item) => (item.type === "page" ? [`• ${nameOf(tools, tools.space.page(item.page!))}`] : []));
      return aboutDrawing(tools, where, texts.length + cards.length ? [...texts, ...cards] : [tools.t("did.boardItems", { count: String(items.length) })]);
    },
    run: async ({ items, ...where }, tools) => {
      let made: ReturnType<typeof drawItems> = { items: [], keys: new Map() };
      let clash = "";
      const outcome = await putDrawing(tools, where, (old) => {
        made = drawItems(tools, items, old);
        clash = clashes(made.items, [...old, ...made.items]);
        return made.items;
      });
      const keys = [...made.keys].map(([key, id]) => `- ${key}: ${id}`);
      return { ...outcome, text: `${outcome.text} ${made.items.length} items drawn.${keys.length ? `\nIds by key:\n${keys.join("\n")}` : ""}${clash}` };
    },
  }),

  tool<{ page_id: string; edits: Edit[] }>({
    name: "edit_board",
    group: "draw",
    description:
      "Change items that are already on a whiteboard, by the ids from read_board. edits are done in order, as one step; if one is wrong, nothing changes. To add items use draw_board.\n" +
      "- change: ids + any of text, color, size, shape (note, rect, oval, text), x, y, w, h; for an arrow text, color, from, to. Boxes grow when the text does not fit. text, from and to: one id at a time.\n" +
      "- move: ids + dx, dy. Attached arrows follow.\n" +
      "- delete: ids. Arrows attached to a deleted box go too.\n" +
      "- duplicate: ids, dx, dy (default 24, 24). Arrows between the copied boxes are copied; the new ids are returned.\n" +
      "- front, back: ids. Puts them on top of, or under, everything else.\n" +
      "- arrange: how + ids (default: the whole board). right, down, left, up lay the boxes out along their arrows without overlaps; grid puts them in rows; align_left, align_center, align_right, align_top, align_middle, align_bottom line them up on an edge.",
    input: {
      type: "object",
      properties: {
        page_id: BOARD_ID,
        edits: {
          type: "array",
          minItems: 1,
          maxItems: MOST_ITEMS,
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: OPS },
              ids: { type: "array", minItems: 1, maxItems: MOST_ON_BOARD, items: { type: "string" } },
              text: { type: "string", maxLength: 10_000 },
              color: COLOR,
              size: TEXT_SIZE,
              shape: { type: "string", enum: [...SHAPES, "text"] },
              x: PLACE,
              y: PLACE,
              w: SIDE,
              h: SIDE,
              from: { description: "Id of a box, or {x, y}." },
              to: { description: "Id of a box, or {x, y}." },
              dx: PLACE,
              dy: PLACE,
              how: { type: "string", enum: WAYS },
            },
            required: ["op"],
          },
        },
      },
      required: ["page_id", "edits"],
    },
    about: async ({ page_id, edits }, tools) => {
      const page = boardPage(tools, page_id, openPage);
      edits.forEach((edit, i) => within(`edits[${i}]`, () => precheck(edit)));
      const { start: items } = await boardOf(tools, page);
      // Olmayacak bir iş için kullanıcıya sorulmaz.
      applyAll(items, edits);
      return { title: tools.t("did.boardEdit", { page: nameOf(tools, page) }), detail: brief(tools, edits.map((edit) => editLine(tools, edit, items))) };
    },
    run: async ({ page_id, edits }, tools) => {
      let fresh = new Map<string, string>();
      const { page, undo } = await changeBoard(tools, boardPage(tools, page_id, openPage).id, (items) => applyAll(items, edits, (fresh = new Map())));
      const ids = [...fresh].map(([old, id]) => `- ${old} → ${id}`);
      return { text: `Changed "${page.title}".${ids.length ? `\nCopies (old id → new id):\n${ids.join("\n")}` : ""}`, page: page.id, undo };
    },
  }),
];
