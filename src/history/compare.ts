import type { StoredBlock, StoredContent, StoredInline } from "../editor/format";

/** Bir satırın eski hâlinden bugüne ne olduğu. */
export type Change =
  | { kind: "same"; count: number }
  | { kind: "changed" | "removed" | "added"; id: string; type: string; before: string; after: string };

export type Title = (page: string) => string;

const inlineText = (items: StoredInline[] = [], title: Title) =>
  items.map((item) => ("page" in item ? title(item.page) : "date" in item ? item.date : item.text)).join("");

/** Bloğun yazısı; yazısı yoksa ek adı ya da adres. */
export function textOf(block: StoredBlock, title: Title): string {
  const { props = {}, content, table } = block;
  if (table) return table.rows.map((row) => row.map((cell) => inlineText(cell.content, title)).join(" · ")).join("\n");
  const text = inlineText(content, title);
  if (text) return text;
  if (typeof props.page === "string" && block.type === "page") return title(props.page);
  for (const name of ["caption", "title", "name", "url", "tex"]) {
    if (typeof props[name] === "string" && props[name]) return props[name];
  }
  return "";
}

/** Alt bloklarıyla birlikte yazısı. */
export const deepText = (block: StoredBlock, title: Title): string =>
  [textOf(block, title), ...(block.children ?? []).map((child) => deepText(child, title))].filter(Boolean).join("\n");

/** Yan yana duran aynı biçimli yazılar tek parça sayılır; nasıl bölündükleri görünmez. */
const joined = (items: StoredInline[]) =>
  items.reduce<StoredInline[]>((list, item) => {
    const last = list.at(-1);
    const plain = (each: object) => JSON.stringify({ ...each, text: "" }, Object.keys(flat(each)).sort());
    if (last && "text" in last && "text" in item && plain(last) === plain(item)) list[list.length - 1] = { ...last, text: last.text + item.text };
    else list.push(item);
    return list;
  }, []);
/** Alt bloklar ayrı satırdır; burada yalnız bloğun kendisine bakılır. */
export const own = ({ children: _, ...rest }: StoredBlock) => {
  const block = rest.content ? { ...rest, content: joined(rest.content) } : rest;
  return JSON.stringify(block, Object.keys(flat(block)).sort());
};
/** Özellik sırası karşılaştırmayı bozmasın diye bütün adlar toplanır. */
function flat(value: unknown, names: Record<string, true> = {}): Record<string, true> {
  if (Array.isArray(value)) for (const item of value) flat(item, names);
  else if (value && typeof value === "object") {
    for (const [name, item] of Object.entries(value)) {
      names[name] = true;
      flat(item, names);
    }
  }
  return names;
}

export function index(blocks: StoredBlock[], map = new Map<string, StoredBlock>()) {
  for (const block of blocks) {
    map.set(block.id, block);
    if (block.children) index(block.children, map);
  }
  return map;
}

/** İçinde yazısız resim, veritabanı gibi bir şey duran satır boş değildir. */
const isEmpty = (block: StoredBlock, title: Title): boolean => block.type === "text" && !textOf(block, title) && (block.children ?? []).every((child) => isEmpty(child, title));

/** `old` ile `now` arasındaki farklar, sayfadaki sırasıyla. */
export function compare(old: StoredContent, now: StoredContent, title: Title): Change[] {
  const before = index(old.blocks);
  const after = index(now.blocks);
  const rows: Change[] = [];
  const same = () => {
    const last = rows.at(-1);
    if (last?.kind === "same") last.count++;
    else rows.push({ kind: "same", count: 1 });
  };
  const removed = (blocks: StoredBlock[] = []) => {
    for (const block of blocks) {
      if (after.has(block.id)) return;
      if (!isEmpty(block, title)) {
        rows.push({ kind: "removed", id: block.id, type: block.type, before: deepText(block, title), after: "" });
      }
    }
  };
  /** Eski sayfada bu bloktan hemen sonra gelip artık olmayanlar. */
  const following = new Map<string, StoredBlock[]>();
  const follow = (blocks: StoredBlock[]) => {
    blocks.forEach((block, i) => {
      following.set(block.id, blocks.slice(i + 1));
      if (block.children) follow(block.children);
    });
  };
  follow(old.blocks);
  const visit = (blocks: StoredBlock[]) => {
    for (const block of blocks) {
      const known = before.get(block.id);
      if (known && own(known) === own(block)) same();
      else if (known) {
        rows.push({ kind: "changed", id: block.id, type: block.type, before: textOf(known, title), after: textOf(block, title) });
      } else if (!isEmpty(block, title)) {
        rows.push({ kind: "added", id: block.id, type: block.type, before: "", after: textOf(block, title) });
      }
      if (known) removed(known.children);
      if (block.children) visit(block.children);
      if (known) removed(following.get(block.id));
    }
  };
  removed(old.blocks);
  visit(now.blocks);
  return rows;
}

/** Tek bir bloğu eski hâline döndürür; silinmişse eski komşusunun yanına koyar. */
export function restoreBlock(old: StoredContent, now: StoredContent, id: string): StoredContent {
  const after = index(now.blocks);
  const block = index(old.blocks).get(id);
  if (!block) return now;
  const map = (blocks: StoredBlock[], change: (list: StoredBlock[], parent: string | null) => StoredBlock[], parent: string | null = null) =>
    change(
      blocks.map((item): StoredBlock => {
        const children = map(item.children ?? [], change, item.id);
        const { children: _, ...rest } = item;
        return children.length ? { ...rest, children } : rest;
      }),
      parent,
    );
  if (after.has(id)) {
    const { children: _, ...before } = block;
    const swap = (list: StoredBlock[]) =>
      list.map((item) => (item.id === id ? { ...before, ...(item.children && { children: item.children }) } : item));
    return { v: 1, blocks: map(now.blocks, swap) };
  }
  // Alt bloklarından biri bugün başka yerde duruyorsa ikinci kez eklenmez.
  const missing = (item: StoredBlock): StoredBlock => {
    const { children, ...rest } = item;
    const left = children?.filter((child) => !after.has(child.id)).map(missing);
    return left?.length ? { ...rest, children: left } : rest;
  };
  let home: { parent: string | null; siblings: StoredBlock[] } = { parent: null, siblings: old.blocks };
  const find = (blocks: StoredBlock[], parent: string | null) => {
    for (const item of blocks) {
      if (item.id === id) home = { parent, siblings: blocks };
      if (item.children) find(item.children, item.id);
    }
  };
  find(old.blocks, null);
  const parent = home.parent !== null && after.has(home.parent) ? home.parent : null;
  const earlier = home.siblings.slice(0, home.siblings.findIndex((item) => item.id === id)).reverse();
  const put = (list: StoredBlock[], at: string | null) => {
    if (at !== parent) return list;
    const next = earlier.map((item) => list.findIndex((other) => other.id === item.id)).find((i) => i >= 0) ?? -1;
    return [...list.slice(0, next + 1), missing(block), ...list.slice(next + 1)];
  };
  return { v: 1, blocks: map(now.blocks, put) };
}

export type Piece = { text: string; kind: "same" | "removed" | "added" };
const MOST_WORDS = 600;

/** Sözcük sözcük fark. Çok uzun yazıda bütünü eski ve yeni olarak gösterilir. */
export function compareWords(before: string, after: string): Piece[] {
  const a = before.match(/\s+|[^\s]+/g) ?? [];
  const b = after.match(/\s+|[^\s]+/g) ?? [];
  const pieces: Piece[] = [];
  const add = (kind: Piece["kind"], text: string) => {
    if (!text) return;
    const last = pieces.at(-1);
    if (last?.kind === kind) last.text += text;
    else pieces.push({ kind, text });
  };
  if (a.length > MOST_WORDS || b.length > MOST_WORDS) {
    add("removed", before);
    add("added", after);
    return pieces;
  }
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i]![j] = a[i] === b[j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      add("same", a[i++]!);
      j++;
    } else if (i < a.length && (j >= b.length || best[i + 1]![j]! >= best[i]![j + 1]!)) add("removed", a[i++]!);
    else add("added", b[j++]!);
  }
  return pieces;
}
