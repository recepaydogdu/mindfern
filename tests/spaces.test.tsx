import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { type DateValue, isDone, newView, readFields } from "../src/database/model";
import { newField } from "../src/database/menus";
import { translate } from "../src/i18n";
import { readAccess } from "../src/mcp/access";
import { inSpace, nearest, readKey } from "../src/reminders/plan";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { Spaces } from "../src/spaces/spaces";
import type { Op, Page, Snapshot, SpaceList } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { fakeMachine, fakeNotices } from "./notices";

const stop = async () => () => {};
const nothing = async () => {};
const NOW = new Date(2026, 11, 25, 14, 10);
const t = (key: Parameters<typeof translate>[1]) => translate("tr", key);

/** Tek işi olan bir alan. */
function filled(title: string, value: DateValue) {
  const ops: Op[] = [];
  const space = new Workspace({ pages: [], settings: { welcomed: true, look: { intro: false } } }, { apply: async (more) => void ops.push(...more), content: async () => null });
  const commands = new Commands(space);
  const [status, date] = [newField("status", t), newField("date", t)];
  vi.setSystemTime(new Date(2026, 11, 24));
  const home = commands.createDatabase({ title: "İşler", fields: [status, date], views: [newView("table")] });
  const row = commands.addRow(home, { title, values: { [date.id]: value } });
  vi.setSystemTime(NOW);
  return { space, commands, ops, home, row };
}
const pagesOf = (space: Workspace): Page[] => space.livePages().map((page) => ({ ...page }));

describe("çalışma alanları", () => {
  let box: HTMLElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    mockIPC(() => null);
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    clearMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });
  const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  async function open() {
    const here = filled("Fatura", { start: "2026-12-25T18:00", remind: 0 });
    const there = filled("Gizli toplantı", { start: "2026-12-25T17:00", remind: 0 });
    let list: SpaceList = {
      open: "ilk",
      list: [
        { id: "ilk", name: "", icon: null, first: true },
        { id: "is", name: "Atölye", icon: null, first: false },
      ],
      deleted: [],
    };
    const written: Op[] = [];
    const io = {
      list: vi.fn(async () => list),
      add: vi.fn(async (id: string, name: string, icon: never) => (list = { ...list, list: [...list.list, { id, name, icon, first: false }] })),
      change: vi.fn(async () => list),
      open: vi.fn(async (id: string) => (list = { ...list, open: id })),
      look: vi.fn(async (id: string): Promise<Snapshot & { tasks: [] }> => (id === "is" ? { pages: pagesOf(there.space), settings: {}, tasks: [] } : { pages: [], settings: {}, tasks: [] })),
      apply: vi.fn(async (_: string, ops: Op[]) => void written.push(...ops)),
      delete: vi.fn(async () => list),
      restore: vi.fn(async () => list),
      erase: vi.fn(async () => list),
    };
    const spaces = new Spaces(list, io as never);
    const notices = fakeNotices("granted");
    const machine = fakeMachine();
    const fake = { keymap: async () => ({}), setMenu: nothing, onMenu: stop, onCloseRequested: stop, showWindow: vi.fn(nothing), hideWindow: nothing, openUrl: nothing, fullscreen: async () => false, quit: nothing, stay: nothing, quickKey: nothing, quickToggle: nothing, quickHide: nothing, emit: nothing, listen: stop, ...machine, setZoom: nothing, notices } as unknown as typeof system;
    await act(async () => root.render(<Shell language="tr" space={here.space} commands={here.commands} spaces={spaces} system={fake} />));
    await pass(1000);
    return { here, there, io, spaces, notices, machine, written };
  }
  const button = (name: string) => [...document.body.querySelectorAll<HTMLElement>("button")].find((each) => (each.ariaLabel ?? each.getAttribute("aria-label") ?? each.textContent)?.startsWith(name))!;

  it("geri yüklenen eski yedeğin adı ve rengi açık alana konur", async () => {
    const { here, io } = await open();
    const restored = { pages: 1, kept: 0, missing_files: 0, space: { name: "Ev", icon: "leaf", look: { paper: "berry" }, sidebarHidden: ["map"] } };
    mockIPC((command) => (command === "backup_days" ? [{ day: "2026-12-20" }] : command === "backup_restore" ? restored : null));
    const click = async (name: string) => {
      await act(async () => button(name).click());
      await pass(500);
    };
    await click("Ayarlar");
    await click("Yedek ve dışa aktarma");
    await click("Geri yükle");
    await act(async () => [...document.body.querySelectorAll<HTMLElement>("dialog button")].filter(({ textContent }) => textContent === "Geri yükle").at(-1)!.click());
    await pass(500);
    expect(io.change).toHaveBeenCalledWith("ilk", { name: "Ev", icon: "leaf" });
    expect(here.space.setting("spaceLook")).toMatchObject({ paper: "berry" });
    expect(here.space.setting("spaceSidebar")).toEqual(["map"]);
    expect(here.space.setting("look")).toEqual({ intro: false });
    expect(JSON.parse(sessionStorage.getItem("restored")!)).toEqual({ pages: 1, kept: 0, missing_files: 0 });
  });

  it("başka cihazda açılan alan listeye gelir, bu sekmede açık olan alan değişmez", async () => {
    const { spaces, io } = await open();
    const now = spaces.open.id;
    const fresh = { deleted: [], list: [...spaces.list, { id: "yeni", name: "Deneme", icon: null, first: false }] };
    io.list.mockResolvedValueOnce({ ...fresh, open: "yeni" } as never);
    await act(() => spaces.refresh());
    expect([spaces.find("yeni")?.name, spaces.open.id]).toEqual(["Deneme", now]);
    // Açık alan başka yerde silinmişse liste değişmez; bunu eşitleme söyler.
    io.list.mockResolvedValueOnce({ ...fresh, open: "yeni", list: fresh.list.filter(({ id }) => id !== now) } as never);
    await act(() => spaces.refresh());
    expect(spaces.open.id).toBe(now);
  });

  it("bütün alanların hatırlatmaları kurulur, adları yazar", async () => {
    const { notices, here, there } = await open();
    const plan = notices.plan.mock.lastCall![0];
    expect(plan.map(({ id, title }) => [id.split("|")[0], title])).toEqual([
      [`is/${there.row}`, "Gizli toplantı"],
      [`ilk/${here.row}`, "Fatura"],
    ]);
    expect(plan[0]!.body).toContain("Atölye · ");
    expect(plan[1]!.body).toContain("Kişisel · ");
  });

  it("kapalı alanın bildiriminde Tamamlandı o alana yazılır, açık alana değil", async () => {
    const { notices, here, there, written, io } = await open();
    await act(async () => notices.answer(`is/${there.row}`, "done"));
    await pass(1000);
    expect(io.apply).toHaveBeenCalledWith("is", expect.anything());
    expect(written.some((op) => op.op === "put" && op.id === there.row)).toBe(true);
    expect(here.space.page(there.row)).toBeUndefined();
    expect(notices.plan.mock.lastCall![0].map(({ title }) => title)).toEqual(["Fatura"]);
    const fields = readFields(here.space.page(here.home)!.fields);
    expect(isDone(here.space.page(here.row)!, fields)).toBe(false);
  });

  it("kapalı alanın sayfaları ve adı ekranda da bağlı uygulamaya giden dosyada da yoktur", async () => {
    const { machine } = await open();
    expect(box.textContent).not.toContain("Gizli toplantı");
    expect(box.textContent).not.toContain("Atölye");
    expect(JSON.stringify(machine.mcp.publish.mock.calls)).not.toMatch(/Atölye|Gizli|Kişisel/);
  });

  it("menüde her alanın Claude'a açık olup olmadığı yazar; izin yalnız o alana verilir", async () => {
    const { spaces, here, written } = await open();
    await act(async () => button("Çalışma alanı: Kişisel").click());
    const rows = [...document.body.querySelectorAll("[role=menuitemcheckbox]")].map((row) => row.textContent);
    expect(rows).toEqual(["KişiselClaude göremez", "AtölyeClaude göremez"]);
    await act(async () => spaces.setSeen("is", true));
    expect(spaces.isSeen("is", here.space)).toBe(true);
    expect(readAccess(here.space).on).toBe(false);
    expect(written).toEqual([expect.objectContaining({ op: "put", table: "settings", id: "access" })]);
  });

  it("alan değişirken bekleyen yazı önce kaydedilir; kaydedilemezse geçilmez", async () => {
    const { here, io } = await open();
    const order: string[] = [];
    let fail = true;
    here.space.saver.push([{ op: "put", table: "settings", id: "x", set: { value: 1 } }]);
    vi.spyOn(here.space.saver, "flush").mockImplementation(async () => (order.push("kayıt"), !fail));
    io.open.mockImplementation(async () => (order.push("geçiş"), { open: "is", list: [], deleted: [] }));
    const go = async () => {
      await act(async () => button("Çalışma alanı: Kişisel").click());
      await act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")][1]!.click());
    };
    await go();
    expect(order).toEqual(["kayıt"]);
    expect(box.querySelector("[inert]")).toBeNull();
    fail = false;
    order.length = 0;
    await go();
    expect(order).toEqual(["kayıt", "geçiş"]);
    expect(sessionStorage.getItem("arrive")).toBeTruthy();
    // Baştan yüklenene kadar eski ekrana yazılamaz.
    expect(box.querySelector(".shell[inert]")).not.toBeNull();
  });
});

it("bildirim kimliğinden alan ve sayfa okunur; eski kimlik açık alanındır", () => {
  expect(readKey("is/abc")).toEqual({ space: "is", page: "abc" });
  expect(readKey("abc")).toEqual({ page: "abc" });
  expect(readKey("is/")).toEqual({ space: "is", page: "" });
  const at = (n: number) => ({ id: `p${n}|x|y`, at: `2026-12-25T${String(10 + (n % 10))}:${String(n % 60).padStart(2, "0")}`, title: "", body: "", kind: "task" as const });
  const all = nearest([inSpace(Array.from({ length: 50 }, (_, i) => at(i)), "a"), inSpace(Array.from({ length: 50 }, (_, i) => at(i)), "b")]);
  expect(all).toHaveLength(60);
  expect([...all].sort((a, b) => a.at!.localeCompare(b.at!))).toEqual(all);
});
