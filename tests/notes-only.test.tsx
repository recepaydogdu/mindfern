import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { US_KEYMAP } from "../src/actions/keys";
import { Commands } from "../src/commands";
import { readHidden, SIDEBAR_PARTS, withHidden, withNotesOnly } from "../src/shell/sidebarParts";
import { extrasOf } from "../src/shell/extras";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import type { Json, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { fakeMachine, fakeNotices } from "./notices";

const NOTES = withNotesOnly(undefined, true);

describe("kayıt", () => {
  it("0.5.1'in okuyucusu tanımadığı değeri atlar", () => {
    // v0.5.1'deki satırın kendisi: bilinen bölümlerden listede olanlar.
    const old = (value: Json) => ["today", "assistant", "map", "templates", "pinned", "create", "trash"].filter((part) => Array.isArray(value) && value.includes(part));
    expect(old(NOTES)).toEqual(["today", "assistant", "map", "templates", "create"]);
    expect([...readHidden(["today", "rest", 5, "yarın"])]).toEqual(["today"]);
  });
  it("kişinin gizlediği çöp iki yönde de gizli kalır, bölümler oynayınca seçim bozulmaz", () => {
    const on = withNotesOnly(["trash", "map"], true);
    expect(on).toEqual(["trash", ...NOTES]);
    expect(withNotesOnly(on, false)).toEqual(["trash"]);
    expect(withHidden(on, ["today"])).toEqual(["today", "rest"]);
    expect(withHidden(["map"], ["today"])).toEqual(["today"]);
    expect(withNotesOnly("bozuk", false)).toEqual([]);
  });
  it("gizlenebilen her bölümün Daha fazlası'nda bir karşılığı vardır", () => {
    const none = () => {};
    for (const part of SIDEBAR_PARTS.filter((each) => each !== "pinned" && each !== "trash")) expect(extrasOf(new Set([part]), ((key: string) => key) as never, { today: none, assistant: none, map: none, templates: none }, none), part).not.toHaveLength(0);
  });
});

describe("ekranda", () => {
  let box: HTMLDivElement;
  let root: Root;
  let space: Workspace;
  let commands: Commands;
  const fake = { ...fakeMachine(), keymap: async () => US_KEYMAP, setMenu: async () => {}, onMenu: async () => () => {}, onCloseRequested: async () => () => {}, showWindow: async () => {}, setZoom: async () => {}, notices: fakeNotices(), quickKey: async () => {}, emit: async () => {}, listen: async () => () => {} };
  beforeEach(() => {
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
    vi.unstubAllGlobals();
  });
  async function open(settings: Record<string, Json> = {}, pages: Page[] = []) {
    space = new Workspace({ pages, settings: { look: { intro: false }, ...settings } }, { apply: async () => {}, content: async () => null });
    commands = new Commands(space);
    await act(async () => root.render(<Shell language="tr" space={space} commands={commands} system={fake as unknown as typeof system} />));
  }
  const nameOf = (each: HTMLElement) => each.getAttribute("aria-label") ?? (each.closest("label") ?? each).textContent;
  const click = (label: string) =>
    act(async () => {
      const found = [...document.body.querySelectorAll<HTMLElement>("button, input")].findLast((each) => nameOf(each) === label);
      if (!found) throw new Error(`${label} yok`);
      found.click();
    });
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  const side = () => [...document.querySelectorAll(".sidebar-scroll > button.row")].map(({ textContent }) => textContent);
  const items = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
  const dialog = () => document.querySelector("dialog[open]");
  const on = { welcomed: true, sidebarHidden: NOTES };
  const FULL = ["Ana sayfa", "Bugün", "Asistan", "Zihin haritası", "Şablonlar", "Yeni sayfa", "Yeni veritabanı", "Yeni tahta", "Yeni hesap tablosu"];
  const EXTRAS = ["Bugün", "Asistan", "Zihin haritası", "Şablonlar", "Yeni veritabanı", "Yeni tahta", "Yeni hesap tablosu"];

  it("Her şey seçili gelir ve hiçbir ayar yazmaz", async () => {
    await open();
    expect(document.querySelector<HTMLInputElement>("dialog input[type=radio]:checked")!.closest("label")!.textContent).toBe("Her şey");
    for (const label of ["Devam", "Devam", "Başla"]) await click(label);
    expect(space.setting("sidebarHidden")).toBeUndefined();
    expect(side()).toEqual(FULL);
    expect(document.querySelectorAll(".meet-dots button").length).toBeGreaterThan(8);
  });

  it("Yalnız not: konular sorulmaz, şablon kurulmaz, tanıtım kısadır", async () => {
    await open();
    await click("İş");
    await click("Yalnız not");
    expect(document.querySelector(".welcome-topics")).toBeNull();
    for (const label of ["Devam", "Devam", "Başla"]) await click(label);
    expect(space.children(null).map(({ title }) => title)).toEqual(["Buradan başla"]);
    expect(space.setting("sidebarHidden")).toEqual(NOTES);
    expect(side()).toEqual(["Ana sayfa", "Daha fazlası"]);
    expect(document.querySelectorAll(".meet-dots button")).toHaveLength(4);
    for (let i = 0; i < 3; i++) await click("Devam");
    expect(dialog()!.textContent).toContain("Daha fazlası'nda");
  });

  it("Yalnız not seçip atlayanın seçimi geçerlidir", async () => {
    await open();
    await click("Yalnız not");
    await click("Atla");
    expect(side()).toEqual(["Ana sayfa", "Daha fazlası"]);
    expect(space.livePages()).toHaveLength(0);
  });

  it("Daha fazlası'ndaki her satır işini yapar", async () => {
    await open(on);
    const pick = async (label: string) => {
      await click("Daha fazlası");
      expect(items()).toEqual([...EXTRAS, "Her şeyi göster"]);
      await click(label);
      await settle();
    };
    await pick("Bugün");
    expect(space.livePages().some(({ props }) => (props as { day?: string } | null)?.day)).toBe(true);
    await pick("Zihin haritası");
    expect(document.querySelector(".paper .map, .paper [class*=map]")).not.toBeNull();
    await pick("Şablonlar");
    expect(document.querySelector("main")!.textContent).toContain("Şablonlar");
    await pick("Asistan");
    expect(document.querySelector(".shell")!.hasAttribute("data-panel")).toBe(true);
    for (const [label, kind] of [["Yeni veritabanı", "database"], ["Yeni tahta", "board"], ["Yeni hesap tablosu", "sheet"]] as const) {
      await pick(label);
      await click("Hayır");
      expect(space.livePages().some((page) => page.kind === kind)).toBe(true);
    }
    expect(space.setting("sidebarHidden")).toEqual(NOTES);
  });

  it("Her şeyi göster geri alınır; kişinin gizlediği çöp gizli kalır", async () => {
    await open({ ...on, sidebarHidden: ["trash", ...NOTES] });
    await click("Daha fazlası");
    await click("Her şeyi göster");
    expect(side()).toEqual(FULL);
    expect(space.setting("sidebarHidden")).toEqual(["trash"]);
    await click("Geri al");
    expect(space.setting("sidebarHidden")).toEqual(["trash", ...NOTES]);
  });

  it("Ayarlar'dan seçilir; tek bölüm açılınca seçim sürer", async () => {
    await open({ welcomed: true });
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    await click("Yalnız not");
    expect(side()).toEqual(["Ana sayfa", "Daha fazlası"]);
    await act(async () => {
      const row = [...document.querySelectorAll("dialog li")].find(({ textContent }) => textContent === "Kenar çubuğunda zihin haritası")!;
      row.querySelector<HTMLElement>("button, input")!.click();
    });
    expect(side()).toEqual(["Ana sayfa", "Daha fazlası", "Zihin haritası"]);
    await click("Her şey");
    expect(side()).toEqual(FULL);
  });

  it("dolu defterde hiçbir sayfa gizlenmez; ana sayfanın bölümleri yalnız boşken kaybolur", async () => {
    const page = (id: string, kind: string) => ({ id, title: `Örnek ${id}`, kind, parent: null, position: `a${id}`, trashed_at: null, created_at: 1, edited_at: 1, style: null, fields: null, views: null, props: null, icon: null, pinned: false, template: false }) as unknown as Page;
    await open(on, [page("1", "page"), page("2", "database"), page("3", "board"), page("4", "sheet")]);
    expect(document.querySelectorAll("[role=treeitem]")).toHaveLength(4);
    const home = () => document.querySelector(".home")!.textContent;
    expect(home()).not.toContain("Yaklaşanlar");
    expect(home()).not.toContain("Bitmemiş işler");

    await act(async () => {
      const base = commands.createDatabase({ title: "Takvim", fields: [{ id: "d", name: "Tarih", type: "date" }], views: [] });
      commands.addRow(base, { title: "Berber", values: { d: { start: "2999-01-02" } } });
    });
    expect(home()).toContain("Yaklaşanlar");
    expect(home()).toContain("Berber");
  });

  it("öbür kullanıcılarda boş bölümler yerinde durur", async () => {
    await open({ welcomed: true, sidebarHidden: ["map"] }, [{ id: "a", title: "Örnek", kind: "page", parent: null, position: "a0", trashed_at: null, created_at: 1, edited_at: 1 } as Page]);
    expect(side()).not.toContain("Daha fazlası");
    expect(document.querySelector(".home")!.textContent).toContain("Yaklaşanlar");
    expect(document.querySelector(".home")!.textContent).toContain("Bitmemiş işler");
  });
});
