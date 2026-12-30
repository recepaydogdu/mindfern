import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { US_KEYMAP } from "../src/actions/keys";
import { Commands } from "../src/commands";
import { bring } from "../src/import/bring";
import { saveHaul } from "../src/import/save";
import { isNotesOnly, readHidden, screenOf, SIDEBAR_PARTS, withHidden, withNotesOnly } from "../src/shell/sidebarParts";
import { extrasOf } from "../src/shell/extras";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import type { Json, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { fakeMachine, fakeNotices } from "./notices";
import { source } from "./zips";

const NOTES = withNotesOnly(undefined, true);

describe("kayıt", () => {
  it("0.5.1'in okuyucusu tanımadığı değeri atlar", () => {
    // v0.5.1'deki satırın kendisi: bilinen bölümlerden listede olanlar.
    const old = (value: Json) => ["today", "assistant", "map", "templates", "pinned", "create", "trash"].filter((part) => Array.isArray(value) && value.includes(part));
    expect(old(NOTES)).toEqual(["today", "assistant", "map", "templates", "create"]);
    expect([...readHidden(["today", "rest", 5, "yarın"])]).toEqual(["today"]);
  });
  it("kişinin gizlediği çöp iki yönde de gizli kalır, bölümler oynayınca seçim bozulmaz", () => {
    const on = withNotesOnly(["trash"], true);
    expect(on).toEqual(["trash", ...NOTES]);
    expect(withNotesOnly(on, false)).toEqual(["trash"]);
    expect(withHidden(on, ["today"])).toEqual(["today", "rest"]);
    expect(withHidden(["map"], ["today"])).toEqual(["today"]);
    expect(withNotesOnly("bozuk", false)).toEqual([]);
  });
  it("önceden elle gizlenen bölüm seçim bitince de gizli kalır; 0.5.1 yeni işareti de atlar", () => {
    const on = withNotesOnly(["trash", "map"], true);
    expect(withNotesOnly(on, true)).toEqual(on);
    expect(withNotesOnly(on, false)).toEqual(["trash", "map"]);
    const old = ["today", "assistant", "map", "templates", "pinned", "create", "trash"].filter((part) => on.includes(part));
    expect(old).toEqual(["today", "assistant", "map", "templates", "create", "trash"]);
    // Kişi haritayı kendisi açtıysa artık gizli kalması gerekmez; başka bölümle oynamak işareti silmez.
    expect(withNotesOnly(withHidden(on, ["today", "create"]), false)).toEqual([]);
    expect(withNotesOnly(withHidden(on, ["map", "create"]), false)).toEqual(["map"]);
  });
  it("karışık hâlde ne Her şey ne Yalnız not seçilidir; gizli özellik kalmayınca seçim biter", () => {
    expect(screenOf(undefined)).toBe("all");
    expect(screenOf(NOTES)).toBe("notes");
    expect(screenOf(["trash", ...NOTES])).toBe("notes");
    for (const mixed of [["map"], ["trash"], ["map", "rest"], NOTES.filter((part) => part !== "rest")]) expect(screenOf(mixed), String(mixed)).toBeUndefined();
    expect(withHidden(NOTES, [])).toEqual([]);
    expect(withHidden(["trash", ...NOTES], ["trash"])).toEqual(["trash"]);
    expect(isNotesOnly(["rest"])).toBe(false);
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

  it("Her şeyi göster elle gizleneni açmaz, bunu söyler", async () => {
    await open({ ...on, sidebarHidden: withNotesOnly(["map"], true) });
    await click("Daha fazlası");
    await click("Her şeyi göster");
    expect(side()).toEqual(FULL.filter((label) => label !== "Zihin haritası"));
    expect(document.body.textContent).toContain("Senin gizlediklerin dışında her şey görünüyor");
  });

  it("Her şeyi göster'den sonra odak Ana sayfa'ya geçer", async () => {
    await open(on);
    await act(async () => [...document.querySelectorAll<HTMLElement>(".sidebar-scroll > button.row")].find(({ textContent }) => textContent === "Daha fazlası")!.focus());
    await click("Daha fazlası");
    await click("Her şeyi göster");
    expect(document.activeElement!.textContent).toBe("Ana sayfa");
  });

  it("Ayarlar'da karışık hâl: hiçbiri seçili değildir, iki düğme de işe yarar", async () => {
    const chosen = () => [...document.querySelectorAll<HTMLInputElement>("dialog .segments input:checked")].map(nameOf).filter((label) => label === "Her şey" || label === "Yalnız not");
    await open({ welcomed: true, sidebarHidden: ["map", "today"] });
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    expect(chosen()).toEqual([]);
    expect(dialog()!.textContent).toContain("Kenar çubuğundaki bazı satırlar gizli.");
    expect(dialog()!.textContent).not.toContain("elinin altında durur");
    await click("Yalnız not");
    expect(chosen()).toEqual(["Yalnız not"]);
    // Yalnız bu seçimin gizledikleri açılır; ikinci basış elle gizlenenleri de açar.
    await click("Her şey");
    expect(chosen()).toEqual([]);
    expect(space.setting("sidebarHidden")).toEqual(["map", "today"]);
    await click("Her şey");
    expect(chosen()).toEqual(["Her şey"]);
    expect(side()).toEqual(FULL);
  });

  it("bölümler tek tek açılınca Daha fazlası boş kalmaz, kalkar", async () => {
    await open({ ...on, sidebarHidden: ["map", "rest"] });
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    await act(async () => {
      const row = [...document.querySelectorAll("dialog li")].find(({ textContent }) => textContent === "Kenar çubuğunda zihin haritası")!;
      row.querySelector<HTMLElement>("button, input")!.click();
    });
    expect(side()).toEqual(FULL);
    expect(space.setting("sidebarHidden")).toEqual([]);
  });

  it("içe aktarılanların hepsi görünür", async () => {
    await open(on);
    expect(space.livePages()).toHaveLength(0);
    await act(async () => {
      const haul = await bring([source("Defter.md", "# Defter\n\nyazı"), source("Liste.csv", "Ad,Sayı\nElma,3\n"), source("Notlar.txt", "yazı")], { language: "tr", words: { tags: "Etiketler", from: "Kaynak", untitled: "Adsız", archive: "Arşiv", more: "{count}" } });
      await saveHaul(haul, space, commands);
    });
    expect(space.children(null).map(({ kind }) => kind)).toContain("database");
    expect(document.querySelectorAll("[role=treeitem]")).toHaveLength(space.children(null).length);
    expect(space.children(null)).toHaveLength(3);
    expect(space.setting("sidebarHidden")).toEqual(NOTES);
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
