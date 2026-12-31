import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { openTasks } from "../server/src/search";
import { Store } from "../server/src/store";
import { type Item, readItems as readBoard } from "../src/board/model";
import { Commands } from "../src/commands";
import { DATABASE, type DateValue, isDone, readFields, readViews, valueOf } from "../src/database/model";
import { addDays, dayId } from "../src/editor/dates";
import type { StoredBlock, StoredContent } from "../src/editor/format";
import { isCounted, nextExam, readItems, upcoming, waiting } from "../src/home/agenda";
import { homesOf } from "../src/home/capture";
import { understand } from "../src/home/understand";
import type { Language } from "../src/i18n";
import { AREAS, type Area } from "../src/sample/area";
import { plantBook } from "../src/sample/book";
import { bookOf } from "../src/sample/books";
import { Calc } from "../src/sheet/calc";
import { readSheets } from "../src/sheet/model";
import { Problem } from "../src/sheet/value";
import type { Json, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { type Card, cardsOf, readStudy } from "../src/study/cards";
import { readExam } from "../src/study/exam";
import { sqlOf } from "./sqlite";

const BOTH = ["tr", "en"] as const;
async function planted(area: Area, language: Language, now: Date, touch = false) {
  const store = new Store(sqlOf(new DatabaseSync(":memory:")));
  const space = new Workspace(store.snapshot(), { apply: async (ops) => store.apply(ops), content: async (id) => store.content(id) });
  const book = (await bookOf(area))({ turkish: language === "tr", now, touch });
  await plantBook(space, new Commands(space), area, book, now);
  expect(await space.saver.flush()).toBe(true);
  const { pages, settings } = store.snapshot();
  const contentOf = (id: string) => store.content(id) as Record<string, Json> | null;
  const blocksOf = (id: string) => ((contentOf(id) as unknown as StoredContent | null)?.blocks ?? []) as StoredBlock[];
  const titles = new Map(pages.map(({ id, title }) => [id, title]));
  const cards = (id: string): Card[] => cardsOf(blocksOf(id), (page) => titles.get(page) ?? "");
  // Satırlar kendi veritabanında sayılır.
  const bases = new Set(pages.filter(({ kind }) => kind === DATABASE).map(({ id }) => id));
  const leaves = pages.filter(({ parent }) => !parent || !bases.has(parent));
  const named = (title: string) => leaves.find((page) => page.title === title)!;
  return { store, space, pages, settings, contentOf, blocksOf, cards, bases, leaves, named, all: JSON.stringify([pages, settings, pages.map(({ id }) => store.content(id))]) };
}
type Planted = Awaited<ReturnType<typeof planted>>;

const flat = (blocks: StoredBlock[]): StoredBlock[] => blocks.flatMap((block) => [block, ...flat(block.children ?? [])]);
/** Yazılar ve kimlikler dışında kalan: iki dilde aynı olmalıdır. */
function shapeOf({ pages, contentOf, blocksOf }: Planted) {
  const at = new Map(pages.map(({ id }, i) => [id, i]));
  const sorted = [...pages].sort((a, b) => (a.parent ? at.get(a.parent)! : -1) - (b.parent ? at.get(b.parent)! : -1) || (a.position < b.position ? -1 : 1));
  const path = (page: Page): string => (page.parent ? `${path(pages[at.get(page.parent)!]!)}/${page.position}` : page.position);
  const inline = (items: StoredBlock["content"] = []) => items.map((item) => ("page" in item ? `→${path(pages[at.get(item.page)!]!)}` : "date" in item ? item.date : item.bold ? "B" : "t")).filter((each) => each !== "t").join();
  return sorted.map((page) => {
    const content = contentOf(page.id);
    const fields = readFields(page.fields);
    return [
      path(page), page.kind, page.icon, page.cover, page.style, page.pinned,
      fields.map(({ type, format, options }) => [type, format, options?.map(({ color, done }) => [color, done])]),
      readViews(page.views).map(({ type, scale, chart }) => [type, scale, chart]),
      Object.values((page.props ?? {}) as Record<string, Json>).map((value) => (value && typeof value === "object" && !Array.isArray(value) ? JSON.stringify(value) : typeof value)).sort(),
      flat(blocksOf(page.id)).map(({ type, content, table, props }) => [type, inline(content), props?.done, table?.rows.map((cells) => cells.length)]),
      content && "items" in content && readBoard(content.items).map((item: Item) => [item.type, "x" in item && [item.x, item.y, item.w, item.h], item.color]),
      content && "sheets" in content && readSheets(content.sheets, "").map(({ cells }) => [...cells].map(([row, line]) => [row, [...line.keys()]])),
    ];
  });
}

const now = new Date(2027, 2, 30, 9);
const PAGES: Record<Area, number> = { work: 15, study: 16, teach: 16, personal: 16 };

describe.each(AREAS.map((area) => [area] as const))("%s defteri", (area) => {
  it("iki dilde aynı sayfalar ve aynı bloklar, ama başka yazılar", async () => {
    const [tr, en] = [await planted(area, "tr", now), await planted(area, "en", now)];
    expect(tr.leaves).toHaveLength(PAGES[area]);
    expect(shapeOf(en)).toEqual(shapeOf(tr));
    const titles = new Set(tr.leaves.map(({ title }) => title));
    expect(en.leaves.filter(({ title }) => titles.has(title))).toEqual([]);
    expect(en.all).not.toMatch(/[ğışĞŞİ]|₺/);
    expect(tr.all).not.toMatch(/\$\d/);
  });

  it.each(BOTH)("bağlantılar, ayarlar ve formüller yerindedir (%s)", async (language) => {
    const { pages, settings, all, contentOf, bases, leaves } = await planted(area, language, now);
    const known = new Set(pages.map(({ id }) => id));
    const linked = [...all.matchAll(/"page":"([^"]+)"/g)].map(([, to]) => to!);
    expect(linked.length).toBeGreaterThan(12);
    expect(linked.filter((id) => !known.has(id))).toEqual([]);
    const { recent, homes, expanded } = settings as { recent: string[]; expanded: string[]; homes: Record<string, string> };
    expect([...recent, ...expanded, ...Object.values(homes)].filter((id) => !known.has(id))).toEqual([]);
    expect([homes.task, homes.event].every((id) => bases.has(id!))).toBe(true);
    expect(all).not.toMatch(/\[\[@?\w|undefined|NaN|—|–/);
    // Boş sayfa yoktur; sözü geçmeyen iş sayfası da kalmaz.
    for (const { id, kind, title } of leaves) if (kind !== DATABASE) expect(contentOf(id), title).toBeTruthy();
    for (const { id, title } of leaves.filter(({ kind }) => kind === "sheet")) {
      const sheets = readSheets(contentOf(id)!.sheets, "");
      const calc = new Calc(sheets, language, now);
      for (const sheet of sheets) for (const [row, line] of sheet.cells) for (const [col, cell] of line) if (cell.f) expect(calc.value(sheet, row, col), `${title} ${row}:${col}`).not.toBeInstanceOf(Problem);
    }
  });

  it.each(BOTH)("adres, e-posta ve telefon geçmez; parmakla kullanana fare anlatılmaz (%s)", async (language) => {
    const { all } = await planted(area, language, now);
    const bare = all.replace(/"(id|page|parent|created_at|edited_at|recent|expanded)":\s*("[^"]*"|\d+|\[[^\]]*\])/g, "").replace(/[\da-f]{8}(-?[\da-f]{4}){3}-?[\da-f]{12}/g, "");
    expect(bare).not.toMatch(/https?:|www\.|\w@\w|(?<![\d.])\+?\d[\d ]{9,}\d(?!\d*["},\]])/);
    expect(bare).not.toMatch(/üniversite|university/i);
    const { all: touched } = await planted(area, language, now, true);
    expect(touched).not.toMatch(/çift tıkla|satıra tıkla|kartı Bitti'ye sürükle|Double-click|Click the empty|drag this card/);
  });
});

/** Ay sonu, yıl sonu, 29 Şubat, pazar, cumartesi, gece yarısı, ayın ilk günü ve art arda sekiz gün. */
const EDGES = [
  new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 1, 0, 0), new Date(2027, 0, 31, 9), new Date(2028, 1, 29, 12), new Date(2028, 2, 1, 0, 0), new Date(2027, 1, 28, 23, 59),
  new Date(2027, 2, 28, 3, 0), new Date(2027, 9, 31, 0, 0), new Date(2027, 4, 1, 8), ...Array.from({ length: 8 }, (_, i) => new Date(2027, 5, 12 + i, i * 3)),
];
describe.each(AREAS.map((area) => [area] as const))("%s defterinin günleri", (area) => {
  it.each(EDGES.map((date) => [date.toString().slice(0, 21), date] as const))("%s", async (_, now) => {
    const { space, pages, bases, settings } = await planted(area, "tr", now);
    const today = dayId(now);
    const items = readItems(space);
    // Bitmemiş iş geçmişte, bitmiş iş gelecekte kalmaz.
    for (const base of pages.filter(({ id }) => bases.has(id) && isCounted(pages.find((page) => page.id === id)))) {
      const fields = readFields(base.fields);
      const field = fields.find(({ type }) => type === "date");
      if (!field) continue;
      for (const row of pages.filter(({ parent }) => parent === base.id)) {
        const value = valueOf(row, field) as DateValue | undefined;
        const done = isDone(row, fields);
        if (!value || done === undefined) continue;
        const end = (value.end ?? value.start).slice(0, 10);
        expect(done ? end < today : end >= today, `${base.title}: ${row.title} ${end}`).toBe(true);
      }
    }
    // İş ve derste yeni gün hafta sonuna konmaz; iktisat sınavının günü ise sabittir.
    if (area !== "personal") {
      const wrong = items.filter(({ value, row, database }) => value && !["Alışkanlıklar"].includes(database.title) && value.start.slice(0, 10) !== today && [0, 6].includes(new Date(`${value.start.slice(0, 10)}T12:00`).getDay()) && !["İktisat sınavı"].includes(row.title) && value.start.slice(0, 10) !== dayId(addDays(now, -1)));
      expect(wrong.map(({ row, value }) => `${row.title} ${value!.start}`)).toEqual([]);
    }
    // Takvim ayın son gününde de ilk gününde de boş durmaz.
    const { event } = homesOf(space);
    const month = items.filter(({ database }) => database.id === event).flatMap(({ value }) => {
      if (!value) return [];
      const days = value.repeat?.unit === "week" ? Array.from({ length: 12 }, (_, i) => dayId(addDays(new Date(`${value.start.slice(0, 10)}T12:00`), i * 7))) : [value.start];
      return days.filter((day) => day.slice(0, 7) === today.slice(0, 7));
    });
    expect(month.length).toBeGreaterThanOrEqual(5);
    // Aynı anda iki etkinlik yoktur.
    const timed = items.filter(({ value, done }) => value && value.end && value.start.length > 10 && done === undefined).flatMap(({ value, row }) => (value!.repeat ? Array.from({ length: 12 }, (_, i) => dayId(addDays(new Date(`${value!.start.slice(0, 10)}T12:00`), i * 7))) : [value!.start.slice(0, 10)]).map((day) => ({ day, from: value!.start.slice(11), to: value!.end!.slice(11), title: row.title })));
    const clash = timed.flatMap((a, i) => timed.slice(i + 1).filter((b) => a.day === b.day && a.from < b.to && b.from < a.to).map((b) => `${a.title} / ${b.title} ${a.day}`));
    expect(clash).toEqual([]);
    // Ana sayfada bekleyen iş ve yaklaşan bir şey hep vardır.
    expect(waiting(items, now, homesOf(space).task).length).toBeGreaterThan(0);
    expect(upcoming(items, now).length).toBeGreaterThan(3);
    const exam = nextExam(upcoming(items, now), now);
    if (area === "study") expect(exam).toMatchObject({ days: 12, row: { title: "İktisat sınavı" } });
    else if (area === "teach") expect(exam?.row.title).toBe("Kuvvet ünitesi sınavı");
    else expect(exam).toBeUndefined();
    expect(Object.keys(settings.activity as object).every((day) => day < today)).toBe(true);
  });
});

describe.each(BOTH.map((language) => [language] as const))("kartlar (%s)", (language) => {
  it("sayfalardan beklenen kartlar çıkar, sınav için dağılır, bugün sorulacak vardır", async () => {
    const book = await planted("study", language, now);
    const top = book.pages.find((page) => readExam(page))!;
    const kids = book.leaves.filter(({ parent }) => parent === top.id).sort((a, b) => (a.position < b.position ? -1 : 1));
    expect([top, ...kids].map(({ id }) => book.cards(id).length)).toEqual([6, 10, 6, 8]);
    const statistics = book.named(language === "tr" ? "İstatistik" : "Statistics");
    const words = book.named(language === "tr" ? "İngilizce sözcükler" : "Spanish words");
    expect([statistics, words].map(({ id }) => book.cards(id).length)).toEqual([6, 8]);
    // Kayıtlı her ilerleme gerçek bir karta aittir.
    const study = readStudy(book.settings.study);
    const today = dayId(now);
    let due = 0;
    for (const [page, saved] of Object.entries(study)) {
      const ids = new Set(book.cards(page).map(({ id }) => id));
      expect(Object.keys(saved).map((key) => key.replace("plan ", "")).filter((id) => !ids.has(id))).toEqual([]);
      due += Object.values(saved).filter(([, day]) => day <= today).length;
    }
    expect(due).toBeGreaterThan(3);
    expect(due).toBeLessThan(16);
  });
  it("öğretmenin notundan sınav çıkar", async () => {
    const book = await planted("teach", language, now);
    for (const [tr, en, count] of [["Kuvvet ve hareket", "Force and motion", 9], ["Isı ve sıcaklık", "Heat and temperature", 6]] as const) {
      const cards = book.cards(book.named(language === "tr" ? tr : en).id);
      expect(cards).toHaveLength(count);
      expect(new Set(cards.map(({ back }) => back)).size).toBeGreaterThanOrEqual(4);
    }
  });
  it("“Buradan bak”ta söylenenler gerçekten olur", async () => {
    for (const [area, tr, en] of [["work", "priz", "outlet"], ["study", "kömür", "coal"], ["teach", "dinamometre", "spring scale"], ["personal", "vapur", "ferry"]] as const) {
      const { pages, contentOf } = await planted(area, language, now);
      const word = language === "tr" ? tr : en;
      const found = pages.filter(({ id, title, props }) => `${title} ${JSON.stringify(props)} ${JSON.stringify(contentOf(id))}`.toLocaleLowerCase(language).includes(word));
      expect(found.length, `${area} ${word}`).toBeGreaterThanOrEqual(3);
    }
    for (const line of language === "tr" ? ["yarın 15.00 toplantı", "yarın 15.00 zümre toplantısı", "yarın 20.00 berber"] : ["meeting tomorrow 3pm", "staff meeting tomorrow 3pm", "barber tomorrow 8pm"]) expect(understand(line, now), line).toMatchObject({ kind: "event" });
  });
});

it("ana sayfada bekleyen işler ne boş ne bunaltıcıdır", async () => {
  const counts = await Promise.all(AREAS.map(async (area) => {
    const { space, store } = await planted(area, "tr", now);
    const todos = openTasks(store.sql).filter(({ host }) => isCounted(space.page(host)));
    return waiting(readItems(space), now, homesOf(space).task).length + todos.length;
  }));
  for (const count of counts) expect(count).toBeGreaterThanOrEqual(3), expect(count).toBeLessThanOrEqual(8);
});

it("tabloların toplamları metinlerde yazanla aynıdır", async () => {
  const value = async (area: Area, language: Language, title: string, tab: number, row: number, col: number) => {
    const { contentOf, named } = await planted(area, language, now);
    const sheets = readSheets(contentOf(named(title).id)!.sheets, "");
    return new Calc(sheets, language, now).value(sheets[tab]!, row, col);
  };
  // Fuar bütçesi: toplantıda ve sunumda geçen üst sınır.
  expect([await value("work", "tr", "Fuar bütçesi", 0, 7, 1), await value("work", "en", "Fair budget", 0, 7, 1)]).toEqual([60000, 3500]);
  expect([await value("teach", "tr", "Gezi bütçesi", 0, 6, 3), await value("teach", "en", "Trip budget", 0, 6, 3)]).toEqual([540, 35]);
  expect([await value("study", "tr", "Yürüme süreleri", 0, 1, 4), await value("study", "tr", "Yürüme süreleri", 0, 2, 4)]).toEqual([16, 15.5]);
  expect(await value("study", "en", "Grade average", 0, 5, 3)).toBeCloseTo(83.4);
  expect([await value("personal", "tr", "Aylık bütçe", 0, 6, 1), await value("personal", "tr", "Aylık bütçe", 0, 6, 2), await value("personal", "en", "Monthly budget", 0, 6, 3)]).toEqual([29300, 25500, 160]);
  expect([await value("teach", "tr", "Not ortalaması", 0, 1, 4), await value("teach", "tr", "Not ortalaması", 1, 7, 1)]).toEqual([89, expect.closeTo(476 / 6)]);
});
