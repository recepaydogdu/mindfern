// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Calc } from "../src/sheet/calc";
import { Book } from "../src/sheet/book";
import { caretIn, copyArea, jump, pasteArea, pasteCells, pointedAreas, readClip, readPlain, readTable, sortArea, sortRows, suggest, summary, typedCell } from "../src/sheet/edit";
import { FUNCTIONS, functionOf } from "../src/sheet/functions";
import { type Cell, cellAt, clearCells, fillCells, isSheets, newSheet, putCells, readSheets, renameSheet, reorderRows, resize, type Sheet, styleCells, summarizeSheets, toStoredSheets, withContent } from "../src/sheet/model";
import { shiftRefs } from "../src/sheet/parse";
import { areaName, colIndex, colName, readArea, type Spot } from "../src/sheet/ref";
import { editText, type Format, Problem, readTyped, serial, show } from "../src/sheet/value";

const NOW = new Date(2026, 11, 25, 14, 30);
const spot = (name: string): Spot => { const { top, left } = readArea(name)!; return { row: top, col: left }; };
const cellOf = (typed: string, language = "tr"): Cell => {
  if (typed.startsWith("=")) return { f: typed };
  const { value, format } = readTyped(typed, language);
  return withContent(undefined, { v: value as string }, format);
};
const sheet = (cells: Record<string, string>, name = "Tablo 1"): Sheet =>
  putCells({ ...newSheet(name), id: name }, Object.entries(cells).map(([at, typed]) => [spot(at), cellOf(typed)]));
const get = (sheets: Sheet[], at: string, language = "tr") => {
  const { row, col } = spot(at);
  const calc = new Calc(sheets, language, NOW);
  return show(calc.value(sheets[0]!, row, col), calc.format(sheets[0]!, row, col), language);
};
const typed = (table: Sheet, at: string) => { const { row, col } = spot(at); const cell = cellAt(table, row, col); return cell?.f ?? cell?.v; };

/** Sayılar A1:A5, adlar B1:B5, tutarlar C1:C5, tarihler D1:D2; E boş. */
const DATA = {
  A1: "3", A2: "1", A3: "2", A4: "5", A5: "4",
  B1: "elma", B2: "Armut", B3: "ELMA", B4: "ıhlamur", B5: "İncir",
  C1: "₺10", C2: "₺20", C3: "₺30", C4: "₺40", C5: "₺50",
  D1: "25.12.2026", D2: "1.3.2026",
};
const run = (formula: string, language = "tr") => {
  const table = sheet(DATA);
  return get([putCells(table, [[spot("H1"), { f: formula }]])], "H1", language);
};

describe("hesap tablosu formülleri", () => {
  // Sol: İngilizce yazım. Türkçe adla ve noktalı virgülle aynı sonucu vermeli.
  const CASES: [string, string][] = [
    ["SUM(A1:A5)", "15"], ["SUM(A1:A5,10)", "25"], ["SUM(A:A)", "15"], ["SUM(B1:B5)", "0"], ["SUM(C1:C5)", "₺150,00"],
    ["AVERAGE(A1:A5)", "3"], ["AVERAGE(B1:B5)", "#DIV/0!"], ["MIN(A1:A5)", "1"], ["MAX(A1:A5)", "5"], ["MIN(E1:E5)", "0"],
    ["COUNT(A1:B5)", "5"], ["COUNTA(A1:B5)", "10"], ["COUNTBLANK(A1:E5)", "8"],
    ["IF(“a”=“a”,“evet”,1)", "evet"], ['COUNTIF(A1:A5,">2")', "3"], ['COUNTIF(B1:B5,"elma")', "2"], ['COUNTIF(B1:B5,"<>elma")', "3"], ['COUNTIF(B1:B5,"*ma*")', "2"], ['COUNTIF(B1:B5,"????")', "2"], ["COUNTIF(A1:A5,3)", "1"],
    ['COUNTIFS(A1:A5,">1",C1:C5,"<50")', "3"], ['COUNTIFS(A1:A5,">1",C1:C4,"<50")', "#VALUE!"],
    ['SUMIF(B1:B5,"elma",C1:C5)', "₺40,00"], ['SUMIF(A1:A5,">=4")', "9"], ['SUMIFS(C1:C5,A1:A5,">1",B1:B5,"elma")', "₺40,00"],
    ['AVERAGEIF(B1:B5,"elma",A1:A5)', "2,5"], ['AVERAGEIFS(A1:A5,C1:C5,">20")', "3,6666666667"],
    ['IF(A1>2,"evet","hayır")', "evet"], ["IF(A1<2,1)", "YANLIŞ"], ['IFS(A1<2,"az",A1<4,"orta")', "orta"], ["IFS(A1<2,1)", "#N/A"],
    ['IFERROR(1/0,"yok")', "yok"], ["IFERROR(6/2,0)", "3"], ["AND(A1>1,A2>1)", "YANLIŞ"], ["OR(A1>1,A2>1)", "DOĞRU"], ["NOT(A1>1)", "YANLIŞ"],
    ["ROUND(3.14159,2)", "3,14"], ["ROUND(1.005,2)", "1,01"], ["ROUND(-2.5,0)", "-3"], ["ROUND(1234,-2)", "1200"], ["ROUNDUP(3.141,2)", "3,15"], ["ROUNDDOWN(-3.149,2)", "-3,14"],
    ["INT(-2.5)", "-3"], ["ABS(-7)", "7"], ["SQRT(16)", "4"], ["SQRT(-1)", "#NUM!"], ["POWER(2,10)", "1024"], ["PRODUCT(A1:A3)", "6"],
    ["SUMPRODUCT(A1:A3,C1:C3)", "110"], ['SUMPRODUCT((B1:B5="elma")*C1:C5)', "40"], ["MEDIAN(A1:A5)", "3"], ["MEDIAN(A1:A4)", "2,5"], ["MOD(-3,5)", "2"], ["MOD(1,0)", "#DIV/0!"],
    ["ROUND(PI(),4)", "3,1416"], ["ROUND(STDEV(A1:A5),4)", "1,5811"], ["RANK(5,A1:A5)", "1"], ["RANK(5,A1:A5,1)", "5"], ["RANK(9,A1:A5)", "#N/A"],
    ["LARGE(A1:A5,2)", "4"], ["SMALL(A1:A5,2)", "2"], ["LARGE(A1:A5,9)", "#NUM!"], ["ROUND(PMT(0.01,12,1000),2)", "-88,85"], ["PMT(0,10,1000)", "-100"],
    ['CONCAT("a","b",1.5)', "ab1,5"], ['TEXTJOIN("-",TRUE,B1:B2,E1,"x")', "elma-Armut-x"], ['TEXTJOIN("-",FALSE,"a",E1,"x")', "a--x"],
    ["LEN(B4)", "7"], ["LEFT(B1,2)", "el"], ["LEFT(B1)", "e"], ["RIGHT(B1,2)", "ma"], ["RIGHT(B1,0)", ""], ["MID(B1,2,2)", "lm"], ["MID(B1,0,2)", "#VALUE!"],
    ["UPPER(B4)", "IHLAMUR"], ["UPPER(B5)", "İNCİR"], ["LOWER(B5)", "incir"], ['TRIM("  a   b ")', "a b"],
    ['SUBSTITUTE("a-b-c","-","+")', "a+b+c"], ['SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"], ['VALUE("12,5")', "12,5"], ['VALUE("x")', "#VALUE!"],
    ["TODAY()", "25 Ara 2026"], ["NOW()", "25 Ara 2026 14:30"], ["DATE(2026,12,31)", "31 Ara 2026"], ["DATE(2026,14,1)", "1 Şub 2027"], ["DAYS(D1,D2)", "299"],
    ["YEAR(D1)", "2026"], ["MONTH(D1)", "12"], ["DAY(D1)", "25"], ["WEEKDAY(D1)", "6"], ["WEEKDAY(D1,2)", "5"],
    ["VLOOKUP(5,A1:C5,2,FALSE)", "ıhlamur"], ["VLOOKUP(9,A1:C5,2,FALSE)", "#N/A"], ["VLOOKUP(5,A1:C5,4,FALSE)", "#REF!"], ["VLOOKUP(25,C1:D5,1)", "20"],
    ["HLOOKUP(3,A1:C5,2,FALSE)", "1"], ['XLOOKUP("armut",B1:B5,A1:A5)', "1"], ['XLOOKUP("yok",B1:B5,A1:A5,"bulunamadı")', "bulunamadı"], ['XLOOKUP("yok",B1:B5,A1:A5)', "#N/A"],
    ["XLOOKUP(25,C1:C5,A1:A5,0,-1)", "1"], ["XLOOKUP(25,C1:C5,A1:A5,0,1)", "2"], ['XLOOKUP("elma",B1:B5,A1:A5,0,0,-1)', "2"],
    ["INDEX(A1:C5,2,2)", "Armut"], ["SUM(INDEX(A1:C5,0,1))", "15"], ["INDEX(A1:C5,9,1)", "#REF!"], ['MATCH("elma",B1:B5,0)', "1"], ["MATCH(35,C1:C5)", "3"], ["MATCH(35,C1:C5,0)", "#N/A"],
    ["ISBLANK(E1)", "DOĞRU"], ["ISBLANK(A1)", "YANLIŞ"], ["ISNUMBER(A1)", "DOĞRU"], ["ISNUMBER(B1)", "YANLIŞ"],
  ];
  it.each(CASES)("%s → %s", (formula, wanted) => {
    expect(run(`=${formula}`)).toBe(wanted);
    const turkish = formula
      .replace(/"[^"]*"|[^"]+/g, (part) => (part.startsWith('"') ? part : part.replace(/([A-Z]+)(?=\()/g, (name) => functionOf(name)!.tr).replace(/,/g, ";").replace(/(\d)\.(\d)/g, "$1,$2").replace("TRUE", "DOĞRU").replace("FALSE", "YANLIŞ")));
    expect(run(`=${turkish}`), turkish).toBe(wanted);
  });

  it("listedeki her işlevin sınaması var", () => {
    const tested = new Set(CASES.flatMap(([formula]) => formula.match(/[A-Z]+(?=\()/g) ?? []));
    expect(FUNCTIONS.map(({ en }) => en).filter((name) => !tested.has(name))).toEqual([]);
    expect(run("=toplam(1)")).toBe("#NAME?");
    expect(run("=düseyara(5;a1:c5;2;yanlis)")).toBe("ıhlamur");
  });

  it.each([
    ["=2+3*4", "14"], ["=(2+3)*4", "20"], ["=-2^2", "4"], ["=2^3^2", "64"], ["=1,5*2", "3"], ["=1.5*2", "3"], ["=SUM(1,5)", "6"], ["=SUM(1,5;2)", "3,5"], ["=10%", "%10"], ["=TOPLA(1,5)", "1,5"], ["=TOPLA(A1,A2)", "4"], ["=200*10%", "20"],
    ["=0,1+0,2", "0,3"], ['="a"&1&DOĞRU', "a1DOĞRU"], ['="A"="a"', "DOĞRU"], ["=1<>2", "DOĞRU"], ["=A1:A2", "#VALUE!"], ["=E1", "0"], ['=E1=""', "DOĞRU"], ["=B1+1", "#VALUE!"],
    ["=1/0", "#DIV/0!"], ["=1+", "#ERROR!"], ["=(1", "#ERROR!"], ['="a', "#ERROR!"], ["=yok", "#NAME?"], ["=SQRT()", "#ERROR!"], ["=ZZZ1", "#REF!"], ["=Yok!A1", "#REF!"], ["=H1+1", "#CIRC!"], ["=10^400", "#NUM!"],
    ["=D1+7", "1 Oca 2027"], ["=D1-D2", "299"], ["=C1*2", "₺20,00"], ["=C2/C1", "2"], ["=$A$1+a2", "4"],
  ])("%s → %s", (formula, wanted) => expect(run(formula)).toBe(wanted));

  it("sonuç dile göre yazılır", () => {
    expect(run("=1.5", "en")).toBe("1.5");
    expect(run('=CONCAT(1.5,TRUE)', "en")).toBe("1.5TRUE");
    expect(run("=UPPER(\"i\")", "en")).toBe("I");
  });
});

describe("hesaplama", () => {
  it("döngüdeki her hücre #CIRC! gösterir, dışındakiler hesaplanır", () => {
    const table = sheet({ A1: "=B1", B1: "=C1+1", C1: "=A1", D1: "=A1+1", E1: "2", F1: "=E1*2" });
    expect(["A1", "B1", "C1", "D1", "F1"].map((at) => get([table], at))).toEqual(["#CIRC!", "#CIRC!", "#CIRC!", "#CIRC!", "4"]);
    expect(get([sheet({ A1: "=SUM(A1:A3)" })], "A1")).toBe("#CIRC!");
  });

  it("20.000 satırlık zincir yığını taşırmaz", () => {
    const cells = Array.from({ length: 20_000 }, (_, row): [Spot, Cell] => [{ row, col: 0 }, row ? { f: `=A${row}+1` } : { v: 1 }]);
    const table = putCells(newSheet("x"), cells);
    const began = performance.now();
    expect(new Calc([table], "tr").value(table, 19_999, 0)).toBe(20_000);
    expect(performance.now() - began).toBeLessThan(2000);
  });

  it("başka sekme okunur; sekme adı değişince formül de değişir", () => {
    const first = sheet({ A1: "='Yıllık gider'!B2*2", A2: "=SUM(Diger!A1:A2)" });
    const sheets = [first, sheet({ B2: "21" }, "Yıllık gider"), sheet({ A1: "1", A2: "2" }, "Diger")];
    expect([get(sheets, "A1"), get(sheets, "A2")]).toEqual(["42", "3"]);
    const next = renameSheet(sheets, "Yıllık gider", "Gider");
    expect(typed(next[0]!, "A1")).toBe("=Gider!B2*2");
    expect(get(next, "A1")).toBe("42");
  });
});

describe("tabloyu değiştirme", () => {
  it("satır eklenip silinince formüller izler", () => {
    const table = sheet({ A1: "1", A2: "2", A3: "3", B1: "=SUM(A1:A3)", B2: "=A3", B3: "=$A$2" });
    const [added] = resize([table], table.id, "row", 1, 1)!;
    expect(["B1", "B3", "B4"].map((at) => typed(added!, at))).toEqual(["=SUM(A1:A4)", "=A4", "=$A$3"]);
    const [cut] = resize([table], table.id, "row", 1, -1)!;
    expect(["B1", "B2"].map((at) => typed(cut!, at))).toEqual(["=SUM(A1:A2)", "=#REF!"]);
    expect(get([cut!], "B1")).toBe("4");
    const [wide] = resize([table], table.id, "col", 0, 2)!;
    expect(typed(wide!, "D1")).toBe("=SUM(C1:C3)");
    expect(resize([table], table.id, "row", 0, -table.rows)).toBeUndefined();
  });

  it("doldurma: dizi, tarih, numaralı yazı ve formül", () => {
    const fill = (cells: Record<string, string>, from: string, to: string, read: string[]) => {
      const table = fillCells(sheet(cells), readArea(from)!, readArea(to)!);
      return read.map((at) => get([table], at));
    };
    expect(fill({ A1: "1", A2: "2", A3: "3" }, "A1:A3", "A1:A6", ["A4", "A5", "A6"])).toEqual(["4", "5", "6"]);
    expect(fill({ A1: "7" }, "A1", "A1:A3", ["A3"])).toEqual(["7"]);
    expect(fill({ A1: "31.12.2026" }, "A1", "A1:C1", ["B1", "C1"])).toEqual(["1 Oca 2027", "2 Oca 2027"]);
    expect(fill({ A1: "Hafta 9" }, "A1", "A1:A3", ["A2", "A3"])).toEqual(["Hafta 10", "Hafta 11"]);
    expect(fill({ A1: "a", A2: "b" }, "A1:A2", "A1:A5", ["A3", "A4", "A5"])).toEqual(["a", "b", "a"]);
    expect(fill({ A3: "1", A4: "2" }, "A3:A4", "A1:A4", ["A1", "A2"])).toEqual(["-1", "0"]);
    const table = fillCells(sheet({ A1: "1", A2: "2", B1: "=A1*$A$1" }), readArea("B1")!, readArea("B1:B2")!);
    expect(typed(table, "B2")).toBe("=A2*$A$1");
  });

  it("adres kaydırma metne dokunmaz", () => {
    expect(shiftRefs('=TOPLA( a1 ; $B2:C$3 )&"A1"', 1, 1)).toBe('=TOPLA( B2 ; $B3:D$3 )&"A1"');
    expect(shiftRefs("=A1", -1, 0)).toBe("=#REF!");
    expect(shiftRefs("=A1+", 1, 0)).toBe("=A2+");
  });

  it("sıralanan satırdaki formül kendi satırını izler", () => {
    const table = reorderRows(sheet({ A1: "2", B1: "=A1*10", A2: "1", B2: "=A2*10" }), readArea("A1:B2")!, [1, 0]);
    expect(["A1", "B1", "A2", "B2"].map((at) => get([table], at))).toEqual(["1", "10", "2", "20"]);
  });

  it("silinen hücrenin biçimi kalır; kayıt aynen geri okunur", () => {
    const table = styleCells(sheet({ A1: "₺5", B2: "=A1" }), readArea("A1")!, { b: true, fill: "red" });
    expect(cellAt(clearCells(table, readArea("A1:B2")!), 0, 0)).toEqual({ s: { n: "try", b: true, fill: "red" } });
    const stored = JSON.parse(JSON.stringify(toStoredSheets([table])));
    expect(isSheets(stored)).toBe(true);
    expect(readSheets(stored.sheets, "x")).toEqual([table]);
    expect(summarizeSheets(stored).text).toBe("5");
    expect(readSheets([{ cells: { A1: { v: {} }, "??": { v: 1 }, A2: { v: 2, s: { n: "kötü" } } }, rows: -5, widths: { x: 1, 0: 9 } }], "Ad")[0]).toMatchObject({ name: "Ad", rows: 2, widths: { 0: 40 } });
  });
});

describe("yazılanı okuma", () => {
  it.each([
    ["12,5", 12.5, undefined], ["1.234,5", 1234.5, undefined], ["%20", 0.2, "percent"], ["₺1.250", 1250, "try"], ["$5", 5, "usd"],
    ["24.12.2026", serial(2026, 12, 24), "date"], ["24 Ara 2026", serial(2026, 12, 24), "date"], ["31.2.2026", "31.2.2026", undefined],
    ["doğru", true, undefined], ["0532 123 45 67", "0532 123 45 67", undefined], ["007", "007", undefined], ["'5", "5", undefined], ["elma", "elma", undefined],
  ])("%s", (text, value, format) => expect(readTyped(text, "tr")).toEqual({ value, ...(format && { format }) }));

  it("düzenlemede görünen yazı aynı değeri geri verir", () => {
    const back = (value: string | number | boolean, format: Format, language: string) => {
      const read = readTyped(editText(value, format, language), language).value;
      expect(read instanceof Problem ? read.code : read).toBe(value);
    };
    for (const language of ["tr", "en"]) {
      for (const [value, format] of [[1234.5, "auto"], [0.125, "percent"], [serial(2026, 1, 9), "date"], [serial(2026, 1, 9) + 0.5, "time"], ["5", "auto"], ["=x", "auto"], ["'a", "auto"], [true, "auto"], [1.25, "try"], [1.234, "auto"]] as const) back(value, format, language);
    }
  });

  it("adlar", () => {
    expect([0, 25, 26, 255].map(colName)).toEqual(["A", "Z", "AA", "IV"]);
    expect(colIndex("iv")).toBe(255);
    expect(areaName(readArea("c3:a1")!)).toBe("A1:C3");
    expect(readArea("a0")).toBeUndefined();
    expect(readArea("a99999")).toBeUndefined();
  });
});

describe("yazma ve kopyalama", () => {
  const area = (text: string) => readArea(text)!;
  const calc = (table: Sheet) => new Calc([table], "tr", NOW);
  const read = (table: Sheet, names: string[]) => names.map((at) => get([table], at));

  it("yazılan hücre", () => {
    expect(typedCell("=TOPLA(A1:A3", undefined, "tr")).toEqual({ f: "=TOPLA(A1:A3)" });
    expect(typedCell("5", { s: { n: "percent" } }, "tr")).toEqual({ v: 0.05, s: { n: "percent" } });
    expect(typedCell("=1+1", { s: { n: "text" } }, "tr")).toEqual({ v: "=1+1", s: { n: "text" } });
    expect(typedCell("", { v: 1, s: { b: true } }, "tr")).toEqual({ s: { b: true } });
    expect(typedCell("=", undefined, "tr")).toEqual({ v: "=" });
  });

  it("imlecin yeri: öneri ve adres", () => {
    expect(caretIn("=TOP", 4)).toEqual({ name: { text: "TOP", at: 1 } });
    expect(caretIn("=TOPLA(", 7)).toEqual({ point: { at: 7, end: 7 } });
    expect(suggest("A1", "tr")).toEqual([]);
    expect(caretIn('="TOP', 5)).toEqual({});
    expect(caretIn("elma", 4)).toEqual({});
    expect(suggest("top", "tr").map(({ name }) => name)).toEqual(["TOPLA", "TOPLA.ÇARPIM"]);
    expect(suggest("sum", "tr")[0]!.name).toBe("SUM");
    expect(suggest("e", "tr")).toHaveLength(6);
    expect(pointedAreas("=SUM(A1:B2;C3;Diger!A1)", sheet({})).map(areaName)).toEqual(["A1:B2", "C3"]);
  });

  it("kendi kopyamız formülü kaydırır, kesince kaydırmaz", () => {
    const table = styleCells(sheet({ A1: "2", B1: "=A1*2" }), area("B1"), { b: true });
    const made = copyArea(table, area("A1:B1"), false, calc(table), "tr", () => "red");
    expect(made.text).toBe("2\t4");
    expect(made.html).toContain("font-weight:bold");
    const clip = readClip(JSON.stringify(made.clip))!;
    const next = pasteCells(table, clip, pasteArea(clip, area("A2:B3")));
    expect([typed(next, "B2"), typed(next, "B3"), cellAt(next, 2, 1)?.s]).toEqual(["=A2*2", "=A3*2", { b: true }]);
    expect(typed(pasteCells(table, { ...clip, cut: true }, area("C5:D5")), "D5")).toBe("=A1*2");
    expect(readClip("{}")).toBeUndefined();
  });

  it("webden ve düz metinden yapıştırma", () => {
    const web = readTable('<table><tr><th>Ad</th><th colspan="2">Tutar</th></tr><tr><td>Kira</td><td>₺1.250,50</td><td>=1+1</td></tr></table>', "tr")!;
    const table = pasteCells(sheet({}), web, pasteArea(web, area("A1")));
    expect([web.rows, web.cols]).toEqual([2, 3]);
    expect(read(table, ["A1", "B1", "C1", "B2", "C2"])).toEqual(["Ad", "Tutar", "", "₺1.250,50", "=1+1"]);
    const text = readPlain('a\t1,5\n\n"iki\nsatır"\t2', "tr")!;
    expect(text.cells[0]).toEqual([{ v: "a" }, { v: 1.5 }]);
    expect(readPlain("a, b; c", "tr")!.cells).toEqual([[{ v: "a, b; c" }]]);
    expect(readPlain("a\t1\n\nb\t2\n", "tr")!.rows).toBe(3);
    expect(readPlain("", "tr")).toBeUndefined();
  });

  it("sıralama başlığı ve boşları yerinde bırakır", () => {
    const table = { ...sheet({ A1: "Ad", B1: "Puan", A2: "x", B2: "3", A3: "y", A4: "z", B4: "1" }), frozen: true };
    const where = sortArea(table, area("B2"));
    expect(areaName(where)).toBe("A2:B4");
    expect(read(sortRows(table, where, 1, false, calc(table), "tr"), ["A1", "A2", "A3", "A4"])).toEqual(["Ad", "z", "x", "y"]);
    expect(read(sortRows(table, where, 1, true, calc(table), "tr"), ["A2", "A3", "A4"])).toEqual(["x", "z", "y"]);
  });

  it("özet ve ⌘+ok", () => {
    const table = sheet({ ...DATA });
    expect(summary(table, area("C1:C100"), calc(table), "tr")).toEqual({ count: 5, sum: "₺150,00", average: "₺30,00" });
    expect(summary(table, area("B1:B5"), calc(table), "tr")).toEqual({ count: 5 });
    expect(summary(table, area("A1:D1"), calc(table), "tr")).toMatchObject({ count: 4, sum: "13" });
    const to = (from: string, down: number, right: number) => { const { row, col } = jump(table, spot(from), down, right); return areaName({ top: row, left: col, bottom: row, right: col }); };
    expect([to("A1", 1, 0), to("A5", 1, 0), to("A9", -1, 0), to("A1", -1, 0), to("E1", 0, -1)]).toEqual(["A5", "A100", "A5", "A1", "D1"]);
  });

  it("geri alma sekmeyi ve seçimi de getirir", () => {
    const book = new Book([sheet({ A1: "1" })]);
    book.choose({ row: 3, col: 3 });
    book.edit((now) => clearCells(now, area("A1")));
    book.change([...book.sheets, newSheet("İki")], { active: undefined });
    book.undo();
    book.undo();
    expect(typed(book.sheet, "A1")).toBe(1);
    expect(book.choice.from).toEqual({ row: 3, col: 3 });
    book.redo();
    expect(typed(book.sheet, "A1")).toBeUndefined();
  });
});
