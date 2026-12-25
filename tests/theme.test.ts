import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { choosePaper, contrast, currentPaper, gentleText, isEvening, PAPERS, readableInk, readLook } from "../src/theme/look";

const css = readFileSync("src/theme/theme.css", "utf8");
const papers = [...css.matchAll(/\[data-mode="(\w+)"\]\[data-paper="(\w+)"\] \{([^}]*)\}/g)].map((m) => ({
  name: `${m[2]} ${m[1]}`,
  colors: Object.fromEntries([...m[3]!.matchAll(/--([\w-]+): (#\w{6});/g)].map((c) => [c[1], c[2]!])),
}));

describe("tema", () => {
  it("bütün kâğıtları içerir", () => expect(papers).toHaveLength(27));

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

describe("görünüm", () => {
  const inks = Object.fromEntries(
    ["light", "dark"].map((mode) => {
      const block = css.match(new RegExp(`\\n\\[data-mode="${mode}"\\] \\{([^}]*)\\}`))![1]!;
      return [mode, [...block.matchAll(/--ink-\w+: (#\w{6});/g)].map((m) => m[1]!)];
    }),
  );

  it("hazır mürekkepler her kâğıtta en az 5:1 okunur", () => {
    expect(inks.light).toHaveLength(7);
    expect(inks.dark).toHaveLength(7);
    for (const { name, colors } of papers) {
      const grounds = [colors.paper!, colors.raised!, colors.desk!];
      for (const ink of inks[name.split(" ")[1]!]!) {
        const adjusted = readableInk(ink, grounds);
        for (const ground of grounds) expect(contrast(adjusted, ground), `${name} ${ink}`).toBeGreaterThanOrEqual(5);
      }
      expect(contrast(gentleText(colors.text!, colors.paper!), colors.paper!)).toBeGreaterThanOrEqual(7);
    }
  });

  it("bozuk kayıt öntanımlıya döner", () => {
    const plain = readLook(null);
    expect(plain).toMatchObject({ paper: "soft", darkPaper: null, ink: null, size: "normal", motion: true });
    expect(readLook({ paper: "blueprint", ink: "#zzz", size: 3, warm: "x" })).toEqual(plain);
  });

  it("seçilen kâğıt hemen görünür", () => {
    for (const mode of ["light", "dark"] as const) {
      for (const { id } of PAPERS) {
        const look = readLook({ paper: "rose", darkPaper: "board" });
        const next = choosePaper(look, "system", mode, id);
        const shown = next.mode === "system" ? mode : (next.mode as "light" | "dark");
        expect(currentPaper({ ...look, ...next.look }, shown), `${mode} ${id}`).toBe(id);
      }
    }
  });

  it("her kâğıdın renkleri tanımlıdır", () => {
    for (const paper of PAPERS) {
      const names = papers.map((p) => p.name);
      expect(names).toContain(`${paper.id} dark`);
      if (!("dark" in paper)) expect(names).toContain(`${paper.id} light`);
    }
  });

  it("akşam 19.00'da başlar, 07.00'de biter", () => {
    const at = (hour: number) => isEvening(new Date(2026, 0, 1, hour));
    expect([18, 19, 0, 6, 7].map(at)).toEqual([false, true, true, true, false]);
  });
});

it("bir sınıfın temel kuralı yalnız bir stil dosyasındadır", () => {
  // İki ekran aynı adı kullanırsa birinin düzeni öbürünü bozar.
  const homes = new Map<string, Set<string>>();
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
  for (const file of files) {
    const css = readFileSync(`src/${file}`, "utf8");
    for (const [, name] of css.matchAll(/^\.([\w-]+) \{/gm)) homes.set(name!, (homes.get(name!) ?? new Set()).add(file));
  }
  expect(homes.size).toBeGreaterThan(200);
  expect([...homes].filter(([, files]) => files.size > 1).map(([name]) => name)).toEqual([]);
});
