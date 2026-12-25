import { describe, expect, it, vi } from "vitest";
import { Boards } from "../src/board/board";
import { type Arrow, type Box, isArrow, isBox, type Item, overlaps, readItems, type StoredBoard, toStoredBoard } from "../src/board/model";
import { wrap } from "../src/board/png";
import type { Calendars } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { type Language, translate } from "../src/i18n";
import { readAccess, writeAccess } from "../src/mcp/access";
import { Gate } from "../src/mcp/gate";
import type { Tools } from "../src/mcp/tool";
import { boardTools } from "../src/mcp/tools/boards";
import { Notes } from "../src/notes/notes";
import { Books } from "../src/sheet/book";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

function open(language: Language = "tr", level: "always" | "ask" = "always") {
  const kept: string[] = [];
  const all = { create: level, edit: level, draw: level };
  const space = new Workspace({ pages: [], settings: { access: { on: true, all } } }, { apply: async (ops) => void kept.push(...ops.flatMap((op) => ("op" in op && op.op === "keep" ? [op.id as string] : []))), content: async () => null });
  const commands = new Commands(space);
  const boards = new Boards(space);
  const tools: Tools = {
    space,
    commands,
    boards,
    books: new Books(space),
    documents: new Documents(space, language),
    notes: new Notes(space, async () => []),
    calendars: {} as Calendars,
    backend: {} as Tools["backend"],
    language,
    t: (key, values) => translate(language, key, values),
    newLook: () => ({}),
    shell: {} as Tools["shell"],
  };
  const gate = new Gate(boardTools, () => tools);
  let id = 0;
  const call = async (name: string, args: object) => {
    const { content, isError = false } = await gate.handle({ id: ++id, app: "a", client: "Deneme", name, args });
    return { text: content.map((part) => (part.type === "text" ? part.text : "")).join(""), isError };
  };
  const run = async (name: string, args: object) => {
    const { text, isError } = await call(name, args);
    if (isError) throw new Error(text);
    return text;
  };
  const fail = async (name: string, args: object) => {
    const { text, isError } = await call(name, args);
    expect(isError, text).toBe(true);
    return text;
  };
  const undo = () => gate.undo(gate.work[0]!.id);
  const items = async (page: string) => readItems(((await space.content(page)) as unknown as StoredBoard).items);
  /** Çizer ve tahtadaki öğeleri verir. */
  const outline = async (args: object) => {
    const text = await run("draw_outline", { title: "Taslak", ...args });
    return { text, items: await items(gate.work[0]!.page!), page: gate.work[0]!.page! };
  };
  const board = (...list: Item[]) => {
    const page = commands.createPage({ title: "Tahta", kind: "board" });
    space.putContent(page, toStoredBoard(list));
    return page;
  };
  return { space, commands, boards, gate, call, run, fail, undo, items, outline, board, kept };
}

const box = (id: string, x = 0, y = 0, more: Partial<Box> = {}): Box => ({ id, type: "rect", x, y, w: 100, h: 50, ...more });
const link = (id: string, from: string, to: string): Arrow => ({ id, type: "arrow", from: { item: from }, to: { item: to } });

/** Üst üste kutu yoktur ve her ok var olan iki kutuya bağlıdır. */
function clean(items: readonly Item[]) {
  const boxes = items.filter(isBox);
  expect(boxes.flatMap((one, i) => boxes.slice(i + 1).flatMap((other) => (overlaps(one, other) ? [`${one.text} / ${other.text}`] : [])))).toEqual([]);
  const ids = new Set(boxes.map(({ id }) => id));
  for (const { from, to } of items.filter(isArrow)) expect("item" in from && "item" in to && ids.has(from.item) && ids.has(to.item) && from.item !== to.item).toBe(true);
  return { boxes, arrows: items.filter(isArrow), named: (text: string) => boxes.find((each) => each.text === text)! };
}
const flow = (text: string) => {
  const edges = text.split(" ").map((edge) => {
    const [from = "", to = "", label] = edge.split(">");
    return { from, to, ...(label && { label }) };
  });
  return { nodes: [...new Set(edges.flatMap(({ from, to }) => [from, to]))].map((key) => ({ key, text: key })), edges };
};

describe("draw_outline", () => {
  const tree = { text: "Kök", children: [{ text: "Bir", children: [{ text: "Alt" }, { text: "Üst" }] }, { text: "İki" }, { text: "Üç", color: "red" }] };

  it("zihin haritasının dalları iki yana ayrılır, renkler dallara geçer", async () => {
    const { outline } = open();
    const { items, text } = await outline({ tree });
    const { arrows, named } = clean(items);
    expect(arrows).toHaveLength(5);
    expect(text).toContain("6 boxes and 5 arrows");
    const root = named("Kök");
    expect(root.type).toBe("oval");
    expect(named("Bir").x).toBeGreaterThan(root.x + root.w);
    expect(named("Üç").x + named("Üç").w).toBeLessThan(root.x);
    expect([named("Alt").color, named("Üç").color]).toEqual([named("Bir").color, "red"]);
  });

  it("sağa ve aşağı ağaçta aynı düzeydekiler hizalı durur", async () => {
    const { outline } = open();
    const right = clean((await outline({ tree, layout: "right" })).items);
    expect(new Set(["Bir", "İki", "Üç"].map((name) => right.named(name).x)).size).toBe(1);
    const down = clean((await outline({ tree, layout: "down" })).items);
    expect(new Set(["Bir", "İki", "Üç"].map((name) => down.named(name).y)).size).toBe(1);
    expect(down.named("Alt").y).toBeGreaterThan(down.named("Bir").y + down.named("Bir").h);
  });

  it("akışta döngü, karşılıklı ok ve yalnız kutu sorun olmaz; oklar kutuların üstünden geçmez", async () => {
    const { outline } = open();
    const given = flow("Başla>Form Form>Doğru Doğru>Sayfa>evet Doğru>Hata>hayır Hata>Form>yeniden Sayfa>Form Form>Sayfa Başla>Sayfa");
    given.nodes.push({ key: "yalnız", text: "yalnız" });
    for (const layout of ["right", "down"] as const) {
      const { items, text } = await outline({ ...given, layout });
      const { boxes, arrows, named } = clean(items);
      expect([boxes.length, arrows.length]).toEqual([6, 8]);
      expect(text).not.toContain("passing behind");
      const side = layout === "right" ? "x" : "y";
      expect(named("Form")[side]).toBeGreaterThan(named("Başla")[side]);
      expect(named("Doğru")[side]).toBeGreaterThan(named("Form")[side]);
    }
  });

  it("aynı yöndeki iki ok birleşir", async () => {
    const { outline } = open();
    const { arrows } = clean((await outline(flow("a>b>bir a>b>iki"))).items);
    expect(arrows.map(({ text }) => text)).toEqual(["bir / iki"]);
  });

  it("sütunlar yan yana, kartları alt alta durur", async () => {
    const { outline } = open();
    const { named } = clean((await outline({ columns: [{ title: "Yapılacak", cards: [{ text: "Bir" }, { text: "İki", color: "red" }] }, { title: "Bitti" }] })).items);
    expect(named("Bir").x).toBe(named("Yapılacak").x);
    expect(named("İki").y).toBeGreaterThan(named("Bir").y + named("Bir").h);
    expect(named("Bitti").y).toBe(named("Yapılacak").y);
    expect([named("Bir").type, named("Bir").color, named("İki").color]).toEqual(["note", named("Yapılacak").color, "red"]);
  });

  it("uzun Türkçe yazı kutusuna sığar", async () => {
    const { outline } = open();
    const text = "Müşteriyle görüşüldükten sonra çözülemeyen şikâyetlerin ağırlığına göre sınıflandırılması ve ilgili bölüme gönderilmesi gerekiyor. ".repeat(5).trim();
    for (const shape of ["rect", "oval", "note"]) {
      const { named } = clean((await outline({ nodes: [{ key: "a", text, shape }], edges: [] })).items);
      const { w, h } = named(text);
      // Harfler ortalama yarım yazı boyundan geniştir.
      const lines = wrap(text, w - (shape === "oval" ? 47 : 29), (part) => part.length * 8.3).length;
      expect(h).toBeGreaterThanOrEqual(lines * 21 + 20);
      expect(w).toBeLessThanOrEqual(440);
    }
  });

  it("200 ve 500 düğüm çabuk biter", async () => {
    const { outline } = open();
    const start = performance.now();
    const nodes = Array.from({ length: 200 }, (_, i) => ({ key: `${i}`, text: `Adım ${i}` }));
    const edges = nodes.slice(1).flatMap((_, i) => [{ from: `${Math.floor(i / 3)}`, to: `${i + 1}` }, ...(i % 7 === 0 ? [{ from: `${i + 1}`, to: `${(i * 5) % 200}` }] : [])]).filter(({ from, to }) => from !== to);
    clean((await outline({ nodes, edges })).items);
    clean((await outline({ tree: { text: "Kök", children: Array.from({ length: 499 }, (_, i) => ({ text: `Dal ${i}` })) } })).items);
    const many = Array.from({ length: 500 }, (_, i) => ({ key: `${i}`, text: `${i}` }));
    clean((await outline({ nodes: many, edges: many.slice(1).flatMap((_, i) => [{ from: `${i}`, to: `${i + 1}` }, ...(i ? [{ from: "0", to: `${i + 1}` }] : [])]) })).items);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 20_000);

  it("var olan tahtada boş yere eklenir; geri alınca eskisi kalır, geçmişe yazılır", async () => {
    const { outline, board, run, undo, items, boards, kept, space } = open();
    const page = board(box("eski", 50, 70));
    const before = await space.content(page);
    await run("draw_outline", { page_id: page, tree });
    const { boxes } = clean(await items(page));
    expect(boxes).toHaveLength(7);
    expect(Math.min(...boxes.filter(({ id }) => id !== "eski").map(({ x }) => x))).toBe(270);
    await space.saver.flush();
    expect(kept).toEqual([page]);
    expect(await undo()).toBe(true);
    expect(await space.content(page)).toEqual(before);
    (await boards.get(page)).undo();
    expect(await items(page)).toHaveLength(12);
    const made = await outline({ tree });
    expect(await undo()).toBe(true);
    expect(space.isLive(made.page)).toBe(false);
  });

  it("yanlış girdilerde nedenini söyler, bir şey yapmaz", async () => {
    const { fail, space, commands, board } = open();
    const page = board();
    const text = commands.createPage({ title: "Yazı" });
    const count = space.livePages().length;
    expect(await fail("draw_outline", { title: "x" })).toContain("exactly one of");
    expect(await fail("draw_outline", { tree })).toContain("Give title");
    expect(await fail("draw_outline", { title: "x", page_id: page, tree })).toContain("only for a new board");
    expect(await fail("draw_outline", { page_id: text, tree })).toContain("not a whiteboard");
    expect(await fail("draw_outline", { title: "x", tree: { text: "a", children: [{ text: "b", children: [{ txt: "c" }] }] } })).toContain("tree.children[0].children[0].text is required");
    expect(await fail("draw_outline", { title: "x", tree: { text: " " } })).toContain("text is empty");
    expect(await fail("draw_outline", { title: "x", nodes: [{ key: "a", text: "a" }], edges: [{ from: "a", to: "b" }] })).toContain('no node with key "b"');
    expect(await fail("draw_outline", { title: "x", nodes: [{ key: "a", text: "a" }], edges: [{ from: "a", to: "a" }] })).toContain("itself");
    expect(await fail("draw_outline", { title: "x", nodes: [{ key: "a", text: "a" }, { key: "a", text: "b" }] })).toContain("used twice");
    expect(await fail("draw_outline", { title: "x", layout: "mind_map", nodes: [{ key: "a", text: "a" }] })).toContain("only for tree");
    expect(await fail("draw_outline", { title: "x", tree: { text: "a", children: Array.from({ length: 500 }, () => ({ text: "b" })) } })).toContain("At most 500");
    space.putPages([{ id: page, set: { locked: true } }]);
    expect(await fail("draw_outline", { page_id: page, tree })).toContain("locked");
    expect(space.livePages()).toHaveLength(count);
  });
});

describe("draw_board ve read_board", () => {
  it("her tür öğe çizilir ve okunur", async () => {
    const { run, gate, items, commands, board } = open();
    const target = commands.createPage({ title: "Hedef" });
    const text = await run("draw_board", {
      title: "Çizim",
      items: [
        { type: "arrow", key: "ok", from: "a", to: "b", text: "gider", color: "red" },
        { key: "a", type: "note", x: 0, y: 0, text: "Merhaba", color: "amber" },
        { key: "b", type: "oval", x: 400, y: 0, w: 200, h: 90, text: "Son", size: "l" },
        { type: "text", x: 0, y: 300, text: "Serbest" },
        { type: "page", x: 400, y: 300, page_id: `mindfern://page/${target}` },
        { type: "pen", points: [[0, 500], [50, 520], [90, 500]] },
        { type: "arrow", from: { x: 0, y: 600 }, to: "b" },
      ],
    });
    const page = gate.work[0]!.page!;
    const made = await items(page);
    expect(made.map(({ type }) => type)).toEqual(["arrow", "note", "oval", "text", "page", "draw", "arrow"]);
    expect(made[0]).toMatchObject({ from: { item: made[1]!.id }, to: { item: made[2]!.id }, text: "gider", color: "red" });
    expect(made[4]).toMatchObject({ page: target });
    expect(text).toContain(`- ok: ${made[0]!.id}`);
    expect(text).not.toContain("overlap");
    const read = await run("read_board", { page_id: page });
    expect(read).toContain(`${made[1]!.id} note "Merhaba" amber at (0, 0)`);
    expect(read).toContain(`arrow "gider" red from ${made[1]!.id} to ${made[2]!.id}`);
    expect(read).toContain(`page "Hedef" (page id: ${target})`);
    expect(read).toContain("from (0, 600)");
    const part = await run("read_board", { page_id: page, area: { x: -10, y: 280, w: 200, h: 60 } });
    expect(part).toContain("Serbest");
    expect(part).not.toContain("Merhaba\"");
    expect(await run("read_board", { page_id: page, limit: 2 })).toContain("offset: 2");
    expect(await run("read_board", { page_id: board() })).toContain("nothing here");
  });

  it("çok yazılı tahta parça parça okunur", async () => {
    const { run, board } = open();
    const page = board(...Array.from({ length: 300 }, (_, i) => box(`k${i}`, 0, i * 60, { text: "ş".repeat(900) })));
    const text = await run("read_board", { page_id: page, limit: 500 });
    expect(text.length).toBeLessThan(42_000);
    expect(text).toMatch(/Read on with offset: \d+/);
  });

  it("yazı sığmazsa kutu uzar; üst üste binen kutular söylenir", async () => {
    const { run, items, board } = open();
    const page = board(box("eski", 0, 0, { text: "Eski" }));
    const text = await run("draw_board", { page_id: page, items: [{ type: "rect", x: 50, y: 10, w: 120, h: 30, text: "uzun bir yazı ".repeat(10) }, { type: "arrow", from: "eski", to: { x: 900, y: 0 } }] });
    expect(text).toContain('"Eski"');
    expect(((await items(page))[1] as Box).h).toBeGreaterThan(200);
  });

  it("yanlış öğede hiçbir şey çizilmez", async () => {
    const { fail, board, items } = open();
    const page = board(box("a"), box("b", 300), link("ok", "a", "b"));
    const draw = (item: object) => fail("draw_board", { page_id: page, items: [{ type: "note", x: 0, y: 900 }, item] });
    expect(await draw({ type: "rect", text: "x" })).toContain("items[1]: x and y are required");
    expect(await draw({ type: "arrow", from: "a", to: "yok" })).toContain('"yok"');
    expect(await draw({ type: "arrow", from: "a", to: "ok" })).toContain("cannot be attached to arrows");
    expect(await draw({ type: "arrow", from: "a" })).toContain("needs to");
    expect(await draw({ type: "arrow", from: "a", to: "a" })).toContain("same box");
    expect(await draw({ type: "arrow", from: "a", to: { x: 1e9, y: 0 } })).toContain("between");
    expect(await draw({ type: "page", x: 0, y: 0, page_id: "yok" })).toContain("No page");
    expect(await draw({ type: "pen", points: [[0, 0]] })).toContain("two points");
    expect(await draw({ type: "rect", x: Number.NaN, y: 0 })).toContain("a number");
    expect(await draw({ type: "frame", x: 0, y: 0 })).toContain("one of");
    expect(await items(page)).toHaveLength(3);
  });
});

describe("edit_board", () => {
  const start = () => [box("a", 0, 0, { text: "Bir", color: "red" }), box("b", 300, 0, { text: "İki" }), box("c", 600), link("ok", "a", "b"), { ...box("r", 0, 400), type: "image" as const, file: "a".repeat(64) }];

  it("işler tek adımda yapılır, Ctrl-Z ile ve listeden geri alınır", async () => {
    const { board, run, items, boards, undo, space } = open();
    const page = board(...start());
    const before = await space.content(page);
    const text = await run("edit_board", {
      page_id: page,
      edits: [
        { op: "change", ids: ["a"], text: "Yeni", color: "none", shape: "oval", size: "l" },
        { op: "change", ids: ["ok"], text: "etiket", to: "c" },
        { op: "move", ids: ["b", "r"], dy: 100 },
        { op: "duplicate", ids: ["a", "c"], dx: 0, dy: 700 },
        { op: "delete", ids: ["b"] },
        { op: "front", ids: ["a"] },
      ],
    });
    const now = await items(page);
    expect(now).toHaveLength(7);
    expect(now.at(-1)).toMatchObject({ id: "a", type: "oval", text: "Yeni", size: "l" });
    expect(now.at(-1)).not.toHaveProperty("color");
    expect(now.find(({ id }) => id === "ok")).toMatchObject({ text: "etiket", to: { item: "c" } });
    expect(now.find(({ id }) => id === "r")).toMatchObject({ type: "image", y: 500, file: "a".repeat(64) });
    expect(text.match(/→/g)).toHaveLength(4);
    const opened = await boards.get(page);
    opened.undo();
    expect(await space.content(page)).toEqual(before);
    opened.redo();
    expect(await undo()).toBe(true);
    expect(await space.content(page)).toEqual(before);
  });

  it("sonradan değişen tahta geri alınmaz", async () => {
    const { board, run, boards, undo, items, outline, space } = open();
    const page = board(...start());
    await run("edit_board", { page_id: page, edits: [{ op: "delete", ids: ["c"] }] });
    const opened = await boards.get(page);
    opened.change([...opened.items, box("yeni", 0, 900)]);
    expect(await undo()).toBe(false);
    expect((await items(page)).some(({ id }) => id === "yeni")).toBe(true);
    const made = await outline({ tree: { text: "Kök" } });
    const other = await boards.get(made.page);
    other.change([...other.items, box("yeni", 0, 900)]);
    expect(await undo()).toBe(false);
    expect(space.isLive(made.page)).toBe(true);
  });

  it("oklara göre her yöne, ızgaraya ve kenara dizer", async () => {
    const { board, run, items } = open();
    const page = board(box("a", 10, 20), box("b", 10, 20), box("c", 10, 20), box("d", 10, 20), link("1", "a", "b"), link("2", "b", "c"), link("3", "c", "a"));
    const at = async (id: string) => (await items(page)).find((item) => item.id === id) as Box;
    for (const how of ["right", "left", "down", "up", "grid"]) {
      await run("edit_board", { page_id: page, edits: [{ op: "arrange", how }] });
      const { boxes } = clean(await items(page));
      expect([Math.min(...boxes.map(({ x }) => x)), Math.min(...boxes.map(({ y }) => y))]).toEqual([10, 20]);
      const [a, b] = [await at("a"), await at("b")];
      if (how === "right") expect(b.x).toBeGreaterThan(a.x);
      if (how === "left") expect(b.x).toBeLessThan(a.x);
      if (how === "up") expect(b.y).toBeLessThan(a.y);
    }
    await run("edit_board", { page_id: page, edits: [{ op: "arrange", how: "align_left", ids: ["a", "b"] }] });
    expect((await at("a")).x).toBe((await at("b")).x);
  });

  it("yanlış işte hiçbir şey değişmez", async () => {
    const { board, fail, space, commands } = open();
    const page = board(...start());
    const before = await space.content(page);
    const edit = (...edits: object[]) => fail("edit_board", { page_id: page, edits });
    expect(await edit({ op: "move", ids: ["a"], dx: 5 }, { op: "delete", ids: ["yok"] })).toContain('edits[1]: There is no item with id "yok"');
    expect(await edit({ op: "delete" })).toContain("needs ids");
    expect(await edit({ op: "change", ids: ["a"] })).toContain("at least one of");
    expect(await edit({ op: "change", ids: ["a", "b"], text: "x" })).toContain("one id at a time");
    expect(await edit({ op: "change", ids: ["r"], text: "x" })).toContain("its kind is image");
    expect(await edit({ op: "change", ids: ["ok"], x: 5 })).toContain("its kind is arrow");
    expect(await edit({ op: "change", ids: ["ok"], to: "a" })).toContain("same box");
    expect(await edit({ op: "move", ids: ["a"] })).toContain("dx or dy");
    expect(await edit({ op: "arrange" })).toContain("needs how");
    expect(await edit({ op: "move", ids: ["a"], dx: 0 })).toContain("Nothing changed");
    expect(await edit(...Array.from({ length: 3 }, () => ({ op: "move", ids: ["a"], dx: 100_000 })))).toContain("must stay between");
    expect(await fail("edit_board", { page_id: commands.createPage({ title: "Yazı" }), edits: [{ op: "delete", ids: ["a"] }] })).toContain("not a whiteboard");
    expect(await space.content(page)).toEqual(before);
  });

  it("tanınmayan öğeleri olan tahta değiştirilmez, kaybolmaz", async () => {
    const { board, fail, space } = open();
    const page = board();
    const content = { v: 1, items: [box("a"), { ...box("z"), type: "hologram" }] } as unknown as Json;
    space.putContent(page, content);
    expect(await fail("edit_board", { page_id: page, edits: [{ op: "delete", ids: ["a"] }] })).toContain("does not know");
    expect(await space.content(page)).toEqual(content);
  });

  it("onay kartı kullanıcının dilinde ne olacağını söyler", async () => {
    const { board, gate, call, boards } = open("tr", "ask");
    const page = board(...start());
    await boards.get(page);
    const waiting = (count: number) => vi.waitFor(() => expect(gate.asked).toHaveLength(count));
    void call("edit_board", { page_id: page, edits: [{ op: "delete", ids: ["a", "c"] }, { op: "change", ids: ["b"], text: "Üç" }] });
    await waiting(1);
    void call("draw_outline", { title: "Plan", tree: { text: "Kök", children: Array.from({ length: 30 }, (_, i) => ({ text: `Dal ${i}` })) } });
    await waiting(2);
    void call("draw_board", { page_id: page, items: [{ type: "note", x: 0, y: 700, text: "Not" }] });
    await waiting(3);
    const [edit, outline, draw] = gate.asked.map(({ about }) => about);
    expect(edit).toEqual({ title: "“Tahta” tahtasını değiştirme", detail: "Silme: 2 öğe (“Bir”)\nÖğe değiştirme: 1 öğe (“İki”) → “Üç”" });
    expect(outline!.title).toBe("Yeni tahta: Plan");
    expect(outline!.detail!.split("\n")).toHaveLength(21);
    expect(outline!.detail).toContain("… ve 11 satır daha");
    expect(draw).toEqual({ title: "“Tahta” tahtasına çizim ekleme", detail: "• Not" });
    for (const { id } of gate.asked) gate.decide(id, false);
  });

  it("var olan tahtaya anahat eklemek çizim izni ister", async () => {
    const { board, gate, space, run, fail } = open();
    const page = board(...start());
    writeAccess(space, { ...readAccess(space), all: { ...readAccess(space).all, draw: "off" } });
    expect(await fail("draw_outline", { page_id: page, tree: { text: "Kök" } })).toContain('"draw"');
    await run("draw_outline", { title: "Yeni", tree: { text: "Kök" } });
    expect(gate.work).toHaveLength(1);
  });
});
