import type { DateValue } from "../database/model";
import { repeated } from "../database/repeat";
import { addDays, dayDate, dayId } from "../editor/dates";
import { minuteId } from "../home/agenda";

/*
 * Bir satırın tarihini takvim dosyası (.ics, RFC 5545) olarak yazar. Okuyucusu `ics.ts`.
 * Bir kezlik saat UTC verilir; tekrarlayan iş yaz saatinde de aynı saatte kalsın diye kendi saat dilimiyle verilir.
 */

export interface Dated {
  /** Aynı iş yeniden eklenince takvimin tanıyacağı kimlik. */
  uid: string;
  title: string;
  value: DateValue;
}

/** Bitişi yazılmamış saatli iş takvimde bu kadar sürer; süresiz etkinliği bazı takvimler göstermez. */
const MINUTES = 60;
/** Bütün gün süren işin hatırlatması uygulamadaki gibi sabah 9'da gelir. */
const MORNING = 9 * 60;
/** Saat diliminin tanımı bu kadar yılı kapsar; takvimler bildikleri dilimde kendi tanımlarını kullanır. */
const ZONE_YEARS = 10;
const LINE = 75;

const escape = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    // Satır sonu ve sekme dışındaki denetim karakterleri dosyada bulunamaz.
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\n/g, "\\n");

const bytes = new TextEncoder();
/** Satır 75 baytta bölünür; harf ortasından kesilmez. */
function folded(line: string): string {
  let out = "";
  let size = 0;
  for (const char of line) {
    const length = bytes.encode(char).length;
    if (size + length > LINE) {
      out += "\r\n ";
      size = 1;
    }
    out += char;
    size += length;
  }
  return out;
}

/** `2026-12-25T14:30` → `20261225T143000`, `2026-12-25` → `20261225` */
const wall = (moment: string) => moment.replace(/[-:]/g, "") + (moment.length > 10 ? "00" : "");
const utc = (time: Date) => time.toISOString().replace(/[-:]|\.\d+/g, "");
const later = (moment: string, minutes: number) => minuteId(new Date(new Date(moment).getTime() + minutes * 60_000));
const nextDay = (day: string) => dayId(addDays(dayDate(day), 1));

const offsetText = (minutes: number) => {
  const size = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${String(Math.floor(size / 60)).padStart(2, "0")}${String(size % 60).padStart(2, "0")}`;
};

/** Bu bilgisayarın saat dilimi: `from` anındaki fark ve sonraki yıllardaki değişiklikler tek tek. */
function zoneLines(id: string, from: Date): string[] {
  const offset = (time: number) => -new Date(time).getTimezoneOffset();
  const HOUR = 3_600_000;
  const begin = from.getTime() - 24 * HOUR;
  const end = new Date(from).setFullYear(from.getFullYear() + ZONE_YEARS);
  const parts = [{ start: "19700101T000000", was: offset(begin), now: offset(begin) }];
  for (let time = begin; time < end; time += 24 * HOUR) {
    const [was, now] = [offset(time), offset(time + 24 * HOUR)];
    if (was === now) continue;
    let [low, high] = [time, time + 24 * HOUR];
    while (high - low > 60_000) {
      const middle = low + Math.floor((high - low) / 120_000) * 60_000;
      if (offset(middle) === was) low = middle;
      else high = middle;
    }
    // Değişiklik, eski saatle yazılır.
    parts.push({ start: utc(new Date(high + was * 60_000)).slice(0, -1), was, now });
  }
  const least = Math.min(...parts.map(({ now }) => now));
  return [
    "BEGIN:VTIMEZONE",
    `TZID:${id}`,
    ...parts.flatMap(({ start, was, now }) => {
      const kind = now > least ? "DAYLIGHT" : "STANDARD";
      return [`BEGIN:${kind}`, `DTSTART:${start}`, `TZOFFSETFROM:${offsetText(was)}`, `TZOFFSETTO:${offsetText(now)}`, `END:${kind}`];
    }),
    "END:VTIMEZONE",
  ];
}

/** Tekrar kuralı. Ayın 29, 30 ve 31'i kısa aylarda uygulamadaki gibi son güne düşer. */
function ruleOf({ start, repeat }: DateValue): string | undefined {
  if (!repeat) return undefined;
  const { every, unit } = repeat;
  const [month, day] = [Number(start.slice(5, 7)), Number(start.slice(8, 10))];
  const step = every > 1 ? `;INTERVAL=${every}` : "";
  if (unit === "day") return `FREQ=DAILY${step}`;
  if (unit === "weekday") return "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
  if (unit === "week") return `FREQ=WEEKLY${step}`;
  if (unit === "year") return `FREQ=YEARLY${step}${month === 2 && day === 29 ? ";BYMONTH=2;BYMONTHDAY=-1" : ""}`;
  if (day < 29) return `FREQ=MONTHLY${step}`;
  if (day === 31) return `FREQ=MONTHLY${step};BYMONTHDAY=-1`;
  return `FREQ=MONTHLY${step};BYMONTHDAY=${[28, 29, 30].filter((each) => each <= day).join(",")};BYSETPOS=-1`;
}

/** Başlangıca göre hatırlatmanın yeri. */
function trigger(remind: number, timed: boolean): string {
  if (timed) return remind && remind % 1440 === 0 ? `-P${remind / 1440}D` : `${remind ? "-" : ""}PT${remind}M`;
  const minutes = MORNING - remind;
  return `${minutes < 0 ? "-" : ""}PT${Math.abs(minutes)}M`;
}

function eventLines({ uid, title, value }: Dated, stamp: string, zone: string | undefined): string[] {
  const timed = value.start.length > 10;
  const at = (name: string, moment: string) => (!timed ? `${name};VALUE=DATE:${wall(moment)}` : zone ? `${name};TZID=${zone}:${wall(moment)}` : `${name}:${utc(new Date(moment))}`);
  // Bütün gün süren işin bitiş günü dosyada işe dahil değildir.
  const end = !timed
    ? nextDay((value.end ?? value.start).slice(0, 10))
    : !value.end
      ? later(value.start, MINUTES)
      : value.end.length > 10
        ? value.end > value.start ? value.end : later(value.start, MINUTES)
        : `${nextDay(value.end)}T00:00`;
  const rule = ruleOf(value);
  return [
    "BEGIN:VEVENT",
    `UID:${escape(uid)}`,
    `DTSTAMP:${stamp}`,
    at("DTSTART", value.start),
    at("DTEND", end),
    ...(rule ? [`RRULE:${rule}`] : []),
    `SUMMARY:${escape(title)}`,
    ...(value.remind === undefined ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(title)}`, `TRIGGER:${trigger(value.remind, timed)}`, "END:VALARM"]),
    "END:VEVENT",
  ];
}

/** Takvim uygulamalarının açtığı dosya. */
export function writeCalendar(item: Dated, now = new Date()): string {
  const { value } = item;
  const { repeat, ...once } = value;
  const events = [item];
  if (repeat?.unit === "weekday") {
    const weekend = [0, 6].includes(dayDate(value.start.slice(0, 10)).getDay());
    // Birden çok iş günü arayla tekrar takvim kuralıyla yazılamaz; ilk günler tek tek verilir.
    if (repeat.every > 1 || weekend) {
      const turn = (count: number): DateValue => ({ ...once, ...moved(value, repeated(value.start, count, "weekday")) });
      events.length = 0;
      events.push({ ...item, value: once });
      if (repeat.every === 1) events.push({ ...item, uid: `2-${item.uid}`, value: { ...turn(1), repeat } });
      else for (let i = 1; i < SINGLES; i++) events.push({ ...item, uid: `${i + 1}-${item.uid}`, value: turn(i * repeat.every) });
    }
  }
  const zoneName = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zoned = value.start.length > 10 && events.some((each) => each.value.repeat) && !!zoneName && zoneName !== "UTC" ? zoneName : undefined;
  const stamp = utc(now);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Mindfern//Mindfern//EN",
    "CALSCALE:GREGORIAN",
    ...(zoned ? zoneLines(zoned, new Date(value.start)) : []),
    ...events.flatMap((each) => eventLines(each, stamp, each.value.repeat ? zoned : undefined)),
    "END:VCALENDAR",
  ]
    .map((line) => `${folded(line)}\r\n`)
    .join("");
}

/** Kuralla yazılamayan tekrarın dosyaya konan günleri. */
const SINGLES = 30;

/** Başlangıcı `start` olan aynı uzunlukta iş. */
function moved({ start: old, end }: DateValue, start: string): DateValue {
  if (!end) return { start };
  const days = Math.round((dayDate(start.slice(0, 10)).getTime() - dayDate(old.slice(0, 10)).getTime()) / 86_400_000);
  return { start, end: dayId(addDays(dayDate(end.slice(0, 10)), days)) + end.slice(10) };
}
