import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { samplePageOf } from "../scripts/samplePage";

describe("ilk giden sayfa", () => {
  const html = readFileSync("index.html", "utf8");
  it("dili, yüklenirken görünen yazıyı ve açılamazsa ne yapılacağını taşır", () => {
    const [tr, en] = (["tr", "en"] as const).map((language) => samplePageOf(html, language, ["assets/a.js", "assets/a.css"], ["assets/b.js"])) as [string, string];
    expect(tr).toMatch(/<html lang="tr">[\s\S]*Örnek defter açılıyor[\s\S]*id="failed"[^>]*hidden/);
    expect(en).toMatch(/<html lang="en">[\s\S]*Opening the sample notebook/);
    for (const page of [tr, en]) {
      expect(page.match(/https:\/\/app\.mindfern\.app\//g)!.length).toBeGreaterThanOrEqual(3);
      expect(page).toContain('<link rel="modulepreload" crossorigin href="/ornek/assets/a.js">');
      expect(page).toContain('id="late">["/ornek/assets/b.js"]<');
    }
  });
});

it("yalnız örnek defterin kuralı wasm'a izin verir; sitenin kuralı değişmez, örnek başka siteye bağlanamaz", () => {
  const rules = readFileSync("site/public/_headers", "utf8").split(/\n(?=\/)/).map((part) => part.split("\n").map((line) => line.trim()));
  const policies = rules.flatMap(([path, ...lines]) => lines.filter((line) => line.startsWith("Content-Security-Policy:")).map((line) => [path!, line.slice(25)] as const));
  expect(policies.filter(([, policy]) => policy.includes("wasm")).map(([path]) => path)).toEqual(["/ornek/*", "/try/*"]);
  const [ornek, english] = policies.filter(([path]) => path === "/ornek/*" || path === "/try/*").map(([, policy]) => policy);
  expect(ornek).toBe(english);
  expect(ornek).not.toMatch(/https?:|\*|script-src[^;]*(unsafe-inline|unsafe-eval'[^;]*unsafe-eval)/);
  for (const closed of ["default-src", "frame-src", "worker-src", "form-action", "base-uri", "frame-ancestors"]) expect(ornek).toContain(`${closed} 'none'`);
  expect(policies[0]).toEqual(["/*", expect.stringMatching(/script-src 'self';/)]);
});

it("örneğin parçaları kısa saklanır: aynı süre 404 yanıtına da yazılır", () => {
  const rule = /^\/ornek\/assets\/\*\n(?: .*\n?)+/m.exec(readFileSync("site/public/_headers", "utf8"))![0];
  expect(Number(/max-age=(\d+)/.exec(rule)![1])).toBeLessThanOrEqual(300);
  expect(rule).not.toContain("immutable");
});

describe("örnek kipte", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("MODE", "ornek");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("hesap, sunucu ve bilgisayar isteyen hiçbir özellik yoktur; şerit yalnız orada görünür", async () => {
    const { abilities, WEB } = await import("../src/shell/abilities");
    expect(WEB).toBe(true);
    expect(Object.entries(abilities).filter(([, on]) => on).map(([name]) => name).sort()).toEqual(["phone", "print", "sample", "spaces"]);
    // Uygulamanın içindeki pencerede yazdırma da yoktur.
    document.documentElement.dataset.app = "";
    vi.resetModules();
    expect((await import("../src/shell/abilities")).abilities.print).toBe(false);
    delete document.documentElement.dataset.app;
  });

  it("uygulamanın menüsünde olup örnekte olmayan her komutun kime gideceği sample.rs'te yazar", async () => {
    document.documentElement.dataset.app = "";
    const { ACTIONS, isOffered } = await import("../src/actions/actions");
    delete document.documentElement.dataset.app;
    const rust = readFileSync("src-tauri/src/sample.rs", "utf8");
    const listed = (name: string) => [...new RegExp(`const ${name}: [^=]+= \\[([^\\]]+)\\]`).exec(rust)![1]!.matchAll(/"(\w+)"/g)].map(([, id]) => id!);
    const absent = (Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]).filter((id) => !isOffered(id));
    // "closeWindow" örnekte de vardır, kendi penceresini kapatır.
    expect([...listed("OF_THE_APP"), ...listed("OF_THE_WINDOW")].sort()).toEqual([...absent].sort());
  });

  it("tarayıcının vermediği tuşlar uygulamanın içindeki pencerede çalışır, tarayıcıda boş kalır", async () => {
    const ids = ["newPage", "templates", "newTab", "closeTab", "nextTab", "previousTab", "closeWindow", "quickNote", "quit"] as const;
    const open = async (app: boolean, platform: string) => {
      vi.resetModules();
      vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
      document.documentElement.toggleAttribute("data-app", app);
      const { resolveShortcuts } = await import("../src/actions/actions");
      const { formatCombo, US_KEYMAP } = await import("../src/actions/keys");
      const { menuSpec } = await import("../src/actions/menu");
      const { onMenuKey, setMenuKeys } = await import("../src/shell/menuKeys");
      document.documentElement.removeAttribute("data-app");
      const keys = resolveShortcuts(US_KEYMAP, {});
      setMenuKeys(menuSpec((key) => key, keys, US_KEYMAP, () => true, "tr"));
      const ran: string[] = [];
      const stop = onMenuKey((id) => ran.push(id));
      const taken = [["n", false], ["n", true], ["t", false], ["w", false], ["w", true]] as const;
      const held = taken.map(([key, shiftKey]) => {
        const event = new KeyboardEvent("keydown", { key, code: `Key${key.toUpperCase()}`, shiftKey, [platform === "Win32" ? "ctrlKey" : "metaKey"]: true, bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      });
      stop();
      vi.restoreAllMocks();
      return { text: ids.map((id) => (keys[id] ? formatCombo(keys[id], US_KEYMAP, "tr") : null)), ran, held };
    };
    const ran = ["newPage", "templates", "newTab", "closeTab", "closeWindow"];
    // Tuşu sayfa alınca Mac'in menüsüne gitmez; komut iki kez çalışmaz.
    const held = ran.map(() => true);
    expect(await open(true, "Win32")).toEqual({ text: ["Ctrl+N", "Ctrl+Shift+N", "Ctrl+T", "Ctrl+W", "Ctrl+⇥", "Ctrl+Shift+⇥", "Ctrl+Shift+W", null, null], ran, held });
    expect(await open(true, "MacIntel")).toEqual({ text: ["⌘N", "⇧⌘N", "⌘T", "⌘W", "⌃⇥", "⌃⇧⇥", "⇧⌘W", null, null], ran, held });
    for (const platform of ["Win32", "MacIntel"]) expect(await open(false, platform)).toEqual({ text: ids.map(() => null), ran: [], held: ran.map(() => false) });
  });

  it("kabuğun önce aldığı tuşu menü bir daha çalıştırmaz", async () => {
    vi.resetModules();
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    const { onMenuKey, setMenuKeys } = await import("../src/shell/menuKeys");
    const first = (event: Event) => event.preventDefault();
    addEventListener("keydown", first, true);
    const run = vi.fn();
    const stop = onMenuKey(run);
    setMenuKeys([{ title: "", items: [{ type: "command", id: "nextTab", enabled: true, shortcut: { key: "tab", code: "Tab", cmd: false, ctrl: true, alt: false, shift: false } }] }] as never);
    const press = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", ctrlKey: true, metaKey: false, bubbles: true, cancelable: true }));
    press();
    expect(run).not.toHaveBeenCalled();
    removeEventListener("keydown", first, true);
    press();
    stop();
    vi.restoreAllMocks();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("pencereyi kapatma tuşu yalnız uygulamanın içindeki örneği kapatır", async () => {
    const closeSample = vi.fn();
    let app = true;
    // Örneğin deposu sınamada web'inkidir; kilit ister, jsdom'da yoktur.
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request: async () => {}, query: async () => ({}) } });
    vi.doMock("../src/sample/tryOut", async (real) => ({ ...(await real<object>()), closeSample, inApp: () => app }));
    const { system } = await import("../src/shell/system.web");
    vi.doUnmock("../src/sample/tryOut");
    await system.hideWindow();
    expect(closeSample).toHaveBeenCalledTimes(1);
    app = false;
    await system.hideWindow();
    expect(closeSample).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, "locks");
  });

  it("ince kaydırma çubuğu yalnız Windows'ta, uygulamanın içindeki pencerede gelir", async () => {
    const thin = async (app: boolean, system: string) => {
      vi.resetModules();
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(`Mozilla/5.0 (${system}) Chrome/150.0.0.0`);
      document.documentElement.toggleAttribute("data-app", app);
      const { THIN_SCROLL, WINDOWS } = await import("../src/shell/abilities");
      document.documentElement.removeAttribute("data-app");
      vi.restoreAllMocks();
      // Örnek, yazılarında ve tuşlarında yine tarayıcıdaki gibidir.
      expect(WINDOWS).toBe(false);
      return THIN_SCROLL;
    };
    expect(await thin(true, "Windows NT 10.0; Win64; x64")).toBe(true);
    expect(await thin(false, "Windows NT 10.0; Win64; x64")).toBe(false);
    expect(await thin(true, "Macintosh; Intel Mac OS X 10_15_7")).toBe(false);
  });

  it("değişen yazılar iki dilde de vardır", async () => {
    const { default: sample } = await import("../src/i18n/sample.json");
    const { messages, translate } = await import("../src/i18n");
    expect(Object.keys(sample.tr)).toEqual(Object.keys(sample.en));
    for (const key of Object.keys(sample.tr)) expect(messages.tr).toHaveProperty([key]);
    expect(translate("tr", "embed.offline")).toBe("Örnek defterde açılmaz");
  });
});

it("asıl uygulamada şerit yoktur, örnek deftere giden satır vardır", async () => {
  vi.resetModules();
  const { abilities } = await import("../src/shell/abilities");
  expect([abilities.sample, abilities.tryOut, abilities.keeps, abilities.outside, abilities.spaces, abilities.spacesEdit]).toEqual([false, true, true, true, true, true]);
});
