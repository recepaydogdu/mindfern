import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages, pickLanguage } from "../src/i18n";
import { Commands } from "../src/commands";
import { Recovery } from "../src/shell/Recovery";
import { Shell } from "../src/shell/Shell";
import { Workspace } from "../src/store/workspace";

const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

describe("uygulama", () => {
  it("pencere ölçüleri ve kimliği doğru", () => {
    expect(config.identifier).toBe("app.mindfern.desktop");
    expect(config.app.windows[0]).toMatchObject({ width: 1280, height: 820, minWidth: 720, minHeight: 480 });
    expect(config.bundle.macOS.minimumSystemVersion).toBe("14.0");
  });

  it("dağıtılan sürüm mikrofonu sorabilir", () => {
    // Bu izin imzada yoksa macOS pencereyi hiç göstermeden reddeder.
    const { signingIdentity, entitlements } = config.bundle.macOS;
    expect(signingIdentity).toBeTruthy();
    expect(readFileSync(`src-tauri/${entitlements}`, "utf8")).toMatch(/device\.audio-input<\/key>\s*<true\/>/);
    expect(readFileSync("src-tauri/Info.plist", "utf8")).toContain("NSMicrophoneUsageDescription");
  });

  it("Türkçe ve İngilizce aynı metinleri içerir", () => {
    expect(Object.keys(messages.en).sort()).toEqual(Object.keys(messages.tr).sort());
  });

  it("dili sistem tercihinden seçer", () => {
    expect(pickLanguage(["tr-TR"])).toBe("tr");
    expect(pickLanguage(["de-DE", "tr"])).toBe("tr");
    expect(pickLanguage(["ja"])).toBe("en");
  });

  it("ilk ekran seçilen dilde çizilir", () => {
    const space = new Workspace({ pages: [], settings: { welcomed: true, look: { intro: false } } }, { apply: async () => {}, content: async () => null });
    const shell = { space, commands: new Commands(space) };
    expect(renderToStaticMarkup(<Shell language="tr" {...shell} />)).toContain("Henüz sayfa yok");
    expect(renderToStaticMarkup(<Shell language="en" {...shell} />)).toContain("No pages yet");
  });

  it("hiçbir metin boş değil ve yer tutucular iki dilde aynı", () => {
    const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [key, text] of Object.entries(messages.tr)) {
      const other = messages.en[key as keyof typeof messages.en];
      expect(text && other, key).toBeTruthy();
      expect(holes(other), key).toEqual(holes(text));
    }
  });

  it("boş başlama yalnız veri okunamadığında önerilir", () => {
    const draw = (kind: "corrupt" | "tooNew" | "other") =>
      renderToStaticMarkup(<Recovery language="tr" kind={kind} onRetry={() => {}} onStartFresh={() => {}} />);
    expect(draw("corrupt")).toContain("boş başla");
    expect(draw("tooNew")).not.toContain("boş başla");
    expect(draw("other")).not.toContain("boş başla");
  });
});
