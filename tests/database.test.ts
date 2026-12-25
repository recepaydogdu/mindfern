import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { type Field, type Filter, newView, readFields, readViews, type Value, valueOf, type View } from "../src/database/model";
import { type Context, OPERATORS, selectRows, summarize, valuesForNew } from "../src/database/query";
import { dateLabel, formatNumber, parseNumber, parseValue, textOf } from "../src/database/values";
import { Workspace } from "../src/store/workspace";

const FIELDS: Field[] = [
  { id: "n", name: "Sayı", type: "number" },
  {
    id: "s",
    name: "Durum",
    type: "status",
    options: [
      { id: "todo", name: "Yapılacak", color: "gray" },
      { id: "done", name: "Bitti", color: "green", done: true },
    ],
  },
  {
    id: "m",
    name: "Etiketler",
    type: "multi",
    options: [
      { id: "x", name: "Meyve", color: "red" },
      { id: "y", name: "Yeşil", color: "green" },
    ],
  },
  { id: "d", name: "Tarih", type: "date" },
  { id: "c", name: "Alındı", type: "check" },
  { id: "t", name: "Not", type: "text" },
];
// Cuma.
const NOW = new Date(2026, 11, 25, 15, 0);
const context = (fields = FIELDS): Context => ({ fields, language: "tr", now: NOW });

function setUp(rows: [title: string, values: Record<string, Value>][], fields = FIELDS) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const id = commands.createDatabase({ title: "Tablo", fields, views: [newView("table")] });
  for (const [title, values] of rows) commands.addRow(id, { title, values });
  const titles = () => space.children(id).map((row) => row.title);
  const row = (title: string) => space.children(id).find((page) => page.title === title)!;
  const fieldsNow = () => readFields(space.page(id)!.fields);
  return { space, commands, id, titles, row, fieldsNow, rows: () => space.children(id) };
}
const view = (change: Partial<View>): View => ({ ...newView("table"), ...change });

describe("süzgeç", () => {
  const base = setUp([
    ["Işık", { n: 5, s: "todo", m: ["x"], d: { start: "2026-12-24" }, c: true, t: "İstanbul gezisi" }],
    ["Elma", { n: 12, s: "done", m: ["x", "y"], d: { start: "2026-12-20", end: "2026-12-28" }, t: "ışıklı" }],
    ["Armut", { n: -3, s: "todo", d: { start: "2027-01-02T10:00" } }],
    ["Boş", {}],
    ["Bugün", { d: { start: "2026-12-25T09:00" }, s: "todo" }],
  ]);
  const find = (field: string, op: string, value?: Filter["value"]) =>
    selectRows(base.rows(), view({ filters: [{ id: "f", field, op, value }] }), context()).map(({ title }) => title);

  const CASES: [field: string, op: string, value: Filter["value"], found: string[]][] = [
    ["title", "contains", "isi", ["Işık"]],
    ["title", "notContains", "a", ["Işık", "Boş", "Bugün"]],
    ["title", "is", "ELMA", ["Elma"]],
    ["title", "isNot", "elma", ["Işık", "Armut", "Boş", "Bugün"]],
    ["t", "starts", "ist", ["Işık"]],
    ["t", "ends", "ISIKLI", ["Elma"]],
    ["t", "empty", undefined, ["Armut", "Boş", "Bugün"]],
    ["t", "notEmpty", undefined, ["Işık", "Elma"]],
    ["n", "is", 5, ["Işık"]],
    ["n", "isNot", 5, ["Elma", "Armut", "Boş", "Bugün"]],
    ["n", "gt", 5, ["Elma"]],
    ["n", "lt", 5, ["Armut"]],
    ["n", "gte", 5, ["Işık", "Elma"]],
    ["n", "lte", 5, ["Işık", "Armut"]],
    ["s", "is", "todo", ["Işık", "Armut", "Bugün"]],
    ["s", "is", ["done", "todo"], ["Işık", "Elma", "Armut", "Bugün"]],
    ["s", "isNot", "todo", ["Elma", "Boş"]],
    ["m", "contains", "y", ["Elma"]],
    ["m", "notContains", ["x"], ["Armut", "Boş", "Bugün"]],
    ["c", "is", true, ["Işık"]],
    ["c", "is", false, ["Elma", "Armut", "Boş", "Bugün"]],
    ["d", "is", "2026-12-24", ["Işık", "Elma"]],
    ["d", "before", "2026-12-24", ["Elma"]],
    ["d", "after", "2026-12-25", ["Elma", "Armut"]],
    ["d", "until", "2026-12-24", ["Işık", "Elma"]],
    ["d", "since", "2026-12-25", ["Elma", "Armut", "Bugün"]],
    ["d", "today", undefined, ["Elma", "Bugün"]],
    ["d", "past", undefined, ["Işık"]],
    ["d", "future", undefined, ["Armut"]],
    ["d", "thisWeek", undefined, ["Işık", "Elma", "Bugün"]],
    ["d", "thisMonth", undefined, ["Işık", "Elma", "Bugün"]],
    // Saati geçmiş iş de gecikmiştir; bitmiş iş gecikmez.
    ["d", "late", undefined, ["Işık", "Bugün"]],
    ["d", "empty", undefined, ["Boş"]],
  ];
  it.each(CASES)("%s %s %j", (field, op, value, found) => expect(find(field, op, value)).toEqual(found));

  it("işleçlerin hepsi sınanır", () => {
    const all = new Set(Object.values(OPERATORS).flat());
    expect(all.size).toBe(22);
    expect(new Set(CASES.map(([, op]) => op))).toEqual(all);
  });

  it("yarım kalan, silinmiş alana bakan veya türe uymayan süzgeç satır gizlemez", () => {
    for (const [field, op] of [["n", "gt"], ["yok", "is"], ["c", "contains"], ["s", "is"]] as const) {
      expect(find(field, op, op === "contains" ? "a" : undefined)).toHaveLength(5);
    }
  });

  it("hepsi, herhangi biri ve arama", () => {
    const filters = [
      { id: "1", field: "s", op: "is", value: "todo" },
      { id: "2", field: "n", op: "gt", value: 0 },
    ];
    const titles = (match: "all" | "any", search = "") =>
      selectRows(base.rows(), view({ filters, match }), context(), search).map(({ title }) => title);
    expect(titles("all")).toEqual(["Işık"]);
    expect(titles("any")).toEqual(["Işık", "Elma", "Armut", "Bugün"]);
    expect(titles("any", "yesil")).toEqual(["Elma"]);
  });

  it("yeni satır eşitlik süzgecinin değerini alır", () => {
    const filters = [
      { id: "1", field: "s", op: "is", value: ["done"] },
      { id: "2", field: "m", op: "contains", value: "x" },
      { id: "3", field: "n", op: "gt", value: 3 },
      { id: "4", field: "d", op: "is", value: "2026-12-25" },
    ];
    expect(valuesForNew(view({ filters }), FIELDS)).toEqual({ s: "done", m: ["x"], d: { start: "2026-12-25" } });
    expect(valuesForNew(view({ filters, match: "any" }), FIELDS)).toEqual({});
    const more = [{ id: "1", field: "d", op: "today" }, { id: "2", field: "t", op: "is", value: "yazı" }];
    expect(valuesForNew(view({ filters: more }), FIELDS, new Date(2026, 11, 25))).toEqual({ d: { start: "2026-12-25" }, t: "yazı" });
  });
});

describe("sıralama ve hesaplar", () => {
  const { rows } = setUp([
    ["Çilek", { n: 2, s: "done" }],
    ["Cevap 10", { n: 2, s: "todo", c: true }],
    ["Cevap 9", { n: 10 }],
    ["", { n: 0.1, s: "todo" }],
    ["Şeker", {}],
  ]);
  const order = (...sorts: View["sorts"]) => selectRows(rows(), view({ sorts }), context()).map(({ title }) => title);

  it("Türkçe alfabe, sayılı adlar, boşlar sonda", () => {
    expect(order({ field: "title" })).toEqual(["Cevap 9", "Cevap 10", "Çilek", "Şeker", ""]);
    expect(order({ field: "title", desc: true })).toEqual(["Şeker", "Çilek", "Cevap 10", "Cevap 9", ""]);
    expect(order({ field: "n", desc: true }, { field: "title" })).toEqual(["Cevap 9", "Cevap 10", "Çilek", "", "Şeker"]);
    // Seçenekler adıyla değil, listedeki sırasıyla.
    expect(order({ field: "s" }, { field: "n" })).toEqual(["", "Cevap 10", "Çilek", "Cevap 9", "Şeker"]);
    expect(order({ field: "yok" })).toEqual(["Çilek", "Cevap 10", "Cevap 9", "", "Şeker"]);
  });

  it("sütun altı hesapları", () => {
    const [n, s, , , c] = FIELDS;
    const sum = (field: Field | undefined, name: string) => summarize(rows(), field, name);
    expect(["count", "filled", "empty", "unique"].map((name) => sum(n, name))).toEqual([5, 4, 1, 3]);
    expect(["sum", "average", "median", "min", "max"].map((name) => sum(n, name))).toEqual([14.1, 3.525, 2, 0.1, 10]);
    expect([sum(c, "checked"), sum(c, "checkedPercent"), sum(s, "unique"), sum(undefined, "filled")]).toEqual([1, 20, 2, 4]);
    expect(summarize([], n, "average")).toBeUndefined();
  });
});

describe("değerler", () => {
  it("sayı iki dilin yazımıyla okunur", () => {
    const tr = { "1.234,5": 1234.5, "1.234": 1234, "12.5": 12.5, "1,5": 1.5, "%12": 12, "₺ 40": 40, "-3": -3, "1,234.5": 1234.5 };
    for (const [typed, value] of Object.entries(tr)) expect(parseNumber(typed, "tr"), typed).toBe(value);
    expect(parseNumber("1,234", "en")).toBe(1234);
    expect(parseNumber("1.234", "en")).toBe(1.234);
    for (const bad of ["", "abc", "1-2", "1.2.3", "--5"]) expect(parseNumber(bad, "tr"), bad).toBeUndefined();
    expect(formatNumber(1234.5, "tr", "grouped")).toBe("1.234,5");
    expect(formatNumber(12, "tr", "percent")).toBe("%12");
    expect(formatNumber(1234.5, "tr", "try").replace(/\s/g, "")).toMatch(/^₺1\.234,5/);
  });

  it("tarih yazısı", () => {
    const field: Field = { id: "d", name: "", type: "date" };
    expect(parseValue("24.12.2026", field, "tr", [])).toEqual({ start: "2026-12-24" });
    expect(parseValue("2026-12-24T09:30 → 2026-12-25", field, "tr", [])).toEqual({ start: "2026-12-24T09:30", end: "2026-12-25" });
    expect(parseValue("31.02.2026", field, "tr", [])).toBeUndefined();
    expect(dateLabel({ start: "2026-12-24", end: "2026-12-26" }, "tr", NOW)).toBe("Dün → Yarın");
    expect(dateLabel({ start: "2026-12-25T09:00", end: "2026-12-25T10:30" }, "tr", NOW)).toBe("Bugün 09:00 → 10:30");
  });

  it("bozuk kayıt ekranı çökertmez", () => {
    expect(readFields([null, 3, { id: "a" }, { id: "b", type: "select", options: "yok" }] as never)).toMatchObject([
      { id: "b", name: "", options: [] },
    ]);
    expect(readViews("?")).toEqual([]);
    expect(readViews([{ id: "v", type: "table", filters: [{}], sorts: 3 }])[0]).toMatchObject({ filters: [], sorts: [], match: "all" });
    const { row } = setUp([["a", { n: "beş", s: "silinmiş", d: { start: "2026-13-01" }, m: ["x", "yok"] } as never]]);
    expect(FIELDS.map((field) => valueOf(row("a"), field))).toEqual([undefined, undefined, ["x"], undefined, false, undefined]);
  });
});

describe("komutlar", () => {
  it("duruma çevrilen alan, bitti sayılan bir seçenekle gelir", () => {
    const { commands, id, row, fieldsNow } = setUp([["a", { t: "Bitti" }], ["b", { t: "Bekliyor" }]]);
    const states = [{ id: "o1", name: "Yapılacak", color: "gray" as const }, { id: "o2", name: "Bitti", color: "green" as const, done: true as const }];
    const names = () => fieldsNow().find((each) => each.id === "t")!.options!.map(({ name, done }) => (done ? `${name}*` : name));
    commands.changeType(id, "t", "status", "tr", states);
    expect(names()).toEqual(["Yapılacak", "Bitti*", "Bekliyor"]);
    expect((row("a").props as Record<string, unknown>).t).toBe("o2");
    commands.undo();
    commands.changeType(id, "t", "select", "tr");
    commands.changeType(id, "t", "status", "tr", states);
    expect(names()).toEqual(["Bitti*", "Bekliyor"]);
  });

  it("tür değişince değerler çevrilir, çevrilemeyen sayılır, tek adımda geri alınır", () => {
    const all = setUp([
      ["a", { t: "5,5" }],
      ["b", { t: "elma" }],
      ["c", {}],
    ]);
    const { commands, id, row, fieldsNow } = all;
    const field = (name: string) => fieldsNow().find((each) => each.id === name)!;
    expect(commands.changeType(id, "t", "number", "tr").lost).toBe(1);
    expect(valueOf(row("a"), field("t"))).toBe(5.5);
    commands.undo();
    expect(valueOf(row("b"), field("t"))).toBe("elma");
    commands.changeType(id, "t", "select", "tr");
    expect(field("t").options!.map(({ name }) => name)).toEqual(["5,5", "elma"]);
    commands.changeType(id, "t", "multi", "tr");
    expect(textOf(row("b"), field("t"), "tr")).toBe("elma");
    commands.changeType(id, "t", "text", "tr");
    expect([valueOf(row("b"), field("t")), field("t").options]).toEqual(["elma", undefined]);
  });

  it("satır ve veritabanı geri alınıp yinelenir", () => {
    const { commands, id, space, row, titles } = setUp([["a", { n: 1 }], ["b", {}]]);
    commands.setValue(row("a").id, "n", 2, 2);
    expect([titles(), row("a").props]).toEqual([["b", "a"], { n: 2 }]);
    commands.setValue(row("a").id, "n", undefined);
    expect(row("a").props).toEqual({});
    commands.undo();
    commands.undo();
    expect([titles(), row("a").props]).toEqual([["a", "b"], { n: 1 }]);
    commands.undo();
    commands.undo();
    commands.undo();
    expect(space.isLive(id)).toBe(false);
    commands.redo();
    expect(readFields(space.page(id)!.fields)).toHaveLength(FIELDS.length);
  });

  it("kilitli veritabanı değişmez", () => {
    const { commands, id, row } = setUp([["a", {}]]);
    commands.setLocked(id, true);
    for (const change of [
      () => commands.addRow(id),
      () => commands.setValue(row("a").id, "n", 1),
      () => commands.setFields(id, () => []),
      () => commands.changeType(id, "n", "text", "tr"),
    ]) {
      expect(change).toThrow("kilitli");
    }
  });
});
