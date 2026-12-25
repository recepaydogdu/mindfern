import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { type DateValue, isDone, newView, readFields } from "../src/database/model";
import { newField } from "../src/database/menus";
import { translate } from "../src/i18n";
import type { Allowed } from "../src/reminders/plan";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { Workspace } from "../src/store/workspace";
import { fakeMachine, fakeNotices } from "./notices";

const stop = async () => () => {};
const nothing = async () => {};
/** Cuma, öğleden sonra. */
const NOW = new Date(2026, 11, 25, 14, 10);

describe("hatırlatmalar ekranda", () => {
  let box: HTMLElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  async function open(allowed: Allowed, value: DateValue, { settings = {}, waiting = [] as string[] } = {}) {
    const space = new Workspace({ pages: [], settings }, { apply: async () => {}, content: async () => null });
    const commands = new Commands(space);
    const t = (key: Parameters<typeof translate>[1]) => translate("tr", key);
    const [status, date] = [newField("status", t), newField("date", t)];
    vi.setSystemTime(new Date(2026, 11, 24));
    const home = commands.createDatabase({ title: "İşler", fields: [status, date], views: [newView("table")] });
    const row = commands.addRow(home, { title: "Fatura", values: { [date.id]: value } });
    vi.setSystemTime(NOW);
    const notices = fakeNotices(allowed);
    for (const action of waiting) notices.waiting.push({ page: row, action });
    const fake = {
      keymap: async () => ({}),
      setMenu: nothing,
      onMenu: stop,
      onCloseRequested: stop,
      showWindow: nothing,
      hideWindow: nothing,
      openUrl: nothing,
      fullscreen: async () => false,
      quit: nothing,
      stay: nothing,
      quickKey: nothing,
      quickToggle: nothing,
      quickHide: nothing,
      emit: nothing,
      listen: stop,
      ...fakeMachine(),
      setZoom: nothing,
      notices,
    } as unknown as typeof system;
    await act(async () => root.render(<Shell language="tr" space={space} commands={commands} system={fake} />));
    await pass(1000);
    const done = () => isDone(space.page(row)!, readFields(space.page(home)!.fields));
    return { space, commands, notices, row, done };
  }
  const card = () => document.querySelector<HTMLElement>(".missed");
  const press = (name: string) => act(async () => [...card()!.querySelectorAll("button")].find((each) => each.textContent === name)!.click());

  it("izin varsa sisteme kurulur, değişmeyen liste yeniden gönderilmez", async () => {
    const { notices, commands, row } = await open("granted", { start: "2026-12-26T15:00", remind: 0 });
    expect(notices.plan).toHaveBeenCalledTimes(1);
    expect(notices.plan.mock.calls[0]![0]).toMatchObject([{ at: "2026-12-26T15:00", title: "Fatura" }]);
    await pass(60_000);
    expect(notices.plan).toHaveBeenCalledTimes(1);
    await act(async () => void commands.setDone(row, true));
    await pass(3000);
    expect(notices.plan.mock.lastCall![0]).toEqual([]);
  });

  it("ilk hatırlatmada izin bir kez sorulur", async () => {
    const { notices } = await open("undecided", { start: "2026-12-26T15:00", remind: 0 });
    await pass(60_000);
    expect(notices.ask).toHaveBeenCalledTimes(1);
    expect(notices.plan).not.toHaveBeenCalled();
  });

  it("macOS soru beklerken kapalı dese de verilen izin görülür", async () => {
    const { notices } = await open("undecided", { start: "2026-12-26T15:00" });
    notices.ask.mockResolvedValue("denied");
    notices.allowed.mockResolvedValue("denied");
    const button = (name: string) => [...document.querySelectorAll("button")].find((each) => each.textContent!.trim() === name);
    await act(async () => button("Ayarlar")!.click());
    await act(async () => button("Bildirimler")!.click());
    await act(async () => button(translate("tr", "notices.ask"))!.click());
    await pass(3000);
    expect(button("Deneme gönder")!.disabled).toBe(true);
    notices.allowed.mockResolvedValue("granted");
    await pass(2000);
    expect(button("Deneme gönder")!.disabled).toBe(false);
  });

  it("hatırlatma yoksa izin sorulmaz", async () => {
    const { notices } = await open("undecided", { start: "2026-12-26T15:00" });
    await pass(60_000);
    expect(notices.ask).not.toHaveBeenCalled();
  });

  it("bildirimdeki Bitti işi bitirir, Bir saat sonra yeniden kurar", async () => {
    const { notices, row, done } = await open("granted", { start: "2026-12-25T14:00", remind: 0 });
    await act(async () => notices.answer(row, "later"));
    expect(notices.plan.mock.lastCall![0]).toMatchObject([{ at: "2026-12-25T15:10", title: "Fatura", kind: "task" }]);
    expect(done()).toBe(false);
    await act(async () => notices.answer(row, "done"));
    expect(done()).toBe(true);
    await pass(1000);
    expect(notices.plan.mock.lastCall![0]).toEqual([]);
  });

  it("uygulamayı açan bildirimin yanıtı da uygulanır", async () => {
    const { done } = await open("granted", { start: "2026-12-25T14:00", remind: 0 }, { waiting: ["done"] });
    expect(done()).toBe(true);
  });

  it("izin yoksa zamanı gelen, uygulamanın içinde görünür", async () => {
    const { done } = await open("denied", { start: "2026-12-25T14:12", remind: 0 });
    expect(card()).toBeNull();
    await pass(130_000);
    expect(card()!.textContent).toContain("Fatura");
    await press("Bitti");
    expect(done()).toBe(true);
    expect(card()).toBeNull();
  });

  it("kapalıyken zamanı gelen açılışta gösterilir; bir gün geçmişse gösterilmez", async () => {
    const seen = { remindersSeen: new Date(2026, 11, 25, 8).getTime() };
    await open("granted", { start: "2026-12-25T10:00", remind: 0 }, { settings: seen });
    expect(card()!.textContent).toContain("Fatura");
    await act(async () => root.unmount());
    root = createRoot(box);
    await open("granted", { start: "2026-12-24T10:00", remind: 0 }, { settings: { remindersSeen: new Date(2026, 11, 20).getTime() } });
    expect(card()).toBeNull();
  });
});
