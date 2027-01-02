import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { US_KEYMAP } from "../src/actions/keys";
import { Commands } from "../src/commands";
import { withNotesOnly } from "../src/shell/sidebarParts";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { changeLook, changeSidebar, foldsFeatures, homeHiddenOf, homeOrderOf, KINDS, kindValue, lookOf, readKind, resetLook, sidebarOf, SPACE_KIND, SPACE_LOOK, SPACE_SIDEBAR } from "../src/spaces/own";
import { Spaces, takeBack } from "../src/spaces/spaces";
import { SYNCED_SETTINGS } from "../src/store/sync";
import type { Json, Op, Page, SpaceList } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { readLook } from "../src/theme/look";
import { fakeMachine, fakeNotices } from "./notices";

const OWN = { style: "airy", paper: "berry", darkPaper: "lake", ink: "wine", font: "book", lines: "grid", texture: "rough" } as const;
const SHARED = { ...OWN, size: "large", motion: false, intro: false };
const settings = (all: Record<string, Json>) => {
  const kept: Record<string, Json> = structuredClone(all);
  return { kept, setting: (id: string) => kept[id], putSetting: (id: string, value: NonNullable<Json>) => void (kept[id] = value) };
};
const work = kindValue({ kind: "work" });

describe("alanın görünümü", () => {
  it("yeni ayar yoksa ekran ortak görünümle aynıdır", () => {
    for (const look of [undefined, {}, { intro: false }, SHARED, "bozuk", { paper: "yok", ink: "#12345" }] as (Json | undefined)[]) {
      const space = settings(look === undefined ? {} : { look, sidebarHidden: ["map"] });
      expect(lookOf(space)).toEqual(readLook(look));
      expect(sidebarOf(space)).toEqual(look === undefined ? undefined : ["map"]);
      expect([foldsFeatures(space), homeHiddenOf(space).size]).toEqual([false, 0]);
    }
  });

  it("alanın rengi ortak kayda sızmaz; kişisel seçim ortak kalır, rengi taşımaz", () => {
    const space = settings({ look: SHARED, [SPACE_KIND]: work });
    changeLook(space, { paper: "clay" });
    expect(space.kept.look).toEqual(SHARED);
    expect(Object.keys(space.kept[SPACE_LOOK] as object).sort()).toEqual(Object.keys(OWN).sort());
    changeLook(space, { size: "huge" });
    expect(space.kept.look).toEqual({ ...SHARED, size: "huge" });
    expect(lookOf(space)).toMatchObject({ paper: "clay", ink: null, size: "huge", motion: false });
    // Öbür alan yalnız kişisel seçimi görür.
    expect(lookOf(settings({ look: space.kept.look! }))).toEqual(readLook({ ...SHARED, size: "huge" }));
  });

  it("ikisi birlikte değişir ve birlikte geri alınır", () => {
    const space = settings({ look: SHARED });
    const before = lookOf(space);
    const undo = changeLook(space, { paper: "moss", size: "small" });
    expect(lookOf(space)).toMatchObject({ paper: "moss", size: "small", style: "airy", ink: "wine" });
    undo();
    expect(lookOf(space)).toEqual(before);
    expect(space.kept.look).toEqual(SHARED);
  });

  it("sıfırlama alanı ilk hâline döndürür, ortak rengi değiştirmez, geri alınır", () => {
    for (const kind of [undefined, "work", "blank"] as const) {
      const space = settings({ look: SHARED, ...(kind && { [SPACE_KIND]: kindValue({ kind }) }) });
      const first = lookOf(space);
      const undo = resetLook(space);
      expect(space.kept.look).toEqual(OWN);
      expect(lookOf(space)).toEqual(kind === "work" ? { ...readLook(null), ...pickOwn(first) } : readLook(null));
      undo();
      expect(lookOf(space)).toEqual(first);
      expect(space.kept.look).toEqual(SHARED);
    }
  });
  const pickOwn = (look: object) => Object.fromEntries(Object.entries(look).filter(([key]) => key in OWN));

  it("bozuk değer süzülür, altındakini örtmez", () => {
    const at = (own: Json, kind: Json = work) => lookOf(settings({ look: SHARED, [SPACE_KIND]: kind, [SPACE_LOOK]: own }));
    const plain = at({});
    for (const bad of [null, 5, "x", ["paper"], { paper: "yok", style: 3, ink: "url(x)", darkPaper: "yok", lines: null, size: "huge", motion: true }] as Json[]) expect(at(bad)).toEqual(plain);
    expect(at({ paper: "yok", ink: "plum" })).toEqual({ ...plain, ink: "plum" });
    expect(at({ ink: null, darkPaper: null }, {})).toMatchObject({ ink: null, darkPaper: null, paper: "berry" });
    for (const bad of [null, "work", { kind: "yok" }, [], { v: 1 }] as Json[]) expect(readKind(bad)).toBeUndefined();
    expect(readKind({ v: 1, kind: "study", role: "yok" })).toEqual({ kind: "study", role: "learn" });
    expect(readKind({ v: 1, kind: "work", role: "teach" })).toEqual({ kind: "work" });
  });

  it("türün rengine ortak görünümden bir şey karışmaz; Boş ortak görünümdedir", () => {
    for (const kind of KINDS) {
      const [one, two] = [{ size: "large" }, SHARED].map((look) => lookOf(settings({ look, [SPACE_KIND]: kindValue({ kind }) })));
      if (kind === "blank") expect(two).toEqual(readLook(SHARED));
      else expect(pickOwn(one!)).toEqual(pickOwn(two!));
    }
  });
});

describe("alanın düzeni", () => {
  it("kenar çubuğu: kendi seçimi, yoksa türünki, yoksa ortak olan", () => {
    const space = settings({ sidebarHidden: ["map"], [SPACE_KIND]: work });
    expect(sidebarOf(space)).toEqual(["today", "assistant", "map", "create"]);
    const undo = changeSidebar(space, ["trash"]);
    expect([sidebarOf(space), space.kept.sidebarHidden]).toEqual([["trash"], ["map"]]);
    undo();
    expect(sidebarOf(space)).toEqual(["today", "assistant", "map", "create"]);
    changeSidebar(space, []);
    expect([sidebarOf(space), foldsFeatures(space)]).toEqual([[], false]);
  });
  it("türü olmayan alanda seçim eskisi gibi ortaktır", () => {
    const space = settings({});
    changeSidebar(space, withNotesOnly(undefined, true));
    expect(space.kept).toEqual({ sidebarHidden: withNotesOnly(undefined, true) });
  });
  it("ana sayfa: kişinin seçimi, yoksa türünki", () => {
    const space = settings({ [SPACE_KIND]: kindValue({ kind: "study" }) });
    expect([...homeHiddenOf(space)]).toEqual(["week", "recent", "review", "notes"]);
    expect(homeOrderOf(space).slice(0, 3)).toEqual(["study", "tasks", "upcoming"]);
    space.putSetting("homeHidden", []);
    expect(homeHiddenOf(space).size).toBe(0);
    for (const kind of KINDS)
      for (const role of ["learn", "teach"] as const) {
        const order = homeOrderOf(settings({ [SPACE_KIND]: kindValue({ kind, role }) }));
        expect(new Set(order).size).toBe(8);
        expect(Math.abs(order.indexOf("tasks") - order.indexOf("upcoming"))).toBe(1);
      }
  });
});

it("listeler TypeScript'te, Rust'ta ve sunucuda aynıdır", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  const words = (text: string | undefined) => [...text!.matchAll(/"([^"]+)"/g)].map(([, word]) => word!).sort();
  const inside = (path: string, start: string, end: string) => words(read(path).split(start)[1]?.split(end)[0]);
  expect(inside("src-tauri/src/cloud/tables.rs", "const SETTINGS:", "];")).toEqual([...SYNCED_SETTINGS].sort());
  const shared = inside("src-tauri/src/store/spaces.rs", "const SHARED_SETTINGS:", "];");
  expect(shared).toEqual(inside("server/src/spaces.ts", "const SHARED = new Set([", "]);"));
  for (const id of [SPACE_KIND, SPACE_LOOK, SPACE_SIDEBAR]) expect(shared).not.toContain(id);
  const skipped = [SPACE_KIND, SPACE_LOOK, SPACE_SIDEBAR].sort();
  expect(inside("src-tauri/src/store/backup.rs", "const OWN_LOOK:", "];")).toEqual(skipped);
  expect(inside("server/src/backup.ts", "const OWN_LOOK:", "]);")).toEqual(skipped);
  expect([SYNCED_SETTINGS.has(SPACE_KIND), SYNCED_SETTINGS.has(SPACE_LOOK), SYNCED_SETTINGS.has(SPACE_SIDEBAR)]).toEqual([true, true, false]);
});

describe("ekranda", () => {
  let box: HTMLElement;
  let root: Root;
  const wrote: Record<string, Op[]> = {};
  const fake = { ...fakeMachine(), keymap: async () => US_KEYMAP, setMenu: async () => {}, onMenu: async () => () => {}, onCloseRequested: async () => () => {}, showWindow: async () => {}, setZoom: async () => {}, notices: fakeNotices(), quickKey: async () => {}, emit: vi.fn(async () => {}), listen: async () => () => {} };
  beforeEach(() => {
    for (const key of Object.keys(wrote)) delete wrote[key];
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = vi.fn();
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });
  const page = { id: "a", title: "Not", kind: "page", parent: null, position: "a0", trashed_at: null, created_at: 1, edited_at: 1, props: null, style: null } as unknown as Page;
  /** `here` açık alanın, `there` kapalı alanın ayarları. İkisine de ortak ayarlar eklenmiş gelir. */
  async function open(here: Record<string, Json>, there?: Record<string, Json>) {
    const space = new Workspace({ pages: [page], settings: { welcomed: true, look: SHARED, ...here } }, { apply: async (ops) => void (wrote.ilk ??= []).push(...ops), content: async () => null });
    const list: SpaceList = { open: "ilk", list: ["ilk", ...(there ? ["is"] : [])].map((id) => ({ id, name: id, icon: null, first: id === "ilk" })), deleted: [] };
    const io = {
      list: async () => list,
      look: async () => ({ pages: [], settings: { welcomed: true, look: SHARED, ...there }, tasks: [] }),
      open: async () => list,
      apply: vi.fn(async (id: string, ops: Op[]) => void (wrote[id] ??= []).push(...ops)),
    };
    const spaces = new Spaces(list, io as never);
    await spaces.readClosed();
    await act(async () => root.render(<Shell language="tr" space={space} commands={new Commands(space)} spaces={spaces} system={fake as unknown as typeof system} />));
    return { space, spaces, io };
  }
  const nameOf = (each: HTMLElement) => each.getAttribute("aria-label") ?? (each.closest("label") ?? each).textContent;
  const click = (label: string) =>
    act(async () => {
      const found = [...document.body.querySelectorAll<HTMLElement>("button, input, [role=menuitemcheckbox]")].findLast((each) => nameOf(each)?.trim() === label || (label.endsWith(": ilk") && nameOf(each)?.startsWith(label)));
      if (!found) throw new Error(`${label} yok`);
      found.click();
    });
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  const shown = () => {
    const { style, paper, lines, texture, size, pageFont, motion } = document.documentElement.dataset;
    return { style, paper, lines, texture, size, font: pageFont, motion };
  };
  const side = () => [...document.querySelectorAll(".sidebar-scroll > button.row")].map(({ textContent }) => textContent);
  const settingOps = (id: string) => (wrote[id] ?? []).filter((op) => op.op === "put" && op.table === "settings").map((op) => (op as { id: string }).id);

  it("güncelleyenin ekranı aynı kalır ve hiçbir ayar yazılmaz", async () => {
    const { space, io } = await open({ sidebarHidden: ["map"] }, { sidebarHidden: ["map"] });
    await settle();
    await space.saver.flush();
    expect(shown()).toEqual({ style: "airy", paper: "berry", lines: "grid", texture: "rough", size: "large", font: "book", motion: "off" });
    expect(side()).toEqual(["Ana sayfa", "Bugün", "Asistan", "Şablonlar", "Yeni sayfa", "Yeni veritabanı", "Yeni tahta", "Yeni hesap tablosu"]);
    expect([settingOps("ilk").filter((id) => /look|space|sidebar|home/i.test(id)), io.apply.mock.calls]).toEqual([[], []]);
  });

  it("alan değişince gidilen alanın görünümü taşınır; ortak seçim açık alandan alınır", async () => {
    const { space } = await open({}, { [SPACE_KIND]: work, [SPACE_LOOK]: { paper: "clay" } });
    act(() => void changeLook(space, { size: "huge", paper: "moss" }));
    await click("Çalışma alanı: ilk");
    await act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")][1]!.click());
    await settle();
    expect(readLook(JSON.parse(sessionStorage.getItem("arrive")!).look)).toMatchObject({ paper: "clay", ink: null, style: "herbarium", size: "huge", motion: false });
  });

  it("türün gizledikleri Daha fazlası'ndadır; açılınca elle gizlenen çöp gizli kalır, geri alınır", async () => {
    const { space } = await open({ [SPACE_KIND]: work, [SPACE_SIDEBAR]: ["today", "map", "trash"] });
    expect(side()).toEqual(["Ana sayfa", "Daha fazlası", "Asistan", "Şablonlar", "Yeni sayfa", "Yeni veritabanı", "Yeni tahta", "Yeni hesap tablosu"]);
    await click("Daha fazlası");
    await click("Her şeyi göster");
    expect(space.setting(SPACE_SIDEBAR)).toEqual(["trash"]);
    expect(side()).not.toContain("Daha fazlası");
    await click("Geri al");
    expect(space.setting(SPACE_SIDEBAR)).toEqual(["today", "map", "trash"]);
    expect(space.setting("sidebarHidden")).toBeUndefined();
  });

  it("Yalnız not'tan sonra Her şey ilk basışta her şeyi açar; Boş'ta Yalnız not seçili görünür", async () => {
    const chosen = () => [...document.querySelectorAll<HTMLInputElement>("dialog .segments input:checked")].map(nameOf).filter((label) => label === "Her şey" || label === "Yalnız not");
    const ALL = ["Ana sayfa", "Bugün", "Asistan", "Zihin haritası", "Şablonlar", "Yeni sayfa", "Yeni veritabanı", "Yeni tahta", "Yeni hesap tablosu"];
    for (const kind of KINDS) {
      await open({ [SPACE_KIND]: kindValue({ kind }) });
      await click("Ayarlar");
      await click("Yazı ve sayfalar");
      expect(chosen(), kind).toEqual(kind === "blank" ? ["Yalnız not"] : []);
      if (kind !== "blank") await click("Yalnız not");
      expect(chosen(), kind).toEqual(["Yalnız not"]);
      await click("Her şey");
      expect([chosen(), side()], kind).toEqual([["Her şey"], ALL]);
      await click("Yalnız not");
      await click("Her şey");
      expect([chosen(), side()], kind).toEqual([["Her şey"], ALL]);
      await act(async () => root.unmount());
      root = createRoot(box);
    }
  });

  it("alan değişirken başka sekmede yeni seçilen renk taşınır; okunamaz ya da gecikirse eldekiyle geçilir", async () => {
    const go = async () => {
      await click("Çalışma alanı: ilk");
      await act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")][1]!.click());
      await vi.waitFor(() => expect(sessionStorage.getItem("arrive")).toBeTruthy(), 1500);
      const { paper } = readLook(JSON.parse(sessionStorage.getItem("arrive")!).look);
      sessionStorage.clear();
      await act(async () => root.unmount());
      root = createRoot(box);
      return paper;
    };
    const { io } = await open({}, { [SPACE_LOOK]: { paper: "clay" } });
    io.look = async () => ({ pages: [], settings: { [SPACE_LOOK]: { paper: "moss" } } as never, tasks: [] });
    expect(await go()).toBe("moss");
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const look of [() => Promise.reject(new Error("bağlantı yok")), () => new Promise<never>(() => {})]) {
      const { io } = await open({}, { [SPACE_LOOK]: { paper: "clay" } });
      io.look = look;
      expect(await go()).toBe("clay");
    }
    vi.restoreAllMocks();
  });

  it("Öbür alanlarda da kullan: yalnız görünümü yazar, geri alınır", async () => {
    const { spaces } = await open({ [SPACE_LOOK]: { ...OWN, paper: "moss" } }, { [SPACE_KIND]: work });
    const there = spaces.closed![0]!.notes;
    const before = lookOf(there);
    await click("Ayarlar");
    await click("Görünüm");
    await click("Uygula");
    await settle();
    expect(settingOps("is")).toEqual([SPACE_LOOK]);
    expect(lookOf(there)).toMatchObject({ ...OWN, paper: "moss" });
    expect(document.body.textContent).toContain("Bu görünüm öbür alanlarda da kullanılıyor");
    await click("Geri al");
    await settle();
    expect(lookOf(there)).toEqual(before);
  });

  it("ana sayfa türün sırasıyla açılır; türü olmayanda sıra eskisidir", async () => {
    const parts = () => [...document.querySelectorAll(".home > .capture, .home > .home-pair > section h2")].map((each) => each.querySelector("h2")?.textContent ?? (each.className === "capture" ? "hızlı" : each.textContent));
    await open({ [SPACE_KIND]: work });
    expect(parts()).toEqual(["Bitmemiş işler", "Yaklaşanlar", "hızlı"]);
    await act(async () => root.unmount());
    root = createRoot(box);
    await open({});
    expect(parts()).toEqual(["hızlı", "Bitmemiş işler", "Yaklaşanlar"]);
  });

  it("tek alanda düğme yoktur; Ayarlar'daki sıfırlama ortak rengi korur", async () => {
    const { space } = await open({});
    await click("Ayarlar");
    await click("Görünüm");
    expect(document.body.textContent).not.toContain("Öbür alanlarda da kullan");
    await click("Sıfırla");
    expect(space.setting("look")).toEqual(OWN);
    expect(shown()).toMatchObject({ style: "herbarium", paper: "fern", size: "normal", motion: "on" });
    await click("Geri al");
    expect(shown()).toMatchObject({ style: "airy", paper: "berry", size: "large", motion: "off" });
  });

  it("okunamayan alan söylenir", async () => {
    const { spaces } = await open({}, {});
    (spaces as unknown as { closed: unknown }).closed = [];
    expect((await spaces.copyLook(readLook(null))).missed).toBe(true);
  });
});

describe("yedekle gelen ad ve eski görünüm", () => {
  const into = (all: Record<string, Json> = {}) => {
    const space = settings(all);
    return { ...space, saver: { flush: async () => true } } as unknown as Workspace & typeof space;
  };
  const named = (name: string, icon: Json = null, others: string[] = []) => {
    const changes: object[] = [];
    const open = { id: "ilk", name, icon };
    return { changes, spaces: { open, list: [open, ...others.map((name) => ({ id: name, name, icon: null }))], change: async (id: string, change: object) => void changes.push({ id, ...change }) } as unknown as Spaces };
  };
  it("renk ve gizli satırlar yalnız bu alana konur; ortak ayar değişmez", async () => {
    const space = into({ look: { size: "small" }, sidebarHidden: ["today"] });
    await takeBack(space, undefined, { look: SHARED, sidebarHidden: ["map"] });
    expect(lookOf(space)).toMatchObject({ ...OWN, size: "small" });
    expect(sidebarOf(space)).toEqual(["map"]);
    expect([space.kept.look, space.kept.sidebarHidden]).toEqual([{ size: "small" }, ["today"]]);
  });
  it("yedekte alanın rengi yoksa hiçbir ayar yazılmaz", async () => {
    const space = into();
    await takeBack(space, undefined, { look: { intro: false }, sidebarHidden: null });
    expect(space.kept).toEqual({});
  });
  it("ad yalnız adsız alana gelir, başka alanın adı yinelenmez, seçilmiş simge kalır", async () => {
    const tries = [named(""), named("", "fern"), named("Benim"), named("", null, ["Ev"])];
    for (const { spaces } of tries) await takeBack(into(), spaces, { name: " Ev ", icon: "leaf" });
    expect(tries.map(({ changes }) => changes)).toEqual([[{ id: "ilk", name: "Ev", icon: "leaf" }], [{ id: "ilk", name: "Ev" }], [], []]);
  });
  it("yedekteki aşırı büyük simge alınmaz, ad yine gelir", async () => {
    const { spaces, changes } = named("");
    await takeBack(into(), spaces, { name: "Ev", icon: { emoji: "x".repeat(30_000) } });
    expect(changes).toEqual([{ id: "ilk", name: "Ev" }]);
  });
});
