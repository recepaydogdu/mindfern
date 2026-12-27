import { DATABASE } from "../database/model";
import type { Target } from "../shell/tree";
import type { Workspace } from "../store/workspace";

/** Defterin kendisi; bütün dallar ondan çıkar. */
export const ROOT = "root:";
/** Adı daha yazılmakta olan yeni sayfa. */
export const DRAFT = "new:";
/** Az sayfası olan defterde kökten çıkan, yeni dal ekleten filiz. */
export const SPROUT = "sprout:";
export const MORE = "more:";

/** Dallanan şey: çalışma alanı ya da anlatımdaki küçük örnek. */
export interface Source {
  children(id: string): readonly string[];
  /** Veritabanının satırları; ağaçta yer kaplamasınlar diye kendiliğinden açılmaz. */
  crowd?(id: string): boolean;
}

export interface Branch {
  id: string;
  kind: "root" | "page" | "more" | "draft" | "sprout";
  parent?: Branch;
  kids: Branch[];
  /** Kök 0, ana dallar 1. */
  depth: number;
  /** Kökün sağında 1, solunda -1. */
  side: 1 | -1;
  open: boolean;
  /** Kapalıyken içinde kalan sayfalar. */
  inside: number;
  place: number;
  siblings: number;
  /** Adın kutusu: sol kenar, orta çizgi, en ve boy. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Ekranda o an çizilen yer ve dalın ne kadarının uzadığı. */
  cx: number;
  cy: number;
  grown: number;
}

export interface Shape {
  root: string;
  open: ReadonlySet<string>;
  /** Kalabalık dalda gösterilen sayfa sayısı; yoksa ilk `FIRST`. */
  shown: ReadonlyMap<string, number>;
  draft?: { parent: string; index: number };
  sprout?: boolean;
}

/** Bir dalda ilk gösterilen sayfalar; kalanı "daha fazla" ucundadır. */
export const FIRST = 12;
export const FIRST_MAIN = 24;
export const firstOf = (depth: number) => (depth === 0 ? FIRST_MAIN : FIRST);

/** Açık dalların ağacı, yukarıdan aşağıya. İlk sıradaki köktür. */
export function growTree(source: Source, { root, open, shown, draft, sprout }: Shape): Branch[] {
  const list: Branch[] = [];
  const counts = new Map<string, number>();
  const count = (id: string): number => {
    const known = counts.get(id);
    if (known !== undefined) return known;
    counts.set(id, 0);
    const kids = source.children(id);
    const all = source.crowd?.(id) ? kids.length : kids.reduce((sum, kid) => sum + 1 + count(kid), 0);
    counts.set(id, all);
    return all;
  };
  const add = (id: string, kind: Branch["kind"], parent: Branch | undefined, inside: number): Branch => {
    const branch: Branch = { id, kind, parent, kids: [], depth: parent ? parent.depth + 1 : 0, side: parent?.side ?? 1, open: false, inside, place: 1, siblings: 1, x: 0, y: 0, w: 0, h: 0, cx: 0, cy: 0, grown: 1 };
    parent?.kids.push(branch);
    list.push(branch);
    return branch;
  };
  const visit = (id: string, parent: Branch | undefined) => {
    const branch = add(id, parent ? "page" : "root", parent, count(id));
    const kids = source.children(id);
    const drafting = draft?.parent === id;
    branch.open = !parent || drafting || (kids.length > 0 && open.has(id));
    if (!branch.open) return;
    const most = shown.get(id) ?? firstOf(branch.depth);
    // Geriye tek sayfa kalıyorsa onu saklamanın anlamı yoktur.
    const upTo = kids.length <= most + 1 ? kids.length : most;
    for (let i = 0; i < upTo; i++) {
      if (drafting && draft.index === i) add(DRAFT, "draft", branch, 0);
      visit(kids[i]!, branch);
    }
    if (drafting && draft.index >= upTo) add(DRAFT, "draft", branch, 0);
    if (upTo < kids.length) add(MORE + id, "more", branch, kids.length - upTo);
    if (!parent && sprout && !drafting) add(SPROUT, "sprout", branch, 0);
    branch.kids.forEach((kid, i) => {
      kid.place = i + 1;
      kid.siblings = branch.kids.length;
    });
  };
  visit(root, undefined);
  return list;
}

/** Ekrana sığdığı sürece düzey düzey açar; sığmayan ilk düzeyde durur. */
export function firstOpen(source: Source, root: string, mostRows: number): Set<string> {
  const open = new Set<string>();
  let level = [...source.children(root)].slice(0, FIRST_MAIN);
  let rows = level.length;
  while (level.length) {
    const parents = level.filter((id) => !source.crowd?.(id) && source.children(id).length);
    const kids = parents.map((id) => source.children(id).slice(0, FIRST));
    const next = rows + kids.reduce((sum, each) => sum + each.length - 1, 0);
    if (!parents.length || next > mostRows) break;
    for (const id of parents) open.add(id);
    rows = next;
    level = kids.flat();
  }
  // Hiçbiri sığmadıysa da bir dal açık gelir; öbürlerinin nasıl açılacağı ondan anlaşılır.
  if (!open.size) {
    const first = source.children(root).slice(0, FIRST_MAIN).find((id) => !source.crowd?.(id) && source.children(id).length);
    if (first !== undefined) open.add(first);
  }
  return open;
}

export type Size = (branch: Branch) => { w: number; h: number };
export interface Room {
  /** Dar ekranda bütün dallar sola yaslı tek sapta aşağı iner. */
  narrow: boolean;
  /** Ana dalların yanı; dal açılınca karşıya geçmesinler diye saklanır. */
  sides: Map<string, 1 | -1>;
}

export const INDENT = 26;
/** Dar ekranda ana dalların, soldaki saptan uzaklığı. */
export const NARROW_START = 46;
const MAIN_GAP = 24;
const OPEN_GAP = 9;

const blockHeights = (list: readonly Branch[]) => {
  const heights = new Map<Branch, number>();
  for (let i = list.length - 1; i >= 0; i--) {
    const branch = list[i]!;
    heights.set(branch, Math.max(branch.h, stack(branch.kids, heights)));
  }
  return heights;
};
const gapAfter = (branch: Branch, next: Branch) => (branch.depth === 1 ? MAIN_GAP : branch.kids.length || next.kids.length ? OPEN_GAP : 0);
const stack = (kids: readonly Branch[], heights: ReadonlyMap<Branch, number>) =>
  kids.reduce((sum, kid, i) => sum + heights.get(kid)! + (kids[i + 1] ? gapAfter(kid, kids[i + 1]!) : 0), 0);

/** Yeni ana dallara yan seçer: ilk seferde sıra bozulmadan ortadan bölünür, sonra gelen hafif yana gider. */
function chooseSides(mains: readonly Branch[], heights: ReadonlyMap<Branch, number>, sides: Map<string, 1 | -1>) {
  const total = mains.reduce((sum, main) => sum + heights.get(main)! + MAIN_GAP, 0);
  if (!mains.some(({ id }) => sides.has(id))) {
    let sum = 0;
    let right = true;
    for (const main of mains) {
      const height = heights.get(main)! + MAIN_GAP;
      right &&= sum === 0 || Math.abs(2 * (sum + height) - total) < Math.abs(2 * sum - total);
      sides.set(main.id, right ? 1 : -1);
      sum += height;
    }
  } else {
    const weigh = (side: number) => mains.reduce((sum, main) => sum + (sides.get(main.id) === side ? heights.get(main)! : 0), 0);
    for (const main of mains) if (!sides.has(main.id)) sides.set(main.id, weigh(1) <= weigh(-1) ? 1 : -1);
  }
}

/**
 * Dalların yeri. Her dalın kapladığı şerit komşusununkinden ayrıdır, alt dallar da üstlerinin
 * adından sonra başlar; bu yüzden iki ad hiçbir zaman üst üste gelmez.
 */
export function placeTree(list: readonly Branch[], size: Size, { narrow, sides }: Room) {
  const root = list[0]!;
  if (narrow) {
    let y = 0;
    for (const branch of list) {
      Object.assign(branch, size(branch));
      if (branch.depth === 1) y += 8;
      branch.x = branch.depth && NARROW_START + (branch.depth - 1) * INDENT;
      branch.y = y + branch.h / 2;
      y += branch.h;
    }
    return;
  }
  for (const branch of list) Object.assign(branch, size(branch));
  const heights = blockHeights(list);
  chooseSides(root.kids, heights, sides);
  root.x = -root.w / 2;
  root.y = 0;
  const lay = (kids: readonly Branch[], middle: number, edge: number, side: 1 | -1) => {
    const tall = stack(kids, heights);
    let top = middle - tall / 2;
    kids.forEach((kid, i) => {
      const height = heights.get(kid)!;
      const gap = kid.depth === 1 ? 112 + Math.min(110, tall * 0.08) : 42 + Math.min(40, tall * 0.05);
      kid.side = side;
      kid.y = top + height / 2;
      kid.x = side > 0 ? edge + gap : edge - gap - kid.w;
      lay(kid.kids, kid.y, side > 0 ? kid.x + kid.w : kid.x, side);
      top += height + (kids[i + 1] ? gapAfter(kid, kids[i + 1]!) : 0);
    });
  };
  for (const side of [1, -1] as const) lay(root.kids.filter(({ id }) => sides.get(id) === side), 0, (side * root.w) / 2, side);
}

/** Bütün adları, kapalı dalların kıvrımlarıyla birlikte saran alan. */
export function boundsOf(list: readonly Branch[], curl = 54) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y, w, h, side, inside, open, depth } of list) {
    const extra = depth && inside && !open ? curl : 0;
    left = Math.min(left, x - (side < 0 ? extra : 0));
    right = Math.max(right, x + w + (side > 0 ? extra : 0));
    top = Math.min(top, y - h / 2);
    bottom = Math.max(bottom, y + h / 2);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

export type Step = { to: string } | { open: string } | { close: string } | undefined;
const go = (branch: Branch | undefined): Step => branch && { to: branch.id };

/** Ok tuşuyla gidilecek yer. Kapalı dala girilmek istenirse önce o dal açılır. */
export function arrowStep(list: readonly Branch[], id: string, key: string, narrow: boolean): Step {
  const at = list.findIndex((branch) => branch.id === id);
  const here = list[at];
  if (!here) return go(list[0]);
  if (key === "Home") return go(list[0]);
  if (key === "End") return go(list.at(-1));
  const closed = !here.open && here.inside > 0 && here.kind === "page";
  if (narrow) {
    if (key === "ArrowDown") return go(list[at + 1]);
    if (key === "ArrowUp") return go(list[at - 1]);
    if (key === "ArrowRight") return closed ? { open: id } : go(here.kids[0]);
    return here.open && here.depth ? { close: id } : go(here.parent);
  }
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const way = key === "ArrowRight" ? 1 : -1;
    if (here.depth && way !== here.side) return go(here.parent);
    if (closed) return { open: id };
    const kids = here.kids.filter((kid) => kid.side === way);
    // Uzaktaki uca değil, tam karşıda duran dala gidilir.
    return go(kids.toSorted((a, b) => Math.abs(a.y - here.y) - Math.abs(b.y - here.y))[0]);
  }
  const way = key === "ArrowDown" ? 1 : -1;
  const beside = here.parent?.kids.filter((kid) => kid.side === here.side && (kid.y - here.y) * way > 0) ?? [];
  const others = beside.length ? beside : list.filter((each) => each.depth === here.depth && each.side === here.side && (each.y - here.y) * way > 0);
  return go(others.toSorted((a, b) => Math.abs(a.y - here.y) - Math.abs(b.y - here.y))[0]);
}

/** Sayfanın kökten kendisine kadarki üstleri, kendisi hariç. */
export function pathTo(id: string, parentOf: (id: string) => string | undefined): string[] {
  const path: string[] = [];
  for (let at = parentOf(id); at !== undefined && !path.includes(at); at = parentOf(at)) path.unshift(at);
  return path;
}

/** Çalışma alanı bir dal ağacı olarak. Örnekler ve şablonlar görünmez. */
export const spaceSource = (space: Workspace, hidden: (id: string) => boolean): Source => {
  const known = new Map<string, readonly string[]>();
  return {
    children: (id) => {
      let kids = known.get(id);
      if (!kids) known.set(id, (kids = space.children(id === ROOT ? null : id).flatMap((page) => (hidden(page.id) ? [] : [page.id]))));
      return kids;
    },
    crowd: (id) => space.page(id)?.kind === DATABASE,
  };
};

/** Veritabanının satırı kendi tablosundan haritayla çıkarılmaz. */
export const canCarry = (space: Workspace, id: string) => {
  const page = space.page(id);
  const parent = page && space.parentOf(page);
  return !!page && (!parent || space.page(parent)?.kind !== DATABASE);
};

/** Sürüklenen dalın bırakılacağı yer. Kendi altına, zaten durduğu yere ve veritabanına taşınmaz. */
export function carryTo(space: Workspace, moving: string, over: string): Target | undefined {
  const page = space.page(moving);
  if (!page || !canCarry(space, moving)) return undefined;
  const parent = over === ROOT ? null : over;
  if (space.parentOf(page) === parent) return undefined;
  if (parent !== null && (!space.isLive(parent) || space.page(parent)!.kind === DATABASE || space.isInside(parent, moving))) return undefined;
  return { parent, index: space.children(parent).filter(({ id }) => id !== moving).length };
}

/** Eşzamanlı içerik ağaçta durmaz; onu gösteren sayfalar birbirine bağlanır. Aynı ikili bir kez sayılır. */
export function pageLinks(links: readonly (readonly [string, string])[], shared: (id: string) => boolean): [string, string][] {
  const hosts = new Map<string, string[]>();
  for (const [from, to] of links) if (shared(to) && !shared(from)) hosts.set(to, [...(hosts.get(to) ?? []), from]);
  const pairs = new Map<string, [string, string]>();
  const add = (a: string | undefined, b: string | undefined) => {
    if (a && b && a !== b && !pairs.has(`${b} ${a}`)) pairs.set(`${a} ${b}`, [a, b]);
  };
  for (const [from, to] of links) {
    if (shared(from)) for (const host of hosts.get(from) ?? []) add(host, shared(to) ? undefined : to);
    else add(shared(to) ? hosts.get(to)?.[0] : from, shared(to) ? from : to);
  }
  return [...pairs.values()];
}
