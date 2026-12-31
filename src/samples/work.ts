import type { Boards } from "../board/board";
import { BOARD } from "../board/model";
import type { Commands } from "../commands";
import { DATABASE } from "../database/model";
import type { Documents } from "../editor/documents";
import type { Books } from "../sheet/book";
import { SHEET } from "../sheet/model";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { hasSamples, isSample, ownContent, putBack, samplesOf } from "./mark";

export interface SampleTools {
  space: Workspace;
  commands: Commands;
  documents: Documents;
  boards: Boards;
  books: Books;
}

export const openerOf = ({ documents, boards, books }: Pick<SampleTools, "documents" | "boards" | "books">, { kind }: Page) => (kind === BOARD ? boards : kind === SHEET ? books : documents);

/** Sayfada dokunulmamış örnek kaldı mı? */
export async function samplesLeft(space: Workspace, id: string): Promise<boolean> {
  const page = space.page(id);
  const samples = samplesOf(page);
  if (!page || !samples) return false;
  if (page.kind === DATABASE) return space.children(id).some(isSample);
  return hasSamples(await space.content(id), samples);
}

/** Örneği temizler; kullanıcının yazdıkları ve değiştirdikleri kalır. Dönen iş örneği geri getirir. */
export async function clearSamples(tools: SampleTools, id: string): Promise<() => Promise<void>> {
  const { space, commands } = tools;
  const page = space.page(id)!;
  const samples = samplesOf(page)!;
  if (page.kind === DATABASE) {
    const revert = commands.clearSamples(id);
    return async () => void revert();
  }
  const opened = openerOf(tools, page);
  const before = await space.content(id);
  // Başlık yazıdan önce değişirse yazı kaydedilirken sayfa çoktan kullanıcınındır.
  const revert = commands.clearSamples(id);
  await opened.replace(id, ownContent(before, samples));
  return async () => {
    if (!space.isLive(id)) return;
    await opened.replace(id, putBack(await space.content(id), before));
    revert();
  };
}

/** Örnek kullanıcının olur; yazısı aramaya ve işlere girer. */
export async function keepSamples({ space, commands }: SampleTools, id: string) {
  commands.keepSamples(id);
  const content: Json = await space.content(id);
  if (content && space.isLive(id)) space.putContent(id, content);
}
