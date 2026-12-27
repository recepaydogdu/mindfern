import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import tr from "../src/i18n/tr.json";

const push = vi.hoisted(() => ({ state: undefined as string | undefined, was: false, subscribe: () => () => {}, look: async () => {}, wasOn: () => push.was, now: () => (push.state ? (kept[push.state] ??= { state: push.state, names: true }) : undefined) }));
const kept = vi.hoisted(() => ({}) as Record<string, object>);
vi.mock("../src/store/backend", async (real) => ({ ...(await real<object>()), push }));
vi.mock("../src/shell/abilities", async (real) => {
  const { abilities, ...rest } = await real<{ abilities: object }>();
  return { ...rest, abilities: { ...abilities, notices: false } };
});
const { LanguageContext } = await import("../src/i18n");
const { ReminderNote } = await import("../src/reminders/ReminderNote");

it("hatırlatma notu bu cihazın bildirim durumuna göre değişir", async () => {
  const said = async (state: string | undefined, was = false) => {
    Object.assign(push, { state, was });
    const place = document.createElement("div");
    const root = createRoot(place);
    await act(async () => root.render(<LanguageContext value="tr"><ReminderNote /></LanguageContext>));
    const text = place.textContent;
    act(() => root.unmount());
    return text;
  };
  expect(await said("on")).toBe("");
  for (const state of ["off", "install", "denied"]) expect(await said(state), state).toBe(tr["date.remindOpenPush"]);
  for (const state of ["closed", "unsupported", undefined]) expect(await said(state), state).toBe(tr["date.remindOpen"]);
  // Daha sorulurken, açılmış olduğu bilinen cihazda yanlış uyarı belirmez.
  expect(await said(undefined, true)).toBe("");
});
