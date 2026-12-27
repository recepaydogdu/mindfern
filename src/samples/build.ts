import { generateNKeysBetween } from "fractional-indexing";
import { type Arrow, BOARD, type Box, type Item, toStoredBoard } from "../board/model";
import { starter } from "../database/DatabaseView";
import { DATABASE, type Value } from "../database/model";
import type { Translate } from "../i18n";
import { type Cell, type CellStyle, newSheet, putCells, SHEET, toStoredSheets } from "../sheet/model";
import type { Spot } from "../sheet/ref";
import type { TagColor } from "../store/look";
import type { Json, Page } from "../store/types";
import { Kit } from "../templates/kit";
import type { Seed, SeedPage } from "../templates/seed";
import { partsOf } from "./mark";

export const SAMPLE_KINDS = ["page", "database", "board", "sheet"] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

interface Options {
  turkish: boolean;
  t: Translate;
  now?: Date;
  /** Hesap tablosunun ilk sekmesinin adı. */
  sheetName: string;
  /** Yeni sayfaların ayarda seçilen görünüşü. */
  look?: Partial<Pick<Page, "style" | "cover">>;
  /** Parmakla kullanılıyor; klavyeyle yapılanlar anlatılmaz. */
  touch?: boolean;
}

/** "+" ile açılan örnek. Her parçası işaretlidir; kullanıcı dokunana kadar hiçbir yerde sayılmaz. */
export function buildSample(kind: SampleKind, { turkish, t, now = new Date(), sheetName, look, touch }: Options): Seed {
  const kit = new Kit(turkish, now);
  if (kind === "page") onPage(kit, look);
  else if (kind === "database") onDatabase(kit, t);
  else if (kind === "board") onBoard(kit, touch);
  else onSheet(kit, sheetName);
  const [root] = kit.pages as [SeedPage];
  return {
    pages: kit.pages.map((page) => ({
      ...page,
      style: { ...(page.style as object | null), sample: true, ...(page === root && { samples: { title: page.title, parts: partsOf(page.content) } }) } as Json,
    })),
  };
}

function onPage(kit: Kit, look: Options["look"]) {
  const { say, p, h, todo, li, fold, tip } = kit;
  const root = kit.add({ kind: "page", title: say("Hafta sonu Eskişehir", "Weekend in Eskişehir"), ...look });
  kit.finish(root, [
    p(say("Tren cumartesi 08.15'te kalkıyor, pazar akşamı dönüyoruz. **Bir satıra tıkla ve üstüne yaz;** değiştirdiğin satır senin olur.", "The train leaves at 8:15 on Saturday and we are back on Sunday evening. **Click a line and type over it;** a line you change becomes yours.")),
    h(say("Gitmeden önce", "Before we go")),
    todo(say("Tren biletlerini al", "Buy the train tickets"), true),
    todo(say("Odunpazarı'nda bir gece için yer ayır", "Book a room in Odunpazarı for one night")),
    todo(say("Komşuya anahtarı bırak", "Leave the key with the neighbour")),
    fold(say("Çantaya girecekler (oka tıkla, açılsın)", "What to pack (click the arrow to open)"), li(say("Yağmurluk", "Raincoat")), li(say("Rahat ayakkabı", "Comfortable shoes")), li(say("Şarj aleti", "Charger"))),
    tip("🚋", "green", say("Müzeler pazartesi kapalı. Cam müzesini cumartesiye al.", "Museums close on Mondays. See the glass museum on Saturday.")),
    h(say("Sıra sende", "Your turn"), 3),
    p(say("Aşağıdaki boş satıra tıklayıp **/** yaz. Başlık, tablo, resim ve ötekiler listede çıkar.", "Click the empty line below and type **/** to see headings, tables, images and the rest.")),
    p(),
  ]);
}

function onDatabase(kit: Kit, t: Translate) {
  const { say, day } = kit;
  const { fields, views } = starter(t);
  const [status, date, tags] = fields as [(typeof fields)[0], (typeof fields)[0], (typeof fields)[0]];
  const tag = (id: string, name: string, color: TagColor) => ({ id, name, color });
  tags.options = [tag("home", say("Ev", "Home"), "teal"), tag("paper", say("Evrak", "Paperwork"), "amber"), tag("shop", say("Alışveriş", "Shopping"), "purple")];
  const root = kit.add({ kind: DATABASE, title: say("Taşınma işleri", "Moving house"), icon: { name: "table", color: "blue" }, fields: fields as unknown as Json, views: views as unknown as Json });
  const rows: [string, 0 | 1 | 2, number, string[]][] = [
    [say("Nakliyeciden fiyat al", "Get a quote from the movers"), 2, -2, ["home"]],
    [say("Adres değişikliğini bildir", "Report the change of address"), 1, 0, ["paper"]],
    [say("Elektrik ve suyu üstüne al", "Move the electricity and water contracts"), 1, 1, ["paper"]],
    [say("Koli ve bant al", "Buy boxes and tape"), 0, 2, ["shop"]],
    [say("Mutfağı topla", "Pack the kitchen"), 0, 4, ["home"]],
    [say("Perde ölçüsü al", "Measure for curtains"), 0, 7, ["home", "shop"]],
  ];
  const places = generateNKeysBetween(null, null, rows.length);
  rows.forEach(([title, state, after, tags_], i) =>
    kit.add({
      kind: "page",
      title,
      parent: root,
      position: places[i]!,
      props: { [status.id]: status.options![state]!.id, [date.id]: { start: day(after) }, [tags.id]: tags_ } satisfies Record<string, Value> as Json,
    }),
  );
}

function onBoard(kit: Kit, touch = false) {
  const { say } = kit;
  const box = (id: string, type: Box["type"], x: number, y: number, w: number, h: number, text: string, color?: TagColor): Box => ({ id, type, x, y, w, h, text, ...(color && { color }) });
  const arrow = (from: string, to: string, text?: string): Arrow => ({ id: `${from}-${to}`, type: "arrow", from: { item: from }, to: { item: to }, ...(text && { text }) });
  const items: Item[] = [
    box("idea", "oval", 0, 0, 200, 110, say("Mahallede takas günü", "A swap day in the street"), "green"),
    box("where", "note", 300, -150, 210, 110, say("Yer: okulun bahçesi. Müdüre sor.", "Where: the school yard. Ask the head."), "amber"),
    box("who", "note", 300, 0, 210, 110, say("Kim gelir? Apartman grubuna yaz.", "Who is coming? Ask the building group."), "blue"),
    box("what", "note", 300, 150, 210, 110, say("Ne getirilir? Kitap, oyuncak, saksı.", "What to bring? Books, toys, plants."), "pink"),
    box("date", "rect", 620, 0, 180, 110, say("Tarihi duyur", "Announce the date"), "teal"),
    arrow("idea", "where"),
    arrow("idea", "who"),
    arrow("idea", "what"),
    arrow("who", "date", say("yeterse", "if enough")),
    box("try", "text", -20, -160, 270, 130, touch ? say("Dene: boş yere iki kez dokun ve yaz. Bir notu sürükle, oku peşinden gelir. İki parmakla yakınlaş ya da uzaklaş.", "Try it: double-tap an empty spot and type. Drag a note and its arrow follows. Pinch to zoom in or out.") : say("Dene: boş yere çift tıkla ve yaz. Bir notu sürükle, oku peşinden gelir. Not seçiliyken Tab'a bas, yanına yenisi açılır.", "Try it: double-click an empty spot and type. Drag a note and its arrow follows. Press Tab with a note selected to add another beside it.")),
  ];
  const root = kit.add({ kind: BOARD, title: say("Takas günü planı", "Swap day plan"), icon: { name: "board", color: "orange" } });
  kit.pages.find(({ id }) => id === root)!.content = toStoredBoard(items);
}

function onSheet(kit: Kit, sheetName: string) {
  const { say, turkish } = kit;
  const money: CellStyle = { n: turkish ? "try" : "usd" };
  const head: CellStyle = { b: true, fill: "green" };
  const total: CellStyle = { ...money, b: true };
  const names: [string, number, number][] = turkish
    ? [["Kira", 15000, 15000], ["Market", 8000, 5200], ["Faturalar", 2500, 1900], ["Ulaşım", 1800, 1100], ["Dışarıda yemek", 2000, 2300]]
    : [["Rent", 900, 900], ["Groceries", 400, 260], ["Bills", 150, 115], ["Transport", 90, 55], ["Eating out", 100, 120]];
  const sum = say("TOPLA", "SUM");
  const average = say("ORTALAMA", "AVERAGE");
  const last = names.length + 1;
  const lines: (Cell | undefined)[][] = [
    [say("Kalem", "Item"), say("Bütçe", "Budget"), say("Harcanan", "Spent"), say("Kalan", "Left"), say("Kullanılan", "Used")].map((v, i) => ({ v, s: { ...head, ...(i > 0 && { a: "right" as const }) } })),
    ...names.map(([name, plan, spent], i): Cell[] => [{ v: name }, { v: plan, s: money }, { v: spent, s: money }, { f: `=B${i + 2}-C${i + 2}`, s: money }, { f: `=C${i + 2}/B${i + 2}`, s: { n: "percent" } }]),
    [{ v: say("Toplam", "Total"), s: { b: true } }, { f: `=${sum}(B2:B${last})`, s: total }, { f: `=${sum}(C2:C${last})`, s: total }, { f: `=B${last + 1}-C${last + 1}`, s: total }, { f: `=C${last + 1}/B${last + 1}`, s: { n: "percent", b: true } }],
    [{ v: say("Ortalama", "Average") }, { f: `=${average}(B2:B${last})`, s: money }, { f: `=${average}(C2:C${last})`, s: money }],
    [],
    [{ v: say("Bir tutarı değiştir; toplamlar kendiliğinden yenilenir.", "Change an amount and the totals follow."), s: { i: true } }],
  ];
  const cells = lines.flatMap((line, row) => line.flatMap((cell, col): [Spot, Cell][] => (cell ? [[{ row, col }, { ...cell, e: true }]] : [])));
  const sheet = { ...putCells(newSheet(sheetName), cells), widths: { 0: 150 } };
  const root = kit.add({ kind: SHEET, title: say("Aylık bütçe", "Monthly budget"), icon: { name: "sheet", color: "green" } });
  kit.pages.find(({ id }) => id === root)!.content = toStoredSheets([sheet]);
}
