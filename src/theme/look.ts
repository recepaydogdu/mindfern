import type { Mode } from "./mode";

/** Uygulamanın görünümleri; ilki ilk açılışta gelir. */
export const STYLES = ["herbarium", "canopy", "airy"] as const;
export type Style = (typeof STYLES)[number];

/** Renk takımları, ayarlardaki sırasıyla. Tahtalar dışında her birinin açığı ve koyusu vardır. Yenisi hep sona eklenir: sayfa kâğıtlarının sırası buradan çıkar. */
export const PAPERS = ["fern", "birch", "moss", "lake", "clay", "berry", "blueboard", "chalkboard", "work", "study", "personal"] as const;
export type PaperId = (typeof PAPERS)[number];
/** Tahtaların açığı yoktur; açık temada da koyu dururlar. */
export const isBoard = (paper: PaperId) => paper === "blueboard" || paper === "chalkboard";

export const INKS = ["petrol", "navy", "forest", "wine", "plum", "tobacco", "graphite"] as const;
export type InkId = (typeof INKS)[number];

/** Her seçeneğin ilki öntanımlıdır. */
export const CHOICES = {
  size: ["normal", "small", "large", "huge"],
  spacing: ["normal", "tight", "loose"],
  width: ["normal", "narrow", "wide"],
  font: ["app", "system", "book", "round", "hand"],
  lines: ["plain", "ruled", "grid", "dots", "graph"],
  texture: ["smooth", "rough", "fibre"],
  warm: ["off", "evening", "always"],
} as const;
export type Choices = { [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };

export interface Look extends Choices {
  style: Style;
  /** Açık temanın renkleri. */
  paper: PaperId;
  /** Koyu temada başka bir takım; yoksa aynı takımın koyusu. */
  darkPaper: PaperId | null;
  /** Hazır mürekkep, `#rrggbb` biçiminde kendi rengin veya takımın kendi rengi. */
  ink: InkId | `#${string}` | null;
  compact: boolean;
  plain: boolean;
  gentle: boolean;
  motion: boolean;
  /** Uygulama açılırken logonun çizilmesi. */
  intro: boolean;
  /** Ana sayfadaki bitki: Gölgelik'te filiz, öbürlerinde yılın eğreltisi. */
  buddy: boolean;
}

const isColor = (value: unknown): value is `#${string}` => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const paperOf = (id: unknown) => PAPERS.find((paper) => paper === id);

export function readLook(value: unknown): Look {
  const saved = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
  const choices = Object.fromEntries(
    Object.entries(CHOICES).map(([key, options]) => [
      key,
      (options as readonly unknown[]).includes(saved[key]) ? saved[key] : options[0],
    ]),
  ) as unknown as Choices;
  return {
    ...choices,
    style: STYLES.find((style) => style === saved.style) ?? STYLES[0],
    paper: paperOf(saved.paper) ?? PAPERS[0],
    darkPaper: paperOf(saved.darkPaper) ?? null,
    ink: INKS.find((ink) => ink === saved.ink) ?? (isColor(saved.ink) ? saved.ink : null),
    compact: saved.compact === true,
    plain: saved.plain === true,
    gentle: saved.gentle === true,
    motion: saved.motion !== false,
    intro: saved.intro !== false,
    buddy: saved.buddy !== false,
  };
}

export const currentPaper = (look: Look, mode: Mode): PaperId =>
  mode === "dark" ? (look.darkPaper ?? look.paper) : look.paper;

/** Seçilen renkler ekranda hemen görünür: koyudayken ayrı bir koyu takım varsa o bırakılır. */
export const choosePaper = (look: Look, now: Mode, id: PaperId): Partial<Look> => ({ paper: id, darkPaper: now === "dark" ? null : look.darkPaper });

type Rgb = [number, number, number];
const parse = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const format = (color: Rgb) => `#${color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: Rgb, b: Rgb, by: number) => a.map((c, i) => c + (b[i]! - c) * by) as Rgb;

function luminance(color: Rgb) {
  const [r, g, b] = color.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(parse(a)), luminance(parse(b))].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Rengi, verilen zeminlerin hepsinde en az 5:1 okunana kadar koyulaştırır veya açar. */
export function readableInk(ink: string, grounds: string[]): string {
  const worst = (color: string) => Math.min(...grounds.map((ground) => contrast(color, ground)));
  const dark = luminance(parse(grounds[0]!)) < 0.18;
  const end: Rgb = dark ? [255, 255, 255] : [0, 0, 0];
  for (let by = 0; by <= 1; by += 0.04) {
    const color = format(mix(parse(ink), end, by));
    if (worst(color) >= 5) return color;
  }
  return format(end);
}

/** Yazıyı kâğıda yaklaştırır ama okunurluğu 7:1 altına düşürmez. */
export function gentleText(text: string, paper: string): string {
  for (let by = 0.24; by > 0; by -= 0.04) {
    const color = format(mix(parse(text), parse(paper), by));
    if (contrast(color, paper) >= 7) return color;
  }
  return text;
}

/** Kendi kâğıdı olan sayfanın öğesine yazılacaklar; yoksa sayfa uygulamanın kâğıdında kalır. */
export function pagePaper({ paper, lines }: { paper?: PaperId | "night"; lines?: Choices["lines"] }, look: Look, mode: Mode) {
  if (!paper && !lines) return {};
  const colors = paper === "night" ? "fern" : (paper ?? currentPaper(look, mode));
  return {
    "data-paper": colors,
    "data-mode": paper === "night" || isBoard(colors) ? "dark" : mode,
    "data-lines": look.plain ? "plain" : (lines ?? look.lines),
  };
}

/** Seçilen görünümü sayfanın köküne yazar. */
export function applyLook(root: HTMLElement, look: Look, mode: Mode) {
  const paper = currentPaper(look, mode);
  Object.assign(root.dataset, {
    mode: isBoard(paper) ? "dark" : mode,
    style: look.style,
    paper,
    lines: look.plain ? "plain" : look.lines,
    texture: look.plain ? "smooth" : look.texture,
    size: look.size,
    spacing: look.spacing,
    width: look.width,
    pageFont: look.font,
    motion: look.motion ? "on" : "off",
  });
  root.toggleAttribute("data-compact", look.compact);
  root.toggleAttribute("data-plain", look.plain);

  for (const name of ["--ink", "--on-ink", "--text"]) root.style.removeProperty(name);
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const ground = read("--paper");
  if (!isColor(ground)) return;
  if (look.ink) {
    const chosen = look.ink.startsWith("#") ? look.ink : read(`--ink-${look.ink}`);
    const ink = readableInk(chosen, [ground, read("--raised"), read("--desk")]);
    const over = [read("--raised"), read("--desk")].sort((a, b) => contrast(b, ink) - contrast(a, ink))[0]!;
    root.style.setProperty("--ink", ink);
    root.style.setProperty("--on-ink", over);
  }
  if (look.gentle) root.style.setProperty("--text", gentleText(read("--text"), ground));
}

/** Akşam ışığı 19.00 ile 07.00 arasında yanar. */
export const isEvening = (time: Date) => time.getHours() >= 19 || time.getHours() < 7;
