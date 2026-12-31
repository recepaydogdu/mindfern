import { expect, vi } from "vitest";
import { Boards } from "../src/board/board";
import type { Item } from "../src/board/model";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { Notes } from "../src/notes/notes";
import type { StarterTools } from "../src/samples/clear";
import { plantStarter, prepareStarter } from "../src/samples/plant";
import { Books } from "../src/sheet/book";
import { cellAt, putCells } from "../src/sheet/model";
import { arrive } from "../src/store/arrive";
import { CloudSync, type Fresh } from "../src/store/cloud";
import type { News } from "../src/store/sync";
import type { Json, Note, Snapshot } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import type { dice } from "./devices";
import { type Mac, setup, type Web } from "./mac-sync";
import { trySet } from "./starter-set";

/* Başlangıç örneklerinin eşitlenmesi: gerçek Rust deposu, gerçek sunucu, gerçek editörler. `mac-sync-starter.test.ts` kullanır. */

export type Tools = StarterTools & { notes: Notes };
export interface Side {
  tools: Tools;
  space: Workspace;
  /** Kendi yazdıklarını gönderir, öbürününkileri açık sayfalara kadar alır. */
  pass: () => Promise<void>;
  told: unknown[];
}
const toolsOf = (space: Workspace, read: (id: string) => Promise<Note[]>, graph: () => Promise<[string, string][]>): Tools => ({
  space,
  commands: new Commands(space),
  documents: new Documents(space, "tr"),
  boards: new Boards(space),
  books: new Books(space),
  notes: new Notes(space, read),
  backend: { graph },
});
const LINKS = "SELECT source, target FROM links JOIN pages a ON a.id = source JOIN pages b ON b.id = target WHERE a.trashed_at IS NULL AND b.trashed_at IS NULL AND source <> target ORDER BY source, target";

/** Mac uygulamasının penceresi. `hook.apply` her yazmanın öncesinde ve sonrasında çağrılır. */
export async function macSide(mac: Mac): Promise<Side & { hook: { apply?: (count: number, when: string) => unknown }; count: () => number }> {
  const ask = (what: string, more: object = {}) => mac.program.ask({ do: what, mac: mac.name, ...more });
  const sync = new CloudSync({ fresh: (_, wanted) => ask("fresh", wanted) as Promise<Fresh>, seen: (id) => mac.seen(id) });
  const snapshot = { ...((await ask("snapshot")) as Snapshot), space: "yerel" };
  sync.start(snapshot);
  const hook: { apply?: (count: number, when: string) => unknown } = {};
  let count = 0;
  const space = new Workspace(snapshot, {
    apply: async (ops) => {
      const sent = sync.prepare(ops);
      const mine = ++count;
      await hook.apply?.(mine, "önce");
      await mac.apply(...sent.ops);
      await hook.apply?.(mine, "sonra");
      sent.done();
    },
    content: (id) => sync.content(id),
  });
  const read = async (id: string) =>
    (await mac.sql<Json[][]>(`SELECT id, page, parent, anchor, text, created_at, resolved_at FROM comments WHERE page = '${id}'`)).map(
      ([id, page, parent, anchor, text, created_at, resolved_at]) => ({ id, page, parent, anchor: anchor === null ? null : JSON.parse(anchor as string), text, created_at, resolved_at }) as Note,
    );
  const tools = toolsOf(space, read, () => mac.sql<[string, string][]>(LINKS));
  const told: unknown[] = [];
  let coming: Promise<unknown> = Promise.resolve();
  const take = (news: News) => void (coming = Promise.all([coming, arrive(news, { space, notes: tools.notes, opened: [tools.documents, tools.boards, tools.books], sync })]));
  sync.follow({ drain: () => space.saver.flush(), take, tell: (what) => void told.push(what) });
  const pass = async () => {
    const { news } = await mac.sync();
    sync.hear("yerel", news);
    await vi.waitFor(() => expect((sync as unknown as { pumping: boolean }).pumping).toBe(false), 8000);
    await coming;
  };
  return { tools, space, pass, told, hook, count: () => count };
}

/** Tarayıcıdaki sekme. */
export function webSide(web: Web): Side {
  const space = web.notes;
  const graph = async () => (await web.outbox.send(), web.post<[string, string][]>("graph"));
  const tools = toolsOf(space, (id) => web.post<Note[]>("notes", { id }), graph);
  const told: unknown[] = [];
  let coming: Promise<unknown> = Promise.resolve();
  const take = (news: News) => void (coming = Promise.all([coming, arrive(news, { space, notes: tools.notes, opened: [tools.documents, tools.boards, tools.books], sync: web.outbox })]));
  web.outbox.follow({ drain: () => space.saver.flush(), take, tell: (what) => void told.push(what) });
  return { tools, space, told, pass: async () => (await web.sync(), void (await coming)) };
}

/** Takımı taşıyan, bağlı bir alan: Mac'te ve webde açık. */
export async function linked() {
  const all = await setup("bir");
  const [mac, { web }] = [all.macs[0]!, all];
  const one = await macSide(mac);
  const set = trySet();
  const prepared = await prepareStarter(set);
  plantStarter(one.space, prepared);
  await one.space.saver.flush();
  const space = `d-${crypto.randomUUID()}`.slice(0, 40);
  await mac.bind(space);
  await one.pass();
  await web.open(space);
  const two = webSide(web);
  /** Aynı alan, başka sekmede. */
  const tab = async () => {
    const other = Object.assign(Object.create(Object.getPrototypeOf(web)) as object, web, { told: [], fetching: [] }) as unknown as Web;
    await other.open(space);
    return webSide(other);
  };
  const settle = async () => {
    for (let i = 0; i < 3; i++) for (const side of [two, one]) await side.pass();
  };
  const history = async (page: string) => JSON.stringify([await mac.sql(`SELECT title, content FROM versions WHERE page = '${page}'`), await web.post("versions", { id: page })]);
  return { all, mac, web, one, two, tab, settle, history, id: (name: string) => prepared.ids.get(set.at[name]!)! };
}

export const wordsIn = (value: unknown): string[] => JSON.stringify(value)?.match(/soz\d+x/g) ?? [];

/** Rastgele bir sayfada, gerçek editörle, tahtayla ya da tabloyla bir iş. Silinen sözcük `gone`a yazılır. */
export async function act({ space, commands, boards, books, notes, documents }: Tools, roll: ReturnType<typeof dice>, word: () => string, gone: Set<string>) {
  const page = roll.pick(space.livePages().sort((a, b) => (a.title + a.kind < b.title + b.kind ? -1 : 1)))!;
  const drop = (value: unknown) => wordsIn(value).forEach((each) => gone.add(each));
  const what = roll.below(9);
  if (what === 0) return drop(page.title), void commands.renamePage(page.id, word());
  if (what === 1) return void notes.add(page.id, word());
  if (page.kind === "database") return void commands.addRow(page.id, { title: word() });
  if (page.kind === "board") {
    const board = await boards.get(page.id);
    const other = roll.pick(board.items);
    const made = other && other.type !== "arrow" ? { id: word(), type: "arrow", from: { item: other.id }, to: { x: 1, y: 2 }, text: word() } : { id: word(), type: "note", x: 0, y: 0, w: 99, h: 99, text: word() };
    return board.change([...board.items, made as Item]);
  }
  if (page.kind === "sheet") {
    const book = await books.get(page.id);
    const spot = { row: roll.below(6), col: roll.below(3) };
    drop(cellAt(book.sheet, spot.row, spot.col));
    return book.edit((sheet) => putCells(sheet, [[spot, { v: word() }]]));
  }
  if (what === 2) return void commands.createPage({ parent: page.id, title: word() });
  const editor = await documents.open(page.id);
  const block = roll.pick(editor.document.filter(({ content }) => Array.isArray(content)));
  if (!block) return;
  if (what < 5) return drop(block.content), void editor.updateBlock(block.id, { content: word() } as never);
  editor.insertBlocks([{ type: "paragraph", content: word() }], block.id, "after");
}
