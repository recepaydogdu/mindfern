import { describe, expect, it } from "vitest";
import { align, flow, grid, outline, outward } from "../src/board/arrange";
import { Board, Boards, STEPS } from "../src/board/board";
import { relink } from "../src/editor/format";
import { Workspace } from "../src/store/workspace";
import { type Arrow, type Box, boxesOf, arrowRoute, copies, isBox, type Item, moved, readItems, resized, restack, stroke, strokePath, summarizeBoard, twins, without, withArrows } from "../src/board/model";
import { snap } from "../src/board/snap";

const box = (id: string, x = 0, y = 0, more: Partial<Box> = {}): Box => ({ id, type: "rect", x, y, w: 100, h: 50, ...more });
const link = (id: string, from: string, to: string): Arrow => ({ id, type: "arrow", from: { item: from }, to: { item: to } });
const at = (items: readonly Item[], id: string) => {
  const { x, y } = items.find((item) => item.id === id) as Box;
  return [x, y];
};
const all = (items: readonly Item[]) => new Set(items.map(({ id }) => id));

describe("ortadan dışa dizme", () => {
  it("dallar iki yana ayrılır, orta kutu arada kalır; oksuz tahta ızgara olur", () => {
    const items = [box("m"), ...["a", "b", "c", "d"].map((id, i) => box(id, 0, i * 9)), box("a1"), ...["a", "b", "c", "d"].map((id) => link(`m${id}`, "m", id)), link("aa", "a", "a1")];
    const placed = outward(items);
    const [middle] = at(placed, "m") as [number];
    const xs = ["a", "b", "c", "d"].map((id) => at(placed, id)[0]! - middle);
    expect(xs.filter((x) => x > 100)).toHaveLength(2);
    expect(xs.filter((x) => x < -100)).toHaveLength(2);
    expect(Math.abs(at(placed, "a1")[0]! - middle)).toBeGreaterThan(Math.abs(xs[0]!));
    expect(outward([box("x"), box("y")])).toEqual(grid([box("x"), box("y")], new Set(["x", "y"])));
  });
});

describe("tahta kaydı", () => {
  it("bozuk öğeler ve ucu olmayan oklar atlanır, sağlamlar kalır", () => {
    const items = readItems([
      box("a"),
      box("a", 5),
      null,
      { id: "x", type: "rect", x: "1", y: 0, w: 1, h: 1 },
      { id: "i", type: "image", x: 0, y: 0, w: 1, h: 1, file: "../gizli" },
      { ...box("b"), color: "javascript", size: "xl", text: "" },
      link("k", "a", "b"),
      link("m", "a", "yok"),
      { id: "z", type: "arrow", from: { x: 1, y: 2 }, to: { x: Number.NaN, y: 1 } },
    ]);
    expect(items.map(({ id }) => id)).toEqual(["a", "b", "k"]);
    expect(items[1]).toEqual(box("b"));
    expect(readItems("yok")).toEqual([]);
  });

  it("yazılar aranır, sayfa kartları bağ sayılır", () => {
    const items = [box("a", 0, 0, { text: "Elma" }), { ...box("p"), type: "page" as const, page: "s1" }, { ...link("k", "a", "p"), text: "gider" }];
    expect(summarizeBoard({ v: 1, items })).toEqual({ text: "Elma\ngider", links: ["s1"], tasks: [] });
  });
});

describe("oklar", () => {
  it("bağlı kutuyu izler ve bakan kenardan çıkar", () => {
    const items = [box("a"), box("b", 300), link("k", "a", "b")];
    const path = (list: readonly Item[]) => arrowRoute(list[2] as Arrow, boxesOf(list));
    expect(path(items)).toMatchObject({ from: { x: 100, y: 25 }, to: { x: 300, y: 25 } });
    expect(path(moved(items, new Set(["b"]), { x: -300, y: 400 }))).toMatchObject({ from: { x: 50, y: 50 }, to: { x: 50, y: 400 } });
  });

  it("karşılıklı iki ok üst üste binmez", () => {
    const items = [box("a"), box("b", 300), link("k", "a", "b"), link("m", "b", "a")];
    expect([...twins(items)]).toEqual(["k", "m"]);
    const [first, second] = [items[2], items[3]].map((arrow) => arrowRoute(arrow as Arrow, boxesOf(items), true));
    expect(first!.from.y).not.toBe(second!.to.y);
    expect(first!.from.y).toBe(first!.to.y);
  });

  it("kutu silinince oku da gider; kopyada iç oklar kopyaya bağlanır", () => {
    const items = [box("a"), box("b", 300), box("c", 600), link("k", "a", "b"), link("m", "b", "c")];
    expect(without(items, new Set(["b"])).map(({ id }) => id)).toEqual(["a", "c"]);
    const copy = copies(withArrows(items, new Set(["a", "b"])), { x: 10, y: 10 });
    expect(copy.map(({ type }) => type)).toEqual(["rect", "rect", "arrow"]);
    expect((copy[2] as Arrow).from).toEqual({ item: copy[0]!.id });
    expect(copy.some(({ id }) => ["a", "b", "k"].includes(id))).toBe(false);
    const alone = withArrows(items, new Set(["m"]))[0] as Arrow;
    expect(alone.from).toEqual({ x: 400, y: 25 });
  });
});

describe("düzenleme", () => {
  it("100 adım geri alınır, 101. alınmaz; yinelenir", () => {
    const board = new Board([box("a")]);
    for (let i = 1; i <= STEPS + 5; i++) board.change(moved(board.items, new Set(["a"]), { x: 1, y: 0 }));
    let count = 0;
    while (board.canUndo) {
      board.undo();
      count++;
    }
    expect([count, at(board.items, "a")[0]]).toEqual([100, 5]);
    while (board.canRedo) board.redo();
    expect(at(board.items, "a")[0]).toBe(105);
  });

  it("sürükleme tek adımdır; vazgeçilince iz bırakmaz", () => {
    const board = new Board([box("a")]);
    for (const x of [1, 2, 3]) board.show(moved(board.start, new Set(["a"]), { x, y: 0 }));
    board.finish();
    expect(at(board.items, "a")[0]).toBe(3);
    board.show(moved(board.start, new Set(["a"]), { x: 50, y: 0 }));
    board.cancel();
    expect(at(board.items, "a")[0]).toBe(3);
    board.undo();
    expect([at(board.items, "a")[0], board.canUndo]).toEqual([0, false]);
  });

  it("aynı anahtarlı değişiklikler birleşir, silinen öğe seçili kalmaz", () => {
    const board = new Board([box("a"), box("b")]);
    board.choose(["a"]);
    board.change(moved(board.items, board.chosen, { x: 4, y: 0 }), { key: "itme" });
    board.change(moved(board.items, board.chosen, { x: 4, y: 0 }), { key: "itme" });
    board.undo();
    expect(at(board.items, "a")[0]).toBe(0);
    board.change(without(board.items, board.chosen));
    expect(board.chosen.size).toBe(0);
  });

  it("öne alma, oranlı boyutlandırma ve kalem", () => {
    expect(restack([box("a"), box("b"), box("c")], new Set(["a"]), true).map(({ id }) => id)).toEqual(["b", "c", "a"]);
    expect(resized(box("a"), "se", { x: 100, y: 0 }, true)).toEqual({ x: 0, y: 0, w: 200, h: 100 });
    expect(resized(box("a"), "nw", { x: 500, y: 500 }, false)).toEqual({ x: 76, y: 26, w: 24, h: 24 });
    const line = stroke([{ x: 10, y: 10 }, { x: 60, y: 35 }, { x: 110, y: 10 }])!;
    expect(line).toMatchObject({ x: 10, y: 10, w: 100, h: 25, points: [0, 0, 0.5, 1, 1, 0] });
    expect(strokePath(line)).toMatch(/^M0 0Q50 25 /);
    expect(stroke([])).toBeUndefined();
  });

  it("yakın kenara yapışır, uzağa yapışmaz", () => {
    const area = { x: 104, y: 300, w: 80, h: 40 };
    const near = snap(area, [box("a", 100, 0)], 6);
    expect([near.x, near.y]).toEqual([-4, 0]);
    expect(near.guides).toEqual([{ axis: "x", at: 100, from: 0, to: 340 }]);
    expect(snap({ ...area, x: 107 }, [box("a", 100, 0, { w: 400 })], 6).x).toBe(0);
  });
});

describe("dizme", () => {
  it("hizalar ve ızgaraya dizer", () => {
    const items = [box("a", 0, 0), box("b", 40, 200, { w: 60 }), box("c", 300, 90)];
    expect(at(align(items, new Set(["a", "b"]), "right"), "b")).toEqual([40, 200]);
    expect(at(align(items, all(items), "right"), "b")).toEqual([340, 200]);
    expect(at(align(items, all(items), "left"), "c")).toEqual([0, 90]);
    const placed = grid(items, all(items));
    expect(["a", "c", "b"].map((id) => at(placed, id))).toEqual([[0, 0], [124, 0], [0, 74]]);
  });

  it("oklara göre dizer; döngüde takılmaz, kutular üst üste gelmez", () => {
    const items: Item[] = [box("a"), box("b"), box("c"), box("d"), link("1", "a", "b"), link("2", "a", "c"), link("3", "c", "d"), link("4", "d", "a")];
    for (const direction of ["right", "down", "left", "up"] as const) {
      const placed = flow(items, all(items), direction).filter(isBox);
      for (const one of placed) for (const other of placed) if (one !== other) expect(one.x + one.w <= other.x || other.x + other.w <= one.x || one.y + one.h <= other.y || other.y + other.h <= one.y).toBe(true);
    }
    const right = flow(items.slice(0, -1), all(items), "right");
    expect(at(right, "b")[0]).toBe(190);
    expect(at(right, "d")[0]).toBe(380);
    expect(at(flow(items.slice(0, -1), all(items), "left"), "d")[0]).toBe(0);
  });

  it("sayfanın başlık ve maddeleri bağlı kutular olur", () => {
    const line = (id: string, type: string, text: string, more = {}) => ({ id, type, content: [{ text }], ...more });
    const items = outline("Plan", { v: 1, blocks: [line("1", "heading", "Bir", { props: { level: 1 } }), line("2", "bullet", "Alt", { children: [line("3", "todo", "Daha alt")] }), line("4", "heading", "Küçük", { props: { level: 2 } }), line("5", "text", "Yazı")] }, String);
    const names = new Map(items.filter(isBox).map(({ id, text }) => [id, text]));
    const pairs = items.flatMap((item) => (item.type === "arrow" ? [[names.get((item.from as { item: string }).item), names.get((item.to as { item: string }).item)]] : []));
    expect(pairs).toEqual([["Plan", "Bir"], ["Bir", "Alt"], ["Alt", "Daha alt"], ["Bir", "Küçük"]]);
    expect(outline("Boş", null, String)).toHaveLength(1);
  });
});

describe("açık tahtalar", () => {
  const stored = (...items: Item[]) => ({ v: 1, items }) as never;
  const open = (content: never) => new Boards(new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => content }));

  it("başka sekmede çizilen açık tahtaya kaydedilmeden gelir, geri alma onu silmez", async () => {
    const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => stored(box("a")) });
    const boards = new Boards(space);
    const board = await boards.get("t");
    await boards.refresh("t", stored(box("a"), box("b")));
    expect([board.items.map(({ id }) => id), space.saver.status.state === "pending"]).toEqual([["a", "b"], false]);
    board.undo();
    expect(board.items).toHaveLength(2);
    await boards.refresh("kapalı", stored(box("c")));
    expect([boards.isOpen("t"), boards.isOpen("kapalı")]).toEqual([true, false]);
  });

  it("geri dönünce aynı tahta gelir; eski sürüm geri alınabilir", async () => {
    const boards = open(stored(box("a")));
    const board = await boards.get("t");
    expect(await boards.get("t")).toBe(board);
    await boards.replace("t", stored(box("b")));
    expect(board.items.map(({ id }) => id)).toEqual(["b"]);
    board.undo();
    expect(board.items.map(({ id }) => id)).toEqual(["a"]);
  });

  it("tanınmayan kayıt boş tahta sanılmaz", async () => {
    await expect(open({ v: 2, items: [] } as never).get("t")).rejects.toThrow();
    await expect(open({ v: 1, blocks: [] } as never).get("t")).rejects.toThrow();
  });

  it("sayfa çoğaltılınca kartlar kopyadaki sayfaları gösterir", () => {
    const card = { ...box("p"), type: "page" as const, page: "eski" };
    expect(relink(stored(card), new Map([["eski", "yeni"]]))).toEqual({ v: 1, items: [{ ...card, page: "yeni" }] });
  });
});
