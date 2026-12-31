import { describe, expect, it, vi } from "vitest";
import type { Commands } from "../src/commands";
import type { StoredBlock } from "../src/editor/format";
import { dayId } from "../src/editor/dates";
import { clearStarters, previewStarters, SETTLE_LIMIT } from "../src/samples/clear";
import { hasStarters, isStarterRow, pagePrint, starterOf } from "../src/samples/starter";
import type { Book } from "../src/sheet/book";
import { type Cell, cellAt, copySheet, newSheet, putCells, renameSheet, resize, styleCells } from "../src/sheet/model";
import { readStyle } from "../src/store/look";
import type { Json, Page } from "../src/store/types";
import { readExam } from "../src/study/exam";
import { placePart, placeVoice } from "../src/voice/place";
import { contentOf, line, openSpace, planted } from "./starter-space";

/* Temizleme sürerken yazılanlar, sıra değişikliği, hesap tablosunda kişinin satırı ve geri almanın araya girene dokunmaması. */

vi.stubGlobal("ClipboardEvent", class extends Event {});
type Planted = Awaited<ReturnType<typeof planted>>;
const text = (value: unknown) => JSON.stringify(value);
const today = dayId(new Date());
/** `where` ile başlayan ilk işte bir kez çalışır. */
const once = ({ hook }: Pick<Planted, "hook">, where: string, work: () => unknown) => {
  hook.at = async (now) => {
    if (!now.startsWith(where)) return;
    hook.at = undefined;
    await work();
  };
};
const live = ({ rows, space }: Planted) => rows.filter((row) => space.isLive(row));
const write = async (opened: Planted, page: string, words: string) => {
  const editor = await opened.documents.open(page);
  editor.insertBlocks([{ type: "paragraph", content: words }], editor.document.at(-1)!, "after");
};
const linkTo = (page: string) => contentOf({ id: "a", type: "text", content: [{ page }] });

describe("temizleme sürerken", () => {
  it("bir sayfa geç okunurken açık sayfaya yazılan kalır", async () => {
    const opened = await planted();
    const { tools, space, unreadable, id, blocks } = opened;
    const editor = await opened.documents.open(id("lesson"));
    space.drop(id("sub"));
    unreadable.add(id("sub"));
    let count = 0;
    // İkinci bakışta yazılır: ilki karardan, ikincisi geçmişe konduktan sonradır.
    opened.hook.at = async (where) => {
      if (where !== `yazı ${id("sub")}` || ++count !== 2) return;
      await new Promise((done) => setTimeout(done, 60));
      editor.insertBlocks([{ type: "paragraph", content: "Benim sözüm" }], editor.document[0]!, "after");
    };
    await clearStarters(tools);
    expect(count).toBeGreaterThan(1);
    expect(text(await blocks(id("lesson")))).toContain("Benim sözüm");
  });

  it("geçmişe konduktan sonra bir sayfa yeniden okunurken yazılan kalır; satır da çöpe gitmez", async () => {
    const opened = await planted();
    const { tools, space, id, blocks, hook } = opened;
    await Promise.all([opened.documents.open(id("lesson")), opened.documents.open(id("talk"))]);
    once(opened, "geçmiş bitti", () => {
      space.drop(id("sub"));
      once(opened, `yazı ${id("sub")}`, async () => {
        await new Promise((done) => setTimeout(done, 20));
        await write(opened, id("lesson"), "Ders sözüm");
        await write(opened, id("talk"), "Kart sözüm");
      });
    });
    await clearStarters(tools);
    expect(hook.at).toBeUndefined();
    expect(text(await blocks(id("lesson")))).toContain("Ders sözüm");
    expect(live(opened)).toEqual([id("talk")]);
    expect(text(await blocks(id("talk")))).toContain("Kart sözüm");
  });

  it("değiştirilen örneğin son hâli sayfada ya da geçmiştedir", async () => {
    const opened = await planted();
    const { tools, id, set, everything } = opened;
    const editor = await opened.documents.open(id("lesson"));
    once(opened, "geçmiş", () => editor.updateBlock(set.at.line!, { content: "Son hâli" }));
    await clearStarters(tools);
    expect(await everything()).toContain("Son hâli");
    expect(text(await opened.blocks(id("lesson")))).toContain("Son hâli");
  });

  it.each(["geçmiş", "geçmiş bitti"])("%s: eklenen kenar notu ve bağlantı satırı tutar", async (when) => {
    const noted = await planted();
    once(noted, when, () => noted.notes.add(noted.id("talk"), "Slaytları kısalt"));
    await clearStarters(noted.tools);
    expect(live(noted)).toEqual([noted.id("talk")]);

    const linked = await planted();
    once(linked, when, () => linked.space.putContent(linked.commands.createPage({ title: "Benim" }), linkTo(linked.id("meeting"))));
    await clearStarters(linked.tools);
    expect(live(linked)).toEqual([linked.id("meeting")]);
  });

  it("öbür cihazdan gelen kenar notu da görülür", async () => {
    const opened = await planted();
    const { tools, notes, id } = opened;
    const note = { id: "n", page: id("talk"), parent: null, anchor: null, text: "Telefondan", created_at: 1, resolved_at: null };
    once(opened, "geçmiş bitti", () => notes.take([note], []));
    await clearStarters(tools);
    expect(live(opened)).toEqual([id("talk")]);
  });

  it("durmadan yazılıyorsa hiçbir şeye dokunmadan vazgeçer", async () => {
    const opened = await planted();
    const { tools, space, id, hook, rows, blocks } = opened;
    let count = 0;
    hook.at = (where) => (where === "bağlantılar" ? space.putContent(id("board"), { v: 1, items: [], tick: count++ } as unknown as Json) : undefined);
    await expect(clearStarters(tools)).rejects.toMatchObject({ kind: "busy" });
    hook.at = undefined;
    expect(count).toBeLessThan(20);
    expect(live(opened)).toEqual(rows);
    expect((await blocks(id("lesson"))).length).toBeGreaterThan(9);
    expect(hasStarters(space)).toBe(true);
  });

  it("hücrede yazılmakta olan harfler önce kaydedilir, satırı kalır", async () => {
    const { tools, books, id } = await planted();
    const book = await books.get(id("sheet"));
    let typing: string | undefined = "Kira";
    book.settle = () => {
      if (typing === undefined) return;
      const v = typing;
      typing = undefined;
      book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 0 }, { v }]]));
    };
    await clearStarters(tools);
    expect([cellAt(book.sheet, 1, 0)?.v, cellAt(book.sheet, 1, 1)?.v, cellAt(book.sheet, 2, 0)]).toEqual(["Kira", 450, undefined]);
  });
});

describe("temizlenirken gelen ses", () => {
  const audio = { file: "f", seconds: 3 } as Record<string, Json>;
  /** Kartın yazısı okunurken temizleme kartı çöpe atar. */
  async function racing(work: (opened: Planted, row: string, create: () => string) => Promise<unknown>) {
    const opened = await planted();
    const row = opened.id("summary");
    const block = (await opened.blocks(row))[0]!.id;
    opened.space.drop(row);
    let made = "";
    once(opened, `yazı ${row}`, () => void opened.commands.clearStarters([row], []));
    await work(opened, block, () => (made = opened.commands.createPage({ title: "Ses" })));
    expect(opened.space.isLive(row)).toBe(false);
    return text(await opened.blocks(made));
  }
  it("kayıt çöpteki karta değil yeni sayfaya konur", async () => {
    expect(await racing((opened, block, create) => placeVoice(opened, { page: opened.id("summary"), block }, audio, create))).toContain('"file":"f"');
  });
  it("yazıya çevrilen parça da öyle", async () => {
    expect(await racing((opened, block, create) => placePart(opened, { page: opened.id("summary"), blocks: [block] }, line("s", "Konuşma"), create))).toContain("Konuşma");
  });
  it("kayıt karta konduysa kart kalır", async () => {
    const opened = await planted();
    const row = opened.id("summary");
    once(opened, "geçmiş", async () => void (await placeVoice(opened, { page: row, block: "yok" }, audio, () => "")));
    await clearStarters(opened.tools);
    expect(live(opened)).toEqual([row]);
  });
});

describe("okunamayan örnek sayfa", () => {
  it("içindeki bağlantının gittiği satır kalır; okununca ikisi de temizlenebilir", async () => {
    const first = await planted();
    first.space.putContent(first.id("sub"), contentOf(...(await first.blocks(first.id("sub"))), { id: "a", type: "text", content: [{ page: first.id("meeting") }] }));
    await first.space.saver.flush();
    const again = openSpace(first.store);
    again.unreadable.add(first.id("sub"));
    const count = await previewStarters(again.tools);
    expect((await clearStarters(again.tools)).count).toEqual(count);
    expect(count.rows).toBe(3);
    expect(first.rows.filter((row) => again.space.isLive(row))).toEqual([first.id("meeting")]);
    expect(isStarterRow(again.space.page(first.id("meeting")))).toBe(true);
  });
  it("okunabilen ama notu okunamayan satırın içindeki bağlantı da sayılır", async () => {
    const opened = await planted();
    opened.space.putContent(opened.id("talk"), linkTo(opened.id("book")));
    opened.unreadable.add(`not ${opened.id("talk")}`);
    await clearStarters(opened.tools);
    expect(live(opened)).toEqual([opened.id("talk"), opened.id("book")]);
  });
});

describe("sıra değişikliği", () => {
  it("elle taşınan satır kalır; komşuları yalnız yer değiştirmiş sayılmaz", async () => {
    const opened = await planted();
    const { commands, tools, id, space } = opened;
    commands.movePage(id("meeting"), id("tasks"), 0);
    expect(space.children(id("tasks"))[0]!.id).toBe(id("meeting"));
    await clearStarters(tools);
    expect(live(opened)).toEqual([id("meeting")]);
  });
  it.each<[string, (commands: Commands, id: Planted["id"]) => unknown]>([
    ["başa satır eklendi", (commands, id) => commands.addRow(id("tasks"), { title: "Benim", index: 0 })],
    ["araya satır eklendi", (commands, id) => commands.addRow(id("tasks"), { title: "Benim", index: 2 })],
    ["komşusu çöpe atıldı", (commands, id) => commands.trashPage(id("talk"))],
    ["komşusu çöpten döndü", (commands, id) => (commands.trashPage(id("talk")), commands.restorePage(id("talk")))],
    ["komşusu başa taşındı, sonra atıldı", (commands, id) => (commands.movePage(id("talk"), id("tasks"), 0), commands.trashPage(id("talk")))],
  ])("%s: öbürleri dokunulmamış sayılır", async (_, change) => {
    const opened = await planted();
    change(opened.commands, opened.id);
    const others = opened.rows.filter((row) => row !== opened.id("talk"));
    expect(others.every((row) => isStarterRow(opened.space.page(row)))).toBe(true);
    await clearStarters(opened.tools);
    expect(live(opened)).toEqual([]);
  });
  it("kartın içinde blokların yeri değişti: kart kalır", async () => {
    const opened = await planted();
    const { space, blocks, id, tools } = opened;
    space.putContent(id("summary"), contentOf(...(await blocks(id("summary"))).toReversed()));
    await clearStarters(tools);
    expect(live(opened)).toEqual([id("summary")]);
  });
});

describe("hesap tablosu", () => {
  const values = (book: { sheet: Parameters<typeof cellAt>[0] }, ...places: [number, number][]) => places.map(([row, col]) => cellAt(book.sheet, row, col)?.v);
  const examples: [number, number][] = [[1, 0], [1, 1], [2, 0], [2, 1]];
  async function open(change?: (put: (row: number, col: number, cell: Cell) => void, opened: Planted) => void) {
    const opened = await planted();
    const book = await opened.books.get(opened.id("sheet"));
    change?.((row, col, cell) => book.edit((sheet) => putCells(sheet, [[{ row, col }, cell]])), opened);
    const count = await previewStarters(opened.tools);
    const done = await clearStarters(opened.tools);
    expect(done.count).toEqual(count);
    return { ...opened, book, done };
  }

  it("kişinin hücresi olan satırın örnekleri kalır, öbür satır temizlenir", async () => {
    const { book, done } = await open((put) => put(1, 2, { v: "taksitle" }));
    expect(values(book, ...examples)).toEqual(["Kitap", 450, undefined, undefined]);
    expect(done.count).toMatchObject({ keptParts: 2 });
  });
  it("kişinin formülünün gösterdiği hücreler kalır", async () => {
    const { book } = await open((put) => put(6, 0, { f: "=B2*2" }));
    expect(values(book, ...examples)).toEqual([undefined, 450, undefined, undefined]);
    const range = await open((put) => put(6, 0, { f: "=TOPLA(B:B)" }));
    expect(values(range.book, ...examples)).toEqual([undefined, 450, undefined, 450]);
  });
  it("kişinin formülü takımın toplamını gösteriyorsa toplamın hücreleri de kalır", async () => {
    const { book } = await open((put) => put(6, 0, { f: "=B4/2" }));
    expect(values(book, ...examples)).toEqual([undefined, 450, undefined, 450]);
  });
  it("okunamayan formülde emin olunamaz, hepsi kalır", async () => {
    const { book } = await open((put) => put(6, 0, { f: '=B2&"' }));
    expect(values(book, ...examples)).toEqual(["Kitap", 450, "Ulaşım", 450]);
  });
  it("takımın değiştirilen formülü artık kişinindir", async () => {
    const { book } = await open((put) => put(3, 1, { f: "=TOPLA(B2:B2)" }));
    expect(values(book, ...examples)).toEqual([undefined, 450, undefined, undefined]);
  });
  it("başka sekmedeki formülün gösterdiği de kalır; sekmenin adı değişse bile", async () => {
    const { book } = await open((_, opened) => {
      const book = opened.books.now(opened.id("sheet"))!;
      const mine = putCells(newSheet("Benim"), [[{ row: 0, col: 0 }, { f: "='Tablo 1'!A3" }]]);
      book.change(renameSheet([...book.sheets, mine], book.sheets[0]!.id, "Bütçem"));
    });
    expect(values(book, ...examples)).toEqual([undefined, undefined, "Ulaşım", undefined]);
  });
  it.each([
    ["araya satır girdi", 2, 1],
    ["başa satır girdi", 0, 1],
    ["örnek satır silindi", 1, -1],
  ])("%s: takımın kayan toplamı örnekleri tutmaz", async (_, at, count) => {
    const { book } = await open((_, opened) => {
      const book = opened.books.now(opened.id("sheet"))!;
      book.change(resize(book.sheets, book.active, "row", at, count)!);
    });
    expect([...book.sheet.cells.values()].flatMap((cells) => [...cells.values()]).filter(({ e }) => e)).toEqual([]);
    expect(values(book, [at === 0 ? 1 : 0, 0])).toEqual(["Kalem"]);
  });
  it("çoğaltılan sekme kişinindir: örnek işareti geçmez, temizlenince dolu kalır", async () => {
    const { book } = await open((_, opened) => {
      const book = opened.books.now(opened.id("sheet"))!;
      const copy = copySheet(book.sheets, book.active);
      expect([...copy.cells.values()].flatMap((cells) => [...cells.values()]).some(({ e }) => e)).toBe(false);
      book.change([...book.sheets, copy]);
    });
    expect(values(book, ...examples)).toEqual([undefined, undefined, undefined, undefined]);
    expect(values({ sheet: book.sheets[1]! }, ...examples)).toEqual(["Kitap", 450, "Ulaşım", 450]);
  });
});

describe("geri alma araya girene dokunmaz", () => {
  it("arada konan sınav günü kalır", async () => {
    const { tools, commands, space, id } = await planted();
    const { undo } = await clearStarters(tools);
    commands.setExam(id("lesson"), today, "2099-05-05");
    await undo();
    expect(readExam(space.page(id("lesson")))?.day).toBe("2099-05-05");
  });
  it("örnekleri dönmeyen sayfaya örnek sınav günü de dönmez", async () => {
    const { tools, space, id } = await planted();
    const { undo } = await clearStarters(tools);
    space.putContent(id("lesson"), contentOf(line("y", "benim sözüm")));
    expect(await undo()).toBe(false);
    expect(readExam(space.page(id("lesson")))?.day).toBeUndefined();
  });
  it("sınav kaldırılmadan hemen önce değişen gün kalır", async () => {
    const opened = await planted();
    const { tools, commands, space, id } = opened;
    const child = commands.createPage({ parent: id("sub"), title: "Benim" });
    space.putContent(child, contentOf(line("x", "düz yazı")));
    await space.saver.flush();
    const old = tools.documents.replaceIf.bind(tools.documents);
    // Yazılar temizlendikten sonra, sınav için kartlara bakılırken.
    tools.documents.replaceIf = async (...given) => {
      const done = await old(...given);
      space.drop(child);
      once(opened, `yazı ${child}`, () => commands.setExam(id("lesson"), today, "2099-06-06"));
      return done;
    };
    await clearStarters(tools);
    expect(readExam(space.page(id("lesson")))?.day).toBe("2099-06-06");
  });
  it("arada değişen ad, simge, kâğıt, alan ve görünüm kalır", async () => {
    const { tools, commands, id, page } = await planted();
    const { undo } = await clearStarters(tools);
    commands.renamePage(id("lesson"), "Yeni ad");
    commands.setIcon(id("lesson"), { emoji: "📌" });
    commands.setStyle(id("lesson"), { wide: true });
    commands.setViews(id("tasks"), (views) => views.slice(0, 1));
    const views = page(id("tasks")).views;
    await undo();
    expect(page(id("lesson"))).toMatchObject({ title: "Yeni ad", icon: { emoji: "📌" }, style: { wide: true } });
    expect(page(id("tasks")).views).toEqual(views);
  });

  /** Temizlenen sayfada bir iş yapılır; geri alma o sayfaya dokunmaz, öbürlerini geri getirir. */
  async function touched(name: string, work: (opened: Planted, page: string) => unknown) {
    const opened = await planted();
    const { tools, space, id, versions } = opened;
    const [page, other] = [id(name), id(name === "lesson" ? "sub" : "lesson")];
    const before = structuredClone(await space.content(other));
    const { undo } = await clearStarters(tools);
    await work(opened, page);
    await space.saver.flush();
    const mine = structuredClone(await space.content(page));
    expect(await undo()).toBe(false);
    expect(await space.content(page)).toEqual(mine);
    expect(starterOf(space.page(page))).toBeUndefined();
    // Öbür sayfalar ve satırlar gelir; bunun örnekleri geçmişte durur.
    expect(await space.content(other)).toEqual(before);
    expect(live(opened)).toEqual(opened.rows);
    await space.saver.flush();
    expect(versions(page).length).toBeGreaterThan(0);
    return opened;
  }
  const mounted = async ({ documents }: Planted, page: string) => {
    Element.prototype.scrollIntoView = () => {};
    const editor = await documents.open(page);
    editor.mount(document.body.appendChild(document.createElement("div")));
    return editor;
  };

  it("açık sayfada ⌘Z ile dönen örneğin üstüne yazıldı", async () => {
    const opened = await planted();
    const { tools, id, set, blocks } = opened;
    const editor = await mounted(opened, id("sub"));
    const { undo } = await clearStarters(tools);
    editor.undo();
    editor.updateBlock(set.at.card2!, { content: "Benim sözüm" });
    expect(await undo()).toBe(false);
    expect(text(await blocks(id("sub")))).toContain("Benim sözüm");
  });
  it("tahtada ⌘Z ile dönen kutuya yazıldı", async () => {
    const { boards, id } = await touched("board", async ({ boards }, page) => {
      const board = await boards.get(page);
      board.undo();
      board.change(board.items.map((item) => (item.id === "one" ? { ...item, x: 777, text: "Benim kutum" } : item)));
    });
    expect(text((await boards.get(id("board"))).items)).toContain("Benim kutum");
  });
  it("geçmişten dönen örneğin üstüne yazıldı", () =>
    touched("sub", ({ space, set, versions }, page) => {
      const { blocks } = structuredClone(versions(page)[0]!.content) as unknown as { blocks: StoredBlock[] };
      space.putContent(page, contentOf(...blocks.map((block) => (block.id === set.at.card2 ? line(block.id, "Benim tanımım") : block))));
    }));
  it("sayfaya bir satır yazıldı", () => touched("lesson", (opened, page) => write(opened, page, "Benim satırım")));
  const cells = (work: (book: Book) => void) => touched("sheet", async ({ books }, page) => work(await books.get(page)));
  it.each<[string, (book: Book) => void]>([
    ["hücresine yazıldı", (book) => book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 0 }, { v: "Kira" }]]))],
    ["boş hücresine biçim verildi", (book) => book.edit((sheet) => styleCells(sheet, { top: 2, left: 1, bottom: 2, right: 1 }, { fill: "red" }))],
    ["üstüne satır eklendi", (book) => book.change(resize(book.sheets, book.active, "row", 1, 1)!)],
    ["satırı silindi", (book) => book.change(resize(book.sheets, book.active, "row", 1, -1)!)],
    ["arasına sütun eklendi", (book) => book.change(resize(book.sheets, book.active, "col", 1, 1)!)],
    [
      "hücresinde yazılmakta olan harf var",
      (book) => {
        book.settle = () => {
          book.settle = undefined;
          book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 0 }, { v: "Kira" }]]));
        };
      },
    ],
  ])("tablonun %s", async (name, work) => {
    if (!name.startsWith("hücresinde")) return void (await cells(work));
    const { tools, books, id } = await planted();
    const { undo } = await clearStarters(tools);
    const book = await books.get(id("sheet"));
    work(book);
    expect(await undo()).toBe(false);
    expect([cellAt(book.sheet, 1, 0)?.v, cellAt(book.sheet, 1, 1)?.v]).toEqual(["Kira", undefined]);
  });

  it("temizlenen sayfaya yalnız bakıldıysa ya da ⌘Z ile her şey döndüyse hepsi gelmiş sayılır", async () => {
    const opened = await planted();
    const { tools, id, blocks, space } = opened;
    const before = structuredClone(await space.contentsOf(opened.mains));
    const { undo } = await clearStarters(tools);
    // Editör sona kendiliğinden boş satır ekler.
    const editor = await opened.documents.open(id("lesson"));
    editor.insertBlocks([{ type: "paragraph" }], editor.document.at(-1)!, "after");
    (await mounted(opened, id("sub"))).focus();
    expect(await undo()).toBe(true);
    expect((await blocks(id("lesson"))).slice(0, 11)).toEqual((before.get(id("lesson")) as unknown as { blocks: StoredBlock[] }).blocks.slice(0, 11));
    const again = await clearStarters(tools);
    (await opened.boards.get(id("board"))).undo();
    expect(await again.undo()).toBe(true);
  });

  it("karar yazmayla aynı anda verilir: sayfa açılmayı beklerken yazılan kalır", async () => {
    const opened = await planted();
    const { tools, space, id, blocks } = opened;
    const { undo } = await clearStarters(tools);
    await space.saver.flush();
    space.drop(id("sub"));
    once(opened, `yazı ${id("sub")}`, () => space.putContent(id("lesson"), contentOf(line("x", "Benim sözüm"))));
    const work = undo();
    const editor = await opened.documents.open(id("sub"));
    // Aynı mikro görevlerin arasında, açık sayfada.
    editor.insertBlocks([{ type: "paragraph", content: "Kart sözüm" }], editor.document[0]!, "after");
    await work;
    expect(text(await blocks(id("lesson")))).toContain("Benim sözüm");
    expect(text(await blocks(id("sub")))).toContain("Kart sözüm");
  });
});

describe("temizlemeden önce eşitleme", () => {
  it("öbür cihazdan gelen, karardan önce alınır", async () => {
    const opened = await planted();
    const { tools, space, id } = opened;
    const settle = vi.fn(async () => space.take({ pages: [{ ...space.page(id("talk"))!, title: "Telefonda değişti" }], settings: {}, comments: [], contents: [], erased: { pages: [], comments: [], settings: [] } } as never));
    await clearStarters({ ...tools, settle });
    expect(settle).toHaveBeenCalledOnce();
    expect(live(opened)).toEqual([id("talk")]);
  });
  it.each<[string, () => Promise<void>]>([
    ["hata verirse", () => Promise.reject({ kind: "offline" })],
    ["hiç bitmezse", () => new Promise(() => {})],
    ["hemen patlarsa", () => { throw new Error("yok"); }],
  ])("%s temizleme yine sürer", async (_, settle) => {
    const opened = await planted();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const work = clearStarters({ ...opened.tools, settle });
      await vi.advanceTimersByTimeAsync(SETTLE_LIMIT + 1000);
      await work;
    } finally {
      vi.useRealTimers();
    }
    expect(live(opened)).toEqual([]);
  });
});

describe("boş kalan alan `{}` yazılır", () => {
  it("temizleme `null` yazmaz, elle kaldırma eskisi gibi yazar", async () => {
    const { tools, written, commands, space, id } = await planted();
    const from = written.length;
    const { undo } = await clearStarters(tools);
    await space.saver.flush();
    const sets = written.slice(from).flat().flatMap((op) => (op.op === "put" && op.table === "pages" ? [op.set as Partial<Page>] : []));
    expect(sets.filter(({ props, style }) => props === null || style === null)).toEqual([]);
    expect(space.page(id("lesson"))).toMatchObject({ props: {}, style: {} });
    await undo();
    commands.setExam(id("lesson"), today);
    expect(space.page(id("lesson"))!.props).toBeNull();
  });
  it("`{}` ile `null` her yerde aynı okunur", async () => {
    const { store, commands, space, id } = await planted();
    const page = commands.createPage({ title: "Düz" });
    const [none, bare] = [space.page(page)!, { ...space.page(page)!, props: {}, style: {} }];
    expect([readExam(bare), starterOf(bare), readStyle(bare.style), pagePrint(bare)]).toEqual([readExam(none), starterOf(none), readStyle(none.style), pagePrint(none)]);
    store.apply([{ op: "put", table: "pages", id: page, set: { props: {}, style: {} } }]);
    expect(store.snapshot().pages.find((each) => each.id === page)).toMatchObject({ props: {}, style: {} });
    expect(space.isLive(id("lesson"))).toBe(true);
  });
});
