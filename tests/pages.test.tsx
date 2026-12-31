import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { US_KEYMAP } from "../src/actions/keys";
import { fakeMachine, fakeNotices } from "./notices";
import { Commands } from "../src/commands";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { readCover, readStyle } from "../src/store/look";
import type { Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { pagePaper, readLook } from "../src/theme/look";
import emoji from "../src/ui/emoji.json";
import { drawSeeds } from "../src/ui/CoverPicker";
import { sceneOf } from "../src/ui/CoverArt";
import { readIcon } from "../src/ui/icons";
import { fold } from "../src/ui/Menu";

const DAY = 24 * 60 * 60 * 1000;
const FILE = "a".repeat(64);

function setup(settings = {}) {
  const written: Op[] = [];
  const space = new Workspace(
    { pages: [], settings },
    { apply: async (ops) => void written.push(...ops), content: async () => null },
  );
  const commands = new Commands(space);
  const add = (title: string, parent: string | null = null) => commands.createPage({ title, parent });
  const names = (parent: string | null = null): string[] => space.children(parent).map((p) => p.title);
  const trash = () => space.trash().map(({ page, inside }) => [page.title, ...inside.map((p) => p.title)]);
  return { space, commands, add, names, trash, written };
}

it("kapak önerilerinde her çizimden üç tane vardır; şimdiki kapak yerini korur", () => {
  const seeds = drawSeeds();
  expect([0, 1, 2, 3].map((scene) => seeds.filter((seed) => sceneOf(seed) === scene).length)).toEqual([3, 3, 3, 3]);
  expect(drawSeeds(seeds[7], 7)[7]).toBe(seeds[7]);
  expect(drawSeeds(seeds[7])[3]).toBe(seeds[7]);
});

describe("çöp", () => {
  it("alt sayfalı sayfa eksiksiz gider ve yerine döner", () => {
    const { space, commands, add, names, trash } = setup();
    add("Önce");
    const a = add("A");
    add("Sonra");
    const b = add("B", a);
    add("C", b);
    commands.trashPage(a);
    expect(names()).toEqual(["Önce", "Sonra"]);
    expect(trash()).toEqual([["A", "B", "C"]]);
    commands.restorePage(a);
    expect(names()).toEqual(["Önce", "A", "Sonra"]);
    expect([names(a), names(b)]).toEqual([["B"], ["C"]]);
    expect(space.trash()).toEqual([]);
  });

  it("ayrı atılanlar ayrı kalır; üst sayfası olmayan en üst düzeye döner", () => {
    const { commands, add, names, trash } = setup();
    const a = add("A");
    const b = add("B", a);
    add("C", b);
    add("D", a);
    commands.trashPage(b);
    commands.trashPage(a);
    expect(trash()).toEqual([["A", "D"], ["B", "C"]]);
    commands.restorePage(b);
    expect(names()).toEqual(["B"]);
    expect(names(b)).toEqual(["C"]);
    commands.restorePage(a);
    expect(names().sort()).toEqual(["A", "B"]);
    expect(names(a)).toEqual(["D"]);
  });

  it("geri alma yalnız o işi geri alır, araya yazılan kaybolmaz", () => {
    const { space, commands, add, names } = setup();
    const a = add("A");
    const b = add("B");
    const revert = commands.trashPage(a);
    commands.renamePage(b, "Yeni ad");
    revert();
    expect(names()).toEqual(["A", "Yeni ad"]);
    revert();
    expect(names()).toEqual(["A", "Yeni ad"]);
    commands.undo();
    expect(space.isLive(a)).toBe(false);
  });

  it("eski bir taşımayı geri almak ağacı döngüye sokmaz", () => {
    const { commands, add, names } = setup();
    const a = add("A");
    const b = add("B", a);
    const revert = commands.movePage(b, null, 0);
    commands.movePage(a, b, 0);
    revert();
    expect(names()).toEqual(["B"]);
    expect(names(b)).toEqual(["A"]);
  });

  it("kalıcı silinen sayfa geri alma ile dirilmez, diğer adımlar çalışır", async () => {
    const { space, commands, add, names, written } = setup();
    const keep = add("Kalsın");
    commands.renamePage(keep, "Kalan");
    const a = add("A");
    const b = add("B", a);
    commands.trashPage(a);
    commands.eraseTrash(a);
    expect([space.page(a), space.page(b)]).toEqual([undefined, undefined]);
    commands.undo();
    expect(names()).toEqual(["Kalsın"]);
    while (commands.undo());
    while (commands.redo());
    expect(names()).toEqual(["Kalan"]);
    expect(space.trash()).toEqual([]);
    await space.saver.flush();
    expect(written.find((op) => op.op === "erase")).toMatchObject({ ids: [a, b] });
  });

  it("yalnız süresi dolanları siler; kapalıyken hiçbir şey silmez", () => {
    const { space, commands, add, trash } = setup();
    for (const [title, days] of [["Eski", 31], ["Yeni", 29]] as const) {
      const id = add(title);
      commands.trashPage(id);
      space.putPages([{ id, set: { trashed_at: Date.now() - days * DAY } }]);
    }
    commands.eraseExpired(0);
    expect(trash()).toHaveLength(2);
    commands.eraseExpired(30);
    expect(trash()).toEqual([["Yeni"]]);
  });

  it("üst sayfası kaybolan sayfa ağaçta görünmeye devam eder", () => {
    const { space, commands, add, names } = setup();
    const a = add("A");
    const b = add("B", a);
    space.putPages([{ id: b, set: { parent: "yok" } }]);
    expect(names().sort()).toEqual(["A", "B"]);
    expect(() => commands.movePage(b, "yok", 0)).toThrow();
    commands.trashPage(a);
    expect(() => commands.createPage({ parent: a })).toThrow("çöpte");
  });

  it("çok derin ağaç da bütünüyle gidip gelir", () => {
    const { space, commands, add } = setup();
    let parent = add("0");
    const top = parent;
    for (let i = 1; i < 2000; i++) parent = add(String(i), parent);
    commands.trashPage(top);
    expect(space.trash()[0]!.inside).toHaveLength(1999);
    commands.restorePage(top);
    expect(space.below(top)).toHaveLength(1999);
  });
});

describe("sayfa ayarları", () => {
  it("kilitli sayfanın adı ve görünümü değişmez, yeri değişir", () => {
    const { space, commands, add } = setup();
    const a = add("A");
    const b = add("B");
    commands.setLocked(a, true);
    for (const change of [
      () => commands.renamePage(a, "X"),
      () => commands.setIcon(a, { emoji: "🍎" }),
      () => commands.setCover(a, { seed: 1 }),
      () => commands.setStyle(a, { small: true }),
    ]) {
      expect(change).toThrow("kilitli");
    }
    commands.movePage(a, b, 0);
    expect(space.page(a)).toMatchObject({ title: "A", parent: b, icon: null, cover: null, style: null });
    commands.setLocked(a, false);
    commands.renamePage(a, "X");
    expect(space.page(a)?.title).toBe("X");
  });

  it("sayfanın kendi kâğıdı seçilir, bırakılınca uygulamaya uyar", () => {
    const { space, commands, add } = setup();
    const a = add("A");
    const look = readLook({ paper: "clay", lines: "ruled" });
    const worn = (mode: "light" | "dark" = "light") => pagePaper(readStyle(space.page(a)!.style), look, mode);
    expect(worn()).toEqual({});
    commands.setStyle(a, { paper: "night" });
    expect(worn()).toEqual({ "data-paper": "fern", "data-mode": "dark", "data-lines": "ruled" });
    commands.setStyle(a, { paper: "blueboard", lines: "plain" });
    expect(worn()).toMatchObject({ "data-paper": "blueboard", "data-mode": "dark", "data-lines": "plain" });
    commands.setStyle(a, { paper: undefined });
    expect(worn("dark")).toEqual({ "data-paper": "clay", "data-mode": "dark", "data-lines": "plain" });
    expect(pagePaper({ lines: "grid" }, { ...look, plain: true }, "light")).toMatchObject({ "data-lines": "plain" });
    commands.setStyle(a, { lines: undefined });
    expect(worn()).toEqual({});
    expect(readStyle({ paper: "yok", lines: 3 })).toEqual({ font: "sans", small: false, wide: false });
  });

  it("bilinmeyen değerler güvenli karşılığına döner", () => {
    expect(readStyle(null)).toEqual({ font: "sans", small: false, wide: false });
    expect(readStyle({ font: "x", small: 1, wide: true })).toEqual({ font: "sans", small: false, wide: true });
    expect(readCover({ file: "../../x" })).toBeNull();
    expect(readCover({ file: FILE })).toEqual({ file: FILE });
    expect(readCover({ seed: 4, first: "red" })).toEqual({ seed: 4, first: "red", second: "gray" });
    expect(readIcon({ file: "http://x" })).toEqual({ name: "file", color: "gray" });
    expect(readIcon({ name: "constructor" })).toEqual({ name: "file", color: "gray" });
  });

  it("emojiler Türkçe harfsiz de bulunur", () => {
    const find = (text: string) => emoji.filter(([, tr]) => fold(tr!).includes(fold(text))).map(([e]) => e);
    expect(find("elma")).toContain("🍎");
    expect(find("ağaç")).toEqual(find("agac"));
    expect(find("agac")).toContain("🌳");
    expect(find("türkiye")).toContain("🇹🇷");
    expect(new Set(emoji.map(([e]) => e)).size).toBe(emoji.length);
  });
});

describe("ekranda", () => {
  let root: Root;
  let box: HTMLElement;
  const nothing = async () => {};
  const listen = async () => () => {};
  const fake = {
    keymap: async () => US_KEYMAP,
    setMenu: nothing,
    onMenu: listen,
    onCloseRequested: listen,
    ...fakeMachine(),
    setZoom: nothing,
    notices: fakeNotices(),
    quickKey: nothing,
    emit: nothing,
    listen,
  } as unknown as typeof system;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("__TAURI_INTERNALS__", { convertFileSrc: (id: string, scheme: string) => `${scheme}://${id}` });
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

  const show = async (made: ReturnType<typeof setup>) => {
    await act(async () =>
      root.render(<Shell language="tr" space={made.space} commands={made.commands} system={fake} />),
    );
    return made;
  };
  const find = (label: string) => {
    const all = [...document.body.querySelectorAll<HTMLElement>("button, input, textarea, [role=treeitem]")];
    const found = all.find((e) => (e.getAttribute("aria-label") ?? e.closest("label")?.textContent ?? e.textContent) === label);
    if (!found) throw new Error(`${label} bulunamadı: ${all.map((e) => e.getAttribute("aria-label") ?? e.textContent)}`);
    return found;
  };
  const click = (label: string) => act(async () => find(label).click());
  const row = (id: string) => document.body.querySelector<HTMLElement>(`[data-id="${id}"]`);
  const open = (id: string) => act(async () => row(id)!.click());

  it("açık sayfa çöpe gider, şeritten döner, çöpten geri yüklenir", async () => {
    const made = await show(setup());
    let a = "";
    await act(async () => void (a = made.add("Elma")));
    await open(a);
    await click("Sayfa menüsü");
    await act(async () => document.body.querySelectorAll<HTMLElement>("[role=menuitem].danger")[0]!.click());
    expect(row(a)).toBeNull();
    expect(box.textContent).toContain("“Elma” çöpe taşındı");
    expect(document.body.querySelector("textarea")).toBeNull();
    await click("Geri al");
    expect(document.body.querySelector("textarea")?.value).toBe("Elma");
    await act(async () => void made.commands.trashPage(a));
    expect(box.textContent).toContain("Bu sayfa çöpte");
    await click("Çöpü aç");
    await click("Geri yükle: Elma");
    expect(row(a)).not.toBeNull();
    expect(box.textContent).toContain("Çöp boş");
  });

  it("kalıcı silme önce sorar; silinen sayfanın yerinde açıklama çıkar", async () => {
    const made = await show(setup());
    let a = "";
    await act(async () => void (a = made.add("Elma")));
    await open(a);
    await act(async () => void made.commands.trashPage(a));
    await click("Çöpü aç");
    await click("Kalıcı sil: Elma");
    await click("Vazgeç");
    expect(made.space.page(a)).toBeDefined();
    await click("Çöpü boşalt");
    expect(document.body.querySelector("[role=alertdialog]")?.textContent).toContain("Silinecek sayfa sayısı: 1");
    await act(async () => document.body.querySelector<HTMLElement>("[role=alertdialog] .danger")!.click());
    expect(made.space.page(a)).toBeUndefined();
  });

  it("görünüm, kilit ve sabitleme menüden değişir", async () => {
    const made = await show(setup());
    let a = "";
    await act(async () => void (a = made.add("Elma")));
    await open(a);
    const choose = async (label: string) => {
      await act(async () => document.body.querySelector<HTMLElement>(".topbar [aria-label='Sayfa menüsü']")!.click());
      await act(async () =>
        [...document.body.querySelectorAll<HTMLElement>(".menu [role^=menuitem]")].find((e) => e.textContent === label)!.click(),
      );
    };
    await choose("Küçük yazı");
    await choose("Tam genişlik");
    await choose("Yazı tipi…");
    await click("Tırnaklı");
    await click("Kapak ekle");
    await click("Sabitle");
    expect(document.body.querySelector(".pinned")?.textContent).toContain("Elma");
    expect(document.body.querySelector(".cover svg")).not.toBeNull();
    const look = document.body.querySelector<HTMLElement>(".page-look")!.dataset;
    expect([look.font, look.small, look.wide]).toEqual(["serif", "true", "true"]);
    await choose("Sayfayı kilitle");
    expect(document.body.querySelector("textarea")?.readOnly).toBe(true);
    expect(document.body.querySelector(".cover-change")).toBeNull();
    await click("Kilidi aç");
    expect(made.space.page(a)?.locked).toBe(false);
  });

  it("kapaklar görünür: seçilen hemen uygulanır, renkleri ve seçileni korur", async () => {
    const made = await show(setup());
    let a = "";
    await act(async () => void (a = made.add("Elma")));
    await open(a);
    await click("Kapak ekle");
    await act(async () => void document.querySelector("dialog.menu")!.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(document.querySelector(".cover-grid")).toBeNull();
    expect(document.activeElement?.className).toContain("cover-change");
    await click("Kapağı değiştir");
    const covers = () => [...document.body.querySelectorAll<HTMLElement>(".cover-grid button")];
    const chosen = () => covers().filter((each) => each.getAttribute("aria-pressed") === "true").map((each) => each.getAttribute("aria-label"));
    const now = () => readCover(made.space.page(a)!.cover) as { seed: number; first: string; second: string };
    const before = now();
    expect(covers()).toHaveLength(12);
    expect(new Set(covers().map((each) => each.getAttribute("aria-label"))).size).toBe(12);
    for (const scene of ["Eğreltiler", "Tepeler", "Yapraklar", "Halkalar"]) expect(covers().filter((each) => each.getAttribute("aria-label")!.startsWith(scene))).toHaveLength(3);
    // Şimdiki kapak listededir ve seçilidir.
    expect(chosen()).toHaveLength(1);
    const other = covers().find((each) => each.getAttribute("aria-pressed") === "false")!;
    await act(async () => other.click());
    expect(now().seed).not.toBe(before.seed);
    expect([now().first, now().second]).toEqual([before.first, before.second]);
    expect(chosen()).toEqual([other.getAttribute("aria-label")]);
    const kept = now();
    await click("Başkalarını göster");
    expect(now()).toEqual(kept);
    expect(chosen()).toEqual([other.getAttribute("aria-label")]);
    // Ok tuşları gezer, basmaz.
    covers()[0]!.focus();
    await act(async () => void covers()[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(covers()[3]);
    expect(now()).toEqual(kept);
  });

  it("son açılan 30 sayfayı hatırlar, çöptekileri göstermez", async () => {
    const made = await show(setup());
    const ids: string[] = [];
    await act(async () => {
      for (let i = 0; i < 33; i++) ids.push(made.add(`S${i}`));
    });
    for (const id of ids) await open(id);
    expect(made.space.setting("recent")).toEqual(ids.slice(3).reverse());
  });

  it("süre ayarı, hemen silinecek sayfa varsa önce sorar", async () => {
    const made = setup();
    const a = made.add("Eski");
    made.commands.trashPage(a);
    made.space.putPages([{ id: a, set: { trashed_at: Date.now() - 8 * DAY } }]);
    await show(made);
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    await click("30 gün");
    expect(made.space.setting("trashDays")).toBe(30);
    await click("7 gün");
    expect(made.space.setting("trashDays")).toBe(30);
    await act(async () => document.body.querySelector<HTMLElement>("[role=alertdialog] .danger")!.click());
    expect(made.space.setting("trashDays")).toBe(7);
    expect(made.space.page(a)).toBeUndefined();
  });

  it("açılışta süresi dolanlar silinir", async () => {
    const made = setup({ trashDays: 7 });
    const a = made.add("Eski");
    made.commands.trashPage(a);
    made.space.putPages([{ id: a, set: { trashed_at: Date.now() - 8 * DAY } }]);
    await show(made);
    expect(made.space.page(a)).toBeUndefined();
  });
});
