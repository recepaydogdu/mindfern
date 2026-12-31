import { describe, expect, it, vi } from "vitest";
import { type Item, readItems as readBoard } from "../src/board/model";
import { Filler } from "../src/database/fill";
import { DATABASE, readFields } from "../src/database/model";
import type { EditorBlock, StoredBlock } from "../src/editor/format";
import { dayId } from "../src/editor/dates";
import { ACTIVITY, pagesMade } from "../src/home/activity";
import { readItems, waitingTodos } from "../src/home/agenda";
import { homesOf } from "../src/home/capture";
import { translate, type Translate } from "../src/i18n";
import { TOOLS } from "../src/mcp/tools";
import { DIGEST_SETTING, planNotices, reminded } from "../src/reminders/plan";
import { clearStarters, previewStarters } from "../src/samples/clear";
import { withoutSample } from "../src/samples/mark";
import { checkStarter, plantStarter, prepareStarter } from "../src/samples/plant";
import { hasStarters, isStarterRow, isUntouched, starterOf } from "../src/samples/starter";
import { cellAt, putCells, resize } from "../src/sheet/model";
import { readStyle } from "../src/store/look";
import type { Json, Page } from "../src/store/types";
import { cardsOf } from "../src/study/cards";
import { readExam } from "../src/study/exam";
import { seedOf } from "../src/templates/seed";
import * as find from "../server/src/search";
import { trySet } from "./starter-set";
import { contentOf, line, openSpace, planted } from "./starter-space";

vi.stubGlobal("ClipboardEvent", class extends Event {});
const t: Translate = (key, values) => translate("tr", key, values);
const types = (blocks: StoredBlock[]) => blocks.map(({ type }) => type);
const text = (value: unknown) => JSON.stringify(value);

describe("takımın yazılması", () => {
  it.each([true, false])("biçimi sağlam, tek pakette yazılır (Türkçe: %s)", async (turkish) => {
    expect(checkStarter(trySet(turkish))).toEqual([]);
    const { written, prepared, space, id } = await planted(turkish);
    expect(written).toHaveLength(1);
    expect(prepared.pages.every((page) => isUntouched(space.page(page.id)))).toBe(true);
    expect(homesOf(space)).toEqual({ task: id("tasks"), event: id("tasks") });
    // Kişinin haftalık sayımı örnekle başlamaz.
    expect(space.setting(ACTIVITY)).toBeUndefined();
  });

  it("yeniden denenince aynı kimliklerle yazılır, ikinci takım açılmaz", async () => {
    const { store } = openSpace();
    const prepared = await prepareStarter(trySet());
    store.apply(structuredClone(prepared.ops));
    const once = store.snapshot().pages.map(({ id }) => id).sort();
    store.apply(structuredClone(prepared.ops));
    expect(store.snapshot().pages.map(({ id }) => id).sort()).toEqual(once);
    const { space } = openSpace(store);
    expect(hasStarters(space)).toBe(true);
    plantStarter(space, prepared);
    expect(space.livePages()).toHaveLength(once.length);
  });

  it("dolu alanda sona eklenir, kişinin seçtiği yer değişmez", async () => {
    const opened = openSpace();
    const mine = opened.commands.createPage({ title: "Benim" });
    opened.space.putSetting("homes", { task: mine });
    const { space, id } = await planted(true, opened);
    expect(space.children(null)[0]!.id).toBe(mine);
    expect(homesOf(space)).toEqual({ task: mine, event: id("tasks") });
  });

  it("özet, bağlantılar yeni kimlikleri aldıktan sonra alınır", async () => {
    const { tools, id, blocks } = await planted();
    expect(text(await blocks(id("lesson")))).toContain(id("summary"));
    await clearStarters(tools);
    expect((await blocks(id("lesson"))).some((block) => block.id === "links")).toBe(false);
  });

  it("bozuk takım söylenir", () => {
    const set = trySet();
    const talk = set.pages.find(({ id }) => id === set.at.talk)!;
    talk.props = { day: { start: "2026-12-31", remind: 0 } };
    const wrong = { ...set, stays: [...set.stays.filter((id) => id !== set.at.board), "links", "yok"] };
    expect(checkStarter(wrong)).toEqual([
      "stays içindeki yok takımda yok",
      expect.stringContaining("satırını gösteriyor"),
      "Sunum provası: hatırlatma taşıyor",
      "Konu haritası: board çöpe gidemez, stays içine yazılmalı",
    ]);
  });
});

describe("örnek görünür ama gerçek iş sanılmaz", () => {
  it("ana sayfada ve aramada vardır; bildirim, özet ve haftalık sayım onu atlar", async () => {
    const { space, store, commands, id, rows } = await planted();
    expect(readItems(space).map(({ row }) => row.id).sort()).toEqual([...rows].sort());
    expect(find.search(store.sql, "makale").map((hit) => hit.id)).toContain(id("summary"));
    expect(find.search(store.sql, "vazgeçilen").map((hit) => hit.id)).toContain(id("sub"));
    space.putSetting(DIGEST_SETTING, { morning: true, evening: true });
    const plan = () => planNotices({ space, t, language: "tr", now: new Date(), todos: waitingTodos(space, find.openTasks(store.sql), "") });
    expect(find.openTasks(store.sql)).toHaveLength(2);
    expect(plan()).toEqual([]);
    expect(pagesMade(space, dayId(new Date()), dayId(new Date()))).toEqual([]);

    // Kişi dokununca satır onundur, her yerde öyle davranır.
    const day = readFields(space.page(id("tasks"))!.fields).find(({ type }) => type === "date")!.id;
    const tomorrow = trySet().pages.find(({ title }) => title === "Makale özeti")!.props as Record<string, { start: string }>;
    commands.setValue(id("summary"), day, { start: Object.values(tomorrow).find((value) => value?.start)!.start, remind: 0 } as never);
    expect(reminded(space).map(({ row }) => row.id)).toEqual([id("summary")]);
    expect(plan().length).toBeGreaterThan(0);
  });

  it("hatırlatma taşısa da dokunulmamış örnek bildirim göndermez", async () => {
    const set = trySet();
    for (const page of set.pages) if (page.props) page.props = JSON.parse(text(page.props).replace(/"start":"([^"]+)"/g, '"start":"$1","remind":0')) as Json;
    const { space } = openSpace();
    plantStarter(space, await prepareStarter(set));
    expect(readItems(space).length).toBeGreaterThan(0);
    expect(reminded(space)).toEqual([]);
  });

  it("kendiliğinden dolan sütun örnek satırı yapay zekâya göndermez", async () => {
    vi.useFakeTimers({ now: Date.now() });
    const { space, commands, id } = await planted();
    commands.setFields(id("tasks"), (fields) => [...fields, { id: "ai", name: "Özet", type: "text", ai: "özetle", aiSince: 1 }]);
    const mine = commands.addRow(id("tasks"), { title: "Benim" });
    vi.advanceTimersByTime(60 * 60_000);
    const write = vi.fn(async (_: string, asked: string) => (asked.includes("Benim") ? "kısa" : "olmaz"));
    const filler = new Filler(() => ({ space, commands, language: "tr", assistant: { write, text: async () => "" }, ready: () => true, done: () => {}, failed: () => {} }) as never);
    filler.watch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenCalledTimes(1);
    expect((space.page(mine)!.props as Record<string, Json>).ai).toBe("kısa");
    vi.useRealTimers();
  });

  it("bağlı uygulamaya örnek diye söylenir, kişi değiştirince söylenmez", async () => {
    const { tools, commands, id, store, space, documents } = await planted();
    const given = { ...tools, language: "tr", t, backend: { search: async (query: string) => find.search(store.sql, query) } } as never;
    const ask = async (name: string, args: unknown) => (await TOOLS.find((each) => each.name === name)!.run(args as never, given)).text;
    const rowIn = async (row: string) => (await ask("read_database", { database_id: id("tasks") })).split("\n").find((each) => each.startsWith(`{"id":"${row}"`))!;
    expect(await rowIn(id("talk"))).toContain('"sample":true');
    expect(await ask("search_notes", { query: "provası" })).toContain("(sample row, id:");
    expect(await ask("list_pages", { parent_id: id("tasks") })).toContain("sample row");
    expect(await ask("read_page", { page_id: id("talk") })).toContain("sample content");
    expect(await ask("read_page", { page_id: id("lesson") })).toContain("sample content");
    commands.renamePage(id("talk"), "Benim provam");
    expect(await rowIn(id("talk"))).not.toContain("sample");
    expect(await ask("read_page", { page_id: id("talk") })).not.toContain("sample");
    // Kişinin kendi yazısından başka bir şey kalmayınca sayfa da örnek değildir.
    await documents.replace(id("lesson"), contentOf(line("x", "Benim")));
    expect(space.isLive(id("lesson"))).toBe(true);
    expect(await ask("read_page", { page_id: id("lesson") })).not.toContain("sample content");
  });

  it("görünümü değişip dönen satır yine örnektir; işaret görünüm değişince düşmez", async () => {
    const { commands, space, id } = await planted();
    commands.setStyle(id("talk"), { small: true });
    expect(starterOf(space.page(id("talk")))).toBeDefined();
    expect(isStarterRow(space.page(id("talk")))).toBe(false);
    commands.setStyle(id("talk"), { small: false });
    expect(isStarterRow(space.page(id("talk")))).toBe(true);
    // Sonraki sürümün işareti bu sürümde geçmez ama silinmez de.
    expect(readStyle({ starter: { v: 2 } }).starter).toEqual({ v: 2 });
  });
});

describe("temizleme", () => {
  it.each([true, false])("dokunulmamış takım eksiksiz temizlenir, yapısı kalır (Türkçe: %s)", async (turkish) => {
    const { tools, space, id, rows, mains, blocks, versions, books, everything } = await planted(turkish);
    const before = await space.contentsOf(mains);
    const old = structuredClone(before);
    const count = await previewStarters(tools);
    // Ders notundan 10, kavramlardan 2, tahtadan 3, tablodan 4 parça.
    expect(count).toEqual({ rows: 4, keptRows: 0, parts: 19, keptParts: 0, unread: [] });
    const done = await clearStarters(tools);
    expect(done.count).toEqual(count);
    expect(mains.every((page) => space.isLive(page) && space.page(page)!.title)).toBe(true);
    expect(rows.every((row) => space.page(row)?.trashed_at)).toBe(true);
    expect(new Set(rows.map((row) => space.page(row)!.trashed_at)).size).toBe(1);
    expect(types(await blocks(id("lesson")))).toEqual(["heading", "columns", "heading"]);
    expect(types(await blocks(id("sub")))).toEqual(["heading"]);
    expect(readFields(space.page(id("tasks"))!.fields)).toHaveLength(3);
    expect(readBoard(((await space.content(id("board"))) as { items: unknown }).items).map((item) => item.id)).toEqual(["frame"]);
    const { sheet } = await books.get(id("sheet"));
    expect([cellAt(sheet, 0, 0)?.v, cellAt(sheet, 1, 0), cellAt(sheet, 1, 1), cellAt(sheet, 3, 1)?.f]).toEqual([turkish ? "Kalem" : "Item", undefined, { s: { n: turkish ? "try" : "usd" } }, expect.stringContaining("(B2:B3)")]);
    expect(hasStarters(space)).toBe(false);
    // Kartı kalmayan sayfanın örnek sınavı da gider; önceki hâller geçmişte durur.
    expect(readExam(space.page(id("lesson")))).toBeUndefined();
    await space.saver.flush();
    expect(versions(id("lesson"))).toHaveLength(1);
    expect(await previewStarters(tools)).toMatchObject({ rows: 0, parts: 0 });

    expect(await done.undo()).toBe(true);
    expect(await space.contentsOf(mains)).toEqual(old);
    expect(rows.every((row) => space.isLive(row))).toBe(true);
    expect(readExam(space.page(id("lesson")))).toBeDefined();
    expect(await previewStarters(tools)).toEqual(count);
    expect(await everything()).toContain(turkish ? "Fırsat maliyeti" : "Opportunity".toLowerCase());
  });

  it("takım editörden, tahtadan ve tablodan geçip kaydedilince özeti tutar", async () => {
    const { tools, space, id, rows, documents, boards, books } = await planted();
    const count = await previewStarters(tools);
    for (const page of [id("lesson"), id("sub"), ...rows]) {
      const editor = await documents.open(page);
      editor.insertBlocks([{ type: "paragraph", content: "geçici" }], editor.document.at(-1)!, "after");
      editor.removeBlocks([(editor.document as EditorBlock[]).find(({ content }) => text(content)?.includes("geçici"))!.id]);
    }
    const board = await boards.get(id("board"));
    board.change([...board.items]);
    const book = await books.get(id("sheet"));
    book.change([...book.sheets]);
    await space.saver.flush();
    expect(await previewStarters(tools)).toEqual(count);
    const { undo } = await clearStarters(tools);
    expect(await previewStarters(tools)).toMatchObject({ rows: 0, parts: 0 });
    expect(rows.some((row) => space.isLive(row))).toBe(false);
    expect(await undo()).toBe(true);
    expect(await previewStarters(tools)).toEqual(count);
  });

  it("yazı satırında değişen, işaretlenen ve altına yazılan kalır; açılır satır bütünüyle kalır", async () => {
    const { tools, space, id, set, documents, blocks } = await planted();
    const editor = await documents.open(id("lesson"));
    const { at } = set;
    editor.updateBlock(at.open!, { props: { checked: true } } as never);
    editor.updateBlock(at.line!, { content: "Talep eğrisi böyle iner." } as never);
    const inside = (editor.getBlock(at.fold!) as unknown as EditorBlock).children[1]!;
    editor.updateBlock(inside.id, { content: "Bilet pahalandı" } as never);
    editor.insertBlocks([{ type: "paragraph", content: "Benim notum" }], at.topic!, "after");
    await space.saver.flush();
    expect(await previewStarters(tools)).toMatchObject({ keptParts: 3 });
    const { undo } = await clearStarters(tools);
    const left = await blocks(id("lesson"));
    expect(left.map((block) => block.id).filter((each) => Object.values(at).includes(each))).toEqual([at.topic, at.line, at.open, at.fold, at.cols, at.mine]);
    expect(text(left)).toMatch(/Benim notum.*Talep eğrisi böyle.*Kahve.*Bilet pahalandı/);
    editor.insertBlocks([{ type: "paragraph", content: "Temizledikten sonra" }], at.topic!, "after");
    await undo();
    const back = await blocks(id("lesson"));
    expect(text(back)).toContain("Temizledikten sonra");
    expect(back.map((block) => block.id).filter((each) => Object.values(at).includes(each))).toEqual(["topic", "line", "list", "tip", "open", "done", "fold", "grid", "links", "cols", "mine"].map((name) => at[name]));
  });

  it("tahtada taşınan parça ve kişinin okunun bağlı olduğu kutu kalır", async () => {
    const { tools, boards, id } = await planted();
    const board = await boards.get(id("board"));
    board.change([...board.items.map((item) => (item.id === "one" ? { ...item, x: 310 } : item)), { id: "mine", type: "arrow", from: { item: "frame" }, to: { item: "two" }, text: "benim" } as Item]);
    await clearStarters(tools);
    expect(board.items.map((item) => item.id)).toEqual(["frame", "one", "two", "mine"]);
  });

  it("hesap tablosunda kişinin hücresi kalır; geri alma onun üstüne yazmaz", async () => {
    const { tools, books, id } = await planted();
    const book = await books.get(id("sheet"));
    book.change(resize(book.sheets, book.active, "row", 1, 1)!);
    // İşareti düşürmeyen bir yoldan değişse de ilk hâli tutmayan hücre kalır.
    book.edit((sheet) => putCells(sheet, [[{ row: 2, col: 1 }, { v: 999, e: true }], [{ row: 1, col: 0 }, { v: "Kurs" }]]));
    const { undo } = await clearStarters(tools);
    const at = (row: number, col: number) => cellAt(book.sheet, row, col)?.v;
    expect([at(1, 0), at(2, 0), at(2, 1), at(3, 1)]).toEqual(["Kurs", undefined, 999, undefined]);
    book.edit((sheet) => putCells(sheet, [[{ row: 3, col: 0 }, { v: "Yemek" }]]));
    await undo();
    expect([at(1, 0), at(2, 0), at(2, 1), at(3, 0), at(3, 1)]).toEqual(["Kurs", "Kitap", 999, "Yemek", 450]);
  });

  it("kart eklenmişse ya da günü değişmişse sınav kalır", async () => {
    const own = await planted();
    own.space.putContent(own.id("sub"), contentOf(...(await own.blocks(own.id("sub"))), line("yeni", "Arz: satılmak istenen miktar")));
    await clearStarters(own.tools);
    expect(readExam(own.page(own.id("lesson")))).toBeDefined();
    expect(cardsOf(await own.blocks(own.id("sub")), () => "")).toHaveLength(1);

    const moved = await planted();
    moved.commands.setExam(moved.id("lesson"), dayId(new Date()), "2099-01-01");
    await clearStarters(moved.tools);
    expect(readExam(moved.page(moved.id("lesson")))?.day).toBe("2099-01-01");
  });

  it("kaydedilemiyorsa hiçbir şeye dokunmaz", async () => {
    const { tools, space, fill, commands, rows, id } = await planted();
    fill(true);
    commands.renamePage(id("lesson"), "Yeni ad");
    await expect(clearStarters(tools)).rejects.toMatchObject({ kind: "full" });
    expect(rows.every((row) => space.isLive(row))).toBe(true);
    expect(hasStarters(space)).toBe(true);
    fill(false);
    await clearStarters(tools);
    expect(space.page(id("lesson"))!.title).toBe("Yeni ad");
  });

  it("bağlantılar okunamıyorsa durur", async () => {
    const { tools, space } = await planted();
    await expect(clearStarters({ ...tools, backend: { graph: async () => Promise.reject({ kind: "offline" }) } })).rejects.toMatchObject({ kind: "offline" });
    expect(hasStarters(space)).toBe(true);
  });

  it("önizlemeden sonra yazılan da kalır", async () => {
    const { tools, space, id, documents, blocks } = await planted();
    await previewStarters(tools);
    const editor = await documents.open(id("talk"));
    const work = clearStarters(tools);
    // Temizleme sürerken yazılır.
    editor.insertBlocks([{ type: "paragraph", content: "Son anda" }], editor.document.at(-1)!, "after");
    await work;
    expect(space.isLive(id("talk"))).toBe(true);
    expect(text(await blocks(id("talk")))).toContain("Son anda");
  });
});

describe("not kaybı tablosu", () => {
  /** Bir satıra bir şey yapılır; o satır kalmalı, öbür üçü gitmeli. */
  async function keeps(name: string, change: (opened: Awaited<ReturnType<typeof planted>>, row: string) => unknown) {
    const opened = await planted();
    const row = opened.id(name);
    await change(opened, row);
    const count = await previewStarters(opened.tools);
    const { undo } = await clearStarters(opened.tools);
    expect(opened.rows.filter((each) => opened.space.isLive(each))).toEqual([row]);
    expect(count).toMatchObject({ rows: 3, keptRows: 1 });
    return { ...opened, row, undo };
  }

  it("kişi kartın içine yazdı, başlığına dokunmadı", async () => {
    const { blocks, row } = await keeps("book", async ({ documents }, row) => {
      const editor = await documents.open(row);
      editor.insertBlocks([{ type: "paragraph", content: "Kütüphane 18.00'de kapanıyor" }], editor.document.at(-1)!, "after");
    });
    expect(text(await blocks(row))).toContain("18.00");
  });
  it("kartın içinden bir satır sildi", () => keeps("summary", async ({ space, blocks }, row) => space.putContent(row, contentOf(...(await blocks(row)).slice(1)))));
  it("kartın içi okunamıyor", async () => {
    const { space, store, id } = await planted();
    await space.saver.flush();
    const again = openSpace(store);
    again.unreadable.add(id("summary"));
    const { count } = await clearStarters(again.tools);
    expect(count).toMatchObject({ rows: 3, unread: [id("summary")] });
    expect(again.space.isLive(id("summary"))).toBe(true);
    // Okununca yine temizlenebilir.
    expect(hasStarters(again.space)).toBe(true);
  });
  it("kartın kenar notları okunamıyor", async () => {
    const { tools, space, unreadable, id } = await planted();
    unreadable.add(`not ${id("talk")}`);
    expect((await clearStarters(tools)).count.unread).toEqual([id("talk")]);
    expect(space.isLive(id("talk"))).toBe(true);
  });
  it("bu sürümün bilmediği biçimde yazılmış karta dokunulmaz", async () => {
    const { tools, space, store, id } = await planted();
    space.drop(id("talk"));
    store.apply([{ op: "content", id: id("talk"), content: { v: 2, blocks: [] }, text: "", links: [], tasks: [] }]);
    expect((await clearStarters(tools)).count.unread).toEqual([id("talk")]);
  });

  it("karta kenar notu ekledi", () => keeps("talk", ({ notes }, row) => notes.add(row, "Slaytları kısalt")));
  it("çözülmüş kenar notu da sayılır", () =>
    keeps("talk", async ({ notes }, row) => {
      await notes.open(row);
      notes.resolve(row, notes.add(row, "Bitti"), true);
    }));
  it("karta alt sayfa ekledi", () => keeps("talk", ({ commands }, row) => void commands.createPage({ parent: row, title: "Akış" })));
  it("bloğa kenar notu ekledi: o satır kalır", async () => {
    const { tools, notes, id, set, blocks } = await planted();
    notes.add(id("lesson"), "Bunu sor", { anchor: { block: set.at.grid! } });
    await clearStarters(tools);
    expect(types(await blocks(id("lesson")))).toEqual(["heading", "table", "columns", "heading"]);
  });

  it("çöpe giden kart süresi dolmadan kalıcı silinmez; hiçbir yolda silme işlemi yoktur", async () => {
    const { tools, written, commands, rows, space } = await planted();
    const { undo } = await clearStarters(tools);
    await undo();
    await clearStarters(tools);
    await space.saver.flush();
    expect(written.flat().filter(({ op }) => op === "erase")).toEqual([]);
    expect(commands.expired(1)).toEqual([]);
    expect(space.trash().map(({ page }) => page.id).sort()).toEqual([...rows].sort());
  });

  it("editör yazının biçimini değiştirdi: özet tutmaz, kart kalır", () => keeps("summary", async ({ space, blocks }, row) => space.putContent(row, contentOf(...(await blocks(row)).map((block) => ({ ...block, props: { ...block.props, align: "left" } }))))));

  it("kişinin notundaki bağlantı örnek satıra gidiyor", () => keeps("meeting", ({ commands, space }, row) => space.putContent(commands.createPage({ title: "Benim" }), contentOf({ id: "a", type: "text", content: [{ page: row }] }))));
  it("bağlantı eşzamanlı bir bloğun içinde", () => keeps("meeting", ({ commands }, row) => void commands.createSynced(contentOf({ id: "a", type: "text", content: [{ text: "bak", link: `mindfern://page/${row}` }] }) as never)));
  it("bağlantıyı örnek sayfanın içine yazdı", () => keeps("meeting", async ({ space, blocks, id }, row) => space.putContent(id("lesson"), contentOf(...(await blocks(id("lesson"))), { id: "a", type: "text", content: [{ page: row }] }))));
  it("değiştirdiği örnek satır başka örneği gösteriyor", async () => {
    const { tools, space, id, rows } = await planted();
    space.putContent(id("talk"), contentOf({ id: "a", type: "text", content: [{ page: id("meeting") }] }));
    await clearStarters(tools);
    expect(rows.filter((row) => space.isLive(row))).toEqual([id("talk"), id("meeting")]);
  });
  it("kendi satırının ilişkisi örnek satırı gösteriyor", () => keeps("book", ({ space, commands }, row) => space.putPages([{ id: commands.createPage({ title: "Benim" }), set: { props: { bag: [row] } } }])));
  it("örnek satırın altına alt görev ekledi", () => keeps("book", ({ commands, id }, row) => void commands.addRow(id("tasks"), { title: "Benim", under: row })));
  it("örnek bloğa bağlantı verdi: blok kalır", async () => {
    const { tools, space, commands, id, set, blocks } = await planted();
    space.putContent(commands.createPage({ title: "Benim" }), contentOf({ id: "a", type: "text", content: [{ text: "bak", link: `mindfern://page/${id("lesson")}#${set.at.tip}` }] }));
    await clearStarters(tools);
    expect(types(await blocks(id("lesson")))).toEqual(["heading", "callout", "columns", "heading"]);
  });

  it("sütunu ve görünümü değiştirdi: ikisine de dokunulmaz", async () => {
    const { tools, commands, id, page } = await planted();
    commands.setFields(id("tasks"), (fields) => fields.map((field, i) => (i ? field : { ...field, name: "Aşama" })));
    commands.setViews(id("tasks"), (views) => views.slice(0, 1));
    const { fields, views, title } = page(id("tasks"));
    const { undo } = await clearStarters(tools);
    expect(page(id("tasks"))).toMatchObject({ fields, views, title });
    await undo();
    expect(page(id("tasks"))).toMatchObject({ fields, views, title });
  });

  it("örnek sayfayı kopyaladı, şablon yaptı", async () => {
    const { tools, space, commands, id, blocks } = await planted();
    const copy = await commands.duplicatePage(id("tasks"), (title) => title);
    const lesson = await commands.duplicatePage(id("lesson"), (title) => title);
    const template = commands.plant(await seedOf(space, id("lesson")), { template: true });
    expect(starterOf(space.page(copy))).toBeUndefined();
    await clearStarters(tools);
    expect(space.children(copy)).toHaveLength(4);
    expect((await blocks(lesson)).length).toBeGreaterThan(9);
    expect((await blocks(template)).length).toBeGreaterThan(9);
  });
  it("0.6.0 kopyalarken işareti de kopyaladı: kimlik tutmaz, kopya kalır", async () => {
    const { tools, space, commands, id } = await planted();
    const copy = await commands.duplicatePage(id("talk"), (title) => title);
    space.putPages([{ id: copy, set: { style: space.page(id("talk"))!.style } }]);
    await clearStarters(tools);
    expect(space.isLive(copy)).toBe(true);
    expect(space.isLive(id("talk"))).toBe(false);
  });
  it("geçmişten dönen örnek yine örnektir", async () => {
    const { tools, space, id, blocks, versions, documents } = await planted();
    await space.keepVersion(id("lesson"));
    space.putContent(id("lesson"), contentOf(line("x", "hepsini sildim")));
    await space.saver.flush();
    await documents.replace(id("lesson"), versions(id("lesson"))[0]!.content);
    await clearStarters(tools);
    expect(types(await blocks(id("lesson")))).toEqual(["heading", "columns", "heading"]);
  });

  it("hızlı not örnek veritabanına satır ekledi", async () => {
    const { tools, space, commands, id } = await planted();
    const mine = commands.addRow(id("tasks"), { title: "Süt al" });
    await clearStarters(tools);
    expect(space.children(id("tasks")).map((row) => row.id)).toEqual([mine]);
  });

  it.each<[string, (opened: Awaited<ReturnType<typeof planted>>, row: string) => unknown]>([
    ["adını değiştirdi", ({ commands }, row) => commands.renamePage(row, "Benim")],
    ["bitirdi", ({ commands }, row) => commands.setDone(row, true)],
    ["simge koydu", ({ commands }, row) => commands.setIcon(row, { emoji: "📌" })],
    ["sabitledi", ({ commands }, row) => commands.setPinned(row, true)],
    ["başka yere taşıdı", ({ commands }, row) => void commands.movePage(row, null, 0)],
    ["kâğıdını değiştirdi", ({ commands }, row) => commands.setStyle(row, { wide: true })],
  ])("satırı %s", async (_, change) => void (await keeps("talk", change)));

  it("kilitli satıra ve kilitli veritabanına dokunulmaz; kilit açılınca yine temizlenir", async () => {
    const { tools, commands, space, id, rows } = await planted();
    commands.setLocked(id("talk"), true);
    commands.setLocked(id("lesson"), true);
    await clearStarters(tools);
    // Kilitli sayfanın bağlantı verdiği satır da kalır.
    expect(rows.filter((row) => space.isLive(row))).toEqual([id("summary"), id("talk")]);
    expect(hasStarters(space)).toBe(false);
    commands.setLocked(id("talk"), false);
    expect(hasStarters(space)).toBe(true);
    commands.setLocked(id("tasks"), true);
    expect(await previewStarters(tools)).toMatchObject({ rows: 0 });
  });

  it("eski sürüm işareti düşürdü: örnek sayılmaz, hiçbir şey gitmez", async () => {
    const { tools, space, id, rows, blocks } = await planted();
    for (const page of space.livePages()) space.putPages([{ id: page.id, set: { style: withoutSample(page.style) } }]);
    expect(hasStarters(space)).toBe(false);
    expect((await clearStarters(tools)).count).toEqual({ rows: 0, keptRows: 0, parts: 0, keptParts: 0, unread: [] });
    expect(rows.every((row) => space.isLive(row))).toBe(true);
    expect((await blocks(id("lesson"))).length).toBeGreaterThan(9);
  });

  it("kalan örnek artık kişinindir; ikinci temizleme ona dokunmaz", async () => {
    const { commands, space, row, tools } = await keeps("talk", ({ commands }, row) => commands.renamePage(row, "Benim"));
    commands.renamePage(row, "Sunum provası");
    await clearStarters(tools);
    expect(space.isLive(row)).toBe(true);
  });

  it("geri alma, arada çöpten çıkarılıp değiştirilene ve kalıcı silinene dokunmaz", async () => {
    const { tools, space, commands, id, page } = await planted();
    const { undo } = await clearStarters(tools);
    commands.restorePage(id("talk"));
    commands.renamePage(id("talk"), "Benim");
    commands.eraseTrash(id("book"));
    await undo();
    expect(page(id("talk"))).toMatchObject({ title: "Benim", trashed_at: null });
    expect(page(id("book")) as Page | undefined).toBeUndefined();
    expect(space.children(id("tasks"))).toHaveLength(3);
  });

  it("tek ⌘Z satırları ve işaretleri geri getirir", async () => {
    const { tools, commands, space, rows } = await planted();
    await clearStarters(tools);
    commands.undo(), commands.undo();
    expect(rows.every((row) => space.isLive(row))).toBe(true);
    expect(space.page(rows[0]!)!.kind).not.toBe(DATABASE);
    expect(hasStarters(space)).toBe(true);
  });
});
