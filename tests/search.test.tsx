import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { LanguageContext } from "../src/i18n";
import { matchesOf, SearchBox } from "../src/search/SearchBox";
import type { Hit } from "../src/store/types";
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

async function show(answer: (query: string) => Hit[] | Promise<Hit[]>) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const ids = ["Işıklar", "Bahçe", ""].map((title) => commands.createPage({ title }));
  mockIPC((command, args) =>
    command === "page_search" ? answer((args as { query: string }).query) : command === "page_start" ? ["ilk satır"] : undefined,
  );
  const onOpen = vi.fn();
  const onCreate = vi.fn();
  await act(async () =>
    root.render(
      <LanguageContext value="tr">
        <SearchBox space={space} language="tr" onOpen={onOpen} onCreate={onCreate} onClose={() => {}} />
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
