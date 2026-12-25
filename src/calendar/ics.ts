/**
 * iCalendar (.ics, RFC 5545) okuyucusu. Bozuk ya da tanınmayan parça atlanır; kalanı okunur.
 * Hesap, saat dilimi olmayan "duvar saati" ile yapılır; sonunda bu bilgisayarın saatine çevrilir.
 */

/** Duvar saati, UTC'ymiş gibi saklanan milisaniye. */
type Wall = number;
type Zone = { utc: true } | { id: string } | undefined;
interface Moment {
  wall: Wall;
  /** Bütün gün süren etkinlikte saat yoktur. */
  day: boolean;
  zone: Zone;
}

interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count?: number;
  until?: Moment;
  byDay: { day: number; nth?: number }[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  weekStart: number;
}

export interface Entry {
  uid: string;
  title: string;
  place: string;
  start: Moment;
  /** Süre, milisaniye; bütün günlerde tam gün sayısı. */
  length: number;
  rule?: Rule;
  extra: Moment[];
  skipped: Moment[];
  /** Tekrarın yalnız bu gününü değiştiren kayıt. */
  replaces?: Moment;
  cancelled: boolean;
}

interface Shift {
  start: Wall;
  offset: number;
  rule?: Rule;
}
export interface Feed {
  name: string;
  entries: Entry[];
  /** Dosyanın kendi tanımladığı saat dilimleri. */
  zones: Map<string, Shift[]>;
}

/** Yerel saatle, veritabanındaki tarihlerle aynı yazılışta: `2026-12-25` ya da `2026-12-25T14:30`. */
export interface Happening {
  uid: string;
  title: string;
  place: string;
  start: string;
  end?: string;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** Bozuk bir kural uygulamayı kilitlemesin. */
const MOST_STEPS = 50_000;

interface Line {
  name: string;
  params: Record<string, string>;
  value: string;
}

function readLine(line: string): Line | undefined {
  // Tırnak içindeki iki nokta ve noktalı virgül ayraç değildir.
  const parts: string[] = [];
  let from = 0;
  let quoted = false;
  let at = 0;
  for (; at < line.length; at++) {
    const char = line[at];
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === ";" || char === ":")) {
      parts.push(line.slice(from, at));
      from = at + 1;
      if (char === ":") break;
    }
  }
  if (at === line.length || !parts[0]) return undefined;
  const params: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const equals = part.indexOf("=");
    if (equals > 0) params[part.slice(0, equals).toUpperCase()] = part.slice(equals + 1).replaceAll('"', "");
  }
  return { name: parts[0].toUpperCase(), params, value: line.slice(from) };
}

const plain = (value: string) => value.replace(/\\([nN\\;,])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char)).trim();

function readMoment(value: string, params: Record<string, string> = {}): Moment | undefined {
  const found = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim());
  if (!found) return undefined;
  const [year, month, day, hour = 0, minute = 0] = found.slice(1, 6).map((part) => (part === undefined ? undefined : Number(part)));
  const wall = Date.UTC(year!, month! - 1, day!, hour, minute);
  if (Number.isNaN(wall) || new Date(wall).getUTCDate() !== day) return undefined;
  return { wall, day: found[4] === undefined, zone: found[7] ? { utc: true } : params.TZID ? { id: params.TZID } : undefined };
}

function readLength(value: string): number | undefined {
  const found = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim());
  if (!found) return undefined;
  const [weeks, days, hours, minutes, seconds] = found.slice(2).map((part) => Number(part ?? 0)) as [number, number, number, number, number];
  return found[1] === "-" ? 0 : (weeks * 7 + days) * DAY + hours * 60 * MINUTE + minutes * MINUTE + seconds * 1000;
}

const FREQS = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
/** Bu parçaları içeren kural yanlış hesaplanmasın diye hiç uygulanmaz; etkinlik yalnız ilk gününde görünür. */
const UNKNOWN = ["BYWEEKNO", "BYYEARDAY", "BYHOUR", "BYMINUTE", "BYSECOND"];

function readRule(value: string): Rule | undefined {
  const parts = Object.fromEntries(value.toUpperCase().split(";").map((part) => part.split("=", 2) as [string, string]));
  const freq = FREQS.find((known) => known === parts.FREQ);
  if (!freq || UNKNOWN.some((name) => parts[name])) return undefined;
  const numbers = (text: string | undefined) => (text ?? "").split(",").map(Number).filter((each) => Number.isInteger(each) && each !== 0);
  const [interval = 1] = numbers(parts.INTERVAL);
  const [count] = numbers(parts.COUNT);
  if (interval < 1 || (count !== undefined && count < 1)) return undefined;
  return {
    freq,
    interval,
    count,
    until: parts.UNTIL ? readMoment(parts.UNTIL) : undefined,
    byDay: (parts.BYDAY ?? "").split(",").flatMap((text) => {
      const found = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(text);
      return found ? [{ day: WEEKDAYS.indexOf(found[2]!), ...(found[1] && { nth: Number(found[1]) }) }] : [];
    }),
    byMonthDay: numbers(parts.BYMONTHDAY),
    byMonth: numbers(parts.BYMONTH),
    bySetPos: numbers(parts.BYSETPOS),
    weekStart: Math.max(0, WEEKDAYS.indexOf(parts.WKST ?? "MO")),
  };
}

export function readFeed(text: string): Feed {
  const feed: Feed = { name: "", entries: [], zones: new Map() };
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const inside: string[] = [];
  let event: Line[] = [];
  let zone = "";
  let shift: Partial<Shift> = {};
  for (const raw of lines) {
    const line = readLine(raw);
    if (!line) continue;
    const { name, value } = line;
    if (name === "BEGIN") {
      const part = value.trim().toUpperCase();
      inside.push(part);
      if (part === "VEVENT") event = [];
      if (part === "VTIMEZONE") zone = "";
      if (part === "STANDARD" || part === "DAYLIGHT") shift = {};
      continue;
    }
    const here = inside.at(-1);
    if (name === "END") {
      inside.pop();
      if (here === "VEVENT") {
        const entry = readEntry(event);
        if (entry) feed.entries.push(entry);
      }
      if ((here === "STANDARD" || here === "DAYLIGHT") && zone && shift.start !== undefined && shift.offset !== undefined) {
        feed.zones.set(zone, [...(feed.zones.get(zone) ?? []), shift as Shift]);
      }
      continue;
    }
    if (here === "VEVENT") event.push(line);
    else if (here === "VTIMEZONE" && name === "TZID") zone = value.trim();
    else if (here === "STANDARD" || here === "DAYLIGHT") {
      if (name === "DTSTART") shift.start = readMoment(value)?.wall;
      if (name === "RRULE") shift.rule = readRule(value);
      const offset = name === "TZOFFSETTO" && /^([+-])(\d\d)(\d\d)/.exec(value.trim());
      if (offset) shift.offset = (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * MINUTE;
    } else if (here === "VCALENDAR" && name === "X-WR-CALNAME") feed.name = plain(value);
  }
  return feed;
}

function readEntry(lines: Line[]): Entry | undefined {
  const one = (name: string) => lines.find((line) => line.name === name);
  const many = (name: string) =>
    lines
      .filter((line) => line.name === name)
      .flatMap(({ value, params }) => value.split(",").flatMap((part) => readMoment(part.split("/")[0]!, params) ?? []));
  const at = one("DTSTART");
  const start = at && readMoment(at.value, at.params);
  if (!start) return undefined;
  const last = one("DTEND");
  const end = last && readMoment(last.value, last.params);
  const length = one("DURATION");
  const [rule, replaces] = [one("RRULE"), one("RECURRENCE-ID")];
  return {
    uid: one("UID")?.value.trim() ?? "",
    title: plain(one("SUMMARY")?.value ?? ""),
    place: plain(one("LOCATION")?.value ?? ""),
    start,
    length: Math.max(0, end ? end.wall - start.wall : ((length && readLength(length.value)) ?? (start.day ? DAY : 0))),
    rule: rule && readRule(rule.value),
    extra: many("RDATE"),
    skipped: many("EXDATE"),
    replaces: replaces && readMoment(replaces.value, replaces.params),
    cancelled: one("STATUS")?.value.trim().toUpperCase() === "CANCELLED",
  };
}

const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** Kuralın bir dönemindeki günler (gece yarısı), sırasıyla. */
function daysOf(rule: Rule, first: Wall, turn: number): Wall[] {
  const start = new Date(first);
  const midnight = first - (first % DAY + DAY) % DAY;
  const step = turn * rule.interval;
  const inMonths = (day: Wall) => !rule.byMonth.length || rule.byMonth.includes(new Date(day).getUTCMonth() + 1);
  const ofMonth = (year: number, month: number): Wall[] => {
    const length = monthLength(year, month);
    const days = Array.from({ length }, (_, i) => Date.UTC(year, month, i + 1));
    const dated = rule.byMonthDay.length
      ? days.filter((_, i) => rule.byMonthDay.includes(i + 1) || rule.byMonthDay.includes(i - length))
      : undefined;
    if (!rule.byDay.length) return dated ?? days.filter((_, i) => i + 1 === start.getUTCDate());
    const named = days.filter((day, i) =>
      rule.byDay.some(({ day: weekday, nth }) => {
        if (new Date(day).getUTCDay() !== weekday) return false;
        return nth === undefined || nth === Math.floor(i / 7) + 1 || nth === -(Math.floor((length - 1 - i) / 7) + 1);
      }),
    );
    return dated ? named.filter((day) => dated.includes(day)) : named;
  };
  let days: Wall[];
  switch (rule.freq) {
    case "DAILY": {
      const day = midnight + step * DAY;
      const date = new Date(day);
      const length = monthLength(date.getUTCFullYear(), date.getUTCMonth());
      const fits =
        inMonths(day) &&
        (!rule.byDay.length || rule.byDay.some((each) => each.day === date.getUTCDay())) &&
        (!rule.byMonthDay.length || rule.byMonthDay.some((each) => each === date.getUTCDate() || each === date.getUTCDate() - length - 1));
      days = fits ? [day] : [];
      break;
    }
    case "WEEKLY": {
      const week = midnight - ((start.getUTCDay() - rule.weekStart + 7) % 7) * DAY + step * 7 * DAY;
      const wanted = rule.byDay.length ? rule.byDay.map(({ day }) => day) : [start.getUTCDay()];
      days = Array.from({ length: 7 }, (_, i) => week + i * DAY).filter((day) => wanted.includes(new Date(day).getUTCDay()) && inMonths(day));
      break;
    }
    case "MONTHLY": {
      const month = start.getUTCFullYear() * 12 + start.getUTCMonth() + step;
      days = ofMonth(Math.floor(month / 12), month % 12).filter(inMonths);
      break;
    }
    case "YEARLY": {
      const year = start.getUTCFullYear() + step;
      const months = rule.byMonth.length ? [...rule.byMonth].sort((a, b) => a - b).map((month) => month - 1) : rule.byDay.length || rule.byMonthDay.length ? Array.from({ length: 12 }, (_, i) => i) : [start.getUTCMonth()];
      // Ay verilmemişse "yılın 20. pazartesisi" gibi sayılar ay içinde değil yıl içindedir.
      if (!rule.byMonth.length && rule.byDay.some(({ nth }) => nth !== undefined)) {
        const all = Array.from({ length: Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY) }, (_, i) => Date.UTC(year, 0, i + 1));
        days = all.filter((day, i) =>
          rule.byDay.some(({ day: weekday, nth }) => new Date(day).getUTCDay() === weekday && (nth === undefined || nth === Math.floor(i / 7) + 1 || nth === -(Math.floor((all.length - 1 - i) / 7) + 1))),
        );
      } else days = months.flatMap((month) => ofMonth(year, month));
    }
  }
  if (!rule.bySetPos.length) return days;
  return days.filter((_, i) => rule.bySetPos.includes(i + 1) || rule.bySetPos.includes(i - days.length));
}

/** Bir dönem en çok kaç gün sürer; geçmişteki dönemler buna göre atlanır. */
const LONGEST = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 };

/** `first` ile başlayan kuralın `[from, to]` arasına düşen başlangıçları. */
export function turnsOf(rule: Rule, first: Wall, from: Wall, to: Wall, until = rule.until?.wall ?? Infinity): Wall[] {
  const clock = ((first % DAY) + DAY) % DAY;
  const found: Wall[] = [];
  let count = 0;
  // Sayılı tekrarda baştan saymak gerekir; ötekinde uzak geçmiş atlanır.
  const skip = rule.count === undefined ? Math.max(0, Math.floor((from - first) / (LONGEST[rule.freq] * rule.interval * DAY)) - 1) : 0;
  for (let step = 0; step < MOST_STEPS; step++) {
    const turn = skip + step;
    const days = daysOf(rule, first, turn);
    for (const day of days) {
      const at = day + clock;
      if (at < first) continue;
      if (at > until || at > to || (rule.count !== undefined && count >= rule.count)) return found;
      count++;
      if (at >= from) found.push(at);
    }
    // Gün çıkmayan dönemler (31 Şubat gibi) sonsuza kadar aranmaz.
    if (!days.length && first + turn * rule.interval * LONGEST[rule.freq] * DAY * 0.9 > to) return found;
  }
  return found;
}

const formats = new Map<string, Intl.DateTimeFormat | null>();
function formatOf(id: string): Intl.DateTimeFormat | null {
  let format = formats.get(id);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: id, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    } catch {
      format = null;
    }
    formats.set(id, format);
  }
  return format;
}
function wallIn(format: Intl.DateTimeFormat, time: number): Wall {
  const parts: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(time)) parts[type] = Number(value);
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!);
}

/** Dosyadaki tanıma göre o andaki fark. */
function offsetFrom(shifts: Shift[], wall: Wall): number {
  let best = { at: -Infinity, offset: 0 };
  for (const { start, offset, rule } of shifts) {
    const at = rule ? (turnsOf(rule, start, wall - 800 * DAY, wall).at(-1) ?? (start <= wall ? start : undefined)) : start <= wall ? start : undefined;
    if (at !== undefined && at >= best.at) best = { at, offset };
  }
  return best.at === -Infinity ? (shifts[0]?.offset ?? 0) : best.offset;
}

/** Duvar saatini gerçek ana çevirir. Dilimi bilinmiyorsa bu bilgisayarın saati sayılır. */
function toTime({ wall, zone }: Pick<Moment, "wall" | "zone">, zones: Feed["zones"]): number {
  if (zone && "utc" in zone) return wall;
  const format = zone && formatOf(zone.id);
  if (format) {
    // İkinci adım, yaz saatine geçilen günlerde ilk tahmini düzeltir.
    let time = wall - (wallIn(format, wall) - wall);
    time = wall - (wallIn(format, time) - time);
    return time;
  }
  const own = zone && zones.get(zone.id);
  if (own) return wall - offsetFrom(own, wall);
  const date = new Date(wall);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes()).getTime();
}

const two = (value: number) => String(value).padStart(2, "0");
const dayText = (wall: Wall) => new Date(wall).toISOString().slice(0, 10);
const localText = (time: number) => {
  const date = new Date(time);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
};

/** `from` ile `to` günleri (ikisi de içinde) arasında görünen etkinlikler, sırasıyla. */
export function happenings(feed: Feed, from: string, to: string): Happening[] {
  const first = Date.parse(`${from}T00:00Z`);
  const last = Date.parse(`${to}T00:00Z`) + DAY;
  const found: Happening[] = [];
  const same = (a: Moment, b: { wall: Wall; day: boolean; zone: Zone }) => (a.day || b.day ? dayText(a.wall) === dayText(b.wall) : toTime(a, feed.zones) === toTime(b, feed.zones));
  const replaced = new Map<string, Moment[]>();
  for (const { uid, replaces } of feed.entries) if (replaces) replaced.set(uid, [...(replaced.get(uid) ?? []), replaces]);

  for (const entry of feed.entries) {
    const { start, length, rule, extra, uid, title, place } = entry;
    if (entry.cancelled) continue;
    // Saat dilimi farkı bir güne kadar kaydırabilir; kesin süzme aşağıda yapılır.
    const [low, high] = [first - length - DAY, last + DAY];
    const starts: Moment[] = [];
    if (rule && !entry.replaces) {
      // Bitiş genelde UTC verilir; etkinliğin kendi saatine çevrilip karşılaştırılır.
      const { until } = rule;
      const end = !until ? Infinity : until.day ? until.wall + DAY - 1 : until.zone && start.zone && "id" in start.zone ? until.wall + (start.wall - toTime(start, feed.zones)) + 60 * MINUTE : until.wall;
      const strict = until && !until.day ? toTime(until, feed.zones) : Infinity;
      for (const wall of turnsOf(rule, start.wall, low, high, end)) {
        const at = { ...start, wall };
        if (start.day || toTime(at, feed.zones) <= strict) starts.push(at);
      }
    } else if (start.wall >= low && start.wall <= high) starts.push(start);
    for (const at of extra) if (at.wall >= low && at.wall <= high && !starts.some((each) => same(each, at))) starts.push(at);
    const others = entry.replaces ? [] : (replaced.get(uid) ?? []);
    for (const at of starts) {
      if (entry.skipped.some((each) => same(each, at)) || others.some((each) => same(each, at))) continue;
      let begins: string;
      let ends: string | undefined;
      if (at.day) {
        begins = dayText(at.wall);
        // Bitiş günü dosyada etkinliğe dahil değildir.
        const until = dayText(at.wall + Math.max(DAY, length) - DAY);
        if (until > begins) ends = until;
      } else {
        const time = toTime(at, feed.zones);
        begins = localText(time);
        if (length > 0) ends = localText(time + length);
      }
      if (begins.slice(0, 10) <= to && lastDay({ start: begins, end: ends }) >= from) found.push({ uid, title, place, start: begins, ...(ends && { end: ends }) });
    }
  }
  return found.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)));
}

/** Etkinliğin göründüğü son gün. Gece yarısında biten, ertesi güne sayılmaz. */
export function lastDay({ start, end }: { start: string; end?: string }): string {
  if (!end) return start.slice(0, 10);
  if (end > start && end.endsWith("T00:00")) return dayText(Date.parse(`${end.slice(0, 10)}T00:00Z`) - DAY);
  return end.slice(0, 10);
}
