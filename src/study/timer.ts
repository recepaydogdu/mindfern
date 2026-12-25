export type Phase = "work" | "rest" | "long";
export const MINUTES: Record<Phase, number> = { work: 25, rest: 5, long: 15 };
const ROUNDS = 4;

/** Odak sayacı. Saate göre işler; bilgisayar uyusa da kalan süre doğru çıkar. */
export interface Timer {
  phase: Phase;
  /** Bitirilen çalışma turu. */
  done: number;
  /** Biteceği an; durdurulmuşsa yoktur. */
  ends?: number;
  /** Durdurulduğunda kalan süre. */
  left: number;
}

const begin = (phase: Phase, done: number, now: number): Timer => ({ phase, done, ends: now + MINUTES[phase] * 60_000, left: MINUTES[phase] * 60_000 });

export const startTimer = (now: number) => begin("work", 0, now);
export const leftOf = (timer: Timer, now: number) => (timer.ends === undefined ? timer.left : Math.max(0, timer.ends - now));
export const toggleTimer = (timer: Timer, now: number): Timer =>
  timer.ends === undefined ? { ...timer, ends: now + timer.left } : { ...timer, ends: undefined, left: leftOf(timer, now) };

/** Sıradaki bölüm; dört çalışmada bir ara uzundur. Aradan sonra çalışma, sen başlatana dek bekler. */
export function nextPhase({ phase, done }: Timer, now: number): Timer {
  if (phase !== "work") return { ...begin("work", done, now), ends: undefined };
  return begin((done + 1) % ROUNDS === 0 ? "long" : "rest", done + 1, now);
}

export const clock = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
