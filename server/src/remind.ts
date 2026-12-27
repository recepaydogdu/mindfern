import type { Language } from "../../src/i18n";
import { readRegion, setRegion } from "../../src/i18n/region";
import { minuteId } from "../../src/editor/dates";
import { type Notice, SNOOZED, taskNotices } from "../../src/reminders/turns";
import type { Json, Page } from "../../src/store/types";
import { Workspace } from "../../src/store/workspace";
import { KEPT_FOR } from "./push";
import type { Sql } from "./sql";
import type { Store } from "./store";
import { wordsIn } from "./words";

/*
 * Vakti gelen işler. Hesabı uygulamanın kendisi yapar (`src/reminders/turns.ts`); burada yalnız defterden gereken satırlar
 * okunur ve kişinin saatiyle sunucunun saati birbirine çevrilir.
 */

/** Bildirimlerin yazılacağı dil ve kişinin saati. */
export interface Place {
  zone: string;
  lang: Language;
  /** Ayarlar'daki 12 ya da 24 saat seçimi. */
  clock?: Json;
}

const clocks = new Map<string, Intl.DateTimeFormat>();
function clockIn(zone: string) {
  let found = clocks.get(zone);
  if (!found) clocks.set(zone, (found = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })));
  return found;
}
export function isZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length > 60) return false;
  try {
    clockIn(zone);
    return true;
  } catch {
    return false;
  }
}
const partsIn = (time: number, zone: string) => Object.fromEntries(clockIn(zone).formatToParts(time).map(({ type, value }) => [type, Number(value)])) as Record<"year" | "month" | "day" | "hour" | "minute", number>;
/** O anda kişinin duvar saatinde yazan. Yerel saatli bir tarih olarak verilir: hesaplar tarihin yerel alanlarını okur. */
export function wallOf(time: number, zone: string): Date {
  const { year, month, day, hour, minute } = partsIn(time, zone);
  return new Date(year, month - 1, day, hour, minute);
}
/** Duvar saatinde `2026-12-25T14:30` yazacağı an. Saatin ileri alındığı gece hiç gelmeyen dakika, atlandığı kadar sonraya düşer. */
export function momentOf(wall: string, zone: string): number {
  const wanted = Date.parse(`${wall}:00Z`);
  // Okunamayan zaman; hiçbir andan sonra sayılmaz.
  if (Number.isNaN(wanted)) return wanted;
  const shown = (time: number) => {
    const { year, month, day, hour, minute } = partsIn(time, zone);
    return Date.UTC(year, month - 1, day, hour, minute);
  };
  let time = wanted;
  for (let i = 0; i < 3; i++) time += wanted - shown(time);
  if (shown(time) === wanted) return time;
  // Üç denemede oturmadıysa o dakika yoktur; geçişten önceki saatle sayılır.
  const before = wanted - 24 * 60 * 60 * 1000;
  return wanted - (shown(before) - before);
}

const REMINDED = `instr(props, '"remind":') > 0`;
/** Hatırlatması olan satırlar bununla, bütün sayfalar okunmadan bulunur. Yalnız bildirim açıkken durur. */
export const indexReminders = (sql: Sql, on: boolean) => void sql.run(on ? `CREATE INDEX IF NOT EXISTS reminded ON pages (id) WHERE ${REMINDED}` : "DROP INDEX IF EXISTS reminded");

/** Hatırlatması olan satırlar ve üstlerindeki sayfalar. `only` verilirse yalnız o satırlar. */
function notesOf(store: Store, only?: string[]): Workspace {
  const { sql } = store;
  const rows = only ? sql.run(`SELECT id, parent FROM pages WHERE id IN (SELECT value FROM json_each(?)) AND ${REMINDED}`, JSON.stringify(only)) : sql.run(`SELECT id, parent FROM pages WHERE ${REMINDED}`);
  const wanted = new Set(rows.map(({ id }) => id as string));
  let above = new Set(rows.flatMap(({ parent }) => (parent === null ? [] : [parent as string])));
  while (above.size) {
    const next = [...above].filter((id) => !wanted.has(id));
    for (const id of next) wanted.add(id);
    above = new Set(next.length ? sql.run("SELECT parent FROM pages WHERE id IN (SELECT value FROM json_each(?)) AND parent IS NOT NULL", JSON.stringify(next)).map(({ parent }) => parent as string) : []);
  }
  const pages = wanted.size ? (store.records("pages", "id IN (SELECT value FROM json_each(?))", JSON.stringify([...wanted])) as unknown as Page[]) : [];
  const settings = Object.fromEntries(store.records("settings", "id = ?", SNOOZED).map(({ id, value }) => [id, value!]));
  return new Workspace({ pages, settings }, { apply: async () => {}, content: async () => null });
}

/** Saat geri alınınca aynı dakika iki kez yaşanır; hesap biraz geriden başlar, hangisinin geçtiğine anına bakılıp karar verilir. */
const BACK = 3 * 60 * 60 * 1000;
export interface Due extends Notice {
  page: string;
}
/**
 * `from`dan sonra gelecek hatırlatmaların vakti gelmiş olanları ve sıradakinin anı. Geçmişe kurulan hatırlatma
 * (vaktinden sonra yazılmış iş) ve fazla gecikmiş olan gönderilmez.
 */
export function dueNow(store: Store, { zone, lang, clock }: Place, from: number, now: number, only?: string[]): { due: Due[]; next?: number } {
  const space = notesOf(store, only);
  setRegion(readRegion(clock, undefined));
  const found = taskNotices({ space, t: wordsIn(lang), language: lang, now: wallOf(from - BACK, zone) })
    .map((notice) => ({ ...notice, page: notice.id.split("|")[0]!, moment: momentOf(notice.at!, zone) }))
    .filter(({ moment }) => moment > from);
  const snoozed = new Set(Object.values((space.setting(SNOOZED) ?? {}) as Record<string, unknown>));
  const isFresh = ({ page, at, moment }: (typeof found)[number]) => now - moment < KEPT_FOR && (snoozed.has(at) || minuteId(wallOf(Math.min(Math.max(space.page(page)!.edited_at, 0), now), zone)) <= at!);
  const later = found.filter(({ moment }) => moment > now).map(({ moment }) => moment);
  return {
    due: found.filter((each) => each.moment <= now && isFresh(each)).sort((a, b) => a.moment - b.moment).map(({ moment: _, ...notice }) => notice),
    ...(later.length && { next: later.reduce((a, b) => Math.min(a, b)) }),
  };
}
