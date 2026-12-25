import { vi } from "vitest";
import type { Answer, Call } from "../src/mcp/gate";
import type { AppLink, LoginState } from "../src/shell/system";
import type { PlaceFit, PlaceInfo } from "../src/store/backend";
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

/** Girişte başlatma, notların klasörü ve bağlı uygulamalar. */
export const fakeMachine = () => ({
  mcp: {
    calls: vi.fn(async (): Promise<Call[]> => []),
    onCall: vi.fn(async (_: () => void) => () => {}),
    answer: vi.fn(async (_: number, __: Answer) => {}),
    publish: vi.fn(async (_: object) => {}),
    apps: vi.fn(async (): Promise<AppLink[]> => []),
    connect: vi.fn(async (_: string) => {}),
    disconnect: vi.fn(async (_: string) => {}),
    addToFile: vi.fn(async (_: string): Promise<string | null> => null),
    snippet: vi.fn(async () => "{}"),
  },
  updates: { check: vi.fn(async (): Promise<{ version: string; changes: unknown } | null> => null), load: vi.fn(async (_: (percent: number) => void) => {}), install: vi.fn(async () => {}) },
  login: { state: vi.fn(async () => "off" as LoginState), set: vi.fn(async (on: boolean): Promise<LoginState> => (on ? "on" : "off")), settings: vi.fn(async () => {}) },
  place: {
    info: vi.fn(async (): Promise<PlaceInfo> => ({ path: "/notlar", moved: false, database: 2_000_000, files: 500_000, file_count: 3, backups: 1_000_000 })),
    reveal: vi.fn(async () => {}),
    choose: vi.fn(async (_: string): Promise<string | null> => "/disk"),
    check: vi.fn(async (_: string | null): Promise<{ path: string; fit: PlaceFit }> => ({ path: "/disk/Mindfern", fit: "good" })),
    move: vi.fn(async (_: string | null) => true),
    onProgress: vi.fn(async (_: (percent: number) => void) => () => {}),
  },
});
