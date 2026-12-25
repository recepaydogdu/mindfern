import { describe, expect, it } from "vitest";
import { nextDate, repeated } from "../src/database/repeat";
import { understand } from "../src/home/understand";

const FRIDAY = new Date(2026, 11, 25, 14, 10);
const weekday = { every: 1, unit: "weekday" } as const;

describe("hafta içi her gün", () => {
  it("hafta sonunu atlar", () => {
    // 25 Aralık 2026 cumadır.
    expect([1, 2, 5, 6].map((count) => repeated("2026-12-25", count, "weekday"))).toEqual(["2026-12-28", "2026-12-29", "2027-01-01", "2027-01-04"]);
    expect(["2026-12-26", "2026-12-27", "2026-12-28"].map((day) => repeated(day, 1, "weekday"))).toEqual(["2026-12-28", "2026-12-28", "2026-12-29"]);
    expect(repeated("2026-12-25T09:30", 1, "weekday")).toBe("2026-12-28T09:30");
  });
  it("biten işin sıradaki günü geçmişe düşmez", () => {
    expect(nextDate({ start: "2026-12-17", repeat: weekday, remind: 0 }, weekday, new Date(2026, 11, 26, 10))).toEqual({ start: "2026-12-28", repeat: weekday, remind: 0 });
  });
  it("yazıdan anlaşılır", () => {
    expect(understand("hafta içi her gün 18:00 yürüyüş", FRIDAY)).toMatchObject({ title: "yürüyüş", start: "2026-12-25T18:00", repeat: weekday });
    // Saat geçtiyse ertesi gün cumartesi olurdu; pazartesiye kayar.
    expect(understand("Her iş günü 09:00 kahvaltı", FRIDAY)).toMatchObject({ title: "kahvaltı", start: "2026-12-28T09:00", repeat: weekday });
    expect(understand("Standup every weekday", new Date(2026, 11, 27, 10))).toMatchObject({ title: "Standup", start: "2026-12-28", repeat: weekday });
    expect(understand("her hafta temizlik", FRIDAY).repeat).toEqual({ every: 1, unit: "week" });
  });
});
