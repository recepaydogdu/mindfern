import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Board } from "../src/board/board";
import { firstLook, fit, READABLE, toScreen } from "../src/board/camera";
import { around, type Box } from "../src/board/model";
import type { Json, Page } from "../src/store/types";

vi.mock("../src/shell/abilities", async (real) => ({ ...(await real<object>()), abilities: { phone: true } }));
const { followDevice, NARROW } = await import("../src/shell/device");
const { BoardView } = await import("../src/board/BoardView");
const { LanguageContext } = await import("../src/i18n");
const { Workspace } = await import("../src/store/workspace");

const PHONE = { w: 390, h: 844 };
const DESK = { w: 1204, h: 900 };
const box = (id: string, x: number, y: number, w = 200, h = 110): Box => ({ id, type: "text", x, y, w, h, text: id });
const WIDE = [box("sag", 1200, 0), box("sol", 0, 40), box("alt", 600, 900)];

describe("dar ekranda ilk açılış", () => {
  it("sığdırınca okunmayan tahta okunur ölçekte, baştaki kutu görünerek açılır", () => {
    const area = around(WIDE)!;
    expect(fit(area, PHONE).z).toBeLessThan(READABLE);
    const camera = firstLook(area, WIDE, PHONE);
    expect(camera.z).toBe(READABLE);
    const first = toScreen(camera, WIDE[1]!);
    expect([first.x >= 0, first.y >= 0, first.x + first.w <= PHONE.w, first.y + first.h <= PHONE.h]).toEqual([true, true, true, true]);
  });
  it("sol üst köşesi boş tahtada da bir kutu görünür", () => {
    const items = [box("ust", 2000, 0), box("alt", 0, 2100)];
    const first = toScreen(firstLook(around(items)!, items, PHONE), items[0]!);
    expect([first.x >= 0, first.x + first.w <= PHONE.w, first.y >= 0]).toEqual([true, true, true]);
  });
  it("okunur boyda sığan tahta eskisi gibi sığdırılır", () => {
    const items = [box("tek", 50, 50)];
    expect(firstLook(around(items)!, items, PHONE)).toEqual(fit(around(items)!, PHONE));
  });
});

describe("tahta ekranı", () => {
  let root: Root;
  let host: HTMLElement;
  let undo: () => void;
  let size = PHONE;
  const mount = async (narrow: boolean, settings: Record<string, Json> = {}) => {
    size = narrow ? PHONE : DESK;
    vi.stubGlobal("matchMedia", (query: string) => Object.assign(new EventTarget(), { matches: narrow && query === NARROW }));
    undo = followDevice(document.documentElement);
    const page = { id: "t", title: "Plan", kind: "board", parent: null, position: "a0", icon: null, trashed_at: null, created_at: 1, edited_at: 1 } as unknown as Page;
    const space = new Workspace({ pages: [page], settings }, { apply: async () => {}, content: async () => null });
    await act(async () => root.render(<LanguageContext value="tr"><BoardView page={page} board={new Board(WIDE)} space={space} host={{ notify: vi.fn(), linkable: () => [] } as never} /></LanguageContext>));
    return space;
  };
  const transform = () => document.querySelector<HTMLElement>(".board-world")!.style.transform;
  const scale = () => Number(/scale\((.+)\)/.exec(transform())![1]);
  const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.w);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.h);
    document.documentElement.dataset.motion = "off";
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    undo();
    host.remove();
    delete document.documentElement.dataset.motion;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("telefonda okunur açılır; dokunulmayan görünüm kaydedilmez, değiştirilen kaydedilir", async () => {
    const space = await mount(true);
    expect(scale()).toBe(READABLE);
    await wait(600);
    expect(space.setting("camera-narrow:t")).toBeUndefined();
    await act(async () => document.querySelector<HTMLElement>("[aria-label='Yakınlaştır']")!.click());
    await wait(600);
    expect((space.setting("camera-narrow:t") as { z: number }).z).toBeGreaterThan(READABLE);
    expect(space.setting("camera:t")).toBeUndefined();
  });
  it("geniş ekranda kaydedilen görünüm telefonu küçültmez, yerinde kalır", async () => {
    const wide = { x: 5, y: 6, z: 0.3 };
    const space = await mount(true, { "camera:t": wide });
    expect(scale()).toBe(READABLE);
    await wait(600);
    expect(space.setting("camera:t")).toEqual(wide);
  });
  it("telefonda kaydedilmiş görünüm olduğu gibi açılır", async () => {
    await mount(true, { "camera-narrow:t": { x: 5, y: 6, z: 0.3 } });
    expect(transform()).toBe("translate(5px, 6px) scale(0.3)");
  });
  it("geniş ekranda açılış değişmez: hepsi sığar ve kaydedilir", async () => {
    const space = await mount(false);
    expect(scale()).toBeCloseTo(fit(around(WIDE)!, DESK).z);
    await wait(600);
    expect(space.setting("camera:t")).toEqual(fit(around(WIDE)!, DESK));
  });
});
