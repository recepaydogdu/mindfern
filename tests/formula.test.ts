import { describe, expect, it } from "vitest";
import { compile, type Env, FormulaError, type Result, type Source, toShown, toStored } from "../src/database/formula";

const FIELDS: Source[] = [
  { id: "p", name: "Fiyat", kind: "number" },
  { id: "q", name: "Adet", kind: "number" },
  { id: "n", name: "Ad", kind: "text" },
  { id: "e", name: "Boş", kind: "number" },
  { id: "d", name: "Tarih", kind: "date" },
  { id: "t", name: "Etiketler", kind: "list" },
  { id: "c", name: "Alındı", kind: "check" },
];
const VALUES: Record<string, Result> = {
  p: 12.5,
  q: 4,
  n: "Işık",
  d: { start: "2026-12-25" },
  t: ["Okul", "Ev"],
  c: true,
};
const ENV: Env = {
  read: (id) => VALUES[id],
  now: new Date("2026-12-25T14:30:00"),
  show: (value) => (typeof value === "number" ? String(value).replace(".", ",") : value.start),
};
const run = (source: string) => compile(source, FIELDS).run(ENV);
const kind = (source: string) => compile(source, FIELDS).kind;
const fail = (source: string) => {
  try {
    compile(source, FIELDS);
  } catch (error) {
    const { problem, part, at } = error as FormulaError;
    return [problem, part, at];
  }
  return undefined;
};

describe("formül", () => {
  it.each<[string, Result]>([
    // İşlem sırası
    ["1 + 2 * 3", 7],
    ["(1 + 2) * 3", 9],
    ["-2 ^ 2", -4],
    ["2 ^ 3 ^ 2", 512],
    ["2 ^ -1", 0.5],
    ["10 - 3 - 2", 5],
    ["7 % 4", 3],
    ["0.1 + 0.2", 0.3],
    ["1 / 0", undefined],
    ["0 / 0", undefined],
    // Alanlar
    ["[Fiyat] * [Adet]", 50],
    ['prop("Fiyat") + 1', 13.5],
    ["[ fiyat ]", 12.5],
    ["[Fiyat] * [Boş]", undefined],
    ['[Ad] + ": " + [Fiyat]', "Işık: 12,5"],
    ['[Boş] + "x"', "x"],
    // Karşılaştırma ve mantık
    ["1 < 2 and 2 < 1", false],
    ["1 < 2 ve 3 >= 3", true],
    ["1 > 2 || 3 = 3", true],
    ["not 1 = 2", true],
    ["değil doğru", false],
    ["!false", true],
    ["true || false && false", true],
    ["[Boş] < 5", false],
    ["[Boş] = [Boş]", true],
    ['"a" != "b"', true],
    ['[Tarih] = "2026-12-25"', true],
    ["[Tarih] <= today()", true],
    ["now() > today()", false],
    ['[Adet] > 3 ? "çok" : "az"', "çok"],
    ['1 > 2 ? "a" : 2 > 1 ? "b" : "c"', "b"],
    // Metin
    ['if([Alındı], "tamam", "bekliyor")', "tamam"],
    ['if(false, "a")', undefined],
    ['if(true, 5, "a")', "5"],
    ['concat("a", 1, "b")', "a1b"],
    ['join(" - ", "a", "", "b")', "a - b"],
    ['join([Etiketler], "/")', "Okul/Ev"],
    ['join(" / ", [Etiketler], "x")', "Okul / Ev / x"],
    ['length("çiğ")', 3],
    ["length([Etiketler])", 2],
    ['upper("abc")', "ABC"],
    ['lower("ABC")', "abc"],
    ['contains("merhaba", "haba")', true],
    ['contains("Merhaba", "mer")', true],
    ['contains(“Merhaba”, “HABA”)', true],
    ['contains([Etiketler], "Ok")', false],
    ['contains([Etiketler], "Ev")', true],
    ['replace("a-b-c", "-", "+")', "a+b+c"],
    ['slice("mindfern", 0, 4)', "mind"],
    ['slice("mindfern", -4)', "fern"],
    ['trim("  a ")', "a"],
    ['"tırnak \\" ve \\\\"', 'tırnak " ve \\'],
    // Sayı
    ["round(2.5)", 3],
    ["round(-2.5)", -3],
    ["round(1.005, 2)", 1.01],
    ["round(1234, -2)", 1200],
    ["floor(-1.2)", -2],
    ["ceil(1.2)", 2],
    ["abs(-3)", 3],
    ["sqrt(16)", 4],
    ["sqrt(-1)", undefined],
    ["pow(2, 10)", 1024],
    ["sign(-7)", -1],
    ["min(3, 1, 2)", 1],
    ["max(3; 1; 2)", 3],
    ["sum([Fiyat], [Boş], 1)", 13.5],
    ["mean(1, 2, [Boş])", 1.5],
    // Tür ve boşluk
    ['number("12,5") + 1', 13.5],
    ['number("elma")', undefined],
    ["number([Alındı])", 1],
    ["text(12.5)", "12,5"],
    ["empty([Boş])", true],
    ['empty("")', true],
    ["empty(0)", false],
    // Tarih
    ["now()", { start: "2026-12-25T14:30" }],
    ["today()", { start: "2026-12-25" }],
    ['date("2026-02-31")', undefined],
    ["date(2026, 3, 5)", { start: "2026-03-05" }],
    ["year([Tarih]) * 10000 + month([Tarih]) * 100 + day([Tarih])", 20261225],
    ["weekday([Tarih])", 5],
    ['weekday("2026-12-27")', 7],
    ["hour(now())", 14],
    ["hour([Tarih])", undefined],
    ['dateadd("2026-01-31", 1, "month")', { start: "2026-02-28" }],
    ['dateadd("2026-12-31", 2)', { start: "2027-01-02" }],
    ['dateadd("2028-02-29", 1, "yıl")', { start: "2029-02-28" }],
    ['dateadd([Tarih], -1, "hafta")', { start: "2026-12-18" }],
    ['dateadd("2026-12-31T23:30", 45, "minutes")', { start: "2027-01-01T00:15" }],
    ['datebetween("2027-01-01", [Tarih], "days")', 7],
    ['datebetween([Tarih], "2027-01-01", "gün")', -7],
    ['datebetween("2026-03-30", "2026-01-31", "months")', 1],
    ['datebetween("2026-03-31", "2026-01-31", "months")', 2],
    ['datebetween("2026-12-25", "2020-12-26", "years")', 5],
    ['datebetween(now(), "2026-12-25T12:00", "hours")', 2],
    ['datebetween([Boş], today(), "days")', undefined],
  ])("%s", (source, expected) => {
    expect(run(source)).toEqual(expected);
  });

  it("sonucun türünü satırlara bakmadan bilir", () => {
    expect(kind("[Fiyat] * 2")).toBe("number");
    expect(kind('[Fiyat] + "₺"')).toBe("text");
    expect(kind("[Fiyat] > 2")).toBe("check");
    expect(kind('dateadd([Tarih], 1, "days")')).toBe("date");
    expect(kind("if([Alındı], 1, 2)")).toBe("number");
    expect(kind('if([Alındı], 1, "x")')).toBe("text");
    expect(kind("[Etiketler]")).toBe("list");
  });

  it.each<[string, unknown[]]>([
    ["1 + ", ["incomplete", "", 4]],
    ["", ["incomplete", "", 0]],
    ["(1 + 2", ["incomplete", ")", 6]],
    ['"yarım', ["incomplete", '"', 6]],
    ["[Fiyat", ["incomplete", "]", 6]],
    ["round", ["incomplete", "(", 5]],
    ["1 2", ["unexpected", "2", 2]],
    ["1 + * 2", ["unexpected", "*", 4]],
    ["1 $ 2", ["unexpected", "$", 2]],
    ["and 1", ["unexpected", "and", 0]],
    ["topla(1)", ["function", "topla", 0]],
    ["constructor(1)", ["function", "constructor", 0]],
    ["[Yok] + 1", ["field", "Yok", 0]],
    ['prop("Yok")', ["field", "Yok", 5]],
    ['dateadd(today(), 1, "asır")', ["unit", "asır", 20]],
    ["round()", ["arguments", "round", 0]],
    ["if(true)", ["arguments", "if", 0]],
    ["(".repeat(500), ["tooDeep", "", 100]],
  ])("hata: %s", (source, expected) => {
    expect(fail(source)).toEqual(expected);
  });

  it("derin iç içelik ve uzun zincir uygulamayı çökertmez", () => {
    expect(fail("-".repeat(5000) + "1")?.[0]).toBe("tooDeep");
    expect(run(Array(2000).fill("1").join(" + "))).toBe(2000);
  });

  it("okuduğu alanları bildirir; alanın adı değişince formül bozulmaz", () => {
    expect(compile('[Fiyat] * [Adet] + prop("Fiyat")', FIELDS).reads).toEqual(["p", "q"]);
    const stored = toStored('[Fiyat] * 2 + prop("fiyat") + "[Fiyat]"', FIELDS);
    expect(stored).toBe('[#p] * 2 + [#p] + "[Fiyat]"');
    expect(run(stored)).toBe("37,5[Fiyat]");
    const renamed = (name: string) => FIELDS.map((field) => (field.id === "p" ? { ...field, name } : field));
    expect(toShown(stored, renamed("Tutar"))).toBe('[Tutar] * 2 + [Tutar] + "[Fiyat]"');
    expect(toShown("[#p]", renamed("Tutar [₺]"))).toBe('prop("Tutar [₺]")');
    expect(toShown("[#gone] + 1", FIELDS)).toBe("[?] + 1");
    expect(toStored('"yarım [Fiyat]', FIELDS)).toBe('"yarım [Fiyat]');
  });
});
