import { DATABASE } from "../database/model";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";

export interface Node {
  page: Page;
  depth: number;
  open: boolean;
  hasChildren: boolean;
  /** Kardeşleri arasındaki sırası, birden başlar. */
  place: number;
  siblings: number;
}

export type Zone = "before" | "inside" | "after";
export type Target = { parent: string | null; index: number };

/** Ağaçta görünen alt sayfalar. Veritabanının satırları binlerce olabilir; yalnız kendi içinde görünür. */
export const treeChildren = (space: Workspace, page: Page): readonly Page[] => (page.kind === DATABASE ? [] : space.children(page.id));

/** Kenar çubuğunda seçili görünecek sayfa: satır açıkken onun veritabanı. */
export function shownInTree(space: Workspace, id: string): string {
  let shown = id;
  const seen = new Set<string>();
  for (let page = space.page(id); page && !seen.has(page.id); ) {
    seen.add(page.id);
    const parent = space.parentOf(page);
    page = parent === null ? undefined : space.page(parent);
    if (page?.kind === DATABASE) shown = page.id;
  }
  return shown;
}

/** Sayfanın en yakın iki üst sayfası, uzaktan yakına. */
export function pageTrail(space: Workspace, page: Page): Page[] {
  const trail: Page[] = [];
  for (let at = page; trail.length < 2; ) {
    const id = space.parentOf(at);
    const parent = id === null ? undefined : space.page(id);
    if (!parent || parent === page || trail.includes(parent)) break;
    trail.unshift(parent);
    at = parent;
  }
  return trail;
}

/** Ağacın ekranda görünen satırları, yukarıdan aşağıya. */
export function visibleNodes(space: Workspace, expanded: ReadonlySet<string>): Node[] {
  const nodes: Node[] = [];
  const add = (parent: string | null, depth: number) => {
    const all = space.children(parent);
    for (const [at, page] of all.entries()) {
      const hasChildren = treeChildren(space, page).length > 0;
      const open = hasChildren && expanded.has(page.id);
      nodes.push({ page, depth, open, hasChildren, place: at + 1, siblings: all.length });
      if (open) add(page.id, depth + 1);
    }
  };
  add(null, 0);
  return nodes;
}

/** Bırakılan yerin karşılığı. Sayfa kendi içine bırakılamaz. */
export function dropTarget(space: Workspace, moving: string, over: Node, zone: Zone): Target | undefined {
  const { page } = over;
  if (space.isInside(page.id, moving)) return undefined;
  // Açık bir sayfanın altı, onun ilk alt sayfasının yeridir.
  if (zone === "after" && over.open) return { parent: page.id, index: 0 };
  if (zone === "inside" && page.kind !== DATABASE) {
    return { parent: page.id, index: space.children(page.id).filter((p) => p.id !== moving).length };
  }
  const parent = space.parentOf(page);
  const siblings = space.children(parent).filter((p) => p.id !== moving);
  return { parent, index: siblings.findIndex((p) => p.id === page.id) + (zone === "before" ? 0 : 1) };
}

/** Klavyeyle taşıma: kardeşler arasında, bir üst düzeye veya önceki kardeşin içine. */
export function keyboardTarget(
  space: Workspace,
  id: string,
  direction: "up" | "down" | "out" | "in",
): Target | undefined {
  const page = space.page(id);
  if (!page) return undefined;
  const parentId = space.parentOf(page);
  const siblings = space.children(parentId);
  const at = siblings.findIndex((p) => p.id === id);
  if (direction === "up") return at > 0 ? { parent: parentId, index: at - 1 } : undefined;
  if (direction === "down") return at < siblings.length - 1 ? { parent: parentId, index: at + 1 } : undefined;
  if (direction === "in") {
    const previous = siblings[at - 1];
    return previous && previous.kind !== DATABASE ? { parent: previous.id, index: space.children(previous.id).length } : undefined;
  }
  const parent = parentId === null ? undefined : space.page(parentId);
  if (!parent) return undefined;
  const above = space.parentOf(parent);
  return { parent: above, index: space.children(above).findIndex((p) => p.id === parent.id) + 1 };
}
