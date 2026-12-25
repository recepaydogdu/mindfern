import { describe, expect, it, vi } from "vitest";
import { Calendars } from "../src/calendar/calendars";
import { happenings, lastDay, readFeed } from "../src/calendar/ics";
import { Workspace } from "../src/store/workspace";

const wrap = (...events: string[]) => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:Örnek\\, takvim\r\n${events.join("\r\n")}\r\nEND:VCALENDAR\r\n`;
const event = (...lines: string[]) => ["BEGIN:VEVENT", "UID:a", "SUMMARY:Deneme", ...lines, "END:VEVENT"].join("\r\n");
const starts = (text: string, from = "2026-12-01", to = "2027-12-31") => happenings(readFeed(text), from, to).map(({ start }) => start);
/** Bu bilgisayarın saatiyle yazılışı; testler her saat diliminde geçsin. */
const local = (iso: string) => {
  const date = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
};

describe(".ics okuma", () => {
  it("adı, kırılmış satırı ve kaçışlı yazıyı okur", () => {
    const feed = readFeed(wrap("BEGIN:VEVENT\r\nUID:x\r\nSUMMARY;LANGUAGE=tr:Çok uzun bir\r\n  başlık\\; iki\\nsatır\r\nLOCATION:Oda 1\r\nDTSTART:20261225T100000\r\nEND:VEVENT"));
    expect(feed.name).toBe("Örnek, takvim");
    expect(feed.entries[0]).toMatchObject({ title: "Çok uzun bir başlık; iki\nsatır", place: "Oda 1" });
  });

  it("saat dilimlerini bu bilgisayarın saatine çevirir", () => {
    expect(starts(wrap(event("DTSTART:20261225T100000Z")))).toEqual([local("2026-12-25T10:00Z")]);
    expect(starts(wrap(event('DTSTART;TZID="America/New_York":20261225T100000')))).toEqual([local("2026-12-25T15:00Z")]);
    expect(starts(wrap(event("DTSTART:20261225T100000")))).toEqual(["2026-12-25T10:00"]);
    // Yaz saatinde fark değişir.
    expect(starts(wrap(event("DTSTART;TZID=America/New_York:20270705T100000")))).toEqual([local("2027-07-05T14:00Z")]);
  });

  it("Outlook'un kendi adlandırdığı dilimi dosyadaki tanımdan bulur", () => {
    const zone = `BEGIN:VTIMEZONE
TZID:Bizim Saat
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`;
    const at = (day: string) => starts(wrap(zone, event(`DTSTART;TZID=Bizim Saat:${day}T120000`)));
    expect(at("20270115")).toEqual([local("2027-01-15T11:00Z")]);
    expect(at("20270715")).toEqual([local("2027-07-15T10:00Z")]);
    expect(at("20271115")).toEqual([local("2027-11-15T11:00Z")]);
  });

  it("bütün gün süren etkinliğin bitiş günü dışarıda kalır", () => {
    const [one, three] = happenings(readFeed(wrap(event("DTSTART;VALUE=DATE:20261225", "DTEND;VALUE=DATE:20261226"), event("DTSTART;VALUE=DATE:20261227", "DTEND;VALUE=DATE:20261230"))), "2026-12-01", "2026-12-31");
    expect(one).toMatchObject({ start: "2026-12-25" });
    expect(one!.end).toBeUndefined();
    expect(three).toMatchObject({ start: "2026-12-27", end: "2026-12-29" });
  });

  it("gece yarısında biten etkinlik ertesi günde görünmez", () => {
    expect(lastDay({ start: "2026-12-25T22:00", end: "2026-12-26T00:00" })).toBe("2026-12-25");
    expect(lastDay({ start: "2026-12-31T22:00", end: "2027-01-01T01:00" })).toBe("2027-01-01");
  });

  const rule = (start: string, text: string, ...more: string[]) => starts(wrap(event(`DTSTART:${start}T090000`, `RRULE:${text}`, ...more)), "2026-01-01").map((each) => each.slice(0, 10));
  it.each([
    ["günlük, sayılı", "20261225", "FREQ=DAILY;COUNT=3", ["2026-12-25", "2026-12-26", "2026-12-27"]],
    ["iki haftada bir pazartesi ve çarşamba", "20261201", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=4", ["2026-12-02", "2026-12-14", "2026-12-16", "2026-12-28"]],
    ["ayın son cuması", "20261225", "FREQ=MONTHLY;BYDAY=-1FR;COUNT=3", ["2026-12-25", "2027-01-29", "2027-02-26"]],
    ["ayın ikinci salısı", "20261208", "FREQ=MONTHLY;BYDAY=2TU;COUNT=2", ["2026-12-08", "2027-01-12"]],
    ["31'i olmayan aylar atlanır", "20261231", "FREQ=MONTHLY;COUNT=3", ["2026-12-31", "2027-01-31", "2027-03-31"]],
    ["ayın son günü", "20261231", "FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3", ["2026-12-31", "2027-01-31", "2027-02-28"]],
    ["ayın son iş günü", "20261231", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2", ["2026-12-31", "2027-01-29"]],
    ["her yıl", "20260301", "FREQ=YEARLY;COUNT=2", ["2026-03-01", "2027-03-01"]],
    ["bitiş günü dahil", "20261225", "FREQ=DAILY;UNTIL=20261227", ["2026-12-25", "2026-12-26", "2026-12-27"]],
  ])("%s", (_, start, text, expected) => expect(rule(start, text)).toEqual(expected));

  it("yıllar önce başlayan tekrar hızlı bulunur ve doğru güne düşer", () => {
    const found = starts(wrap(event("DTSTART:19990101T090000", "RRULE:FREQ=WEEKLY")), "2026-12-20", "2027-01-02");
    expect(found).toEqual(["2026-12-25T09:00", "2027-01-01T09:00"]);
  });

  it("çıkarılan, taşınan ve iptal edilen günler", () => {
    const text = wrap(
      event("DTSTART:20261221T090000", "RRULE:FREQ=DAILY;COUNT=4", "EXDATE:20261222T090000"),
      event("RECURRENCE-ID:20261223T090000", "DTSTART:20261223T150000"),
      event("RECURRENCE-ID:20261224T090000", "DTSTART:20261224T090000", "STATUS:CANCELLED"),
    );
    expect(starts(text)).toEqual(["2026-12-21T09:00", "2026-12-23T15:00"]);
  });

  it("bozuk dosya ve tanınmayan kural kilitlemez", () => {
    expect(readFeed("merhaba").entries).toEqual([]);
    expect(starts(wrap(event("DTSTART:bozuk")))).toEqual([]);
    expect(starts(wrap(event("DTSTART:20261225T090000", "RRULE:FREQ=HOURLY")))).toEqual(["2026-12-25T09:00"]);
    const begin = performance.now();
    expect(starts(wrap(event("DTSTART:20260131T090000", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=31")))).toEqual([]);
    expect(performance.now() - begin).toBeLessThan(500);
  });
});

describe("bağlı takvimler", () => {
  const text = wrap(event("DTSTART:20261225T100000", "DTEND:20261225T110000"));
  const setup = () => {
    const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
    const io = { fetchCalendar: vi.fn(async () => ({ text, fetched_at: Date.now() })), readCalendar: vi.fn(async () => ({ text, fetched_at: 0 })), forgetCalendar: vi.fn(async () => {}) };
    return { space, io, calendars: new Calendars(space, io) };
  };

  it("eklenir, kapatılır, kaldırılır; adresi ayarlara yazılmaz", async () => {
    const { space, io, calendars } = setup();
    const { id } = await calendars.add("https://takvim.test/gizli.ics");
    expect(JSON.stringify(space.setting("calendars"))).not.toContain("gizli");
    expect(calendars.between("2026-12-25", "2026-12-25")).toMatchObject([{ title: "Deneme", calendar: { name: "Örnek, takvim" } }]);
    calendars.change(id, { on: false });
    expect(calendars.between("2026-12-25", "2026-12-25")).toEqual([]);
    await calendars.remove(id);
    expect(calendars.list()).toEqual([]);
    expect(io.forgetCalendar).toHaveBeenCalledWith(id);
  });

  it("indirilemeyen takvim eklenmez", async () => {
    const { io, calendars } = setup();
    io.fetchCalendar.mockRejectedValue({ kind: "invalid" });
    await expect(calendars.add("x")).rejects.toBeTruthy();
    expect(calendars.list()).toEqual([]);
  });

  it("yenilenemeyince eski etkinlikler ve hatanın türü kalır", async () => {
    const { io, calendars } = setup();
    const { id } = await calendars.add("https://takvim.test/a.ics");
    io.fetchCalendar.mockRejectedValue({ kind: "other" });
    await calendars.refresh(id);
    expect(calendars.state(id)).toMatchObject({ trouble: "offline", busy: false });
    expect(calendars.between("2026-12-25", "2026-12-25")).toHaveLength(1);
  });

  it("açılışta saklanan kopya okunur, eskiyse yenilenir", async () => {
    const { space, io } = setup();
    space.putSetting("calendars", [{ id: "a", name: "A", color: "red", on: true }]);
    const calendars = new Calendars(space, io);
    await calendars.open();
    expect(io.fetchCalendar).toHaveBeenCalledTimes(1);
    await calendars.refresh();
    expect(io.fetchCalendar).toHaveBeenCalledTimes(1);
  });
});
