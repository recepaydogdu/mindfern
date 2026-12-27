import { afterEach, describe, expect, it, vi } from "vitest";

const invoked: [string, unknown][] = [];
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {}, invoke: async (name: string, args: unknown) => void invoked.push([name, args]) }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: async () => {}, listen: async () => () => {} }));

/** Modülleri Windows'a kurulan uygulamadaki gibi yeniden yükler. */
async function load() {
  vi.resetModules();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150.0.0.0 Edg/150.0.0.0");
  return {
    ...(await import("../src/actions/actions")),
    ...(await import("../src/actions/keys")),
    ...(await import("../src/actions/modifier")),
    ...(await import("../src/actions/menu")),
    ...(await import("../src/shell/system")),
    ...(await import("../src/shell/abilities")),
    ...(await import("../src/i18n")),
    ...(await import("../src/store/backend")),
  };
}
const press = (key: string, code: string, held: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...held });
  document.body.dispatchEvent(event);
  return event;
};
afterEach(() => vi.restoreAllMocks());

describe("Windows'a kurulan uygulama", () => {
  it("kısayollar Ctrl iledir ve AltGr'nin yerini almaz", async () => {
    const { MAC, resolveShortcuts, US_KEYMAP, formatCombo, isReserved, ACTION_IDS } = await load();
    expect(MAC).toBe(false);
    const keys = resolveShortcuts(US_KEYMAP, {});
    const text = (id: keyof typeof keys) => keys[id] && formatCombo(keys[id], US_KEYMAP, "tr");
    expect([text("newPage"), text("closeTab"), text("nextTab"), text("previousTab"), text("quickNote"), text("quit")]).toEqual(["Ctrl+N", "Ctrl+W", "Ctrl+⇥", "Ctrl+Shift+⇥", "Win+Shift+N", "Ctrl+Q"]);
    for (const id of ACTION_IDS) expect(keys[id]?.alt ?? false, id).toBe(false);
    expect(isReserved({ code: "KeyG", cmd: true, ctrl: false, alt: true, shift: false }, US_KEYMAP)).toBe(true);
  });

  it("menünün tuşlarını sayfa dinler, menü Rust'a da gider", async () => {
    const { system, menuSpec, resolveShortcuts, US_KEYMAP } = await load();
    const spec = menuSpec((key) => key, resolveShortcuts(US_KEYMAP, {}), US_KEYMAP, () => true, "tr");
    await system.setMenu(spec);
    expect(invoked).toEqual([["set_menu", { menus: spec }]]);
    const ran: string[] = [];
    const stop = await system.onMenu((id) => ran.push(id));
    press("n", "KeyN", { ctrlKey: true });
    press("Tab", "Tab", { ctrlKey: true });
    // Türkçe klavyede @, AltGr+Q ile yazılır.
    expect(press("@", "KeyQ", { ctrlKey: true, altKey: true, modifierAltGraph: true }).defaultPrevented).toBe(false);
    expect(press("c", "KeyC", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(ran).toEqual(["newPage", "nextTab"]);
    stop();
    press("n", "KeyN", { ctrlKey: true });
    expect(ran).toHaveLength(2);
  });

  it("aygıt adı taşıyan sayfa da dosyaya yazılabilir", async () => {
    await load();
    const { fileName } = await import("../src/export/markdown");
    expect(["Con", "nul.x", "COM1", "Konu", "Aux: ek?"].map((name) => fileName(name, "x"))).toEqual(["_Con", "_nul.x", "_COM1", "Konu", "Aux ek"]);
  });

  it("yazılarında Mac'e özgü bir şey kalmaz", async () => {
    const { messages, translate } = await load();
    const { default: windows } = await import("../src/i18n/windows.json");
    expect(Object.keys(windows.en)).toEqual(Object.keys(windows.tr));
    const foreign = /\bMac\b|macOS|Finder|Keychain|Anahtar Zinciri|Sistem Ayarları|System Settings|Çöp Sepeti|\bTrash\b.*\bfiles\b|[⌘⌥⌃]/;
    for (const language of ["tr", "en"] as const)
      for (const key of Object.keys(messages.tr) as (keyof typeof messages.tr)[]) expect(translate(language, key), key).not.toMatch(foreign);
  });

  it("verilen yoldan dosyanın adını bulur", async () => {
    const { backend } = await load();
    expect((await backend.readPath("C:\\Users\\a\\Belgeler\\not.md")).name).toBe("not.md");
    expect((await backend.readPath("C:/Users/a/not.md")).name).toBe("not.md");
    vi.restoreAllMocks();
    vi.resetModules();
    // Mac'te ters bölü dosya adında geçebilir.
    const { backend: mac } = await import("../src/store/backend");
    expect((await mac.readPath("/Users/a/bir\\iki.md")).name).toBe("bir\\iki.md");
  });
});
