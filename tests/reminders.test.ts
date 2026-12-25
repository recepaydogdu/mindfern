import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { type DateValue, newView, readFields, type Value, valueOf } from "../src/database/model";
import { newField } from "../src/database/menus";
import { translate, type Translate } from "../src/i18n";
import { dueBetween, planNotices, readNotices, remindAt, writeNotices } from "../src/reminders/plan";
import { Workspace } from "../src/store/workspace";

const t: Translate = (key, values) => translate("tr", key, values);
/** Cuma. */
const NOW = new Date(2026, 11, 25, 14, 10);

function open(kinds: ("status" | "date" | "check")[] = ["status", "date"]) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const fields = kinds.map((kind, i) => ({ ...newField(kind, t), name: `${kind}${i}` }));
  const home = commands.createDatabase({ title: "İşler", fields, views: [newView("table")] });
  const date = fields.find(({ type }) => type === "date")!.id;
  const add = (title: string, value: DateValue, values: Record<string, Value> = {}) => commands.addRow(home, { title, values: { [date]: value, ...values } });
  const plan = (now = NOW, events: Partial<CalendarEvent>[] = [], todos: string[] = []) => planNotices({ space, t, language: "tr", now, todos, calendars: { between: () => events as CalendarEvent[] } });
  return { space, commands, home, fields, date, add, plan };
}

describe("bildirim seçenekleri", () => {
  const event = { uid: "e", title: "Ders", start: "2026-12-26T15:00", calendar: { id: "k", name: "Okul" } } as Partial<CalendarEvent>;
  it("etkinlikten önce haber verir; bütün gün süren için vermez, başta kapalıdır", () => {
    const { space, plan } = open();
    expect(plan(NOW, [event])).toEqual([]);
    writeNotices(space, { ...readNotices(undefined), event: 10 });
    expect(plan(NOW, [event, { ...event, start: "2026-12-27" }])).toMatchObject([{ at: "2026-12-26T14:50", title: "Ders", body: "15:00 · Okul" }]);
  });
  it("özet saati değişir, açık yapılacaklar sabah özetinde sayılır", () => {
    const { space, plan } = open();
    space.putSetting("digests", { morning: true });
    const { clocks, on } = readNotices(undefined);
    writeNotices(space, { on, clocks: { ...clocks, morning: "07:30" } });
    expect(plan(NOW, [], ["süt al"])[0]).toMatchObject({ at: "2026-12-26T07:30", title: "Bugün 1 kayıt var", body: "süt al" });
  });
  it("hepsi kapatılınca hiçbiri kurulmaz, ayar durur", () => {
    const { space, add, plan } = open();
    add("Diş", { start: "2026-12-26T15:00", remind: 60 });
    writeNotices(space, { ...readNotices(undefined), on: false, event: 5 });
    expect(plan(NOW, [event])).toEqual([]);
    expect(readNotices(space.setting("notices"))).toMatchObject({ on: false, event: 5 });
  });
});

describe("hatırlatma", () => {
  it("zamanı doğru hesaplanır", () => {
    expect(remindAt("2026-12-26T15:00", 0)).toBe("2026-12-26T15:00");
    expect(remindAt("2026-12-26T00:05", 10)).toBe("2026-12-25T23:55");
    expect(remindAt("2027-01-01T15:00", 1440)).toBe("2026-12-31T15:00");
    expect(remindAt("2026-12-26", 0)).toBe("2026-12-26T09:00");
    expect(remindAt("2026-12-26", 1440)).toBe("2026-12-25T09:00");
  });

  it("yalnız gelecekteki, bitmemiş ve çöpte olmayan işler kurulur", () => {
    const { commands, add, plan } = open();
    const kept = add("Diş", { start: "2026-12-26T15:00", remind: 60 });
    add("Geçmiş", { start: "2026-12-25T09:00", remind: 0 });
    add("Hatırlatmasız", { start: "2026-12-26T15:00" });
    commands.setDone(add("Biten", { start: "2026-12-26T15:00", remind: 0 }), true);
    commands.trashPage(add("Çöpte", { start: "2026-12-26T15:00", remind: 0 }));
    expect(plan()).toMatchObject([{ at: "2026-12-26T14:00", title: "Diş", body: "Bugün 15:00 · İşler", kind: "task" }]);
    expect(plan()[0]!.id.split("|")[0]).toBe(kept);
  });

  it("bitti denemeyen kayıtta düğmesi de yoktur", () => {
    const { add, plan } = open(["date"]);
    add("Toplantı", { start: "2026-12-26T15:00", remind: 0 });
    expect(plan()[0]!.kind).toBe("event");
  });

  it("tekrarlananın sonraki günleri de önceden kurulur", () => {
    const { add, plan } = open();
    add("İlaç", { start: "2026-12-20T09:00", repeat: { every: 1, unit: "day" }, remind: 0 });
    const list = plan();
    expect(list).toHaveLength(14);
    expect(list.slice(0, 2).map(({ at }) => at)).toEqual(["2026-12-26T09:00", "2026-12-27T09:00"]);
  });

  it("tekrarlanan iş bitince hatırlatması yeni satıra geçer", () => {
    const { space, commands, home, fields, add } = open();
    const row = add("İlaç", { start: "2099-01-01T09:00", repeat: { every: 1, unit: "day" }, remind: 10 });
    commands.setDone(row, true);
    const next = space.children(home).find(({ id }) => id !== row)!;
    expect(valueOf(next, readFields(space.page(home)!.fields).find(({ id }) => id === fields[1]!.id)!)).toMatchObject({ start: "2099-01-02T09:00", remind: 10 });
  });

  it("en yakın 60 bildirim kurulur; içerik değişince kimlik de değişir", () => {
    const { commands, add, plan } = open();
    const ids = Array.from({ length: 70 }, (_, i) => add(`İş ${i}`, { start: `2027-01-01T${String(10 + Math.floor(i / 10)).padStart(2, "0")}:${i % 10}0`.slice(0, 16).replace(/:(\d)0$/, (_, d) => `:${d > 5 ? "5" : d}0`), remind: 0 }));
    const list = plan();
    expect(list).toHaveLength(60);
    const before = list[0]!.id;
    commands.renamePage(ids[0]!, "Yeni ad");
    expect(plan().map(({ id }) => id)).not.toContain(before);
  });

  it("bir saat sonra denen yeniden gelir; iş bitince gelmez", () => {
    const { space, commands, add, plan } = open();
    const row = add("Fatura", { start: "2026-12-25T14:00", remind: 0 });
    space.putSetting("snoozed", { [row]: "2026-12-25T15:10" });
    expect(plan()).toMatchObject([{ at: "2026-12-25T15:10", title: "Fatura", kind: "task" }]);
    commands.setDone(row, true);
    expect(plan()).toEqual([]);
  });

  it("kapalıyken zamanı gelenler bulunur", () => {
    const { space, add } = open();
    const row = add("Fatura", { start: "2099-01-02T14:00", remind: 0 });
    add("Sonraki", { start: "2099-01-03T14:00", remind: 0 });
    expect(dueBetween(space, new Date(2099, 0, 2, 13), new Date(2099, 0, 2, 15))).toMatchObject([{ row: { id: row }, at: "2099-01-02T14:00", task: true }]);
    expect(dueBetween(space, new Date(2099, 0, 2, 14), new Date(2099, 0, 2, 15))).toEqual([]);
  });

  it("geçmişe kurulan hatırlatma kaçmış sayılmaz", () => {
    const { space, add } = open();
    add("Eski", { start: "2020-01-02T14:00", remind: 0 });
    expect(dueBetween(space, new Date(2020, 0, 2, 13), new Date(2020, 0, 2, 15))).toEqual([]);
  });
});

describe("özet bildirimleri", () => {
  it("sabah bugünü, akşam yarını anlatır; boş günde gelmez", () => {
    const { space, add, plan } = open();
    space.putSetting("digests", { morning: true, evening: true });
    add("Rapor", { start: "2026-12-26" });
    add("Diş", { start: "2026-12-26T15:00" });
    const list = plan();
    expect(list.map(({ at }) => at)).toEqual(["2026-12-25T20:00", "2026-12-26T09:00"]);
    expect(list[0]).toMatchObject({ title: "Yarın 2 kayıt var", body: "Rapor, 15:00 Diş", kind: "digest" });
    expect(list[1]!.title).toBe("Bugün 2 kayıt var");
  });

  it("alışkanlık: tekrarlanan işler ve tablodaki boş kutular", () => {
    const { space, add, plan } = open();
    space.putSetting("digests", { habits: true });
    add("Su iç", { start: "2026-12-20", repeat: { every: 1, unit: "day" } });
    expect(plan()[0]).toMatchObject({ at: "2026-12-25T21:00", body: "Su iç" });

    const table = open(["date", "check", "check"]);
    table.space.putSetting("digests", { habits: true });
    table.add("Cuma", { start: "2026-12-25" }, { [table.fields[1]!.id]: true });
    expect(table.plan()).toMatchObject([{ at: "2026-12-25T21:00", body: "check2" }]);
  });
});
