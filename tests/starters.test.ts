import { describe, expect, it, vi } from "vitest";
import { type Item, isArrow, readItems as readBoard } from "../src/board/model";
import { resolveFields } from "../src/database/compute";
import { type DateValue, readFields, readViews, valueOf } from "../src/database/model";
import { dayDate, dayId } from "../src/editor/dates";
import { type EditorBlock, type StoredBlock, type StoredContent, toStored } from "../src/editor/format";
import { nextExam, readItems, upcoming, waiting, waitingTodos } from "../src/home/agenda";
import { Capture, homesOf } from "../src/home/capture";
import { translate, type Translate } from "../src/i18n";
import { DIGEST_SETTING, planNotices, reminded } from "../src/reminders/plan";
import { clearStarters, previewStarters } from "../src/samples/clear";
import { checkStarter, plantStarter, prepareStarter } from "../src/samples/plant";
import { hasStarters, starterOf, starterParts } from "../src/samples/starter";
import { Calc } from "../src/sheet/calc";
import { putCells, readSheets } from "../src/sheet/model";
import { buildStarter, type Choice, dealStarterCards, type Starter } from "../src/starters";
import type { Json, Page } from "../src/store/types";
import { cardsOf } from "../src/study/cards";
import { duePages, readExam } from "../src/study/exam";
import { restore } from "../server/src/backup";
import * as find from "../server/src/search";
import { openSpace } from "./starter-space";

vi.stubGlobal("ClipboardEvent", class extends Event {});

const CHOICES: [string, Choice][] = [
  ["work", { kind: "work" }],
  ["study-learn", { kind: "study", role: "learn" }],
  ["study-teach", { kind: "study", role: "teach" }],
  ["personal", { kind: "personal" }],
  ["blank", { kind: "blank" }],
];
const BOTH = CHOICES.flatMap(([id, choice]) => [[id, choice, true], [id, choice, false]] as [string, Choice, boolean][]);

type SetPage = Starter["pages"][number];
const blocksOf = ({ content }: SetPage | { content: Json }) => (content as unknown as { blocks?: StoredBlock[] } | null)?.blocks ?? [];
const lineOf = ({ content = [] }: StoredBlock) => content.map((each) => ("text" in each ? each.text : "page" in each ? "{}" : "")).join("");
const tablesOf = ({ content }: { content: Json }) => ((content as { sheets?: unknown } | null)?.sheets ? readSheets((content as unknown as { sheets: unknown }).sheets, "") : []);
const itemsOf = ({ content }: { content: Json }) => readBoard((content as { items?: unknown } | null)?.items);
const flat = (blocks: StoredBlock[]): StoredBlock[] => blocks.flatMap((block) => [block, ...flat(block.children ?? [])]);
const tops = ({ pages }: Starter) => pages.filter(({ parent }) => parent === null);
const named = ({ pages }: Starter, title: string) => pages.find((page) => page.title === title)!;
/** Satırın tarihi. */
const dateOf = (set: Starter, title: string): DateValue => {
  const row = set.pages.find((page) => page.title === title && set.pages.find(({ id }) => id === page.parent)?.kind === "database")!;
  const fields = readFields(set.pages.find(({ id }) => id === row.parent)!.fields);
  return valueOf(row as unknown as Page, fields.find(({ type }) => type === "date")!) as DateValue;
};
/** Takımda kişinin gördüğü bütün yazılar. */
const words = ({ pages }: Starter): string[] =>
  pages.flatMap((page) => [
    page.title,
    ...flat(blocksOf(page)).map(lineOf),
    ...itemsOf(page).map((item) => item.text ?? ""),
    ...tablesOf(page).flatMap((sheet) => [...sheet.cells.values()].flatMap((line) => [...line.values()].map(({ v }) => String(v ?? "")))),
    ...readFields(page.fields).flatMap(({ name, options = [] }) => [name, ...options.map((option) => option.name)]),
    ...Object.values((page.props ?? {}) as Record<string, unknown>).filter((value) => typeof value === "string"),
  ]) as string[];

async function planted(choice: Choice, turkish = true, now = new Date()) {
  const opened = openSpace();
  const set = buildStarter(choice, { turkish, now });
  const prepared = await prepareStarter(set, []);
  plantStarter(opened.space, prepared);
  await dealStarterCards(opened.space, now);
  await opened.space.saver.flush();
  const id = (title: string) => prepared.ids.get(named(set, title).id)!;
  return { ...opened, set, prepared, id };
}

describe("takımların biçimi", () => {
  it.each(BOTH)("%s sağlam (%o, Türkçe: %s)", (id, choice, turkish) => {
    const set = buildStarter(choice, { turkish });
    expect(checkStarter(set)).toEqual([]);
    expect(set.id).toBe(id);
    expect(new Set(set.pages.map((page) => page.id)).size).toBe(set.pages.length);
    // Kardeşler yazıldıkları sırada durur.
    for (const { id: parent } of set.pages) {
      const places = set.pages.filter((page) => page.parent === parent).map(({ position }) => position);
      expect([...new Set(places)].sort()).toEqual(places);
    }
    // Yazılardaki bağlantılar takımdaki bir sayfaya gider.
    const ids = new Set(set.pages.map((page) => page.id));
    for (const block of set.pages.flatMap((page) => flat(blocksOf(page)))) {
      for (const part of block.content ?? []) if ("page" in part) expect(ids.has(part.page)).toBe(true);
      if (block.type === "database") expect(ids.has(block.props!.page as string)).toBe(true);
    }
  });

  it.each([
    [{ kind: "work" }, ["Bu haftanın işleri", "Pazartesi toplantısı", "Yeni katalog", "Takvim"], ["This week's tasks", "Monday meeting", "New catalogue", "Calendar"]],
    [{ kind: "study" }, ["İktisat ders notu", "Ödevler ve sınavlar", "Takvim", "Tarih sunumu planı"], ["Economics notes", "Assignments and exams", "Calendar", "History presentation plan"]],
    [{ kind: "study", role: "teach" }, ["Ders planı", "Sınıf listesi", "Kuvvet ve hareket", "Yapılacaklar"], ["Lesson plan", "Class list", "Force and motion", "To-dos"]],
    [{ kind: "personal" }, ["Günlük", "Takvim", "Alışkanlıklar", "Kapadokya planı", "Aylık bütçe"], ["Journal", "Calendar", "Habits", "Lisbon plan", "Monthly budget"]],
    [{ kind: "blank" }, ["Buradan başla"], ["Start here"]],
  ] as [Choice, string[], string[]][])("kenar çubuğunda sahnedeki sayfalar durur: %o", (choice, tr, en) => {
    expect(tops(buildStarter(choice, { turkish: true })).map(({ title }) => title)).toEqual(tr);
    expect(tops(buildStarter(choice, { turkish: false })).map(({ title }) => title)).toEqual(en);
  });

  it.each(CHOICES)("%s iki dilde aynı yapıdadır", (_, choice) => {
    const shape = (turkish: boolean) => {
      const set = buildStarter(choice, { turkish, now: new Date(2027, 0, 14, 9) });
      const at = new Map(set.pages.map(({ id }, i) => [id, i]));
      const stays = new Set(set.stays);
      return set.pages.map((page) => ({
        kind: page.kind,
        parent: page.parent && at.get(page.parent),
        icon: page.icon,
        stays: stays.has(page.id),
        blocks: flat(blocksOf(page)).map(({ id, type }) => [type, stays.has(id)]),
        items: itemsOf(page).map((item: Item) => [item.id, item.type]),
        cells: tablesOf(page).map((sheet) => [...sheet.cells].map(([row, line]) => [row, [...line].map(([col, cell]) => [col, !!cell.f, cell.e])])),
        fields: readFields(page.fields).map(({ type, options }) => [type, options?.length]),
        views: readViews(page.views).map(({ type }) => type),
        values: Object.values((page.props ?? {}) as object).filter((value) => typeof value === "object"),
      }));
    };
    expect(shape(true)).toEqual(shape(false));
  });

  it("hiçbir yerde istenmeyen söz, uzun tire ve hatırlatma yoktur", () => {
    for (const [, choice, turkish] of BOTH)
      for (const touch of [false, true]) {
        const set = buildStarter(choice, { turkish, touch });
        const all = words(set).join("\n");
        expect(all).not.toMatch(/[—–]/);
        expect(all).not.toMatch(/üniversite|university|college|çiçek|bitki|saksı|botanik|yaprak|\bflower|\bplants?\b|\bgarden|\blea(f|ves)\b/iu);
        expect(JSON.stringify(set.pages)).not.toContain('"remind"');
        if (touch) expect(all).not.toMatch(/tuşu|tıkla|tutamak|⌘|Ctrl|\bclick\b|handle|\bPress \//iu);
      }
  });

  it("sınıf listesinin üstünde uyarı durur ve temizlenince de kalır", async () => {
    for (const [turkish, title, text] of [[true, "Sınıf listesi", "Yalnız gereken bilgiyi yaz; ad yerine numara da olur."], [false, "Class list", "Write only what you need; a number works instead of a name."]] as const) {
      const { tools, blocks, id } = await planted({ kind: "study", role: "teach" }, turkish);
      await clearStarters(tools);
      expect((await blocks(id(title))).map(({ type }) => type)).toEqual(["text", "database"]);
      expect(lineOf((await blocks(id(title)))[0]!)).toBe(text);
    }
  });
});

describe("yedek yüklenince alanın türü", () => {
  const OWN = { spaceKind: { v: 1, kind: "blank" }, spaceLook: { paper: "lake" } };
  const backup = { app: "mindfern", v: 1, pages: [{ id: "eski", title: "Eski" }], contents: [], settings: OWN };
  const kindAfter = (store: Awaited<ReturnType<typeof planted>>["store"]) => (restore(store, backup), store.snapshot().settings.spaceKind);
  const mine = { v: 1, kind: "study" };
  const start = async (choice: Choice) => {
    const opened = await planted(choice);
    opened.space.putSetting("spaceKind", mine);
    await opened.space.saver.flush();
    return opened;
  };
  it.each(CHOICES)("%s: hiç dokunulmamış alana yedeğin türü gelir", async (_, choice) => {
    const { store } = await start(choice);
    expect(store.snapshot().pages.filter(({ created_at, edited_at }) => created_at !== edited_at)).toEqual([]);
    expect(kindAfter(store)).toEqual(OWN.spaceKind);
  });
  const note = "İktisat ders notu";
  it.each([
    ["yazılınca", async ({ documents, id }) => {
      const editor = await documents.open(id(note));
      editor.insertBlocks([{ type: "paragraph", content: "Benim sözüm" }], editor.document[0]!, "after");
    }],
    ["simgesi değişince", ({ commands, id }) => commands.setIcon(id(note), { icon: "star" })],
    ["sınav günü değişince", ({ commands, id }) => void commands.setExam(id(note), "2027-01-14", "2027-02-01")],
    ["görünümü değişince", ({ commands, id }) => commands.setStyle(id(note), { wide: true })],
    ["yeri değişince", ({ commands, id }) => void commands.movePage(id(note), null, 2)],
    ["çöpe atılınca", ({ commands, id }) => void commands.trashPage(id(note))],
  ] as [string, (opened: Awaited<ReturnType<typeof planted>>) => unknown][])("yalnız örneğe dokunulmuşsa, %s, alanın türü kalır", async (_, act) => {
    const opened = await start({ kind: "study", role: "learn" });
    await act(opened);
    await opened.space.saver.flush();
    expect(kindAfter(opened.store)).toEqual(mine);
  });
  it("örneği yalnız açmak dokunmak değildir; geri alınan simge de", async () => {
    const opened = await start({ kind: "study", role: "learn" });
    await opened.documents.open(opened.id(note));
    opened.commands.setIcon(opened.id(note), { icon: "star" });
    opened.commands.undo();
    await opened.space.saver.flush();
    expect(kindAfter(opened.store)).toEqual(OWN.spaceKind);
  });
});

describe("temizleme", () => {
  it.each(BOTH)("%s eksiksiz temizlenir, yapısı kalır ve geri alınır (%o, Türkçe: %s)", async (_, choice, turkish) => {
    const { tools, space, set, prepared } = await planted(choice, turkish);
    const stays = new Set(set.stays);
    const [rows, frame] = [set.pages.filter((page) => !stays.has(page.id)), set.pages.filter((page) => stays.has(page.id))];
    const live = () => space.livePages().map((page) => page.title).sort();
    const before = live();
    const parts = frame.reduce((sum, page) => sum + Object.keys(starterParts(page.content, stays)).length, 0);
    const count = await previewStarters(tools);
    expect(count).toEqual({ rows: rows.length, keptRows: 0, parts, keptParts: 0, unread: [] });
    const { undo } = await clearStarters(tools);
    expect(live()).toEqual(frame.map(({ title }) => title).sort());
    expect(hasStarters(space)).toBe(false);
    for (const page of frame) {
      const content = (await space.content(prepared.ids.get(page.id)!)) as Json;
      // Yazı sayfasında yalnız kalacak satırlar, tahtada hiçbir şey, hesap tablosunda sayısı olmayan tablo.
      expect(flat(blocksOf({ content })).filter(({ id }) => !stays.has(id)).filter((block) => lineOf(block))).toEqual([]);
      expect(itemsOf({ content })).toEqual([]);
      for (const sheet of tablesOf({ content })) expect([...sheet.cells.values()].flatMap((line) => [...line.values()]).filter(({ v, e }) => e || typeof v === "number")).toEqual([]);
      expect(space.page(prepared.ids.get(page.id)!)).toMatchObject({ title: page.title, icon: page.icon });
    }
    expect(await undo()).toBe(true);
    expect(live()).toEqual(before);
    expect((await clearStarters(tools)).count).toEqual(count);
  });

  it.each(BOTH)("%s editörden, tahtadan ve tablodan geçince özet tutar (%o, Türkçe: %s)", async (_, choice, turkish) => {
    const { tools, space, documents, boards, books, set, prepared } = await planted(choice, turkish);
    const count = await previewStarters(tools);
    for (const page of set.pages) {
      const id = prepared.ids.get(page.id)!;
      const parts = starterOf(space.page(id))!.parts;
      const seen = async (content: Json) => {
        expect(starterParts(content, new Set(set.stays)), page.title).toEqual(parts);
        space.putContent(id, content);
      };
      if (page.kind === "page") {
        const editor = await documents.open(id);
        await seen(toStored(editor.document as EditorBlock[]) as StoredContent as unknown as Json);
      } else if (page.kind === "board") {
        const board = await boards.get(id);
        board.change(board.items.map((item) => (isArrow(item) ? item : { ...item, x: item.x + 5 })));
        board.undo();
        await seen((await space.content(id)) as Json);
      } else if (page.kind === "sheet") {
        const book = await books.get(id);
        book.edit((sheet) => putCells(sheet, [[{ row: 1, col: 1 }, { v: 7 }]]));
        book.undo();
        await seen((await space.content(id)) as Json);
      }
    }
    expect((await clearStarters(tools)).count).toEqual(count);
  });

  it("sınav günü de kalkar; kişi kart eklediyse kalır", async () => {
    const own = await planted({ kind: "study" });
    await clearStarters(own.tools);
    expect(readExam(own.page(own.id("İktisat ders notu")))).toBeUndefined();
    expect(duePages(own.space, dayId(new Date()))).toEqual([]);
    const more = await planted({ kind: "study" });
    const note = more.id("İktisat ders notu");
    more.space.putContent(note, { v: 1, blocks: [...(await more.blocks(note)), { id: "benim", type: "bullet", content: [{ text: "Tekel: Tek satıcılı piyasa" }] }] } as unknown as Json);
    await clearStarters(more.tools);
    expect(readExam(more.page(note))).toBeDefined();
  });

  it("boş bütçe sıfırla toplanır", async () => {
    const { tools, id, books } = await planted({ kind: "personal" });
    await clearStarters(tools);
    const book = await books.get(id("Aylık bütçe"));
    expect(new Calc(book.sheets, "tr").value(book.sheet, 6, 3)).toBe(0);
  });
});

describe("açılışta görülenler", () => {
  const now = new Date(2027, 0, 14, 9); // Perşembe; sahnelerin günü
  const t: Translate = (key, values) => translate("tr", key, values);
  const atHome = async (choice: Choice) => {
    const opened = await planted(choice, true, now);
    const items = readItems(opened.space);
    const todos = find.openTasks(opened.store.sql).filter(({ page }) => (opened.space.page(page)!.style as { uncounted?: boolean } | null)?.uncounted !== true);
    return {
      ...opened,
      waits: [...waiting(items, now, homesOf(opened.space).task).map(({ row }) => row.title), ...todos.map(({ text }) => text)].sort(),
      soon: upcoming(items, now).map(({ row, value }) => `${value.start.slice(5)} ${row.title}`),
      exam: nextExam(upcoming(items, now), now),
    };
  };

  it("İş: dört iş bekler, üç toplantı sahnedeki günlerdedir", async () => {
    const { waits, soon } = await atHome({ kind: "work" });
    expect(waits).toEqual(["Fuar masasının ölçülerini sor", "Haftalık raporu gönder", "Kapak için iki seçenek hazırla", "Sunumun ilk hâlini yaz"]);
    expect(soon).toEqual(expect.arrayContaining(["01-15T14:00 Müşteri görüşmesi", "01-18T10:00 Pazartesi toplantısı", "01-18T11:00 Bütçe sunumu", "01-22 Baskıya gönder", "01-18 Kapağı seç", "01-18 Metinleri kısalt"]));
  });
  it("Öğreniyorum: bir iş, sınava 12 gün ve bugün 2 kart", async () => {
    const { waits, soon, exam, space, blocks, id } = await atHome({ kind: "study" });
    expect(waits).toEqual(["Problem setini bitir"]);
    expect(soon).toContain("01-26T10:00 İktisat sınavı");
    expect([exam!.row.title, exam!.days]).toEqual(["İktisat sınavı", 12]);
    expect(cardsOf(await blocks(id("İktisat ders notu")), () => "")).toHaveLength(8);
    expect(duePages(space, "2027-01-14")).toMatchObject([{ count: 2, exam: { day: "2027-01-26" } }]);
    const study = JSON.stringify(space.setting("study"));
    await dealStarterCards(space, now);
    expect(JSON.stringify(space.setting("study"))).toBe(study);
  });
  it("Öğretiyorum: iki iş bekler, dersler sahnedeki günlerdedir", async () => {
    const { waits, soon } = await atHome({ kind: "study", role: "teach" });
    expect(waits).toEqual(["Dinamometreleri say", "Okuma ödevlerini kontrol et"]);
    expect(soon).toEqual(expect.arrayContaining(["01-15T09:00 Kuvvet nedir", "01-18T10:00 Sürtünme deneyi", "01-19T09:00 Sürat problemleri", "01-18 Çalışma kâğıdını çoğalt"]));
  });
  it("Kişisel: iki iş bekler, alışkanlıklar sayılmaz", async () => {
    const { waits, soon } = await atHome({ kind: "personal" });
    expect(waits).toEqual(["Ev anahtarını komşuya bırak", "Otobüs biletlerini al"]);
    expect(soon).toEqual(["01-16T10:30 Can'la kahvaltı", "01-23 Annemin doğum günü", "02-13 Tatil"]);
  });
  it("Kendim kurarım: listenin kendi kutuları iş sayılmaz", async () => {
    const { waits, set } = await atHome({ kind: "blank" });
    expect(waits).toEqual(["Bu kartı Bitti'ye sürükle", "Bu kutuyu işaretle", "Kargoyu teslim al"]);
    const start = named(set, "Buradan başla");
    const goes = blocksOf(start).flatMap(({ type, content = [] }) => (type === "todo" ? content.flatMap((each) => ("page" in each ? [each.page] : [])) : []));
    expect(goes).toEqual(set.pages.filter(({ parent }) => parent === start.id).map(({ id }) => id));
    expect(goes).toHaveLength(6);
  });

  it.each(BOTH)("%s bildirim göndermez (%o, Türkçe: %s)", async (_, choice, turkish) => {
    const { space, store } = await planted(choice, turkish);
    space.putSetting(DIGEST_SETTING, { morning: true, evening: true });
    expect(reminded(space)).toEqual([]);
    const todos = waitingTodos(space, find.openTasks(store.sql).filter(({ page }) => (space.page(page)!.style as { uncounted?: boolean } | null)?.uncounted !== true), "");
    expect(todos).toEqual([]);
    expect(planNotices({ space, t, language: "tr", now: new Date(), todos })).toEqual([]);
  });

  it.each([true, false])("hızlı not ve Bugün hazır sayfalara gider (Türkçe: %s)", async (turkish) => {
    const { space, commands, documents, id } = await planted({ kind: "personal" }, turkish);
    const language = turkish ? "tr" : "en";
    const capture = new Capture(space, commands, documents, (key, values) => translate(language, key, values), language);
    const saved = await capture.save(turkish ? "yarın 20.00 berber" : "barber tomorrow 8pm", "auto");
    expect(space.page(saved.page)!.parent).toBe(id(turkish ? "Takvim" : "Calendar"));
    const journal = id(turkish ? "Günlük" : "Journal");
    expect(space.page(await capture.today())!.parent).toBe(journal);
    const [yesterday] = space.children(journal).filter((page) => starterOf(page));
    expect(await capture.today((yesterday!.props as { day: string }).day)).toBe(yesterday!.id);
    expect(space.children(journal)).toHaveLength(2);
  });

  it("kartlar en az dört farklı cevap verir", () => {
    for (const [choice, title, count] of [[{ kind: "study" }, "Economics notes", 8], [{ kind: "study", role: "teach" }, "Force and motion", 7], [{ kind: "blank" }, "Capitals", 4]] as [Choice, string, number][]) {
      const cards = cardsOf(blocksOf(named(buildStarter(choice, { turkish: false }), title)), () => "");
      expect(cards).toHaveLength(count);
      expect(new Set(cards.map(({ back }) => back)).size).toBe(count);
    }
    expect(cardsOf(blocksOf(named(buildStarter({ kind: "blank" }, { turkish: true }), "Başkentler")), () => "")).toHaveLength(4);
  });

  it.each([[{ kind: "personal" }, true, [29300, 25500, 3800]], [{ kind: "personal" }, false, [2080, 1920, 160]], [{ kind: "blank" }, true, [1750]], [{ kind: "blank" }, false, [87]]] as [Choice, boolean, number[]][])("hesap tablosunun toplamları tutar: %o, Türkçe: %s", (choice, turkish, totals) => {
    const sheets = tablesOf(buildStarter(choice, { turkish }).pages.find(({ kind }) => kind === "sheet")!);
    const row = Math.max(...sheets[0]!.cells.keys());
    const calc = new Calc(sheets, (turkish ? "tr" : "en") as never);
    expect(totals.map((_, i) => calc.value(sheets[0]!, row, i + 1))).toEqual(totals);
  });

  it("alışkanlıkların yüzdesi hesaplanır", async () => {
    const { space, id } = await planted({ kind: "personal" }, true, now);
    const fields = resolveFields(space, space.page(id("Alışkanlıklar"))!, "tr");
    const part = fields.find(({ name }) => name === "Tamamlanan")!;
    expect(part.error).toBeUndefined();
    expect(space.children(id("Alışkanlıklar")).map((row) => [row.title, valueOf(row, part)])).toEqual([["Salı", 67], ["Çarşamba", 67], ["Perşembe", 0]]);
  });
});

describe("kurulum günü", () => {
  /** Dört yıl; 29 Şubat 2028 ve üç yıl sonu içindedir. */
  const days = Array.from({ length: 1461 }, (_, i) => new Date(2026, 11, 25 + i, i % 24, 30));
  const weekday = (value: string) => dayDate(value.slice(0, 10)).getDay();
  const after = (now: Date, value: string) => Math.round((dayDate(value.slice(0, 10)).getTime() - dayDate(dayId(now)).getTime()) / 86_400_000);
  const each = (choice: Choice, look: (set: Starter, now: Date) => void) => days.forEach((now) => look(buildStarter(choice, { turkish: true, now }), now));
  const all = (set: Starter) => set.pages.filter(({ parent }) => set.pages.find(({ id }) => id === parent)?.kind === "database").flatMap(({ title, props }) => Object.values(props as Record<string, DateValue>).flatMap((value) => (value?.start ? [[title, value] as const] : [])));

  it("İş ve Eğitim'de sınavdan başka hiçbir gelecek gün hafta sonuna düşmez", () => {
    for (const choice of [{ kind: "work" }, { kind: "study" }, { kind: "study", role: "teach" }] as Choice[])
      each(choice, (set, now) => {
        for (const [title, { start }] of all(set)) if (start.slice(0, 10) > dayId(now) && title !== "İktisat sınavı") expect([0, 6], `${title} ${start}`).not.toContain(weekday(start));
      });
  });

  it("aynı alanda iki etkinlik ve sınav üst üste binmez", () => {
    for (const choice of [{ kind: "work" }, { kind: "study" }, { kind: "study", role: "teach" }, { kind: "personal" }] as Choice[])
      each(choice, (set) => {
        const timed = all(set).filter(([, { start }]) => start.length > 10);
        for (const [i, [a, one]] of timed.entries())
          for (const [b, two] of timed.slice(i + 1)) {
            // Haftalık ders, sınavın haftasında da vardır.
            const same = one.repeat || two.repeat ? weekday(one.start) === weekday(two.start) : one.start.slice(0, 10) === two.start.slice(0, 10);
            const [from, to] = [(value: DateValue) => value.start.slice(11), (value: DateValue) => (value.end ?? value.start).slice(11)];
            if (same && a !== "İktisat" && b !== "İktisat") expect(from(one) >= to(two) || from(two) >= to(one), `${a} / ${b} ${one.start}`).toBe(true);
          }
      });
  });

  it("dersler sırasını korur, çalışma kâğıdı dersinden önce çoğaltılır", () => {
    each({ kind: "study", role: "teach" }, (set, now) => {
      const [force, friction, speed, copy] = ["Kuvvet nedir", "Sürtünme deneyi", "Sürat problemleri", "Çalışma kâğıdını çoğalt"].map((title) => dateOf(set, title).start.slice(0, 10)) as [string, string, string, string];
      expect(dayId(now) < force && force < friction && friction < speed && copy < speed && copy > dayId(now), dayId(now)).toBe(true);
    });
  });

  it("sınav günü ders notunda ve listede aynıdır, hep 12 gün sonradır", () => {
    each({ kind: "study" }, (set, now) => {
      const { start } = dateOf(set, "İktisat sınavı");
      expect(after(now, start)).toBe(12);
      expect((named(set, "İktisat ders notu").props as { exam: string[] }).exam[0]).toBe(start.slice(0, 10));
    });
  });

  it("haftalık ve sıradaki günler bugünden sonraki ilk gündür", () => {
    each({ kind: "work" }, (set, now) => {
      const { start } = dateOf(set, "Pazartesi toplantısı");
      expect([weekday(start), after(now, start) >= 1 && after(now, start) <= 7]).toEqual([1, true]);
    });
    each({ kind: "personal" }, (set, now) => {
      const { start } = dateOf(set, "Can'la kahvaltı");
      expect([weekday(start), after(now, start) >= 1 && after(now, start) <= 7]).toEqual([6, true]);
      const { start: from, end } = dateOf(set, "Tatil");
      expect([after(now, from), after(now, end!)]).toEqual([30, 33]);
    });
  });

  it("katalog ay sonuna ancak baskı bu ay bitecekse yetişir", () => {
    const said = new Set<string>();
    each({ kind: "work" }, (set, now) => {
      const line = flat(blocksOf(named(set, "Pazartesi toplantısı"))).map(lineOf).find((text) => text.startsWith("Katalog") && text.includes("yetişiyor"))!;
      said.add(line);
      const print = dayDate(dateOf(set, "Baskıya gönder").start.slice(0, 10));
      if (line.includes("ay sonuna")) expect([print.getMonth(), print.getDate() <= 26], dayId(now)).toEqual([now.getMonth(), true]);
      else expect(print.getMonth() !== now.getMonth() || print.getDate() > 23, dayId(now)).toBe(true);
    });
    expect(said.size).toBe(2);
  });

  it("saat geri ya da ileri alınan ve yılın döndüğü günlerde de takım sağlamdır", () => {
    for (const now of [new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 1, 0, 0), new Date(2028, 1, 28, 12), new Date(2028, 1, 29, 12), new Date(2027, 2, 28, 3), new Date(2027, 9, 31, 1)])
      for (const [, choice, turkish] of BOTH) expect(checkStarter(buildStarter(choice, { turkish, now }))).toEqual([]);
    const set = buildStarter({ kind: "personal" }, { turkish: true, now: new Date(2027, 0, 1, 0, 0) });
    expect(set.pages.some(({ title }) => title === "31 Aralık 2026 Perşembe")).toBe(true);
  });

  it("tahtanın okları kutulara bağlıdır", () => {
    for (const choice of [{ kind: "study" }, { kind: "blank" }] as Choice[]) {
      const items = itemsOf(buildStarter(choice, { turkish: true }).pages.find(({ kind }) => kind === "board")!);
      expect([items.filter((item) => !isArrow(item)).length, items.filter(isArrow).length]).toEqual(choice.kind === "blank" ? [4, 2] : [5, 4]);
    }
  });
});
