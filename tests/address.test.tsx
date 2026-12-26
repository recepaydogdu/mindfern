import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/shell/abilities", async (real) => ({ ...(await real<object>()), abilities: { address: true } }));
const { addressOf, readAddress, tabsFromAddress, useAddress } = await import("../src/shell/address");
const { current, step, visit } = await import("../src/shell/history");
const { activeTab, mapTabs } = await import("../src/shell/tabs");

describe("adres", () => {
  it("yazılan adres aynı yere döner", () => {
    for (const [space, place, many, path] of [
      ["ilk", null, false, "/"],
      ["ilk", "sayfa-1", false, "/s/sayfa-1"],
      ["ilk", "sayfa-1", true, "/a/ilk/s/sayfa-1"],
      ["ilk", null, true, "/a/ilk"],
      ["is-2", "map", false, "/a/is-2/s/map"],
    ] as const) {
      expect(addressOf(space, place, many)).toBe(path);
      expect(readAddress(path)).toEqual({ space: path === "/" ? undefined : space, place });
    }
  });
  it("tanınmayan adres hata vermez, son açık alanın ana sayfasıdır", () => {
    for (const path of ["/baska", "/s/", "/s/a/b", "/a/../s/x", "/s/%E0%A4%A", "/s/<b>", `/s/${"a".repeat(500)}`]) expect(readAddress(path)).toEqual({ space: undefined, place: null });
  });
});

describe("tarayıcının geri ve ileri düğmesi", () => {
  beforeEach(() => {
    sessionStorage.clear();
    history.replaceState(null, "", "/s/a");
  });
  const useBoth = () => {
    const [tabs, setTabs] = useState(() => tabsFromAddress("ilk", (id) => id !== "silinen"));
    return { tabs, setTabs, browse: useAddress("ilk", false, tabs, setTabs) };
  };
  const open = () => {
    const root = createRoot(document.createElement("div"));
    const result = {} as { current: ReturnType<typeof useBoth> };
    const Probe = () => ((result.current = useBoth()), null);
    act(() => root.render(<Probe />));
    return { result, unmount: () => act(() => root.unmount()) };
  };
  const at = (view: ReturnType<typeof open>) => [current(activeTab(view.result.current.tabs).history), location.pathname];
  const go = (view: ReturnType<typeof open>, place: string | null) => act(() => view.result.current.setTabs(mapTabs(view.result.current.tabs, (history) => visit(history, place))));
  const move = async (run: () => void) => {
    const moved = new Promise((done) => addEventListener("popstate", done, { once: true }));
    await act(async () => {
      run();
      await moved;
    });
  };

  it("gezilen yerler adrese yazılır; geri, ileri ve uygulamanın kendi düğmesi aynı adımı atar", async () => {
    const view = open();
    expect(at(view)).toEqual(["a", "/s/a"]);
    go(view, "b");
    go(view, null);
    expect(at(view)).toEqual([null, "/"]);
    await move(() => history.back());
    expect(at(view)).toEqual(["b", "/s/b"]);
    const back = step(activeTab(view.result.current.tabs).history, -1, () => true)!;
    await move(() => expect(view.result.current.browse(-1, back)).toBe(true));
    expect(at(view)).toEqual(["a", "/s/a"]);
    await move(() => history.forward());
    expect(at(view)).toEqual(["b", "/s/b"]);
    // Geriye gidip başka yere geçince ileri kalmaz.
    go(view, "c");
    expect(view.result.current.browse(1, visit(activeTab(view.result.current.tabs).history, null))).toBe(false);
    expect(document.title).not.toContain("c");
  });

  it("yenileyince aynı sayfada, gezilen yerlerle açılır", () => {
    const view = open();
    go(view, "b");
    view.unmount();
    const again = open();
    expect(at(again)).toEqual(["b", "/s/b"]);
    expect(activeTab(again.result.current.tabs).history.places).toEqual(["a", "b"]);
    again.unmount();
    // Elle yazılan ya da silinmiş sayfanın adresi de olduğu gibi açılır; ekran sayfanın olmadığını söyler.
    history.replaceState(null, "", "/s/silinen");
    expect(at(open())).toEqual(["silinen", "/s/silinen"]);
  });
});
