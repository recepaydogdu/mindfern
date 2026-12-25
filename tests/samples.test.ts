import { describe, expect, it, vi } from "vitest";
import { Boards } from "../src/board/board";
import { type Item, readItems as readBoard, withArrows } from "../src/board/model";
import { Commands } from "../src/commands";
import { readFields, readViews } from "../src/database/model";
import { Documents } from "../src/editor/documents";
import { type EditorBlock, type StoredContent, toStored } from "../src/editor/format";
import { ACTIVITY, pagesMade, readActivity } from "../src/home/activity";
import { readItems } from "../src/home/agenda";
import { dayId } from "../src/editor/dates";
import { translate, type Translate } from "../src/i18n";
import { reminded } from "../src/reminders/plan";
import { buildSample, SAMPLE_KINDS, type SampleKind } from "../src/samples/build";
import { isSample, samplesOf } from "../src/samples/mark";
import { clearSamples, keepSamples, samplesLeft } from "../src/samples/work";
import { Books } from "../src/sheet/book";
import { cellAt, fillCells, putCells, resize } from "../src/sheet/model";
import { copyArea, pasteCells, typedCell } from "../src/sheet/edit";
import { Problem } from "../src/sheet/value";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { seedOf } from "../src/templates/seed";

vi.stubGlobal("ClipboardEvent", class extends Event {});

function open(kind: SampleKind, turkish = true) {
  const written: Op[] = [];
  const space = new Workspace({ pages: [], settings: {} }, { apply: async (ops) => void written.push(...ops), content: async () => null });
  const commands = new Commands(space);
  const t: Translate = (key, values) => translate(turkish ? "tr" : "en", key, values);
  const tools = { space, commands, documents: new Documents(space, turkish ? "tr" : "en"), boards: new Boards(space), books: new Books(space) };
  const id = commands.plant(buildSample(kind, { turkish, t, sheetName: "Tablo 1" }));
  /** Diske giden son özet. */
  const last = async (page = id) => {
    await space.saver.flush();
    return written.filter((op) => op.op === "content" && op.id === page).at(-1) as Extract<Op, { op: "content" }> | undefined;
  };
  return { ...tools, tools, id, last, written, page: () => space.page(id)! };
}
const blocks = async (space: Workspace, id: string) => ((await space.content(id)) as unknown as StoredContent).blocks;
const words = (content: Json) => JSON.stringify(content);

describe("örnek hiçbir yerde sayılmaz", () => {
  it.each(SAMPLE_KINDS.flatMap((kind) => [[kind, true], [kind, false]] as const))("%s (Türkçe: %s)", async (kind, turkish) => {
    const { space, id, last, page } = open(kind, turkish);
    expect(page().title).not.toBe("");
    expect(isSample(page())).toBe(true);
    expect(await samplesLeft(space, id)).toBe(true);
    const op = await last();
    if (kind === "database") expect(op).toBeUndefined();
    else expect(op).toMatchObject({ text: "", links: [], tasks: [] });
    expect(readItems(space)).toEqual([]);
    expect(reminded(space)).toEqual([]);
    expect(pagesMade(space, dayId(new Date()), dayId(new Date()))).toEqual([]);
    expect(readActivity(space.setting(ACTIVITY))).toEqual({});
  });
});

describe("örnek sayfa", () => {
  it("editörde açılıp kaydedilince parçaları yine tanınır; yazılan satır kullanıcınındır", async () => {
    const { space, documents, tools, id, last, page } = open("page");
    const editor = await documents.open(id);
    const todo = (editor.document as EditorBlock[]).find(({ type, props }) => type === "checkListItem" && !props.checked)!;
    editor.updateBlock(todo.id, { props: { checked: true } } as never);
    editor.insertBlocks([{ type: "checkListItem", content: "Makarna al" }], editor.document.at(-1)!, "after");
    const op = await last();
    expect(op!.tasks.map(({ text }) => text)).toEqual(["Odunpazarı'nda bir gece için yer ayır", "Makarna al"]);
    expect(op!.text.split("\n")).toHaveLength(2);
    expect(isSample(page())).toBe(false);
    expect(await samplesLeft(space, id)).toBe(true);

    const undo = await clearSamples(tools, id);
    expect(page().title).toBe("");
    expect((toStored(editor.document as EditorBlock[]).blocks).map(({ type }) => type)).toEqual(["todo", "todo"]);
    expect(await samplesLeft(space, id)).toBe(false);
    editor.insertBlocks([{ type: "paragraph", content: "Sonradan yazılan" }], editor.document.at(-1)!, "after");
    await undo();
    const back = await blocks(space, id);
    expect(words(back as unknown as Json)).toContain("Sonradan yazılan");
    expect(words(back as unknown as Json)).toContain("Yağmurluk");
    expect(back.filter(({ content }) => JSON.stringify(content)?.includes("Makarna"))).toHaveLength(1);
    expect(page().title).toBe("Hafta sonu Eskişehir");
    expect(await samplesLeft(space, id)).toBe(true);
    // Kullanıcının yazısı olduğu için arama onu artık görür.
    expect(isSample(page())).toBe(false);
  });

  it("dokunulmadan temizlenince boş sayfa kalır; geri alınca yine hiç sayılmaz", async () => {
    const { tools, id, last, page, documents } = open("page");
    await documents.open(id);
    const undo = await clearSamples(tools, id);
    expect(isSample(page())).toBe(false);
    expect(page().title).toBe("");
    expect((await last())!.text).toBe("");
    await undo();
    expect(await last()).toMatchObject({ text: "", tasks: [] });
    expect(isSample(page())).toBe(true);
  });

  it("adı değişince arama onu görür; geri alma yeniden gizlemez", () => {
    const { commands, id, page } = open("page");
    commands.setStyle(id, { wide: true });
    expect(isSample(page())).toBe(true);
    expect(samplesOf(page())).toBeDefined();
    commands.renamePage(id, "Bizim gezi");
    expect(isSample(page())).toBe(false);
    commands.undo();
    commands.undo();
    expect(page().title).toBe("Hafta sonu Eskişehir");
    expect(isSample(page())).toBe(false);
  });

  it("tutulunca işleri ve yazısı sayılır, satır kalkar", async () => {
    const { space, tools, id, last } = open("page");
    await keepSamples(tools, id);
    const op = await last();
    expect(op!.tasks).toHaveLength(3);
    expect(op!.text).toContain("Yağmurluk");
    expect(await samplesLeft(space, id)).toBe(false);
  });

  it("kopyası ve şablonu örnek sayılmaz", async () => {
    const { space, commands, id } = open("page");
    const copy = await commands.duplicatePage(id, (title) => title);
    expect([isSample(space.page(copy)), samplesOf(space.page(copy))]).toEqual([false, undefined]);
    expect((await seedOf(space, id)).pages[0]!.style).toBeNull();
  });
});

describe("örnek veritabanı", () => {
  it("üç görünüm aynı satırları gösterir; değişen satır sayılır, eklenen temizlenmez", async () => {
    const { space, commands, tools, id, page } = open("database");
    expect(readViews(page().views).map(({ type }) => type)).toEqual(["table", "board", "calendar"]);
    const rows = space.children(id);
    expect(rows).toHaveLength(6);
    // Sıra değiştirmek örneği kullanıcının yapmaz.
    commands.movePage(rows[0]!.id, id, 3);
    expect(isSample(space.page(rows[0]!.id))).toBe(true);

    commands.setDone(rows[3]!.id, true);
    expect(isSample(page())).toBe(false);
    const mine = commands.addRow(id, { title: "Anahtarları teslim et" });
    expect(readItems(space).map(({ row }) => row.id).sort()).toEqual([rows[3]!.id, mine].sort());

    const undo = await clearSamples(tools, id);
    expect(space.children(id).map((row) => row.id).sort()).toEqual([rows[3]!.id, mine].sort());
    expect(readFields(page().fields)).toHaveLength(3);
    expect(await samplesLeft(space, id)).toBe(false);
    await undo();
    expect(space.children(id)).toHaveLength(7);
    expect(readItems(space)).toHaveLength(2);
  });

  it("satırın içine yazılınca satır da veritabanı da kullanıcınındır", async () => {
    const { space, id, last, page } = open("database");
    const row = space.children(id)[0]!.id;
    space.putContent(row, { v: 1, blocks: [{ id: "x", type: "todo", content: [{ text: "Arayıp sor" }] }] });
    expect((await last(row))!.tasks).toHaveLength(1);
    expect([isSample(space.page(row)), isSample(page())]).toEqual([false, false]);
  });
});

describe("örnek tahta", () => {
  it("okurken bozulmaz; kullanıcının oku örnek kutu gidince de kalır", async () => {
    const { space, boards, tools, id, last } = open("board");
    const board = await boards.get(id);
    expect(board.items).toHaveLength(10);
    board.change([
      ...board.items.map((item) => (item.id === "who" ? { ...item, text: "Kim gelir? Herkes." } : item)),
      { id: "mine", type: "note", x: 900, y: 0, w: 200, h: 100, text: "Afiş hazırla" } as Item,
      { id: "link", type: "arrow", from: { item: "date" }, to: { item: "mine" } } as Item,
    ]);
    expect((await last())!.text).toBe("Kim gelir? Herkes.\nAfiş hazırla");
    const undo = await clearSamples(tools, id);
    expect(board.items.map((item) => item.id)).toEqual(["who", "mine", "link"]);
    expect(board.items.at(-1)).toMatchObject({ from: { x: expect.any(Number) }, to: { item: "mine" } });
    await undo();
    expect(board.items).toHaveLength(12);
    expect(await samplesLeft(space, id)).toBe(true);
    expect(withArrows(readBoard(board.items), new Set())).toEqual([]);
  });
});

describe("örnek hesap tablosu", () => {
  it.each([true, false])("formüllerin hepsi hesaplanır (Türkçe: %s)", async (turkish) => {
    const { books, id } = open("sheet", turkish);
    const book = await books.get(id);
    const calc = book.calc(turkish ? "tr" : "en");
    for (const [row, line] of book.sheet.cells) for (const col of line.keys()) expect(calc.value(book.sheet, row, col)).not.toBeInstanceOf(Problem);
    expect(calc.value(book.sheet, 6, 1)).toBe(turkish ? 29300 : 1640);
    expect(calc.value(book.sheet, 7, 1)).toBe(turkish ? 5860 : 328);
  });

  it("araya satır girse de örnek tanınır; yazılan, çekilen ve yapıştırılan hücre kullanıcınındır", async () => {
    const { space, books, tools, id, last } = open("sheet");
    const book = await books.get(id);
    book.change(resize(book.sheets, book.active, "row", 1, 1)!);
    const at = (row: number, col: number) => cellAt(book.sheet, row, col);
    expect(at(2, 0)).toMatchObject({ v: "Kira", e: true });
    book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 0 }, typedCell("Kurs", undefined, "tr")], [{ row: 2, col: 1 }, typedCell("16000", at(2, 1), "tr")]]));
    book.edit((sheet) => fillCells(sheet, { top: 3, bottom: 3, left: 1, right: 1 }, { top: 3, bottom: 3, left: 1, right: 6 }));
    const { clip } = copyArea(book.sheet, { top: 2, bottom: 2, left: 0, right: 0 }, false, book.calc("tr"), "tr", () => "");
    book.edit((sheet) => pasteCells(sheet, clip, { top: 20, bottom: 20, left: 0, right: 0 }));
    expect((await last())!.text.split("\n")[0]).toBe("Kurs");
    await clearSamples(tools, id);
    expect([at(1, 0)?.v, at(2, 1)?.v, at(3, 6)?.v, at(20, 0)?.v]).toEqual(["Kurs", 16000, 8000, "Kira"]);
    expect([at(2, 0), at(8, 1)]).toEqual([undefined, undefined]);
    expect(await samplesLeft(space, id)).toBe(false);
  });
});
