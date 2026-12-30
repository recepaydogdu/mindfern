import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../src/shell/abilities", async (real) => ({ ...(await real<object>()), abilities: { phone: true } }));
const { followDevice, TOUCH } = await import("../src/shell/device");
const { Commands } = await import("../src/commands");
const { DatabaseView } = await import("../src/database/DatabaseView");
const { LanguageContext } = await import("../src/i18n");
const { DatabaseContext } = await import("../src/database/host");
type DatabaseHost = import("../src/database/host").DatabaseHost;
const { Workspace } = await import("../src/store/workspace");

/** jsdom yer hesaplamaz: sütunlar yan yana 100, kartlar alt alta 50 boyunda sayılır. */
const COLUMN = 100;
const CARD = 50;
function boxOf(this: Element) {
  const column = this.closest("[data-column]");
  const x = column ? [...document.querySelectorAll("[data-column]")].indexOf(column) * COLUMN : 0;
  const y = this.matches("[data-row]") ? [...column!.querySelectorAll("[data-row]")].indexOf(this) * CARD : 0;
  return new DOMRect(x, y, column ? COLUMN - 20 : 1000, this.matches("[data-row]") ? CARD : 1000);
}

let root: Root;
let box: HTMLElement;
let undo: (() => void)[];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => Object.assign(new EventTarget(), { matches: query === TOUCH }));
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(boxOf);
  undo = [followDevice(document.documentElement)];
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  for (const each of undo) each();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(sorted = false, extra = 0) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const options = ["yap", "sur"].map((id) => ({ id, name: id === "yap" ? "Yapılacak" : "Sürüyor", color: "gray" as const }));
  const id = commands.createDatabase({
    title: "İşler",
    fields: [{ id: "st", name: "Durum", type: "status", options }],
    views: [{ id: "v", name: "", type: "board", filters: [], sorts: sorted ? [{ field: "title" }] : [], hidden: [], match: "all", widths: {}, sums: {} }],
  });
  for (const [title, st] of [["A", "yap"], ["B", "yap"], ["C", "yap"], ["D", "sur"]] as const) commands.addRow(id, { id: title, title, values: { st } });
  for (let i = 0; i < extra; i++) commands.addRow(id, { id: `x${i}`, title: "x", values: { st: "yap" } });
  const host = { space, commands, language: "tr", peek: vi.fn(), rowMenu: vi.fn(), notify: vi.fn() };
  const View = () => {
    useSyncExternalStore(space.subscribe, () => space.version);
    return <DatabaseView database={space.page(id)!} />;
  };
  await act(async () => root.render(<LanguageContext value="tr"><DatabaseContext value={host as unknown as DatabaseHost}><View /></DatabaseContext></LanguageContext>));
  const now = () => ["yap", "sur"].map((st) => space.children(id).filter((row) => (row.props as { st: string }).st === st).map(({ title }) => title).join("")).join("|");
  /** Eşitlemeyle gelen değişiklik. */
  const take = (row: string, st?: string) =>
    act(async () => space.take({ pages: st ? [{ ...space.page(row)!, props: { st } }] : [], settings: {}, erased: { pages: st ? [] : [row], settings: [], comments: [] }, comments: [], contents: {} } as never));
  return { ...host, id, now, take };
}
const card = (name: string) => document.querySelector<HTMLElement>(`.card[data-row="${name}"]`)!;
const ghost = () => document.querySelector(".drag-ghost");
const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const finger = (type: string, on: EventTarget, x: number, y: number, more: object = {}) =>
  act(async () => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
    on.dispatchEvent(Object.assign(event, { pointerType: "touch", isPrimary: true, ...more }));
  });
/** Sayfanın kaydırması durduruldu mu? */
const stopped = (on: Element, type = "touchmove", touches: Element[] = [on]) => {
  const all = touches.map((target, identifier) => ({ identifier, target }));
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: all, changedTouches: all });
  on.dispatchEvent(event);
  return event.defaultPrevented;
};
const HELD = 380;

it("basılı tutulan kart parmakla öbür sütuna gider, bildirimden ve geçmişten geri alınır", async () => {
  const { now, notify, commands } = await open();
  await finger("pointerdown", card("A"), 10, 10);
  expect([ghost(), stopped(card("A"))]).toEqual([null, false]);
  await wait(HELD);
  expect([ghost()?.textContent, stopped(card("A"))]).toEqual(["A", true]);
  await finger("pointermove", window, 110, 10);
  await finger("pointerup", window, 110, 10);
  expect([now(), ghost(), stopped(card("A"), "touchend", [])]).toEqual(["BC|AD", null, true]);
  expect(notify.mock.calls[0]![0]).toBe("“A” taşındı: Sürüyor, 1. sıra");
  await act(async () => notify.mock.calls[0]![1]());
  expect(now()).toBe("ABC|D");
  await act(async () => void commands.redo());
  await act(async () => void commands.undo());
  expect(now()).toBe("ABC|D");
  // Sonraki dokunuş yine kaydırır.
  expect(stopped(card("A"))).toBe(false);
});

it("sütun içinde sıralar; aynı yere bırakmak iz bırakmaz, sıralı görünümde nedenini söyler", async () => {
  const { now, notify } = await open();
  const carry = async (name: string, from: number, to: number) => {
    await finger("pointerdown", card(name), 10, from);
    await wait(HELD);
    await finger("pointermove", window, 10, to);
    await finger("pointerup", window, 10, to);
  };
  await carry("A", 10, 120);
  expect(now()).toBe("BAC|D");
  await carry("A", 60, 80);
  expect([now(), notify.mock.calls.length]).toEqual(["BAC|D", 1]);
  await act(async () => root.unmount());
  root = createRoot(box);
  const sorted = await open(true);
  await carry("A", 10, 120);
  expect([sorted.now(), sorted.notify.mock.calls]).toEqual(["ABC|D", [["Satırları elle dizmek için önce sıralamayı kaldır"]]]);
});

it("kayan parmak, ikinci parmak ve kesilen dokunuş kartı oynatmaz", async () => {
  const { now, peek, rowMenu } = await open();
  await finger("pointerdown", card("A"), 10, 10);
  await finger("pointermove", window, 10, 30);
  await wait(HELD);
  expect(ghost()).toBeNull();
  for (const [type, more] of [["pointerdown", { isPrimary: false }], ["pointercancel", {}]] as const) {
    await finger("pointerdown", card("A"), 10, 10);
    await wait(HELD);
    await finger("pointermove", window, 110, 10);
    expect(ghost()).not.toBeNull();
    await finger(type, document.body, 200, 10, more);
    expect(ghost()).toBeNull();
    await finger("pointerup", window, 110, 10);
  }
  expect([now(), peek.mock.calls, rowMenu.mock.calls]).toEqual(["ABC|D", [], []]);
});

it("oynatmadan bırakınca: kısası dokunmadır, uzunu menüyü açar; Android'in menü isteği taşımayı bölmez", async () => {
  const { rowMenu } = await open();
  await finger("pointerdown", card("B"), 10, 60);
  await wait(HELD);
  await finger("pointerup", window, 10, 60);
  expect([rowMenu.mock.calls.length, stopped(card("B"), "touchend", [])]).toEqual([0, false]);
  await finger("pointerdown", card("B"), 10, 60);
  await wait(540);
  await finger("contextmenu", card("B"), 10, 60);
  expect([rowMenu.mock.calls.length, ghost()?.textContent]).toEqual([0, "B"]);
  await finger("pointerup", window, 10, 60);
  expect([rowMenu.mock.calls.length, stopped(card("B"), "touchend", [])]).toEqual([1, true]);
});

it("menüden: yukarı, aşağı ve öbür sütun; odak kartla gider", async () => {
  const { now, rowMenu } = await open();
  const items = async (name: string) => {
    await act(async () => void card(name).dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true })));
    return rowMenu.mock.lastCall![2] as { id: string; run: () => void }[];
  };
  const run = async (name: string, id: string) => {
    const item = (await items(name)).find((each) => each.id === id)!;
    await act(async () => item.run());
  };
  expect((await items("A")).map(({ id }) => id)).toEqual(["column", "down"]);
  await run("A", "down");
  expect(now()).toBe("BAC|D");
  await run("C", "up");
  expect(now()).toBe("BCA|D");
  await run("B", "column");
  const choices = [...document.querySelectorAll<HTMLElement>("dialog [role=menuitem]")];
  expect(choices.map((each) => each.textContent)).toEqual(["Sürüyor"]);
  await act(async () => choices[0]!.click());
  expect([now(), document.activeElement]).toEqual(["CA|DB", card("B")]);
});

it("kilitliyken ne parmakla ne menüden taşınır", async () => {
  const { commands, id, now, rowMenu } = await open();
  // Kart eldeyken gelen kilit de tutar.
  await finger("pointerdown", card("A"), 10, 10);
  await wait(HELD);
  await finger("pointermove", window, 110, 10);
  await act(async () => void commands.setLocked(id, true));
  await finger("pointerup", window, 110, 10);
  await finger("pointerdown", card("A"), 10, 10);
  await wait(HELD);
  expect([ghost(), now()]).toEqual([null, "ABC|D"]);
  await finger("pointerup", window, 10, 10);
  await finger("contextmenu", card("A"), 10, 10);
  expect(rowMenu.mock.lastCall![2]).toBeUndefined();
});

it("taşımanın ve menünün ardından, bir parmağı panonun dışında başlayan yakınlaştırma engellenmez", async () => {
  await open();
  await finger("pointerdown", card("A"), 10, 10);
  await wait(540);
  await finger("pointerup", window, 10, 10);
  expect(stopped(card("A"), "touchend", [])).toBe(true);
  stopped(card("B"), "touchstart", [document.body, card("B")]);
  expect(stopped(card("B"), "touchmove", [document.body, card("B")])).toBe(false);
  // Kalkış panoya ulaşmamışsa da, iki parmak tek olayla değince de.
  await finger("pointerdown", card("A"), 10, 10);
  await wait(HELD);
  await finger("pointercancel", window, 10, 10);
  stopped(card("B"), "touchstart", [card("A"), card("B")]);
  expect(stopped(card("B"), "touchmove", [card("A"), card("B")])).toBe(false);
});

const drag = async (name: string, y: number, to: [number, number], during = async () => {}) => {
  await finger("pointerdown", card(name), 10, y);
  await wait(HELD);
  await finger("pointermove", window, ...to);
  await during();
  await finger("pointerup", window, ...to);
};

it("uzun sütunda görünen son kartın altına bırakılan orada kalır; menüyle taşınan da görünür", async () => {
  const { space, id, notify, rowMenu } = await open(false, 67);
  const names = () => space.children(id).filter((row) => (row.props as { st: string }).st === "yap").map((row) => row.id);
  const last = names()[59]!;
  await drag("A", 10, [10, 60 * CARD + 10]);
  expect([names().indexOf("A"), names()[58], !!card("A"), notify.mock.lastCall![0]]).toEqual([59, last, true, "“A” taşındı: Yapılacak, 60. sıra"]);
  const run = async (name: string, item: string) => {
    await finger("contextmenu", card(name), 0, 0);
    await act(async () => (rowMenu.mock.lastCall![2] as { id: string; run: () => void }[]).find((each) => each.id === item)!.run());
  };
  await run("A", "down");
  expect([names().indexOf("A"), document.activeElement]).toEqual([60, card("A")]);
  await run("D", "column");
  await act(async () => document.querySelector<HTMLElement>("dialog [role=menuitem]")!.click());
  expect([names().indexOf("D"), document.activeElement]).toEqual([61, card("D")]);
  // Fareyle de.
  const mouse = { pointerType: "mouse" };
  await finger("pointerdown", card("B"), 10, 10, mouse);
  await finger("pointermove", window, 10, 62 * CARD + 10, mouse);
  await finger("pointerup", window, 10, 62 * CARD + 10, mouse);
  expect([names().indexOf("B"), !!card("B")]).toEqual([61, true]);
});

it("parmak panonun kenarında, sütunların dışında kalınca en yakın sütuna bırakır; fare bırakmaz", async () => {
  const { now } = await open();
  const mouse = { pointerType: "mouse" };
  await finger("pointerdown", card("A"), 10, 10, mouse);
  await finger("pointermove", window, 240, 10, mouse);
  await finger("pointerup", window, 240, 10, mouse);
  expect(now()).toBe("ABC|D");
  await drag("A", 10, [240, 10]);
  expect(now()).toBe("BC|AD");
});

it("altındaki kart eşitlemeyle silinir ya da taşınırsa kart sırasında kalır, bildirim gerçek yeri söyler", async () => {
  for (const st of [undefined, "sur"]) {
    const { now, notify, take } = await open();
    await drag("A", 10, [10, 120], () => take("C", st));
    expect([now(), notify.mock.lastCall![0]]).toEqual([st ? "BA|CD" : "BA|D", "“A” taşındı: Yapılacak, 2. sıra"]);
    await act(async () => root.unmount());
    root = createRoot(box);
  }
});

it("menü açıkken öbür sütuna geçen kart eski sütununa dönmez", async () => {
  const { now, rowMenu, take } = await open();
  await finger("contextmenu", card("B"), 0, 0);
  const up = (rowMenu.mock.lastCall![2] as { id: string; run: () => void }[]).find(({ id }) => id === "up")!;
  await take("D", "yap");
  await take("D", "sur");
  await take("B", "sur");
  await act(async () => up.run());
  expect(now()).toBe("AC|BD");
  await act(async () => up.run());
  expect(now()).toBe("AC|BD");
});

it("hedef sütun silinirse kart yerinde kalır, hata düşmez", async () => {
  const { commands, id, space } = await open();
  const errors = vi.fn((event: ErrorEvent) => event.preventDefault());
  addEventListener("error", errors);
  undo.push(() => removeEventListener("error", errors));
  await drag("A", 10, [110, 10], () =>
    act(async () => void commands.setFields(id, (all) => all.map((field) => ({ ...field, options: field.options!.filter((option) => option.id !== "sur") })))),
  );
  expect([errors.mock.calls.length, space.page("A")!.props, space.children(id)[0]!.id]).toEqual([0, { st: "yap" }, "A"]);
});
