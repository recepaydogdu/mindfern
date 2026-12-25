import { describe, expect, it, vi } from "vitest";
import { Boards } from "../src/board/board";
import type { Calendars } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { resolveFields, rowsOf } from "../src/database/compute";
import { type Field, newView, readFields, readViews, type Value } from "../src/database/model";
import { textOf } from "../src/database/values";
import { Documents } from "../src/editor/documents";
import { type Language, translate } from "../src/i18n";
import { Gate } from "../src/mcp/gate";
import type { Tools } from "../src/mcp/tool";
import { TOOLS } from "../src/mcp/tools";
import { Notes } from "../src/notes/notes";
import { Books } from "../src/sheet/book";
import { cellAt } from "../src/sheet/model";
import { readArea } from "../src/sheet/ref";
import { show } from "../src/sheet/value";
import { Workspace } from "../src/store/workspace";

function open(language: Language = "tr") {
  const space = new Workspace({ pages: [], settings: { access: { on: true, all: { create: "always", edit: "always", bulk: "always", trash: "always" } } } }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const books = new Books(space);
  const tools: Tools = {
    space,
    commands,
    books,
    documents: new Documents(space, language),
    boards: new Boards(space),
    notes: new Notes(space, async () => []),
    calendars: {} as Calendars,
    backend: {} as Tools["backend"],
    language,
    t: (key, values) => translate(language, key, values),
    newLook: () => ({}),
    shell: { open: () => {}, present: () => {}, control: () => false, save: async () => "", read: vi.fn(), bring: vi.fn(), measure: vi.fn(), pictures: vi.fn() },
  };
  const gate = new Gate(TOOLS, () => tools);
  let id = 0;
  const call = async (name: string, args: object) => {
    const { content, isError = false } = await gate.handle({ id: ++id, app: "a", client: "Deneme", name, args });
    const text = content.map((part) => (part.type === "text" ? part.text : "")).join("");
    return { text, isError };
  };
  /** Başarılı olması beklenen çağrı. */
  const run = async (name: string, args: object) => {
    const { text, isError } = await call(name, args);
    if (isError) throw new Error(text);
    return text;
  };
  const fail = async (name: string, args: object) => {
    const { text, isError } = await call(name, args);
    expect(isError, text).toBe(true);
    return text;
  };
  /** Geri alınacak son iş. */
  const undo = () => gate.undo(gate.work[0]!.id);
  const pages = () => structuredClone(space.livePages()).sort((a, b) => (a.id < b.id ? -1 : 1));
  const fields = (database: string) => readFields(space.page(database)!.fields);
  const row = (title: string) => space.livePages().find((page) => page.title === title)!;
  const read = (title: string, name: string) => {
    const page = row(title);
    return textOf(page, resolveFields(space, space.page(page.parent!)!, language).find((field) => field.name === name)!, language);
  };
  return { space, commands, books, gate, call, run, fail, undo, pages, fields, row, read, tools };
}

const STATUS: Field = { id: "s", name: "Durum", type: "status", options: [{ id: "todo", name: "Yapılacak", color: "gray" }, { id: "done", name: "Bitti", color: "green", done: true }] };
const FIELDS: Field[] = [
  STATUS,
  { id: "n", name: "Tutar", type: "number", format: "try" },
  { id: "d", name: "Gün", type: "date" },
  { id: "m", name: "Etiketler", type: "multi", options: [{ id: "ev", name: "Ev", color: "red" }, { id: "is", name: "İş", color: "blue" }] },
  { id: "c", name: "Onay", type: "check" },
  { id: "t", name: "Not", type: "text" },
  { id: "k", name: "No", type: "serial", next: 1 },
  { id: "f", name: "Dosya", type: "files" },
];

function filled(language: Language = "tr") {
  const base = open(language);
  const { commands } = base;
  const db = commands.createDatabase({ title: "İşler", fields: FIELDS, views: [newView("table")] });
  const add = (title: string, values: Record<string, Value> = {}) => commands.addRow(db, { title, values });
  const [bir, iki, uc] = [add("Bir", { s: "todo", n: 10, m: ["ev"] }), add("İki", { s: "done", n: 20, t: "eski" }), add("Üç")];
  const people = commands.createDatabase({ title: "Kişiler", fields: [{ id: "y", name: "Yaş", type: "number" }], views: [newView("table")] });
  const [ada, can] = [commands.addRow(people, { title: "Ada", values: { y: 30 } }), commands.addRow(people, { title: "Can", values: { y: 40 } })];
  commands.addRow(people, { title: "Can" });
  commands.addField(db, { id: "r", name: "Kişi", type: "relation", to: people });
  return { ...base, db, bir, iki, uc, people, ada, can };
}

/** İşi yapar, sonucu denetler, geri alır ve her şeyin eskisi gibi olduğuna bakar. */
async function roundTrip(base: ReturnType<typeof open>, name: string, args: object, look: (text: string) => void | Promise<void>) {
  const before = base.pages();
  const text = await base.run(name, args);
  await look(text);
  expect(await base.undo()).toBe(true);
  expect(base.pages()).toEqual(before);
}

describe("veritabanı okuma", () => {
  it("alanları, görünümleri ve satırları kimlikleriyle verir", async () => {
    const { run, db, bir, ada, people } = filled();
    await run("update_row", { row_id: bir, values: { Kişi: "Ada", Gün: "2026-12-25" } });
    const text = await run("read_database", { database_id: db });
    expect(text).toContain(`- "Durum" (status, id: s; options: "Yapılacak", "Bitti" [done])`);
    expect(text).toContain(`related database: "Kişiler" (id: ${people})`);
    expect(text).toContain('"No" (serial, id: k; read-only)');
    expect(text).toContain(JSON.stringify({ id: bir, title: "Bir", values: { Durum: "Yapılacak", Tutar: 10, Gün: "2026-12-25", Etiketler: ["Ev"], No: 1, Kişi: ["Ada"] } }));
    expect(ada).toBeTruthy();
  });
  it("süzer, sıralar ve sayfalar", async () => {
    const { run, fail, db } = filled();
    const titles = async (args: object) => [...(await run("read_database", { database_id: db, ...args })).matchAll(/"title":"([^"]*)"/g)].map(([, title]) => title);
    expect(await titles({ filters: [{ field: "durum", op: "is", value: "Bitti" }] })).toEqual(["İki"]);
    expect(await titles({ filters: [{ field: "Tutar", op: "gt", value: 5 }], sorts: [{ field: "Tutar", desc: true }] })).toEqual(["İki", "Bir"]);
    expect(await titles({ filters: [{ field: "title", op: "starts", value: "ü" }, { field: "Tutar", op: "is", value: 10 }], match: "any" })).toEqual(["Bir", "Üç"]);
    expect(await titles({ limit: 1, offset: 1 })).toEqual(["İki"]);
    expect(await run("read_database", { database_id: db, limit: 1 })).toContain("Read on with offset: 1");
    expect(await fail("read_database", { database_id: db, filters: [{ field: "Tutar", op: "contains", value: 1 }] })).toContain("Use one of: is, isNot, gt");
    expect(await fail("read_database", { database_id: db, view: "yok" })).toContain('Views: "Tablo"');
  });
  it("okunan değerler olduğu gibi geri yazılabilir", async () => {
    const { run, db, bir, iki, space } = filled();
    await run("update_row", { row_id: bir, values: { Gün: { start: "2026-12-25T10:00", end: "2026-12-25T11:00", repeat: { every: 2, unit: "week" }, remind: 10 }, Kişi: ["Ada"], Onay: true } });
    const line = (await run("read_database", { database_id: db })).split("\n").find((each) => each.includes('"title":"Bir"'))!;
    const { values } = JSON.parse(line) as { values: Record<string, unknown> };
    delete values.No;
    await run("update_row", { row_id: iki, values });
    const own = (id: string) => ({ ...(space.page(id)!.props as object), k: 0 });
    expect(own(iki)).toEqual({ ...own(bir), t: "eski" });
  });
});

describe("değerler", () => {
  it("türüne göre çevrilir ve null boşaltır", async () => {
    const base = filled();
    await roundTrip(base, "update_row", { row_id: base.bir, title: "Yeni", values: { DURUM: "bitti", n: "12.5", Gün: "2026-12-25 14:30", Etiketler: ["İş", "ev"], Onay: true, Not: "merhaba", Kişi: [base.ada] } }, () => {
      expect(base.space.page(base.bir)!.props).toEqual({ s: "done", n: 12.5, d: { start: "2026-12-25T14:30" }, m: ["is", "ev"], c: true, t: "merhaba", k: 1, r: [base.ada] });
      expect(base.space.page(base.bir)!.title).toBe("Yeni");
    });
    await roundTrip(base, "update_row", { row_id: base.bir, values: { Durum: null, Tutar: null, Etiketler: [] } }, () => expect(base.space.page(base.bir)!.props).toEqual({ k: 1 }));
  });
  it("yanlış değer ne yapılacağını söyler ve hiçbir şey değişmez", async () => {
    const { fail, bir, db, pages, can } = filled();
    const before = pages();
    const wrong = (values: object) => fail("update_row", { row_id: bir, values });
    expect(await wrong({ Yok: 1 })).toContain('Fields: "Durum", "Tutar"');
    expect(await wrong({ Durum: "Bekliyor" })).toContain('Known options: "Yapılacak", "Bitti"');
    expect(await wrong({ Tutar: "1.234,5" })).toContain("must be a number");
    expect(await wrong({ Gün: "2026-02-31" })).toContain("real local date");
    expect(await wrong({ Gün: "2026-12-25T10:00Z" })).toContain("time zone");
    expect(await wrong({ Gün: { start: "2026-12-25", end: "2026-12-24" } })).toContain("before its start");
    expect(await wrong({ Onay: "evet" })).toContain("true or false");
    expect(await wrong({ No: 5 })).toContain("cannot be set");
    expect(await wrong({ Dosya: [] })).toContain("Use add_image");
    expect(await wrong({ Kişi: "Can" })).toContain(can);
    expect(await wrong({ Kişi: "Veli" })).toContain("has no row");
    expect(await fail("update_row", { row_id: db, values: { Tutar: 1 } })).toContain("not a database row");
    expect(await fail("update_row", { row_id: bir })).toContain("Nothing to change");
    expect(pages()).toEqual(before);
  });
  it("olmayan seçenek yalnız izin verilince eklenir", async () => {
    const base = filled();
    await roundTrip(base, "update_row", { row_id: base.bir, values: { Etiketler: ["Yeni", "yeni", "Ev"] }, add_options: true }, () => {
      expect(base.read("Bir", "Etiketler")).toBe("Yeni, Ev");
      expect(base.fields(base.db).find(({ id }) => id === "m")!.options!.map(({ name }) => name)).toEqual(["Ev", "İş", "Yeni"]);
    });
  });
  it("karşı ilişki öbür veritabanına yazılır", async () => {
    const base = filled();
    await roundTrip(base, "update_row", { row_id: base.ada, values: { İşler: ["Bir", base.uc] } }, () => {
      expect(base.read("Bir", "Kişi")).toBe("Ada");
      expect(base.read("Üç", "Kişi")).toBe("Ada");
    });
  });
  it("düz yazılan tarih tekrarı korur; biten tekrarlı iş yenisini açar", async () => {
    const base = filled();
    await base.run("update_row", { row_id: base.bir, values: { Gün: { start: "2026-12-25", repeat: "week" } } });
    await base.run("update_row", { row_id: base.bir, values: { Gün: "2099-01-01" } });
    expect(base.space.page(base.bir)!.props).toMatchObject({ d: { start: "2099-01-01", repeat: { every: 1, unit: "week" } } });
    await roundTrip(base, "update_row", { row_id: base.bir, values: { Durum: "Bitti" } }, (text) => {
      expect(text).toContain("its next row was created");
      expect(rowsOf(base.space, base.db)).toHaveLength(4);
    });
  });
});

describe("kilit ve geri alma", () => {
  it("kilitli veritabanının satırları da değişmez", async () => {
    const { fail, commands, db, bir, iki, run, space } = filled();
    commands.setLocked(bir, true);
    expect(await fail("update_row", { row_id: bir, values: { Tutar: 1 } })).toContain("locked");
    expect(await run("update_rows", { database_id: db, filters: [], values: { Tutar: 1 } })).toContain("1 locked row was skipped");
    expect(space.page(bir)!.props).toMatchObject({ n: 10 });
    commands.setLocked(db, true);
    for (const [name, args] of [["update_row", { row_id: iki, values: { Tutar: 1 } }], ["add_row", { database_id: db, title: "x" }], ["add_property", { database_id: db, name: "x", type: "text" }], ["set_view", { database_id: db, action: "add", type: "list" }]] as const) {
      expect(await fail(name, args)).toContain("locked");
    }
  });
  it("sonradan değişen satır geri alınmaz", async () => {
    const { run, undo, commands, bir, space } = filled();
    await run("update_row", { row_id: bir, values: { Tutar: 99 } });
    commands.setValue(bir, "t", "elle yazıldı");
    expect(await undo()).toBe(false);
    expect(space.page(bir)!.props).toMatchObject({ n: 99, t: "elle yazıldı" });
  });
  it("arada başka satır eklense de eklenen satır geri alınır, sayı yinelenmez", async () => {
    const { run, undo, commands, db, space } = filled();
    await run("add_row", { database_id: db, title: "Dört" });
    commands.addRow(db, { title: "Beş" });
    expect(await undo()).toBe(true);
    expect(rowsOf(space, db).map(({ title }) => title)).toEqual(["Bir", "İki", "Üç", "Beş"]);
    expect(readFields(space.page(db)!.fields).find(({ id }) => id === "k")!.next).toBe(6);
  });
});

describe("satır ekleme", () => {
  it("add_row değerleri, yazıyı ve üst satırı koyar", async () => {
    const base = filled();
    await roundTrip(base, "add_row", { database_id: base.db, title: "Dört", values: { Durum: "Yapılacak", Onay: false, Kişi: "Ada" }, markdown: "# Merhaba", parent_row: base.bir }, async () => {
      const row = base.row("Dört");
      expect(row.props).toEqual({ s: "todo", r: [base.ada], k: 4, under: base.bir });
      expect(await base.space.content(row.id)).toMatchObject({ blocks: [{ type: "heading", content: [{ text: "Merhaba" }] }] });
    });
  });
  it("şablonun değerleri ve yazısı gelir, verilenler üste yazılır", async () => {
    const { run, fail, commands, db, space, row } = filled();
    const template = commands.addTemplate(db, "Haftalık");
    commands.setValues(template, { s: "todo", n: 5, c: true });
    space.putContent(template, { v: 1, blocks: [{ id: "b", type: "text", content: [{ text: "gövde" }] }] });
    const text = await run("add_row", { database_id: db, title: "Dört", template: "haftalık", values: { Tutar: 7, Durum: null, Onay: false } });
    expect(row("Dört").props).toEqual({ n: 7, k: 4 });
    expect(await space.content(row("Dört").id)).toMatchObject({ blocks: [{ content: [{ text: "gövde" }] }] });
    expect(text).toContain(row("Dört").id);
    expect(await fail("add_row", { database_id: db, title: "x", template: "yok" })).toContain('Templates: "Haftalık"');
    expect(await fail("add_row", { database_id: db, title: "x", template: "Haftalık", markdown: "a" })).toContain("not both");
  });
  it("add_rows 500 satırı karşı ilişkisiyle ekler ve hepsini geri alır", async () => {
    const base = filled();
    const rows = Array.from({ length: 500 }, (_, i) => ({ title: `Kişi ${i}`, values: { Yaş: i, İşler: ["Bir"] } }));
    await roundTrip(base, "add_rows", { database_id: base.people, rows }, (text) => {
      expect(rowsOf(base.space, base.people)).toHaveLength(503);
      expect(text).toContain(base.row("Kişi 499").id);
      expect((base.space.page(base.bir)!.props as Record<string, string[]>).r).toHaveLength(500);
    });
    expect(await base.fail("add_rows", { database_id: base.people, rows: [...rows, { title: "fazla" }] })).toContain("at most 500");
    expect(await base.fail("add_rows", { database_id: base.db, rows: [{ title: "a" }, { title: "b", values: { Tutar: "çok" } }] })).toContain("rows[1]");
    expect(rowsOf(base.space, base.db)).toHaveLength(3);
  });
});

describe("toplu değiştirme", () => {
  it("update_rows süzgece ya da kimliklere göre yazar", async () => {
    const base = filled();
    const { db, bir, uc, read, fail } = base;
    await roundTrip(base, "update_rows", { database_id: db, filters: [{ field: "Durum", op: "isNot", value: "Bitti" }], values: { Durum: "Bitti", Tutar: 1 } }, (text) => {
      expect(text).toContain("Changed 2 rows");
      expect([read("Bir", "Durum"), read("Üç", "Durum")]).toEqual(["Bitti", "Bitti"]);
    });
    await roundTrip(base, "update_rows", { database_id: db, row_ids: [bir, uc, bir], values: { Not: "x" } }, (text) => expect(text).toContain("Changed 2 rows"));
    expect(await fail("update_rows", { database_id: db, values: { Not: "x" } })).toContain("either row_ids or filters");
    expect(await fail("update_rows", { database_id: db, row_ids: [base.ada], values: { Not: "x" } })).toContain("not a row of");
    expect(await fail("update_rows", { database_id: db, filters: [{ field: "Tutar", op: "gt", value: 1000 }], values: { Not: "x" } })).toContain("No row matches");
  });
  it("edit_rows her satıra kendi değerini yazar", async () => {
    const base = filled();
    await roundTrip(base, "edit_rows", { database_id: base.db, rows: [{ row_id: base.bir, title: "A" }, { row_id: base.iki, values: { Tutar: 3 } }] }, () => {
      expect(base.space.page(base.bir)!.title).toBe("A");
      expect(base.space.page(base.iki)!.props).toMatchObject({ n: 3 });
    });
    expect(await base.fail("edit_rows", { database_id: base.db, rows: [{ row_id: base.bir, title: "A" }, { row_id: base.bir, title: "B" }] })).toContain("rows[1]");
  });
  it("fill_column sabit ya da liste doldurur", async () => {
    const base = filled();
    const { db, read, fail } = base;
    await roundTrip(base, "fill_column", { database_id: db, property: "Not", value: "yeni", only_empty: true }, () => expect(["Bir", "İki", "Üç"].map((title) => read(title, "Not"))).toEqual(["yeni", "eski", "yeni"]));
    await roundTrip(base, "fill_column", { database_id: db, property: "Tutar", values: [1, null, 3] }, () => expect(["Bir", "İki", "Üç"].map((title) => read(title, "Tutar"))).toEqual(["₺1", "", "₺3"]));
    expect(await fail("fill_column", { database_id: db, property: "Tutar", values: [1] })).toContain("there are 3 rows");
    expect(await fail("fill_column", { database_id: db, property: "Tutar" })).toContain("either value");
  });
  it("200 adımı aşan iş de eksiksiz geri alınır", async () => {
    const base = filled();
    base.commands.addRows(base.db, Array.from({ length: 450 }, (_, i) => ({ title: `s${i}`, values: { s: "todo" } })));
    await roundTrip(base, "fill_column", { database_id: base.db, property: "Durum", value: "Bitti" }, () => expect(base.read("s0", "Durum") + base.read("s449", "Durum")).toBe("BittiBitti"));
  });
});

describe("veritabanı kurma", () => {
  it("alanları, görünümleri ve satırlarıyla kurulur; geri alınca karşı alan da gider", async () => {
    const base = filled();
    await roundTrip(
      base,
      "create_database",
      {
        title: "Siparişler",
        fields: [
          { name: "Aşama", type: "status", options: ["Yeni", { name: "Yolda", color: "amber" }, "Geldi"] },
          { name: "Fiyat", type: "number", format: "try" },
          { name: "Adet", type: "number" },
          { name: "Gün", type: "date" },
          { name: "Alan", type: "relation", related_database: base.people },
          { name: "Üstü", type: "relation", related_database: "self" },
          { name: "Yaşlar", type: "rollup", relation: "Alan", target: "Yaş", how: "sum" },
          { name: "Toplam", type: "formula", formula: "[fiyat] * [Adet] * 1.5" },
          { name: "Sıra", type: "serial", prefix: "S" },
        ],
        rows: [{ title: "Kalem", values: { Aşama: "Geldi", Fiyat: 10, Adet: 2, Alan: ["Ada"] } }, { title: "Defter" }],
      },
      (text) => {
        const { read, space, row, people, fields } = base;
        expect([read("Kalem", "Toplam"), read("Kalem", "Yaşlar"), read("Kalem", "Sıra"), read("Defter", "Sıra")]).toEqual(["30", "30", "S-1", "S-2"]);
        const id = row("Siparişler").id;
        expect(readViews(space.page(id)!.views).map(({ type }) => type)).toEqual(["table", "board", "calendar"]);
        expect(fields(id)[0]!.options!.map(({ done }) => !!done)).toEqual([false, false, true]);
        expect(fields(people).map(({ name }) => name)).toContain("Siparişler");
        expect(text).toContain(row("Kalem").id);
        expect(text).not.toContain("BROKEN");
      },
    );
  });
  it("alan verilmezse durum, tarih ve etiketle başlar", async () => {
    const base = open("en");
    const text = await base.run("create_database", { title: "Tasks", rows: [{ title: "A", values: { Status: "Done", Tags: ["x"] } }], add_options: true });
    expect(text).toContain('"Status" (status');
    expect(base.read("A", "Tags")).toBe("x");
  });
  it("yanlış tanım hiçbir şey bırakmaz", async () => {
    const { fail, pages, people } = filled();
    const before = pages();
    const wrong = (...fields: object[]) => fail("create_database", { title: "X", fields });
    expect(await wrong({ name: "A", type: "text" }, { name: "a", type: "text" })).toContain("fields[1]: There is already a field");
    expect(await wrong({ name: "A", type: "relation" })).toContain("related_database");
    expect(await wrong({ name: "A", type: "rollup" })).toContain("needs relation");
    expect(await wrong({ name: "A", type: "formula", formula: "[Yok] + 1" })).toContain("no field [Yok]");
    expect(await wrong({ name: "A", type: "formula", formula: "topla(1)" })).toContain("not a function");
    expect(await wrong({ name: "A", type: "text", options: ["x"] })).toContain("only for select");
    expect(await wrong({ name: "R", type: "relation", related_database: people }, { name: "A", type: "rollup", relation: "R", how: "sum" })).toContain("number field");
    expect(await fail("create_database", { title: "X", parent_id: people })).toContain("Use add_row");
    expect(pages()).toEqual(before);
  });
});

describe("alanlar", () => {
  it("ekleme, değiştirme ve silme geri alınır", async () => {
    const base = filled();
    const { db, people, fields, read } = base;
    const named = (name: string) => fields(db).find((field) => field.name === name);
    await roundTrip(base, "add_property", { database_id: db, name: "İki katı", type: "formula", formula: 'if([Tutar] > 15, "çok", "az")' }, () => expect([read("Bir", "İki katı"), read("İki", "İki katı")]).toEqual(["az", "çok"]));
    await roundTrip(base, "add_property", { database_id: db, name: "Öbür", type: "relation", related_database: people }, () => expect(fields(people)).toHaveLength(3));
    await roundTrip(base, "change_property", { database_id: db, property: "tutar", name: "Fiyat", format: "usd" }, () => expect(named("Fiyat")).toMatchObject({ id: "n", format: "usd" }));
    await roundTrip(base, "remove_property", { database_id: db, property: "Kişi" }, () => {
      expect(named("Kişi")).toBeUndefined();
      expect(fields(people)).toHaveLength(1);
    });
    expect(await base.fail("change_property", { database_id: db, property: "Tutar" })).toContain("Nothing to change");
    expect(await base.fail("change_property", { database_id: db, property: "Tutar", type: "formula" })).toContain("add_property");
    expect(await base.fail("change_property", { database_id: db, property: "Tutar", name: "durum" })).toContain("already a field");
  });
  it("tür değişince çevrilemeyen değer sayılır", async () => {
    const base = filled();
    await base.run("update_row", { row_id: base.bir, values: { Not: "42" } });
    await roundTrip(base, "change_property", { database_id: base.db, property: "Not", type: "number" }, (text) => {
      expect(text).toContain("1 value could not be converted");
      expect(base.read("Bir", "Not")).toBe("42");
    });
    await roundTrip(base, "change_property", { database_id: base.db, property: "Not", type: "select", options: ["Yeni"] }, () => expect(base.fields(base.db).find(({ id }) => id === "t")!.options!.map(({ name }) => name)).toEqual(["Yeni", "42", "eski"]));
  });
  it("seçenekler yeniden adlandırılır, silinen kullananlardan gider", async () => {
    const base = filled();
    await roundTrip(base, "change_property", { database_id: base.db, property: "Durum", options: ["Sırada", { name: "Tamam", was: "Bitti" }] }, (text) => {
      expect(base.read("İki", "Durum")).toBe("Tamam");
      expect(base.read("Bir", "Durum")).toBe("");
      expect(text).toContain("1 row used a removed option");
    });
    expect(await base.fail("change_property", { database_id: base.db, property: "Durum", options: [{ name: "A", was: "Yok" }] })).toContain("does not exist");
  });
  it("kendine dönen formül yazılmaz", async () => {
    const { run, fail, db, pages } = filled();
    await run("add_property", { database_id: db, name: "A", type: "formula", formula: "[Tutar] + 1" });
    await run("add_property", { database_id: db, name: "B", type: "formula", formula: "[A] + 1" });
    const before = pages();
    expect(await fail("change_property", { database_id: db, property: "A", formula: "[B] + 1" })).toContain("depends on itself");
    expect(pages()).toEqual(before);
  });
});

describe("görünümler", () => {
  it("eklenir, değişir ve silinir", async () => {
    const base = filled();
    const views = () => readViews(base.space.page(base.db)!.views);
    await roundTrip(base, "set_view", { database_id: base.db, action: "add", type: "board", name: "Pano", filters: [{ field: "Etiketler", op: "contains", value: "ev" }], sorts: [{ field: "Tutar", desc: true }], hidden: ["Not"], split: "Etiketler" }, () => {
      const added = views()[1]!;
      expect(added).toMatchObject({ type: "board", name: "Pano", by: "s", split: "m", hidden: ["t"], sorts: [{ field: "n", desc: true }], filters: [{ field: "m", op: "contains", value: ["ev"] }] });
    });
    await roundTrip(base, "set_view", { database_id: base.db, action: "change", view: "tablo", group: "Durum", sums: { Tutar: "sum" } }, () => expect(views()[0]).toMatchObject({ group: "s", sums: { n: "sum" } }));
    await roundTrip(base, "set_view", { database_id: base.db, action: "change", view: "Tablo", type: "chart", measure: "sum", of: "Tutar", by: "Durum" }, () => expect(views()[0]).toMatchObject({ type: "chart", by: "s", of: "n", measure: "sum" }));
    await roundTrip(base, "set_view", { database_id: base.db, action: "remove", view: "Tablo" }, () => expect(views()).toEqual([]));
    expect(await base.fail("set_view", { database_id: base.db, action: "add", type: "calendar", by: "Tutar" })).toContain('Fields: "Gün"');
    expect(await base.fail("set_view", { database_id: base.people, action: "add", type: "board" })).toContain("status, select, multi, person or check");
    expect(await base.fail("set_view", { database_id: base.db, action: "add" })).toContain("needs type");
    expect(await base.fail("set_view", { database_id: base.db, action: "change", view: "Tablo", sums: { Not: "sum" } })).toContain("count");
  });
});

describe("onay kartı", () => {
  it("kullanıcının dilinde ne yazılacağını gösterir ve uzunsa kısalır", async () => {
    const { gate, space, db, bir } = filled();
    space.putSetting("access", { on: true });
    const ask = async (name: string, args: object) => {
      const before = gate.asked.length;
      void gate.handle({ id: 1, app: "a", client: "D", name, args });
      await vi.waitFor(() => expect(gate.asked).toHaveLength(before + 1));
    };
    await ask("update_row", { row_id: bir, values: { Tutar: 1500, Durum: "Bitti" } });
    expect(gate.asked.at(-1)!.about).toEqual({ title: "“İşler” veritabanında satır değiştirme: Bir", detail: "Tutar: ₺10 → ₺1.500\nDurum: Yapılacak → Bitti" });
    await ask("add_rows", { database_id: db, rows: Array.from({ length: 30 }, (_, i) => ({ title: `s${i}`, values: { Etiketler: ["Yeni"] } })), add_options: true });
    const lines = gate.asked.at(-1)!.about.detail!.split("\n");
    expect(lines).toHaveLength(21);
    expect([lines[0], lines[20]]).toEqual(["s0 · Etiketler: Yeni", "… ve 10 satır daha"]);
    await ask("create_database", { title: "Y", fields: [{ name: "A", type: "relation", related_database: "self" }, { name: "B", type: "number" }, { name: "C", type: "formula", formula: "[B]*2" }], rows: [{ title: "z", values: { B: 2 } }] });
    expect(gate.asked.at(-1)!.about.detail).toContain("C: Formül ([B]*2)");
    expect(gate.asked).toHaveLength(3);
    // Olmayacak bir iş için sorulmaz.
    expect((await gate.handle({ id: 2, app: "a", client: "D", name: "remove_property", args: { database_id: db, property: "yok" } })).isError).toBe(true);
    expect(gate.asked).toHaveLength(3);
  });
});

describe("hesap tablosu", () => {
  const at = (name: string) => { const { top, left } = readArea(name)!; return [top, left] as const; };
  async function made(language: Language = "tr") {
    const base = open(language);
    const text = await base.run("create_sheet", {
      title: "Bütçe",
      tabs: [
        { name: "Aylar", header: true, rows: [["Ay", "Tutar", "Gün"], ["Ocak", 1234.5, "2026-12-25"], ["Şubat", "₺20", null], ["Toplam", "=SUM(B2:B3, 1.5)", '=IF(B2>1000.5, "çok", "az")']] },
        { rows: [["=Aylar!B2*2"]] },
      ],
    });
    const id = base.row("Bütçe").id;
    const book = () => base.books.get(id);
    const seen = async (name: string, tab = 0) => {
      const opened = await book();
      const sheet = opened.sheets[tab]!;
      const calc = opened.calc(language);
      return show(calc.value(sheet, ...at(name)), calc.format(sheet, ...at(name)), language);
    };
    const edit = (...edits: object[]) => base.run("edit_sheet", { page_id: id, edits });
    const wrong = (...edits: object[]) => base.fail("edit_sheet", { page_id: id, edits });
    return { ...base, text, id, book, seen, edit, wrong };
  }

  it.each(["tr", "en"] as const)("İngilizce yazılan formül %s dilinde aynı sonucu verir", async (language) => {
    const { seen, run, id, text, edit, book } = await made(language);
    expect(text).not.toContain("error");
    expect(await seen("C4")).toBe("çok");
    expect(await seen("A1", 1)).toBe("2469");
    const { sheets } = await book();
    const calc = (await book()).calc(language);
    expect(calc.value(sheets[0]!, ...at("B4"))).toBe(1256);
    const shown = await run("read_sheet", { page_id: id });
    expect(shown).toContain("C2: ");
    expect(shown).toContain("(2026-12-25)");
    expect(shown).toContain("B4: 1256 [=SUM(B2:B3, 1.5)]");
    expect(shown).toContain('"Aylar" (A1:C4, first row stays in place)');
    // Yazıyla verilen sayılar da dile göre değişmez.
    await edit({ op: "set", range: "E1", values: [["1.234", "1,234.5", "20%", "'5", "007"]] });
    const now = (await book()).sheets[0]!;
    expect(["E1", "F1", "G1", "H1", "I1"].map((name) => cellAt(now, ...at(name))!.v)).toEqual([1.234, 1234.5, 0.2, "5", "007"]);
  });

  it("işler sırayla, tek adımda yapılır ve geri alınır", async () => {
    const { edit, seen, book, undo, space, id } = await made();
    const before = structuredClone(await space.content(id));
    await edit(
      { op: "insert_rows", at: "2", count: 2 },
      { op: "set", range: "A2:B3", values: [["Mart", 1], ["Nisan", 2]] },
      { op: "set", range: "D2:D5", value: "=B2*10" },
      { op: "format", range: "B2:B5", number_format: "two", bold: true, fill: "green" },
      { op: "delete_columns", at: "C" },
      { op: "rename_tab", tab: "aylar", name: "Yıl 1" },
      { op: "add_tab", name: "Boş" },
      { op: "column_width", at: "A", width: 200 },
      { op: "freeze", on: false },
    );
    const { sheets } = await book();
    expect(sheets.map(({ name }) => name)).toEqual(["Yıl 1", "Tablo 1", "Boş"]);
    expect(cellAt(sheets[0]!, ...at("C5"))!.f).toBe("=B5*10");
    expect(cellAt(sheets[0]!, ...at("B2"))!.s).toEqual({ n: "two", b: true, fill: "green" });
    expect(cellAt(sheets[1]!, 0, 0)!.f).toBe("='Yıl 1'!B4*2");
    expect(await seen("A1", 1)).toBe("2469");
    expect(sheets[0]).toMatchObject({ frozen: false, widths: { 0: 200 } });
    expect(await undo()).toBe(true);
    expect(await space.content(id)).toEqual(before);
    // Aynı iş bir de ⌘Z ile geri alınır.
    await edit({ op: "set", range: "A1", value: "x" });
    (await book()).undo();
    expect(await seen("A1")).toBe("Ay");
  });

  it("doldurur, sıralar, boşaltır", async () => {
    const { edit, seen } = await made();
    await edit({ op: "set", range: "E1", values: [[1], [2]] }, { op: "fill", range: "E1:E2", to: "E1:E4" }, { op: "sort", range: "A2:B3", by: "B" }, { op: "clear", range: "C2" });
    expect([await seen("E4"), await seen("A2"), await seen("C2")]).toEqual(["4", "Şubat", ""]);
  });

  it("sonradan değişen tablo geri alınmaz", async () => {
    const { edit, undo, book, seen } = await made();
    await edit({ op: "set", range: "A1", value: "x" });
    (await book()).edit((sheet) => ({ ...sheet, frozen: false }));
    expect(await undo()).toBe(false);
    expect(await seen("A1")).toBe("x");
  });

  it("yanlış iş hiçbir şeyi değiştirmez", async () => {
    const { wrong, book, id, fail, commands, edit } = await made();
    const before = (await book()).sheets;
    expect(await wrong({ op: "set", range: "A1", value: 1 }, { op: "set", range: "A1", value: "=TOPLAMA(1)" })).toContain("edits[1]: A1: There is no function TOPLAMA");
    expect(await wrong({ op: "set", range: "A1", value: "=1+*2" })).toContain("cannot be read");
    expect(await wrong({ op: "set", range: "A1:B2", values: [[1]] })).toContain("2 rows of 2 cells");
    expect(await wrong({ op: "set", range: "ZZZ1", value: 1 })).toContain("range must be");
    expect(await wrong({ op: "clear", range: "A1", tab: "yok" })).toContain('Tabs: "Aylar"');
    expect(await wrong({ op: "delete_rows", at: "90", count: 50 })).toContain("only 100 rows");
    expect(await wrong({ op: "add_tab", name: "aylar" })).toContain("already a tab");
    expect((await book()).sheets).toBe(before);
    expect(await edit({ op: "set", range: "H1", value: "=1/0" })).toContain("H1 #DIV/0!");
    commands.setLocked(id, true);
    expect(await wrong({ op: "clear", range: "A1" })).toContain("locked");
    expect(await fail("read_sheet", { page_id: commands.createPage({ title: "Yazı" }) })).toContain("not a spreadsheet");
  });

  it("uzun tablo parça parça okunur", async () => {
    const { run, row } = open();
    await run("create_sheet", { title: "Uzun", tabs: [{ rows: Array.from({ length: 2000 }, (_, i) => [`satır ${i} ${"a".repeat(40)}`]) }] });
    const page_id = row("Uzun").id;
    let range: string | undefined;
    let count = 0;
    for (let i = 0; i < 10; i++) {
      const text = await run("read_sheet", { page_id, ...(range && { range }) });
      count += text.match(/satır \d+ a/g)!.length;
      range = /with range: (\S+)\)/.exec(text)?.[1];
      if (!range) break;
    }
    expect(count).toBe(2000);
  });

  it("geri alınca sayfa gider", async () => {
    const base = open();
    await roundTrip(base, "create_sheet", { title: "S" }, () => expect(base.row("S").kind).toBe("sheet"));
  });
});
