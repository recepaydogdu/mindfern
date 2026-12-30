import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { LanguageContext, translate } from "../src/i18n";
import { type Extra, extrasOf } from "../src/shell/extras";
import { matchesOf, SearchBox } from "../src/search/SearchBox";
import tr from "../src/i18n/tr.json";
import { spanOf } from "../src/search/when";
import { setRegion } from "../src/i18n/region";
import { backend } from "../src/store/backend";
import type { Hit, Narrow, What } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

let root: Root;
let place: HTMLElement;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  Element.prototype.scrollIntoView ??= () => {};
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
});
afterEach(() => {
  act(() => root.unmount());
  place.remove();
  clearMocks();
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
const field = () => document.body.querySelector("input")!;
async function type(text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const press = (key: string) => act(() => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const rows = () => [...document.body.querySelectorAll("[role=option]")].map((row) => row.querySelector("b")!.textContent);

async function show(answer: (query: string, narrow?: Narrow) => Hit[] | Promise<Hit[]>, held: What[] = [], extras: Extra[] = []) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const ids = ["Işıklar", "Bahçe", ""].map((title) => commands.createPage({ title }));
  mockIPC((command, args) =>
    command === "page_held" ? held : command === "page_search" ? answer((args as { query: string }).query, (args as { narrow?: Narrow }).narrow) : command === "page_start" ? ["ilk satır"] : undefined,
  );
  const onOpen = vi.fn();
  const onCreate = vi.fn();
  await act(async () =>
    root.render(
      <LanguageContext value="tr">
        <SearchBox space={space} language="tr" onOpen={onOpen} onCreate={onCreate} onClose={() => {}} extras={extras} />
      </LanguageContext>,
    ),
  );
  await settle();
  return { ids, onOpen, onCreate, space, commands };
}
const hit = (id: string, line = ""): Hit => ({ id, lines: line ? [line] : [], cut: false, inside: !!line });

it("boşken son sayfalar, yazınca sonuçlar; oklar ve Enter ile açılır", async () => {
  const { ids, onOpen } = await show(() => [hit(ids[0]!), hit(ids[1]!, "gece ışık yandı")]);
  expect(rows()).toHaveLength(3);
  expect(rows()).toContain("Adsız");
  expect(document.body.querySelector(".finder-preview")!.textContent).toContain("ilk satır");

  await type("isik");
  expect(rows()).toEqual(["Işıklar", "Bahçe", "“isik” sayfasını oluştur"]);
  expect([...document.body.querySelectorAll("ul mark")].map((mark) => mark.textContent)).toEqual(["Işık", "ışık"]);
  press("ArrowDown");
  expect(document.body.querySelector("[aria-selected=true]")!.id).toBe(field().getAttribute("aria-activedescendant"));
  press("Enter");
  expect(onOpen).toHaveBeenCalledWith(ids[1]);
});

it("aynı adda sayfa bulunduysa oluşturma önerilmez", async () => {
  const found: Hit[] = [];
  const { ids } = await show(() => found);
  found.push(hit(ids[0]!));
  await type(" ışıklar ");
  expect(rows()).toEqual(["Işıklar"]);
});

it("sonuç yoksa o adla sayfa oluşturulur; yanıt gelmeden Enter bir şey yapmaz", async () => {
  let release = (_: Hit[]) => {};
  const { onCreate, onOpen } = await show((query) => (query === "yavaş" ? new Promise((done) => (release = done)) : []));
  await type("yavaş");
  press("Enter");
  expect(onCreate).not.toHaveBeenCalled();
  await type("  Yeni ad ");
  // Geç gelen eski yanıt yenisinin yerine geçmez.
  release([hit("eski")]);
  await settle();
  expect(rows()).toEqual(["“Yeni ad” sayfasını oluştur"]);
  press("Enter");
  expect(onCreate).toHaveBeenCalledWith("Yeni ad");
  expect(onOpen).not.toHaveBeenCalled();
});

it("arama başarısızsa oluşturma önerilmez", async () => {
  await show(() => Promise.reject(new Error("okunamadı")));
  await type("ışık");
  expect(rows()).toEqual([]);
  expect(document.body.querySelector(".problem")!.textContent).toContain("Arama yapılamadı");
});

it("üst üste binen eşleşmeler birleşir", () => {
  expect(matchesOf("Işıklar", ["isik", "klar"])).toEqual([{ from: 0, to: 7 }]);
  expect(matchesOf("a b", ["b", "a"])).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
});

describe("iki soruyla bulma", () => {
  const guide = () => document.body.querySelector<HTMLElement>(".guide");
  const choices = () => [...guide()!.querySelectorAll(".guide-choices button")].map((button) => button.textContent);
  const choose = async (name: string) => {
    const button = [...document.body.querySelectorAll<HTMLElement>("dialog button")].find((each) => each.textContent === name)!;
    act(() => button.click());
    await settle();
  };
  const duo = () => document.body.querySelector<HTMLElement>("dialog > .duo")!;
  /** Bulunamayınca öbürü de gelir; sözü açan hep sorunun selamından bellidir. */
  const who = () => (["potto", "ferni"] as const).find((each) => guide()!.textContent!.includes(tr[`guide.hello.${each}`]))!;
  const status = () => document.body.querySelector("[role=status]")!.textContent;

  it("bulunamayınca maskot sorar; yanıt listeyi daraltır, sözcük geçmiyorsa söylenir", async () => {
    const asked: [string, Narrow | undefined][] = [];
    const { ids, onOpen, space } = await show((query, narrow) => (asked.push([query, narrow]), !query && narrow ? [hit(ids[1]!)] : []), ["voice"]);
    expect(guide()).toBeNull();
    await type("zeytin");
    expect(guide()!.textContent).toContain("Ne zaman yazmıştın?");
    expect(duo().getAttribute("aria-hidden")).toBe("true");
    expect(duo().querySelector(`.mascot.${who()}`)).not.toBeNull();
    await choose("Bu ay");
    const { since } = spanOf("month", new Date(), "tr");
    // Önce sözcükle, sonra sözcüğe bakmadan aranır.
    expect(asked.slice(-2)).toEqual([["zeytin", { since }], ["", { since }]]);
    expect(rows()).toEqual(["Bahçe", "“zeytin” sayfasını oluştur"]);
    expect(status()).toBe("“zeytin” geçen yok. Seçimine uyanlar: 1 sonuç");
    expect(document.body.querySelector("[role=option] time")!.textContent).toMatch(/^Oluşturma: /);
    // Yalnız bu defterde olan türler sorulur ve odak yeni sorudadır.
    expect(choices()).toEqual(["Sayfa", "Sesli not", "Bilmiyorum"]);
    expect(document.activeElement!.textContent).toBe("Sayfa");
    await choose("Sesli not");
    expect(asked.at(-1)).toEqual(["", { since, what: "voice" }]);
    expect(document.activeElement).toBe(field());
    press("Enter");
    expect(onOpen).toHaveBeenCalledWith(ids[1]);
    expect(space.livePages()).toHaveLength(3);
  });

  it("sonuç varken düğmeyle açılır, sözcük eşleşmesi önce gelir, kapatınca eski arama döner", async () => {
    const { ids } = await show((_, narrow) => (narrow ? [hit(ids[0]!)] : [hit(ids[0]!), hit(ids[1]!)]));
    await type("a");
    expect(guide()).toBeNull();
    await choose("Bulamadın mı?");
    // Basılan düğme kaybolur; klavyeyle gelen sorunun içinde kalır.
    expect(document.activeElement!.textContent).toBe("Bugün");
    await choose("Bugün");
    expect(rows()).toEqual(["Işıklar", "“a” sayfasını oluştur"]);
    expect(status()).toBe("1 sonuç");
    // Tek tür varsa ikinci soru sorulmaz.
    expect(choices()).toEqual([]);
    act(() => guide()!.querySelector<HTMLElement>("[aria-label='Soruları kapat']")!.click());
    await settle();
    expect(guide()).toBeNull();
    expect(rows().slice(0, 2)).toEqual(["Işıklar", "Bahçe"]);
  });

  it("seçime uyan yoksa genişletme önerir; var olan ad yeniden oluşturulmaz", async () => {
    const { ids } = await show((_, narrow) => (narrow && !narrow.until && !narrow.since ? [hit(ids[2]!)] : []), ["table"]);
    await type("bahçe");
    await choose("Daha eski");
    expect(rows()).toEqual([]);
    expect(guide()!.textContent).toContain("Biraz daha geniş bakalım mı?");
    expect(choices()).toEqual(["Her zamana bak"]);
    await choose("Her zamana bak");
    expect(rows()).toEqual(["Adsız"]);
    expect(choices()).toEqual(["Sayfa", "Tablo", "Bilmiyorum"]);
  });

  it("yazdıkça maskot kaybolup gelmez, türler bir kez sorulur", async () => {
    let held = 0;
    let release = () => {};
    const { ids } = await show((query) => (query === "ba" ? [hit(ids[1]!)] : query === "zeytinya" ? new Promise((done) => (release = () => done([]))) : []));
    const plain = backend.held;
    vi.spyOn(backend, "held").mockImplementation(() => (held++, plain()));
    await type("zeytin");
    const shown = guide();
    expect(shown).not.toBeNull();
    await type("zeytinya");
    // Yanıt daha gelmedi.
    expect(guide()).toBe(shown);
    release();
    await settle();
    expect(guide()).toBe(shown);
    await type("ba");
    expect(guide()).toBeNull();
    await type("bax");
    expect(guide()).not.toBeNull();
    expect(held).toBe(1);
  });

  it("maskotlar sırayla gelir, arama kapanana kadar değişmez", async () => {
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      await show(() => []);
      await type("yok");
      const first = who();
      await type("");
      await type("yine yok");
      expect(who()).toBe(first);
      seen.push(first);
      act(() => root.unmount());
      root = createRoot(place);
    }
    expect(new Set(seen).size).toBe(2);
    expect(seen[0]).toBe(seen[2]);
  });

  it("bağlantı yokken eldeki başlık, gün ve türlerle yanıtlar; içine bakmak gereken türü sormaz", async () => {
    const { commands } = await show(() => Promise.reject({ kind: "offline", message: "" }), ["voice"]);
    act(() => void commands.createPage({ kind: "board", title: "Mutfak yerleşimi" }));
    await type("bahce");
    expect(rows()).toEqual(["Bahçe"]);
    expect(document.body.textContent).toContain(tr["search.offline"]);
    expect(guide()).toBeNull();
    // Sözcük hiçbir başlıkta yok: maskot sorar.
    await type("tesisatçı");
    expect(rows()).toEqual(["“tesisatçı” sayfasını oluştur"]);
    expect(guide()).not.toBeNull();
    await choose(tr["guide.when.today"]);
    expect(rows()).toContain("Işıklar");
    expect(choices()).toContain(tr["guide.what.board"]);
    expect(choices()).not.toContain(tr["guide.what.voice"]);
    await choose(tr["guide.what.board"]);
    expect(rows()[0]).toBe("Mutfak yerleşimi");
    expect(document.body.textContent).toContain(tr["search.offlineNarrow"]);
  });

  it("zaman aralıkları boşluk bırakmaz; hafta seçilen günde başlar", () => {
    const at = (...date: [number, number, number]) => new Date(...date).getTime();
    const now = new Date(2027, 0, 3, 15);
    expect(spanOf("today", now, "tr")).toEqual({ since: at(2027, 0, 3) });
    expect(spanOf("week", now, "tr")).toEqual({ since: at(2026, 11, 28) });
    setRegion({ clock: "auto", week: "sunday" });
    expect(spanOf("week", now, "tr")).toEqual({ since: at(2027, 0, 3) });
    setRegion({ clock: "auto", week: "auto" });
    expect(spanOf("month", now, "tr")).toEqual({ since: at(2027, 0, 1) });
    expect(spanOf("last", now, "tr")).toEqual({ since: at(2026, 11, 1), until: at(2027, 0, 1) });
    expect(spanOf("older", now, "tr")).toEqual({ until: at(2026, 11, 1) });
  });
});

it("gizli özellik aramada çıkar; aynı adlı not varken Enter notu açar", async () => {
  const run = vi.fn();
  const map: Extra = { id: "map", label: "Zihin haritası", icon: null, words: "mind map graph", run };
  let hits: Hit[] = [];
  const { ids, onOpen } = await show(() => hits, [], [map]);
  expect(rows()).toHaveLength(3);
  await type("harita");
  expect(rows()).toEqual(["Zihin haritası", "“harita” sayfasını oluştur"]);
  // Bulundu sayılır: "yok" diyen sorular gelmez.
  expect(document.querySelector(".guide")).toBeNull();
  press("Enter");
  expect(run).toHaveBeenCalledOnce();
  hits = [hit(ids[0]!)];
  await type("MIND");
  expect(rows().slice(0, 2)).toEqual(["Zihin haritası", "Işıklar"]);
  press("Enter");
  expect(onOpen).toHaveBeenCalledWith(ids[0]);
  press("ArrowUp");
  press("Enter");
  expect(run).toHaveBeenCalledTimes(2);
  hits = [];
  await type("ritası");
  expect(rows()).not.toContain("Zihin haritası");
});

describe("özelliklerin adı", () => {
  const none = () => {};
  const extras = extrasOf(new Set(["map", "create", "templates"]), (key, values) => translate("tr", key, values), { today: none, assistant: none, map: none, templates: none }, none);
  it.each([
    ["Yeni veritabanı", ["veritabanı", "veri tabanı", "VERİ TABANLARI", "veritabanları", "databases", "data base", "data bases", "tablolar"]],
    ["Zihin haritası", ["haritalar", "zihin haritaları", "zihinharitası", "mind maps", "mindmaps"]],
    ["Yeni tahta", ["tahtalar", "tahtaları", "beyaz tahtalar", "whiteboards", "white boards", "canvases"]],
    ["Yeni hesap tablosu", ["hesap tabloları", "hesap tablosu", "spreadsheets", "spread sheets"]],
    ["Şablonlar", ["şablonlar", "sablonları", "templates"]],
  ])("%s çoğul ve ayrı yazılınca da bulunur", async (label, all) => {
    await show(() => [], [], extras);
    for (const words of all) {
      await type(words);
      expect(rows(), words).toContain(label);
    }
  });
  it("iki harfte ve benzer sözcüklerde sayfaların üstüne çıkmaz", async () => {
    await show(() => [], [], extras);
    for (const words of ["ta", "ha", "ye", "ma ", "news", "kararlar"]) {
      await type(words);
      expect(extras.map(({ label }) => label).filter((label) => rows().includes(label)), words).toEqual([]);
    }
  });
});
