import { seedOf } from "../src/templates/seed";
import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { type DateValue, newView, readFields, readViews, valueOf } from "../src/database/model";
import { newField } from "../src/database/menus";
import { Documents } from "../src/editor/documents";
import type { StoredContent } from "../src/editor/format";
import { lastSeen } from "../src/shell/places";
import { drawFrond } from "../src/home/Frond";
import { ACTIVITY, logActivity, pagesMade, readActivity, readWeek, weekDays, yearWeeks } from "../src/home/activity";
import { nextExam, planDay, readItems, unplanned, upcoming, waiting } from "../src/home/agenda";
import { Capture, DAILY_PARENT, homesOf } from "../src/home/capture";
import { PlannedTodos } from "../src/home/planned";
import { translate, type Translate } from "../src/i18n";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const t: Translate = (key, values) => translate("tr", key, values);
/** Cuma. */
const NOW = new Date(2026, 11, 25, 14, 10);

function open() {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const documents = new Documents(space, "tr");
  return { space, commands, documents, capture: new Capture(space, commands, documents, t, "tr") };
}
const text = async (space: Workspace, id: string) =>
  ((await space.content(id)) as unknown as StoredContent | null)?.blocks.map(({ content }) => (content as { text: string }[] | undefined)?.map((each) => each.text).join("") ?? "");

describe("son sayfalar", () => {
  it("son açılanlar yetmezse son düzenlenenlerle tamamlanır; satır ve şablon girmez", () => {
    const { space, commands } = open();
    const [a, b, c] = ["A", "B", "C"].map((title) => commands.createPage({ title })) as [string, string, string];
    const base = commands.createDatabase({ title: "D", fields: [], views: [] });
    commands.addRow(base, { title: "Satır" });
    space.putSetting("recent", [b]);
    expect(lastSeen(space, 9).map(({ id }) => id).sort()).toEqual([a, b, c, base].sort());
    expect(lastSeen(space, 2)[0]!.id).toBe(b);
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    expect(pagesMade(space, day, day)).toHaveLength(4);
    expect(pagesMade(space, "2020-01-01", "2020-01-07")).toEqual([]);
  });
});

describe("hızlı not", () => {
  it("“yarın 15:00” doğru güne ve saate düşer", async () => {
    const { space, capture } = open();
    const { page, place } = await capture.save("yarın 15:00 diş randevusu", "auto", { now: NOW });
    const row = space.page(page)!;
    const calendar = space.page(row.parent!)!;
    const date = readFields(calendar.fields).find(({ type }) => type === "date")!;
    expect(row.title.toLowerCase()).toBe("diş randevusu");
    expect((valueOf(row, date) as DateValue).start).toBe("2026-12-26T15:00");
    expect([place, calendar.title]).toEqual(["Takvim", "Takvim"]);
  });

  it("aynı tür aynı yere gider; yeri silinmişse yenisi açılır", async () => {
    const { space, commands, capture } = open();
    const parentOf = async (note: string) => space.page((await capture.save(note, "tasks", { now: NOW })).page)!.parent!;
    const first = await parentOf("süt al");
    expect(await parentOf("ekmek al")).toBe(first);
    commands.trashPage(first);
    const second = await parentOf("yumurta al");
    expect(second).not.toBe(first);
    expect(space.isLive(second)).toBe(true);
  });

  it("her para birimi kendi sütununa yazılır", async () => {
    const { space, capture } = open();
    const lira = space.page((await capture.save("market 250 tl", "auto", { now: NOW })).page)!;
    const dollar = space.page((await capture.save("domain $12", "auto", { now: NOW })).page)!;
    const numbers = readFields(space.page(lira.parent!)!.fields).filter(({ type }) => type === "number");
    expect(dollar.parent).toBe(lira.parent);
    expect(numbers.map(({ format }) => format)).toEqual(["try", "usd"]);
    expect(numbers.map((field) => [valueOf(lira, field), valueOf(dollar, field)])).toEqual([[250, undefined], [undefined, 12]]);
  });

  it("yeni para biriminin sütunu da toplamıyla açılır", async () => {
    const { space, capture } = open();
    const save = async (note: string) => space.page((await capture.save(note, "auto", { now: NOW })).page)!.parent!;
    const home = await save("coffee $4");
    for (const note of ["book 20 euro", "tea £3", "market 250 tl", "domain $12"]) expect(await save(note)).toBe(home);
    const { fields, views } = space.page(home)!;
    const numbers = readFields(fields).filter(({ type }) => type === "number");
    expect(numbers.map(({ format }) => format)).toEqual(["usd", "eur", "gbp", "try"]);
    expect(readViews(views).map(({ sums }) => sums)).toEqual([Object.fromEntries(numbers.map(({ id }) => [id, "sum"]))]);
  });

  it("yeni Bütçe ilk yazılan para birimiyle açılır, boş ₺ sütunu gelmez; tutarsız açılırsa ₺ gelir", async () => {
    const formats = async (note: string, kind?: "budget") => {
      const { space, capture } = open();
      const home = space.page((await capture.save(note, "auto", { now: NOW, kind })).page)!.parent!;
      return readFields(space.page(home)!.fields).map(({ type, name, format }) => (type === "number" ? `${name} ${format}` : type));
    };
    expect(await formats("coffee $4")).toEqual(["Tutar ($) usd", "date"]);
    expect(await formats("market 250 tl")).toEqual(["Tutar (₺) try", "date"]);
    expect(await formats("market", "budget")).toEqual(["Tutar (₺) try", "date"]);
  });

  it("kişinin değiştirdiği toplamlara ve görünümlere dokunulmaz", async () => {
    const { space, commands, capture } = open();
    const home = space.page((await capture.save("market 250 tl", "auto", { now: NOW })).page)!.parent!;
    await capture.save("coffee $4", "auto", { now: NOW });
    const [lira, dollar] = readFields(space.page(home)!.fields).filter(({ type }) => type === "number").map(({ id }) => id) as [string, string];
    const sums = () => readViews(space.page(home)!.views).map((view) => view.sums);
    commands.setViews(home, ([table]) => [{ ...table!, sums: { [lira]: "average" } }, newView("table"), newView("calendar")]);
    // Var olan sütuna yazmak kaldırılan toplamı geri getirmez.
    await capture.save("domain $12", "auto", { now: NOW });
    expect(sums()).toEqual([{ [lira]: "average" }, {}, {}]);
    // Toplamı hiç kalmamış görünüme yeni sütunun toplamı da eklenmez.
    await capture.save("book 20 euro", "auto", { now: NOW });
    expect(sums()).toEqual([{ [lira]: "average" }, {}, {}]);
    // Bir tutarın toplamı duruyorsa yenisi yanına eklenir, eskiler aynı kalır.
    commands.setViews(home, ([table, ...rest]) => [{ ...table!, sums: { [lira]: "average", [dollar]: "sum" } }, ...rest]);
    await capture.save("tea £3", "auto", { now: NOW });
    const pound = readFields(space.page(home)!.fields).find(({ format }) => format === "gbp")!.id;
    expect(sums()).toEqual([{ [lira]: "average", [dollar]: "sum", [pound]: "sum" }, {}, {}]);
  });

  it("çok satırlı notun ilk satırı ad, kalanı yazı olur", async () => {
    const { space, capture } = open();
    const { page } = await capture.save("Alışveriş\nsüt\nekmek", "page", { now: NOW });
    expect(space.page(page)!.title).toBe("Alışveriş");
    expect(await text(space, page)).toEqual(["süt", "ekmek"]);
  });

  it("günlük sayfa seçilen şablonla açılır; iki istek aynı günü iki kez açmaz", async () => {
    const { space, commands, capture } = open();
    const page = commands.createPage({ title: "Günüm" });
    space.putContent(page, { v: 1, blocks: [{ id: "a", type: "heading", content: [{ text: "Sabah" }] }] });
    space.putSetting("dailyTemplate", commands.plant(await seedOf(space, page), { template: true }));
    const [first, second] = await Promise.all([capture.today("2026-12-25"), capture.today("2026-12-25")]);
    expect(first).toBe(second);
    expect(space.page(first)).toMatchObject({ props: { day: "2026-12-25" }, template: false, parent: homesOf(space).daily });
    expect(space.page(first)!.title).toContain("25 Aralık 2026");
    expect(await text(space, first)).toEqual(["Sabah"]);
  });

  it("bugünün sayfası tektir ve yazılanlar altına eklenir", async () => {
    const { space, capture } = open();
    const first = await capture.save("bir", "today", { now: NOW });
    const second = await capture.save("iki", "today", { now: NOW });
    expect(second.page).toBe(first.page);
    expect(await text(space, first.page)).toEqual(["bir", "iki"]);
    expect(space.page(first.page)!.title).toContain("25 Aralık 2026");
    expect(space.page(first.page)!.parent).toBe(homesOf(space).daily);
    space.putSetting(DAILY_PARENT, "");
    expect(space.page(await capture.today("2026-12-26"))!.parent).toBeNull();
  });
});

describe("ajanda", () => {
  function tasks() {
    const { space, commands } = open();
    const status = newField("status", t);
    const date = newField("date", t);
    const id = commands.createDatabase({ title: "İşler", fields: [status, date], views: [newView("table")] });
    const [todo, , done] = status.options!;
    const add = (title: string, value?: DateValue, finished = false) =>
      commands.addRow(id, { title, values: { [status.id]: (finished ? done : todo)!.id, ...(value && { [date.id]: value }) } });
    return { space, commands, id, date, add };
  }
  const titles = (items: { row: { title: string } }[]) => items.map(({ row }) => row.title);

  it("bekleyenler günü gelenlerdir; bitenler ve ilerisi sayılmaz", () => {
    const { space, commands, id, add } = tasks();
    add("bugün", { start: "2026-12-25" });
    add("geciken", { start: "2026-12-20" });
    add("yarın", { start: "2026-12-26" });
    add("biten", { start: "2026-12-20" }, true);
    add("tarihsiz");
    expect(titles(waiting(readItems(space), NOW))).toEqual(["geciken", "bugün"]);
    expect(titles(waiting(readItems(space), NOW, id))).toEqual(["geciken", "bugün", "tarihsiz"]);
    expect(titles(upcoming(readItems(space), NOW))).toEqual(["yarın"]);
    commands.setStyle(id, { uncounted: true });
    expect(readItems(space)).toEqual([]);
  });

  it("tekrarlayan işin sıradaki günü gelir", () => {
    const { space, commands } = open();
    const date = newField("date", t);
    const id = commands.createDatabase({ fields: [date], views: [newView("calendar", date.id)] });
    commands.addRow(id, { title: "toplantı", values: { [date.id]: { start: "2026-12-04T10:00", repeat: { every: 1, unit: "week" } } } });
    commands.addRow(id, { title: "geçmiş", values: { [date.id]: { start: "2026-12-24" } } });
    commands.addRow(id, { title: "Matematik sınavı", values: { [date.id]: { start: "2026-12-30" } } });
    const coming = upcoming(readItems(space), NOW);
    expect(coming.map(({ row, value }) => [row.title, value.start])).toEqual([
      ["Matematik sınavı", "2026-12-30"],
      ["toplantı", "2027-01-01T10:00"],
    ]);
    expect(nextExam(coming, NOW)?.days).toBe(5);
  });

  it("gün planı dolu saatlerin arasına yerleşir ve tek adımda geri alınır", () => {
    const { space, commands, id, date, add } = tasks();
    add("dolu", { start: "2026-12-25T15:00", end: "2026-12-25T16:15" });
    const [a, b] = [add("a"), add("b")];
    const plan = planDay(readItems(space), NOW, id);
    const undo = commands.setRows(plan);
    const at = (row: string) => (valueOf(space.page(row)!, date) as DateValue | undefined)?.start;
    expect([at(a), at(b)]).toEqual(["2026-12-25T16:30", "2026-12-25T17:30"]);
    expect(planDay(readItems(space), NOW, id)).toEqual([]);
    undo();
    expect([at(a), at(b)]).toEqual([undefined, undefined]);
    expect(planDay(readItems(space), new Date(2026, 11, 25, 20, 30), id)).toEqual([]);
    expect(Object.values(planDay(readItems(space), new Date(2026, 11, 25, 4), id)[0]!.values)[0]).toMatchObject({ start: "2026-12-25T09:00" });
  });
});

describe("sayfadaki yapılacakları planlama", () => {
  const box = (done?: boolean) => ({ v: 1, blocks: [{ id: "k", type: "todo", ...(done && { props: { done } }), content: [{ text: "Süt al" }] }] }) as unknown as Json;
  it("önce satırlar, sonra kutular yerleşir; eklenen kutu ikinci kez sayılmaz", async () => {
    const { space, commands, capture } = open();
    const page = commands.createPage({ title: "Liste" });
    space.putContent(page, box());
    const todo = { host: page, page, block: "k", text: " Süt al " };
    const [planned] = planDay(readItems(space), NOW, undefined, [], [todo, { ...todo, block: "bos", text: " " }]);
    expect(planned).toMatchObject({ title: "Süt al", start: "2026-12-25T14:30", end: "2026-12-25T15:30", todo });
    const { result: row, revert } = commands.group(() => capture.schedule(planned!));
    expect(waiting(readItems(space), NOW).map((item) => [item.row.title, item.value?.start])).toEqual([["Süt al", "2026-12-25T14:30"]]);
    expect(unplanned([todo], readItems(space))).toEqual([]);
    expect(((await space.content(row)) as unknown as StoredContent).blocks[0]!.content).toEqual([{ page }]);
    revert();
    expect(unplanned([todo], readItems(space))).toEqual([todo]);
  });

  it("kutu ile satır birlikte biter; silinen kutu işi bitirmez", async () => {
    const { space, commands, documents, capture } = open();
    const page = commands.createPage({ title: "Liste" });
    space.putContent(page, box());
    const todo = { host: page, page, block: "k", text: "Süt al" };
    const row = capture.schedule({ id: "x", title: "Süt al", start: "2026-12-25T15:00", end: "2026-12-25T16:00", values: {}, todo });
    const isDone = () => readItems(space).find((item) => item.row.id === row)!.done;
    const ticked = async () => ((await space.content(page)) as unknown as StoredContent).blocks[0]?.props?.done === true;
    const links = new PlannedTodos(space, commands, documents);
    await links.sync([todo]);
    commands.setDone(row, true);
    await links.sync([todo]);
    expect(await ticked()).toBe(true);
    commands.setDone(row, false);
    await links.sync([]);
    expect(await ticked()).toBe(false);
    await links.sync([todo]);
    space.putContent(page, { v: 1, blocks: [] } as unknown as Json);
    await links.sync([]);
    expect(isDone()).toBe(false);
    space.putContent(page, box());
    await links.sync([todo]);
    space.putContent(page, box(true));
    await links.sync([]);
    expect(isDone()).toBe(true);
  });
});

describe("haftalık özet", () => {
  it("hafta pazartesi başlar; eski günler atılır", () => {
    expect(weekDays(NOW)).toEqual(["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
    expect(weekDays(new Date(2026, 11, 27))[0]).toBe("2026-12-21");
    let all = logActivity({ "2025-12-01": { done: 9, pages: {} }, "2026-12-16": { done: 2, pages: {} } }, { done: 1, page: "a" }, NOW);
    all = logActivity(all, { page: "b" }, NOW);
    all = logActivity(all, { page: "b" }, NOW);
    expect(Object.keys(all)).toEqual(["2026-12-16", "2026-12-25"]);
    expect(readWeek(all, NOW, 0, () => true)).toMatchObject({ done: 1, before: 2, busiest: "b" });
    expect(readWeek(all, NOW, 0, (id) => id === "a").busiest).toBe("a");
  });

  it("yılın eğreltisi haftaları sayar; eski günler toplam olarak kalır", () => {
    const all = logActivity({ "2025-12-30": { done: 0, pages: { a: 5 } }, "2026-01-01": { done: 1, pages: { a: 2, b: 3 } }, "2026-01-08": { done: 0, pages: { a: 4 } } }, { page: "a" }, NOW);
    expect(all["2026-01-01"]).toEqual({ done: 1, pages: { "*": 5 } });
    expect(logActivity(all, {}, NOW)["2026-01-01"]).toEqual({ done: 1, pages: { "*": 5 } });
    const weeks = yearWeeks(all, "2026-12-25");
    expect(weeks).toHaveLength(52);
    expect([weeks[0], weeks[1], weeks[2], weeks.at(-1)]).toEqual([5, 4, 0, 1]);
    expect(yearWeeks({}, "2027-01-01")).toEqual([0]);
    for (const some of [weeks, [0], [], Array(53).fill(0)]) {
      const drawn = drawFrond(some);
      expect(drawn.leaves).toHaveLength(some.length);
      expect(JSON.stringify(drawn)).not.toMatch(/NaN|Infinity|null/);
    }
  });

  it("işaretlenen yapılacak bir kez sayılır, işareti kalkınca düşer", () => {
    const { space, commands } = open();
    const id = commands.createPage({ title: "Liste" });
    const put = (...marks: boolean[]) =>
      space.putContent(id, { v: 1, blocks: marks.map((done, i) => ({ id: `b${i}`, type: "todo", ...(done && { props: { done } }), content: [{ text: "x" }] })) } as unknown as Json);
    const count = () => Object.values(readActivity(space.setting(ACTIVITY)))[0]?.done;
    put(false, false);
    expect(count()).toBe(0);
    put(true, false);
    put(true, false);
    expect(count()).toBe(1);
    put(true, true);
    expect(count()).toBe(2);
    put(false, true);
    expect(count()).toBe(1);
    // Biten işi listeden silmek emeği geri almaz.
    put(false);
    expect(count()).toBe(1);
  });
});
