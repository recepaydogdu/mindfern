import type { Json, Snapshot } from "../store/types";
import { Workspace } from "../store/workspace";
import { toMarkdown } from "./markdown";

/** Bir yedeğin sayfaları Markdown olarak. Alanın ekranda açık olması gerekmez. */
export function readable(names: Parameters<typeof toMarkdown>[2]) {
  return async (backup: Json) => {
    const { pages, settings, contents } = backup as unknown as Snapshot & { contents: { page: string; content: Json }[] };
    const found = new Map(contents.map(({ page, content }) => [page, content]));
    const space = new Workspace({ pages, settings }, { apply: async () => {}, content: async (id) => found.get(id) ?? null });
    return toMarkdown(space, space.livePages(), names);
  };
}
