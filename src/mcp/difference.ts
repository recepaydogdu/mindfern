import type { StoredBlock, StoredContent, StoredInline } from "../editor/format";
import { compare, deepText, index, own, restoreBlock, textOf, type Title } from "../history/compare";
import { matches } from "./align";
import type { Change } from "./tool";

/** Karttaki bir satır. `same`, değişmeyen ve katlanan bloklardır. */
export type Row =
  | { kind: "same"; blocks: StoredBlock[] }
  | { kind: "added"; id: string; after: StoredBlock; /** Kendisi de eklenen üst bloğu. */ inside?: string }
  | { kind: "removed"; id: string; before: StoredBlock }
  | { kind: "changed"; id: string; before: StoredBlock; after: StoredBlock; moved: boolean }
  | { kind: "moved"; id: string; after: StoredBlock };

interface Place {
  parent: string | null;
  at: number;
}
function places(blocks: StoredBlock[], parent: string | null = null, map = new Map<string, Place>()) {
  blocks.forEach((block, at) => {
    map.set(block.id, { parent, at });
    if (block.children) places(block.children, block.id, map);
  });
  return map;
}

/** Artan en uzun dizide olmayanlar: yalnız gerçekten taşınanlar, onların arasında kalanlar değil. */
function outOfOrder(items: { id: string; at: number }[]): string[] {
  const ends: number[] = [];
  const previous: number[] = [];
  items.forEach(({ at }, i) => {
    let [low, high] = [0, ends.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (items[ends[middle]!]!.at < at) low = middle + 1;
      else high = middle;
    }
    previous[i] = low ? ends[low - 1]! : -1;
    ends[low] = i;
  });
  const kept = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = previous[i]!) kept.add(i);
  return items.flatMap(({ id }, i) => (kept.has(i) ? [] : [id]));
}

function movedIn(blocks: StoredBlock[], old: Map<string, Place>, parent: string | null = null, moved = new Set<string>()) {
  const stayed: { id: string; at: number }[] = [];
  for (const { id, children } of blocks) {
    const place = old.get(id);
    if (place?.parent === parent) stayed.push({ id, at: place.at });
    else if (place) moved.add(id);
    if (children) movedIn(children, old, id, moved);
  }
  for (const id of outOfOrder(stayed)) moved.add(id);
  return moved;
}

const walk = (blocks: StoredBlock[]): StoredBlock[] => blocks.flatMap((block) => [block, ...walk(block.children ?? [])]);

/** Kartta gösterilecek satırlar, sayfadaki sırasıyla. */
export function rowsOf({ before, after }: Pick<Change, "before" | "after">, title: Title): Row[] {
  const [old, now] = [index(before.blocks), index(after.blocks)];
  const from = places(before.blocks);
  const to = places(after.blocks);
  const moved = movedIn(after.blocks, from);
  const changes = compare(before, after, title);
  const changed = new Set(changes.flatMap((each) => (each.kind === "changed" ? [each.id] : [])));
  const still = walk(after.blocks).filter(({ id }) => old.has(id) && !changed.has(id));
  /** Üst bloğu da silindiyse onun satırında yazar. */
  const covered = (id: string) => {
    const parent = from.get(id)?.parent;
    return parent != null && !now.has(parent);
  };
  /** Silinen bloğun, başka yerde duranları dışındaki hâli. */
  const gone = ({ children, ...block }: StoredBlock): StoredBlock => ({ ...block, children: children?.filter(({ id }) => !now.has(id)).map(gone) });
  const rows: Row[] = [];
  let at = 0;
  for (const change of changes) {
    if (change.kind === "same") {
      for (const block of still.slice(at, (at += change.count))) {
        const last = rows.at(-1);
        if (moved.has(block.id)) rows.push({ kind: "moved", id: block.id, after: block });
        else if (last?.kind === "same") last.blocks.push(block);
        else rows.push({ kind: "same", blocks: [block] });
      }
      continue;
    }
    const { id } = change;
    if (change.kind === "changed") rows.push({ kind: "changed", id, before: old.get(id)!, after: now.get(id)!, moved: moved.has(id) });
    else if (change.kind === "added") {
      const parent = to.get(id)!.parent;
      rows.push({ kind: "added", id, after: now.get(id)!, ...(parent !== null && !old.has(parent) && { inside: parent }) });
    } else if (!covered(id)) rows.push({ kind: "removed", id, before: gone(old.get(id)!) });
  }
  return rows;
}

const isColumn = ({ type }: StoredBlock) => type === "columns" || type === "column";

/** Satırlar tek tek seçilebilir mi? Yer değişikliği ve sütun varsa biri öbürüne bağlıdır; bütünü onaylanır ya da reddedilir. */
export function canSplit(rows: readonly Row[], { before, after }: Pick<Change, "before" | "after">): boolean {
  const different = rows.filter((row) => row.kind !== "same");
  if (different.length < 2 || different.some((row) => row.kind === "moved" || (row.kind === "changed" && row.moved))) return false;
  const inColumns = new Set([before, after].flatMap(({ blocks }) => walk(blocks).filter(isColumn).flatMap((block) => walk([block]).map(({ id }) => id))));
  return !different.some(({ id }) => inColumns.has(id));
}

/** İstenmeyen satırlar: seçilenler ve seçilen yeni bloğun içindekiler. */
export function withInside(rows: readonly Row[], ids: Iterable<string>): Set<string> {
  const out = new Set(ids);
  for (const row of rows) if (row.kind === "added" && row.inside !== undefined && out.has(row.inside)) out.add(row.id);
  return out;
}

/** Bloğun adı yerine geçen yazısı; düğmede üstündeki yazı, veritabanında adı. */
export const wordsIn = (block: StoredBlock, title: Title) => {
  const { label, page } = block.props ?? {};
  return textOf(block, title) || (typeof label === "string" ? label : "") || (block.type === "database" && typeof page === "string" ? title(page) : "");
};

const cut = (text: string) => JSON.stringify(text.length > 160 ? `${text.slice(0, 160)}…` : text);

/** Kullanıcının istemediği satırlar çıkınca kalan değişiklik. */
export function leaveOut(change: Change, ids: readonly string[], title: Title): Change {
  const rows = rowsOf(change, title);
  // Birbirine bağlı değişiklikler bölünmez.
  if (!canSplit(rows, change)) throw new Error("Bu değişiklik bölünemez");
  const out = withInside(rows, ids);
  const without = (blocks: StoredBlock[]): StoredBlock[] =>
    blocks.flatMap(({ children, ...block }) => {
      if (out.has(block.id) && added.has(block.id)) return [];
      const kept = children && without(children);
      return [{ ...block, ...(kept?.length && { children: kept }) }];
    });
  const added = new Set(rows.flatMap((row) => (row.kind === "added" ? [row.id] : [])));
  let after: StoredContent = { v: 1, blocks: without(change.after.blocks) };
  const left: string[] = [];
  let count = 0;
  for (const row of rows) {
    if (row.kind === "same") continue;
    count++;
    if (!out.has(row.id)) continue;
    if (row.kind === "added") left.push(`did not add ${cut(wordsIn(row.after, title) || row.after.type)}`);
    else {
      after = restoreBlock(change.before, after, row.id);
      left.push(row.kind === "removed" ? `kept ${cut(deepText(row.before, title) || row.before.type)}` : `left ${cut(textOf(row.after, title) || row.after.type)} unapplied`);
    }
  }
  const said = `The user approved only part of this: ${count - left.length} of ${count} changes were applied. What the user left out: ${left.slice(0, 10).join("; ")}${left.length > 10 ? `; and ${left.length - 10} more` : ""}. Do not try those again unless the user asks. The page is now different from what you sent, so read it again before editing it further.`;
  return { ...change, after, said };
}

export type Line = { kind: "same" | "removed" | "added"; text: string } | { kind: "changed"; before: string; after: string };

/** Tablo ve kod için satır satır fark. Karşılıklı duran silinen ve eklenen satırlar eşlenir. */
export function compareLines(before: string, after: string): Line[] {
  const [a, b] = [before.split("\n"), after.split("\n")];
  const lines: Line[] = [];
  let [i, j] = [0, 0];
  for (const [nextI, nextJ] of [...matches(a, b), [a.length, b.length] as const]) {
    for (; i < nextI && j < nextJ; i++, j++) lines.push({ kind: "changed", before: a[i]!, after: b[j]! });
    for (; i < nextI; i++) lines.push({ kind: "removed", text: a[i]! });
    for (; j < nextJ; j++) lines.push({ kind: "added", text: b[j]! });
    if (nextI < a.length) lines.push({ kind: "same", text: a[nextI]! });
    [i, j] = [nextI + 1, nextJ + 1];
  }
  return lines;
}

const inlines = ({ content = [], table }: StoredBlock): StoredInline[] => [...content, ...(table?.rows.flat().flatMap((cell) => cell.content) ?? [])];
/** Bloğun götürdüğü adresler: yazıdaki bağlantılar ve bloğun kendi adresi. */
export const addressesOf = (block: StoredBlock) =>
  new Set([...inlines(block).flatMap((item) => ("text" in item && item.link ? [item.link] : [])), ...(typeof block.props?.url === "string" && block.props.url ? [block.props.url] : [])]);

const SAID = ["done", "url", "level", "file", "name", "caption", "title", "tex", "label", "page"];
/** Yazı dışında bir şey değişti mi: kalınlık, renk, boyut gibi. Tür, işaret, dosya ve adresler ayrıca söylenir. */
export function formatDiffers(before: StoredBlock, after: StoredBlock): boolean {
  const marks = (block: StoredBlock) => [...new Set(inlines(block).map((item) => own({ id: "", type: "", content: ["text" in item ? { ...item, text: "", link: undefined } : { text: "" }] })))].sort().join();
  const rest = ({ props = {}, table }: StoredBlock) => own({ id: "", type: "", props: Object.fromEntries(Object.entries(props).filter(([name]) => !SAID.includes(name))), ...(table && { table: { ...table, rows: [[...new Set(table.rows.flat().map(({ props = {} }) => own({ id: "", type: "", props })))].sort().map((text) => ({ content: [{ text }] }))] } }) });
  return marks(before) !== marks(after) || rest(before) !== rest(after);
}
