import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEditor } from "../src/editor/documents";
import { type EditorBlock, fromStored, linkMention, type StoredContent, toStored } from "../src/editor/format";
import type { Editor } from "../src/editor/schema";
import { around, buildGraph, Layout } from "../src/map/layout";
import { markNote } from "../src/notes/mark";
import { Notes } from "../src/notes/notes";
import type { Json, Note, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const content = (...blocks: StoredContent["blocks"]): StoredContent => ({ v: 1, blocks });

describe("metne bağlı not", () => {
  let editor: Editor;
  const find = (word: string) => {
    let at = -1;
    editor.prosemirrorState.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes(word)) at = pos + node.text!.indexOf(word);
    });
    return { from: at, to: at + word.length };
  };
  const type = (text: string, from: number, to = from) => editor.transact((tr) => void tr.insertText(text, from, to));
  const noted = (id = "n1") => {
    const stored = toStored(editor.document as EditorBlock[]);
    return stored.blocks.flatMap(({ content = [] }) => content.flatMap((item) => ("text" in item && item.note?.split(" ").includes(id) ? [item.text] : []))).join("|");
  };
  beforeEach(() => {
    editor = createEditor(fromStored(content({ id: "a", type: "text", content: [{ text: "sabah bahçede kahve içtim" }] }, { id: "b", type: "text", content: [{ text: "ikinci satır" }] }) as unknown as Json), "tr", () => {});
    const { from, to } = find("kahve");
    expect(markNote(editor, from, to, "n1")).toBe(true);
  });

  it("önüne, içine ve arkasına yazılınca yerinde kalır", () => {
    type("Dün ", 3);
    expect(noted()).toBe("kahve");
    const { from, to } = find("kahve");
    type(" ve çay", to);
    expect(noted()).toBe("kahve");
    type("koyu ", from + 2);
    expect(noted()).toBe("kakoyu hve");
  });

  it("saklanıp okununca, blok taşınınca ve geri alınınca durur", () => {
    const stored = toStored(editor.document as EditorBlock[]);
    expect(toStored(fromStored(stored as unknown as Json))).toEqual(stored);
    const [a, b] = editor.document;
    editor.removeBlocks([a!]);
    editor.insertBlocks([a!], b!, "after");
    expect(noted()).toBe("kahve");
    editor.undo();
    editor.undo();
    expect(noted()).toBe("kahve");
  });

  it("üst üste gelen iki not birbirini silmez", () => {
    const { from } = find("kahve");
    markNote(editor, from + 2, from + 11, "n2");
    expect([noted("n1"), noted("n2")]).toEqual(["ka|hve", "hve| içtim"]);
  });
});

describe("not deposu", () => {
  const make = (saved: Note[] = []) => {
    const ops: Op[] = [];
    const space = new Workspace({ pages: [], settings: {} }, { apply: async (list) => void ops.push(...list), content: async () => null });
    return { ops, space, notes: new Notes(space, async () => saved) };
  };

  it("ekler, yanıtlar, çözer, siler ve geri getirir", async () => {
    const { ops, space, notes } = make();
    await notes.open("p");
    const id = notes.add("p", "bak", { anchor: { block: "a", quote: "kahve" } });
    notes.add("p", "baktım", { parent: id });
    expect(notes.threads("p").map(({ note, replies }) => [note.text, replies.map(({ text }) => text)])).toEqual([["bak", ["baktım"]]]);
    notes.resolve("p", id, true);
    expect(notes.unresolved("p")).toEqual([]);
    notes.resolve("p", id, false);
    const undo = notes.remove("p", id);
    expect(notes.threads("p")).toEqual([]);
    undo();
    expect(notes.threads("p")[0]!.replies).toHaveLength(1);
    await space.saver.flush();
    expect(ops.filter(({ op }) => op === "erase")).toEqual([{ op: "erase", table: "comments", ids: expect.arrayContaining([id]) }]);
  });

  it("okuma sürerken yazılan not kaybolmaz; okunamayan yeniden denenir", async () => {
    const old: Note = { id: "eski", page: "p", parent: null, anchor: null, text: "eski", created_at: 1, resolved_at: null };
    const { notes } = make([old]);
    const opening = notes.open("p");
    notes.add("p", "yeni");
    await opening;
    expect(notes.threads("p").map(({ note }) => note.text)).toEqual(["eski", "yeni"]);
    const { space } = make();
    const read = vi.fn().mockRejectedValueOnce(new Error("disk")).mockResolvedValue([old]);
    const failing = new Notes(space, read);
    await expect(failing.open("p")).rejects.toThrow();
    await failing.open("p");
    expect(failing.threads("p")).toHaveLength(1);
  });
});

describe("adı geçeni bağlama", () => {
  it("bütün sözcüğü bulur, biçimi korur, yalnız ilkini bağlar", () => {
    const given = content(
      { id: "a", type: "text", content: [{ text: "ışıklı elmalar" }, { text: "Işıklı Elma", link: "https://a.b" }] },
      { id: "c", type: "code", content: [{ text: "ışıklı elma" }] },
      { id: "b", type: "bullet", content: [{ text: "Dün IŞIKLI ELMA'yı ve ışıklı elma", bold: true }] },
    );
    const { blocks } = linkMention(given, " Işıklı Elma ", "p")!;
    expect(blocks.slice(0, 2)).toEqual(given.blocks.slice(0, 2));
    expect(blocks[2]!.content).toEqual([{ text: "Dün ", bold: true }, { page: "p" }, { text: "'yı ve ışıklı elma", bold: true }]);
    expect(linkMention(given, "yok", "p")).toBeUndefined();
  });

  it("tablonun ve iç blokların içine de bakar", () => {
    const given = content({ id: "a", type: "toggle", children: [{ id: "t", type: "table", table: { columns: [null], rows: [[{ content: [{ text: "bahçe" }] }]] } }] });
    expect(linkMention(given, "Bahçe", "p")!.blocks[0]!.children![0]!.table!.rows[0]![0]!.content).toEqual([{ page: "p" }]);
  });
});

describe("harita", () => {
  const pages = [
    { id: "a", parent: null },
    { id: "b", parent: "a" },
    { id: "c", parent: null },
    { id: "d", parent: null },
    { id: "e", parent: null },
  ];
  const links = [["a", "b"], ["b", "c"], ["c", "b"], ["c", "d"], ["a", "yok"]] as [string, string][];

  it("aynı ikiliyi bir kez çizer; alt sayfalar ve bağsızlar ayrı açılır", () => {
    const linked = buildGraph({ pages, links, children: false, loose: false });
    expect([linked.ids, linked.links]).toEqual([["a", "b", "c", "d"], 3]);
    expect(buildGraph({ pages, links, children: true, loose: true }).ids).toHaveLength(5);
    expect(buildGraph({ pages, links: [], children: true, loose: false })).toMatchObject({ ids: ["a", "b"], links: 0 });
    expect(buildGraph({ pages, links: [], children: false, loose: false, always: "e" }).ids).toEqual(["e"]);
  });

  it("iki adım çevreyi bulur", () => {
    const graph = buildGraph({ pages, links, children: false, loose: false });
    expect([...around(graph, 0)].map((i) => graph.ids[i])).toEqual(["a", "b", "c"]);
  });

  it("1.000 sayfada bir adım bir kareden kısa sürer ve yerleşim durulur", () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, parent: i > 40 ? `p${i % 40}` : null }));
    const ties = many.slice(1).map(({ id }, i) => [id, `p${(i * 7) % 300}`] as [string, string]);
    const layout = new Layout(buildGraph({ pages: many, links: ties, children: true, loose: true }));
    const start = performance.now();
    let steps = 0;
    while (!layout.resting) {
      layout.step();
      steps++;
    }
    expect(steps).toBeLessThan(400);
    expect((performance.now() - start) / steps).toBeLessThan(16);
    expect([...layout.x, ...layout.y].every(Number.isFinite)).toBe(true);
    const { w, h } = layout.bounds();
    expect(Math.max(w, h)).toBeLessThan(12_000);
  });

  it("elle taşınan nokta bırakıldığı yerde kalır", () => {
    const layout = new Layout(buildGraph({ pages, links, children: false, loose: false }));
    layout.pinned.add(0);
    layout.x[0] = 500;
    for (let i = 0; i < 50; i++) layout.step();
    expect(layout.x[0]).toBe(500);
    expect(layout.at(500, layout.y[0]!)).toBe(0);
  });
});

it("kenar notları okunurken başka yerde yazılan ve silinen, okunan eski listeye yenilmez", async () => {
  const note = (id: string, text: string): Note => ({ id, page: "a", parent: null, anchor: null, text, created_at: 1, resolved_at: null });
  let answer!: (notes: Note[]) => void;
  const space = { saver: { push: () => {} } } as unknown as Workspace;
  const notes = new Notes(space, () => new Promise((done) => (answer = done)));
  const opening = notes.open("a");
  notes.take([note("yeni", "yeni")], ["silinen"]);
  answer([note("duran", "duran"), note("silinen", "silinen")]);
  await opening;
  expect(notes.threads("a").map(({ note: { text } }) => text).sort()).toEqual(["duran", "yeni"]);
});
