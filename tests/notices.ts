import { vi } from "vitest";
import type { Allowed, Notice } from "../src/reminders/plan";

/** macOS'in yerine geçen bildirimler. */
export function fakeNotices(allowed: Allowed = "unsupported") {
  let run = () => {};
  const waiting: { page: string; action: string }[] = [];
  return {
    allowed: vi.fn(async () => allowed),
    ask: vi.fn(async () => allowed),
    plan: vi.fn(async (_: Notice[], __: { done: string; later: string }, ___: string, ____: string) => {}),
    show: vi.fn(async (_: Notice) => {}),
    answers: vi.fn(async () => waiting.splice(0)),
    onAnswer: vi.fn(async (listener: () => void) => {
      run = listener;
      return () => {};
    }),
    settings: vi.fn(async () => {}),
    /** Kullanıcı bildirimdeki düğmeye basar. */
    answer(page: string, action: string) {
      waiting.push({ page, action });
      run();
    },
    waiting,
  };
}
