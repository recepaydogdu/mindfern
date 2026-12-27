import { ownColor } from "../../export/office/parts";
import { TAG_COLORS, type TagColor } from "../../store/look";
import { BadZip, Budget, decodeText, readZip, type Source } from "../zip";

export const PIXEL = 9525;

interface Rel {
  /** Türünün son parçası: "image", "hyperlink", "slide". */
  type: string;
  /** Paketin içindeki yeri ya da dışarıdaysa adresi. */
  target: string;
  external: boolean;
}
export type Rels = ReadonlyMap<string, Rel>;

/** .docx, .xlsx ya da .pptx paketi. */
export class Pack {
  /** Belge ağaca çevrilince büyür; yazısının toplamı ayrıca sınırlıdır. */
  private readonly budget = new Budget();

  private constructor(
    private readonly source: Source,
    private readonly parts: ReadonlyMap<string, Source>,
  ) {}

  static async open(source: Source): Promise<Pack> {
    const parts = await readZip(new Blob([await source.read()]), source.budget);
    return new Pack(source, new Map(parts.map((part) => [part.path.toLowerCase(), part])));
  }

  /** Bir ek. Yerine dosyanın adı da girer; iki belgenin `image1.png`'si karışmasın. */
  part(path: string): Source | undefined {
    const part = this.parts.get(path.toLowerCase());
    return part && { ...part, path: `${this.source.path}/${part.path}` };
  }

  async xml(path: string): Promise<Element | undefined> {
    const part = this.parts.get(path.toLowerCase());
    if (!part) return undefined;
    this.budget.text(part.size);
    return parseXml(decodeText(await part.read()));
  }

  async rels(path: string): Promise<Rels> {
    const cut = path.lastIndexOf("/") + 1;
    const root = await this.xml(`${path.slice(0, cut)}_rels/${path.slice(cut)}.rels`);
    return new Map(
      [...kids(root)].map((rel) => {
        const external = rel.getAttribute("TargetMode") === "External";
        const target = rel.getAttribute("Target") ?? "";
        return [rel.getAttribute("Id") ?? "", { type: (rel.getAttribute("Type") ?? "").split("/").at(-1)!, target: external ? target : resolve(path.slice(0, cut), target), external }];
      }),
    );
  }

  /** Paketin asıl parçası; kök etiketi beklenen değilse dosya başka bir şeydir. */
  async main(root: string): Promise<{ path: string; root: Element; rels: Rels }> {
    const path = [...(await this.rels("")).values()].find(({ type }) => type === "officeDocument")?.target ?? "";
    const found = await this.xml(path);
    if (found?.localName !== root) throw new BadZip();
    return { path, root: found, rels: await this.rels(path) };
  }
}

function resolve(folder: string, target: string): string {
  const parts: string[] = [];
  for (const part of (target.startsWith("/") ? target : folder + target).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const path = parts.join("/");
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function parseXml(text: string): Element {
  // Office belge türü tanımı yazmaz; iç içe varlıklarla belleği dolduran dosya hiç çözülmez.
  if (/<!DOCTYPE/i.test(text)) throw new BadZip();
  const parsed = new DOMParser().parseFromString(text, "application/xml");
  // WebKit hatayı belgenin içine yazar.
  if (!parsed.documentElement || parsed.getElementsByTagName("parsererror").length) throw new BadZip();
  return parsed.documentElement;
}

/** Tanınmayan uzantıların seçeneği; bunlarda yedek resim kullanılır. */
const STRANGE = /\b(cx\d*|am3d|aink)\b/;

/** Alt öğeler. Aynı şeyin yeni ve eski yazılışı birlikteyse yalnız biri verilir. */
export function* kids(parent: Element | undefined): Generator<Element> {
  for (let child = parent?.firstElementChild ?? null; child; child = child.nextElementSibling) {
    if (child.localName !== "AlternateContent") yield child;
    else {
      const choice = kid(child, "Choice");
      yield* kids(choice && !STRANGE.test(choice.getAttribute("Requires") ?? "") ? choice : (kid(child, "Fallback") ?? undefined));
    }
  }
}

/** Adım adım inerek ilk eşleşen alt öğe. */
export function kid(parent: Element | undefined, ...path: string[]): Element | undefined {
  let now = parent;
  for (const name of path) {
    let found: Element | undefined;
    for (const child of kids(now)) {
      if (child.localName === name) {
        found = child;
        break;
      }
    }
    now = found;
  }
  return now;
}

/** İçinde herhangi bir derinlikte adı geçen öğeler. */
export function* deep(parent: Element | undefined, ...names: string[]): Generator<Element> {
  for (const child of kids(parent)) {
    if (names.includes(child.localName)) yield child;
    yield* deep(child, ...names);
  }
}

/** Ön eki ne olursa olsun özelliğin değeri. */
export function attr(element: Element | undefined, name: string): string | undefined {
  for (const each of element?.attributes ?? []) if (each.localName === name) return each.value;
  return undefined;
}
/** `r:id` gibi, başka parçayı gösteren özellik; yanında sade bir `id` de olabilir. */
export function relId(element: Element | undefined, name = "id"): string {
  for (const each of element?.attributes ?? []) if (each.localName === name && each.namespaceURI?.endsWith("/relationships")) return each.value;
  return "";
}
export const number = (text: string | undefined) => (text === undefined || text === "" || !Number.isFinite(Number(text)) ? undefined : Number(text));
/** `<w:b/>` açık, `<w:b w:val="0"/>` kapalıdır. */
export const isOn = (value: string | undefined) => value === undefined || !["0", "false", "off", "none"].includes(value);

/** Belgeden gelen adres; yalnız dışarıya giden, zararsız türler alınır. */
export const safeLink = (href: string | undefined) => (href && /^(https?:\/\/|mailto:|tel:)\S+$/i.test(href.trim()) ? href.trim() : undefined);

/** Renk çemberindeki yerleri, derece. */
const HUES: Partial<Record<TagColor, number>> = { red: 0, orange: 25, amber: 43, green: 130, teal: 175, blue: 216, purple: 260, pink: 325 };

/** Belgedeki rengin etiket renklerinden en yakını; bu uygulamanın kendi rengi doğrudan tanınır. Siyah ve beyaz yazı, beyaz zemin renk sayılmaz. */
export function nearestColor(hex: string | undefined, use: "text" | "fill", tint = 0): TagColor | undefined {
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  const own = tint === 0 ? ownColor(hex, use) : undefined;
  if (own) return own;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return tint > 0 ? value + (1 - value) * tint : value * (1 + tint);
  }) as [number, number, number];
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (most + least) / 2;
  const range = most - least;
  const vivid = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  if (use === "text" && (light < 0.13 || light > 0.93 || (vivid < 0.1 && light < 0.3))) return undefined;
  if (use === "fill" && light > 0.975) return undefined;
  if (vivid < 0.1 || light < 0.04) return "gray";
  const hue = 60 * (most === r ? ((g - b) / range + 6) % 6 : most === g ? (b - r) / range + 2 : (r - g) / range + 4);
  const far = (color: TagColor) => {
    const step = Math.abs(hue - HUES[color]!);
    return Math.min(step, 360 - step);
  };
  return TAG_COLORS.filter((color) => color in HUES).reduce((best, color) => (far(color) < far(best) ? color : best));
}

/** Office'in hazır renk adları. */
export const NAMED: Record<string, TagColor | undefined> = {
  yellow: "amber", darkYellow: "amber", green: "green", darkGreen: "green", cyan: "teal", darkCyan: "teal", blue: "blue", darkBlue: "blue",
  magenta: "pink", darkMagenta: "purple", red: "red", darkRed: "red", darkGray: "gray", lightGray: "gray", black: "gray",
};

const MONO = /courier|consolas|menlo|monaco|mono\b|monospace|lucida console|cascadia|source code|fira code|jetbrains/i;
export const isMono = (font: string | undefined) => !!font && MONO.test(font);

const RAISED: Record<string, string> = { 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹", "+": "⁺", "-": "⁻", n: "ⁿ" };
const LOWERED: Record<string, string> = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉", "+": "₊", "-": "₋" };
/** "m²" yazısı "m2" olmasın; karşılığı olmayan harf varsa yazı değişmez. */
export function shift(text: string, up: boolean): string {
  const letters = [...text].map((char) => (up ? RAISED : LOWERED)[char]);
  return letters.every((char) => char) ? letters.join("") : text;
}

export const BOXES: Record<string, boolean> = { "☐": false, "⬜": false, "□": false, "☑": true, "☒": true, "✅": true, "🗹": true };

const SYMBOLS: Record<string, string> = {
  "∑": "\\sum ", "∏": "\\prod ", "∫": "\\int ", "∬": "\\iint ", "∮": "\\oint ", "∞": "\\infty ", "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "≈": "\\approx ", "±": "\\pm ", "×": "\\times ", "÷": "\\div ", "⋅": "\\cdot ", "·": "\\cdot ",
  "→": "\\to ", "⇒": "\\Rightarrow ", "∈": "\\in ", "∂": "\\partial ", "∇": "\\nabla ", "√": "\\surd ", "⋃": "\\bigcup ", "⋂": "\\bigcap ", "∪": "\\cup ", "∩": "\\cap ", "⊂": "\\subset ", "∀": "\\forall ", "∃": "\\exists ", "…": "\\dots ",
  α: "\\alpha ", β: "\\beta ", γ: "\\gamma ", δ: "\\delta ", ε: "\\varepsilon ", θ: "\\theta ", λ: "\\lambda ", μ: "\\mu ", π: "\\pi ", ρ: "\\rho ", σ: "\\sigma ", τ: "\\tau ", φ: "\\varphi ", ω: "\\omega ", Δ: "\\Delta ", Σ: "\\Sigma ", Ω: "\\Omega ",
  "{": "\\{", "}": "\\}", "%": "\\%", "&": "\\&", "#": "\\#", "$": "\\$", _: "\\_", "\\": "\\backslash ",
};
const FUNCTIONS = new Set(["sin", "cos", "tan", "cot", "sec", "log", "ln", "exp", "lim", "max", "min", "det", "gcd", "sup", "inf"]);
const ACCENTS: Record<string, string> = { "\u0302": "hat", "\u0303": "tilde", "\u0305": "bar", "\u20d7": "vec", "\u0307": "dot", "\u0308": "ddot" };

/** Office formülünün TeX yazılışı; tanınmayan parçanın içindeki yazı kalır. */
export function toTex(math: Element | undefined): string {
  const parts = [...kids(math)];
  const inside = (name: string) => toTex(parts.find((each) => each.localName === name)).trim();
  const prop = (name: string) => attr(kid(math, `${math!.localName}Pr`, name), "val");
  const group = (text: string) => `{${text}}`;
  switch (math?.localName) {
    case undefined:
      return "";
    case "t":
      return [...(math.textContent ?? "")].map((char) => SYMBOLS[char] ?? char).join("");
    case "f":
      return prop("type") === "lin" ? `${inside("num")}/${inside("den")}` : `\\frac${group(inside("num"))}${group(inside("den"))}`;
    case "rad":
      return `\\sqrt${inside("deg") && `[${inside("deg")}]`}${group(inside("e"))}`;
    case "sSup":
    case "sSub":
    case "sSubSup":
    case "sPre": {
      const [sub, sup] = [inside("sub"), inside("sup")];
      const marks = `${sub && `_${group(sub)}`}${sup && `^${group(sup)}`}`;
      return math.localName === "sPre" ? `{}${marks}${inside("e")}` : `${/^(.|\\\w+)$/u.test(inside("e")) ? inside("e") : group(inside("e"))}${marks}`;
    }
    case "nary": {
      const [sub, sup] = [inside("sub"), inside("sup")];
      return `${SYMBOLS[prop("chr") ?? "∫"]?.trim() ?? prop("chr")}${sub && `_${group(sub)}`}${sup && `^${group(sup)}`} ${inside("e")}`;
    }
    case "d": {
      const mark = (name: string, usual: string) => {
        const char = prop(name) ?? usual;
        return char === "" ? "." : char === "{" || char === "}" ? `\\${char}` : char === "‖" ? "\\|" : char;
      };
      const items = parts.filter(({ localName }) => localName === "e").map((each) => toTex(each).trim());
      return `\\left${mark("begChr", "(")}${items.join(prop("sepChr") ?? "|")}\\right${mark("endChr", ")")}`;
    }
    case "func": {
      const name = inside("fName");
      return `${FUNCTIONS.has(name) ? `\\${name}` : name} ${inside("e")}`;
    }
    case "limLow":
    case "limUpp": {
      const base = inside("e");
      return `${FUNCTIONS.has(base) ? `\\${base}` : group(base)}${math.localName === "limLow" ? "_" : "^"}${group(inside("lim"))}`;
    }
    case "m":
      return `\\begin{matrix}${parts.filter(({ localName }) => localName === "mr").map((row) => [...kids(row)].map((each) => toTex(each).trim()).join(" & ")).join(" \\\\ ")}\\end{matrix}`;
    case "eqArr":
      return `\\begin{aligned}${parts.filter(({ localName }) => localName === "e").map((each) => toTex(each).trim()).join(" \\\\ ")}\\end{aligned}`;
    case "acc":
      return `\\${ACCENTS[prop("chr") ?? "\u0302"] ?? "hat"}${group(inside("e"))}`;
    case "bar":
      return `\\${prop("pos") === "top" ? "over" : "under"}line${group(inside("e"))}`;
    default:
      return parts.filter(({ localName }) => !localName.endsWith("Pr")).map(toTex).join("");
  }
}
