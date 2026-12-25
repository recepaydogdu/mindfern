import { fold } from "./Menu";

export type Match = { from: number; to: number };

/**
 * Sadeleştirilmiş metinde arar ama özgün yerleri döndürür. `ş` iki işaretten oluşsa da
 * eşleşme harfin ortasından başlamaz.
 */
export function findInText(text: string, query: string): Match[] {
  const wanted = fold(query);
  if (!wanted) return [];
  let plain = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of text) {
    const folded = fold(char);
    for (let i = 0; i < folded.length; i++) {
      starts.push(at);
      ends.push(at + char.length);
    }
    // Harfin üstüne ayrı yazılmış işaret, önündeki harfe aittir.
    if (!folded && ends.length) ends[ends.length - 1] = at + char.length;
    plain += folded;
    at += char.length;
  }
  const found: Match[] = [];
  for (let i = plain.indexOf(wanted); i >= 0; i = plain.indexOf(wanted, i + wanted.length)) {
    found.push({ from: starts[i]!, to: ends[i + wanted.length - 1]! });
  }
  return found;
}
