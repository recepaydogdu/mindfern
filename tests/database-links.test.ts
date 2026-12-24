import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { resolveFields } from "../src/database/compute";
import { type Field, newView, readFields, type Value, valueOf } from "../src/database/model";
import { branches, groupRows, selectRows } from "../src/database/query";
import { nextDate } from "../src/database/repeat";
import { parseCsv, readSheet, toCsv, toXlsx } from "../src/database/sheet";
import { textOf } from "../src/database/values";
import type { Json, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const STATUS: Field = {
  id: "s",
  name: "Durum",
  type: "status",
  options: [
    { id: "todo", name: "Yapılacak", color: "gray" },
    { id: "done", name: "Bitti", color: "green", done: true },
  ],
};

function open() {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const make = (title: string, fields: Field[] = []) => commands.createDatabase({ title, fields, views: [newView("table")] });
  const fields = (id: string) => resolveFields(space, space.page(id)!, "tr");
  const field = (id: string, name: string) => fields(id).find((each) => each.name === name)!;
  const row = (title: string) => space.livePages().find((page) => page.title === title)!;
  const value = (title: string, name: string) => valueOf(row(title), field(row(title).parent!, name));
  const names = (title: string, name: string) => textOf(row(title), field(row(title).parent!, name), "tr");
  return { space, commands, make, fields, field, row, value, names };
}

/** Görevler → Projeler ilişkisi, projelerde özetleriyle. */
function linked() {
  const base = open();
  const { commands, make } = base;
  const projects = make("Projeler", [{ id: "b", name: "Bütçe", type: "number" }]);
  const tasks = make("Görevler", [STATUS, { id: "h", name: "Saat", type: "number" }, { id: "d", name: "Gün", type: "date" }]);
  commands.addField(tasks, { id: "r", name: "Proje", type: "relation", to: projects });
  const ev = commands.addRow(projects, { title: "Ev", values: { b: 100 } });
  const okul = commands.addRow(projects, { title: "Okul", values: { b: 50 } });
  commands.addRow(tasks, { title: "Boya", values: { r: [ev], h: 3, s: "done", d: { start: "2026-12-20" } } });
  commands.addRow(tasks, { title: "Çivi", values: { r: [ev], h: 1.5, s: "todo", d: { start: "2026-12-25", end: "2026-12-28" } } });
  commands.addRow(tasks, { title: "Ödev", values: { r: [okul, ev] } });
  const back = readFields(base.space.page(projects)!.fields).find(({ type }) => type === "relation")!;
  const roll = (name: string, how: Field["how"], target?: string) => commands.addField(projects, { id: name, name, type: "rollup", relation: back.id, how, target });
  return { ...base, projects, tasks, ev, okul, back, roll };
}

describe("ilişki", () => {
  it("iki yönde de görünür ve iki yönden de değişir", () => {
    const { commands, names, okul, back, row, space } = linked();
    expect(names("Ev", "Görevler")).toBe("Boya, Çivi, Ödev");
    expect(names("Ödev", "Proje")).toBe("Okul, Ev");
    commands.setValue(okul, back.id, [row("Boya").id]);
    expect(names("Boya", "Proje")).toBe("Ev, Okul");
    expect(names("Ödev", "Proje")).toBe("Ev");
    commands.undo();
    expect(names("Okul", "Görevler")).toBe("Ödev");
    // Çöpteki satır bağlarda görünmez, geri gelince bağı da gelir.
    commands.trashPage(row("Boya").id);
    expect(names("Ev", "Görevler")).toBe("Çivi, Ödev");
    commands.undo();
    expect(names("Ev", "Görevler")).toBe("Boya, Çivi, Ödev");
    expect(space.version).toBeGreaterThan(0);
  });

  it("silinince karşılığı da gider ve tek adımda geri gelir", () => {
    const { commands, tasks, projects, fields, names } = linked();
    commands.removeField(tasks, "r");
    expect(fields(projects).map(({ name }) => name)).toEqual(["Bütçe"]);
    commands.undo();
    expect(names("Ev", "Görevler")).toBe("Boya, Çivi, Ödev");
  });

  it("hedefi çöpteyse hata gösterir, değerleri korur", () => {
    const { commands, projects, field, tasks, names } = linked();
    commands.trashPage(projects);
    expect(field(tasks, "Proje").error?.problem).toBe("relation");
    commands.undo();
    expect(names("Çivi", "Proje")).toBe("Ev");
  });

  it("kendi veritabanına bağlanabilir ve kopyada kopyaları gösterir", async () => {
    const { commands, make, names, space, fields } = open();
    const id = make("Kişiler");
    commands.addField(id, { id: "k", name: "Arkadaşı", type: "relation", to: id });
    const a = commands.addRow(id, { title: "Ayşe" });
    const b = commands.addRow(id, { title: "Can", values: { k: [a] } });
    expect(names("Ayşe", "Arkadaşı ↩")).toBe("Can");
    const copy = await commands.duplicatePage(id, (title) => `${title} 2`);
    const [ayse, can] = space.children(copy);
    expect((can!.props as Record<string, Json>).k).toEqual([ayse!.id]);
    expect(can!.id).not.toBe(b);
    expect(textOf(ayse!, fields(copy)[1]!, "tr")).toBe("Can");
  });
});

describe("özet ve formül", () => {
  it("bağlı satırlardan hesaplar", () => {
    const { roll, value } = linked();
    roll("saat", "sum", "h");
    roll("ortalama", "average", "h");
    roll("kaç", "count");
    roll("biten", "percent");
    roll("ilk", "min", "d");
    roll("son", "max", "d");
    roll("durumlar", "show", "s");
    expect(value("Ev", "saat")).toBe(4.5);
    expect(value("Ev", "ortalama")).toBe(2.25);
    expect(value("Ev", "kaç")).toBe(3);
    expect(value("Ev", "biten")).toBe(33);
    expect(value("Ev", "ilk")).toEqual({ start: "2026-12-20" });
    expect(value("Ev", "son")).toEqual({ start: "2026-12-28" });
    expect(value("Ev", "durumlar")).toBe("Bitti, Yapılacak");
    expect(value("Okul", "saat")).toBeUndefined();
  });

  it("formül başka formülü ve özeti okur; süzgeç ve sıralama sonucu kullanır", () => {
    const { roll, commands, projects, value, field, fields, space } = linked();
    roll("saat", "sum", "h");
    commands.addField(projects, { id: "f1", name: "Kalan", type: "formula", formula: "[#b] - [#saat] * 10" });
    commands.addField(projects, { id: "f2", name: "Özet", type: "formula", formula: '[Ad] + ": " + if(empty([#f1]), "?", [#f1])' });
    expect(value("Ev", "Kalan")).toBe(55);
    expect(value("Ev", "Özet")).toBe("Ev: 55");
    expect(value("Okul", "Özet")).toBe("Okul: ?");
    expect(field(projects, "Kalan")).toMatchObject({ type: "number", origin: "formula" });
    const context = { fields: fields(projects), language: "tr", now: new Date() };
    const found = selectRows(space.children(projects), { ...newView("table"), filters: [{ id: "1", field: "f1", op: "gt", value: 50 }] }, context);
    expect(found.map(({ title }) => title)).toEqual(["Ev"]);
  });

  it("döngüyü ve bozuk formülü hata olarak gösterir", () => {
    const { commands, make, field } = open();
    const id = make("D");
    commands.addField(id, { id: "x", name: "X", type: "formula", formula: "[#y] + 1" });
    expect(field(id, "X").error).toMatchObject({ problem: "field" });
    commands.addField(id, { id: "y", name: "Y", type: "formula", formula: "[#x] + 1" });
    expect(field(id, "X").error?.problem).toBe("cycle");
    expect(field(id, "Y").error?.problem).toBe("cycle");
    commands.addField(id, { id: "z", name: "Z", type: "formula", formula: "1 +" });
    expect(field(id, "Z").error).toMatchObject({ problem: "incomplete", at: 3 });
    commands.addRow(id, { title: "a" });
    expect(field(id, "Z").compute!({} as Page)).toBeUndefined();
  });

  it("formül alanı yazıya çevrilince sonuçları kalır", () => {
    const { commands, make, value } = open();
    const id = make("D", [{ id: "n", name: "Sayı", type: "number" }]);
    commands.addField(id, { id: "f", name: "İki katı", type: "formula", formula: "[#n] * 2" });
    commands.addRow(id, { title: "a", values: { n: 2.5 } });
    commands.changeType(id, "f", "text", "tr");
    expect(value("a", "İki katı")).toBe("5");
  });
});

describe("kimlik, şablon, alt görev", () => {
  it("kimlik artar, silinen sayı yeniden verilmez", async () => {
    const { commands, make, names, row, space } = open();
    const id = make("D");
    commands.addRow(id, { title: "a" });
    commands.addField(id, { id: "k", name: "No", type: "serial", prefix: "İŞ" });
    commands.addRow(id, { title: "b" });
    expect(names("a", "No")).toBe("İŞ-1");
    expect(names("b", "No")).toBe("İŞ-2");
    commands.trashPage(row("b").id);
    commands.addRow(id, { title: "c" });
    expect(names("c", "No")).toBe("İŞ-3");
    await commands.duplicatePage(row("a").id, () => "a2");
    expect(names("a2", "No")).toBe("İŞ-4");
    commands.addRows(id, [{ title: "x", values: {} }, { title: "y", values: {} }]);
    expect(names("y", "No")).toBe("İŞ-6");
    expect(space.children(id).map(({ title }) => title)).toEqual(["a", "a2", "c", "x", "y"]);
  });

  it("şablondan gelen satır değerleri ve yazıyı alır; şablon satır sayılmaz", async () => {
    const { commands, make, space, value } = open();
    const id = make("D", [STATUS]);
    const template = commands.addTemplate(id, "Toplantı");
    commands.setValue(template, "s", "todo");
    space.putContent(template, { format: 1, blocks: [{ id: "1", type: "text", content: [{ text: "Gündem" }] }] } as Json);
    const row = commands.addRow(id, { template, title: "Pazartesi" });
    await Promise.resolve();
    await Promise.resolve();
    expect(value("Pazartesi", "Durum")).toBe("todo");
    expect(JSON.stringify(await space.content(row))).toContain("Gündem");
    expect(space.page(row)!.template).toBe(false);
    const shown = selectRows(space.children(id), newView("table"), { fields: [], language: "tr", now: new Date() });
    expect(shown.map(({ title }) => title)).toEqual(["Pazartesi"]);
  });

  it("alt görevler üstünün altına dizilir ve ilerlemeyi gösterir", () => {
    const { commands, make, space, row, fields } = open();
    const id = make("D", [STATUS]);
    const top = commands.addRow(id, { title: "Taşınma" });
    commands.addRow(id, { title: "Başka" });
    commands.addRow(id, { title: "Koli", under: top, values: { s: "done" } });
    commands.addRow(id, { title: "Bant", under: row("Koli").id });
    commands.addRow(id, { title: "Kamyon", under: top });
    const list = (folded: string[] = [], rows = space.children(id)) =>
      branches(rows, space.children(id), fields(id), new Set(folded)).map(({ row, depth, under }) => `${"-".repeat(depth)}${row.title}${under ? ` ${under.done}/${under.all}` : ""}`);
    expect(list()).toEqual(["Taşınma 1/2", "-Koli 0/1", "--Bant", "-Kamyon", "Başka"]);
    expect(list([top])).toEqual(["Taşınma 1/2", "Başka"]);
    // Süzgeç üstü gizlerse alt görev kaybolmaz.
    expect(list([], [row("Kamyon")])).toEqual(["Kamyon"]);
    commands.detachRow(row("Kamyon").id);
    expect(list()).toContain("Kamyon");
  });
});

describe("tekrar", () => {
  const next = (start: string, every: number, unit: "day" | "week" | "month" | "year", today: string, end?: string) => {
    const { repeat: _, ...value } = nextDate({ start, ...(end && { end }) }, { every, unit }, new Date(`${today}T12:00:00`));
    return value;
  };
  it("sonraki günü bulur; geç bitirilen iş geçmişe düşmez", () => {
    expect(next("2026-12-25", 1, "day", "2026-12-25")).toEqual({ start: "2026-12-26" });
    expect(next("2026-12-01", 1, "week", "2026-12-25")).toEqual({ start: "2026-12-29" });
    expect(next("2026-01-31", 1, "month", "2026-01-31")).toEqual({ start: "2026-02-28" });
    expect(next("2026-01-31", 1, "month", "2026-03-15")).toEqual({ start: "2026-03-31" });
    expect(next("2028-02-29", 1, "year", "2028-03-01")).toEqual({ start: "2029-02-28" });
    expect(next("2026-12-24T09:00", 2, "week", "2026-12-25", "2026-12-26T10:00")).toEqual({ start: "2027-01-07T09:00", end: "2027-01-09T10:00" });
  });

  it("iş bitince sonraki oluşur; kutular sıfırlanır, ikinci kez oluşmaz", async () => {
    const { commands, make, space, row } = open();
    const id = make("D", [STATUS, { id: "d", name: "Gün", type: "date" }, { id: "c", name: "Kutu", type: "check" }]);
    const first = commands.addRow(id, { title: "Çöp", values: { s: "todo", c: true, d: { start: "2999-01-01", repeat: { every: 1, unit: "week" } } } });
    const todo = (checked: boolean) => ({ id: "1", type: "todo", props: { checked }, content: [{ text: "poşet" }] });
    space.putContent(first, { format: 1, blocks: [{ ...todo(true), children: [todo(true)] }] } as Json);
    const second = commands.setValue(first, "s", "done")!;
    await Promise.resolve();
    await Promise.resolve();
    expect(space.children(id).map(({ id }) => id)).toEqual([first, second]);
    expect(row("Çöp").props).toEqual({ s: "done", c: true, d: { start: "2999-01-01" } });
    expect(space.page(second)!.props).toEqual({ s: "todo", d: { start: "2999-01-08", repeat: { every: 1, unit: "week" } } });
    expect(JSON.stringify(await space.content(second))).not.toContain("true");
    commands.setValue(first, "s", "todo");
    expect(commands.setValue(first, "s", "done")).toBeUndefined();
    commands.undo();
    commands.undo();
    commands.undo();
    expect(space.children(id)).toHaveLength(1);
    expect(space.page(first)!.props).toMatchObject({ s: "todo", d: { repeat: { every: 1, unit: "week" } } });
  });
});

describe("gruplama", () => {
  it("seçeneklerin sırasını korur; çok etiketli satır her bölümde, boşlar sonda", () => {
    const { commands, make, space } = open();
    const tags: Field = { id: "m", name: "Etiket", type: "multi", options: ["a", "b"].map((id) => ({ id, name: id, color: "red" })) };
    const id = make("D", [STATUS, tags, { id: "d", name: "Gün", type: "date" }]);
    commands.addRow(id, { title: "1", values: { s: "done", m: ["b", "a"], d: { start: "2027-01-05" } } });
    commands.addRow(id, { title: "2", values: { m: ["b"], d: { start: "2026-12-05" } } });
    const show = (field: Field) => groupRows(space.children(id), field, "tr").map(({ name, rows }) => `${name}: ${rows.map(({ title }) => title)}`);
    expect(show(STATUS)).toEqual(["Yapılacak: ", "Bitti: 1", "undefined: 2"]);
    expect(show(tags)).toEqual(["a: 1", "b: 1,2"]);
    expect(show({ id: "d", name: "Gün", type: "date" })).toEqual(["Aralık 2026: 2", "Ocak 2027: 1"]);
  });
});

describe("CSV ve Excel", () => {
  it("tırnak, satır sonu ve noktalı virgülü okur", () => {
    expect(parseCsv('\uFEFFAd;Not\r\n"a;b";"iki\r\nsatır ""tırnak"""\r\n\r\nson;')).toEqual([
      ["Ad", "Not"],
      ["a;b", 'iki\r\nsatır "tırnak"'],
      ["son", ""],
    ]);
    expect(parseCsv("")).toEqual([]);
  });

  it("türleri tahmin eder, var olan alana yazar, çevrilemeyeni sayar", () => {
    const csv = "Tutar,Ad,Durum,Kod,Tarih,Tür,Sayı\n\"1.234,5\",x,bitti,007,05.01.2027,ev,3\n12,y,Yeni,012,2026-12-25,ev,elma\n1,z,,1,,okul,4\n2,w,,2,,okul,5";
    const { fields, rows, lost } = readSheet(parseCsv(csv), [STATUS, { id: "n", name: "Sayı", type: "number" }], "tr");
    const type = Object.fromEntries(fields.map(({ name, type }) => [name, type]));
    expect(type).toEqual({ Durum: "status", Sayı: "number", Tutar: "number", Kod: "text", Tarih: "date", Tür: "select" });
    expect(lost).toBe(1);
    expect(rows.map(({ title }) => title)).toEqual(["x", "y", "z", "w"]);
    expect(rows[0]!.values).toMatchObject({ s: "done", n: 3 });
    expect(fields[0]!.options!.map(({ name }) => name)).toEqual(["Yapılacak", "Bitti", "Yeni"]);
    expect(STATUS.options).toHaveLength(2);
  });

  it("dışarı verilen CSV aynen geri okunur", () => {
    const { commands, make, space, fields } = open();
    const shape: Field[] = [STATUS, { id: "n", name: "Sayı", type: "number", format: "try" }, { id: "d", name: "Gün", type: "date" }];
    const id = make("D", shape);
    const values: Record<string, Value> = { s: "done", n: 1234.5, d: { start: "2026-12-25T09:00", end: "2026-12-26T10:00" } };
    commands.addRow(id, { title: 'virgül, "tırnak"\nsatır', values });
    const csv = toCsv(space.children(id), fields(id), "Ad", "tr");
    const back = readSheet(parseCsv(csv), shape, "tr");
    expect(back.rows).toEqual([{ title: 'virgül, "tırnak"\nsatır', values }]);
    expect(back.lost).toBe(0);
  });

  it("Excel parçaları geçerli XML'dir ve türleri korur", () => {
    const { commands, make, space, fields } = open();
    const id = make("D", [{ id: "n", name: "<Sayı>", type: "number" }, { id: "d", name: "Gün", type: "date" }, { id: "c", name: "K", type: "check" }]);
    commands.addRow(id, { title: "=1+1 & \u0001ışık", values: { n: 1.5, d: { start: "2026-12-25T12:00" }, c: true } });
    const parts = toXlsx(space.children(id), fields(id), "Ad", "A/B", "tr");
    for (const { text } of parts) {
      expect(new DOMParser().parseFromString(text, "application/xml").querySelector("parsererror")).toBeNull();
    }
    const sheet = parts.at(-1)!.text;
    expect(sheet).toContain("=1+1 &amp; ışık");
    expect(sheet).toContain('<c><v>1.5</v></c><c s="3"><v>46381.5</v></c><c t="b"><v>1</v></c>');
  });
});
