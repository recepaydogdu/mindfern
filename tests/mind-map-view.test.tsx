import { act, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageContext } from "../src/i18n";
import { type Acts, BranchView, newMemory } from "../src/map/BranchView";
import { ROOT, type Source } from "../src/map/branches";
import { saveTyped } from "../src/ui/typing";

/** Çizimin kendisi burada denenmez; her çağrıyı yutan bir yüzey yeter. */
const pen = new Proxy({} as Record<string, unknown>, { get: (kept, key: string) => (key === "measureText" ? () => ({ width: 60 }) : (kept[key] ?? (() => {}))), set: (kept, key: string, value) => ((kept[key] = value), true) });
let grow: () => void;
let wide = 0;
beforeEach(() => {
  wide = 0;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: media.includes("reduced-motion"), media, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("Path2D", new Proxy(class {}, { construct: () => new Proxy({}, { get: () => () => {} }) }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(run: () => void) {
        grow = run;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => wide);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => wide && 700);
});
let close = () => {};
afterEach(() => {
  close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Kids = Record<string, string[]>;
function show(first: Kids, acts: Partial<Acts> = {}) {
  let now = first;
  const Probe = () => {
    const [kids, setKids] = useState(first);
    now = kids;
    const memory = useMemo(newMemory, []);
    const source = useMemo<Source>(() => ({ children: (id) => kids[id] ?? [] }), [kids]);
    const own: Acts = {
      add: (parent, index, title) => (setKids((old) => ({ ...old, [parent]: (old[parent] ?? []).toSpliced(index, 0, title) })), title),
      canAdd: () => true,
      canCarry: () => true,
      canDrop: () => true,
      carry: () => {},
      ...acts,
    };
    return <BranchView source={source} name="Defter" pageOf={(id) => ({ title: id, icon: null })} parentOf={(id) => Object.keys(kids).find((each) => kids[each]!.includes(id))} links={[]} memory={memory} acts={own} label="Harita" />;
  };
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  act(() => root.render(<LanguageContext value="tr"><Probe /></LanguageContext>));
  close = () => {
    act(() => root.unmount());
    place.remove();
  };
  act(() => {
    wide = 1200;
    grow();
  });
  const items = () => [...place.querySelectorAll<HTMLElement>("[role=treeitem]")];
  const names = () => items().map((item) => item.textContent);
  const item = (name: string) => items().find(({ textContent }) => textContent === name)!;
  const press = async (key: string, more: KeyboardEventInit = {}) => {
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }));
      await new Promise((done) => setTimeout(done, 40));
    });
  };
  const type = async (text: string, key: string, more?: KeyboardEventInit) => {
    const input = place.querySelector<HTMLInputElement>("input.map-name")!;
    input.value = text;
    await press(key, more);
  };
  return { place, names, item, press, type, kids: () => now, focus: (name: string) => act(() => item(name).focus()) };
}
const KIDS: Kids = { [ROOT]: ["a", "b"], a: ["a1", "a2"] };

describe("zihin haritasının ağacı", () => {
  it("boyu sonradan belli olan kutuda da kurulur; düzeyi, sırası ve açıklığı ekran okuyucuya söylenir", () => {
    const { names, item } = show(KIDS);
    expect(names()).toEqual(["Defter", "a", "a1", "a2", "b"]);
    expect(["aria-level", "aria-posinset", "aria-setsize", "aria-expanded"].map((name) => item("a").getAttribute(name))).toEqual(["2", "1", "2", "true"]);
    expect(item("b").hasAttribute("aria-expanded")).toBe(false);
  });

  it("boşluk dalı kapatır ve açar; Enter sayfayı açar", async () => {
    const open = vi.fn();
    const { names, press, focus } = show(KIDS, { open });
    focus("a");
    await press(" ");
    expect(names()).toEqual(["Defter", "a", "b"]);
    await press(" ");
    expect(names()).toEqual(["Defter", "a", "a1", "a2", "b"]);
    await press("Enter");
    expect(open).toHaveBeenCalledWith("a");
  });

  it("Sekme içine, Shift ve Enter ardına ekler; ad yazılmadan sayfa oluşmaz", async () => {
    const { names, press, type, focus, kids } = show(KIDS);
    focus("a");
    await press("ArrowRight");
    await press("ArrowLeft");
    await press("Tab");
    expect(kids()).toEqual(KIDS);
    await type("a3", "Enter", { shiftKey: true });
    await type("a4", "Enter");
    expect(names()).toEqual(["Defter", "a", "a1", "a2", "a3", "a4", "b"]);
    await press("Enter", { shiftKey: true });
    await type("yarım", "Escape");
    expect(kids().a).toEqual(["a1", "a2", "a3", "a4"]);
  });

  it("toplu işten önce yazılmakta olan ad kaydedilir, kutu açık kalır; Esc yine kapatır", async () => {
    const rename = vi.fn();
    const { place, press, focus } = show(KIDS, { rename });
    focus("b");
    await press("F2");
    await act(async () => saveTyped());
    expect(rename).not.toHaveBeenCalled();
    place.querySelector<HTMLInputElement>("input.map-name")!.value = "yarım ad";
    await act(async () => saveTyped());
    expect(rename.mock.calls).toEqual([["b", "yarım ad"]]);
    expect(place.querySelector("input.map-name")).toBe(document.activeElement);
    await press("Escape");
    expect(place.querySelector("input.map-name")).toBeNull();
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it("yeni sayfanın taslağı toplu işten önce kaydedilmez; bitince bir kez açılır", async () => {
    const add = vi.fn((_: string, __: number, title: string) => title);
    const { place, press, type, focus } = show(KIDS, { add });
    focus("a");
    await press("ArrowRight");
    await press("ArrowLeft");
    await press("Tab");
    place.querySelector<HTMLInputElement>("input.map-name")!.value = "yeni";
    await act(async () => saveTyped());
    expect(add).not.toHaveBeenCalled();
    await type("yeni", "Enter");
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("F2 adı yazdırır; seçim yokken Sekme haritadan çıkar", async () => {
    const rename = vi.fn();
    const { place, press, type, focus } = show(KIDS, { rename });
    focus("b");
    await press("Tab");
    expect(place.querySelector("input")).toBeNull();
    await press("F2");
    await type("yeni ad", "Enter");
    expect(rename).toHaveBeenCalledWith("b", "yeni ad");
  });

  it("Shift ve oklar maddeyi oynatır, sayfaya dokunmaz", async () => {
    const place = vi.fn();
    const { press, focus, kids } = show(KIDS, { place });
    focus("a1");
    await press("ArrowDown", { shiftKey: true });
    const [layout, places, how] = place.mock.calls[0]!;
    expect([layout, [...places.keys()], how]).toEqual([ROOT, ["a1"], "keys"]);
    expect(places.get("a1").in).toBe("a");
    expect(kids()).toEqual(KIDS);
  });

  it("fareyle boş yere sürüklenen orada kalır; Esc bırakır, bir sayfanın üstü taşır", async () => {
    vi.stubGlobal("PointerEvent", MouseEvent);
    const [place, carry] = [vi.fn(), vi.fn()];
    const { place: box } = show(KIDS, { place, carry });
    const canvas = box.querySelector("canvas")!;
    await act(async () => void (await new Promise((done) => setTimeout(done, 60))));
    // Maddenin ekrandaki yeri, onunla birlikte giden ağaç öğesinden okunur.
    const spot = async (name: string) => {
      act(() => [...box.querySelectorAll<HTMLElement>("[role=treeitem]")].find(({ textContent }) => textContent === name)!.focus());
      await act(async () => void (await new Promise((done) => setTimeout(done, 60))));
      const [x, y] = box.querySelector<HTMLElement>("[role=tree]")!.style.transform.match(/-?[\d.]+/g)!.map(Number);
      return { clientX: x! + 20, clientY: y! + 16 };
    };
    const drag = async (from: { clientX: number; clientY: number }, to: { clientX: number; clientY: number }, end = "pointerup") => {
      const fire = (target: EventTarget, name: string, at: object) => act(() => void target.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, buttons: 1, ...at })));
      await fire(canvas, "pointerdown", from);
      await fire(window, "pointermove", to);
      if (end === "Escape") act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
      await fire(window, "pointerup", to);
      await act(async () => void (await new Promise((done) => setTimeout(done, 60))));
    };
    const from = await spot("a1");
    await drag(from, { clientX: from.clientX + 90, clientY: from.clientY - 150 }, "Escape");
    expect(place).not.toHaveBeenCalled();
    await drag(from, { clientX: from.clientX + 90, clientY: from.clientY - 150 });
    expect(place.mock.calls[0]![2]).toBe("drag");
    await drag(await spot("a1"), await spot("b"));
    expect(carry).toHaveBeenCalledWith("a1", "b");
    expect(place).toHaveBeenCalledTimes(1);
  });

  it("sayfa adı HTML olarak basılmaz", () => {
    const { place, names } = show({ [ROOT]: ["<img src=x onerror=alert(1)>"] });
    expect(names()[1]).toBe("<img src=x onerror=alert(1)>");
    expect(place.querySelector("img")).toBeNull();
  });
});
