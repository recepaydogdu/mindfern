import { describe, expect, it } from "vitest";
import type { StoredBlock } from "../src/editor/format";
import { linesOf, slidesOf } from "../src/present/slides";
import { answered, asked, canTest, cardsOf, isMissed, isWaiting, learned, makeTest, type Progress, readStudy } from "../src/study/cards";
import { clock, leftOf, nextPhase, startTimer, toggleTimer } from "../src/study/timer";

let count = 0;
const block = (type: string, text = "", more: Partial<StoredBlock> = {}): StoredBlock => ({ id: `b${++count}`, type, ...(text && { content: [{ text }] }), ...more });
const pairs = (blocks: StoredBlock[]) => cardsOf(blocks, () => "Sayfa").map(({ front, back }) => [front, back]);

describe("kart çıkarma", () => {
  it("sorunun cevabı altındaki satırdır", () => {
    expect(pairs([block("text", "Su kaç derecede kaynar?"), block("text"), block("text", "100"), block("text", "Başka yazı")])).toEqual([["Su kaç derecede kaynar?", "100"]]);
  });
  it("başlık sorusunun cevabı sonraki başlığa kadardır", () => {
    expect(pairs([block("heading", "Neden?"), block("text", "bir"), block("bullet", "iki"), block("heading", "Son"), block("text", "x")])).toEqual([["Neden?", "bir\niki"]]);
  });
  it("cevapsız iki soru birbirinin cevabı olmaz", () => {
    expect(pairs([block("text", "A?"), block("text", "B?"), block("text", "b")])).toEqual([["B?", "b"]]);
  });
  it("kavram ile anlamı; adres ve saat kart değildir", () => {
    expect(pairs([block("bullet", "Elma: Meyve"), block("text", "https://ornek.com"), block("text", "Buluşma 15:00"), block("text", "Boş:")])).toEqual([["Elma", "Meyve"]]);
  });
  it("aynı satırdaki soru ile cevap ve boşluklu ayırıcılar", () => {
    const lines = ["Ay nedir? Uydu", "Atom - yapı taşı", "su = H2O", "dog → köpek", "e-posta 3-4", "Geldin mi? Gittin mi?"];
    expect(pairs(lines.map((line) => block("text", line)))).toEqual([["Ay nedir?", "Uydu"], ["Atom", "yapı taşı"], ["su", "H2O"], ["dog", "köpek"]]);
  });
  it("açılır blok ve iki sütunlu tablo", () => {
    const table = (rows: string[][]) => block("table", "", { table: { columns: [], headerRows: 1, rows: rows.map((cells) => cells.map((text) => ({ content: [{ text }] }))) } });
    expect(
      pairs([block("toggle", "Başkent", { children: [block("text", "Ankara")] }), block("toggle", "Boş"), table([["Sözcük", "Anlam"], ["dog", "köpek"], ["cat", ""]]), table([["a", "b", "c"], ["1", "2", "3"]])]),
    ).toEqual([["Başkent", "Ankara"], ["dog", "köpek"]]);
  });
  it("sütunların içindeki kartlar da bulunur", () => {
    expect(pairs([block("columns", "", { children: [block("column", "", { children: [block("text", "Ay: Uydu")] })] })])).toEqual([["Ay", "Uydu"]]);
  });
});

describe("aralıklı tekrar", () => {
  it("bildikçe 1, 3, 7, 16, 35, 90 gün sonra sorulur ve 90'da kalır", () => {
    let now: Progress | undefined;
    const days: string[] = [];
    for (let i = 0; i < 7; i++) days.push((now = answered(now, "knew", "2026-12-25"))[1]);
    expect(days).toEqual(["2026-12-26", "2026-12-28", "2027-01-01", "2027-01-10", "2027-01-29", "2027-03-25", "2027-03-25"]);
  });
  it("bilinmeyen başa döner, zorlanılan basamak çıkmaz", () => {
    expect(answered([5, "2026-12-25"], "forgot", "2026-12-25")).toEqual([0, "2026-12-25"]);
    expect(answered([3, "2026-12-25"], "hard", "2026-12-25")).toEqual([3, "2026-12-28"]);
    expect(answered(undefined, "hard", "2026-12-25")).toEqual([1, "2026-12-26"]);
  });
  it("bir güne konmuş ama sorulmamış kart, bilinemeyenden ayrılır", () => {
    const saved = readStudy({ p: { a: [0, "2027-01-05", ""], b: [0, "2027-01-02", "2027-01-02"], c: [0, "2027-01-02"], d: [2, "2027-01-08", "2027-01-05"] } }).p!;
    expect(Object.values(saved).map((each) => [isWaiting(each), isMissed(each)])).toEqual([[true, false], [false, true], [false, true], [false, false]]);
    expect([isWaiting(undefined), isMissed(undefined)]).toEqual([false, false]);
    expect(Object.keys(asked(saved))).toEqual(["b", "c", "d"]);
  });
  it("öğrenilme yüzdesi ve bozuk kayıt", () => {
    const cards = [{ id: "a", front: "", back: "" }, { id: "b", front: "", back: "" }];
    expect(learned(cards, ({ id }) => (id === "a" ? [6, "2026-12-25"] : undefined))).toBe(50);
    expect(learned([], () => undefined)).toBe(0);
    expect(readStudy({ p: { a: [2, "2026-12-25"], b: [99, "2026-12-25"], c: "x" }, q: null })).toEqual({ p: { a: [2, "2026-12-25"] }, q: {} });
  });
});

describe("sınav", () => {
  const cards = Array.from({ length: 14 }, (_, i) => ({ id: `${i}`, front: `s${i}`, back: `c${i % 5}` }));
  it("on soru, dört ayrı şık; doğru cevap hep içindedir", () => {
    const test = makeTest(cards);
    expect(test).toHaveLength(10);
    for (const { card, choices } of test) {
      expect(new Set(choices).size).toBe(4);
      expect(choices).toContain(card.back);
    }
  });
  it("dört ayrı cevap yoksa sınav olmaz", () => {
    expect(canTest(cards)).toBe(true);
    expect(canTest([..."abcd"].map((id) => ({ id, front: id, back: id === "d" ? "A" : id })))).toBe(false);
  });
});

describe("sunum", () => {
  const h = (level: number, text: string) => block("heading", text, { props: { level } });
  const shape = (blocks: StoredBlock[]) => slidesOf(blocks).map((slide) => slide.map(({ content }) => (content?.[0] as { text: string } | undefined)?.text ?? ""));
  it("başlıkta ve ayraçta yeni slayt başlar", () => {
    expect(shape([block("text", "giriş"), h(1, "A"), block("text", "a"), h(3, "küçük"), h(2, "B"), block("text", "b"), block("divider"), block("text"), block("text", "c"), block("text")])).toEqual([["giriş"], ["A", "a", "küçük"], ["B", "b"], ["c"]]);
  });
  it("altı boş büyük başlık sonrakiyle aynı slayttadır", () => {
    expect(shape([h(1, "A"), h(2, "B"), block("text", "b")])).toEqual([["A", "B", "b"]]);
    expect(shape([h(1, "A"), h(1, "B")])).toEqual([["A"], ["B"]]);
    expect(shape([block("text")])).toEqual([]);
  });
  it("okuma ekranı iç içe satırları sırayla verir, kodu atlar", () => {
    expect(linesOf([h(1, "A"), block("bullet", "b", { children: [block("text", "c")] }), block("code", "x=1")], String).map(({ text }) => text)).toEqual(["A", "b", "c"]);
  });
});

describe("odak sayacı", () => {
  it("25 dakika çalışma, 5 dakika ara, dördüncüden sonra uzun ara", () => {
    let timer = startTimer(0);
    expect(clock(leftOf(timer, 2000))).toBe("24:58");
    const seen = [];
    for (let i = 0; i < 8; i++) seen.push((timer = nextPhase(timer, 0)).phase);
    expect(seen).toEqual(["rest", "work", "rest", "work", "rest", "work", "long", "work"]);
  });
  it("aradan sonra çalışma başlatılmayı bekler", () => {
    const rest = nextPhase(startTimer(0), 0);
    expect(rest.ends).toBeDefined();
    expect(nextPhase(rest, 0)).toMatchObject({ phase: "work", ends: undefined, left: 25 * 60_000 });
  });
  it("durdurulunca süre işlemez", () => {
    const paused = toggleTimer(startTimer(0), 60_000);
    expect(clock(leftOf(paused, 9e9))).toBe("24:00");
    expect(clock(leftOf(toggleTimer(paused, 100_000), 160_000))).toBe("23:00");
  });
});
