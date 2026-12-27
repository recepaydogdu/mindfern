import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "../src/i18n/en.json";
import tr from "../src/i18n/tr.json";
import { LanguageContext, translate } from "../src/i18n";
import { roomNote } from "../src/spaces/contact";
import { lineOf, needsYou, SpaceCloud } from "../src/spaces/SpaceCloud";
import type { Links, LinkStatus } from "../src/store/cloud";
import type { Space } from "../src/store/types";

/* Alan ayarlarındaki "Web'de de görünsün". */
const SPACE = { id: "s", name: "Ev" } as Space;
const ON: LinkStatus = { id: "s", state: "on", why: "", working: false, fault: null, until: null, count: 0, done: 4, all: 4, waiting: false, last: 0, stuck: [], files: { waiting: 0, full: [] } };
const t = (key: never, values?: never) => translate("tr", key, values);

let links: { [K in keyof Links]: ReturnType<typeof vi.fn> };
let onAccount: () => void;
let box: HTMLElement;
let root: Root;
const show = (status?: LinkStatus) => act(async () => root.render(<LanguageContext value="tr"><SpaceCloud space={SPACE} links={links as unknown as Links} status={status} language="tr" onAccount={onAccount} /></LanguageContext>));
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((each) => (each.getAttribute("aria-label") ?? each.textContent) === name)!.click());
const toggle = () => act(async () => box.querySelector<HTMLInputElement>("input")!.click());
const dialog = () => document.querySelector("dialog");

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  links = { watch: vi.fn(), preview: vi.fn(async () => ({ pages: 128, files: 3, bytes: 5e6, left: 40e6, tight: false, days: 1, again: false })), bind: vi.fn(async () => {}), unbind: vi.fn(async () => null), answer: vi.fn(async () => {}), retry: vi.fn(async () => {}) };
  onAccount = vi.fn<() => void>();
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("bağlama", () => {
  it("öntanımlı kapalıdır; kutu yalnız sorar, onaysız hiçbir şey bağlanmaz", async () => {
    await show();
    expect(box.querySelector<HTMLInputElement>("input")!.checked).toBe(false);
    expect(links.preview).not.toHaveBeenCalled();
    await toggle();
    expect(links.preview).toHaveBeenCalledWith("s");
    for (const words of ["128 sayfa ve 3 dosya", "yedek", "eski sürümleri gitmez", "sunucusuna gider"]) expect(dialog()!.textContent).toContain(words);
    expect(dialog()!.textContent).not.toContain("sığmaz");
    await press("Vazgeç");
    expect(dialog()).toBeNull();
    expect(links.bind).not.toHaveBeenCalled();
    await toggle();
    await press("Web'e gönder");
    expect(links.bind).toHaveBeenCalledExactlyOnceWith("s", "Ev");
  });

  it("yükleme günler sürecekse ve yazılar sığmayabilecekse soru bunu önceden söyler", async () => {
    await show();
    await toggle();
    expect(dialog()!.textContent).not.toMatch(/gün sürer|50 MB/);
    await press("Vazgeç");
    const facts = { pages: 9000, files: 0, bytes: 0, left: 40e6, tight: true, days: 4, again: false };
    links.preview.mockResolvedValueOnce(facts);
    await toggle();
    expect(dialog()!.textContent).toMatch(/yaklaşık 4 gün sürer.*50 MB/);
    await press("Vazgeç");
    // Web'deki kopyadan sürülecekse çoğu zaten oradadır.
    links.preview.mockResolvedValueOnce({ ...facts, again: true });
    await toggle();
    expect(dialog()!.textContent).not.toMatch(/gün sürer|50 MB/);
  });

  it("sınıra gelince neden ve ne zaman süreceği yazar; kendiliğinden süreceği için alarm verilmez", async () => {
    const until = new Date(2030, 0, 2, 3, 0).getTime();
    for (const [fault, words] of [["dayLimit", "Bugünkü web hakkın doldu"], ["dayFull", "ortak hakkı doldu"], ["filesLimit", "Yazılar güncel"]] as const) {
      const status: LinkStatus = { ...ON, fault, until, waiting: true };
      await show(status);
      const line = box.querySelector("[role=status]")!.textContent!;
      expect(line).toContain(words);
      expect(line).toContain("kendiliğinden gider");
      expect(line).toContain("03:00");
      expect(needsYou(status)).toBeUndefined();
      // Beklemekten başka yapılacak yoktur.
      expect(box.querySelector(".space-web-actions")!.textContent).toBe("");
    }
    await show({ ...ON, fault: "notesFull", waiting: true });
    expect(box.querySelector("[role=status]")!.textContent).toMatch(/50 MB.*bu Mac'te duruyor.*yer açılır/);
    await press("Yeniden dene");
    expect(links.retry).toHaveBeenCalledWith("s");
  });

  it("balon ne olduğunu söyler; Esc yalnız onu kapatır", async () => {
    await show();
    await press("Web'de görünmek ne demek?");
    expect(box.querySelector("[role=note]")!.textContent).toContain("uçtan uca şifreli değildir");
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    await act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(box.querySelector("[role=note]")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    document.body.removeEventListener("keydown", outer);
  });

  it("sığmayacak dosyalar baştan söylenir, kalan yer sınırdan çok görünmez", async () => {
    links.preview.mockResolvedValue({ pages: 1, files: 9, bytes: 9e7, left: 40 * 1024 * 1024, again: false });
    await show();
    await toggle();
    expect(dialog()!.textContent).toContain("40 MB yer var");
    expect(dialog()!.textContent).toContain("ücretsiz ve açık kaynak");
  });

  it("hesap yoksa Google hesabına gönderir; yedek alınamazsa nedenini söyler", async () => {
    links.preview.mockRejectedValueOnce("signedOut");
    await show();
    await toggle();
    expect(box.querySelector("[role=alert]")!.textContent).toContain("Önce Google hesabına bağlanman gerek");
    await press("Google hesabı");
    expect(onAccount).toHaveBeenCalledOnce();
    links.bind.mockRejectedValue("backup");
    await toggle();
    await press("Web'e gönder");
    expect(box.querySelector("[role=alert]")!.textContent).toContain("Yedek alınamadığı için devam edilmedi");
  });
});

describe("bağlıyken", () => {
  it("ayırma web'deki kopyayı sorar; silinemezse söyler", async () => {
    await show(ON);
    await toggle();
    expect(dialog()!.textContent).toContain("Notların bu Mac'te olduğu gibi kalır");
    await press("Kopya web'de kalsın");
    expect(links.unbind).toHaveBeenLastCalledWith("s", false);
    links.unbind.mockResolvedValue("offline");
    await toggle();
    await press("Kopyayı sil");
    expect(links.unbind).toHaveBeenLastCalledWith("s", true);
    expect(box.querySelector(".problem")!.textContent).toContain("silinemedi");
  });

  it("toplu silmede ne yapılacağını sorar; sayı bilinmiyorsa sıfır demez", async () => {
    await show({ ...ON, state: "paused", why: "brake-in", count: 60 });
    expect(box.textContent).toContain("60 sayfa");
    await press("Bu Mac'te kalsın");
    expect(links.answer).toHaveBeenLastCalledWith("s", false);
    await press("Buradan da sil");
    expect(links.answer).toHaveBeenLastCalledWith("s", true);
    await show({ ...ON, state: "paused", why: "brake-out" });
    expect(box.textContent).toContain("çok sayıda sayfa");
    expect(box.textContent).not.toMatch(/\b0 sayfa/);
  });

  it("Anahtar Zinciri açılamayınca ve alan geri getirilince yapılacak iş görünür", async () => {
    await show({ ...ON, fault: "locked" });
    expect(box.textContent).toContain("Anahtar Zinciri'ne ulaşılamadığı için");
    await press("Yeniden dene");
    expect(links.retry).toHaveBeenLastCalledWith("s");
    links.preview.mockResolvedValue({ pages: 128, files: 3, bytes: 5e7, left: 40e6, again: true });
    await show({ ...ON, state: "paused", why: "restored" });
    expect(box.textContent).toContain("silinip geri getirildiği için");
    await press("Sürdür");
    // Eski kopya duruyorsa yeni alandan söz edilmez.
    expect(dialog()!.textContent).toContain("eşitleme onunla sürer");
    expect(dialog()!.textContent).not.toMatch(/kopyalanır|sığmaz/);
    await act(async () => [...dialog()!.querySelectorAll("button")].find(({ textContent }) => textContent === "Sürdür")!.click());
    expect(links.bind).toHaveBeenCalledExactlyOnceWith("s", "Ev");
  });

  it("ilerleme, sığmayan dosyalar ve gönderilemeyenler görünür", async () => {
    await show({ ...ON, state: "filling", done: 3, all: 12 });
    expect(box.querySelector("progress")).toMatchObject({ value: 3, max: 12 });
    const full = ["a.mov", "b.pdf", "c.zip", "d.png"].map((name) => ({ name, size: 2e7 }));
    await show({ ...ON, files: { waiting: 0, full }, stuck: [{ kind: "contents", page: "p", title: "Uzun sayfa" }, { kind: "settings", page: null, title: "" }] });
    for (const words of ["4 dosya web'e sığmadı", "Silinmedi", "a.mov · 20 MB", "ve 1 tane daha", "2 değişiklik", "Uzun sayfa", "Bir ayar"]) expect(box.textContent).toContain(words);
  });

  it("her durumun iki dilde de yazısı vardır", () => {
    const faults = ["offline", "busy", "signedOut", "locked", "oldApp", "tomorrow", "other"] as const;
    const whys = ["gone", "other", "behind", "brake-in", "brake-out", "restored", "owner"] as const;
    const all: LinkStatus[] = [ON, { ...ON, last: 1 }, { ...ON, waiting: true }, { ...ON, state: "taking" }, { ...ON, files: { waiting: 2, full: [] } }, ...faults.map((fault) => ({ ...ON, fault })), ...whys.flatMap((why) => [0, 5].map((count) => ({ ...ON, state: "paused" as const, why, count })))];
    for (const language of ["tr", "en"] as const) for (const status of all) expect(lineOf(status, (key, values) => translate(language, key, values), language)).not.toMatch(/link\.|\{|undefined/);
    for (const problem of ["offline", "busy", "signedOut", "locked", "oldApp", "full", "backup", "owner", "last", "other"]) for (const words of [tr, en]) expect(words).toHaveProperty([`link.problem.${problem}`]);
  });

  it("yalnız kişinin bir şey yapması gereken durum bildirilir", () => {
    expect([ON, { ...ON, fault: "offline" as const }, { ...ON, state: "paused" as const, why: "owner" as const }].map(needsYou)).toEqual([undefined, undefined, undefined]);
    expect([{ ...ON, fault: "signedOut" as const }, { ...ON, state: "paused" as const, why: "gone" as const }].map(needsYou)).toEqual(["signedOut", "gone"]);
  });
});

it("dosya sınırı cümlesi adresle de adressiz de düzgün okunur", () => {
  expect(roomNote(t as never, "")).toBe("Mindfern ücretsiz ve açık kaynak olduğu için web'de her hesabın 40 MB dosya yeri var. Daha çok yer gerekirse iletişime geçebilirsin.");
  expect(roomNote(t as never, "bir@ornek.test")).toContain("bir@ornek.test adresine yazabilirsin.");
});
