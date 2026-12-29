import { readdirSync, readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseAst } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { weekStart } from "../src/database/query";
import { timeLabel } from "../src/database/values";
import { weekDays } from "../src/home/activity";
import { messages } from "../src/i18n";
import { firstDayOfWeek, readRegion, setRegion } from "../src/i18n/region";
import { mailAddress } from "../src/settings/mail";
import { lookOfNew, readNewPage } from "../src/settings/newPage";
import { readProfile } from "../src/settings/profile";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import type { Json, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { SHELVES } from "../src/templates/library";
import { isCounted } from "../src/home/agenda";
import { SCENES } from "../src/welcome/scenes";
import { buildSuggested } from "../src/welcome/startPage";
import { readAccess } from "../src/mcp/access";
import type { AppLink } from "../src/shell/system";
import { fakeMachine, fakeNotices } from "./notices";
import { US_KEYMAP } from "../src/actions/keys";

afterEach(() => setRegion({ clock: "auto", week: "auto" }));

describe("dil ve bölge", () => {
  const time = (language: string) => timeLabel("15:05", language).replaceAll("\u202f", " ");
  it("saat biçimi dile uyar ya da seçime göre yazılır", () => {
    expect([time("tr"), time("en")]).toEqual(["15:05", "3:05 PM"]);
    setRegion({ clock: "12", week: "auto" });
    expect(time("tr")).toContain("3:05");
    expect(time("tr")).not.toContain("15");
    setRegion({ clock: "24", week: "auto" });
    expect(time("en")).toBe("15:05");
  });
  it("haftanın ilk günü seçilir; bozuk kayıt dile uyar", () => {
    expect([firstDayOfWeek("tr"), firstDayOfWeek("en")]).toEqual([1, 7]);
    const friday = new Date(2026, 11, 25);
    for (const [week, day, date] of [["monday", 1, 21], ["sunday", 7, 20], ["saturday", 6, 19]] as const) {
      setRegion(readRegion(null, week));
      expect(firstDayOfWeek("tr")).toBe(day);
      expect(weekStart(friday, "tr").getDate()).toBe(date);
      expect(weekDays(friday, 0, day)[0]).toBe(`2026-12-${date}`);
    }
    expect(readRegion("25", 3)).toEqual({ clock: "auto", week: "auto" });
  });
});

describe("e-posta", () => {
  const plain = { app: "system", signature: "" } as const;
  it("adres seçilen uygulamada açılır, imza sona eklenir", () => {
    expect(mailAddress("mailto:a@b.co", plain)).toBe("mailto:a@b.co");
    expect(mailAddress("https://x.co", { app: "gmail", signature: "R" })).toBe("https://x.co");
    expect(mailAddress("mailto:a@b.co?subject=Merhaba%20sen&body=1+1", { app: "gmail", signature: "Deniz\nM&Ç" })).toBe(
      `https://mail.google.com/mail/?view=cm&fs=1&to=a%40b.co&su=Merhaba%20sen&body=${encodeURIComponent("1+1\n\nDeniz\nM&Ç")}`,
    );
    expect(mailAddress("mailto:a@b.co", { app: "outlook", signature: "" })).toBe("https://outlook.office.com/mail/deeplink/compose?to=a%40b.co");
    expect(mailAddress("mailto:a@b.co", { app: "system", signature: "R" })).toBe("mailto:a@b.co?body=%0A%0AR");
  });
});

it("yeni sayfanın görünüşü ve profil bozuk kayıtta öntanımlıya döner", () => {
  expect(lookOfNew(readNewPage(undefined))).toEqual({});
  expect(lookOfNew(readNewPage({ font: "yok", wide: 1 }))).toEqual({});
  expect(lookOfNew(readNewPage({ font: "app", wide: true, cover: true }))).toMatchObject({ style: { wide: true }, cover: {} });
  expect(readProfile({ name: 3, photo: "https://x.co/a.png" })).toEqual({ name: "" });
});

it("her konunun önerdiği bir şablon vardır", () => expect(buildSuggested(SHELVES, true)).toHaveLength(SHELVES.length));

describe("çeviri", () => {
  it("aynı anahtar bir dosyada iki kez geçmez; sonraki öncekini sessizce ezerdi", () => {
    for (const language of ["tr", "en"]) {
      const keys = readFileSync(`src/i18n/${language}.json`, "utf8").match(/^ {2}"[^"]+":/gm)!;
      expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
    }
  });
  it("iki dilde aynı anahtarlar ve aynı boşluklar vardır", () => {
    expect(Object.keys(messages.en)).toEqual(Object.keys(messages.tr));
    const holes = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((found) => found[1]).sort();
    for (const [key, text] of Object.entries(messages.tr)) expect(holes(messages.en[key as keyof typeof messages.en]), key).toEqual(holes(text));
  });
  it("bileşenlerde çevrilmeden yazılmış metin yoktur", () => {
    const found: string[] = [];
    const READ = /^(aria-label|title|placeholder|alt|label|help|aria-description|aria-roledescription)$/;
    const WORD = /\p{L}{2}/u;
    for (const file of readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx"))) {
      const visit = (node: unknown): void => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (typeof node !== "object" || !node) return;
        const { type, value, name } = node as { type?: string; value?: { value?: unknown; expression?: { value?: unknown } }; name?: { name?: string } };
        if (type === "JSXText" && WORD.test(String(value))) found.push(`${file}: ${String(value).trim()}`);
        const text = value?.expression?.value ?? value?.value;
        if (type === "JSXAttribute" && READ.test(name?.name ?? "") && typeof text === "string" && WORD.test(text)) found.push(`${file}: ${text}`);
        Object.values(node).forEach(visit);
      };
      visit(parseAst(readFileSync(`src/${file}`, "utf8"), { lang: "tsx" }));
    }
    // Adres ve formül örnekleri, uygulamaların adı ve harf örneği her dilde aynıdır.
    expect(found.filter((text) => !/: (https:|\\|Mindfern$|Claude$|ChatGPT$|Aa$)/.test(text))).toEqual([]);
  });
});

describe("kabukta", () => {
  let box: HTMLDivElement;
  let root: Root;
  let space: Workspace;
  let commands: Commands;
  let fake: ReturnType<typeof makeFake>;
  const makeFake = () => ({
    ...fakeMachine(),
    keymap: async () => US_KEYMAP,
    setMenu: vi.fn(async (_: { title?: string; label?: string }[]) => {}),
    onMenu: async () => () => {},
    onCloseRequested: async () => () => {},
    showWindow: async () => {},
    setZoom: async () => {},
    openUrl: vi.fn(async (_: string) => {}),
    notices: fakeNotices(),
    quickKey: async () => {},
    emit: async () => {},
    listen: async () => () => {},
  });
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = vi.fn();
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    fake = makeFake();
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });
  async function open(settings: Record<string, Json> = { welcomed: true, look: { intro: false } }, pages: Page[] = []) {
    space = new Workspace({ pages, settings }, { apply: async () => {}, content: async () => null });
    commands = new Commands(space);
    await act(async () => root.render(<Shell language="tr" space={space} commands={commands} system={fake as unknown as typeof system} />));
  }
  const all = () => [...document.body.querySelectorAll<HTMLElement>("button, input, select, textarea")];
  const nameOf = (element: HTMLElement) =>
    (element.id && document.querySelector(`label[for="${element.id}"]`)?.textContent) ||
    (element.getAttribute("aria-label") ?? (element.getAttribute("aria-labelledby") ? document.getElementById(element.getAttribute("aria-labelledby")!)?.textContent : (element.closest("label")?.textContent ?? element.textContent)));
  const find = (label: string) => {
    const found = all().findLast((element) => nameOf(element) === label);
    if (!found) throw new Error(`${label} yok: ${all().map(nameOf).join(" | ")}`);
    return found;
  };
  const click = (label: string) => act(async () => find(label).click());
  const type = (element: HTMLElement, value: string) =>
    act(async () => {
      const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!;
      own.set!.call(element, value);
      element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    });
  const dialog = () => document.body.querySelector("dialog[open]");

  const press = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  it("ilk açılış: ad ve konu, görünüm, yer; sonunda sayfalar kurulur ve sahneler gezilir", async () => {
    await open({ look: { intro: false } });
    expect(dialog()?.className).toContain("welcome");
    await type(dialog()!.querySelector("input")!, "  Deniz ");
    await click("İş");
    await click("Okul");
    expect(dialog()!.textContent).toContain("Hazırlanacaklar");
    await click("Devam");
    await click("Büyük");
    expect(document.documentElement.dataset.size).toBe("large");
    await click("Geri");
    expect((find("İş") as HTMLInputElement).checked).toBe(true);
    for (let i = 0; i < 2; i++) await click("Devam");
    expect(dialog()!.textContent).toContain("Bu bilgisayarda");
    await click("Başla");
    expect(space.setting("welcomed")).toBe(true);
    expect(space.setting("profile")).toEqual({ name: "Deniz" });
    expect(space.children(null)[0]!.title).toBe("Buradan başla");
    expect(space.children(null)).toHaveLength(3);
    // Başlangıç sayfasının kutuları bekleyen iş sayılmaz.
    expect(isCounted(space.children(null)[0])).toBe(false);
    for (let i = 0; i < SCENES.length - 1; i++) await click("Devam");
    expect(dialog()!.textContent).toContain("Hazırsın");
    await click("Başla");
    expect(dialog()).toBeNull();
    expect(document.body.textContent).not.toContain("Tanıtımı sonra");
    expect(document.querySelector<HTMLTextAreaElement>("main textarea")?.value).toBe("Buradan başla");
  });

  it("notlarını getirecek olana tanıtımdan önce içe aktarma açılır", async () => {
    await open({ look: { intro: false } });
    for (let i = 0; i < 2; i++) await click("Devam");
    await click("Notlarımı getireceğim");
    await click("Başla");
    expect(dialog()!.textContent).toContain("Obsidian");
    await click("Kapat");
    expect(dialog()?.className).toContain("meet");
  });

  it("atlayana tanıtımın yeri söylenir", async () => {
    await open({ look: { intro: false } });
    await click("Atla");
    expect(space.livePages()).toHaveLength(0);
    expect(dialog()).toBeNull();
    await click("Göster");
    expect(dialog()?.className).toContain("meet");
    await click("Atla");
    expect(document.body.textContent).toContain("Tanıtımı sonra Ayarlar'dan açabilirsin");
  });

  it("tanıtım Ayarlar'dan yeniden açılır, klavyeyle gezilir ve hiçbir şey yazmaz", async () => {
    await open();
    const written = vi.spyOn(space, "putPages");
    const set = vi.spyOn(space, "putSetting");
    await click("Ayarlar");
    await click("Mindfern'i tanı");
    const title = () => dialog()!.querySelector("h2")!.textContent;
    const [first, second, third] = SCENES.map((scene) => messages.tr[`meet.${scene}`]);
    expect(title()).toBe(first);
    await press("ArrowRight");
    await press("ArrowRight");
    expect(title()).toBe(third);
    await press("ArrowLeft");
    expect(title()).toBe(second);
    await click(`${SCENES.length}. ${messages.tr["meet.ready"]}`);
    expect(title()).toBe("Hazırsın");
    await press("ArrowRight");
    expect(title()).toBe("Hazırsın");
    await click("Başla");
    expect(dialog()).toBeNull();
    expect(space.livePages()).toHaveLength(0);
    expect(written).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it("Yardım menüsünde tanıtım vardır", async () => {
    await open();
    expect(fake.setMenu.mock.lastCall![0].at(-1)!.title).toBe("Yardım");
  });

  describe("bağlı uygulamalar", () => {
    const link = (id: string, more: Partial<AppLink> = {}): AppLink => ({ id, name: id, installed: true, status: "off", file: `~/.${id}`, download: "https://example.com", ...more });
    async function openTab(links: AppLink[]) {
      fake.mcp.apps.mockImplementation(async () => links);
      await open();
      await click("Ayarlar");
      await click("Bağlı uygulamalar");
    }
    it("bağlamadan önce sorar; ilk bağlantı ana anahtarı açar", async () => {
      await openTab([link("codex")]);
      expect(readAccess(space).on).toBe(false);
      await click("Bağla: codex");
      expect(dialog()!.ownerDocument.body.textContent).toContain("~/.codex");
      expect(fake.mcp.connect).not.toHaveBeenCalled();
      await click("Vazgeç");
      expect(fake.mcp.connect).not.toHaveBeenCalled();
      await click("Bağla: codex");
      await click("Bağla");
      expect(fake.mcp.connect).toHaveBeenCalledWith("codex");
      expect(readAccess(space).on).toBe(true);
    });
    it("Claude'da onaylanınca pencereye dönmek yeter", async () => {
      const links = [link("claude", { name: "Claude", file: null })];
      await openTab(links);
      await click("Bağla: Claude");
      await click("Bağla");
      const list = () => document.querySelector(".settings")!.textContent!;
      expect(list()).toContain("Install");
      links[0] = { ...links[0]!, status: "on" };
      await act(async () => void window.dispatchEvent(new Event("focus")));
      expect(list()).not.toContain("Install");
      expect(list()).toContain("Bağlı · her değişiklikte sorar");
    });
    it("Claude'un bağlantısı kesilince erişimi biter, yeniden bağlanınca izinleri durur", async () => {
      await openTab([link("claude", { name: "Claude", file: null, status: "on" })]);
      await click("Notlara erişim");
      await click("İzinler: Claude");
      const own = [...document.querySelectorAll<HTMLButtonElement>(".mcp-own button")].find((button) => button.textContent === "Yalnız okusun")!;
      await act(async () => own.click());
      const list = () => document.querySelector(".settings")!.textContent!;
      expect(list()).toContain("Bağlı · yalnız okur");
      expect(readAccess(space).all.edit).toBe("ask");
      expect(fake.mcp.publish.mock.lastCall![0]).toMatchObject({ apps: { claude: { read: "always", edit: "off" } } });

      await click("Bağlantıyı kes: Claude");
      expect(readAccess(space).apps.claude!.cut).toBeUndefined();
      await click("Bağlantıyı kes");
      expect(list()).toContain("Bağlantısını kestin");
      // Uzantı Claude'da kalır; olmayan bir ayar dosyası silinmeye çalışılmaz.
      expect(fake.mcp.disconnect).not.toHaveBeenCalled();
      expect(Object.values((fake.mcp.publish.mock.lastCall![0] as { apps: Record<string, object> }).apps.claude!)).toEqual(Array(7).fill("off"));

      await click("Bağla: Claude");
      expect(list()).toContain("Bağlı · yalnız okur");
    });
    it("ayar dosyasıyla bağlanan uygulamanın kaydı da silinir", async () => {
      await openTab([link("codex", { status: "on" })]);
      await click("Bağlantıyı kes: codex");
      await click("Bağlantıyı kes");
      expect(fake.mcp.disconnect).toHaveBeenCalledWith("codex");
      expect(readAccess(space).apps.codex!.cut).toBe(true);
    });
    it("bozuk ayar dosyası söylenir ve erişim açılmaz", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      fake.mcp.connect.mockRejectedValue({ kind: "broken" });
      await openTab([link("codex")]);
      await click("Bağla: codex");
      await click("Bağla");
      expect(document.querySelector('.settings [role="alert"]')!.textContent).toContain("okunamadı");
      expect(readAccess(space).on).toBe(false);
    });
    it("kalıcı silmeye sürekli izin ayrıca sorulur", async () => {
      await openTab([]);
      await type(find("Kalıcı silme"), "always");
      expect(readAccess(space).all.erase).toBe("off");
      await click("İzin ver");
      expect(readAccess(space).all.erase).toBe("always");
      await click("Yalnız okusun");
      expect(readAccess(space).all).toMatchObject({ read: "always", create: "off", erase: "off" });
    });
    it("izinler bağlantı sürecine yazılır, gelen istek yanıtlanır", async () => {
      await openTab([]);
      await click("Notlara erişim");
      expect(fake.mcp.publish.mock.lastCall![0]).toMatchObject({ on: true, all: { erase: "off" } });
      fake.mcp.calls.mockResolvedValueOnce([{ id: 7, app: "codex", client: "Codex", name: "create_page", args: { title: "Gelen" } }]);
      await act(async () => fake.mcp.onCall.mock.lastCall![0]());
      expect(document.querySelector(".approval")!.textContent).toContain("Codex izin istiyor");
      await click("Onayla");
      expect(fake.mcp.answer).toHaveBeenCalledWith(7, expect.objectContaining({ content: [expect.objectContaining({ text: expect.stringContaining("Gelen") })] }));
      expect(space.livePages().map(({ title }) => title)).toEqual(["Gelen"]);
      await click("Hepsini geri al");
      await click("Hepsini geri al");
      expect(space.livePages()).toHaveLength(0);
    });
  });

  it("ilk açılış atlanınca bir şey kurulmaz ve bir daha sorulmaz", async () => {
    await open({ look: { intro: false } });
    await click("Atla");
    expect(space.livePages()).toHaveLength(0);
    expect(dialog()).toBeNull();
    expect(space.setting("welcomed")).toBe(true);
  });

  it("notları olan biri ilk açılışı görmez", async () => {
    await open({ look: { intro: false } }, [{ id: "a", title: "Eski", kind: "page", parent: null, position: "a0", trashed_at: null, created_at: 1, edited_at: 1 } as Page]);
    expect(dialog()).toBeNull();
  });

  it("açılış çizimi bir tuşla geçer", async () => {
    await open({ welcomed: true });
    expect(document.querySelector(".intro")).not.toBeNull();
    await act(async () => void dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.querySelector(".intro")).toBeNull();
  });

  it("hareket azaltılmışsa açılış çizimi hiç görünmez", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    await open({ welcomed: true });
    expect(document.querySelector(".intro")).toBeNull();
  });

  it("dil ve yerel menü yeniden açmadan değişir", async () => {
    await open();
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    await click("English");
    expect(document.documentElement.lang).toBe("en");
    expect(dialog()!.getAttribute("aria-label")).toBe("Settings");
    expect(JSON.stringify(fake.setMenu.mock.calls.at(-1))).toContain("New Page");
    await click("System");
    expect(document.documentElement.lang).toBe("tr");
    expect(JSON.stringify(fake.setMenu.mock.calls.at(-1))).toContain("Yeni Sayfa");
  });

  it("ayar araması sonuca basınca sekmesini açar, satırına gider ve denetimi seçer", async () => {
    await open();
    await click("Ayarlar");
    await type(find("Ayarlarda ara"), "imza");
    await act(async () => document.querySelector<HTMLElement>(".settings-found")!.click());
    const row = document.querySelector<HTMLElement>("[data-found]")!;
    expect(row.textContent).toContain("İmza");
    expect(row.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(row.querySelector("textarea"));
    await type(find("Ayarlarda ara"), "olmayan ayar");
    expect(dialog()!.querySelector("nav")!.textContent).toContain("Sonuç yok");
  });

  // Yüzlerce satıra tek tek basar; bilgisayar yüklüyken beş saniyeyi aşabilir.
  it("aramada çıkan her ayarın gidilecek bir satırı vardır", async () => {
    await open();
    await click("Ayarlar");
    const missed: string[] = [];
    for (const letter of ["a", "e", "i", "o", "u", "k", "s", "t"]) {
      await type(find("Ayarlarda ara"), letter);
      for (const { textContent } of [...dialog()!.querySelectorAll(".settings-found")]) {
        const button = [...dialog()!.querySelectorAll<HTMLElement>(".settings-found")].find((each) => each.textContent === textContent)!;
        await act(async () => button.click());
        if (!document.querySelector("[data-found]")) missed.push(textContent!);
      }
    }
    expect([...new Set(missed)]).toEqual([]);
  }, 20_000);

  it("ayarların her sekmesinde her denetimin adı vardır", async () => {
    await open();
    await click("Ayarlar");
    for (const tab of [...dialog()!.querySelectorAll<HTMLElement>("nav button")]) {
      await act(async () => tab.click());
      for (const element of [...dialog()!.querySelectorAll<HTMLElement>("button, input, select, textarea")]) expect(nameOf(element)?.trim(), `${tab.textContent}: ${element.outerHTML.slice(0, 120)}`).toBeTruthy();
    }
  });

  it("yeni sayfa seçilen görünüşle açılır", async () => {
    await open({ welcomed: true, look: { intro: false }, newPage: { wide: true, cover: true } });
    await click("Yeni sayfa");
    await click("Hayır");
    const [page] = space.children(null);
    expect(page!.style).toMatchObject({ wide: true });
    expect(page!.cover).toMatchObject({ seed: expect.any(Number) });
  });

  it("notların yeri: uygun olmayan klasör açıklanır, onaylanınca taşınır, hata notları yerinde bırakır", async () => {
    await open();
    await click("Ayarlar");
    await click("Depolama");
    expect(dialog()!.textContent).toContain("/notlar");
    fake.place.check.mockResolvedValueOnce({ path: "/bulut", fit: "cloud" });
    await click("Klasör seç…");
    expect(document.body.textContent).toContain("Eşitlenen klasörler");
    expect(fake.place.move).not.toHaveBeenCalled();
    await click("Klasör seç…");
    expect(document.body.textContent).toContain("/disk/Mindfern");
    await click("Vazgeç");
    expect(fake.place.move).not.toHaveBeenCalled();
    await click("Klasör seç…");
    await click("Taşı");
    expect(fake.place.move).toHaveBeenCalledWith("/disk");
    expect(document.body.textContent).toContain("Notların yeni yerinde");
    fake.place.move.mockRejectedValueOnce({ kind: "full", message: "" });
    await click("Klasör seç…");
    await click("Taşı");
    expect(document.body.textContent).toContain("boş alan yetmiyor");
  });

  it("girişte başlatma sistemin yanıtını gösterir", async () => {
    await open();
    fake.login.set.mockResolvedValueOnce("waiting");
    await click("Ayarlar");
    await click("Yazı ve sayfalar");
    await click("Bilgisayar açılınca başlat");
    expect(fake.login.set).toHaveBeenCalledWith(true);
    expect(dialog()!.textContent).toContain("macOS onayını bekliyor");
  });
});
