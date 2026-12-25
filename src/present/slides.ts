import type { StoredBlock, StoredInline } from "../editor/format";
import { countText } from "../editor/format";

const isEmpty = ({ type, content, children, props }: StoredBlock) => type === "text" && !content?.length && !children?.length && !props?.page;

/** Kapaktan sonraki slaytlar: ilk iki düzey başlıkta ve ayraçta yenisi başlar. */
export function slidesOf(blocks: StoredBlock[]): StoredBlock[][] {
  const slides: StoredBlock[][] = [[]];
  for (const block of blocks) {
    const { type, props } = block;
    if (type === "divider") {
      slides.push([]);
      continue;
    }
    if (type === "contents") continue;
    const now = slides.at(-1)!;
    const level = typeof props?.level === "number" ? props.level : 1;
    // Hemen altında yazı olmayan büyük başlık, küçüğüyle aynı slaytta kalır.
    const lone = now.length === 1 && now[0]!.type === "heading" && (now[0]!.props?.level ?? 1) !== level;
    if (type === "heading" && level <= 2 && now.length && !lone) slides.push([block]);
    else now.push(block);
  }
  return slides
    .map((slide) => slide.slice(slide.findIndex((block) => !isEmpty(block)) >>> 0, slide.findLastIndex((block) => !isEmpty(block)) + 1))
    .filter(({ length }) => length);
}

/** Okuma ekranının satırları. */
export function linesOf(blocks: StoredBlock[], titles: (page: string) => string): { text: string; heading: boolean }[] {
  const line = (items: StoredInline[] = []) => items.map((item) => ("text" in item ? item.text : "page" in item ? titles(item.page) : item.date)).join("").trim();
  return blocks.flatMap((block) => [
    ...(block.type === "code" ? [] : [{ text: line(block.content), heading: block.type === "heading" }]),
    ...(block.table?.rows ?? []).map((cells) => ({ text: cells.map(({ content }) => line(content)).filter(Boolean).join(", "), heading: false })),
    ...linesOf(block.children ?? [], titles),
  ]).filter(({ text }) => text);
}

export const SPEEDS = { least: 60, most: 260, step: 10, usual: 130 };
/** Okumanın süresi, saniye. */
export const readingTime = (words: number, speed: number) => (words / speed) * 60;
export const wordsOf = (lines: { text: string }[]) => countText(lines.map(({ text }) => text).join("\n")).words;
