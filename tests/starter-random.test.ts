import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readItems as readBoard, type Item } from "../src/board/model";
import { Boards } from "../src/board/board";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import type { StoredBlock } from "../src/editor/format";
import { Notes } from "../src/notes/notes";
import { clearStarters, previewStarters, type StarterClear, type StarterTools } from "../src/samples/clear";
import { plantStarter, prepareStarter } from "../src/samples/plant";
import { hasStarters, starterOf } from "../src/samples/starter";
import { Books } from "../src/sheet/book";
import { putCells } from "../src/sheet/model";
import type { Note } from "../src/store/types";
import type { Workspace } from "../src/store/workspace";
import * as find from "../server/src/search";
import { Device, dice, Server } from "./devices";
import { trySet } from "./starter-set";
import { contentOf, line, planted } from "./starter-space";

/*
 * Rastgele değiştir, temizle, geri al: kişinin yazdığı hiçbir sözcük yerinden oynamaz. Tek cihazda sözcük çöpe ya da geçmişe
 * düşse bile sınama kalır; iki cihazda, internetsiz yazılan çöpteki kartta ya da geçmişte durabilir.
 *
 * `SEEDS=1-500 vitest run tests/starter-random` ile çoğaltılır; `SHOW=12` o tohumun olan bitenini de yazar.
 */
const [first, last] = (process.env.SEEDS ?? "1-60").split("-").map(Number) as [number, number];
const STEPS = 25;

vi.stubGlobal("ClipboardEvent", class extends Event {});
beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());

const wordsIn = (value: unknown) => JSON.stringify(value)?.match(/soz\d+x/g) ?? [];

/** Bir kişinin yapabileceği rastgele bir iş. Silinen sözcük `gone`a yazılır. */
async function change(tools: StarterTools & { notes: Notes }, { below, pick, chance }: ReturnType<typeof dice>, word: () => string, gone: Set<string>): Promise<string> {
  const { space, commands, boards, books, notes, documents } = tools;
  const page = pick(space.livePages())!;
  const drop = (value: unknown) => wordsIn(value).forEach((each) => gone.add(each));
  const name = `${page.title || page.id} (${page.kind})`;
  const roll = below(12);
  if (roll === 0) {
    drop(page.title);
    commands.renamePage(page.id, word());
    return `ad ${name}`;
  }
  if (roll === 1) {
    notes.add(page.id, word(), page.kind === "page" && chance(0.5) ? { anchor: { block: pick(((await space.content(page.id)) as { blocks?: StoredBlock[] } | null)?.blocks ?? [])?.id ?? "yok" } } : {});
    return `kenar notu ${name}`;
  }
  if (roll === 2) return commands.createPage({ parent: page.kind === "page" && chance(0.7) ? page.id : null, title: word() }), `alt sayfa ${name}`;
  if (page.kind === "database") {
    commands.addRow(page.id, { title: word() });
    return `satır ${name}`;
  }
  if (page.kind === "board") {
    const board = await boards.get(page.id);
    const other = pick(board.items);
    if (chance(0.5) && other) board.change(board.items.map((item) => (item.id === other.id ? (drop(item), { ...item, text: word() }) : item)));
    else board.change([...board.items, other && other.type !== "arrow" ? ({ id: word(), type: "arrow", from: { item: other.id }, to: { x: 0, y: 900 }, text: word() } as Item) : ({ id: word(), type: "note", x: 0, y: 500, w: 100, h: 100, text: word() } as Item)]);
    return `tahta ${name} ${readBoard(board.items).length}`;
  }
  if (page.kind === "sheet") {
    const book = await books.get(page.id);
    const spot = { row: below(6), col: below(3) };
    drop(book.sheet.cells.get(spot.row)?.get(spot.col));
    book.edit((sheet) => putCells(sheet, [[spot, { v: word() }]]));
    return `hücre ${name} ${spot.row},${spot.col}`;
  }
  if (roll === 3) {
    const other = pick(space.livePages())!;
    space.putContent(commands.createPage({ title: word() }), contentOf({ id: "a", type: "text", content: [{ page: other.id }, { text: word() }] }));
    return `bağlantı → ${other.title}`;
  }
  const editor = await documents.open(page.id);
  const all: { id: string; children: unknown[]; content: unknown }[] = [];
  editor.forEachBlock((block) => (all.push(block as never), true));
  const written = all.filter(({ content }) => Array.isArray(content));
  const block = pick(written);
  if (!block) return "";
  if (roll < 7) {
    drop(block.content);
    editor.updateBlock(block.id, { content: word() } as never);
    return `üstüne yazar ${name}`;
  }
  if (roll < 9) {
    editor.insertBlocks([{ type: pick(["paragraph", "checkListItem", "heading"] as const)!, content: word() } as never], block.id, chance(0.5) ? "after" : "before");
    return `araya yazar ${name}`;
  }
  if (roll === 9) {
    editor.updateBlock(block.id, { children: [...block.children, { type: "paragraph", content: word() }] } as never);
    return `içine yazar ${name}`;
  }
  if (editor.document.length > 2) {
    const top = pick(editor.document)!;
    drop(top);
    editor.removeBlocks([top.id]);
  }
  return `siler ${name}`;
}

/** Çöpte olmayan her yerdeki sözcükler. */
async function shown({ space, notes }: StarterTools): Promise<Set<string>> {
  const live = space.livePages();
  const contents = await space.contentsOf(live.map(({ id }) => id));
  await Promise.all(live.map(({ id }) => notes.open(id)));
  return new Set([...live.flatMap((page) => [...wordsIn(page), ...wordsIn(notes.threads(page.id))]), ...[...contents.values()].flatMap(wordsIn)]);
}

it("rastgele değiştir, temizle, geri al: her sözcük yerinde kalır", { timeout: 600_000 }, async () => {
  const bad: string[] = [];
  let cleared = 0;
  for (let seed = first; seed <= last; seed++) {
    vi.setSystemTime(1_800_000_000_000 + seed);
    const roll = dice(seed);
    const { tools, space, prepared, written } = await planted(roll.chance(0.5));
    let count = 0;
    const gone = new Set<string>();
    const word = () => `soz${++count}x`;
    const lines: string[] = [];
    let done: StarterClear | undefined;
    const problem = (text: string) => bad.push(`${seed}: ${text}${process.env.SHOW === String(seed) ? `\n${lines.join("\n")}` : ""}`);
    const check = async (when: string, before: Set<string>) => {
      const now = await shown(tools);
      const lost = [...before].filter((each) => !now.has(each));
      if (lost.length) problem(`${when} kaybolan ${lost}`);
    };
    for (let step = 0; step < STEPS; step++) {
      if (roll.chance(0.12)) {
        const before = await shown(tools);
        const count = await previewStarters(tools);
        done = await clearStarters(tools);
        cleared += done.count.rows + done.count.parts;
        lines.push(`temizler ${JSON.stringify(done.count)}`);
        if (JSON.stringify(count) !== JSON.stringify(done.count)) problem("önizleme başka söyledi");
        if (hasStarters(space)) problem("temizlenince örnek kaldı");
        await check("temizleyince", before);
      } else if (done && roll.chance(0.4)) {
        const before = await shown(tools);
        await done.undo();
        done = undefined;
        lines.push("geri alır");
        await check("geri alınca", before);
      } else lines.push(await change(tools, roll, word, gone));
      if (roll.chance(0.5)) await vi.advanceTimersByTimeAsync(600);
    }
    await space.saver.flush();
    const now = await shown(tools);
    const lost = Array.from({ length: count }, (_, i) => `soz${i + 1}x`).filter((each) => !gone.has(each) && !now.has(each));
    if (lost.length) problem(`sonunda kaybolan ${lost}`);
    if (written.flat().some(({ op }) => op === "erase")) problem("kalıcı sildi");
    if (prepared.pages.some(({ id }) => !space.page(id))) problem("sayfa yok oldu");
  }
  expect(bad.join("\n")).toBe("");
  expect(cleared).toBeGreaterThan(0);
});

it("temizlemenin her bekleyişinde araya girilir: her sözcük yerinde kalır", { timeout: 600_000 }, async () => {
  const bad: string[] = [];
  const seen = { cleared: 0, busy: 0, added: 0 };
  for (let seed = first; seed <= last; seed++) {
    vi.setSystemTime(1_800_000_000_000 + seed);
    const roll = dice(seed + 7_000);
    const opened = await planted(roll.chance(0.5));
    const { tools, space, hook, unreadable, written } = opened;
    let count = 0;
    const gone = new Set<string>();
    const word = () => `soz${++count}x`;
    const lines: string[] = [];
    const show = () => (process.env.SHOW === String(seed) ? `\n${lines.join("\n")}` : "");
    for (let i = roll.below(4); i > 0; i--) lines.push(await change(tools, roll, word, gone));
    await space.saver.flush();
    // Kimi sayfa bellekte değildir, kimi hiç okunamaz.
    for (const { id } of space.livePages()) if (roll.chance(0.3)) space.drop(id);
    const dark = roll.chance(0.4) ? roll.pick(space.livePages())!.id : "";
    if (dark) unreadable.add(dark);
    /** Araya giren işler: ne sıklıkta ve en çok kaç kez. */
    const often = roll.pick([0.05, 0.15, 0.5, 0.8])!;
    let left = roll.pick([1, 3, 40])!;
    let running: Promise<void> | undefined;
    hook.at = async (where) => {
      if (running || left <= 0 || !roll.chance(often)) return;
      left--;
      // Kaydedilmiş sayfa bellekten düşebilir, bekleyeni düşmez.
      if (space.saver.status.state === "saved" && roll.chance(0.5)) space.drop(roll.pick(space.livePages())!.id);
      const from = count;
      running = Promise.resolve()
        .then(() => change(tools, roll, word, gone))
        .then(
          (did) => void (lines.push(`${where}: ${did}`), seen.added++),
          // Okunamayan sayfaya kişi de yazamaz.
          (error: { kind?: string }) => {
            if (error.kind !== "corrupt") bad.push(`${seed}: ${error}`);
            for (let i = from + 1; i <= count; i++) gone.add(`soz${i}x`);
          },
        )
        .finally(() => (running = undefined));
      // İş, tam bu okumanın bitmesini bekliyor olabilir; o zaman arkadan gelir.
      for (let i = 0; i < 40 && running; i++) await Promise.resolve();
    };
    const check = async (when: string) => {
      hook.at = undefined;
      await running;
      unreadable.clear();
      const now = await shown(tools);
      const lost = Array.from({ length: count }, (_, i) => `soz${i + 1}x`).filter((each) => !gone.has(each) && !now.has(each));
      if (lost.length) bad.push(`${seed} ${when}: kaybolan ${lost}${show()}`);
    };
    const { at } = hook;
    const done = await clearStarters(tools).catch((error: { kind?: string }) => (error.kind === "busy" ? undefined : Promise.reject(error)));
    lines.push(done ? `temizledi ${JSON.stringify(done.count)}` : "vazgeçti");
    done ? seen.cleared++ : seen.busy++;
    await check("temizleyince");
    if (done) {
      hook.at = at;
      await done.undo();
      await check("geri alınca");
    }
    if (written.flat().some(({ op }) => op === "erase")) bad.push(`${seed}: kalıcı sildi`);
  }
  expect(bad.join("\n")).toBe("");
  if (last - first >= 40) expect(Math.min(seen.cleared, seen.busy, seen.added)).toBeGreaterThan(0);
});

/** Cihazın açık sekmesinde temizleme için gerekenler. */
function toolsOf(device: Device): StarterTools {
  const { space } = device.tab!;
  const { store } = device.server;
  return {
    space,
    commands: new Commands(space),
    documents: new Documents(space, "tr"),
    boards: new Boards(space),
    books: new Books(space),
    notes: new Notes(space, async (id) => store.ofPage("comments", id) as unknown as Note[]),
    backend: {
      graph: async () => {
        if (!device.online) throw { kind: "offline" };
        await device.tab!.outbox.send();
        return find.graph(store.sql);
      },
    },
  };
}
const settle = async (...devices: Device[]) => {
  for (let round = 0; round < 3; round++)
    for (const device of devices) {
      device.online = true;
      device.wire();
      await device.tab!.space.saver.flush();
      await device.tab!.outbox.send();
      await vi.advanceTimersByTimeAsync(20_000);
    }
};
async function pair() {
  const server = new Server();
  const [phone, computer] = [new Device("tel", server, () => {}), new Device("bil", server, () => {})];
  for (const device of [phone, computer]) await device.start(), device.wire();
  const set = trySet();
  const prepared = await prepareStarter(set);
  plantStarter(computer.tab!.space, prepared);
  await settle(computer, phone);
  const at = (name: string) => prepared.ids.get(set.at[name]!)!;
  const cut = () => ((phone.online = false), phone.wire());
  return { phone, computer, server, at, cut, there: phone.tab!.space, here: computer.tab!.space };
}
const append = async (space: Workspace, id: string, text: string) => {
  const old = (await space.content(id)) as { blocks: StoredBlock[] } | null;
  space.putContent(id, contentOf(...(old?.blocks ?? []), line(`yeni-${text}`, text)));
};

it("öbür cihazda değişen satır temizlenince kalır", async () => {
  const { phone, computer, at, there, here } = await pair();
  expect(starterOf(there.page(at("talk")))).toBeDefined();
  await append(there, at("talk"), "telefonda");
  there.putPages([{ id: at("book"), set: { title: "Kitabı uzat" } }]);
  await settle(phone, computer);
  await clearStarters(toolsOf(computer));
  await settle(computer, phone);
  for (const space of [there, here]) expect(["summary", "talk", "book", "meeting"].filter((name) => space.isLive(at(name)))).toEqual(["talk", "book"]);
});

it("internetsiz değişen kart, bilmeden temizlenince çöptedir: adı ve yazısı durur, geri getirilir", async () => {
  const { phone, computer, server, at, cut, there, here } = await pair();
  await there.content(at("talk"));
  await there.content(at("lesson"));
  cut();
  there.putPages([{ id: at("talk"), set: { title: "soz1x" } }]);
  await append(there, at("talk"), "soz2x");
  await append(there, at("lesson"), "soz3x");
  await there.saver.flush();
  await clearStarters(toolsOf(computer));
  await settle(computer, phone);
  expect(here.page(at("talk"))).toMatchObject({ title: "soz1x", trashed_at: expect.any(Number) });
  expect(wordsIn(server.store.content(at("talk")))).toContain("soz2x");
  expect([...wordsIn(server.store.content(at("lesson"))), ...wordsIn(server.store.ofPage("versions", at("lesson")))]).toContain("soz3x");
  new Commands(here).restorePage(at("talk"));
  await settle(computer, phone);
  expect(there.page(at("talk"))).toMatchObject({ title: "soz1x", trashed_at: null });
});

it("internet yokken temizleme başlamaz; iki cihaz birden temizlerse sorun çıkmaz", async () => {
  const { phone, computer, server, at, cut, there, here } = await pair();
  cut();
  await expect(clearStarters(toolsOf(phone))).rejects.toMatchObject({ kind: "offline" });
  expect(hasStarters(there)).toBe(true);
  phone.online = true;
  await Promise.all([clearStarters(toolsOf(phone)), clearStarters(toolsOf(computer))]);
  await settle(phone, computer);
  for (const space of [there, here]) expect([hasStarters(space), space.isLive(at("lesson")), space.isLive(at("talk"))]).toEqual([false, true, false]);
  expect((server.store.content(at("lesson")) as unknown as { blocks: StoredBlock[] }).blocks.map(({ type }) => type)).toEqual(["heading", "columns", "heading"]);
});

it("iki cihaz rastgele yazar, biri temizler: her sözcük defterde durur", { timeout: 600_000 }, async () => {
  const bad: string[] = [];
  for (let seed = first; seed <= Math.min(last, first + 29); seed++) {
    const roll = dice(seed);
    const { phone, computer, server, cut } = await pair();
    let count = 0;
    const made = new Set<string>();
    const gone = new Set<string>();
    const word = () => {
      const one = `soz${++count}x`;
      made.add(one);
      return one;
    };
    let done: StarterClear | undefined;
    for (let step = 0; step < STEPS; step++) {
      const device = roll.pick([phone, computer])!;
      const { space } = device.tab!;
      const page = roll.pick(space.livePages().filter(({ kind }) => kind === "page"))!;
      if (roll.chance(0.1)) phone.online ? cut() : ((phone.online = true), phone.wire());
      else if (roll.chance(0.1)) done = await clearStarters(toolsOf(computer));
      else if (done && roll.chance(0.2)) await done.undo(), (done = undefined);
      else if (roll.chance(0.3)) {
        wordsIn(page.title).forEach((each) => gone.add(each));
        space.putPages([{ id: page.id, set: { title: word() } }]);
      } else if (await space.content(page.id).then(() => true, () => false)) await append(space, page.id, word());
      await space.saver.flush();
      await vi.advanceTimersByTimeAsync(roll.below(3) * 400);
    }
    await settle(phone, computer);
    const { store } = server;
    const text = new Set(store.snapshot().pages.flatMap((page) => [...wordsIn(page), ...wordsIn(store.content(page.id)), ...wordsIn(store.ofPage("versions", page.id))]));
    const lost = [...made].filter((each) => !gone.has(each) && !text.has(each));
    if (lost.length) bad.push(`${seed}: ${lost}`);
  }
  expect(bad.join("\n")).toBe("");
});
