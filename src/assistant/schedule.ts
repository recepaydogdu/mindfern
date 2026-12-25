import type { MessageKey } from "../i18n";
import { firstDayOfWeek } from "../i18n/region";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";

/** Asistanın belli gün ve saatte kendiliğinden yaptığı iş. */
export interface Routine {
  id: string;
  name: string;
  prompt: string;
  /** 0 pazar, 6 cumartesi. */
  days: number[];
  /** Yerel saat, `08:00`. */
  time: string;
  on: boolean;
  /** Sonuçların altına yazıldığı sayfa, ya da `today`: o günün sayfasının sonu. Yoksa ilk çalışmada açılır. */
  page?: string;
  /** Yeni sayfa açmadan, seçilen sayfanın sonuna yazar. */
  end?: boolean;
  /** Kurulduğu ya da açıldığı an; öncesi kaçırılmış sayılmaz. */
  since: number;
  /** Son çalıştığı an. */
  last?: number;
}
export type Draft = Pick<Routine, "name" | "prompt" | "days" | "time" | "page" | "end">;
/** Asistanın kullanıcı hakkında güncel tuttuğu sayfa. */
export interface Brain {
  page?: string;
  on: boolean;
  since: number;
  last?: number;
}

export const TODAY = "today";

const ROUTINES = "routines";
const BRAIN = "brain";
export const BRAIN_TIMES = ["08:00", "21:00"];
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const MOST_ROUTINES = 30;
export const isClock = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const READY = {
  morning: { days: EVERY_DAY, time: "08:00" },
  evening: { days: EVERY_DAY, time: "21:00" },
  week: { days: [0], time: "18:00" },
  unfinished: { days: [3], time: "12:00" },
} as const;
export type Ready = keyof typeof READY;
export const READIES = Object.keys(READY) as Ready[];
export const readyDraft = (id: Ready, t: (key: MessageKey) => string): Draft => ({ name: t(`routine.${id}`), prompt: t(`routine.${id}.ask`), days: [...READY[id].days], time: READY[id].time });

const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown) => (typeof value === "string" ? value : "");
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

export function readRoutines(space: Workspace): Routine[] {
  const saved = space.setting(ROUTINES);
  return (Array.isArray(saved) ? saved : []).map(record).flatMap((raw) => {
    if (!text(raw.id) || !isClock(raw.time)) return [];
    const days = (Array.isArray(raw.days) ? raw.days : []).filter((day): day is number => EVERY_DAY.includes(day as number));
    return [{ id: text(raw.id), name: text(raw.name), prompt: text(raw.prompt), days, time: raw.time, on: raw.on === true, page: text(raw.page) || undefined, ...(raw.end === true && { end: true }), since: time(raw.since) ?? 0, last: time(raw.last) }];
  });
}
export function readBrain(space: Workspace): Brain {
  const raw = record(space.setting(BRAIN));
  return { page: text(raw.page) || undefined, on: raw.on === true, since: time(raw.since) ?? 0, last: time(raw.last) };
}
// `undefined` alanlar kayda girmez.
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as NonNullable<Json>;
export const writeRoutines = (space: Workspace, list: readonly Routine[]) => space.putSetting(ROUTINES, plain(list));
export const writeBrain = (space: Workspace, change: Partial<Brain>) => space.putSetting(BRAIN, plain({ ...readBrain(space), ...change }));

export function changeRoutine(space: Workspace, id: string, change: Partial<Routine>) {
  writeRoutines(space, readRoutines(space).map((each) => (each.id === id ? { ...each, ...change } : each)));
}
export function addRoutine(space: Workspace, draft: Draft, on = true): Routine {
  const made: Routine = { ...draft, id: crypto.randomUUID(), on, since: Date.now() };
  writeRoutines(space, [...readRoutines(space), made]);
  return made;
}

/**
 * Bugün saati gelmiş ama henüz yapılmamış iş. Uygulama o saatte kapalıysa gün bitmeden
 * açılınca bir kez yapılır; geçmiş günlerinki yapılmaz.
 */
export function isDue({ days, times, since, last }: { days: readonly number[]; times: readonly string[]; since: number; last?: number }, now: Date): boolean {
  if (!days.includes(now.getDay())) return false;
  return times.some((clock) => {
    const [hour, minute] = clock.split(":").map(Number) as [number, number];
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).getTime();
    return at <= now.getTime() && at > since && at > (last ?? 0);
  });
}

/** Haftanın ilk gününden başlayarak günler. */
export const weekDays = (language: string) => EVERY_DAY.map((day) => (day + firstDayOfWeek(language)) % 7);
