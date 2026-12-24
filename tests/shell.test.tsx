import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTION_IDS, resolveShortcuts } from "../src/actions/actions";
import { formatCombo, type Keymap, US_KEYMAP } from "../src/actions/keys";
import { menuSpec } from "../src/actions/menu";
import { Commands } from "../src/commands";
import { current, START, step, visit } from "../src/shell/history";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { dropTarget, keyboardTarget, visibleNodes } from "../src/shell/tree";
import { Workspace } from "../src/store/workspace";
import { Section } from "../src/ui/Section";

const newSpace = () => new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });

/** Mac'in Türkçe Q düzeni. */
const TURKISH: Keymap = {
  ...US_KEYMAP,
  Backquote: '"',
  Minus: "*",
  Equal: "-",
  KeyI: "ı",
  BracketLeft: "ğ",
  BracketRight: "ü",
  Semicolon: "ş",
  Quote: "i",
  Backslash: ",",
  Comma: "ö",
  Period: "ç",
  Slash: ".",
};

describe("kısayollar", () => {
  const show = (keymap: Keymap, language: string) =>
    Object.fromEntries(
      Object.entries(resolveShortcuts(keymap, {})).map(([id, c]) => [id, c && formatCombo(c, keymap, language)]),
    );

  it("ABD klavyesinde bilinen tuşlar", () => {
    expect(show(US_KEYMAP, "en")).toMatchObject({
      settings: "⌘,",
      toggleSidebar: "⌘\\",
      back: "⌘[",
      forward: "⌘]",
      zoomIn: "⌘=",
      zoomOut: "⌘-",
      redo: "⇧⌘Z",
    });
  });

  it("Türkçe klavyede ayarlar ⌘, kalır, kenar çubuğu başka tuş alır", () => {
    expect(show(TURKISH, "tr")).toMatchObject({
      settings: "⌘,",
      toggleSidebar: "⌃⌘S",
      back: "⌘Ğ",
      forward: "⌘Ü",
      zoomIn: "⌘*",
      zoomOut: "⌘-",
    });
  });

  it.each([US_KEYMAP, TURKISH])("hiçbir tuş iki komuta düşmez ve menüdeki tuş listedekiyle aynıdır", (keymap) => {
    const shortcuts = resolveShortcuts(keymap, {});
    const keys = ACTION_IDS.map((id) => JSON.stringify(shortcuts[id]));
    expect(keys).not.toContain("null");
    expect(new Set(keys).size).toBe(keys.length);
    const items = menuSpec((key) => key, shortcuts, keymap, () => true).flatMap((menu) => menu.items);
    for (const id of ACTION_IDS) {
      const item = items.find((i) => "id" in i && i.id === id) as { shortcut: { key: string } };
      expect(item.shortcut.key).toBe(keymap[shortcuts[id]!.code]!.toLowerCase());
    }
  });

  it("kaldırılan ve değiştirilen kısayol korunur, öntanımlısı başkasına çarpmaz", () => {
    const keyN = { code: "KeyN", cmd: true, ctrl: false, alt: false, shift: false };
    const shortcuts = resolveShortcuts(US_KEYMAP, { settings: null, back: keyN });
    expect(shortcuts.settings).toBeNull();
    expect(shortcuts.back).toEqual(keyN);
    expect(shortcuts.newPage).toBeNull();
  });
});

describe("gezinme", () => {
  it("geri ve ileri gider, silinmiş sayfayı atlar, en çok 60 yer tutar", () => {
    let history = ["a", "b", "c"].reduce(visit, START);
    const alive = (id: string) => id !== "b";
    history = step(history, -1, alive)!;
    expect(current(history)).toBe("a");
    expect(current(step(history, 1, alive)!)).toBe("c");
    expect(step(visit(history, "d"), 1, alive)).toBeUndefined();
    for (let i = 0; i < 100; i++) history = visit(history, `p${i}`);
    expect(history.places).toHaveLength(60);
    expect(current(history)).toBe("p99");
  });
});

describe("sayfa ağacı", () => {
  function tree() {
    const space = newSpace();
    const commands = new Commands(space);
    const [a, b, c] = ["A", "B", "C"].map((title) => commands.createPage({ title })) as [string, string, string];
    const a1 = commands.createPage({ title: "A1", parent: a });
    const move = (id: string, target: ReturnType<typeof dropTarget>) =>
      target && commands.movePage(id, target.parent, target.index);
    const shape = () => visibleNodes(space, new Set([a, b, c])).map((n) => "-".repeat(n.depth) + n.page.title);
    const node = (id: string) => visibleNodes(space, new Set([a, b, c])).find((n) => n.page.id === id)!;
    return { space, a, b, c, a1, move, shape, node };
  }

  it("bırakılan yere taşır", () => {
    const { space, a, b, c, a1, move, shape, node } = tree();
    move(c, dropTarget(space, c, node(a), "before"));
    expect(shape()).toEqual(["C", "A", "-A1", "B"]);
    move(c, dropTarget(space, c, node(b), "after"));
    expect(shape()).toEqual(["A", "-A1", "B", "C"]);
    move(c, dropTarget(space, c, node(a), "after"));
    expect(shape()).toEqual(["A", "-C", "-A1", "B"]);
    move(b, dropTarget(space, b, node(a), "inside"));
    expect(shape()).toEqual(["A", "-C", "-A1", "-B"]);
    expect(dropTarget(space, a, node(a1), "inside")).toBeUndefined();
    expect(dropTarget(space, a, node(a), "before")).toBeUndefined();
  });

  it("klavyeyle taşır", () => {
    const { space, a, b, a1, move, shape } = tree();
    move(b, keyboardTarget(space, b, "up"));
    expect(shape()).toEqual(["B", "A", "-A1", "C"]);
    move(b, keyboardTarget(space, b, "down"));
    move(b, keyboardTarget(space, b, "in"));
    expect(shape()).toEqual(["A", "-A1", "-B", "C"]);
    move(a1, keyboardTarget(space, a1, "out"));
    expect(shape()).toEqual(["A", "-B", "A1", "C"]);
    expect(keyboardTarget(space, a, "up")).toBeUndefined();
    expect(keyboardTarget(space, a, "out")).toBeUndefined();
  });
});

describe("kabuk", () => {
  let root: Root;
  let box: HTMLElement;
  let menu: (id: string) => void;
  const fake = {
    keymap: async () => TURKISH,
    setMenu: vi.fn(async () => {}),
    onMenu: async (run: typeof menu) => {
      menu = run;
      return () => {};
    },
    onCloseRequested: async () => () => {},
    showWindow: vi.fn(async () => {}),
    hideWindow: vi.fn(async () => {}),
    quit: vi.fn(async () => {}),
    setZoom: vi.fn(async () => {}),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    // jsdom'da pencere katmanı yok.
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) {
        this.open = true;
      },
      close(this: HTMLDialogElement) {
        this.open = false;
      },
    });
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });

  async function open(apply: () => Promise<void> = async () => {}) {
    const space = new Workspace({ pages: [], settings: {} }, { apply, content: async () => null });
    const commands = new Commands(space);
    await act(async () =>
      root.render(<Shell language="tr" space={space} commands={commands} system={fake as unknown as typeof system} />),
    );
    return { space, commands };
  }
  const find = (label: string) => {
    const all = [...document.body.querySelectorAll<HTMLElement>("button, input, textarea, [role=treeitem]")];
    const found = all.find((e) => (e.getAttribute("aria-label") ?? e.textContent) === label);
    if (!found) throw new Error(`${label} bulunamadı`);
    return found;
  };
  const click = (label: string) => act(async () => find(label).click());
  const press = (target: Element, init: KeyboardEventInit) =>
    act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
  const choose = (id: string) => act(async () => menu(id));
  const title = () => document.body.querySelector<HTMLTextAreaElement>("textarea")?.value;

  it("menüdeki her komut bir iş yapar", async () => {
    const { space, commands } = await open();
    await choose("newPage");
    expect(document.activeElement).toBe(document.body.querySelector("textarea"));
    await act(async () => commands.renamePage(space.children(null)[0]!.id, "Bir"));
    await choose("newPage");
    expect(title()).toBe("");
    await choose("back");
    expect(title()).toBe("Bir");
    await choose("forward");
    expect(title()).toBe("");
    await choose("undo");
    expect(space.children(null)).toHaveLength(1);
    await choose("redo");
    expect(space.children(null)).toHaveLength(2);
    await choose("toggleSidebar");
    expect(document.body.querySelector("aside")).toBeNull();
    await choose("toggleSidebar");
    expect(document.body.querySelector("aside")).not.toBeNull();
    await choose("toggleMode");
    expect(document.documentElement.dataset.mode).toBe("dark");
    await choose("zoomIn");
    expect(fake.setZoom).toHaveBeenLastCalledWith(1.1);
    expect(box.textContent).toContain("Boyut %110");
    await choose("zoomOut");
    await choose("zoomOut");
    expect(fake.setZoom).toHaveBeenLastCalledWith(0.91);
    await choose("actualSize");
    expect(fake.setZoom).toHaveBeenLastCalledWith(1);
    await choose("settings");
    expect(document.body.querySelector("dialog.settings")).not.toBeNull();
    await choose("closeWindow");
    expect(fake.hideWindow).toHaveBeenCalledOnce();
    await choose("quit");
    expect(fake.quit).toHaveBeenCalledOnce();
    expect(space.saver.status.state).toBe("saved");
  });

  it("kaydedilemeyen değişiklik varken ilk çıkış isteği durur", async () => {
    await open(async () => {
      throw { kind: "full", message: "" };
    });
    await choose("newPage");
    await choose("quit");
    expect(fake.quit).not.toHaveBeenCalled();
    expect(fake.showWindow).toHaveBeenCalled();
    expect(box.textContent).toContain("Diskte yer kalmadığı için");
    await choose("quit");
    expect(fake.quit).toHaveBeenCalledOnce();
  });

  it("sayfa menüsünden taşır ve geri alır", async () => {
    const { space, commands } = await open();
    let a = "";
    let b = "";
    await act(async () => {
      a = commands.createPage({ title: "A" });
      b = commands.createPage({ title: "Işık" });
    });
    await act(async () => document.body.querySelector<HTMLElement>(`[data-id="${a}"] [aria-label="Sayfa menüsü"]`)!.click());
    await click("Şuraya taşı…");
    const search = find("Ara") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "isik");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(search, { key: "Enter" });
    expect(space.page(a)?.parent).toBe(b);
    await click("Geri Al");
    expect(space.page(a)?.parent).toBeNull();
  });

  it("kısayol değişir, çakışma ve ayrılmış tuş uyarılır, silinir, sıfırlanır", async () => {
    const { space } = await open();
    await click("Ayarlar");
    await click("Kısayollar");
    const saved = () => space.setting("shortcuts") as Record<string, unknown> | undefined;
    await click("Yeni Sayfa kısayolunu değiştir, şu an ⌘N");
    const button = find("Tuşlara bas");
    expect(document.activeElement).toBe(button);
    const lastMenu = () => (fake.setMenu.mock.lastCall as unknown as [{ items: unknown[] }[]])[0];
    expect(lastMenu().flatMap((m) => m.items)).toEqual([]);
    await press(button, { key: ",", code: "Backslash", metaKey: true });
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("Ayarlar");
    await press(button, { key: "c", code: "KeyC", metaKey: true });
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("sistem");
    await press(button, { key: "a", code: "KeyA" });
    expect(document.body.querySelector("[role=alert]")?.textContent).toContain("⌘ veya ⌃");
    expect(saved()).toBeUndefined();
    await press(button, { key: "i", code: "KeyI", metaKey: true, altKey: true });
    expect(saved()?.newPage).toMatchObject({ code: "KeyI", alt: true });
    expect(lastMenu().flatMap((m) => m.items)).not.toEqual([]);
    await click("Yeni Sayfa kısayolunu değiştir, şu an ⌥⌘I");
    await press(find("Tuşlara bas"), { key: "Backspace", code: "Backspace" });
    expect(saved()?.newPage).toBeNull();
    await click("Hepsini öntanımlıya döndür");
    await act(async () => document.body.querySelector<HTMLElement>("[role=alertdialog] .button-main")!.click());
    expect(saved()).toEqual({});
    find("Yeni Sayfa kısayolunu değiştir, şu an ⌘N");
  });

  it("çöken bölüm diğerlerini kapatmaz", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    const Bad = () => {
      if (broken) throw new Error("deneme");
      return <p>düzeldi</p>;
    };
    await act(async () =>
      root.render(
        <>
          <Section>
            <Bad />
          </Section>
          <p>sağlam</p>
        </>,
      ),
    );
    expect(box.textContent).toContain("sağlam");
    expect(document.body.querySelector("[role=alert]")).not.toBeNull();
    broken = false;
    await act(async () => document.body.querySelector("button")!.click());
    expect(box.textContent).toContain("düzeldi");
  });
});
