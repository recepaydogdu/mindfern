// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import type { Json } from "../src/store/types";
import { answered, type PageProgress, progressOf, saveStudy, studyOf } from "../src/study/cards";
import { examOf, pagesIn, planExam, readCards, saveAnswer, savePlan } from "../src/study/exam";
import { Road, Web } from "./mac-sync";

/* Aynı hesapta iki cihaz, gerçek sunucu ve gerçek giden kutusuyla. Biri geride kalmışken yaptığı, öbüründe verilen yanıtı silmemeli. Notlar uydurmadır. */

let road: Road;
beforeEach(async () => void (road = await new Road().open()));
afterEach(() => road.close());

const lesson = (count: number) => ({ v: 1, blocks: Array.from({ length: count }, (_, i) => ({ id: `k${i}`, type: "text", content: [{ text: `Terim ${i}: anlamı ${i}` }] })) }) as unknown as Json;
const [FIRST, EXAM] = ["2027-01-02", "2027-01-12"];

/** 12 kartlı sayfa, iki cihazda da açık. */
async function two() {
  const [a, b] = [await new Web(road).enter(), await new Web(road).enter()];
  const space = (await a.post<{ list: { id: string }[] }>("list", {}, "")).list[0]!.id;
  await a.open(space);
  const page = new Commands(a.notes).createPage({ title: "Ders" });
  a.notes.putContent(page, lesson(12));
  await a.sync();
  await b.open(space);
  await b.sync();
  return { a, b, page };
}
const read = (web: Web, page: string, today: string) => readCards(web.notes, pagesIn(web.notes, page, today), () => "", today);
const setExam = async (web: Web, page: string, today: string, day?: string) => {
  const { cards } = await read(web, page, today);
  new Commands(web.notes).setExam(page, today, day, cards);
};
/** Çalışma ekranı açılır: kartlar okunur, plan yazılır. */
async function open(web: Web, page: string, today: string) {
  const { cards } = await read(web, page, today);
  const plan = () => planExam(web.notes, examOf(web.notes, page, today)!, today, cards);
  savePlan(web.notes, plan());
  const answer = (id: string) => saveAnswer(web.notes, plan(), page, id, "knew", today);
  return { answer, due: () => Object.entries(plan()[page]!).filter(([, [, due]]) => due <= today).map(([id]) => id) };
}
async function work(web: Web, page: string, today: string) {
  const screen = await open(web, page, today);
  for (const id of screen.due()) screen.answer(id);
}
/** Yanıtlar gidip gelir; iki cihaz ve sunucu aynı şeyi bilir. */
async function meet(first: Web, second: Web, page: string): Promise<PageProgress> {
  for (const web of [first, second, first, second]) await web.sync();
  expect(first.notes.setting("study")).toEqual(second.notes.setting("study"));
  expect((await first.state()).settings.study ?? {}).toEqual(first.notes.setting("study") ?? {});
  return progressOf(first.notes, page);
}
const answers = (web: Web, page: string) => structuredClone(progressOf(web.notes, page));

describe("geride kalan cihaz", () => {
  it("yalnız çalışma ekranını açarsa öbüründeki yanıtlar kalır", async () => {
    const { a, b, page } = await two();
    await setExam(a, page, FIRST, EXAM);
    for (const web of [a, b]) await web.sync();
    for (const today of [FIRST, "2027-01-03", "2027-01-04"]) await work(a, page, today);
    await a.sync();
    const known = answers(a, page);
    expect(Object.keys(known).length).toBeGreaterThan(5);
    await open(b, page, "2027-01-05");
    expect(await meet(b, a, page)).toEqual(known);
    // Yanıtlanmış kartın planı ilk yazmada kalmaz.
    await work(b, page, "2027-01-05");
    await meet(b, a, page);
    const saved = (a.notes.setting("study") as Record<string, object>)[page]!;
    expect(Object.keys(saved)).toHaveLength(12);
  });
  it("sınav koyarsa öbüründe sınavsız öğrenilenler kalır", async () => {
    const { a, b, page } = await two();
    const { cards } = await read(a, page, FIRST);
    saveStudy(a.notes, { [page]: Object.fromEntries(cards[page]!.map(({ id }) => [id, answered(undefined, "knew", FIRST)])) });
    await a.sync();
    const known = answers(a, page);
    await setExam(b, page, FIRST, EXAM);
    expect(await meet(b, a, page)).toEqual(known);
    expect(Object.keys(known)).toHaveLength(12);
  });
  it("sınavı kaldırırsa ya da gününü değiştirirse öbüründeki yanıtlar kalır", async () => {
    for (const day of [undefined, "2027-01-20"]) {
      const { a, b, page } = await two();
      await setExam(a, page, FIRST, EXAM);
      for (const web of [a, b]) await web.sync();
      await work(a, page, FIRST);
      const known = answers(a, page);
      await setExam(b, page, FIRST, day);
      const kept = await meet(...((day ? [a, b] : [b, a]) as [Web, Web]), page);
      expect(kept).toEqual(known);
      expect(Object.keys(known).length).toBeGreaterThan(0);
    }
  });
  it("eski kart listesiyle yanıt verirse öbüründe yeni yazılan kartların yanıtı kalır", async () => {
    const { a, b, page } = await two();
    await setExam(a, page, FIRST, EXAM);
    for (const web of [a, b]) await web.sync();
    const before = await open(b, page, FIRST);
    a.notes.putContent(page, lesson(15));
    const now = await open(a, page, FIRST);
    for (const id of ["k12", "k13", "k14"]) now.answer(id);
    for (const web of [a, b]) await web.sync();
    before.answer("k0");
    const known = await meet(b, a, page);
    expect(["k0", "k12", "k13", "k14"].map((id) => known[id]?.[0])).toEqual([1, 1, 1, 1]);
    expect(Object.keys(studyOf(a.notes)[page]!)).toHaveLength(15);
  });
  it("yanıtlar gelmiş, sayfanın yeni yazısı daha gelmemişken başka kartı yanıtlarsa hiçbiri kaybolmaz", async () => {
    for (const exam of [undefined, EXAM]) {
      const { a, b, page } = await two();
      if (exam) await setExam(a, page, FIRST, exam);
      for (const web of [a, b]) await web.sync();
      await b.notes.content(page);
      a.notes.putContent(page, lesson(15));
      const answer = (web: Web, ids: string[]) => saveStudy(web.notes, { [page]: { ...studyOf(web.notes)[page], ...Object.fromEntries(ids.map((id) => [id, answered(undefined, "knew", FIRST)])) } });
      answer(a, ["k12", "k13", "k14"]);
      await a.sync();
      // Yazı yolda kalır.
      const { fresh } = b.outbox;
      let arrive = () => {};
      const road = new Promise<void>((done) => (arrive = done));
      b.outbox.fresh = async (id) => (await road, fresh.call(b.outbox, id));
      b.outbox.hear({ rev: Number.MAX_SAFE_INTEGER });
      await b.outbox.send();
      const { cards } = await read(b, page, FIRST);
      expect([cards[page]!.length, Object.keys(progressOf(b.notes, page))]).toEqual([12, ["k12", "k13", "k14"]]);
      answer(b, ["k0"]);
      arrive();
      const known = await meet(b, a, page);
      expect(Object.keys(known).sort()).toEqual(["k0", "k12", "k13", "k14"]);
      // Yazı gelince ekran da ana sayfa da onları yine sayar.
      await read(b, page, FIRST);
      await meet(b, a, page);
      expect(Object.keys(studyOf(a.notes)[page]!).filter((id) => known[id]).sort()).toEqual(["k0", "k12", "k13", "k14"]);
    }
  });
});
