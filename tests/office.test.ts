// @vitest-environment jsdom
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import type { StoredBlock } from "../src/editor/format";
import type { Paper } from "../src/export/gather";
import { toDocx } from "../src/export/office/docx";
import { textColor, wash } from "../src/export/office/parts";
import { toPptx } from "../src/export/office/pptx";
import { sheetsToXlsx, sheetToCsv } from "../src/export/office/xlsx";
import type { Package, Pictures } from "../src/export/pictures";
import { Haul, plain } from "../src/import/haul";
import { readDocx } from "../src/import/office/docx";
import { readPptx } from "../src/import/office/pptx";
import { nearestColor, parseXml } from "../src/import/office/xml";
import { readXlsx } from "../src/import/office/xlsx";
import { BadZip, type Source } from "../src/import/zip";
import { slidesOf } from "../src/present/slides";
import { type Cell, newSheet, putCells, readSheets, SHEET, type Sheet } from "../src/sheet/model";
import { readArea } from "../src/sheet/ref";
import { serial } from "../src/sheet/value";
import { TAG_COLORS } from "../src/store/look";

// Vitest stil dosyalarını boş okur; renkler gerçek temadan gelsin.
vi.mock("../src/theme/theme.css?raw", async () => ({ default: (await import("node:fs")).readFileSync("src/theme/theme.css", "utf8") }));

const FIXTURES = "tests/fixtures/office";
const PNG = readFileSync(`${FIXTURES}/resim.png`);

/** Sıkıştırmasız zip. */
function zip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const [bodies, list]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const [name, body] = [Buffer.from(path), Buffer.from(content as string)];
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(1 << 11, 2);
    head.writeUInt16LE(0x5a21, 8);
    head.writeUInt32LE(crc32(body), 10);
    head.writeUInt32LE(body.length, 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt16LE(name.length, 22);
    const entry = Buffer.alloc(14);
    entry.writeUInt32LE(at, 10);
    bodies.push(Buffer.from("PK\x03\x04"), head, name, body);
    list.push(Buffer.from("PK\x01\x02\x14\x00"), head, entry, name);
    at += 30 + name.length + body.length;
  }
  const middle = Buffer.concat(list);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(Object.keys(files).length, 4);
  end.writeUInt16LE(Object.keys(files).length, 6);
  end.writeUInt32LE(middle.length, 8);
  end.writeUInt32LE(at, 12);
  return new Uint8Array(Buffer.concat([...bodies, middle, Buffer.from("PK\x05\x06"), end]));
}
const zipOf = ({ texts, attachments }: Package) =>
  zip({ ...Object.fromEntries(texts.map(({ path, text, base64 }) => [path, base64 ? Buffer.from(text, "base64") : text])), ...Object.fromEntries(attachments.map(({ path }) => [path, PNG])) });
const sourceOf = (path: string, bytes: Uint8Array<ArrayBuffer>): Source => ({ path, size: bytes.length, read: () => Promise.resolve(bytes) });
const fixture = (name: string) => sourceOf(name, new Uint8Array(readFileSync(`${FIXTURES}/${name}`)));

/** Başka programlarla bakmak için: OFFICE_OUT=klasör npx vitest run tests/office.test.ts */
function keep(name: string, bytes: Uint8Array) {
  const folder = process.env.OFFICE_OUT;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/${name}`, bytes);
}

type Reader = (source: Source, haul: Haul, language: string) => Promise<void>;
async function read(reader: Reader, source: Source, language = "tr") {
  const haul = new Haul();
  await reader(source, haul, language);
  const page = haul.pages[0]!;
  const blocks = ((page.content as unknown as { blocks?: StoredBlock[] } | null)?.blocks ?? []) as StoredBlock[];
  return { haul, page, blocks, short: short(blocks) };
}
/** Kimliksiz, kısa yazılış: tür, yazı, özellikler, altındakiler. */
const short = (blocks: StoredBlock[]): unknown[] =>
  blocks.map(({ type, content, props, children, table }) => {
    const { file: _, ...rest } = props ?? {};
    return [
      type,
      table ? table.rows.map((row) => row.map((cell) => plain(cell.content))) : plain(content),
      ...(Object.keys(rest).length ? [rest] : []),
      ...(children ? [short(children)] : []),
    ];
  });

let made = 0;
const b = (type: string, content?: string | StoredBlock["content"], props?: StoredBlock["props"], children?: StoredBlock[]): StoredBlock => ({
  id: `b${++made}`,
  type,
  ...(props && { props }),
  ...(content && { content: typeof content === "string" ? [{ text: content }] : content }),
  ...(children && { children }),
});
const pictures: Pictures = new Map([
  ["foto", { width: 320, height: 200, type: "png", from: { id: "f".repeat(64) } }],
  ["çizim", { width: 2400, height: 1200, type: "png", from: { base64: PNG.toString("base64") } }],
]);
const paperOf = (blocks: StoredBlock[], title = "Güz Planı: ığüşöç İĞÜŞÖÇ"): Paper => ({ title, blocks, drawings: new Map() });

const TABLE: StoredBlock = {
  id: "t",
  type: "table",
  table: {
    columns: [200, 120, null],
    headerRows: 1,
    rows: [
      [{ content: [{ text: "İş" }] }, { content: [{ text: "Kişi" }] }, { content: [{ text: "Not" }] }],
      [{ content: [{ text: "Ağaç <dik> & \"sula\"", bold: true }], props: { rowspan: 2, background: "green" } }, { content: [{ text: "Deniz" }], props: { align: "center" } }, { content: [{ text: "ilk\nikinci" }] }],
      [{ content: [{ text: "iki sütun" }], props: { colspan: 2 } }],
    ],
  },
};
const RICH: StoredBlock[] = [
  b("heading", "Başlangıç", { level: 1 }),
  b("text", [{ text: "Düz, " }, { text: "kalın", bold: true }, { text: " " }, { text: "eğik", italic: true }, { text: " " }, { text: "altı", underline: true }, { text: " " }, { text: "üstü", strike: true }, { text: " " }, { text: "kod()", code: true }, { text: " " }, { text: "kırmızı", color: "red" }, { text: " " }, { text: "vurgu", background: "amber" }, { text: " " }, { text: "bağlantı", link: "https://example.com/a?b=1&c=ç" }, { text: "\nikinci satır <b> & 'son'" }]),
  b("bullet", "elma", undefined, [b("bullet", "yeşil", undefined, [b("number", "ekşi"), b("number", "tatlı")]), b("text", "elmanın notu")]),
  b("bullet", "armut"),
  b("number", "üçüncü", { start: 3 }),
  b("number", "dördüncü"),
  b("text", "Ara yazı", { align: "center" }),
  b("number", "yeniden bir"),
  b("todo", "bitti", { done: true }, [b("todo", "altındaki")]),
  b("todo", "sürüyor"),
  b("toggle", "Açılır", undefined, [b("text", "içindeki"), b("bullet", "madde")]),
  b("quote", "Söz gümüşse sükût altındır."),
  b("code", "if (a < b) {\n  topla(a, b);\n}", { language: "javascript" }),
  b("divider"),
  b("heading", "Tablo ve resim", { level: 2 }),
  TABLE,
  b("image", undefined, { file: "foto", name: "bahce.png", caption: "Bahçe", width: 240 }),
  b("heading", "Kutular", { level: 3 }),
  b("callout", "Unutma!", { icon: JSON.stringify({ emoji: "💡" }), background: "blue" }, [b("bullet", "su al")]),
  b("columns", undefined, undefined, [b("column", undefined, undefined, [b("text", "sol")]), b("column", undefined, undefined, [b("text", "sağ"), b("bullet", "madde")])]),
  b("math", undefined, { tex: "\\frac{a}{b} = c^2" }),
  b("bookmark", undefined, { url: "https://example.com", title: "Örnek", description: "Açıklama" }),
  b("file", undefined, { file: "x", name: "rapor.pdf" }),
  b("image", undefined, { file: "çizim", name: "çizim.svg" }),
];

describe("Word", () => {
  it("yorumları olan belge gelir, yorumların alınmadığı söylenir", async () => {
    const pack = toDocx(paperOf([b("text", "yazı")]), pictures, "tr");
    const texts = pack.texts.map((file) => (file.path === "word/_rels/document.xml.rels" ? { ...file, text: file.text.replace("</Relationships>", '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>') } : file));
    texts.push({ path: "word/comments.xml", text: '<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="0"><w:p><w:r><w:t>bak</w:t></w:r></w:p></w:comment></w:comments>' });
    const { haul } = await read(readDocx, sourceOf("dosya.docx", zipOf({ ...pack, texts })));
    expect(haul.skipped).toEqual([{ path: "dosya.docx", reason: "part", what: "part" }]);
  });

  it("yazılan belge okununca aynı içerik çıkar", async () => {
    const bytes = zipOf(toDocx(paperOf(RICH), pictures, "tr"));
    keep("zengin.docx", bytes);
    const { page, blocks, short: all, haul } = await read(readDocx, sourceOf("dosya.docx", bytes));
    expect(page.title).toBe("Güz Planı: ığüşöç İĞÜŞÖÇ");
    expect(haul.skipped).toEqual([]);
    expect(all).toEqual([
      ["heading", "Başlangıç", { level: 1 }],
      ["text", "Düz, kalın eğik altı üstü kod() kırmızı vurgu bağlantı\nikinci satır <b> & 'son'"],
      ["bullet", "elma", [["bullet", "yeşil", [["number", "ekşi"], ["number", "tatlı"]]], ["text", "elmanın notu"]]],
      ["bullet", "armut"],
      ["number", "üçüncü", { start: 3 }],
      ["number", "dördüncü"],
      ["text", "Ara yazı", { align: "center" }],
      ["number", "yeniden bir"],
      ["todo", "bitti", { done: true }, [["todo", "altındaki"]]],
      ["todo", "sürüyor"],
      ["toggle", "Açılır", [["text", "içindeki"], ["bullet", "madde"]]],
      ["quote", "Söz gümüşse sükût altındır."],
      ["code", "if (a < b) {\n  topla(a, b);\n}"],
      ["divider", ""],
      ["heading", "Tablo ve resim", { level: 2 }],
      ["table", [["İş", "Kişi", "Not"], ['Ağaç <dik> & "sula"', "Deniz", "ilk\nikinci"], ["iki sütun"]]],
      ["image", "", { name: "image1.png", width: 240, caption: "Bahçe" }],
      ["heading", "Kutular", { level: 3 }],
      ["callout", "Unutma!", { background: "blue", icon: '{"emoji":"💡"}' }, [["bullet", "su al"]]],
      ["columns", "", [["column", "", [["text", "sol"]]], ["column", "", [["text", "sağ"], ["bullet", "madde"]]]]],
      ["math", "", { tex: "\\frac{a}{b} = c^2" }],
      ["text", "Örnek\nAçıklama"],
      ["text", "rapor.pdf"],
      ["image", "", { name: "image2.png", width: 620 }],
    ]);
    expect(blocks[1]!.content).toEqual([
      { text: "Düz, " }, { text: "kalın", bold: true }, { text: " " }, { text: "eğik", italic: true }, { text: " " }, { text: "altı", underline: true }, { text: " " }, { text: "üstü", strike: true }, { text: " " }, { text: "kod()", code: true }, { text: " " },
      { text: "kırmızı", color: "red" }, { text: " " }, { text: "vurgu", background: "amber" }, { text: " " }, { text: "bağlantı", link: "https://example.com/a?b=1&c=%C3%A7" }, { text: "\nikinci satır <b> & 'son'" },
    ]);
    const { table } = blocks.find(({ type }) => type === "table")!;
    expect(table).toMatchObject({ headerRows: 1, columns: [200, 120, 300] });
    expect(table!.rows.map((row) => row.map(({ props }) => props ?? null))).toEqual([[null, null, null], [{ rowspan: 2, background: "green" }, { align: "center" }, null], [{ colspan: 2 }]]);
    expect([...haul.files.values()].map(({ path }) => path)).toEqual(["dosya.docx/word/media/image1.png", "dosya.docx/word/media/image2.png"]);
  });

  it("boş sayfa, resmi bulunamayan blok ve XML'de duramayan karakter", async () => {
    const empty = await read(readDocx, sourceOf("Boş.docx", zipOf(toDocx(paperOf([], ""), pictures, "en"))));
    expect([empty.page.title, empty.page.content]).toEqual(["Boş", null]);
    const { short: all } = await read(readDocx, sourceOf("a.docx", zipOf(toDocx(paperOf([b("image", undefined, { file: "yok", name: "kayıp.png" }), b("text", "a\u0001b\u000bc"), b("text", [{ text: "kötü", link: "javascript:alert(1)" }])]), pictures, "tr"))));
    expect(all).toEqual([["text", "kayıp.png"], ["text", "abc"], ["text", "kötü"]]);
  });
});

describe("PowerPoint", () => {
  it("yazılan sunum okununca aynı slaytlar çıkar", async () => {
    const bytes = zipOf(toPptx(paperOf(RICH), pictures, "tr"));
    keep("zengin.pptx", bytes);
    const { page, blocks, haul } = await read(readPptx, sourceOf("dosya.pptx", bytes));
    expect(page.title).toBe("Güz Planı: ığüşöç İĞÜŞÖÇ");
    expect(haul.skipped).toEqual([]);
    const all = short(blocks);
    for (const line of [
      ["heading", "Başlangıç", { level: 2 }],
      ["bullet", "elma", [["bullet", "yeşil", [["number", "ekşi"], ["number", "tatlı"]]], ["text", "elmanın notu"]]],
      ["number", "üçüncü", { start: 3 }],
      ["number", "dördüncü"],
      ["todo", "bitti", { done: true }, [["todo", "altındaki"]]],
      ["code", "if (a < b) {\n  topla(a, b);\n}"],
      ["table", [["İş", "Kişi", "Not"], ['Ağaç <dik> & "sula"', "Deniz", "ilk\nikinci"], ["iki sütun"]]],
      ["text", "rapor.pdf"],
    ]) expect(all).toContainEqual(line);
    expect(blocks.filter(({ type }) => type === "image")).toHaveLength(2);
  });

  it("uzun içerik devam slaytlarına bölünür, hiçbir yazı kaybolmaz ve kutudan taşmaz", async () => {
    const words = (n: number, of: string) => Array.from({ length: n }, (_, i) => `${of}${i}`).join(" ");
    const long: StoredBlock[] = [
      b("heading", "Uzun", { level: 1 }),
      b("text", words(900, "kelime")),
      ...Array.from({ length: 40 }, (_, i) => b("bullet", `madde ${i}`)),
      { id: "uzun", type: "table", table: { columns: [null, null], headerRows: 1, rows: Array.from({ length: 61 }, (_, i) => [{ content: [{ text: i ? `satır ${i - 1}` : "Baş" }] }, { content: [{ text: i === 30 ? words(700, "hücre") : "x" }] }]) } },
      b("callout", words(500, "kutu")),
      b("code", Array.from({ length: 90 }, (_, i) => `satir_${i}();`).join("\n")),
      b("image", undefined, { file: "foto" }),
    ];
    const made = toPptx(paperOf(long), pictures, "tr");
    keep("uzun.pptx", zipOf(made));
    const slides = made.texts.filter(({ path }) => /slides\/slide\d+\.xml$/.test(path)).map(({ text }) => parseXml(text));
    expect(slides.length).toBeGreaterThan(8);
    expect(slides[3]!.textContent).toContain("Uzun (devam)");
    const all = slides.map((slide) => [...slide.getElementsByTagName("a:t")].map((each) => each.textContent).join(" ")).join(" ").split(/\s+/);
    for (const [n, of] of [[900, "kelime"], [700, "hücre"], [500, "kutu"], [60, "satır "], [40, "madde "]] as const) {
      const seen = of.endsWith(" ") ? all.filter((_, i) => `${all[i - 1]} ` === of) : all.filter((word) => word.startsWith(of) && /\d$/.test(word)).map((word) => word.slice(of.length));
      expect(seen, of).toEqual(Array.from({ length: n }, (_, i) => String(i)));
    }
    for (const slide of slides) {
      for (const frame of [...slide.getElementsByTagName("a:off")]) {
        const size = frame.nextElementSibling!;
        expect(Number(frame.getAttribute("y")) + Number(size.getAttribute("cy") ?? 0)).toBeLessThanOrEqual(6_858_000);
      }
    }
  });

  it("slaytlar uygulamadaki sunumla aynı yerden bölünür", async () => {
    const blocks = [b("text", "giriş"), b("heading", "Bir", { level: 1 }), b("heading", "alt", { level: 2 }), b("text", "x"), b("divider"), b("text", "başlıksız"), b("heading", "Küçük", { level: 3 }), b("heading", "Yalnız", { level: 2 })];
    const { texts } = toPptx(paperOf(blocks), pictures, "tr");
    expect(texts.filter(({ path }) => /slides\/slide\d+\.xml$/.test(path))).toHaveLength(1 + slidesOf(blocks).length);
    const back = await read(readPptx, sourceOf("a.pptx", zipOf(toPptx(paperOf(blocks), pictures, "tr"))));
    expect(slidesOf(back.blocks)).toHaveLength(slidesOf(blocks).length);
  });

  it("boş sayfa yalnız kapaktır", async () => {
    const { page } = await read(readPptx, sourceOf("a.pptx", zipOf(toPptx(paperOf([], "Tek"), pictures, "en"))));
    expect([page.title, page.content]).toEqual(["Tek", null]);
  });
});

const spot = (name: string) => { const { top, left } = readArea(name)!; return { row: top, col: left }; };
const tab = (name: string, cells: Record<string, Cell>, more: Partial<Sheet> = {}): Sheet => ({ ...putCells(newSheet(name), Object.entries(cells).map(([at, cell]) => [spot(at), cell])), ...more });
const cellsOf = ({ cells }: Sheet) => Object.fromEntries([...cells].flatMap(([row, line]) => [...line].map(([col, cell]) => [`${String.fromCharCode(65 + col)}${row + 1}`, cell])));
const sheetsOf = async (source: Source, language = "tr") => {
  const { page, haul } = await read(readXlsx, source, language);
  expect(page.kind).toBe(SHEET);
  return { page, haul, sheets: readSheets((page.content as { sheets: unknown }).sheets, "") };
};
const BUDGET = tab(
  "Bütçe [2026]",
  {
    A1: { v: "Kalem <&> \"ad\"", s: { b: true, a: "center", fill: "green" } }, B1: { v: "Tutar", s: { b: true } }, C1: { v: "Tarih" }, D1: { v: "Oran" },
    A2: { v: "Fide\nçilek", s: { i: true } }, B2: { v: 1250.5, s: { n: "try" } }, C2: { v: serial(2026, 12, 25), s: { n: "date" } }, D2: { v: 0.2, s: { n: "percent" } },
    A3: { v: "Gübre", s: { x: true, color: "red" } }, B3: { v: 300, s: { n: "try" } }, C3: { v: serial(2026, 12, 25) + 0.5, s: { n: "time" } }, D3: { v: true },
    B4: { f: "=TOPLA(B2:B3)" }, C4: { f: '=EĞER(B4>1000;"çok; pahalı";"az")' }, D4: { f: "=YUVARLA(B2*1,5)" },
    A5: { f: "=OLMAYAN(1)" }, B5: { f: "=B5+1" }, C5: { f: "=1/0" }, D5: { f: "='Diğer Tablo'!A1*2" },
    A6: { f: "=EĞERSAY(B2:B3*2;1)" }, B6: { f: "=(1+2)*3^(1+1)" }, C6: { f: "=BUGÜN()-BUGÜN()" }, D6: { f: '=METİNBİRLEŞTİR("-";DOĞRU;A3;"b")' },
  },
  { widths: { 0: 240, 2: 90 }, frozen: true },
);
const BOOK = [BUDGET, tab("Diğer Tablo", { A1: { v: 21 } }), tab("Boş", {})];

describe("Excel", () => {
  it("formüller, biçimler ve sekmeler gidip gelir", async () => {
    const made = sheetsToXlsx(BOOK, "tr");
    const bytes = zipOf(made);
    keep("butce.xlsx", bytes);
    const { page, haul, sheets } = await sheetsOf(sourceOf("Bütçem.xlsx", bytes));
    expect([page.title, haul.skipped]).toEqual(["Bütçem", []]);
    expect(sheets.map(({ name, frozen, widths }) => [name, frozen, widths])).toEqual([["Bütçe  2026", true, { 0: 240, 2: 90 }], ["Diğer Tablo", false, {}], ["Boş", false, {}]]);
    const [first] = sheets;
    const before = cellsOf(BUDGET);
    const after = cellsOf(first!);
    for (const at of ["A1", "B1", "C1", "A2", "B2", "C2", "D2", "A3", "B3", "C3", "D3"]) expect(after[at], at).toEqual(before[at]);
    expect(Object.fromEntries(["B4", "C4", "D4", "C5", "D5", "B6", "C6", "D6"].map((at) => [at, after[at]!.f]))).toEqual({
      B4: "=TOPLA(B2:B3)", C4: '=EĞER(B4>1000;"çok; pahalı";"az")', D4: "=YUVARLA(B2*1,5;0)", C5: "=1/0", D5: "='Diğer Tablo'!A1*2", B6: "=(1+2)*3^(1+1)", C6: "=BUGÜN()-BUGÜN()", D6: '=METİNBİRLEŞTİR("-";DOĞRU;A3;"b")',
    });
    // Excel'in kabul etmeyeceği formüller yalnız değeriyle yazılır.
    expect([after.A5, after.B5]).toEqual([{ v: "#NAME?" }, { v: "#CIRC!" }]);
    expect(after.A6!.f).toBeUndefined();
    const xml = made.texts.find(({ path }) => path.endsWith("sheet1.xml"))!.text;
    expect(xml).toContain("<f>SUM(B2:B3)</f><v>1550.5</v>");
    expect(xml).toContain("<f>_xlfn.TEXTJOIN(&quot;-&quot;,TRUE,A3,&quot;b&quot;)</f><v>Gübre-b</v>");
  });

  it("İngilizcede formül olduğu gibi kalır", async () => {
    const { sheets } = await sheetsOf(sourceOf("a.xlsx", zipOf(sheetsToXlsx(BOOK, "tr"))), "en");
    expect(cellsOf(sheets[0]!).C4!.f).toBe('=IF(B4>1000,"çok; pahalı","az")');
  });

  it("aynı ada düşen sekmeler ayrılır, formül doğru sekmeyi gösterir", () => {
    const long = "Çok uzun bir sekme adı, otuz bir harften de uzun";
    const { texts } = sheetsToXlsx([tab(`${long} 1`, { A1: { v: 1 } }), tab(`${long} 2`, { A1: { v: 2 } }), tab("Son", { A1: { f: `='${long} 2'!A1` } })], "tr");
    const names = [...texts.find(({ path }) => path === "xl/workbook.xml")!.text.matchAll(/sheet name="([^"]*)"/g)].map(([, name]) => name!);
    expect(new Set(names).size).toBe(3);
    expect(Math.max(...names.map((name) => name.length))).toBeLessThanOrEqual(31);
    expect(texts.find(({ path }) => path.endsWith("sheet3.xml"))!.text).toContain(`<f>'${names[1]}'!A1</f><v>2</v>`);
  });

  it("CSV: işaret, tırnak, biçimsiz sayı ve tarih", () => {
    expect(sheetToCsv(tab("a", { A1: { v: "ad, \"soyad\"" }, B1: { v: 1234.5, s: { n: "try" } }, A2: { v: serial(2026, 1, 5), s: { n: "date" } }, B2: { f: "=B1*2" }, C2: { v: true } }), [], "tr")).toBe('\uFEFF"ad, ""soyad""",1234.5,\r\n2026-01-05,2469,DOĞRU\r\n');
    expect(sheetToCsv(newSheet("a"), [], "tr")).toBe("\uFEFF");
  });

  it("20.000 satır birkaç saniyede okunur; fazlası alınmaz ve bildirilir", async () => {
    const rows = Array.from({ length: 20_005 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c><c r="B${i + 1}"><v>${i}</v></c><c r="C${i + 1}"><f>B${i + 1}*2</f><v>${i * 2}</v></c></row>`);
    const parts = Object.fromEntries(sheetsToXlsx([newSheet("Büyük")], "tr").texts.map(({ path, text }) => [path, text]));
    parts["xl/worksheets/sheet1.xml"] = parts["xl/worksheets/sheet1.xml"]!.replace("<sheetData>", `<sheetData>${rows.join("")}`);
    parts["xl/sharedStrings.xml"] = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>ortak</t></r><r><t xml:space="preserve"> yazı</t></r><rPh sb="0" eb="1"><t>x</t></rPh></si></sst>';
    parts["xl/_rels/workbook.xml.rels"] = parts["xl/_rels/workbook.xml.rels"]!.replace("</Relationships>", '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>');
    const bytes = zip(parts);
    const start = performance.now();
    const { sheets, haul } = await sheetsOf(sourceOf("büyük.xlsx", bytes));
    expect(performance.now() - start).toBeLessThan(15_000);
    expect(sheets[0]!.rows).toBe(20_000);
    expect(sheets[0]!.cells.get(19_999)!.get(2)).toEqual({ f: "=B20000*2" });
    expect(sheets[0]!.cells.get(0)!.get(0)).toEqual({ v: "ortak yazı" });
    expect(haul.skipped).toEqual([{ path: "büyük.xlsx · Büyük", reason: "tooBig", what: "part" }]);
  }, 30_000);
});

it("bozuk dosya geri çevrilir", async () => {
  const good = Object.fromEntries(toDocx(paperOf([]), pictures, "tr").texts.map(({ path, text }) => [path, text]));
  const wrong = [
    new Uint8Array([1, 2, 3]),
    zip({ "a.txt": "x" }),
    zip({ ...good, "word/document.xml": good["word/document.xml"]!.slice(0, -30) }),
    zip({ ...good, "word/document.xml": good["word/document.xml"]!.replace("<w:document", '<!DOCTYPE a [<!ENTITY b "c">]><w:document') }),
  ];
  for (const bytes of wrong) for (const reader of [readDocx, readPptx, readXlsx]) await expect(reader(sourceOf("a", bytes), new Haul(), "tr")).rejects.toBeInstanceOf(BadZip);
  for (const reader of [readPptx, readXlsx]) await expect(reader(sourceOf("a", zip(good)), new Haul(), "tr")).rejects.toBeInstanceOf(BadZip);
});

it("etiket renkleri kendilerine döner; siyah ve beyaz renk sayılmaz", () => {
  for (const color of TAG_COLORS) expect(nearestColor(textColor(color), "text")).toBe(color);
  for (const color of TAG_COLORS) for (const by of [0.22, 0.3]) expect(nearestColor(wash(color, by), "fill")).toBe(color);
  // Önceki sürümün yazdığı dosyalardaki kırmızı ve gri
  expect([nearestColor("A03A36", "text"), nearestColor("5A6165", "text")]).toEqual(["red", "gray"]);
  expect(["000000", "FFFFFF", "333333", "auto", undefined].map((hex) => nearestColor(hex, "text"))).toEqual(Array(5).fill(undefined));
  expect(["FFFF00", "FFFFFF", "D9D9D9", "4472C4"].map((hex) => nearestColor(hex, "fill"))).toEqual(["amber", undefined, "gray", "blue"]);
});
describe("başka programların dosyaları", () => {
  it("python-docx: biçemler, alanlar, izlenen değişiklikler, birleşik ve iç içe tablo, formül, yazı kutusu", async () => {
    const { page, blocks, short: all, haul } = await read(readDocx, fixture("python.docx"));
    expect([page.title, haul.skipped]).toEqual(["Bahçe Günlüğü", []]);
    expect(all).toEqual([
      ["heading", "Güz işleri", { level: 1 }],
      ["heading", "Dördüncü düzey", { level: 3 }],
      ["text", "Düz kalın eğik kırmızı sarı kod m² bağ alan eklendi"],
      ["bullet", "bir", [["bullet", "iki"]]],
      ["bullet", "üç"],
      ["number", "ilk"],
      ["number", "sonraki"],
      ["quote", "Alıntı"],
      ["todo", "boş kutu"],
      ["todo", "dolu kutu", { done: true }],
      ["text", "önce"],
      ["divider", ""],
      ["text", "sonra"],
      ["table", [["a0", "b0", "c0"], ["a1\na2", "b1\niç", "c1"], ["b2", "c2"], ["a3", "b3\nc3"]]],
      ["image", "", { name: "image1.png", width: 192, caption: "Resim 1" }],
      ["math", "", { tex: "x=\\frac{-b\\pm \\sqrt{b^{2}}}{2a}" }],
      ["text", "Kutulu"],
      ["text", "Yazı kutusu"],
    ]);
    expect(blocks[2]!.content).toEqual([
      { text: "Düz " }, { text: "kalın", bold: true }, { text: " eğik", italic: true }, { text: " kırmızı", color: "red" }, { text: " sarı", background: "amber" }, { text: " kod", code: true }, { text: " m²" },
      { text: " bağ", link: "https://example.com/güz" }, { text: " alan", link: "https://example.org" }, { text: " eklendi" },
    ]);
    const { table } = blocks.find(({ type }) => type === "table")!;
    expect(table!.headerRows).toBe(1);
    expect(table!.rows.map((row) => row.map(({ props }) => props ?? null))).toEqual([[null, null, null], [{ rowspan: 2 }, null, { align: "right" }], [null, null], [null, { colspan: 2 }]]);
    expect([...(await [...haul.files.values()][0]!.read())]).toEqual([...PNG]);
  });

  it("Türkçe Word'ün başlık kimlikleri, dipnot, denetim ve kayıp resim", async () => {
    const { page, short: all, haul } = await read(readDocx, fixture("turkce.docx"));
    expect(page.title).toBe("turkce");
    expect(all).toEqual([["heading", "Birinci Bölüm¹", { level: 1 }], ["text", "Denetim içi"], ["text", "Son\tsöz"], ["divider", ""], ["number", "Dipnot yazısı"]]);
    expect(haul.skipped).toEqual([{ path: "turkce.docx: ?", reason: "missing", what: "file" }]);
  });

  it("python-pptx: slayt sırası, iç içe madde, tablo, resim, not ve grafik", async () => {
    const { page, blocks, short: all, haul } = await read(readPptx, fixture("python.pptx"));
    expect(page.title).toBe("python");
    expect(all).toEqual([
      ["heading", "Güz Sunumu", { level: 1 }],
      ["text", "Alt başlık"],
      ["divider", ""],
      ["text", "Serbest yazı bağ"],
      ["table", [["00", "01"], ["10\n20", "11"], ["21"]]],
      ["image", "", { name: "image1.png", width: 192 }],
      ["divider", ""],
      ["heading", "Maddeler", { level: 2 }],
      ["bullet", "bir", [["bullet", "iki", [["bullet", "üç"]]]]],
      ["bullet", "dört"],
      ["toggle", "🎤", [["text", "Yavaş anlat."], ["text", "Soru sor."]]],
    ]);
    expect(slidesOf(blocks)).toHaveLength(3);
    expect(haul.skipped).toEqual([{ path: "python.pptx: chart1.xml", reason: "type", what: "part" }]);
  });

  it("openpyxl: biçimler, saatler, gizli sekme ve bilinmeyen formül", async () => {
    const { sheets, haul } = await sheetsOf(fixture("openpyxl.xlsx"));
    expect([sheets.map(({ name }) => name), sheets[0]!.frozen, sheets[0]!.widths, haul.skipped]).toEqual([["Gelir", "Gizli Sekme"], true, { 0: 215 }, []]);
    expect(cellsOf(sheets[0]!)).toMatchObject({
      A1: { v: "Ay", s: { b: true, a: "center", fill: "blue" } },
      B2: { v: 1200.5, s: { n: "try" } }, C2: { v: serial(2026, 1, 15), s: { n: "date" } }, D2: { v: "09:30" }, E2: { v: 0.25, s: { n: "percent" } },
      B3: { s: { n: "eur" } }, C3: { s: { n: "time" } }, D3: { v: "26:00" },
      B4: { f: "=TOPLA(B2:B3)" }, C4: { f: '=EĞER(B4>1000;"çok";"az")' }, D4: { f: "=NETWORKDAYS(C2,C3)" }, E4: { f: "='Gizli Sekme'!A1*1,5" }, A6: { v: "birleşik" },
    });
    expect(cellsOf(sheets[1]!)).toEqual({ A1: { v: 4 }, A2: { v: true }, A3: { v: "007" } });
  });

  it("XlsxWriter: 1904 tarihleri, ortak yazılar, hesaplanmış değerler ve grafik", async () => {
    const { sheets, haul } = await sheetsOf(fixture("xlsxwriter.xlsx"));
    expect(cellsOf(sheets[0]!)).toEqual({
      A1: { v: serial(2026, 12, 25), s: { n: "date" } }, B1: { v: "düz kalın" }, A2: { v: 1 }, B2: { f: '=ARALIKBİRLEŞTİR("a";"b")' }, C2: { v: 2 }, D2: { v: 1 }, D3: { v: 0 }, A3: { v: 'a & <b>\n"c"' }, B3: { v: 1234567, s: { n: "group" } },
    });
    expect(haul.skipped).toEqual([{ path: "xlsxwriter.xlsx · Veri: chart1.xml", reason: "type", what: "part" }]);
  });
});
