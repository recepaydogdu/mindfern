import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { Capture, homesOf } from "../src/home/capture";
import { LanguageContext, translate } from "../src/i18n";
import { Workspace } from "../src/store/workspace";
import { type Disk, fakeIdb } from "./idb";

const store = vi.hoisted(() => ({ shares: undefined as unknown, wouldLose: vi.fn(() => false) }));
vi.mock("../src/store/backend", async (real) => new Proxy({ ...(await real<object>()) }, { get: (all, name) => (name in store ? store[name as "shares"] : all[name as never]), has: (all, name) => name in store || name in all }));
const { Shares } = await import("../src/share/shares");
const { ShareBox } = await import("../src/share/ShareBox");
const { ShareSettings } = await import("../src/share/ShareSettings");
const { RefusedShare, WaitingShare } = await import("../src/share/WaitingShare");

let box: HTMLElement;
let root: Root;
let space: Workspace;
let capture: Capture;
let clock = 0;
const onOpen = vi.fn();
const onSay = vi.fn();
const wait = (ms = 25) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const show = async () => {
  await act(async () => root.render(<LanguageContext value="tr"><ShareBox space={space} capture={capture} onOpen={onOpen} onSay={onSay} /></LanguageContext>));
  await wait();
};
const dialog = () => document.querySelector("dialog");
const press = async (name: string) => {
  await act(async () => [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name)!.click());
  await wait();
};
const rows = () => (homesOf(space).inbox ? space.children(homesOf(space).inbox!).map(({ title }) => title) : []);
const shares = () => store.shares as InstanceType<typeof Shares>;

beforeEach(() => {
  vi.clearAllMocks();
  store.wouldLose.mockReturnValue(false);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  vi.stubGlobal("indexedDB", fakeIdb(new Map() as Disk));
  clock = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  store.shares = new Shares(() => "bir");
  space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  capture = new Capture(space, commands, new Documents(space, "tr"), (key, values) => translate("tr", key, values), "tr");
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("yazı görünür ama Kaydet denmeden hiçbir şey yazılmaz; ilk andaki dokunuş sayılmaz", async () => {
  await shares().put({ title: "Tarif", text: "https://a.test/x" });
  await show();
  expect(dialog()!.querySelector("textarea")!.value).toBe("Tarif\nhttps://a.test/x");
  expect(dialog()!.textContent).toContain("buraya gider: Gelenler");
  expect(document.activeElement?.tagName).toBe("H2");
  await press("Kaydet");
  expect([rows(), space.livePages().length, homesOf(space)]).toEqual([[], 0, {}]);
  clock += 1000;
  await press("Kaydet");
  expect([rows(), dialog(), await shares().waiting()]).toEqual([["Tarif"], null, []]);
  expect(onSay.mock.lastCall![0].text).toBe("Eklendi: Gelenler");
  onSay.mock.lastCall![0].action.run();
  expect(onOpen).toHaveBeenCalledWith(space.children(homesOf(space).inbox!)[0]!.id);
});

it("Vazgeç yazıyı siler; kutuyu kapatmak silmez", async () => {
  await shares().put({ text: "bir" });
  await show();
  await act(async () => void dialog()!.dispatchEvent(new Event("cancel", { cancelable: true })));
  await wait();
  expect([dialog(), (await shares().waiting()).length]).toEqual([null, 1]);
  await act(async () => root.render(null));
  await show();
  await press("Vazgeç");
  expect([dialog(), await shares().waiting(), rows()]).toEqual([null, [], []]);
});

it("öbür sekmede yanıtlanan yazının kutusu burada da kapanır", async () => {
  await shares().put({ text: "bir" });
  await show();
  const other = new Shares(() => "bir");
  await act(async () => other.drop((await other.waiting())[0]!.id));
  await wait(60);
  expect(dialog()).toBeNull();
});

it("satırı yazılmış ama bekleyeni silinememiş yazı yeniden sorulmaz", async () => {
  store.wouldLose.mockReturnValue(true);
  await shares().put({ text: "bir" });
  await show();
  clock += 1000;
  await press("Kaydet");
  expect([rows(), (await shares().waiting()).length]).toEqual([["bir"], 1]);
  await act(async () => root.render(null));
  await show();
  expect([dialog(), rows(), await shares().waiting()]).toEqual([null, ["bir"], []]);
});

it("aynı yazı kayıtlıysa ikinci kez kaydedilmez, eskisi açılır; değiştirilirse kaydedilir", async () => {
  capture.receive("eski", "süt al");
  await shares().put({ text: "süt al" });
  await show();
  clock += 1000;
  expect(dialog()!.textContent).toContain("zaten kayıtlı: Gelenler");
  await press("Kayıtlı olanı aç");
  expect(onOpen).toHaveBeenCalledWith("eski");
  expect([rows(), await shares().waiting()]).toEqual([["süt al"], []]);
});

it("birkaç yazı sırayla sorulur, en yenisi önce", async () => {
  const now = vi.spyOn(Date, "now");
  const start = Date.now();
  for (const [i, text] of ["bir", "iki"].entries()) now.mockReturnValue(start + i), await shares().put({ text });
  now.mockRestore();
  await show();
  expect(dialog()!.querySelector("textarea")!.value).toBe("iki");
  await press("Vazgeç");
  expect(dialog()!.querySelector("textarea")!.value).toBe("bir");
});

it("paylaşma boş geldiyse söylenir; olağan açılışta hiçbir şey çıkmaz", async () => {
  await show();
  expect(dialog()).toBeNull();
  await act(async () => root.render(null));
  shares().arrived = true;
  await show();
  expect(dialog()!.textContent).toContain("Paylaşılan yazı gelmedi");
});

it("giriş ekranı bekleyen yazıyı söyler ve sildirir; kapatılmış hesap nedenini söyleyip siler", async () => {
  await shares().put({ text: "bir" });
  await act(async () => root.render(<WaitingShare language="tr" />));
  await wait();
  expect(box.textContent).toContain("bu cihazda bekliyor");
  await press("Paylaştığım yazıyı sil");
  expect([box.textContent, await shares().any()]).toEqual(["", false]);
  await shares().put({ text: "bir" });
  await act(async () => root.render(<RefusedShare language="tr" />));
  await wait();
  expect(box.textContent).toContain("bu hesap kapatıldı");
  expect(await shares().any()).toBe(false);
});

it("anlatım cihaza göredir; kestirmenin bağlantısı yokken yalnız adımlar görünür", async () => {
  const agent = vi.spyOn(navigator, "userAgent", "get");
  const read = async (link?: string) => {
    await act(async () => root.render(<LanguageContext value="tr"><ShareSettings link={link} /></LanguageContext>));
    return [[...box.querySelectorAll("h3")].map(({ textContent }) => textContent), box.querySelectorAll("li").length, box.querySelector("a")?.getAttribute("href")];
  };
  agent.mockReturnValue("Mozilla/5.0 (Linux; Android 15) Chrome/159");
  expect(await read()).toEqual([["Android"], 2, undefined]);
  agent.mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)");
  expect(await read()).toEqual([["iPhone"], 5, undefined]);
  expect(box.textContent).toContain("/gonder#");
  expect(await read("https://www.icloud.com/shortcuts/ornek")).toEqual([["iPhone"], 0, "https://www.icloud.com/shortcuts/ornek"]);
  agent.mockReturnValue("Mozilla/5.0 (Macintosh)");
  expect(await read()).toEqual([["Android", "iPhone"], 7, undefined]);
});
