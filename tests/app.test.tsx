import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { messages, pickLanguage } from "../src/i18n";
import { Shell } from "../src/shell/Shell";

const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));

describe("uygulama", () => {
  it("pencere ölçüleri ve kimliği doğru", () => {
    expect(config.identifier).toBe("app.mindfern.desktop");
    expect(config.app.windows[0]).toMatchObject({ width: 1280, height: 820, minWidth: 720, minHeight: 480 });
    expect(config.bundle.macOS.minimumSystemVersion).toBe("14.0");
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
    expect(renderToStaticMarkup(<Shell language="tr" />)).toContain("Henüz sayfa yok");
    expect(renderToStaticMarkup(<Shell language="en" />)).toContain("No pages yet");
  });
});
