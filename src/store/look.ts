import { CHOICES, type Choices, PAPERS, type PaperId } from "../theme/look";
import type { Json } from "./types";

/** Sayfanın görünümüyle ilgili kayıtlı değerler. Tanınmayan değer öntanımlıya döner. */

export const TAG_COLORS = ["gray", "red", "orange", "amber", "green", "teal", "blue", "purple", "pink"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export const PAGE_FONTS = ["sans", "serif", "mono"] as const;
/** Tek bir sayfaya verilebilen kâğıtlar. `night`, uygulama açık temadayken de koyudur. */
export const PAGE_PAPERS = [...PAPERS.slice(0, 6), "night", ...PAPERS.slice(6)] as (PaperId | "night")[];
export type PagePaper = PaperId | "night";
/** `uncounted` ise sayfanın işleri ana sayfada görünmez. */
export type PageStyle = { font: (typeof PAGE_FONTS)[number]; small: boolean; wide: boolean; paper?: PagePaper; lines?: Choices["lines"]; uncounted?: true; sample?: true; samples?: SampleParts; starter?: Json };
/** `starter`: alanla gelen başlangıç örneğinin işareti (`samples/starter.ts`). Burada yalnız taşınır; yeni sürümün yazdığı da düşmez. */
/** Örnek sayfanın ilk adı ve parçalarının ilk hâlinin özetleri. */
export type SampleParts = { title: string; parts: Record<string, string> };

export type Cover = { seed: number; first: TagColor; second: TagColor } | { file: string };

const fields = (value: unknown) => (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
export const isFileId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const readColor = (value: unknown): TagColor => TAG_COLORS.find((color) => color === value) ?? "gray";

export function readStyle(value: Json): PageStyle {
  const { font, small, wide, paper, lines, uncounted, sample, samples, starter } = fields(value);
  const { title, parts } = fields(samples);
  const [ownPaper, ownLines] = [PAGE_PAPERS.find((each) => each === paper), CHOICES.lines.find((each) => each === lines)];
  return {
    font: PAGE_FONTS.find((name) => name === font) ?? "sans",
    small: small === true,
    wide: wide === true,
    // Seçilmemişse sayfa uygulamanın görünümüne uyar.
    ...(ownPaper && { paper: ownPaper }),
    ...(ownLines && { lines: ownLines }),
    ...(uncounted === true && { uncounted }),
    ...(sample === true && { sample }),
    ...(samples !== undefined && { samples: { title: typeof title === "string" ? title : "", parts: fields(parts) as Record<string, string> } }),
    ...(starter !== undefined && { starter: starter as Json }),
  };
}

export function readCover(value: Json): Cover | null {
  const { file, seed, first, second } = fields(value);
  if (isFileId(file)) return { file };
  return typeof seed === "number" ? { seed, first: readColor(first), second: readColor(second) } : null;
}

export const randomInt = (limit: number) => Math.floor(Math.random() * limit);

export function newCover(): Cover {
  const colors = TAG_COLORS.slice(1);
  const first = randomInt(colors.length);
  const second = (first + 1 + randomInt(colors.length - 1)) % colors.length;
  return { seed: randomInt(2 ** 32), first: colors[first]!, second: colors[second]! };
}
