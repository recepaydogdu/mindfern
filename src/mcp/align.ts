import type { StoredBlock } from "../editor/format";
import { textOf } from "../history/compare";

/** Bundan büyük karşılaştırma tablosu kurulmaz; ilk uyan alınır. */
const MOST_CELLS = 4_000_000;
/** Değişen satırın eskisi en çok bu kadar ileride aranır. */
const REACH = 50;
const KEPT = ["color", "background", "align"];

const bare = ({ id: _, children: __, ...rest }: StoredBlock) => rest;
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, item]) => [name, sorted(item)])) : value;
/** Kimliği ve içindekiler dışında aynı olan bloklar için aynıdır. */
export const keyOf = (block: StoredBlock) => JSON.stringify(sorted(bare(block)));

/** Aynı kalan satırların yerleri: `[eski, yeni]`, ikisi de artan sırada. */
export function matches(old: readonly unknown[], now: readonly unknown[]): [number, number][] {
  const found: [number, number][] = [];
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) found.push([start, start++]);
  let end = 0;
  while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  const [n, m] = [old.length - start - end, now.length - start - end];
  if (n * m > MOST_CELLS) {
    const places = new Map<unknown, number[]>();
    for (let i = start; i < start + n; i++) {
      const known = places.get(old[i]);
      if (known) known.push(i);
      else places.set(old[i], [i]);
    }
    let from = start;
    for (let j = start; j < start + m; j++) {
      const at = places.get(now[j])?.find((i) => i >= from);
      if (at === undefined) continue;
      found.push([at, j]);
      from = at + 1;
    }
  } else {
    const best = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) best[i]![j] = old[start + i] === now[start + j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    }
    for (let [i, j] = [0, 0]; i < n && j < m; ) {
      if (old[start + i] === now[start + j]) found.push([start + i++, start + j++]);
      else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
      else j++;
    }
  }
  for (let i = end; i > 0; i--) found.push([old.length - i, now.length - i]);
  return found;
}

const wordsOf = (block: StoredBlock) => new Set(textOf(block, (page) => page).toLowerCase().match(/[\p{L}\p{N}]+/gu));
/** 0 ile 1 arası: iki satırın ortak sözcük oranı. */
function likeness(a: Set<string>, b: Set<string>) {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.max(a.size, b.size, 1);
}

/**
 * Baştan yazılan blokları eskileriyle eşler: değişen blok eskisinin kimliğini alır, böylece neyin değiştiği görünür.
 * `seen`, eski blokların yazana nasıl göründüğüdür (`keyOf`). Verilirse yazısı aynı kalan blok olduğu gibi durur;
 * Markdown'ın taşıyamadığı rengi ve ayarları kaybolmaz.
 */
export function align(old: StoredBlock[], fresh: StoredBlock[], seen?: ReadonlyMap<string, string>): StoredBlock[] {
  const keys = fresh.map(keyOf);
  const before = old.map((block) => seen?.get(block.id) ?? keyOf(block));
  const joined = (known: StoredBlock, block: StoredBlock, kept: StoredBlock) => {
    const children = known.children?.length || block.children?.length ? align(known.children ?? [], block.children ?? [], seen) : [];
    const { children: _, ...rest } = kept;
    return children.length ? { ...rest, children } : rest;
  };
  const words = new Map<StoredBlock, Set<string>>();
  const oldWords = (block: StoredBlock) => words.get(block) ?? words.set(block, wordsOf(block)).get(block)!;
  const result: StoredBlock[] = [];
  let [i, j] = [0, 0];
  for (const [nextI, nextJ] of [...matches(before, keys), [old.length, fresh.length] as const]) {
    // Araya yazı girmediyse boş satırlar yerinde kalır.
    if (j === nextJ && old.slice(i, nextI).every((block) => block.type === "text" && !block.content?.length && !block.children?.length)) result.push(...old.slice(i, nextI));
    for (; j < nextJ; j++) {
      const block = fresh[j]!;
      const said = wordsOf(block);
      let [at, most] = [-1, 0];
      if (said.size) {
        for (let k = i; k < Math.min(nextI, i + REACH); k++) {
          const score = likeness(oldWords(old[k]!), said);
          if (score > most && score >= (old[k]!.type === block.type ? 0.35 : 0.6)) [at, most] = [k, score];
        }
      }
      if (at < 0) {
        result.push(block);
        continue;
      }
      const known = old[at]!;
      const look = seen && known.type === block.type ? Object.fromEntries(Object.entries(known.props ?? {}).filter(([name]) => KEPT.includes(name))) : {};
      const props = { ...look, ...block.props };
      const table = seen && block.table && known.table?.columns.length === block.table.columns.length ? { ...block.table, columns: known.table.columns } : block.table;
      result.push(joined(known, block, { ...block, id: known.id, ...(Object.keys(props).length && { props }), ...(table && { table }) }));
      i = at + 1;
    }
    if (nextI < old.length) result.push(joined(old[nextI]!, fresh[nextJ]!, old[nextI]!));
    [i, j] = [nextI + 1, nextJ + 1];
  }
  return result;
}
