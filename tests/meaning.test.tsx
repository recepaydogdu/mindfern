import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { LanguageContext } from "../src/i18n";
import { Meaning } from "../src/search/meaning";
import { SearchBox } from "../src/search/SearchBox";
import type { MeaningState } from "../src/store/backend";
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
  vi.restoreAllMocks();
});

const wait = (time = 5) => act(async () => void (await new Promise((done) => setTimeout(done, time))));
/** Yazmaya ara verilince anlamına bakılır. */
const PAUSE = 290;
const field = () => document.body.querySelector("input")!;
async function type(text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait();
}
const press = (key: string) => act(() => void field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
const rows = () => [...document.body.querySelectorAll("[role=option]")].map((row) => row.querySelector("b")!.textContent);
const button = (name: string) => [...document.body.querySelectorAll("button")].find((one) => one.textContent === name);
const click = (name: string) => act(async () => button(name)!.click());
const hit = (id: string, line = ""): Hit => ({ id, lines: line ? [line] : [], cut: false, inside: !!line });

/** Rust tarafının yerine geçer. */
function machine(first: Partial<MeaningState> = {}) {
  const state: MeaningState = { ready: false, size: 132_440_544, preparing: null, problem: null, ...first };
  const says = { load: (_: number) => {}, prepare: (_: number | null) => {} };
  let finish: { done: (whole: boolean) => void; fail: (error: unknown) => void };
  return {
    state,
    says,
    finish: () => finish,
    calls: {
      state: vi.fn(async () => ({ ...state })),
      load: vi.fn(() => new Promise<boolean>((done, fail) => (finish = { done, fail }))),
      stopLoad: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      search: vi.fn(async (_query: string, _skip: string[]): Promise<Hit[]> => []),
      onLoad: async (run: (percent: number) => void) => ((says.load = run), () => {}),
      onPrepare: async (run: (percent: number | null) => void) => ((says.prepare = run), () => {}),
    },
  };
}

async function show(fake: ReturnType<typeof machine>, answer: (query: string, ids: string[]) => Hit[]) {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const ids = ["Mercimek", "Kek", "Koşu", "a", "b", "c", "d", "e"].map((title) => commands.createPage({ title }));
  mockIPC((command, args) => (command === "page_search" ? answer((args as { query: string }).query, ids) : command === "page_start" ? [] : undefined));
  const onOpen = vi.fn();
  const onCreate = vi.fn();
  const meaning = new Meaning(fake.calls);
  await act(async () =>
    root.render(
      <LanguageContext value="tr">
        <SearchBox space={space} language="tr" onOpen={onOpen} onCreate={onCreate} onClose={() => {}} meaning={meaning} />
      </LanguageContext>,
    ),
  );
  await wait();
  return { ids, onOpen, onCreate, meaning, commands, space };
}

it("yakın sayfalar sonuçların altına gelir, oklarla seçilir ve açılır", async () => {
  const fake = machine({ ready: true });
  const { ids, onOpen } = await show(fake, (_, ids) => [hit(ids[0]!)]);
  // Bulunan sayfa yeniden, yakınlar altıdan çok gösterilmez.
  fake.calls.search.mockResolvedValue([hit(ids[0]!), hit(ids[1]!, "unu ele"), ...ids.slice(2).map((id) => hit(id))]);
  await type("yemek");
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur"]);
  expect(fake.calls.search).not.toHaveBeenCalled();
  await wait(PAUSE);
  expect(fake.calls.search).toHaveBeenCalledExactlyOnceWith("yemek", [ids[0]]);
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "Kek", "Koşu", "a", "b", "c", "d"]);
  expect(document.body.querySelector("[role=status]")!.textContent).toBe("1 sonuç, anlamca yakın 6 sayfa");
  press("ArrowDown");
  press("ArrowDown");
  const chosen = document.body.querySelector("[aria-selected=true]")!;
  expect(chosen.id).toBe(field().getAttribute("aria-activedescendant"));
  expect(chosen.textContent).toContain("unu ele");
  expect(chosen.textContent).toContain("Anlamca yakın");
  press("Enter");
  expect(onOpen).toHaveBeenCalledWith(ids[1]);
});

it("yazarken sormaz, kısa soruya bakmaz, geç gelen eski yanıtı göstermez", async () => {
  const fake = machine({ ready: true });
  const { ids, onCreate } = await show(fake, () => []);
  await type("ye");
  await wait(PAUSE);
  expect(fake.calls.search).not.toHaveBeenCalled();
  let release = (_: Hit[]) => {};
  fake.calls.search.mockImplementation((query) => (query === "yeme" ? new Promise((done) => (release = done)) : Promise.resolve([hit(ids[1]!)])));
  await type("yem");
  await type("yeme");
  await wait(PAUSE);
  expect(fake.calls.search.mock.calls.map(([query]) => query)).toEqual(["yeme"]);
  await type("yemek");
  release([hit(ids[2]!)]);
  await wait();
  expect(rows()).toEqual(["“yemek” sayfasını oluştur"]);
  await wait(PAUSE);
  // Sonradan gelenler ilk satırın yerini almaz.
  expect(rows()).toEqual(["“yemek” sayfasını oluştur", "Kek"]);
  press("Enter");
  expect(onCreate).toHaveBeenCalledWith("yemek");
});

it("çöpteki ve şablondaki sayfa yakın diye gösterilmez", async () => {
  const fake = machine({ ready: true });
  const { ids, commands, space } = await show(fake, (_, ids) => [hit(ids[0]!)]);
  act(() => {
    commands.trashPage(ids[1]!);
    space.putPages([{ id: ids[2]!, set: { template: true } }]);
  });
  fake.calls.search.mockResolvedValue(ids.slice(1, 4).map((id) => hit(id)));
  await type("yemek");
  await wait(PAUSE);
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "a"]);
});

it("satırdan açılır: önce sorar, iner, durdurulur, hazırlanır", async () => {
  const fake = machine();
  const { ids } = await show(fake, (_, ids) => [hit(ids[0]!)]);
  await type("ye");
  expect(rows()).toEqual(["Mercimek", "“ye” sayfasını oluştur"]);
  await type("yemek");
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "Anlamına göre de ara"]);
  press("ArrowDown");
  press("ArrowDown");
  press("Enter");
  expect(document.body.querySelector("[role=alertdialog]")!.textContent).toMatch(/13[0-9][,.]?\d* MB|12[0-9][,.]?\d* MB/);
  expect(fake.calls.load).not.toHaveBeenCalled();
  await click("İndir ve aç");
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur"]);
  act(() => fake.says.load(40));
  expect(document.body.querySelector("[role=progressbar]")!.textContent).toBe("Model iniyor, %40");
  await click("Durdur");
  expect(fake.calls.stopLoad).toHaveBeenCalled();
  expect(document.activeElement).toBe(field());
  await act(async () => fake.finish().done(false));
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "Anlamına göre de ara"]);

  press("Enter");
  await type("yemek ");
  press("ArrowDown");
  press("ArrowDown");
  press("Enter");
  await click("İndir ve aç");
  fake.calls.search.mockResolvedValue([hit(ids[1]!)]);
  Object.assign(fake.state, { ready: true, preparing: 0 });
  await act(async () => fake.finish().done(true));
  act(() => fake.says.prepare(12));
  expect(document.body.querySelector("[role=progressbar]")!.textContent).toContain("%12");
  await wait(PAUSE);
  const before = fake.calls.search.mock.calls.length;
  fake.state.preparing = null;
  await act(async () => fake.says.prepare(null));
  expect(document.body.querySelector("[role=progressbar]")).toBeNull();
  // Hazırlık bitince soru bir kez daha sorulur.
  await wait(PAUSE);
  expect(fake.calls.search.mock.calls.length).toBe(before + 1);
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "Kek"]);
});

it("inmezse nedeni yazılır, açıkken kapatılabilir", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const fake = machine();
  const { meaning } = await show(fake, (_, ids) => [hit(ids[0]!)]);
  await type("yemek");
  void meaning.load();
  await act(async () => fake.finish().fail({ kind: "full", message: "" }));
  expect(document.body.querySelector("[role=alert]")!.textContent).toBe("Model için diskte yer yok.");
  expect(rows()).toHaveLength(3);

  void meaning.load();
  fake.state.ready = true;
  await act(async () => fake.finish().done(true));
  expect(document.body.querySelector("[role=alert]")).toBeNull();
  fake.calls.search.mockRejectedValue({ kind: "memory", message: "" });
  await wait(PAUSE);
  expect(document.body.querySelector("[role=alert]")!.textContent).toContain("boş bellek az");
  fake.calls.remove.mockImplementation(async () => void (fake.state.ready = false));
  await click("Kapat");
  expect(fake.calls.remove).not.toHaveBeenCalled();
  await act(async () => [...document.body.querySelectorAll<HTMLButtonElement>("[role=alertdialog] button")].at(-1)!.click());
  expect(fake.calls.remove).toHaveBeenCalled();
  expect(rows()).toEqual(["Mercimek", "“yemek” sayfasını oluştur", "Anlamına göre de ara"]);
  expect(document.activeElement).toBe(field());
});
