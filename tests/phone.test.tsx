import { readFileSync } from "node:fs";
import postcss from "postcss";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/shell/abilities", async (real) => ({ ...(await real<object>()), abilities: { address: true, phone: true } }));
const { followDevice, NARROW, screenPart, TOUCH } = await import("../src/shell/device");
const { Drawer } = await import("../src/shell/Drawer");
const { useAddress, tabsFromAddress } = await import("../src/shell/address");
const { current, visit } = await import("../src/shell/history");
const { activeTab, mapTabs } = await import("../src/shell/tabs");
const { followPinch } = await import("../src/ui/pinch");

/** jsdom ekranı tanımaz; hangi sorguların tuttuğunu sınama söyler. */
const screen = (...holds: string[]) =>
  vi.stubGlobal("matchMedia", (query: string) => Object.assign(new EventTarget(), { matches: holds.includes(query) }));
const root = document.documentElement;
const marks = () => ["data-narrow", "data-touch", "data-keyboard"].filter((name) => root.hasAttribute(name));
let undo: (() => void)[] = [];
beforeEach(() => (undo = []));
afterEach(() => {
  for (const each of undo) each();
  for (const name of ["data-narrow", "data-touch", "data-keyboard", "style"]) root.removeAttribute(name);
  vi.unstubAllGlobals();
});

describe("telefon işaretleri", () => {
  it("kurulan uygulamada dar pencere de dokunmatik ekran da işaret almaz", () => {
    screen(NARROW, TOUCH);
    undo.push(followDevice(root, false));
    expect(marks()).toEqual([]);
  });
  it("geniş ekranda fareyle açılan web işaret almaz", () => {
    screen();
    undo.push(followDevice(root));
    expect(marks()).toEqual([]);
  });
  it("klavye açılınca düzen görünen yere sığar, kapanınca eski hâline döner", () => {
    screen(NARROW, TOUCH);
    const seen = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
    vi.stubGlobal("visualViewport", seen);
    Object.defineProperty(root, "clientHeight", { value: 800, configurable: true });
    undo.push(followDevice(root));
    const resize = (height: number, scale = 1) => {
      Object.assign(seen, { height, scale, offsetTop: height < 800 ? 20 : 0 });
      seen.dispatchEvent(new Event("resize"));
    };
    expect(marks()).toEqual(["data-narrow", "data-touch"]);
    resize(740);
    expect(marks()).not.toContain("data-keyboard");
    resize(480);
    expect(marks()).toContain("data-keyboard");
    expect(root.style.getPropertyValue("--screen-height")).toBe("480px");
    expect(screenPart()).toEqual({ top: 20, bottom: 500 });
    // Parmakla büyütme klavye sanılmaz.
    resize(400, 2);
    expect(marks()).not.toContain("data-keyboard");
    resize(480);
    resize(800);
    expect(marks()).not.toContain("data-keyboard");
    expect(root.style.getPropertyValue("--screen-height")).toBe("");
  });
});

it("phone.css'teki her kural bu işaretlere bağlıdır; Mac ve geniş ekran etkilenmez", () => {
  // Bu parçalar yalnız telefon düzeninde çizilir.
  const own = [".drawer-shade", ".touch-bar", ".toolbar.touch-bar", ".touch-row", ".touch-scroll"];
  const open: string[] = [];
  let count = 0;
  postcss.parse(readFileSync("src/shell/phone.css", "utf8")).walkRules((rule) => {
    for (const each of rule.selectors) {
      count++;
      const only = own.some((name) => each === name || each.startsWith(`${name} `));
      if (!only && !/^:(root|where\(:root)(:is\()?\[data-(narrow|touch|keyboard)\]/.test(each)) open.push(each);
    }
  });
  expect(count).toBeGreaterThan(100);
  expect(open).toEqual([]);
});

describe("çekmece ve geri tuşu", () => {
  let view: Root;
  let now: { open: boolean; setOpen: (open: boolean) => void; go: (place: string | null) => void; place: () => unknown };
  const box = document.createElement("div");
  const Probe = () => {
    const [open, setOpen] = useState(false);
    const [tabs, setTabs] = useState(() => tabsFromAddress("ilk", () => true));
    useAddress("ilk", false, tabs, setTabs);
    now = { open, setOpen, go: (place) => setTabs((old) => mapTabs(old, (history) => visit(history, place))), place: () => current(activeTab(tabs).history) };
    return (
      <Drawer open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} blocked={false} label="Kenar çubuğu">
        <button type="button">Harita</button>
      </Drawer>
    );
  };
  const popped = async (run: () => void) => {
    const moved = new Promise((done) => addEventListener("popstate", done, { once: true }));
    await act(async () => {
      run();
      await moved;
    });
  };
  beforeEach(() => {
    sessionStorage.clear();
    history.replaceState(null, "", "/s/a");
    document.body.append(box);
    view = createRoot(box);
    act(() => view.render(<Probe />));
    undo.push(() => act(() => view.unmount()));
  });
  const drawer = () => box.querySelector("#drawer")!;

  it("kapalıyken odak almaz, açılınca odağı alır", () => {
    expect(drawer().hasAttribute("inert")).toBe(true);
    act(() => now.setOpen(true));
    expect(drawer().hasAttribute("inert")).toBe(false);
    expect(document.activeElement?.textContent).toBe("Harita");
  });
  it("geri tuşu çekmeceyi kapatır, sayfa yerinde kalır", async () => {
    act(() => now.setOpen(true));
    await popped(() => history.back());
    expect([now.open, now.place(), location.pathname]).toEqual([false, "a", "/s/a"]);
  });
  it("dışına dokununca ve Esc ile kapanır, geçmişe ek adım bırakmaz", async () => {
    for (const close of [() => (box.querySelector(".drawer-shade") as HTMLElement).click(), () => dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }))]) {
      act(() => now.setOpen(true));
      expect(history.state.layer).toBe(true);
      await popped(close);
      expect(now.open).toBe(false);
      expect(history.state.layer).toBeUndefined();
    }
  });
  it("çekmeceden seçilen sayfa, çekmecenin adımının yerini alır; geri bir öncekine döner", async () => {
    act(() => now.setOpen(true));
    act(() => {
      now.go("b");
      now.setOpen(false);
    });
    await act(async () => {});
    expect([location.pathname, history.state.layer]).toEqual(["/s/b", undefined]);
    await popped(() => history.back());
    expect([now.open, now.place(), location.pathname]).toEqual([false, "a", "/s/a"]);
    // Arada, geri tuşunu boşa harcayan bir çekmece adımı kalmaz.
    expect(history.state.n).toBe(0);
  });
});

describe("iki parmak", () => {
  const touch = (type: string, id: number, x: number, y: number) =>
    Object.assign(new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true }), { pointerId: id, pointerType: "touch", isPrimary: id === 1 });
  it("ikinci parmak çizimi bırakır, kaydırır ve yakınlaştırır; kalan parmak çizmeye başlamaz", () => {
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (run(), 0));
    const surface = document.body.appendChild(document.createElement("div"));
    const [start, move, drawn] = [vi.fn(), vi.fn(), vi.fn()];
    const pinch = followPinch(surface, { start, move });
    undo.push(pinch.stop, () => surface.remove());
    surface.addEventListener("pointerdown", drawn);
    addEventListener("pointermove", drawn);
    undo.push(() => removeEventListener("pointermove", drawn));

    surface.dispatchEvent(touch("pointerdown", 1, 100, 100));
    expect([drawn.mock.calls.length, start.mock.calls.length]).toEqual([1, 0]);
    surface.dispatchEvent(touch("pointerdown", 2, 200, 100));
    expect([drawn.mock.calls.length, start.mock.calls.length]).toEqual([1, 1]);
    surface.dispatchEvent(touch("pointermove", 2, 300, 100));
    expect(move).toHaveBeenLastCalledWith({ x: 150, y: 100 }, { x: 200, y: 100 }, 2);
    surface.dispatchEvent(touch("pointerup", 2, 300, 100));
    surface.dispatchEvent(touch("pointermove", 1, 120, 140));
    expect(drawn).toHaveBeenCalledTimes(1);
    surface.dispatchEvent(touch("pointerup", 1, 120, 140));
    expect(pinch.touched).toBe(false);
    surface.dispatchEvent(touch("pointerdown", 1, 10, 10));
    expect(drawn).toHaveBeenCalledTimes(2);
  });
});

describe("ana ekrana ekleme", () => {
  const manifest = JSON.parse(readFileSync("server/public/manifest.webmanifest", "utf8"));
  it("simgeler söylenen boydadır ve biri maskelenebilir", () => {
    for (const { src, sizes } of manifest.icons) {
      const png = readFileSync(`server/public${src}`);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
    }
    expect(manifest.icons.some(({ purpose }: { purpose?: string }) => purpose === "maskable")).toBe(true);
    expect(manifest.display).toBe("standalone");
  });
  it("Mac sayfasına girmez; hizmet çalışanını yalnız web sürümü kurar", async () => {
    expect(readFileSync("index.html", "utf8")).not.toMatch(/manifest|viewport-fit/);
    const { globSync } = await import("node:fs");
    // Çalışan, eski sürümü ve notları önbellekte tutabilir; neye dokunduğu `service-worker.test.ts`te sınanır.
    const using = globSync("src/**/*.{ts,tsx}").filter((file) => /serviceWorker\s*\.register\(/.test(readFileSync(file, "utf8")));
    expect(using.map((file) => file.replaceAll("\\", "/"))).toEqual(["src/store/backend.web.ts"]);
  });
});
