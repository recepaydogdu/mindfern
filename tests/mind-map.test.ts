import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { arrowStep, type Branch, canCarry, carryTo, DRAFT, FIRST, firstOpen, growTree, pageLinks, pathTo, placeTree, ROOT, type Shape, type Source, SPROUT } from "../src/map/branches";
import { pickColors } from "../src/map/paint";
import type { Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

type Tree = Record<string, string[]>;
const from = (tree: Tree, crowded: string[] = []): Source => ({ children: (id) => tree[id] ?? [], crowd: (id) => crowded.includes(id) });
const all = (tree: Tree) => new Set(Object.keys(tree));
/** Gerçek yazı yerine değişen boylarda kutular. */
const size = ({ id, depth }: Branch) => ({ w: 60 + ((id.charCodeAt(id.length - 1) * 37) % 180), h: depth === 0 ? 58 : depth === 1 ? 46 : 33 });
const grow = (source: Source, shape: Partial<Shape> = {}, narrow = false, sides = new Map<string, 1 | -1>()) => {
  const list = growTree(source, { root: ROOT, open: new Set(), shown: new Map(), ...shape });
  placeTree(list, size, { narrow, sides });
  return list;
};
const overlaps = (list: readonly Branch[]) => {
  const found: string[] = [];
  list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) if (a.x < b.x + b.w && b.x < a.x + a.w && a.y - a.h / 2 < b.y + b.h / 2 - 0.01 && b.y - b.h / 2 < a.y + a.h / 2 - 0.01) found.push(`${a.id}/${b.id}`);
  });
  return found;
};
const big = (count: number, mains: number): Tree => {
  const tree: Tree = { [ROOT]: [] };
  for (let i = 0; i < count; i++) (tree[i < mains ? ROOT : `p${(i * 7919) % Math.min(i, Math.ceil(count / 6))}`] ??= []).push(`p${i}`);
  return tree;
};
const deep: Tree = { [ROOT]: ["d1"], ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`d${i + 1}`, [`d${i + 2}`, `y${i + 2}`]])) };
const SMALL: Tree = { [ROOT]: ["a", "b", "c", "d"], a: ["a1", "a2", "a3"], a2: ["a21"], c: ["c1", "c2"] };

describe("dalların yeri", () => {
  it.each([5, 60, 300, 1000])("%i sayfada iki ad üst üste gelmez", (count) => {
    const tree = big(count, Math.min(count, 14));
    const shown = new Map(Object.keys(tree).map((id) => [id, 500]));
    for (const narrow of [false, true]) {
      const list = grow(from(tree), { open: all(tree), shown }, narrow);
      expect(list).toHaveLength(count + 1);
      expect(overlaps(list)).toEqual([]);
    }
  });

  it("sekiz düzeyde ve seksen sayfalık dalda da üst üste gelmez", () => {
    expect(Math.max(...grow(from(deep), { open: all(deep) }).map(({ depth }) => depth))).toBe(8);
    expect(overlaps(grow(from(deep), { open: all(deep) }))).toEqual([]);
    const crowd: Tree = { [ROOT]: ["k", "l"], k: Array.from({ length: 80 }, (_, i) => `k${i}`) };
    const list = grow(from(crowd), { open: all(crowd) });
    expect(list.filter(({ parent }) => parent?.id === "k").map(({ kind, inside }) => [kind, inside]).at(-1)).toEqual(["more", 80 - FIRST]);
    expect(overlaps(grow(from(crowd), { open: all(crowd), shown: new Map([["k", 80]]) }))).toEqual([]);
  });

  it("iki yana dengeli dağılır, sırayı bozmaz", () => {
    const tree: Tree = { [ROOT]: ["a", "b", "c", "d", "e", "f", "g"], ...Object.fromEntries("abcdefg".split("").map((id, i) => [id, Array.from({ length: [6, 6, 5, 6, 6, 4, 4][i]! }, (_, n) => `${id}${n}`)])) };
    const mains = grow(from(tree), { open: all(tree) })[0]!.kids;
    expect(mains.map(({ side }) => side)).toEqual([1, 1, 1, -1, -1, -1, -1]);
    for (const side of [1, -1]) {
      const ys = mains.filter((main) => main.side === side).map(({ y }) => y);
      expect(ys).toEqual(ys.toSorted((a, b) => a - b));
    }
  });

  it("dal açılınca kimse karşı yana geçmez, yeni dal hafif yana gelir", () => {
    const sides = new Map<string, 1 | -1>();
    const before = grow(from(SMALL), {}, false, sides)[0]!.kids.map(({ side }) => side);
    const after = grow(from({ ...SMALL, [ROOT]: ["a", "b", "c", "d", "e"] }), { open: all(SMALL) }, false, sides)[0]!.kids;
    expect(after.slice(0, 4).map(({ side }) => side)).toEqual(before);
    expect(after[4]!.side).toBe(-before[0]!);
  });

  it("kalabalık defterde yalnız sığan düzeyler açık gelir; veritabanı kendiliğinden açılmaz", () => {
    expect(firstOpen(from(SMALL), ROOT, 50)).toEqual(new Set(["a", "c", "a2"]));
    expect(firstOpen(from({ ...SMALL, a2: ["a21", "a22"] }), ROOT, 7)).toEqual(new Set(["a", "c"]));
    expect(firstOpen(from(SMALL), ROOT, 2)).toEqual(new Set(["a"]));
    expect(firstOpen(from(SMALL, ["c"]), ROOT, 50)).toEqual(new Set(["a", "a2"]));
  });

  it("kapalı dal içindeki sayfaların, veritabanı satırlarının sayısını taşır", () => {
    const list = grow(from({ ...SMALL, c1: ["x", "y", "z"] }, ["c1"]));
    expect(Object.fromEntries(list.map(({ id, inside }) => [id, inside]))).toEqual({ [ROOT]: 13, a: 4, b: 0, c: 5, d: 0 });
  });

  it("yeni sayfanın yeri ve boş defterin filizi", () => {
    expect(grow(from(SMALL), { draft: { parent: "a", index: 1 } })[1]!.kids.map(({ id }) => id)).toEqual(["a1", DRAFT, "a2", "a3"]);
    expect(grow(from({}), { sprout: true }).map(({ id }) => id)).toEqual([ROOT, SPROUT]);
  });
});

describe("klavye", () => {
  const list = grow(from(SMALL), { open: new Set(["a"]) }, false, new Map([["a", 1], ["b", 1], ["c", -1], ["d", -1]]));
  const step = (id: string, key: string, narrow = false) => arrowStep(list, id, key, narrow);
  it("oklar baktığı yöne gider; kapalı dalı önce açar", () => {
    expect(step(ROOT, "ArrowLeft")).toMatchObject({ to: expect.stringMatching(/[cd]/) });
    expect([step("a", "ArrowRight"), step("a", "ArrowLeft"), step("a1", "ArrowLeft")]).toEqual([{ to: "a2" }, { to: ROOT }, { to: "a" }]);
    expect([step("c", "ArrowLeft"), step("c", "ArrowRight")]).toEqual([{ open: "c" }, { to: ROOT }]);
    expect([step("a1", "ArrowDown"), step("a3", "ArrowDown"), step("a", "ArrowDown"), step("b", "ArrowUp")]).toEqual([{ to: "a2" }, undefined, { to: "b" }, { to: "a" }]);
    expect([step("b", "ArrowRight"), step("a2", "Home"), step("a2", "End")]).toEqual([undefined, { to: ROOT }, { to: "d" }]);
  });
  it("dar ekranda oklar satır satır iner", () => {
    expect([step("a", "ArrowDown", true), step("b", "ArrowUp", true), step("a", "ArrowLeft", true), step("a1", "ArrowLeft", true), step("c", "ArrowRight", true)]).toEqual([{ to: "a1" }, { to: "a3" }, { close: "a" }, { to: "a" }, { open: "c" }]);
  });
});

describe("taşıma", () => {
  const page = (id: string, parent: string | null, more: Partial<Page> = {}) => ({ id, kind: "page", title: id, icon: null, cover: null, parent, position: `a${id.charCodeAt(0) % 10}`, props: null, fields: null, views: null, style: null, pinned: false, locked: false, template: false, created_at: 0, edited_at: 0, trashed_at: null, ...more }) as Page;
  const make = () => new Workspace({ pages: [page("a", null), page("b", "a"), page("c", "b"), page("d", null), page("t", null, { kind: "database" }), page("r", "t")], settings: {} } as never, { apply: async () => {}, content: async () => null });
  it("kendi altına, durduğu yere, veritabanına taşınmaz; satır yerinden çıkmaz", () => {
    const space = make();
    expect([carryTo(space, "a", "a"), carryTo(space, "a", "b"), carryTo(space, "a", "c"), carryTo(space, "b", "a"), carryTo(space, "a", ROOT), carryTo(space, "a", "t"), carryTo(space, "r", "a")]).toEqual(Array(7).fill(undefined));
    expect([canCarry(space, "a"), canCarry(space, "r")]).toEqual([true, false]);
    expect([carryTo(space, "d", "a"), carryTo(space, "c", ROOT)]).toEqual([{ parent: "a", index: 1 }, { parent: null, index: 3 }]);
  });
  it("bırakılan yere gider ve geri alınır", () => {
    const space = make();
    const commands = new Commands(space);
    const { parent, index } = carryTo(space, "b", "d")!;
    const undo = commands.movePage("b", parent, index);
    expect([space.page("b")!.parent, space.page("c")!.parent]).toEqual(["d", "b"]);
    undo();
    expect(space.page("b")!.parent).toBe("a");
  });
});

describe("bağlantılar ve renkler", () => {
  it("eşzamanlı içeriği gösteren sayfalar birbirine bağlanır; ikili bir kez sayılır", () => {
    const shared = (id: string) => id === "s";
    expect(pageLinks([["a", "b"], ["b", "a"], ["a", "s"], ["c", "s"], ["s", "d"]], shared)).toEqual([["a", "b"], ["a", "c"], ["a", "d"], ["c", "d"]]);
  });
  it("kapalı üstler kökten başlar, döngüde takılmaz", () => {
    const parents: Record<string, string> = { a: ROOT, b: "a", x: "y", y: "x" };
    expect(pathTo("b", (id) => parents[id])).toEqual([ROOT, "a"]);
    expect(pathTo("x", (id) => parents[id])).toEqual(["x", "y"]);
  });
  it("ilk sekiz dalın rengi ayrıdır, eklenen dal öbürlerinin rengini değiştirmez", () => {
    const known = new Map();
    pickColors([{ id: "a", color: "blue" }, { id: "b", color: "blue" }, { id: "c" }, ..."defgh".split("").map((id) => ({ id }))], known);
    expect(known.get("a")).toBe("blue");
    expect(new Set(known.values()).size).toBe(8);
    const before = [...known];
    pickColors([{ id: "yeni" }, { id: "a" }, { id: "b" }], known);
    expect([...known].slice(0, 8)).toEqual(before);
  });
});
