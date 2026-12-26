/* Sayfanın görünen ilk satırları; sunucu ve web sürümü ortak kullanır. */

const LINES = 14;
/** Bundan uzun satırın yalnız bir yeri gösterilir. */
const LONG_LINE = 600;

/** Rust'taki `lines` gibi: sondaki satır sonu boş bir satır saymaz. */
export function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

export function shorten(line: string, around: number): string {
  if (line.length <= LONG_LINE) return line;
  const all = [...line];
  if (all.length <= LONG_LINE) return line;
  const from = Math.max(0, around - Math.floor(LONG_LINE / 4));
  return `${from > 0 ? "…" : ""}${all.slice(from, from + LONG_LINE).join("")}…`;
}

/** `at` satırından başlayan birkaç satır; ilkinin `start` harfi görünür kalır. */
export const linesFrom = (text: string, at = 0, start = 0) =>
  linesOf(text)
    .slice(at, at + LINES)
    .map((line, i) => shorten(line, i ? 0 : start));
