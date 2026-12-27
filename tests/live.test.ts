// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listen } from "../src/store/live";
import type { Outbox } from "../src/store/outbox";

/* Canlı bağlantıyı engelleyen ağlar (iş yeri, otel) olağan istekleri geçirir: uygulama orada da güncel kalmalı. */

class Blocked {
  onclose: (() => void) | undefined;
  constructor() {
    setTimeout(() => this.onclose?.(), 10);
  }
  close() {}
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Blocked);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const fake = () => ({ state: "ok", limit: undefined, wake: vi.fn(), leaveLine: vi.fn(), retry: vi.fn(), hear: vi.fn() });

it("canlı bağlantı kurulamıyor ama sunucu yanıt veriyorsa bağlantı yok denmez, değişiklikler sorarak alınır", async () => {
  const outbox = fake();
  listen("ws://x", outbox as unknown as Outbox, async () => {});
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(outbox.leaveLine).not.toHaveBeenCalled();
  expect(outbox.wake.mock.calls.length).toBeGreaterThan(4);
  // Günlük istek hakkını bitirmez.
  expect(outbox.wake.mock.calls.length).toBeLessThan(15);
});

it("sunucu da yanıt vermiyorsa bağlantı yok denir", async () => {
  const outbox = fake();
  listen("ws://x", outbox as unknown as Outbox, () => Promise.reject(new Error("yok")));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(outbox.leaveLine).toHaveBeenCalled();
  expect(outbox.wake).not.toHaveBeenCalled();
});
