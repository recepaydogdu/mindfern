import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import type { StoredBlock } from "../src/editor/format";
import type { Json, Page } from "../src/store/types";
import { merge } from "../src/store/merge";
import { Workspace } from "../src/store/workspace";
import { type Answer, type Card, isDue, isWaiting, later, type PageProgress, progressOf, readStudy, saveStudy, settleStudy, studyOf } from "../src/study/cards";
import { answeredFor, type Cards, daysLeft, dropPlan, duePages, type Exam, examOf, forecast, isFinalLook, nextDay, pagesIn, planExam, readCards, readExam, saveAnswer, savePlan, type Study, withExam } from "../src/study/exam";

const FROM = "2027-01-02";
const cardsNamed = (count: number, name = "k"): Card[] => Array.from({ length: count }, (_, i) => ({ id: `${name}${i}`, front: `s${i}`, back: `c${i}` }));

function open(contents: Record<string, Json> = {}) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async (id) => (contents[id] === "bozuk" ? Promise.reject(new Error("okunamadı")) : (contents[id] ?? null)) });
  const commands = new Commands(space);
  const setExam = (page: string, day?: string, today = FROM) => space.putPages([{ id: page, set: { props: withExam(space.page(page)!, today, day) } }]);
  return { space, commands, setExam, add: (title: string, parent: string | null = null) => commands.createPage({ title, parent }) };
}
/** Tek sayfalı, planı yazılmış sınav. */
function ready(count: number, days: number, study?: Study) {
  const made = open();
  const page = made.add("Tarih");
  const cards: Cards = { [page]: cardsNamed(count) };
  if (study) made.space.putSetting("study", { [page]: Object.values(study)[0]! } as never);
  made.setExam(page, later(FROM, days));
  const exam = () => readExam(made.space.page(page))!;
  savePlan(made.space, planExam(made.space, exam(), FROM, cards, true));
  return { ...made, page, cards, exam };
}
/** Tek sayfanın kayıtlarını yazar. */
const saveProgress = (space: Workspace, page: string, each: PageProgress) => saveStudy(space, { [page]: each });
/** 0.5.1'in kaydetmesi: bir sayfada kartı olmayan her kaydı siler, öbür sayfaları okuyabildiği gibi geri yazar. */
function saveOld(space: Workspace, page: string, cards: Card[], each: PageProgress) {
  const ids = new Set(cards.map(({ id }) => id));
  const kept = Object.fromEntries(Object.entries(each).filter(([id]) => ids.has(id)));
  space.putSetting("study", Object.fromEntries(Object.entries({ ...readStudy(space.setting("study")), [page]: kept }).filter(([id, each]) => space.page(id) && Object.keys(each).length)) as never);
}
const dueOn = (plan: Study, today: string) => Object.entries(plan).flatMap(([page, each]) => Object.entries(each).flatMap(([id, now]) => (isDue(now, today) ? [{ page, id, fresh: isWaiting(now) }] : [])));
const counts = (plan: Study) => Object.values(plan).flatMap(Object.values).filter(isWaiting).reduce<Record<string, number>>((sum, [, due]) => ({ ...sum, [due]: (sum[due] ?? 0) + 1 }), {});

/** Bir günü çalışır; sorulan kartları döndürür. */
function work(space: Workspace, exam: Exam, cards: Cards, today: string, give: () => Answer = () => "knew") {
  const plan = planExam(space, exam, today, cards);
  const due = dueOn(plan, today);
  for (const { page, id } of due) saveAnswer(space, plan, page, id, give(), today);
  return due;
}
function dice(seed: number) {
  let now = seed;
  return () => (now = (Math.imul(now, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
}

describe("dağıtma", () => {
  it("60 kart 10 güne: ilk altı gün onar yeni kart, son iki gün her kart bir kez daha", () => {
    const { space, page, cards, exam } = ready(60, 10);
    const saved = studyOf(space);
    const said = forecast(exam(), planExam(space, exam(), FROM, cards), saved, FROM);
    const days = Array.from({ length: 10 }, (_, i) => work(space, exam(), cards, later(FROM, i)));
    expect(days.map((due) => due.filter(({ fresh }) => fresh).length)).toEqual([10, 10, 10, 10, 10, 10, 0, 0, 0, 0]);
    expect(days.slice(0, 8).map(({ length }) => length)).toEqual([10, 20, 20, 20, 30, 30, 20, 10]);
    expect(Object.values(studyOf(space)[page]!).every(([, , seen]) => seen! >= "2027-01-10")).toBe(true);
    // Kaydetmeden önce söylenen yük, çalışınca çıkanla aynıdır.
    expect(said).toEqual({ cards: 60, days: 10, fresh: 10, most: Math.max(...days.map(({ length }) => length)) });
  });
  it("sınav yarınsa hepsi bugün, bir kez; öğrenilmiş kart da son kez sorulur", () => {
    const { space, cards, exam, page } = ready(6, 1, { p: { k0: [5, "2027-02-20"] } });
    expect(work(space, exam(), cards, FROM)).toHaveLength(6);
    expect(work(space, exam(), cards, FROM)).toEqual([]);
    expect(studyOf(space)[page]!.k0).toEqual([5, "2027-02-06", FROM]);
  });
  it("kart çok gün azsa da az kart çok gündeyse de hepsi yerini bulur", () => {
    expect(counts(planExam(...only(ready(300, 3))))).toEqual({ "2027-01-02": 150, "2027-01-03": 150 });
    expect(Object.values(counts(planExam(...only(ready(4, 10)))))).toEqual([1, 1, 1, 1]);
    const { space, cards, exam } = ready(300, 3);
    expect(forecast(exam(), planExam(space, exam(), FROM, cards), studyOf(space), FROM)).toEqual({ cards: 300, days: 3, fresh: 150, most: 300 });
  });
  it("kaçan günlerin kartları kalan günlere eşit dağılır", () => {
    const { space, cards, exam } = ready(60, 10);
    work(space, exam(), cards, FROM);
    work(space, exam(), cards, "2027-01-03");
    expect(counts(planExam(space, exam(), "2027-01-06", cards))).toEqual({ "2027-01-06": 20, "2027-01-07": 20 });
    // Yeni kartların günleri bütünüyle kaçtıysa kalan bütün günlere yayılır.
    expect(counts(planExam(space, exam(), "2027-01-09", cards))).toEqual({ "2027-01-09": 14, "2027-01-10": 13, "2027-01-11": 13 });
  });
  it("sonradan yazılan kart en boş güne girer, silinen kart plandan düşer", () => {
    const { space, page, cards, exam } = ready(60, 10);
    const now: Cards = { [page]: [...cards[page]!.slice(1), ...cardsNamed(6, "yeni")] };
    savePlan(space, planExam(space, exam(), FROM, now));
    settleStudy(space, now, studyOf(space), FROM);
    expect(studyOf(space)[page]!.k0).toBeUndefined();
    expect(Object.values(counts(studyOf(space))).sort()).toEqual([10, 11, 11, 11, 11, 11]);
  });
  it("gün içinde ekran kapanıp açılınca biten kart yeniden gelmez; bilinemeyen gelir", () => {
    const { space, page, cards, exam } = ready(60, 10);
    const plan = planExam(space, exam(), FROM, cards);
    const [first, second, ...rest] = dueOn(plan, FROM);
    saveAnswer(space, plan, page, first!.id, "knew", FROM);
    saveAnswer(space, plan, page, second!.id, "forgot", FROM);
    expect(dueOn(planExam(space, exam(), FROM, cards), FROM).map(({ id }) => id).sort()).toEqual([second!, ...rest].map(({ id }) => id).sort());
    expect(nextDay(plan, FROM)).toBe("2027-01-03");
  });
  it("sınav günü yeni kart sorulmaz, son bakış son günlerdedir", () => {
    const { space, cards, exam } = ready(60, 10);
    expect(dueOn(planExam(space, exam(), "2027-01-12", cards), "2027-01-12")).toEqual([]);
    expect(["2027-01-09", "2027-01-10", "2027-01-11", "2027-01-12"].map((day) => isFinalLook(exam(), day))).toEqual([false, true, true, false]);
    expect([daysLeft(exam(), FROM), daysLeft(exam(), "2027-01-12")]).toEqual([10, 0]);
  });
  it("yaz saati ve yıl sonu günleri kaydırmaz", () => {
    for (const from of ["2026-12-28", "2027-03-25", "2027-10-28"]) {
      const { space, add, setExam } = open();
      const page = add("A");
      const cards = { [page]: cardsNamed(30) };
      setExam(page, later(from, 10), from);
      const plan = planExam(space, readExam(space.page(page))!, from, cards);
      expect(counts(plan)).toEqual(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [later(from, i), 5])));
    }
  });
  it("rastgele: yeni kart sınavdan önce bir güne konur; gün atlanmazsa hepsi son günlerde görülür", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const roll = dice(seed);
      const [count, length] = [1 + Math.floor(roll() * 80), 1 + Math.floor(roll() * 40)];
      const { space, page, cards, exam } = ready(count, length);
      const skips = seed % 2 === 0;
      for (let i = 0; i < length; i++) {
        const today = later(FROM, i);
        const plan = planExam(space, exam(), today, cards);
        expect(Object.keys(plan[page]!)).toHaveLength(count);
        for (const now of Object.values(plan[page]!)) if (isWaiting(now)) expect(now[1] >= today && now[1] < exam().day).toBe(true);
        expect(duePages(space, today)[0]?.count ?? 0).toBe(dueOn(plan, today).length);
        if (!skips || roll() > 0.3) work(space, exam(), cards, today, () => (["forgot", "hard", "knew", "knew", "knew"] as const)[Math.floor(roll() * 5)]!);
      }
      if (!skips) for (const [, , seen] of Object.values(studyOf(space)[page]!)) expect(isFinalLook(exam(), seen!) || length === 1).toBe(true);
    }
  });
});
const only = ({ space, exam, cards }: ReturnType<typeof ready>) => [space, exam(), FROM, cards] as const;

describe("asıl kayıt", () => {
  it("sınav eklenip kaldırılınca sorulmamış kartların kaydı eski hâline döner", () => {
    const before = { k0: [5, "2027-02-20"], k1: [2, "2027-01-04"] };
    const { space, page, cards, exam, setExam } = ready(20, 10, { p: before as unknown as PageProgress });
    expect(planExam(space, exam(), FROM, cards)[page]!.k0![1] >= "2027-01-10").toBe(true);
    setExam(page);
    dropPlan(space, [page], FROM);
    expect(studyOf(space)).toEqual({ [page]: before });
    expect(space.page(page)!.props).toBeNull();
  });
  it("öne çekilen kart bilinirse basamak çıkmaz; bilinemezse ve zorlanılırsa bugünkü kural geçer", () => {
    expect(answeredFor([3, "2027-01-20"], "2027-01-10", "knew", "2027-01-10")).toEqual([3, "2027-01-17", "2027-01-10"]);
    expect(answeredFor([3, "2027-01-20"], "2027-01-10", "hard", "2027-01-10")).toEqual([3, "2027-01-13", "2027-01-10"]);
    expect(answeredFor([3, "2027-01-20"], "2027-01-10", "forgot", "2027-01-10")).toEqual([0, "2027-01-10", "2027-01-10"]);
    expect(answeredFor([2, "2027-01-05"], "2027-01-05", "knew", "2027-01-05")).toEqual([3, "2027-01-12", "2027-01-05"]);
    expect(answeredFor([0, "2027-01-05", ""], "2027-01-05", "knew", "2027-01-05")).toEqual([1, "2027-01-06", "2027-01-05"]);
  });
  it("tarih değişince sorulmamışlar bugünden baştan dağılır, öğrenilenler kalır", () => {
    const { space, page, cards, exam, setExam } = ready(60, 10);
    work(space, exam(), cards, FROM);
    setExam(page, "2027-01-23", "2027-01-03");
    savePlan(space, planExam(space, exam(), "2027-01-03", cards, true));
    expect(counts(studyOf(space))["2027-01-14"]).toBe(4);
    expect(Object.values(studyOf(space)[page]!).filter(([level]) => level === 1)).toHaveLength(10);
  });
  it("sınav geçince ya da geri alınınca plan yok sayılır", () => {
    const { space, page, exam, cards } = ready(60, 10);
    work(space, exam(), cards, FROM);
    expect(Object.keys(progressOf(space, page))).toHaveLength(10);
    expect(duePages(space, "2027-01-13")).toEqual([{ page, count: 10 }]);
    space.putPages([{ id: page, set: { props: null } }]);
    expect(duePages(space, "2027-01-05")).toEqual([{ page, count: 10 }]);
  });
  it("eski sürüm bir sayfada yanıt verince yalnız o sayfanın planı düşer; yanıtlar kalır, plan yeniden dağılır", () => {
    const { space, add, setExam } = open();
    const root = add("Tarih");
    const sub = add("Alt", root);
    const cards: Cards = { [root]: cardsNamed(10), [sub]: cardsNamed(10) };
    setExam(root, "2027-01-12");
    const exam = readExam(space.page(root))!;
    savePlan(space, planExam(space, exam, FROM, cards, true));
    saveAnswer(space, planExam(space, exam, FROM, cards), root, "k0", "knew", FROM);
    const old = readStudy(space.setting("study"));
    expect(old).toEqual(space.setting("study"));
    // Eski ana sayfa, günü gelen planı kendi kaydı gibi sayar.
    expect(Object.values(old[sub]!).filter(([, due]) => due <= "2027-01-03").length).toBeGreaterThan(0);
    saveOld(space, root, cards[root]!, { ...old[root], k1: [1, "2027-01-03"] });
    expect(studyOf(space)).toEqual({ [root]: { k0: [1, "2027-01-03", FROM], k1: [1, "2027-01-03"] }, [sub]: Object.fromEntries(Object.entries(old[sub]!).map(([id, each]) => [id.slice(5), each])) });
    const again = planExam(space, exam, FROM, cards);
    expect([Object.keys(again[root]!).length, Object.values(again).flatMap(Object.values).filter(isWaiting).length]).toEqual([10, 18]);
  });
  it("başka cihazda yanıtlanan kartın üstüne plan yazılmaz", () => {
    const { space, page, cards, exam } = ready(20, 10);
    const plan = planExam(space, exam(), "2027-01-04", cards);
    saveProgress(space, page, { ...studyOf(space)[page], k0: [1, "2027-01-05", "2027-01-04"] });
    saveAnswer(space, plan, page, "k1", "knew", "2027-01-04");
    expect(studyOf(space)[page]!.k0).toEqual([1, "2027-01-05", "2027-01-04"]);
  });
  it("iki cihaz aynı kayıttan aynı planı çıkarır; ayrı yanıtlar birleşir", () => {
    const { space, page, cards, exam } = ready(60, 10);
    const was = JSON.parse(JSON.stringify(space.setting("study"))) as Json;
    // Veritabanı alanları harf sırasıyla verir.
    const other = new Workspace({ pages: [space.page(page)!], settings: { study: { [page]: Object.fromEntries(Object.entries((was as Record<string, object>)[page]!).toSorted(([a], [b]) => (a < b ? -1 : 1))) } } }, { apply: async () => {}, content: async () => null });
    const plan = planExam(space, exam(), "2027-01-05", cards);
    expect(planExam(other, exam(), "2027-01-05", cards)).toEqual(plan);
    const [a, b] = dueOn(plan, "2027-01-05") as { id: string }[] as [{ id: string }, { id: string }];
    saveAnswer(space, plan, page, a.id, "knew", "2027-01-05");
    saveAnswer(other, plan, page, b.id, "forgot", "2027-01-05");
    space.putSetting("study", merge(was, space.setting("study"), other.setting("study")) as never);
    const both = studyOf(space)[page]!;
    expect([both[a.id], both[b.id]]).toEqual([[1, "2027-01-06", "2027-01-05"], [0, "2027-01-05", "2027-01-05"]]);
    expect(Object.keys(both)).toHaveLength(60);
  });
  it("bozuk sınav kaydı uygulamayı durdurmaz", () => {
    const page = (exam: unknown) => ({ id: "a", props: { exam, day: "2027-01-02" } }) as unknown as Page;
    for (const bad of [undefined, null, "2027-01-12", [], ["x"], ["2027-99-99"], { day: "2027-01-12" }]) expect(readExam(page(bad))).toBeUndefined();
    expect(readExam(page(["2027-01-12", "2028-01-01"]))).toEqual({ page: "a", day: "2027-01-12", from: "2027-01-11" });
    expect(withExam(page(["2027-01-12"]), FROM)).toEqual({ day: "2027-01-02" });
  });
});

describe("alt sayfalar", () => {
  function course() {
    const made = open();
    const root = made.add("Tarih");
    const [first, second] = [made.add("İlk Çağ", root), made.add("Orta Çağ", root)];
    const deep = made.add("Roma", first);
    made.setExam(root, "2027-01-12");
    return { ...made, root, first, second, deep };
  }
  it("bütün alt sayfalar ağaç sırasıyla girer; eklenen girer, çöpe giden ve taşınan çıkar", () => {
    const { space, commands, add, root, first, second, deep } = course();
    expect(pagesIn(space, root, FROM)).toEqual([root, first, deep, second]);
    const late = add("Yeni Çağ", root);
    commands.trashPage(first);
    commands.movePage(second, null, 0);
    expect(pagesIn(space, root, FROM)).toEqual([root, late]);
    expect([late, second, deep].map((id) => examOf(space, id, FROM)?.page)).toEqual([root, undefined, undefined]);
  });
  it("veritabanının satırları girer; satır şablonu ve dokunulmamış örnek girmez", () => {
    const { space, commands, root } = course();
    const base = commands.createDatabase({ title: "Konular", parent: root, fields: [], views: [] });
    const [row, mould] = ["Satır", "Şablon"].map((title) => commands.addRow(base, { title })) as [string, string];
    const sample = commands.createPage({ title: "Örnek", parent: root, style: { sample: true } });
    space.putPages([{ id: mould, set: { template: true } }]);
    const found = pagesIn(space, root, FROM);
    expect([base, row, mould, sample].map((id) => found.includes(id))).toEqual([false, true, false, false]);
    for (const id of [root, row, mould, sample]) expect(examOf(space, id, FROM)?.page === root).toBe(found.includes(id));
  });
  it("alt sayfanın kendi sınavı dalını alır; günü geçince dal üstteki sınava döner", () => {
    const { space, setExam, root, first, second, deep } = course();
    setExam(first, "2027-01-06");
    expect([pagesIn(space, root, FROM), pagesIn(space, first, FROM)]).toEqual([[root, second], [first, deep]]);
    expect([examOf(space, deep, FROM)!.page, examOf(space, deep, "2027-01-06")!.page, examOf(space, deep, "2027-01-07")!.page]).toEqual([first, first, root]);
    expect(pagesIn(space, root, "2027-01-07")).toEqual([root, first, deep, second]);
  });
  it("kartlar bütün sayfalara birlikte dağılır, kayıt sayfa sayfadır; ana sayfada tek satırdır", () => {
    const { space, add, root, first, second, deep } = course();
    const exam = examOf(space, root, FROM)!;
    // Kopyalanan sayfada blok kimlikleri aynı olabilir.
    const cards: Cards = { [root]: [], [first]: cardsNamed(25), [deep]: cardsNamed(5), [second]: cardsNamed(30) };
    savePlan(space, planExam(space, exam, FROM, cards, true));
    expect(Object.values(counts(studyOf(space)))).toEqual([10, 10, 10, 10, 10, 10]);
    expect(Object.keys(studyOf(space)).sort()).toEqual([first, deep, second].sort());
    const other = add("Ayrı");
    saveProgress(space, other, Object.fromEntries(cardsNamed(90).map(({ id }) => [id, [1, FROM]])));
    expect(duePages(space, FROM)).toEqual([{ page: root, exam, count: 10 }, { page: other, count: 90 }]);
    expect(new Set(work(space, exam, cards, FROM).map(({ page, id }) => `${page} ${id}`)).size).toBe(10);
    expect(duePages(space, FROM).map(({ page }) => page)).toEqual([other]);
  });
  it("alt sayfadan açılınca plan, bütünüyle açılınca çıkanla aynıdır", () => {
    const { space, root, first, second } = course();
    const exam = examOf(space, root, FROM)!;
    const cards: Cards = { [root]: [], [first]: cardsNamed(30), [second]: cardsNamed(30) };
    savePlan(space, planExam(space, exam, FROM, cards, true));
    for (const today of [FROM, "2027-01-05"]) {
      const [whole, part, none] = [cards, { [second]: cards[second]! }, {}].map((read) => planExam(space, exam, today, read)) as [Study, Study, Study];
      expect([part[second], none[first]]).toEqual([whole[second], whole[first]]);
    }
  });
  it("yakın sınav başta durur; alt sınav kalkınca kartların planı üsttekine geçer", () => {
    const { space, setExam, root, first, second } = course();
    setExam(first, "2027-01-06");
    const cards: Cards = { [first]: cardsNamed(6), [second]: cardsNamed(60) };
    for (const id of [root, first]) savePlan(space, planExam(space, readExam(space.page(id))!, FROM, cards, true));
    expect(duePages(space, FROM).map(({ page, count }) => [page, count])).toEqual([[first, 2], [root, 10]]);
    setExam(first);
    dropPlan(space, [first], FROM);
    expect(duePages(space, FROM).map(({ page, count }) => [page, count])).toEqual([[root, 11]]);
    setExam(root);
    dropPlan(space, [root, first, second], FROM);
    expect(space.setting("study")).toEqual({});
  });
  it("alt sınav bitince ya da kalkınca sorulmamış kartları üst sınavın günlerine yayılır; ana sayfa aynı sayıyı bulur", () => {
    for (const removed of [true, false]) {
      const { space, commands, setExam, root, first } = course();
      setExam(root, "2027-02-10");
      const cards: Cards = { [first]: cardsNamed(60) };
      const undo = commands.setExam(first, FROM, removed ? "2027-01-04" : "2027-01-12", cards);
      const before = space.setting("study");
      if (removed) commands.setExam(first, FROM);
      for (const today of removed ? [FROM, "2027-01-03"] : ["2027-01-13", "2027-01-14"]) {
        const plan = planExam(space, examOf(space, first, today)!, today, { ...cards, [root]: [] });
        expect(Math.max(...Object.values(counts(plan)))).toBeLessThanOrEqual(5);
        expect(plan).toEqual({ ...plan, ...planExam(space, examOf(space, first, today)!, today) });
        expect(duePages(space, today)).toEqual([{ page: root, exam: examOf(space, root, today), count: dueOn(plan, today).length }]);
        savePlan(space, plan);
        expect(planExam(space, examOf(space, first, today)!, today, cards)).toEqual(plan);
      }
      if (removed) continue;
      expect(space.setting("study")).not.toEqual(before);
      undo();
      expect(studyOf(space)).toEqual({});
    }
  });
  /** Sayfaları yazılabilen, on günlük sınavı olan ders. */
  async function lesson() {
    const contents: Record<string, Json> = {};
    const made = open(contents);
    const root = made.add("Tarih");
    const sub = made.add("Alt", root);
    const write = (page: string, count: number) => {
      contents[page] = { v: 1, blocks: cardsNamed(count).map(({ id }) => ({ id, type: "text", content: [{ text: `${id}: anlam` }] })) } as unknown as Json;
      made.space.drop(page);
    };
    write(root, 10);
    write(sub, 10);
    const exam = { page: root, day: "2027-01-12", from: FROM };
    /** Çalışma ekranı açılır; bugün sorulacakların sayısı. */
    const look = async (today: string, answer = false) => {
      const { cards } = await readCards(made.space, pagesIn(made.space, root, today), () => "", today);
      const plan = planExam(made.space, exam, today, cards);
      savePlan(made.space, plan);
      const count = dueOn(plan, today).length;
      if (answer) work(made.space, exam, cards, today);
      return count;
    };
    made.setExam(root, exam.day);
    await look(FROM, true);
    await look("2027-01-03", true);
    return { ...made, root, sub, write, look };
  }
  const counted = (space: Workspace, today: string) => duePages(space, today).reduce((sum, { count }) => sum + count, 0);
  it("bütün kartları silinen sayfa, çalışma açılınca ana sayfadan da düşer; kartlar dönerse yanıtlarıyla döner", async () => {
    const { space, root, sub, write, look, setExam } = await lesson();
    const known = progressOf(space, sub);
    expect(Object.keys(known).length).toBeGreaterThan(0);
    write(sub, 0);
    for (const today of ["2027-01-04", "2027-01-05"]) {
      const shown = await look(today);
      expect([shown > 0, counted(space, today)]).toEqual([true, shown]);
    }
    expect(studyOf(space)[sub]).toEqual({});
    setExam(root);
    expect(duePages(space, "2027-02-20").map(({ page }) => page)).toEqual([root]);
    // Eski sürüm işareti kart saymaz.
    expect(Object.entries(readStudy(space.setting("study"))[sub]!).filter(([key, [, due]]) => key.startsWith("gone ") && due <= "2027-12-31")).toEqual([]);
    setExam(root, "2027-01-12");
    write(sub, 10);
    await look("2027-01-05");
    expect(progressOf(space, sub)).toEqual(known);
    expect(counted(space, "2027-01-05")).toBe(await look("2027-01-05"));
    expect(Object.keys(readStudy(space.setting("study"))[sub]!).some((key) => key.startsWith("gone "))).toBe(false);
  });
  it("dönmeyen kartın yanıtı doksan gün saklanır", async () => {
    const { space, sub, write } = await lesson();
    const known = progressOf(space, sub);
    write(sub, 0);
    for (const [today, kept] of [["2027-01-04", known], ["2027-04-04", known], ["2027-04-05", {}]] as const) {
      await readCards(space, [sub], () => "", today);
      expect(progressOf(space, sub)).toEqual(kept);
    }
    expect((space.setting("study") as Record<string, Json>)[sub]).toBeUndefined();
  });
  it("başka cihazın bulamadığı kart bu ekranda kaydıyla sürer; yanıtlanınca işareti düşer", async () => {
    const { space, root, sub } = await lesson();
    const cards = { [root]: cardsNamed(10), [sub]: cardsNamed(10) };
    const known = progressOf(space, sub);
    const [id, old] = Object.entries(known)[0]!;
    settleStudy(space, { [sub]: [] }, studyOf(space), "2027-01-04");
    const exam = readExam(space.page(root))!;
    const plan = planExam(space, exam, "2027-01-04", cards);
    expect(plan[sub]![id]![0]).toBe(old[0]);
    savePlan(space, plan);
    // Yazacak yeni bir şey kalmaz; yoksa ekran kendini durmadan yenilerdi.
    const { version } = space;
    savePlan(space, planExam(space, exam, "2027-01-04", cards));
    expect(space.version).toBe(version);
    saveAnswer(space, plan, sub, id, "knew", "2027-01-04");
    expect([studyOf(space)[sub]![id]![0], progressOf(space, sub)]).toEqual([old[0] + 1, { ...known, [id]: studyOf(space)[sub]![id] }]);
  });
  it("okunamayan sayfa öbürlerini durdurmaz ve kartları silinmez", async () => {
    const block = (id: string): StoredBlock => ({ id, type: "text", content: [{ text: `${id}: anlam` }] });
    const contents: Record<string, Json> = {};
    const made = open(contents);
    const root = made.add("Tarih");
    const sub = made.add("Alt", root);
    contents[root] = { v: 1, blocks: [block("k0")] } as unknown as Json;
    contents[sub] = "bozuk";
    made.setExam(root, "2027-01-12");
    saveProgress(made.space, sub, { k1: [2, FROM] });
    const { cards, failed } = await readCards(made.space, pagesIn(made.space, root, FROM), () => "");
    expect([Object.keys(cards), cards[root]!.map(({ id }) => id), failed]).toEqual([[root], ["k0"], [sub]]);
    work(made.space, examOf(made.space, root, FROM)!, cards, FROM);
    expect(studyOf(made.space)[sub]!.k1![2]).toBe(FROM);
  });
});
