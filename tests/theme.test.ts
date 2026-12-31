import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { choosePaper, contrast, currentPaper, gentleText, isBoard, isEvening, PAPERS, readableInk, readLook } from "../src/theme/look";

const css = readFileSync("src/theme/theme.css", "utf8");
const papers = [...css.matchAll(/\[data-mode="(\w+)"\]\[data-paper="(\w+)"\] \{([^}]*)\}/g)].map((m) => ({
  name: `${m[2]} ${m[1]}`,
  colors: Object.fromEntries([...m[3]!.matchAll(/--([\w-]+): (#\w{6});/g)].map((c) => [c[1], c[2]!])),
  /** Kenar çubuğundaki soluk yazının kendi payı. */
  dim: /--side-dim: (\d+)%/.test(m[3]!) ? Number(m[3]!.match(/--side-dim: (\d+)%/)![1]) / 100 : undefined,
}));
/** Yıkamaların payı theme.css'ten okunur. */
const SHARE = (name: string) => Number(css.match(new RegExp(`--${name}: color-mix\\(in srgb, var\\(--\\w+\\) (\\d+)%`))![1]) / 100;

describe("tema", () => {
  it("her renk takımının açığı ve koyusu vardır; tahtalar hep koyudur", () => expect(papers.map((p) => p.name).sort()).toEqual(PAPERS.flatMap((id) => (isBoard(id) ? [`${id} dark`] : [`${id} dark`, `${id} light`])).sort()));

  it.each(papers)("$name kâğıdında metin okunur (en az 4,5:1)", ({ colors }) => {
    for (const name of ["text", "text-2", "text-3", "ink"]) {
      expect(contrast(colors[name]!, colors.paper!), `${name} / paper`).toBeGreaterThanOrEqual(4.5);
    }
    for (const name of ["text", "text-2", "text-3"]) {
      expect(contrast(colors[name]!, colors.desk!), `${name} / desk`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors["on-ink"]!, colors.ink!), "on-ink / ink").toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors["on-field"]!, colors.field!), "on-field / field").toBeGreaterThanOrEqual(4.5);
  });

  it.each(papers)("$name: Gölgelik'in kenar çubuğu okunur", ({ colors, dim }) => {
    const text = css.match(/--on-side: (#\w{6});/)![1]!;
    // Kenar çubuğundaki soluk yazı ve üstüne gelinen satır theme.css'teki karışımlardır.
    expect(contrast(over(text, colors.side!, dim ?? 0.8), over(text, colors.side!, SHARE("wash-strong")))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(papers.filter(({ name }) => /^(work|study|personal) /.test(name)))("$name: alanın kendi kenar çubuğu ve kutuları okunur", ({ colors, dim }) => {
    const [text, side] = [colors["on-side"]!, colors.side!];
    // Paylar areas.css'teki karışımlardır: soluk yazı durduğu yüzeyde, adı üstüne gelinen satırda.
    const areas = readFileSync("src/theme/areas.css", "utf8");
    expect(areas).toContain("--text-3: color-mix(in srgb, var(--on-side) var(--side-dim, 86%), var(--side))");
    expect(areas).toContain("--wash-strong: color-mix(in srgb, var(--on-side) 11%, transparent)");
    expect(contrast(over(text, side, dim ?? 0.86), over(text, side, 0.11)), "soluk yazı").toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.ink!, colors.paper!), "açık satır").toBeGreaterThanOrEqual(4.5);
    for (const ground of ["paper", "raised"]) {
      expect(contrast(colors.late!, colors[ground]!), `late / ${ground}`).toBeGreaterThanOrEqual(4.5);
      for (const mark of ["edge", "done"]) expect(contrast(colors[mark]!, colors[ground]!), `${mark} / ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  const tagsOf = (mode: string) => {
    const block = css.match(new RegExp(`\\n\\[data-mode="${mode}"\\] \\{([^}]*)\\}`))![1]!;
    return Object.fromEntries([...block.matchAll(/--(tag-\w+(?:-fill)?): (#\w{6});/g)].map((m) => [m[1]!, m[2]!]));
  };
  /** Aranan sözün ve o an bulunanın rengi ile payı. */
  const marksOf = (mode: string) => {
    const block = css.match(new RegExp(`\\n\\[data-mode="${mode}"\\] \\{([^}]*)\\}`))![1]!;
    const marks = [...block.matchAll(/--marker(?:-now)?: (#\w{6})(\w\w);/g)].map((m) => [m[1]!, Number.parseInt(m[2]!, 16) / 255] as const);
    expect(marks).toHaveLength(2);
    return marks;
  };
  /** `top` renginin `by` kadarı `under` üstüne sürülür. */
  const over = (top: string, under: string, by: number) => {
    const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return `#${parts(top).map((value, i) => Math.round(value * by + parts(under)[i]! * (1 - by)).toString(16).padStart(2, "0")).join("")}`;
  };

  it("etiket, uyarı ve vurgu üstündeki yazı her zeminde en az 4,5:1 okunur", () => {
    const low: string[] = [];
    const check = (name: string, front: string, back: string) => {
      const ratio = contrast(front, back);
      if (ratio < 4.5) low.push(`${name} ${ratio.toFixed(2)}`);
    };
    for (const { name, colors } of papers) {
      const tags: Record<string, string> = { ...tagsOf(name.split(" ")[1]!), ...(Object.fromEntries(Object.entries(colors).filter(([key]) => key.startsWith("tag-"))) as Record<string, string>) };
      const names = Object.keys(tags).filter((tag) => !tag.endsWith("-fill"));
      expect(names).toHaveLength(9);
      for (const ground of ["paper", "raised"]) {
        const back = colors[ground]!;
        for (const text of ["text", "text-2", "text-3", "ink"]) check(`${name} ${text} / ${ground}`, colors[text]!, back);
        for (const text of ["text", "text-2", "text-3"]) check(`${name} ${text} / ${ground} yıkama`, colors[text]!, over(colors.text!, back, SHARE("wash-strong")));
        for (const tag of names) {
          check(`${name} ${tag} / ${ground}`, tags[tag]!, back);
          // Etiketin yazısı ve zemini database.css'teki karışımlardır; renkli satırın zemini editor.css'teki.
          check(`${name} ${tag} etiketi / ${ground}`, over(tags[tag]!, colors.text!, 0.45), over(tags[tag]!, back, 0.17));
          check(`${name} ${tag} kendi zemininde / ${ground}`, tags[tag]!, over(tags[`${tag}-fill`]!, back, 0.24));
          check(`${name} ${tag} zemini / ${ground}`, colors.text!, over(tags[`${tag}-fill`]!, back, 0.24));
        }
        check(`${name} vurgu / ${ground}`, colors.text!, over(tags["tag-amber-fill"]!, back, 0.38));
      }
      for (const tag of names) check(`${name} ${tag} düğmesi`, colors["on-ink"]!, tags[tag]!);
      for (const [mark, by] of marksOf(name.split(" ")[1]!)) for (const ground of ["paper", "raised"]) check(`${name} işaretleme / ${ground}`, colors.text!, over(mark, colors[ground]!, by));
      for (const text of ["text", "text-2", "text-3"]) check(`${name} ${text} / masa yıkama`, colors[text]!, over(colors.text!, colors.desk!, SHARE("wash-strong")));
    }
    expect(low).toEqual([]);
  });

  it("Ferah'ın yumuşak zeminlerinde yazı ve her mürekkep en az 4,5:1 okunur", () => {
    const part = (name: string) => Number(css.match(new RegExp(`--${name}: color-mix\\(in srgb, var\\(--soft\\) (\\d+)%`))![1]) / 100;
    const low: string[] = [];
    for (const { name, colors } of papers) {
      const block = css.match(new RegExp(`\\n\\[data-mode="${name.split(" ")[1]}"\\] \\{([^}]*)\\}`))![1]!;
      const chosen = [...block.matchAll(/--ink-\w+: (#\w{6});/g)].map((m) => readableInk(m[1]!, [colors.paper!, colors.raised!, colors.desk!]));
      const soft = isBoard(name.split(" ")[0] as (typeof PAPERS)[number]) ? over(colors.text!, colors.raised!, 0.25) : colors.field!;
      const ground = over(soft, colors.desk!, part("ground"));
      const pairs: [string, string[], string][] = [
        ["zemin", [colors["text-2"]!, colors["text-3"]!, colors.ink!, ...chosen], ground],
        ["arama kutusu", [colors["text-2"]!, colors["text-3"]!], over(colors.text!, ground, SHARE("wash"))],
        ["açık satır", [colors.ink!, ...chosen], over(soft, colors.desk!, part("here-side"))],
        ["yumuşak yüzey", [colors.text!, colors["text-2"]!, colors.ink!, ...chosen], over(soft, colors.paper!, part("here"))],
      ];
      for (const [where, fronts, back] of pairs) for (const front of fronts) if (contrast(front, back) < 4.5) low.push(`${name} ${where} ${front} ${contrast(front, back).toFixed(2)}`);
    }
    expect(low).toEqual([]);
  });

  it("stil dosyalarında tanımsız değişken kullanılmaz", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.(css|tsx?)$/.test(f));
    const all = files.map((f) => readFileSync(`src/${f}`, "utf8")).join("\n");
    const known = new Set([...all.matchAll(/["'\s;{(](--[\w-]+)["']?\]?\s*:/g), ...all.matchAll(/["'`](--[\w-]+)["'`]/g)].map((m) => m[1]!));
    const missing = [...all.matchAll(/var\((--[a-z][\w-]*)\)/g)].map((m) => m[1]!).filter((name) => !known.has(name));
    expect([...new Set(missing)]).toEqual([]);
  });

  it("renk değerleri yalnız tema dosyasında durur (maskotların kumaş renkleri kendi dosyasında)", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
      (f) => /\.(css|tsx?)$/.test(f) && !["theme/theme.css", "mascot/wear.css"].includes(f.replaceAll("\\", "/")),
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
    expect(plain).toMatchObject({ style: "herbarium", paper: "fern", darkPaper: null, ink: null, size: "normal", motion: true });
    expect(readLook({ style: "x", paper: "blueprint", lines: "paper", ink: "#zzz", size: 3, warm: "x" })).toEqual(plain);
  });

  it("seçilen renkler hemen görünür", () => {
    const look = readLook({ paper: "clay", darkPaper: "lake" });
    for (const mode of ["light", "dark"] as const) {
      for (const id of PAPERS) expect(currentPaper({ ...look, ...choosePaper(look, mode, id) }, mode), `${mode} ${id}`).toBe(id);
    }
    expect(choosePaper(look, "light", "moss").darkPaper).toBe("lake");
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
