/** Haritadaki bağ: sayfa bağlantısı ya da alt sayfa ilişkisi. */
export interface Edge {
  a: number;
  b: number;
  link: boolean;
}
export interface Graph {
  ids: string[];
  edges: Edge[];
}

interface Source {
  pages: readonly { id: string; parent: string | null }[];
  links: readonly (readonly [string, string])[];
  children: boolean;
  loose: boolean;
  /** Bağı olmasa da gösterilecek sayfa. */
  always?: string;
}

/** Ekranda görünecek sayfalar ve aralarındaki bağlar. Aynı iki sayfa arasında tek çizgi olur. */
export function buildGraph({ pages, links, children, loose, always }: Source): Graph & { links: number } {
  const known = new Set(pages.map(({ id }) => id));
  const pairs = new Map<string, { a: string; b: string; link: boolean }>();
  const add = (a: string, b: string, link: boolean) => {
    if (a === b || !known.has(a) || !known.has(b)) return;
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    const old = pairs.get(key);
    if (!old) pairs.set(key, { a, b, link });
    else if (link) old.link = true;
  };
  for (const [a, b] of links) add(a, b, true);
  if (children) for (const { id, parent } of pages) if (parent) add(parent, id, false);
  const tied = new Set([...pairs.values()].flatMap(({ a, b }) => [a, b]));
  const ids = pages.map(({ id }) => id).filter((id) => loose || tied.has(id) || id === always);
  const at = new Map(ids.map((id, i) => [id, i]));
  const edges = [...pairs.values()].map(({ a, b, link }) => ({ a: at.get(a)!, b: at.get(b)!, link }));
  return { ids, edges, links: edges.filter(({ link }) => link).length };
}

/** Bir sayfadan en çok `steps` bağ ötedekiler, kendisiyle birlikte. */
export function around({ ids, edges }: Graph, start: number, steps = 2): Set<number> {
  const next: number[][] = ids.map(() => []);
  for (const { a, b } of edges) {
    next[a]!.push(b);
    next[b]!.push(a);
  }
  const found = new Set([start]);
  let edge = [start];
  for (let i = 0; i < steps; i++) {
    edge = edge.flatMap((at) => next[at]!.filter((to) => !found.has(to) && found.add(to)));
  }
  return found;
}

const REACH = 260;
const PUSH = 2600;
const LENGTH = 92;
const PULL = 0.09;
const CENTER = 0.012;
const DRAG = 0.6;
const COOLING = 0.985;
const RESTING = 0.012;
const FASTEST = 40;

/**
 * Sayfaların yerleşimi: birbirini iter, bağlı olanlar yaklaşır, hepsi ortaya hafifçe çekilir. İtme yalnız
 * yakındakiler arasında hesaplanır; böylece binlerce sayfada da akıcı kalır.
 */
export class Layout {
  readonly x: Float64Array;
  readonly y: Float64Array;
  /** Bağ sayısı; noktanın boyunu belirler. */
  readonly ties: Uint32Array;
  private readonly vx: Float64Array;
  private readonly vy: Float64Array;
  private heat = 1;
  /** Elle taşınanlar bırakıldıkları yerde kalır. */
  readonly pinned = new Set<number>();

  constructor(
    readonly graph: Graph,
    known: ReadonlyMap<string, { x: number; y: number }> = new Map(),
  ) {
    const { ids, edges } = graph;
    this.x = new Float64Array(ids.length);
    this.y = new Float64Array(ids.length);
    this.vx = new Float64Array(ids.length);
    this.vy = new Float64Array(ids.length);
    this.ties = new Uint32Array(ids.length);
    for (const { a, b } of edges) {
      this.ties[a]!++;
      this.ties[b]!++;
    }
    // Sayfa sayısı değiştiyse eski yerleşim yeni kalabalığa göre daralır ya da genişler.
    const same = ids.length === known.size && ids.every((id) => known.has(id));
    const scale = same ? 1 : Math.sqrt(ids.length / Math.max(1, known.size));
    ids.forEach((id, i) => {
      const old = known.get(id);
      // Ayçiçeği dizilişi: rastgelelik yok, harita her açılışta aynı görünür.
      const far = 26 * Math.sqrt(i + 0.5);
      this.x[i] = old ? old.x * scale : far * Math.cos(i * 2.399963);
      this.y[i] = old ? old.y * scale : far * Math.sin(i * 2.399963);
    });
    if (same && ids.length) this.heat = 0.1;
  }

  get resting() {
    return this.heat < RESTING;
  }

  warm(heat = 0.35) {
    this.heat = Math.max(this.heat, heat);
  }

  step() {
    const { x, y, vx, vy, ties, heat } = this;
    const count = x.length;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    for (let i = 0; i < count; i++) {
      left = Math.min(left, x[i]!);
      right = Math.max(right, x[i]!);
      top = Math.min(top, y[i]!);
    }
    const across = Math.floor((right - left) / REACH) + 1;
    const cells = new Map<number, number[]>();
    const cellOf = (i: number) => Math.floor((x[i]! - left) / REACH) + Math.floor((y[i]! - top) / REACH) * across;
    for (let i = 0; i < count; i++) {
      const cell = cellOf(i);
      const inside = cells.get(cell);
      if (inside) inside.push(i);
      else cells.set(cell, [i]);
    }
    const push = (i: number, j: number) => {
      let dx = x[i]! - x[j]!;
      let dy = y[i]! - y[j]!;
      let square = dx * dx + dy * dy;
      if (square >= REACH * REACH) return;
      if (square < 1) {
        dx = (i % 7) - 3 || 1;
        dy = (j % 5) - 2 || 1;
        square = dx * dx + dy * dy;
      }
      const force = (heat * PUSH * (1 - Math.sqrt(square) / REACH)) / square;
      vx[i]! += dx * force;
      vy[i]! += dy * force;
      vx[j]! -= dx * force;
      vy[j]! -= dy * force;
    };
    for (const [cell, inside] of cells) {
      const column = cell % across;
      for (let n = 0; n < inside.length; n++) for (let m = n + 1; m < inside.length; m++) push(inside[n]!, inside[m]!);
      // Her komşu çiftine bir kez bakılır.
      for (const [dx, dy] of [[1, 0], [-1, 1], [0, 1], [1, 1]] as const) {
        if (column + dx < 0 || column + dx >= across) continue;
        const other = cells.get(cell + dx + dy * across);
        if (other) for (const i of inside) for (const j of other) push(i, j);
      }
    }
    for (const { a, b } of this.graph.edges) {
      const dx = x[b]! - x[a]!;
      const dy = y[b]! - y[a]!;
      const far = Math.hypot(dx, dy) || 1;
      const pull = (heat * PULL * (far - LENGTH - 4 * Math.sqrt(Math.max(ties[a]!, ties[b]!)))) / far;
      // Çok bağlı sayfa az, az bağlı sayfa çok oynar.
      const share = ties[b]! / (ties[a]! + ties[b]!);
      vx[a]! += dx * pull * share * 2;
      vy[a]! += dy * pull * share * 2;
      vx[b]! -= dx * pull * (1 - share) * 2;
      vy[b]! -= dy * pull * (1 - share) * 2;
    }
    for (let i = 0; i < count; i++) {
      if (this.pinned.has(i)) {
        vx[i] = vy[i] = 0;
        continue;
      }
      vx[i] = Math.max(-FASTEST, Math.min(FASTEST, (vx[i]! - x[i]! * CENTER * heat) * DRAG));
      vy[i] = Math.max(-FASTEST, Math.min(FASTEST, (vy[i]! - y[i]! * CENTER * heat) * DRAG));
      x[i]! += vx[i]!;
      y[i]! += vy[i]!;
    }
    this.heat *= COOLING;
  }

  bounds() {
    if (!this.x.length) return { x: 0, y: 0, w: 1, h: 1 };
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.x.length; i++) {
      left = Math.min(left, this.x[i]!);
      right = Math.max(right, this.x[i]!);
      top = Math.min(top, this.y[i]!);
      bottom = Math.max(bottom, this.y[i]!);
    }
    return { x: left - 40, y: top - 30, w: right - left + 80, h: bottom - top + 80 };
  }

  radius = (i: number) => 9 + Math.min(17, 3.2 * Math.sqrt(Math.max(0, this.ties[i]! - 1)));

  /** Noktanın altındaki sayfa. */
  at(x: number, y: number, slack = 5): number | undefined {
    let best: number | undefined;
    let nearest = Infinity;
    for (let i = 0; i < this.x.length; i++) {
      const far = Math.hypot(this.x[i]! - x, this.y[i]! - y);
      if (far <= this.radius(i) + slack && far < nearest) [best, nearest] = [i, far];
    }
    return best;
  }
}
