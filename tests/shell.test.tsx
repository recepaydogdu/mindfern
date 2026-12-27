import { Capture } from "../src/home/capture";
import { Documents } from "../src/editor/documents";
import { LanguageContext, translate } from "../src/i18n";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTION_IDS, ACTIONS, resolveShortcuts } from "../src/actions/actions";
import { formatCombo, type Keymap, US_KEYMAP } from "../src/actions/keys";
import { menuSpec, titleCase } from "../src/actions/menu";
import { fakeMachine, fakeNotices } from "./notices";
import { Commands } from "../src/commands";
import { current, START, step, visit } from "../src/shell/history";
import { Shell } from "../src/shell/Shell";
import { activeTab, closeOthers, closeTab, mapTabs, MOST_TABS, moveTab, nextTab, openTab, readTabs, storeTabs } from "../src/shell/tabs";
import type { system } from "../src/shell/system";
import { dropTarget, keyboardTarget, visibleNodes } from "../src/shell/tree";
import { Workspace } from "../src/store/workspace";
import { Section } from "../src/ui/Section";

const newSpace = () => new Workspace({ pages: [], settings: { welcomed: true, look: { intro: false } } }, { apply: async () => {}, content: async () => null });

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
    // Bazı komutlar bilerek tuşsuzdur.
    const withKeys = ACTION_IDS.filter((id) => ACTIONS[id].keys.length);
    const keys = withKeys.map((id) => JSON.stringify(shortcuts[id]));
    expect(keys).not.toContain("null");
    expect(new Set(keys).size).toBe(keys.length);
    const items = menuSpec((key) => key, shortcuts, keymap, () => true, "tr").flatMap((menu) => menu.items);
    for (const id of withKeys) {
      const item = items.find((i) => "id" in i && i.id === id) as { shortcut: { key: string } };
      expect(item.shortcut.key).toBe(keymap[shortcuts[id]!.code]!.toLowerCase());
    }
  });

  it("macOS menüsünde sözcükler büyük harfle başlar", () => {
    expect(titleCase("Kenar çubuğunu göster veya gizle", "tr")).toBe("Kenar Çubuğunu Göster veya Gizle");
    expect(titleCase("İçe aktar…", "tr")).toBe("İçe Aktar…");
    expect(titleCase("Find in page", "en")).toBe("Find in Page");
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

describe("sekmeler", () => {
  const shown = (tabs: ReturnType<typeof readTabs>) => tabs.list.map(({ history }) => current(history));
  const open = (tabs: ReturnType<typeof readTabs>, ...places: string[]) => places.reduce((now, place) => openTab(now, place)!, tabs);
  const start = () => readTabs(undefined, () => true);

  it("yeni sekme açığın yanında açılır; kapatınca komşusu seçilir; sonuncusu kapanmaz", () => {
    let tabs = open(start(), "a", "b");
    expect(shown(tabs)).toEqual([null, "a", "b"]);
    tabs = nextTab(tabs, -1);
    tabs = open(tabs, "c");
    expect(shown(tabs)).toEqual([null, "a", "c", "b"]);
    tabs = closeTab(tabs, tabs.active);
    expect(current(activeTab(tabs).history)).toBe("b");
    expect(current(activeTab(nextTab(tabs, 1)).history)).toBeNull();
    const alone = closeOthers(tabs, tabs.active);
    expect(closeTab(alone, alone.active)).toBe(alone);
  });

  it("en çok 20 sekme açılır; sıralama sınırdan taşmaz", () => {
    let tabs = start();
    for (let i = 1; i < MOST_TABS; i++) tabs = openTab(tabs, `p${i}`)!;
    expect(openTab(tabs, "fazla")).toBeUndefined();
    const { id } = tabs.list[2]!;
    expect(moveTab(tabs, id, 0).list[0]!.id).toBe(id);
    expect(moveTab(tabs, id, 20)).toBe(tabs);
  });

  it("saklanıp geri gelir; silinen sayfanın sekmesi gelmez, tek sekme saklanmaz", () => {
    const tabs = open(start(), "a", "b", "c");
    const back = readTabs(storeTabs(nextTab(tabs, -1)), (id) => id !== "a");
    expect(shown(back)).toEqual([null, "b", "c"]);
    expect(current(activeTab(back).history)).toBe("b");
    expect(storeTabs(start())).toEqual({});
    expect(shown(readTabs({ places: ["a", 5], at: "x" }, () => true))).toEqual([null]);
    expect(mapTabs(tabs, (history) => history).list).toEqual(tabs.list);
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
    return { space, commands, a, b, c, a1, move, shape, node };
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

  it("en üstteki sabitlenen sayfa yalnız kendi bölümünde durur, alt sayfası iki yerde de görünür", () => {
    const { space, commands, a, b, c, a1, move } = tree();
    const shape = (part: "pages" | "pinned" | "whole") => visibleNodes(space, new Set([a, b, c]), part).map((n) => "-".repeat(n.depth) + n.page.title);
    commands.setPinned(b, true);
    expect([shape("pages"), shape("pinned"), shape("whole")]).toEqual([["A", "-A1", "C"], ["B"], ["A", "-A1", "B", "C"]]);
    // Aradaki sabitlenen sayfa görünmediği için bir basışta üstünden geçilir.
    move(c, keyboardTarget(space, c, "up", "pages"));
    expect(shape("pages")).toEqual(["C", "A", "-A1"]);
    move(c, keyboardTarget(space, c, "down", "pages"));
    expect(shape("whole")).toEqual(["A", "-A1", "C", "B"]);
    commands.setPinned(a1, true);
    expect(shape("pages")).toEqual(["A", "-A1", "C"]);
    commands.setPinned(a, true);
    // Kendi satırı olan alt sayfa, üst sayfasının altında yinelenmez.
    expect(shape("pinned").toSorted()).toEqual(["A", "A1", "B"]);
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
    stay: vi.fn(async () => {}),
    ...fakeMachine(),
    setZoom: vi.fn(async () => {}),
    notices: fakeNotices(),
    quickKey: vi.fn(async () => {}),
    quickToggle: vi.fn(async () => {}),
    emit: vi.fn(async () => {}),
    listen: async () => () => {},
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
    const space = new Workspace({ pages: [], settings: { welcomed: true, look: { intro: false } } }, { apply, content: async () => null });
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

  it("kenar çubuğundaki artı dört tür sayfa ekler, Çöp listeyle kaymaz", async () => {
    const { space } = await open();
    const kinds = async (row: number) => {
      await click("Yeni ekle");
      const rows = [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")];
      expect(rows).toHaveLength(4);
      await act(async () => rows[row]!.click());
    };
    for (const row of [0, 1, 2, 3]) {
      await kinds(row);
      await click("Hayır");
    }
    expect(space.children(null).map(({ kind }) => kind).sort()).toEqual(["board", "database", "page", "sheet"]);
    expect(find("Çöp").closest(".sidebar-scroll")).toBeNull();
  });

  it("artı örnek ister misin diye sorar; “Her zaman boş getir” bir daha sordurmaz", async () => {
    const { space } = await open();
    const add = async (row: number) => {
      await click("Yeni ekle");
      await act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")][row]!.click());
    };
    const asked = () => !!document.body.querySelector(".ask-sample");
    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    await add(1);
    expect(asked()).toBe(true);
    expect(space.children(null)).toHaveLength(0);
    await click("Evet");
    await settle();
    const [base] = space.children(null);
    expect(space.children(base!.id)).toHaveLength(6);
    expect(document.body.querySelector(".sample-bar")?.textContent).toContain("Bu bir örnek");
    // Hemen yazılan başlığa gitsin; düğmede kalırsa Enter bir örnek daha açar.
    expect((document.activeElement as HTMLTextAreaElement).value).toBe(base!.title);
    await click("Temizle");
    await settle();
    expect(space.children(base!.id)).toHaveLength(0);
    expect(document.body.querySelector(".sample-bar")).toBeNull();
    await click("Geri al");
    await settle();
    expect(space.children(base!.id)).toHaveLength(6);
    await click("Örneği tut");
    await settle();
    expect(document.body.querySelector(".sample-bar")).toBeNull();

    await add(0);
    await click("Her zaman boş getir");
    expect(space.setting("samples")).toBe(false);
    await add(3);
    expect(asked()).toBe(false);
    expect(space.children(null).filter(({ style }) => (style as { sample?: true } | null)?.sample)).toEqual([]);
  });

  it("⌘N ve menüler sormadan boş açar", async () => {
    const { space } = await open();
    for (const id of ["newPage", "newBoard", "newSheet"]) await choose(id);
    expect(document.body.querySelector(".ask-sample")).toBeNull();
    expect(space.children(null).map(({ title, style }) => [title, style])).toEqual([["", null], ["", null], ["", null]]);
  });

  it("ayarların dışına basınca kapanır, içine basınca kapanmaz", async () => {
    await open();
    await click("Ayarlar");
    const dialog = document.body.querySelector("dialog.settings")!;
    const down = (target: Element) => act(async () => void target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 })));
    await down(dialog.querySelector("h2")!);
    expect(dialog.isConnected).toBe(true);
    await down(dialog);
    expect(dialog.isConnected).toBe(false);
  });

  it("odak kipi kapanınca bildirimi de gider", async () => {
    const { commands } = await open();
    await act(async () => void commands.createPage({ title: "Bir" }));
    await click("Bir");
    await choose("focusMode");
    expect(document.body.textContent).toContain(translate("tr", "focus.on"));
    await choose("focusMode");
    expect(document.body.textContent).not.toContain(translate("tr", "focus.on"));
  });

  it("yaklaşanların beşten sonrası düğmeyle açılır", async () => {
    const { space, commands } = await open();
    const capture = new Capture(space, commands, new Documents(space, "tr"), (key, values) => translate("tr", key, values), "tr");
    await act(async () => {
      for (let i = 0; i < 7; i++) await capture.save(`yarın 1${i}:00 görüşme ${i}`, "auto", { now: new Date() });
    });
    const rows = () => document.body.querySelectorAll(".home-coming li").length;
    expect(rows()).toBe(5);
    await click("Tümünü göster (7)");
    expect(rows()).toBe(7);
    await click("Daha az göster");
    expect(rows()).toBe(5);
  });

  it("sayfa menüsünde kısayollar yazar, sunum ve çalışma ikinci listededir", async () => {
    const { commands } = await open();
    await act(async () => void commands.createPage({ title: "Bir" }));
    await click("Bir");
    await act(async () => document.body.querySelector<HTMLElement>('main [aria-label="Sayfa menüsü"], .paper [aria-label="Sayfa menüsü"]')!.click());
    const row = (text: string) => [...document.body.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((each) => each.textContent!.startsWith(text));
    expect(row("Odak kipi")!.textContent).toContain("⌘");
    expect(row("Kartlarla çalış")).toBeUndefined();
    await act(async () => row("Sunum ve çalışma")!.click());
    expect(row("Sunumu başlat")!.textContent).toContain("⇧⌘P");
    expect(row("Kartlarla çalış")).toBeDefined();
  });

  it("bütün pencere çökerse ileti çıkar ve yeniden denenince döner", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = true;
    const Part = () => {
      if (broken) throw new Error("deneme");
      return <p>açıldı</p>;
    };
    const changes = vi.fn();
    await act(async () => root.render(<LanguageContext value="tr"><Section whole onChange={changes}><Part /></Section></LanguageContext>));
    expect(box.textContent).toContain("Mindfern bir sorunla karşılaştı");
    expect(changes).toHaveBeenLastCalledWith(true);
    broken = false;
    await click("Yeniden dene");
    expect(box.textContent).toBe("açıldı");
    expect(changes).toHaveBeenLastCalledWith(false);
  });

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
    await choose("closeTab");
    expect(fake.hideWindow).toHaveBeenCalledTimes(2);
    await choose("quit");
    expect(fake.quit).toHaveBeenCalledOnce();
    expect(space.saver.status.state).toBe("saved");
  });

  const row = (id: string) => document.body.querySelector<HTMLElement>(`[role=treeitem][data-id="${id}"], [data-id="${id}"] [role=treeitem]`)!;
  const tap = (element: Element, init: MouseEventInit = {}) =>
    act(async () => void element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
  const pane = (side: boolean) => document.body.querySelector<HTMLTextAreaElement>(side ? "[data-pane=side] textarea" : "main textarea")?.value;
  const tabNames = () => [...document.body.querySelectorAll("[role=tab]")].map((tab) => tab.getAttribute("title"));

  it("ağaçtaki satırın adı yalnız sayfanın adıdır, düğmeleri karışmaz", async () => {
    const { commands } = await open();
    let id = "";
    act(() => void commands.createPage({ title: "Alt", parent: (id = commands.createPage({ title: "Üst" })) }));
    expect(row(id).getAttribute("aria-label")).toBe("Üst");
  });

  it("⌘ ile tıklama yeni sekmede, ⌥ ile tıklama yanda açar; çöpe giden ikisinden de kalkar", async () => {
    const { space, commands } = await open();
    let [a, b, c] = ["", "", ""];
    await act(async () => {
      [a, b, c] = ["A", "B", "C"].map((title) => commands.createPage({ title })) as [string, string, string];
    });
    await tap(row(a));
    await tap(row(b), { metaKey: true });
    expect([tabNames(), pane(false)]).toEqual([["A", "B"], "B"]);
    await tap(row(c), { altKey: true });
    expect([pane(false), pane(true)]).toEqual(["B", "C"]);
    // Yandaki sayfa asıl bölmede açılınca iki kez gösterilmez.
    await tap(row(c));
    expect([pane(false), pane(true)]).toEqual(["C", undefined]);
    await choose("back");
    expect([pane(false), pane(true)]).toEqual(["B", "C"]);
    expect(space.setting("tabs")).toEqual({ places: [a, b], at: 1 });
    await choose("previousTab");
    expect(pane(false)).toBe("A");
    await act(async () => void commands.trashPage(b));
    // Önce yandaki kapanır, sonra sekme.
    await choose("closeTab");
    expect(pane(true)).toBeUndefined();
    await choose("closeTab");
    expect(document.body.querySelector("[role=tablist]")).toBeNull();
  });

  it("açık sayfa yana alınınca asıl bölmeye önceki gelir; başlık doğru sayfaya yazılır", async () => {
    const { space, commands } = await open();
    let [a, b] = ["", ""];
    await act(async () => {
      [a, b] = ["A", "B"].map((title) => commands.createPage({ title })) as [string, string];
    });
    await tap(row(a));
    await tap(row(b));
    await choose("openBeside");
    expect([pane(false), pane(true)]).toEqual(["A", "B"]);
    const field = document.body.querySelector<HTMLTextAreaElement>("[data-pane=side] textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "B yeni");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect([space.page(a)!.title, space.page(b)!.title]).toEqual(["A", "B yeni"]);
    await choose("focusMode");
    expect([pane(true), document.body.querySelector("aside")]).toEqual([undefined, null]);
    await press(document.body, { key: "Escape" });
    expect(pane(true)).toBe("B yeni");
    await choose("openBeside");
    expect(pane(true)).toBeUndefined();
  });

  it("kaydedilemeyen değişiklik varken ilk çıkış isteği durur", async () => {
    await open(async () => {
      throw { kind: "full", message: "" };
    });
    await choose("newPage");
    await choose("quit");
    expect(fake.quit).not.toHaveBeenCalled();
    expect(fake.stay).toHaveBeenCalledOnce();
    expect(fake.showWindow).toHaveBeenCalled();
    expect(box.textContent).toContain("Diskte yer kalmadığı için");
    await choose("quit");
    expect(fake.quit).toHaveBeenCalledExactlyOnceWith(false);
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
    await click("Geri al");
    expect(space.page(a)?.parent).toBeNull();
  });

  it("kısayol değişir, çakışma ve ayrılmış tuş uyarılır, silinir, sıfırlanır", async () => {
    const { space } = await open();
    await click("Ayarlar");
    await click("Kısayollar");
    const saved = () => space.setting("shortcuts") as Record<string, unknown> | undefined;
    await click("Yeni sayfa kısayolunu değiştir, şu an ⌘N");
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
    await click("Yeni sayfa kısayolunu değiştir, şu an ⌥⌘I");
    await press(find("Tuşlara bas"), { key: "Backspace", code: "Backspace" });
    expect(saved()?.newPage).toBeNull();
    await click("Hepsini öntanımlıya döndür");
    await act(async () => document.body.querySelector<HTMLElement>("[role=alertdialog] .button-main")!.click());
    expect(saved()).toEqual({});
    find("Yeni sayfa kısayolunu değiştir, şu an ⌘N");
  });

  it("uzun ağacın yalnız görünen satırları çizilir, klavye yine her satıra gider", async () => {
    const { commands } = await open();
    const ids: string[] = [];
    await act(async () => {
      for (let i = 0; i < 300; i++) ids.push(commands.createPage({ title: `Sayfa ${i}` }));
    });
    const drawn = () => document.body.querySelectorAll("[role=treeitem]").length;
    expect(drawn()).toBeLessThan(60);
    await act(async () => row(ids[0]!).focus());
    await press(row(ids[0]!), { key: "End" });
    const last = row(ids[299]!);
    expect(document.activeElement).toBe(last);
    expect([last.getAttribute("aria-posinset"), last.getAttribute("aria-setsize"), last.tabIndex]).toEqual(["300", "300", 0]);
    await press(last, { key: "ArrowUp" });
    expect(document.activeElement).toBe(row(ids[298]!));
    await press(row(ids[298]!), { key: "Enter" });
    expect(title()).toBe("Sayfa 298");
    expect(drawn()).toBeLessThan(60);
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
