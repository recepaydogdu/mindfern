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
/** Tek uzun bekleme yerine art arda kısaları: bilgisayar yüklüyken de sıradaki işler araya girip biter. */
const wait = (ms = 25) =>
  act(async () => {
    for (let i = 0; i < 25; i++) await new Promise((done) => setTimeout(done, ms / 25));
  });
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

const type = async (text: string) => {
  const area = dialog()!.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const cancel = async () => {
  await act(async () => void dialog()!.dispatchEvent(new Event("cancel", { cancelable: true })));
  await wait();
};

it("başka sekmeden gelen haber yeni kutu açmaz, yazanın odağını almaz", async () => {
  await show();
  const typing = document.body.appendChild(document.createElement("textarea"));
  typing.focus();
  const other = new Shares(() => "bir");
  await act(async () => void (await other.put({ text: "bir" })));
  await act(async () => void (await other.put({ text: "iki" })));
  await act(async () => other.drop((await other.waiting())[0]!.id));
  await wait(60);
  expect([dialog(), document.activeElement]).toEqual([null, typing]);
  typing.remove();
});

it("öbür sekmede yanıtlanınca sıradaki yazı kendiliğinden açılmaz", async () => {
  await shares().put({ text: "bir" });
  await shares().put({ text: "iki" });
  await show();
  const other = new Shares(() => "bir");
  const shown = dialog()!.querySelector("textarea")!.value;
  await act(async () => other.drop((await other.waiting()).find(({ text }) => text === shown)!.id));
  await wait(60);
  expect([dialog(), (await shares().waiting()).length]).toEqual([null, 1]);
});

it("düzeltilmekte olan yazı öbür sekmede yanıtlanırsa düzeltme kaybolmaz, ayrı kaydedilir", async () => {
  await shares().put({ text: "bir" });
  await show();
  await type("bir ve benim eklediğim");
  const other = new Shares(() => "bir");
  const { id } = (await other.waiting())[0]!;
  capture.receive(id, "bir");
  await act(async () => other.drop(id));
  await wait(60);
  expect(dialog()!.querySelector("textarea")!.value).toBe("bir ve benim eklediğim");
  clock += 1000;
  await press("Kaydet");
  expect(rows().sort()).toEqual(["bir", "bir ve benim eklediğim"]);
});

it("iki sekme aynı anda kaydederse kimlik aynı kalır, tek satır çıkar", async () => {
  await shares().put({ text: "bir" });
  await show();
  const other = new Shares(() => "bir");
  const { id } = (await other.waiting())[0]!;
  clock += 1000;
  // Öbür sekme sildi ama satırı buraya daha gelmedi; haber de yetişmedi.
  await act(async () => {
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Kaydet")!.click();
    await other.drop(id);
  });
  await wait(60);
  expect(space.children(homesOf(space).inbox!).map((row) => row.id)).toEqual([id]);
});

it("pencere arkadayken geçen süre sayılmaz: öne gelince baştan beklenir", async () => {
  await shares().put({ text: "bir" });
  await show();
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  clock += 5000;
  await press("Kaydet");
  expect(rows()).toEqual([]);
  focus.mockReturnValue(true);
  await act(async () => void window.dispatchEvent(new Event("focus")));
  clock += 51;
  await press("Kaydet");
  expect(rows()).toEqual([]);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  clock += 599;
  await press("Kaydet");
  expect(rows()).toEqual([]);
  clock += 2;
  await press("Kaydet");
  expect(rows()).toEqual(["bir"]);
});

it("kutuda yapılan düzeltme Esc ile, yenilenince de durur", async () => {
  await shares().put({ text: "süt al" });
  await show();
  await type("süt ve ekmek al");
  await cancel();
  expect(dialog()).toBeNull();
  await act(async () => root.render(null));
  await show();
  expect(dialog()!.querySelector("textarea")!.value).toBe("süt ve ekmek al");
  await type("süt, ekmek, peynir");
  await act(async () => void window.dispatchEvent(new Event("pagehide")));
  await wait();
  expect((await shares().waiting())[0]!.text).toBe("süt, ekmek, peynir");
});

it("ilk hâline döndürülen düzeltme geri gelmez", async () => {
  await shares().put({ text: "süt al" });
  await show();
  await type("yanlış");
  await wait(200);
  expect((await shares().waiting())[0]!.text).toBe("yanlış");
  await type("süt al");
  await cancel();
  await act(async () => root.render(null));
  await show();
  expect(dialog()!.querySelector("textarea")!.value).toBe("süt al");
});

it("biriken yazıların hepsi tek düğmeyle silinir; tek yazıda düğme çıkmaz", async () => {
  await shares().put({ text: "bir" });
  await show();
  expect(document.querySelector(".share-all")).toBeNull();
  await cancel();
  await shares().put({ text: "iki" });
  await shares().put({ text: "üç" });
  await act(async () => root.render(null));
  await show();
  await press("Bekleyen 3 yazının hepsini sil");
  expect(dialog()).toBeNull();
  expect(await shares().waiting()).toEqual([]);
  expect(rows()).toEqual([]);
});

it("alınamayan yazının nedeni, bekleyenlerden önce söylenir", async () => {
  for (const [news, said] of [["full", "20 yazı"], ["long", "çok uzun"], ["busy", "yoğun"]] as const) {
    await shares().put({ text: "bekleyen" });
    shares().news = news;
    await show();
    expect(dialog()!.textContent).toContain(said);
    await press("Kapat");
    expect(dialog()!.querySelector("textarea")!.value).toBe("bekleyen");
    await act(async () => root.render(null));
  }
});

it("karşılama bitene kadar sorulmaz, sonradan açılan tanıtım yeniden sordurmaz", async () => {
  const draw = async (paused: boolean) => {
    await act(async () => root.render(<LanguageContext value="tr"><ShareBox paused={paused} space={space} capture={capture} onOpen={onOpen} onSay={onSay} /></LanguageContext>));
    await wait();
  };
  await shares().put({ text: "bir" });
  await draw(true);
  expect(dialog()).toBeNull();
  await draw(false);
  expect(dialog()).not.toBeNull();
  await cancel();
  await draw(true);
  await draw(false);
  expect(dialog()).toBeNull();
});

it("giriş ekranı sahibi belli yazıda hesabı ve saati söyler", async () => {
  await shares().put({ text: "bir" });
  await shares().waiting();
  await act(async () => root.render(<WaitingShare language="tr" />));
  await wait();
  expect(box.textContent).toContain("aynı hesapla");
  expect(box.textContent).not.toContain("Bir saat içinde");
  expect(box.textContent).toMatch(/\d\d:\d\d/);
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
  shares().news = "empty";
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
