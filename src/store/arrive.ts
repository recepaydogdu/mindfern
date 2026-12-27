import type { Notes } from "../notes/notes";
import type { News, Sync } from "./sync";
import type { Json } from "./types";
import type { Workspace } from "./workspace";

/** Açık sayfaları gösterenler: yazı, tahta, tablo, çizim. */
export interface Opened {
  isOpen(id: string): boolean;
  refresh(id: string, content: Json): unknown;
}

/** Başka yerden gelenleri ekrana alır; açık sayfaya, orada yazılanı ezmeden. */
export function arrive(news: News, { space, notes, opened, sync }: { space: Workspace; notes: Pick<Notes, "take">; opened: Opened[]; sync: Sync }): Promise<unknown> {
  space.take(news);
  notes.take(news.comments, news.erased.comments, news.threads);
  return Promise.all(
    news.contents.map(async (id) => {
      const open = opened.filter((each) => each.isOpen(id));
      if (!open.length) {
        space.drop(id);
        sync.forget(id);
        return;
      }
      try {
        const found = await sync.fresh(id);
        if (!found) return;
        space.adopt(id, found.content);
        await Promise.all(open.map((each) => each.refresh(id, found.content)));
      } catch (error) {
        console.error("Başka yerdeki yazı alınamadı", (error as Error).name);
      }
    }),
  );
}
