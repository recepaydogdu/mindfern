import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";

export interface Node {
  page: Page;
  depth: number;
  open: boolean;
  hasChildren: boolean;
}

export type Zone = "before" | "inside" | "after";
export type Target = { parent: string | null; index: number };

/** Ağacın ekranda görünen satırları, yukarıdan aşağıya. */
export function visibleNodes(space: Workspace, expanded: ReadonlySet<string>): Node[] {
  const nodes: Node[] = [];
  const add = (parent: string | null, depth: number) => {
    for (const page of space.children(parent)) {
      const hasChildren = space.children(page.id).length > 0;
      const open = hasChildren && expanded.has(page.id);
      nodes.push({ page, depth, open, hasChildren });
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
  if (zone === "inside") {
    return { parent: page.id, index: space.children(page.id).filter((p) => p.id !== moving).length };
  }
  const siblings = space.children(page.parent).filter((p) => p.id !== moving);
  return { parent: page.parent, index: siblings.findIndex((p) => p.id === page.id) + (zone === "after" ? 1 : 0) };
}

/** Klavyeyle taşıma: kardeşler arasında, bir üst düzeye veya önceki kardeşin içine. */
export function keyboardTarget(
  space: Workspace,
  id: string,
  direction: "up" | "down" | "out" | "in",
): Target | undefined {
  const page = space.page(id);
  if (!page) return undefined;
  const siblings = space.children(page.parent);
  const at = siblings.findIndex((p) => p.id === id);
  if (direction === "up") return at > 0 ? { parent: page.parent, index: at - 1 } : undefined;
  if (direction === "down") return at < siblings.length - 1 ? { parent: page.parent, index: at + 1 } : undefined;
  if (direction === "in") {
    const previous = siblings[at - 1];
    return previous && { parent: previous.id, index: space.children(previous.id).length };
  }
  const parent = page.parent === null ? undefined : space.page(page.parent);
  if (!parent) return undefined;
  return { parent: parent.parent, index: space.children(parent.parent).findIndex((p) => p.id === parent.id) + 1 };
}
