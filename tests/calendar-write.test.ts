import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { happenings, readFeed } from "../src/calendar/ics";
import { writeCalendar } from "../src/calendar/write";
import type { DateValue } from "../src/database/model";
import { repeated } from "../src/database/repeat";

const NOW = new Date("2026-12-27T20:00:00Z");
const write = (value: DateValue, title = "Berber") => writeCalendar({ uid: "satir-alan@mindfern.app", title, value }, NOW);
/** Satırlar yeniden birleştirilmiş hâlde. */
const lines = (text: string) => text.replace(/\r\n /g, "").trimEnd().split("\r\n");
const line = (text: string, name: string) => lines(text).find((each) => each.startsWith(name));
const back = (value: DateValue, from = "2026-01-01", to = "2030-12-31") => happenings(readFeed(write(value)), from, to).map(({ start, end }) => ({ start, ...(end && { end }) }));

describe("takvim dosyası yazma", () => {
  it("saatli iş UTC yazılır ve aynı saatte geri okunur", () => {
    const value = { start: "2026-12-28T20:00", end: "2026-12-28T21:30" };
    const text = write(value);
    const utc = (at: string) => new Date(at).toISOString().replace(/[-:]|\.000/g, "");
    expect(line(text, "DTSTART")).toBe(`DTSTART:${utc(value.start)}`);
    expect(line(text, "DTEND")).toBe(`DTEND:${utc(value.end)}`);
    expect(line(text, "DTSTAMP")).toBe("DTSTAMP:20261227T200000Z");
    expect(text).not.toContain("VTIMEZONE");
    expect(back(value)).toEqual([value]);
  });
  it("bitişi olmayan saatli iş bir saat sürer, gece yarısını aşabilir", () => {
    expect(back({ start: "2026-12-28T23:30" })).toEqual([{ start: "2026-12-28T23:30", end: "2026-12-29T00:30" }]);
  });
  it("bütün gün: bitiş günü dosyada dışarıda, geri okuyunca içeride", () => {
    expect(line(write({ start: "2026-12-31" }), "DTEND")).toBe("DTEND;VALUE=DATE:20270101");
    expect(back({ start: "2026-12-31" })).toEqual([{ start: "2026-12-31" }]);
    expect(back({ start: "2026-12-30", end: "2027-01-02" })).toEqual([{ start: "2026-12-30", end: "2027-01-02" }]);
  });
  it("yalnız bir ucu saatli olan tarih de geçerli dosya verir", () => {
    expect(back({ start: "2026-12-30T10:00", end: "2026-12-31" })).toEqual([{ start: "2026-12-30T10:00", end: "2027-01-01T00:00" }]);
    expect(back({ start: "2026-12-30", end: "2026-12-31T10:00" })).toEqual([{ start: "2026-12-30", end: "2026-12-31" }]);
  });

  const TURNS: [string, DateValue][] = [
    ["her gün", { start: "2026-12-28T09:00", repeat: { every: 1, unit: "day" } }],
    ["üç günde bir, bütün gün", { start: "2026-12-28", repeat: { every: 3, unit: "day" } }],
    ["iki haftada bir", { start: "2026-12-28T09:00", repeat: { every: 2, unit: "week" } }],
    ["hafta içi", { start: "2026-12-28T09:00", repeat: { every: 1, unit: "weekday" } }],
    ["hafta içi, cumartesi başlayan", { start: "2026-12-26T09:00", repeat: { every: 1, unit: "weekday" } }],
    ["üç iş gününde bir", { start: "2026-12-28", repeat: { every: 3, unit: "weekday" } }],
    ["her ay", { start: "2026-12-15", repeat: { every: 1, unit: "month" } }],
    ["ayın 29'u", { start: "2027-01-29", repeat: { every: 1, unit: "month" } }],
    ["ayın 30'u", { start: "2027-01-30T18:00", repeat: { every: 1, unit: "month" } }],
    ["ayın 31'i, iki ayda bir", { start: "2026-12-31", repeat: { every: 2, unit: "month" } }],
    ["29 Şubat, her yıl", { start: "2028-02-29", repeat: { every: 1, unit: "year" } }],
    ["her yıl", { start: "2026-03-01", repeat: { every: 1, unit: "year" } }],
  ];
  it.each(TURNS)("tekrar uygulamadakiyle aynı günlere düşer: %s", (_, value) => {
    const { every, unit } = value.repeat!;
    const expected = Array.from({ length: 12 }, (_, i) => (i ? repeated(value.start, every * i, unit) : value.start));
    expect(back(value, "2026-01-01", "2045-01-01").slice(0, 12).map(({ start }) => start)).toEqual(expected);
  });

  it("hatırlatma seçilen süreyle gelir; seçilmediyse uyarı yazılmaz", () => {
    const at = (start: string, remind?: number) => line(write({ start, ...(remind !== undefined && { remind }) }), "TRIGGER");
    expect(at("2026-12-28T09:00")).toBeUndefined();
    expect(at("2026-12-28T09:00", 0)).toBe("TRIGGER:PT0M");
    expect(at("2026-12-28T09:00", 10)).toBe("TRIGGER:-PT10M");
    expect(at("2026-12-28T09:00", 1440)).toBe("TRIGGER:-P1D");
    // Bütün gün: o sabah 9, ya da bir gün önce sabah 9 (gece yarısından 15 saat önce).
    expect(at("2026-12-28", 0)).toBe("TRIGGER:PT540M");
    expect(at("2026-12-28", 1440)).toBe("TRIGGER:-PT900M");
  });

  it("yazı kaçışlarla yazılır, satır 75 baytı aşmaz ve harf bölünmez", () => {
    const title = `Çok, uzun; bir \\ ad ${"ğüşiöç 🌿 ".repeat(20)}`.trim();
    const text = write({ start: "2026-12-28", remind: 0 }, title);
    for (const each of text.split("\r\n")) expect(new TextEncoder().encode(each).length).toBeLessThanOrEqual(75);
    expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(line(text, "SUMMARY")).toContain("Çok\\, uzun\\; bir \\\\ ad");
    expect(readFeed(text).entries[0]!.title).toBe(title);
    // Yeni satırla takvime başka satır sokulamaz.
    const tricky = write({ start: "2026-12-28" }, "a\r\nEND:VEVENT\nb\u0000");
    expect(readFeed(tricky).entries).toHaveLength(1);
    expect(line(tricky, "SUMMARY")).toBe("SUMMARY:a\\nEND:VEVENT\\nb");
    // Kimlik yedekten ya da başka uygulamadan gelmiş olabilir.
    expect(readFeed(writeCalendar({ uid: "a\r\nEND:VEVENT\r\nBEGIN:VEVENT", title: "b", value: { start: "2026-12-28" } }, NOW)).entries).toHaveLength(1);
  });

  it("aynı satır her seferinde aynı kimliği alır", () => {
    expect(line(write({ start: "2026-12-28" }), "UID")).toBe("UID:satir-alan@mindfern.app");
  });
});

// Saat dilimi süreç başında okunur; aynı sınamalar başka dilimlerde ayrı süreçte koşar.
const inner = process.env.MINDFERN_ZONE;
describe.runIf(!inner)("başka saat dilimlerinde", () => {
  it.each(["Europe/Berlin", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe", "UTC"])("%s", (TZ) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "tests/calendar-write.test.ts"], { env: { ...process.env, TZ, MINDFERN_ZONE: TZ }, encoding: "utf8" });
    expect(status, stdout + stderr).toBe(0);
  }, 60_000);
});
describe.runIf(inner && inner !== "UTC")("tekrarlayan işin dilimi", () => {
  it("yazılan tanım, dilimin adını bilmeyen takvimde de yaz saatinden sonra aynı saati verir", () => {
    const value: DateValue = { start: "2026-12-28T09:00", repeat: { every: 1, unit: "month" } };
    expect(line(write(value), "DTSTART;")).toBe(`DTSTART;TZID=${Intl.DateTimeFormat().resolvedOptions().timeZone}:20261228T090000`);
    const unknown = write(value).replace(/\r\n /g, "").replace(/TZID([:=])[^:\r]+/g, "TZID$1Bizim Saat");
    const found = happenings(readFeed(unknown), "2026-12-01", "2028-12-31");
    expect(found).toHaveLength(25);
    expect(found.filter(({ start }) => !start.endsWith("T09:00"))).toEqual([]);
  });
});
