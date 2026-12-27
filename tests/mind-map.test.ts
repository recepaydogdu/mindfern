import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { arrowStep, blockOf, type Branch, canCarry, carryTo, DRAFT, FIRST, firstOpen, growTree, nudge, pageLinks, pathTo, type Place, placeAt, placeTree, readPlaces, ROOT, shifted, sideAt, type Shape, type Source, SPROUT } from "../src/map/branches";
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
const laid = (tree: Tree, places: Map<string, Place>, narrow = false, shape: Partial<Shape> = {}) => {
  const list = growTree(from(tree), { root: ROOT, open: all(tree), shown: new Map(), ...shape });
  placeTree(list, size, { narrow, sides: new Map(), places, width: 390 });
  return { list, at: (id: string) => list.find((each) => each.id === id)! };
};
/** Maddeyi verilen yere bırakır ve saklanan yerini döndürür. */
const dropAt = (list: Branch[], id: string, x: number, y: number, narrow = false): Place => {
  const head = list.find((each) => each.id === id)!;
  return placeAt(list, shifted(blockOf(list, head).map((branch) => ({ branch, x: branch.x, y: branch.y, side: branch.side })), x, y, narrow ? 1 : sideAt(head, x, head.parent!, head.side)), narrow);
};
const overlaps = (list: readonly Branch[]) => {
  const found: string[] = [];
  list.forEach((a, i) => {
    // Yarım noktalık değme gözle görülmez; saklanan yerler yuvarlanır.
    for (const b of list.slice(i + 1)) if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y - a.h / 2 < b.y + b.h / 2 - 0.5 && b.y - b.h / 2 < a.y + a.h / 2 - 0.5) found.push(`${a.id}/${b.id}`);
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
  const rows = grow(from(SMALL), { open: new Set(["a"]) }, true);
  const step = (id: string, key: string, narrow = false) => arrowStep(narrow ? rows : list, id, key, narrow);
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

describe("elle oynatılan maddeler", () => {
  const spots = (list: readonly Branch[], but: string[] = []) => Object.fromEntries(list.filter(({ id }) => !but.includes(id)).map(({ id, x, y }) => [id, [x, y]]));

  it("altındakilerle birlikte bırakıldığı yerde kalır, öbürleri kımıldamaz", () => {
    const { list, at } = laid(SMALL, new Map());
    const [a, a2] = [at("a"), at("a2")];
    const gap = [a2.x - a.x, a2.y - a.y];
    const place = dropAt(list, "a", a.x + 700, a.y - 400);
    const after = laid(SMALL, new Map([["a", place]]));
    expect(Math.hypot(after.at("a").x - a.x - 700, after.at("a").y - a.y + 400)).toBeLessThan(0.1);
    expect([after.at("a2").x - after.at("a").x, after.at("a2").y - after.at("a").y].map(Math.round)).toEqual(gap.map(Math.round));
    const block = ["a", "a1", "a2", "a21", "a3"];
    expect(spots(after.list, block)).toEqual(spots(list, block));
  });

  it("kökün öbür yanına geçen dal o yana açılır", () => {
    const { list, at } = laid(SMALL, new Map());
    const a = at("a");
    const after = laid(SMALL, new Map([["a", dropAt(list, "a", -a.x - a.w - 600, 500)]]));
    for (const id of ["a", "a1", "a2", "a21"]) expect(after.at(id).side).toBe(-a.side);
    expect((after.at("a1").x - after.at("a").x) * after.at("a").side).toBeGreaterThan(0);
    expect(overlaps(after.list)).toEqual([]);
  });

  it("araya sayfa eklenince üst dalına göre yerini korur", () => {
    const { list, at } = laid(SMALL, new Map());
    const place = dropAt(list, "a3", at("a3").x + 60, at("a3").y + 300);
    const more = { ...SMALL, a: ["a0", "a1", "a2", "a3", "a4", "a5"] };
    const [one, two] = [laid(SMALL, new Map([["a3", place]])), laid(more, new Map([["a3", place]]))];
    expect(two.at("a3").y - two.at("a").y).toBeCloseTo(one.at("a3").y - one.at("a").y);
    expect(overlaps(two.list)).toEqual([]);
  });

  it("sonradan açılan dal maddenin üstüne gelirse madde boş yere çekilir; kapanınca geri döner", () => {
    const tree: Tree = { [ROOT]: ["a", "b"], a: Array.from({ length: 10 }, (_, i) => `a${i}`), b: ["b1"] };
    const closed = { open: new Set<string>() };
    const { list, at } = laid(tree, new Map(), false, closed);
    const a = at("a");
    const places = new Map([["b", dropAt(list, "b", a.x + a.side * 180, a.y + 60)]]);
    const before = laid(tree, places, false, closed);
    expect(overlaps(before.list)).toEqual([]);
    const opened = laid(tree, places, false, { open: new Set(["a"]) });
    expect(overlaps(opened.list)).toEqual([]);
    expect([opened.at("b").x, opened.at("b").y]).not.toEqual([before.at("b").x, before.at("b").y]);
    expect(spots(laid(tree, places, false, closed).list)).toEqual(spots(before.list));
  });

  it("elle üst üste bırakılan orada kalır, başkasıyla üst üste gelmez", () => {
    const { list, at } = laid(SMALL, new Map());
    const place = dropAt(list, "a3", at("a1").x + 5, at("a1").y + 9);
    expect(place.over).toEqual(["a1"]);
    const after = laid(SMALL, new Map([["a3", place]]));
    expect(overlaps(after.list)).toEqual(["a1/a3"]);
    expect(after.at("a3").y).toBeCloseTo(at("a1").y + 9);
  });

  it.each([60, 300])("%i sayfada rastgele oynatmalar üst üste getirmez", (count) => {
    const tree = big(count, 12);
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const narrow of [false, true]) {
      const { list } = laid(tree, new Map(), narrow);
      const places = new Map<string, Place>();
      for (let i = 0; i < 25; i++) {
        const branch = list[1 + Math.floor(random() * (list.length - 1))]!;
        if (branch.kind !== "page") continue;
        const { over: _, ...place } = dropAt(list, branch.id, (random() - 0.5) * 1600, (random() - 0.5) * 1600, narrow);
        places.set(branch.id, place);
      }
      expect(overlaps(laid(tree, places, narrow).list)).toEqual([]);
    }
  });

  it("dar ekranda satırlar oynatılana yer açar; oklar görünen sırayı izler", () => {
    const { list, at } = laid(SMALL, new Map(), true);
    const after = laid(SMALL, new Map([["a3", nudge(list, at("a3"), { x: 20, y: -3 * 33 }, true)]]), true);
    expect(after.list.toSorted((a, b) => a.y - b.y).map(({ id }) => id).slice(0, 6)).toEqual([ROOT, "a", "a3", "a1", "a2", "a21"]);
    expect(after.at("a3").x).toBeGreaterThanOrEqual(at("a3").x);
    expect(overlaps(after.list)).toEqual([]);
    expect(arrowStep(after.list, "a", "ArrowDown", true)).toEqual({ to: "a3" });
  });

  it("başka dala taşınan sayfanın eski yeri geçmez; bozuk kayıt atlanır", () => {
    const { list, at } = laid(SMALL, new Map());
    const places = new Map([["a3", dropAt(list, "a3", at("a3").x, at("a3").y + 500)]]);
    const other = { ...SMALL, a: ["a1", "a2"], c: ["c1", "c2", "a3"] };
    expect(spots(laid(other, places).list)).toEqual(spots(laid(other, new Map()).list));
    expect([...readPlaces({ a: { in: ROOT, side: -1, x: 3, y: 4, over: ["b", 5] }, b: { in: ROOT, x: "3", y: 1 }, c: null, d: { in: ROOT, x: 1e9, y: 0 } })]).toEqual([["a", { in: ROOT, side: -1, x: 3, y: 4, over: ["b"] }]]);
    expect(readPlaces(undefined).size).toBe(0);
  });

  it("⌘Z oynatmayı, sayfa işleriyle aynı sırada geri alır", () => {
    let place = 0;
    const commands = new Commands(new Workspace({ pages: [], settings: {} } as never, { apply: async () => {} } as never));
    const to = (next: number, key?: string) => {
      const was = place;
      return commands.aside({ undo: () => (place = was), redo: () => (place = next) }, key);
    };
    to(1);
    to(2, "a");
    to(3, "a");
    expect([commands.undo(), place]).toEqual([true, 1]);
    expect([commands.redo(), place]).toEqual([true, 3]);
    commands.undo();
    const revert = to(5);
    to(6);
    expect([revert(), place]).toEqual([true, 1]);
    expect([commands.undo(), place]).toEqual([true, 5]);
  });
});
