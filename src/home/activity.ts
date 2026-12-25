import { addDays, dayDate, dayId } from "../editor/dates";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";

/** Bir günde bitirilen iş sayısı ve sayfaların kaç kez kaydedildiği. */
export interface Day {
  done: number;
  pages: Record<string, number>;
}
export type Activity = Record<string, Day>;

export const ACTIVITY = "activity";
const KEPT_DAYS = 70;

const record = (value: unknown) => (typeof value === "object" && value && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

export const readActivity = (value: Json | undefined): Activity =>
  Object.fromEntries(
    Object.entries(record(value)).map(([day, saved]) => {
      const { done, pages } = record(saved);
      return [day, { done: Math.max(0, count(done)), pages: Object.fromEntries(Object.entries(record(pages)).map(([id, times]) => [id, count(times)])) }];
    }),
  );

/** Bugüne ekler; eski günler atılır. */
export function logActivity(all: Activity, change: { done?: number; page?: string }, now = new Date()): Activity {
  const today = dayId(now);
  const oldest = dayId(addDays(now, -KEPT_DAYS));
  const { done, pages } = all[today] ?? { done: 0, pages: {} };
  return {
    ...Object.fromEntries(Object.entries(all).filter(([day]) => day >= oldest)),
    [today]: {
      done: Math.max(0, done + (change.done ?? 0)),
      pages: change.page ? { ...pages, [change.page]: (pages[change.page] ?? 0) + 1 } : pages,
    },
  };
}

/** `ago` hafta önceki yedi gün. `first` haftanın ilk günüdür: 1 pazartesi, 7 pazar. */
export function weekDays(now: Date, ago = 0, first = 1): string[] {
  const today = dayDate(dayId(now));
  const start = addDays(today, -((today.getDay() - (first % 7) + 7) % 7) - 7 * ago);
  return Array.from({ length: 7 }, (_, i) => dayId(addDays(start, i)));
}

export interface Week {
  days: { day: string; done: number }[];
  done: number;
  before: number;
  /** En çok yazılan sayfa. */
  busiest?: string;
}

export function readWeek(all: Activity, now: Date, ago: number, exists: (page: string) => boolean, first = 1): Week {
  const doneOn = (day: string) => all[day]?.done ?? 0;
  const days = weekDays(now, ago, first);
  const pages = new Map<string, number>();
  for (const day of days) for (const [id, times] of Object.entries(all[day]?.pages ?? {})) if (exists(id)) pages.set(id, (pages.get(id) ?? 0) + times);
  const sum = (list: string[]) => list.reduce((total, day) => total + doneOn(day), 0);
  return {
    days: days.map((day) => ({ day, done: doneOn(day) })),
    done: sum(days),
    before: sum(weekDays(now, ago + 1, first)),
    busiest: [...pages].sort((a, b) => b[1] - a[1])[0]?.[0],
  };
}

/** O günler arasında açılan sayfalar, yenisi önde; veritabanı satırları sayılmaz. */
export const pagesMade = (space: Workspace, first: string, last: string): Page[] =>
  space
    .livePages()
    .filter(({ created_at, parent, template }) => {
      if (template || !created_at || (parent !== null && space.page(parent)?.kind === "database")) return false;
      const day = dayId(new Date(created_at));
      return day >= first && day <= last;
    })
    .sort((a, b) => b.created_at - a.created_at);
