import { type DateValue, DATABASE, type Field, isDone, readFields, valueOf } from "../database/model";
import { repeated } from "../database/repeat";
import { dateLabel, timeLabel } from "../database/values";
import { type CalendarEvent, type Calendars } from "../calendar/calendars";
import { lastDay } from "../calendar/ics";
import { addDays, dayDate, dayId } from "../editor/dates";
import { type Item, minuteId, readItems } from "../home/agenda";
import type { Language, Translate } from "../i18n";
import { isSample } from "../samples/mark";
import type { Json, Page } from "../store/types";
import { isClock } from "../assistant/schedule";
import type { Workspace } from "../store/workspace";

export type Allowed = "granted" | "denied" | "undecided" | "unsupported";

/** Sisteme kurulan bildirim. Kimliğin ilk parçası açılacak sayfadır. */
export interface Notice {
  id: string;
  /** Yerel saatle `2026-12-25T14:30`; yoksa hemen gösterilir. */
  at: string | null;
  title: string;
  body: string;
  kind: "task" | "event" | "digest";
}

/** Saati olmayan tarihin hatırlatması bu saatte gelir. */
const ALL_DAY_CLOCK = "09:00";
/** macOS'e aynı anda kurulan en çok bildirim; kalanı zamanı yaklaştıkça kurulur. */
export const MOST = 60;
/** Tekrarlayan bir işin önceden kurulan en çok günü. */
const MOST_TURNS = 14;
const DIGEST_DAYS = 7;
const NAMED = 3;

export const DIGESTS = ["morning", "evening", "habits"] as const;
export type Digest = (typeof DIGESTS)[number];
const DIGEST_CLOCKS: Record<Digest, string> = { morning: "09:00", evening: "20:00", habits: "21:00" };
export const DIGEST_SETTING = "digests";
/** Bildirimden "bir saat sonra" denen satırlar ve yeni zamanları. */
export const SNOOZED = "snoozed";

export const NOTICE_SETTING = "notices";
/** Etkinlikten kaç dakika önce haber verilebileceği; 0 başlarken. */
export const EVENT_LEADS = [0, 5, 10, 30, 60];
export interface NoticeChoices {
  /** Kapalıysa hiçbir bildirim kurulmaz. */
  on: boolean;
  clocks: Record<Digest, string>;
  /** Abone olunan takvimlerin etkinlikleri için; boşsa haber verilmez. */
  event?: number;
}

const record = (value: Json | undefined) => (typeof value === "object" && value && !Array.isArray(value) ? value : {});
export const readDigests = (value: Json | undefined): ReadonlySet<Digest> => new Set(DIGESTS.filter((name) => record(value)[name] === true));
export function readNotices(value: Json | undefined): NoticeChoices {
  const { off, clocks, event } = record(value) as Record<string, Json>;
  const saved = record(clocks) as Record<string, Json>;
  return {
    on: off !== true,
    clocks: Object.fromEntries(DIGESTS.map((name) => [name, isClock(saved[name]) ? saved[name] : DIGEST_CLOCKS[name]])) as Record<Digest, string>,
    ...(EVENT_LEADS.includes(event as number) && { event: event as number }),
  };
}
export const writeNotices = (space: Workspace, { on, clocks, event }: NoticeChoices) => space.putSetting(NOTICE_SETTING, { ...(!on && { off: true }), clocks, ...(event !== undefined && { event }) });
export const readSnoozed = (value: Json | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

/** Hatırlatmanın geleceği dakika. */
export function remindAt(start: string, minutes: number): string {
  const date = new Date(start.length > 10 ? start : `${start}T${ALL_DAY_CLOCK}`);
  // Günler takvimden sayılır; saat değişen gecede bir gün önce yine aynı saattir.
  return minuteId(new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes() - minutes));
}

/** Tekrarın `from` anından sonraya düşen hatırlatmaları: tarihin o günkü hâli ve zamanı. */
function* turns(value: DateValue & { remind: number }, from: string): Generator<{ value: DateValue; at: string }> {
  const { start, repeat, remind } = value;
  for (let turn = 0; turn < 10_000; turn++) {
    const next = turn && repeat ? repeated(start, repeat.every * turn, repeat.unit) : start;
    const at = remindAt(next, remind);
    if (at > from) yield { value: { start: next }, at };
    if (!repeat) return;
  }
}

interface Reminded {
  row: Page;
  value: DateValue & { remind: number };
  done?: boolean;
}

/** Hatırlatması olan, bitmemiş satırlar. */
export function reminded(space: Workspace): Reminded[] {
  return space
    .livePages()
    .filter((page) => page.kind === DATABASE && !page.template)
    .flatMap((database) => {
      const fields = readFields(database.fields);
      const dates = fields.filter(({ type }) => type === "date");
      if (!dates.length) return [];
      return space.children(database.id).flatMap((row) => {
        if (row.template || isSample(row)) return [];
        const values = dates.map((field) => valueOf(row, field) as DateValue | undefined).filter((value) => value?.remind !== undefined);
        if (!values.length) return [];
        const done = isDone(row, fields);
        return done ? [] : values.map((value) => ({ row, value: value as Reminded["value"], done }));
      });
    });
}

/** Kısa, kararlı özet: içerik değişince bildirimin kimliği de değişir. */
const hash = (text: string) => {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = (Math.imul(value, 33) ^ text.charCodeAt(i)) >>> 0;
  return value.toString(36);
};
const notice = (page: string, at: string, title: string, body: string, kind: Notice["kind"]): Notice => ({ id: `${page}|${at}|${hash(`${title}\n${body}\n${kind}`)}`, at, title, body, kind });

interface Setup {
  space: Workspace;
  calendars?: Pick<Calendars, "between">;
  t: Translate;
  language: Language;
  now: Date;
  /** Sayfalarda işaretlenmemiş yapılacaklar; sabah özetinde sayılır. */
  todos?: readonly string[];
}

/** Bundan sonra gelecek bildirimler, en yakını başta. */
export function planNotices({ space, calendars, t, language, now, todos = [] }: Setup): Notice[] {
  const { on, clocks, event: lead } = readNotices(space.setting(NOTICE_SETTING));
  if (!on) return [];
  const from = minuteId(now);
  const list: Notice[] = [];
  const rows = reminded(space);
  const name = (row: Page) => row.title || t("page.untitled");
  const place = (row: Page) => space.page(row.parent!)?.title;
  for (const { row, value, done } of rows) {
    let made = 0;
    for (const { value: turn, at } of turns(value, from)) {
      const when = dateLabel(turn, language, new Date(at));
      list.push(notice(row.id, at, name(row), [when, place(row)].filter(Boolean).join(" · "), done === undefined ? "event" : "task"));
      if (++made === MOST_TURNS) break;
    }
  }
  const byRow = new Map(rows.map((each) => [each.row.id, each]));
  for (const [id, at] of Object.entries(readSnoozed(space.setting(SNOOZED)))) {
    const found = byRow.get(id);
    if (found && at > from) list.push(notice(id, at, name(found.row), t("notice.again"), found.done === undefined ? "event" : "task"));
  }
  if (lead !== undefined && calendars) {
    for (const event of calendars.between(dayId(now), dayId(addDays(now, DIGEST_DAYS)))) {
      if (event.start.length <= 10) continue;
      const at = remindAt(event.start, lead);
      if (at > from) list.push(notice("", at, event.title || t("event.untitled"), [timeLabel(event.start.slice(11), language), event.calendar.name].filter(Boolean).join(" · "), "digest"));
    }
  }
  const digests = readDigests(space.setting(DIGEST_SETTING));
  if (digests.size) {
    const items = readItems(space);
    for (let i = 0; i < DIGEST_DAYS; i++) {
      const day = dayId(addDays(now, i));
      for (const which of digests) {
        const at = `${day}T${clocks[which]}`;
        if (at <= from) continue;
        const digest = which === "habits" ? habitDigest(items, day, t) : dayDigest(items, calendars, which === "morning" ? day : dayId(addDays(dayDate(day), 1)), which, t, language, which === "morning" ? todos : []);
        if (digest) list.push(notice("", at, digest.title, digest.body, "digest"));
      }
    }
  }
  return list.sort((a, b) => (a.at! < b.at! ? -1 : a.at! > b.at! ? 1 : 0)).slice(0, MOST);
}

/** Kimliğin başındaki alanla sayfayı ayıran im. Sayfa kimliklerinde geçmez. */
const IN = "/";
/** Bildirimin geldiği alan ve sayfa; alanı yazmayan bildirim açık alanındır. */
export function readKey(key: string): { space?: string; page: string } {
  const at = key.indexOf(IN);
  return at < 0 ? { page: key } : { space: key.slice(0, at), page: key.slice(at + 1) };
}
/** Bildirimleri alanına bağlar; ad verilirse bildirimde o da yazar. */
export const inSpace = (list: Notice[], space: string, name?: string): Notice[] =>
  list.map((each) => ({
    ...each,
    id: `${space}${IN}${each.id}${name ? hash(name) : ""}`,
    ...(name && (each.kind === "digest" ? { title: `${each.title} · ${name}` } : { body: `${name} · ${each.body}` })),
  }));
/** Bütün alanların bildirimlerinden, macOS'in alabileceği kadar en yakını. */
export const nearest = (lists: Notice[][]): Notice[] => lists.flat().sort((a, b) => (a.at! < b.at! ? -1 : a.at! > b.at! ? 1 : 0)).slice(0, MOST);

/** İş ya da etkinlik o gün var mı? Varsa saatini verir. */
function onDay({ value }: Item, day: string): string | undefined {
  if (!value) return undefined;
  const { start, repeat } = value;
  const first = start.slice(0, 10);
  const last = (value.end ?? start).slice(0, 10);
  if (day < first) return undefined;
  if (day <= last) return day === first ? start.slice(11) : "";
  if (!repeat) return undefined;
  const span = Math.round((dayDate(last).getTime() - dayDate(first).getTime()) / 86_400_000);
  for (let turn = 1; turn < 10_000; turn++) {
    const next = repeated(first, repeat.every * turn, repeat.unit);
    if (next > day) return undefined;
    if (day <= dayId(addDays(dayDate(next), span))) return day === next ? start.slice(11) : "";
  }
  return undefined;
}

const some = (names: string[], t: Translate) =>
  names.length > NAMED ? t("notice.more", { names: names.slice(0, NAMED).join(", "), count: String(names.length - NAMED) }) : names.join(", ");

function dayDigest(items: Item[], calendars: Setup["calendars"], day: string, which: "morning" | "evening", t: Translate, language: Language, todos: readonly string[]) {
  const clockOf = (event: CalendarEvent) => (event.start.startsWith(day) ? event.start.slice(11) : "");
  const found = [
    ...items.filter(({ done }) => done !== true).flatMap((item) => {
      const clock = onDay(item, day);
      return clock === undefined ? [] : [{ clock, title: item.row.title || t("page.untitled") }];
    }),
    ...(calendars?.between(day, day) ?? []).filter((event) => lastDay(event) >= day).map((event) => ({ clock: clockOf(event), title: event.title || t("event.untitled") })),
  ].sort((a, b) => a.clock.localeCompare(b.clock));
  found.push(...todos.map((title) => ({ clock: "", title })));
  if (!found.length) return undefined;
  const names = found.map(({ clock, title }) => (clock ? `${timeLabel(clock, language)} ${title}` : title));
  return { title: t(which === "morning" ? "notice.today" : "notice.tomorrow", { count: String(found.length) }), body: some(names, t) };
}

/**
 * Alışkanlık iki türlü tutulur: her gün ya da her hafta tekrarlanan iş, bir de her günü bir satır,
 * her alışkanlığı bir kutu olan tablo (hazır "Alışkanlık takibi" şablonu gibi).
 */
export function habitsLeft(items: Item[], day: string, t: Translate): string[] {
  return items.flatMap((item) => {
    const { row, fields, value } = item;
    if (!value) return [];
    const boxes = fields.filter(({ type }: Field) => type === "check");
    if (boxes.length > 1 && !fields.some(({ type }) => type === "status")) {
      return value.start.slice(0, 10) === day && !value.end ? boxes.filter((box) => valueOf(row, box) !== true).map((box) => box.name || t("page.untitled")) : [];
    }
    const often = ["day", "weekday", "week"].includes(value.repeat?.unit ?? "");
    return often && item.done === false && onDay(item, day) !== undefined ? [row.title || t("page.untitled")] : [];
  });
}

function habitDigest(items: Item[], day: string, t: Translate) {
  const left = habitsLeft(items, day, t);
  return left.length ? { title: t("notice.habits", { count: String(left.length) }), body: some(left, t) } : undefined;
}

/** Zamanı `(from, to]` arasında kalmış hatırlatmalar; bildirimi görülmemiş olabilir. */
export function dueBetween(space: Workspace, from: Date, to: Date): { row: Page; value: DateValue; at: string; task: boolean }[] {
  const [low, high] = [minuteId(from), minuteId(to)];
  if (low >= high) return [];
  const rows = reminded(space);
  const snoozed = readSnoozed(space.setting(SNOOZED));
  const found = rows.flatMap(({ row, value, done }) => {
    const late = snoozed[row.id];
    const again = late && late > low && late <= high ? [{ row, value: { start: value.start }, at: late, task: done !== undefined }] : [];
    let last: { value: DateValue; at: string } | undefined;
    for (const turn of turns(value, low)) {
      if (turn.at > high) break;
      last = turn;
    }
    // Geçmişe kurulan hatırlatma kaçmış sayılmaz.
    return last && minuteId(new Date(row.edited_at)) <= last.at ? [{ row, value: last.value, at: last.at, task: done !== undefined }, ...again] : again;
  });
  return [...new Map(found.sort((a, b) => a.at.localeCompare(b.at)).map((each) => [each.row.id, each])).values()];
}
