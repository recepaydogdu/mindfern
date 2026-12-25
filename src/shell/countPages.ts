import { DATABASE } from "../database/model";
import type { Workspace } from "../store/workspace";

/** Ayarlardaki depolama sayıları. */
export function countPages(space: Workspace) {
  const live = space.livePages();
  const databases = live.filter(({ kind }) => kind === DATABASE).length;
  return { pages: live.length - databases, databases, trash: space.trash().length };
}
