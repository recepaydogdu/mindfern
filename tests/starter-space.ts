import { DatabaseSync } from "node:sqlite";
import * as find from "../server/src/search";
import { Store } from "../server/src/store";
import { Boards } from "../src/board/board";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import type { StoredBlock } from "../src/editor/format";
import { Notes } from "../src/notes/notes";
import { plantStarter, prepareStarter } from "../src/samples/plant";
import { Books } from "../src/sheet/book";
import type { Json, Note, Op, Version } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { sqlOf } from "./sqlite";
import { trySet } from "./starter-set";

/** Gerçek deponun üstünde açılmış alan; `store` paylaşılırsa aynı defterin ikinci açılışıdır. */
export function openSpace(store = new Store(sqlOf(new DatabaseSync(":memory:")))) {
  const written: Op[][] = [];
  const unreadable = new Set<string>();
  let full = false;
  /** Her okuma ve yazmada, işten önce ve sonra beklenir: arada kişi yazabilir. */
  const hook: { at?: ((where: string) => unknown) | undefined } = {};
  const during = async <T>(where: string, work: () => T): Promise<T> => {
    // Kişi, bir işin tam ortasında değil, beklenirken yazar.
    await Promise.resolve();
    await hook.at?.(where);
    const done = work();
    await hook.at?.(`${where} bitti`);
    return done;
  };
  const space = new Workspace(store.snapshot(), {
    apply: (ops) =>
      during(ops.some(({ op }) => op === "keep") ? "geçmiş" : "kayıt", () => {
        if (full) throw { kind: "full", message: "disk dolu" };
        written.push(structuredClone(ops));
        store.apply(structuredClone(ops));
      }),
    content: (id) =>
      during(`yazı ${id}`, () => {
        if (unreadable.has(id)) throw { kind: "corrupt", message: "okunamadı" };
        return structuredClone(store.content(id));
      }),
  });
  const readNotes = (id: string) =>
    during(`not ${id}`, () => {
      if (unreadable.has(`not ${id}`)) throw { kind: "offline", message: "okunamadı" };
      return store.ofPage("comments", id) as unknown as Note[];
    });
  const tools = {
    space,
    commands: new Commands(space),
    documents: new Documents(space, "tr"),
    boards: new Boards(space),
    books: new Books(space),
    notes: new Notes(space, readNotes),
    backend: { graph: () => during("bağlantılar", () => find.graph(store.sql)) },
  };
  return {
    ...tools,
    tools,
    store,
    written,
    unreadable,
    hook,
    fill: (on: boolean) => void (full = on),
    versions: (id: string) => store.ofPage("versions", id) as unknown as Version[],
    page: (id: string) => space.page(id)!,
    blocks: async (id: string) => ((await space.content(id)) as unknown as { blocks: StoredBlock[] } | null)?.blocks ?? [],
    /** Defterin her yeri: sayfalar, yazılar, geçmiş ve çöp. */
    everything: async () => {
      await space.saver.flush();
      return JSON.stringify([store.snapshot(), ...store.snapshot().pages.map(({ id }) => [store.content(id), store.ofPage("versions", id), store.ofPage("comments", id)])]);
    },
  };
}
export type Opened = ReturnType<typeof openSpace>;

/** Kısa takım yazılmış alan. `id`, takımdaki adı sayfanın ya da bloğun kimliğine çevirir. */
export async function planted(turkish = true, given?: Opened) {
  const opened = given ?? openSpace();
  const set = trySet(turkish);
  const prepared = await prepareStarter(set, opened.space.children(null));
  plantStarter(opened.space, prepared);
  await opened.space.saver.flush();
  const id = (name: string) => prepared.ids.get(set.at[name]!) ?? set.at[name]!;
  return { ...opened, set, prepared, id, rows: ["summary", "talk", "book", "meeting"].map(id), mains: ["lesson", "tasks", "sub", "board", "sheet"].map(id) };
}
export const line = (id: string, text: string): StoredBlock => ({ id, type: "text", content: [{ text }] });
export const contentOf = (...blocks: StoredBlock[]) => ({ v: 1, blocks }) as unknown as Json;
