import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/theme/theme.css", "utf8");
const papers = [...css.matchAll(/\[data-mode="(\w+)"\]\[data-paper="(\w+)"\] \{([^}]*)\}/g)].map((m) => ({
  name: `${m[2]} ${m[1]}`,
  colors: Object.fromEntries([...m[3]!.matchAll(/--([\w-]+): (#\w{6});/g)].map((c) => [c[1], c[2]!])),
}));

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe("tema", () => {
  it("bütün kâğıtları içerir", () => expect(papers).toHaveLength(25));

  it.each(papers)("$name kâğıdında metin okunur (en az 4,5:1)", ({ colors }) => {
    for (const name of ["text", "text-2", "text-3", "ink"]) {
      expect(contrast(colors[name]!, colors.paper!), `${name} / paper`).toBeGreaterThanOrEqual(4.5);
    }
    for (const name of ["text", "text-2", "text-3"]) {
      expect(contrast(colors[name]!, colors.desk!), `${name} / desk`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors["on-ink"]!, colors.ink!), "on-ink / ink").toBeGreaterThanOrEqual(4.5);
  });

  it("renk değerleri yalnız tema dosyasında durur", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
      (f) => /\.(css|tsx?)$/.test(f) && f !== "theme/theme.css",
    );
    for (const file of files) {
      expect(readFileSync(`src/${file}`, "utf8"), file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    }
  });
});
