import { DATABASE, type DateValue, isDone, readFields, valueOf } from "../database/model";
import { repeated } from "../database/repeat";
import { dateLabel } from "../database/values";
import { minuteId } from "../editor/dates";
import type { Language, Translate } from "../i18n";
import { isSample } from "../samples/sample";
import { isStarterRow } from "../samples/starter";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";

/*
 * İşlerin ve etkinliklerin hatırlatma zamanları. Web sunucusu da (`server/src/remind.ts`) bunu kullanır; bu yüzden ekranla
 * ilgili hiçbir şey buradan çağrılmaz.
 */

/** Hatırlatmaların okuduğu kadar çalışma alanı. */
export type Notes = Pick<Workspace, "livePages" | "children" | "page" | "setting">;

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
/** Tekrarlayan bir işin önceden kurulan en çok günü. */
const MOST_TURNS = 14;
/** Bildirimden "bir saat sonra" denen satırlar ve yeni zamanları. */
export const SNOOZED = "snoozed";

export const record = (value: Json | undefined) => (typeof value === "object" && value && !Array.isArray(value) ? value : {});
export const readSnoozed = (value: Json | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(record(value)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

/** Hatırlatmanın geleceği dakika. */
export function remindAt(start: string, minutes: number): string {
  const date = new Date(start.length > 10 ? start : `${start}T${ALL_DAY_CLOCK}`);
  // Günler takvimden sayılır; saat değişen gecede bir gün önce yine aynı saattir.
  return minuteId(new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes() - minutes));
}

/** Tekrarın `from` anından sonraya düşen hatırlatmaları: tarihin o günkü hâli ve zamanı. */
export function* turns(value: DateValue & { remind: number }, from: string): Generator<{ value: DateValue; at: string }> {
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
export function reminded(space: Notes): Reminded[] {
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
        // Başlangıç örneği kendiliğinden bildirim göndermez; kişi hatırlatma koyarsa artık örnek değildir.
        if (!values.length || isStarterRow(row)) return [];
        const done = isDone(row, fields);
        return done ? [] : values.map((value) => ({ row, value: value as Reminded["value"], done }));
      });
    });
}

/** Kısa, kararlı özet: içerik değişince bildirimin kimliği de değişir. */
export const hash = (text: string) => {
  let value = 5381;
  for (let i = 0; i < text.length; i++) value = (Math.imul(value, 33) ^ text.charCodeAt(i)) >>> 0;
  return value.toString(36);
};
export const notice = (page: string, at: string, title: string, body: string, kind: Notice["kind"]): Notice => ({ id: `${page}|${at}|${hash(`${title}\n${body}\n${kind}`)}`, at, title, body, kind });

/** Bundan sonra gelecek hatırlatmalar, ertelenenlerle birlikte. */
export function taskNotices({ space, t, language, now }: { space: Notes; t: Translate; language: Language; now: Date }): Notice[] {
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
  return list;
}
