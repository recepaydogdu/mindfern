import { describe, expect, it, vi } from "vitest";
import type { Commands } from "../src/commands";
import type { StoredBlock } from "../src/editor/format";
import { dayId } from "../src/editor/dates";
import { clearStarters, previewStarters } from "../src/samples/clear";
import { hasStarters, isStarterRow } from "../src/samples/starter";
import { type Cell, cellAt, copySheet, newSheet, putCells, renameSheet, resize } from "../src/sheet/model";
import type { Json } from "../src/store/types";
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
  it("sınav kaldırılmadan hemen önce değişen gün kalır", async () => {
    const opened = await planted();
    const { tools, commands, space, id } = opened;
    const child = commands.createPage({ parent: id("sub"), title: "Benim" });
    space.putContent(child, contentOf(line("x", "düz yazı")));
    await space.saver.flush();
    const old = tools.documents.replace.bind(tools.documents);
    // Yazılar temizlendikten sonra, sınav için kartlara bakılırken.
    tools.documents.replace = async (page, content) => {
      await old(page, content);
      space.drop(child);
      once(opened, `yazı ${child}`, () => commands.setExam(id("lesson"), today, "2099-06-06"));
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
  it("araya yazılan satır yerinde durur, taşınan başlık geri gitmez", async () => {
    const opened = await planted();
    const { tools, space, id, set, blocks } = opened;
    const { undo } = await clearStarters(tools);
    const [topic, cols, mine] = (await blocks(id("lesson"))) as [StoredBlock, StoredBlock, StoredBlock];
    const inside = { ...cols, children: cols.children!.map((column, i) => (i ? column : { ...column, children: [line("ic", "sütun sözüm")] })) };
    space.putContent(id("lesson"), contentOf(line("bas", "en başa"), mine, line("alt", "başlığın altına"), topic, line("orta", "konunun altına"), inside));
    await undo();
    const back = await blocks(id("lesson"));
    const order = back.map((block) => block.id);
    expect(order).toHaveLength(14);
    const { at } = set;
    expect(order.filter((each) => ["bas", "alt", "orta", at.mine, at.topic, at.line, at.cols].includes(each))).toEqual(["bas", at.mine, "alt", at.topic, "orta", at.line, at.cols]);
    expect(text(back.find((block) => block.id === at.cols))).toMatch(/sütun sözüm|Sol/);
    expect(text(back)).toContain("sütun sözüm");
    expect(text(back)).toContain("Sol");
  });
  it("hücrede yazılmakta olan harfler geri almada da kaydedilir", async () => {
    const { tools, books, id } = await planted();
    const { undo } = await clearStarters(tools);
    const book = await books.get(id("sheet"));
    book.settle = () => {
      book.settle = undefined;
      book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 0 }, { v: "Kira" }]]));
    };
    await undo();
    expect(cellAt(book.sheet, 1, 0)?.v).toBe("Kira");
  });
});
