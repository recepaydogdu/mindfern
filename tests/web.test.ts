import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readZip } from "../src/import/zip";
import { zipOf } from "../src/store/zip";

/** Modülleri web kipinde ve seçilen bilgisayarda yeniden yükler. */
async function load(platform: string) {
  vi.resetModules();
  vi.stubEnv("MODE", "web");
  vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  return {
    ...(await import("../src/actions/actions")),
    ...(await import("../src/actions/keys")),
    ...(await import("../src/actions/modifier")),
    ...(await import("../src/actions/menu")),
    ...(await import("../src/shell/system.web")),
    ...(await import("../src/shell/abilities")),
    ...(await import("../src/store/saver")),
    web: await import("../src/store/backend.web"),
    i18n: await import("../src/i18n"),
  };
}
const press = (key: string, code: string, held: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...held });
  document.body.dispatchEvent(event);
  return event;
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("web sürümünün tuşları", () => {
  it("Windows'ta Ctrl, Mac'te ⌘ asıl tuştur", async () => {
    const windows = await load("Win32");
    const ctrl = new KeyboardEvent("keydown", { ctrlKey: true });
    const cmd = new KeyboardEvent("keydown", { metaKey: true });
    expect([windows.mainKey(ctrl), windows.mainKey(cmd), windows.keyText("⇧⌘X"), windows.keyText("⌘⏎")]).toEqual([true, false, "Ctrl+Shift+X", "Ctrl+⏎"]);
    // AltGr ile @ yazarken kısayol çalışmasın.
    expect(windows.commandKey(new KeyboardEvent("keydown", { ctrlKey: true, altKey: true, modifierAltGraph: true }))).toBe(false);
    const mac = await load("MacIntel");
    expect([mac.mainKey(ctrl), mac.mainKey(cmd), mac.keyText("⇧⌘X")]).toEqual([false, true, "⇧⌘X"]);
  });

  it("tarayıcının vermediği tuşları önermez, olmayan komutu listelemez", async () => {
    const { resolveShortcuts, US_KEYMAP, ACTION_IDS } = await load("Win32");
    const keys = resolveShortcuts(US_KEYMAP, {});
    for (const id of ["newPage", "newTab", "closeTab", "templates", "nextTab"] as const) expect(keys[id], id).toBeNull();
    expect(keys.today).toMatchObject({ code: "KeyD", cmd: true });
    for (const id of ["quit", "updates", "quickNote", "assistant", "search", "import", "zoomIn"]) expect(ACTION_IDS, id).not.toContain(id);
  });

  it("menüdeki kısayolu sayfa dinler; önce harfe, sonra tuşun yerine bakar", async () => {
    const { system, menuSpec, resolveShortcuts, US_KEYMAP } = await load("Win32");
    const spec = menuSpec((key) => key, resolveShortcuts(US_KEYMAP, {}), US_KEYMAP, (id) => id !== "back", "tr");
    expect(JSON.stringify(spec)).not.toMatch(/"native"|"quit"|"search"/);
    await system.setMenu(spec);
    const ran: string[] = [];
    const stop = await system.onMenu((id) => ran.push(id));
    expect(press("d", "KeyD", { ctrlKey: true }).defaultPrevented).toBe(true);
    // Türkçe klavyede virgül başka yerdedir.
    press(",", "Backslash", { ctrlKey: true });
    press("B", "KeyB", { ctrlKey: true, shiftKey: true });
    expect(ran).toEqual(["today", "settings", "newBoard"]);
    // Kapalı komutun tuşu tarayıcıya da gitmez; bizde olmayan tuş gider.
    expect(press("[", "BracketLeft", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press("c", "KeyC", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press("d", "KeyD").defaultPrevented).toBe(false);
    expect(ran).toHaveLength(3);
    stop();
    press("d", "KeyD", { ctrlKey: true });
    expect(ran).toHaveLength(3);
  });
});

describe("web sürümünün kaydı", () => {
  let answer: () => Promise<Response>;
  const sent: RequestInit[] = [];
  beforeEach(() => {
    sent.length = 0;
    answer = async () => Response.json(null);
  });
  const start = async () => {
    const kit = await load("MacIntel");
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => (sent.push(init), answer()));
    return kit;
  };
  const op = (text: string) => ({ op: "content" as const, id: "a", content: text, text: "", links: [], tasks: [] });

  it("küçük kaydı sayfa kapanırken de tamamlatır, büyüğünü kaybolabilir sayar", async () => {
    const { web } = await start();
    const small = web.backend.apply([op("ş")]);
    expect([sent[0]!.keepalive, web.wouldLose(), web.isSaving()]).toEqual([true, false, true]);
    const large = web.backend.apply([op("ş".repeat(31_000))]);
    expect([sent[1]!.keepalive, web.wouldLose()]).toEqual([false, true]);
    await Promise.all([small, large]);
    expect([web.wouldLose(), web.isSaving()]).toEqual([false, false]);
  });

  it("sunucuya ulaşamazsa kaybolabilir der, reddedilen değişiklikte demez", async () => {
    const { web } = await start();
    answer = () => Promise.reject(new TypeError("bağlantı yok"));
    await expect(web.backend.apply([op("x")])).rejects.toThrow();
    expect(web.wouldLose()).toBe(true);
    answer = async () => Response.json({ kind: "invalid", message: "" }, { status: 422 });
    await expect(web.backend.apply([op("x")])).rejects.toMatchObject({ kind: "invalid" });
    expect(web.wouldLose()).toBe(false);
  });

  it("web'de olmayan işi sessizce yapmış gibi davranmaz", async () => {
    const { web, system } = await start();
    await expect(web.backend.addFile(new File([], "a"))).rejects.toMatchObject({ kind: "other" });
    await expect(system.openUrl("javascript:alert(1)")).rejects.toMatchObject({ kind: "invalid" });
  });

  it("yazmaya ara verilince 3 saniye bekler", async () => {
    const { SAVE_DELAY, SAVE_LIMIT, i18n } = await start();
    expect([SAVE_DELAY, SAVE_LIMIT]).toEqual([3000, 20_000]);
    expect(i18n.translate("tr", "home.new.body")).not.toContain("bu bilgisayarda");
    // Web'de asistan yoktur; ayarların başlığı da ondan söz etmez.
    expect([i18n.translate("tr", "settings.links"), i18n.messages.tr["settings.links"]]).toEqual(["Bağlantılar", "Asistan ve bağlantılar"]);
  });

  it("web'e özel yazıların anahtarları iki dilde de vardır", async () => {
    const { default: web } = await import("../src/i18n/web.json");
    const { messages } = await import("../src/i18n");
    expect(Object.keys(web.en)).toEqual(Object.keys(web.tr));
    for (const key of Object.keys(web.tr)) expect(messages.tr, key).toHaveProperty([key]);
  });
});

it("zip yazar", async () => {
  const bytes = new TextEncoder().encode("ışık");
  const blob = zipOf([{ path: "[Content_Types].xml", bytes }, { path: "klasör/ğ.txt", bytes: new Uint8Array(0) }]);
  const found = await readZip(blob);
  expect(found.map(({ path }) => path)).toEqual(["[Content_Types].xml", "klasör/ğ.txt"]);
  expect([...(await found[0]!.read())]).toEqual([...bytes]);
});
