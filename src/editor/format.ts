import { isBoard, type StoredBoard, summarizeBoard } from "../board/model";
import { isInk } from "../ink/model";
import { isSheets, summarizeSheets } from "../sheet/model";
import { TAG_COLORS } from "../store/look";
import type { Json, Task } from "../store/types";
import { findInText } from "../ui/match";

/**
 * Sayfa içeriğinin saklanan biçimi. Editör kitaplığının biçiminden ayrıdır: kitaplık değişse
 * de eski notlar okunur. Yalnız öntanımlıdan farklı değerler yazılır.
 */
export interface StoredContent {
  v: 1;
  blocks: StoredBlock[];
}
export interface StoredBlock {
  id: string;
  type: string;
  props?: Record<string, Json>;
  content?: StoredInline[];
  table?: StoredTable;
  children?: StoredBlock[];
}
export type StoredInline =
  | ({ text: string; link?: string; note?: string } & Partial<Record<Mark, true>> & { color?: string; background?: string })
  | { page: string }
  | { date: string };
export interface StoredTable {
  columns: (number | null)[];
  headerRows?: number;
  headerColumns?: number;
  rows: { content: StoredInline[]; props?: Record<string, Json> }[][];
}

const MARKS = ["bold", "italic", "underline", "strike", "code"] as const;
type Mark = (typeof MARKS)[number];

/** Bizim adımız → kitaplığın adı. */
const TYPES: Record<string, string> = {
  text: "paragraph",
  heading: "heading",
  bullet: "bulletListItem",
  number: "numberedListItem",
  todo: "checkListItem",
  toggle: "toggleListItem",
  quote: "quote",
  divider: "divider",
  code: "codeBlock",
  table: "table",
  page: "page",
  callout: "callout",
  columns: "columnList",
  column: "column",
  math: "math",
  contents: "contents",
  synced: "synced",
  database: "database",
  ink: "ink",
  image: "image",
  video: "video",
  audio: "audio",
  file: "file",
  embed: "embed",
  bookmark: "bookmark",
  button: "button",
};
const PROPS: Record<string, string> = {
  color: "textColor",
  background: "backgroundColor",
  align: "textAlignment",
  done: "checked",
};
const flip = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([a, b]) => [b, a]));
const OUR_TYPES = flip(TYPES);
const OUR_PROPS = flip(PROPS);
/** Kitaplığın öntanımlıları; bunlar yazılmaz. */
const DEFAULTS: Record<string, Json> = {
  textColor: "default",
  backgroundColor: "default",
  textAlignment: "left",
  checked: false,
  isToggleable: false,
  colspan: 1,
  rowspan: 1,
  width: 0,
  size: 0,
  seconds: 0,
};

/** Kitaplığın bloğu; şemaya bağlı ayrıntılı türü yerine kullanılan yalın hâli. */
export interface EditorBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content?: unknown;
  children: EditorBlock[];
}
type EditorInline = {
  type: string;
  text?: string;
  styles?: Record<string, unknown>;
  href?: string;
  content?: EditorInline[];
  props?: Record<string, string>;
};
type EditorTable = {
  type: "tableContent";
  columnWidths: (number | null | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: { type: "tableCell"; content: EditorInline[]; props: Record<string, unknown> }[] }[];
};

/** İçerik bu sürümün anlamadığı bir biçimde; üstüne yazılmamalı. */
export class UnreadableContent extends Error {}

const isColor = (value: unknown): value is string => (TAG_COLORS as readonly unknown[]).includes(value);

function storeProps(props: Record<string, unknown>) {
  const kept: Record<string, Json> = {};
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === "" || value === DEFAULTS[name]) continue;
    if ((name === "textColor" || name === "backgroundColor") && !isColor(value)) continue;
    kept[OUR_PROPS[name] ?? name] = value as Json;
  }
  return Object.keys(kept).length ? { props: kept } : {};
}

const loadProps = (props: Record<string, Json> = {}) =>
  Object.fromEntries(Object.entries(props).map(([name, value]) => [PROPS[name] ?? name, value]));

function storeInline(items: EditorInline[], link?: string): StoredInline[] {
  return items.flatMap((item): StoredInline[] => {
    if (item.type === "link") return storeInline(item.content!, item.href!);
    if (item.type === "pageLink") return [{ page: item.props!.page! }];
    if (item.type === "date") return [{ date: item.props!.date! }];
    const { styles = {}, text = "" } = item;
    const stored: Extract<StoredInline, { text: string }> = { text };
    for (const mark of MARKS) if (styles[mark]) stored[mark] = true;
    if (isColor(styles.textColor)) stored.color = styles.textColor;
    if (isColor(styles.backgroundColor)) stored.background = styles.backgroundColor;
    // Bu yazıya bağlı kenar notlarının kimlikleri, boşlukla ayrılmış.
    if (typeof styles.note === "string" && styles.note) stored.note = styles.note;
    if (link !== undefined) stored.link = link;
    return [stored];
  });
}

function loadInline(items: StoredInline[] = []): EditorInline[] {
  const loaded: EditorInline[] = [];
  for (const item of items) {
    if ("page" in item) loaded.push({ type: "pageLink", props: { page: item.page } });
    else if ("date" in item) loaded.push({ type: "date", props: { date: item.date } });
    else {
      const { text, link, color, background, ...marks } = item;
      const styles: Record<string, unknown> = { ...marks };
      if (color) styles.textColor = color;
      if (background) styles.backgroundColor = background;
      const piece: EditorInline = { type: "text", text, styles };
      const last = loaded.at(-1);
      if (link === undefined) loaded.push(piece);
      else if (last?.type === "link" && last.href === link) last.content!.push(piece);
      else loaded.push({ type: "link", href: link, content: [piece] });
    }
  }
  return loaded;
}

function storeTable({ columnWidths, headerRows, headerCols, rows }: EditorTable): StoredTable {
  return {
    columns: columnWidths.map((width) => width ?? null),
    ...(headerRows && { headerRows }),
    ...(headerCols && { headerColumns: headerCols }),
    rows: rows.map(({ cells }) =>
      cells.map(({ content, props }) => ({ content: storeInline(content), ...storeProps(props) })),
    ),
  };
}

const loadTable = ({ columns, headerRows, headerColumns, rows }: StoredTable) => ({
  type: "tableContent",
  columnWidths: columns.map((width) => width ?? undefined),
  headerRows,
  headerCols: headerColumns,
  rows: rows.map((cells) => ({
    cells: cells.map(({ content, props }) => ({
      type: "tableCell",
      content: loadInline(content),
      props: loadProps(props),
    })),
  })),
});

/** Değişmeyen bloklar kitaplıkta aynı nesne olarak kalır; büyük sayfada yeniden çevrilmez. */
const stored = new WeakMap<EditorBlock, StoredBlock>();

function storeBlock(block: EditorBlock): StoredBlock {
  const known = stored.get(block);
  if (known) return known;
  const { id, type, props, content, children } = block;
  const inside = children.length ? { children: children.map(storeBlock) } : {};
  const result: StoredBlock =
    type === UNKNOWN
      ? { ...(JSON.parse(props.raw as string) as StoredBlock), id, ...inside }
      : {
          id,
          type: OUR_TYPES[type] ?? type,
          ...storeProps(props),
          ...(Array.isArray(content) && content.length && { content: storeInline(content as EditorInline[]) }),
          ...((content as EditorTable | undefined)?.type === "tableContent" && {
            table: storeTable(content as EditorTable),
          }),
          ...inside,
        };
  stored.set(block, result);
  return result;
}

/** Bu sürümün tanımadığı blok, sonraki sürümde kaybolmasın diye olduğu gibi taşınır. */
export const UNKNOWN = "unknown";

const isKnown = ({ type, content = [], table }: StoredBlock) =>
  Object.hasOwn(TYPES, type) &&
  (type === "table") === !!table &&
  [content, ...(table?.rows.flat().map((cell) => cell.content) ?? [])]
    .flat()
    .every((item) => "text" in item || "page" in item || "date" in item);

function loadBlock(block: StoredBlock): EditorBlock {
  const { children = [], ...own } = block;
  const inside = children.map(loadBlock);
  if (!isKnown(block)) {
    return { id: block.id, type: UNKNOWN, props: { raw: JSON.stringify(own) }, children: inside };
  }
  return {
    id: block.id,
    type: TYPES[block.type]!,
    props: loadProps(block.props),
    ...(block.table ? { content: loadTable(block.table) } : block.content && { content: loadInline(block.content) }),
    children: inside,
  };
}

export const toStored = (blocks: EditorBlock[]): StoredContent => ({ v: 1, blocks: blocks.map(storeBlock) });

export function fromStored(content: Json): EditorBlock[] {
  if (content === null) return [];
  const { v, blocks } = content as unknown as StoredContent;
  if (v !== 1 || !Array.isArray(blocks)) throw new UnreadableContent();
  return blocks.map(loadBlock);
}

const PAGE_LINK = /^mindfern:\/\/page\/([\w-]+)(?:#([\w-]+))?$/;

/** Sayfa bağlantısının içindeki sayfa ve blok; başka adreste `undefined`. */
export function readPageLink(href: string): { page: string; block?: string } | undefined {
  const [, page, block] = PAGE_LINK.exec(href) ?? [];
  return page ? { page, block } : undefined;
}

export const pageLink = (page: string, block?: string) => `mindfern://page/${page}${block ? `#${block}` : ""}`;

/** Aramanın, geri bağlantıların ve iş listelerinin kullandığı özet. */
export function summarize(content: StoredContent | StoredBoard): { text: string; links: string[]; tasks: Task[] } {
  if (isBoard(content)) return summarizeBoard(content);
  if (isInk(content)) return { text: "", links: [], tasks: [] };
  if (isSheets(content)) return summarizeSheets(content);
  const { blocks } = content;
  const lines: string[] = [];
  const links = new Set<string>();
  const tasks: Task[] = [];
  const read = (items: StoredInline[] = []) => {
    let line = "";
    for (const item of items) {
      if ("page" in item) links.add(item.page);
      else if ("date" in item) line += item.date;
      else {
        line += item.text;
        const linked = item.link && readPageLink(item.link);
        if (linked) links.add(linked.page);
      }
    }
    if (line.trim()) lines.push(line);
    return line;
  };
  const visit = (block: StoredBlock) => {
    if ((block.type === "page" || block.type === "synced" || block.type === "database" || block.type === "ink" || block.type === "button") && typeof block.props?.page === "string") links.add(block.props.page);
    const line = read(block.content);
    // Eklerin adı ve açıklaması da aranır.
    for (const name of ["label", "name", "caption", "title", "description", "url"]) {
      const value = block.props?.[name];
      if (typeof value === "string" && value) lines.push(value);
    }
    if (block.type === "todo") tasks.push({ block: block.id, text: line, done: block.props?.done === true });
    for (const cell of block.table?.rows.flat() ?? []) read(cell.content);
    block.children?.forEach(visit);
  };
  blocks.forEach(visit);
  return { text: lines.join("\n"), links: [...links], tasks };
}

const words = new Intl.Segmenter(undefined, { granularity: "word" });

export function countText(text: string): { words: number; characters: number } {
  let count = 0;
  for (const part of words.segment(text)) if (part.isWordLike) count++;
  return { words: count, characters: [...text.replace(/\n/g, "")].length };
}

/** İçerikteki sayfa bağlantılarını verilen yeni kimliklere çevirir. */
export function relink(content: Json, ids: ReadonlyMap<string, string>): Json {
  if (Array.isArray(content)) return content.map((item) => relink(item, ids));
  if (typeof content !== "object" || content === null) return content;
  return Object.fromEntries(
    Object.entries(content).map(([name, value]) => {
      if (name === "page" && typeof value === "string") return [name, ids.get(value) ?? value];
      const linked = name === "link" && typeof value === "string" && readPageLink(value);
      if (linked && ids.has(linked.page)) return [name, pageLink(ids.get(linked.page)!, linked.block)];
      return [name, relink(value, ids)];
    }),
  );
}

const INSIDE_WORD = /[\p{L}\p{N}]/u;

/** Sayfanın adının geçtiği ilk yeri o sayfaya giden bir bağlantıya çevirir. Bulamazsa `undefined`. */
export function linkMention({ v, blocks }: StoredContent, title: string, page: string): StoredContent | undefined {
  let done = false;
  const inline = (items: StoredInline[]): StoredInline[] =>
    items.flatMap((item): StoredInline[] => {
      if (done || !("text" in item) || item.link !== undefined || item.code) return [item];
      const { text } = item;
      const found = findInText(text, title.trim()).find(
        ({ from, to }) => ![[...text.slice(0, from)].at(-1), [...text.slice(to)][0]].some((char) => char && INSIDE_WORD.test(char)),
      );
      if (!found) return [item];
      done = true;
      const around = [{ ...item, text: text.slice(0, found.from) }, { page }, { ...item, text: text.slice(found.to) }];
      return around.filter((piece) => !("text" in piece) || piece.text);
    });
  const visit = (block: StoredBlock): StoredBlock => {
    if (done || block.type === "code" || block.type === "math") return block;
    const { content, table, children } = block;
    const next = { ...block };
    if (content) next.content = inline(content);
    if (table) next.table = { ...table, rows: table.rows.map((row) => row.map((cell) => ({ ...cell, content: inline(cell.content) }))) };
    if (children) next.children = children.map(visit);
    return next;
  };
  const next = blocks.map(visit);
  return done ? { v, blocks: next } : undefined;
}
