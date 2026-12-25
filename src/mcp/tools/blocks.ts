import { DATABASE } from "../../database/model";
import { languageId, languageName } from "../../editor/languages";
import type { StoredBlock, StoredInline } from "../../editor/format";
import { block, tableBlock } from "../../import/haul";
import { TAG_COLORS } from "../../store/look";
import type { Json } from "../../store/types";
import { ToolError } from "../schema";
import { inlineFrom, inlineText } from "../text";
import { contentOf, livePage, nameOf, PAGE_ID, putText, textPage, tool, type Tools } from "../tool";
import { iconFrom, isEmpty } from "./pages";

const MOST_ADDED = 600;
const MOST_TEXT = 60_000;

/** Yapay zekânın gördüğü ve yazdığı blok. Yazılar satır içi Markdown'dır. */
interface Given {
  type: string;
  text?: string;
  children?: Given[];
  rows?: string[][];
  columns?: Given[][];
  [name: string]: unknown;
}

const WRITTEN = ["text", "heading", "bullet", "number", "todo", "toggle", "quote", "callout"];
const LOOK = ["color", "background", "align"];
/** Her türün yazılabilen özellikleri. Burada olmayan türler yalnız okunur, taşınır ve silinir. */
const KNOWN: Record<string, readonly string[]> = {
  text: LOOK,
  heading: ["level", ...LOOK],
  bullet: LOOK,
  number: ["start", ...LOOK],
  todo: ["done", ...LOOK],
  toggle: LOOK,
  quote: ["color", "background"],
  callout: ["icon", "color", "background"],
  code: ["language"],
  divider: [],
  contents: [],
  math: ["tex"],
  table: ["header_row", "header_column"],
  columns: [],
  page: ["page_id"],
  database: ["page_id"],
  bookmark: ["url", "title", "description"],
  embed: ["url"],
  button: ["label", "action", "page_id", "url", "background"],
  image: ["caption", "width"],
  video: ["caption"],
  audio: [],
  file: [],
};
/** Dosyası olan bloklar dosyasız kurulamaz. */
const MEDIA = ["image", "video", "audio", "file"];
const ACTIONS = ["row", "template", "page", "today", "web"];

const FORMAT = `Block types: ${Object.keys(KNOWN).filter((type) => !MEDIA.includes(type)).join(", ")}.
- text holds inline Markdown: **bold**, *italic*, ~~strike~~, \`code\`, <u>underline</u>, [links](https://…), page links [title](mindfern://page/<id>). In a code block text is plain.
- ${WRITTEN.join(", ")} can have children (a list of blocks). A toggle hides its children until opened.
- heading: level 1-3. todo: done. code: language. math: tex. callout: icon (emoji or "name:color").
- color, background: ${TAG_COLORS.join(", ")}, or "" for none. align: left, center, right.
- table: rows (lists of cell texts), header_row, header_column.
- columns: columns, a list of 2-6 columns, each a list of blocks.
- page, database: page_id. bookmark, embed: url. button: label, action (${ACTIONS.join(", ")}), page_id (row, page, template) or url (web).`;

const bad = (message: string): never => {
  throw new ToolError(message);
};

/** Verilen özellikleri denetleyip saklanan adlarına çevirir. Boş yazı özelliği kaldırır. */
function propsFrom(tools: Tools, type: string, given: Record<string, unknown>): Record<string, Json | undefined> {
  const props: Record<string, Json | undefined> = {};
  const names = KNOWN[type]!;
  for (const [name, value] of Object.entries(given)) {
    if (!names.includes(name)) bad(`A ${type} block has no "${name}".${names.length ? ` Known: ${names.join(", ")}.` : ""}`);
    const text = () => (typeof value === "string" ? value : bad(`${name} must be a string.`));
    const whole = (from: number, to: number) => (Number.isInteger(value) && (value as number) >= from && (value as number) <= to ? (value as number) : bad(`${name} must be a whole number from ${from} to ${to}.`));
    const flag = () => (typeof value === "boolean" ? value : bad(`${name} must be true or false.`));
    const oneOf = (all: readonly string[]) => (all.includes(text()) ? text() : bad(`${name} must be one of: ${all.join(", ")}.`));
    switch (name) {
      case "color":
      case "background":
        props[name] = value === "" ? undefined : oneOf(TAG_COLORS);
        break;
      case "align":
        props.align = value === "left" || value === "" ? undefined : oneOf(["left", "center", "right"]);
        break;
      case "level":
        props.level = whole(1, 3);
        break;
      case "start":
        props.start = whole(0, 1_000_000);
        break;
      case "width":
        props.width = whole(40, 4000);
        break;
      case "done":
        props.done = flag() || undefined;
        break;
      case "icon":
        props.icon = text() ? JSON.stringify(iconFrom(text())) : undefined;
        break;
      case "language":
        props.language = languageName(text()) ? languageId(text()) : "text";
        break;
      case "page_id": {
        const page = livePage(tools, text());
        if (type === "database" && page.kind !== DATABASE) bad(`"${nameOf(tools, page)}" is not a database.`);
        props.page = page.id;
        break;
      }
      case "action":
        props.action = oneOf(ACTIONS);
        break;
      case "url": {
        props.url = /^https?:\/\/[^\s/]+\S*$/i.test(text()) ? text() : bad("url must be a full web address, starting with https://.");
        break;
      }
      default:
        props[name] = text() || undefined;
    }
  }
  return props;
}

const cellsFrom = (tools: Tools, rows: unknown) => {
  if (!Array.isArray(rows) || !rows.length || !rows.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string"))) return bad("rows must be a list of rows, each a list of texts.");
  return (rows as string[][]).map((row) => row.map((cell) => ({ content: inlineFrom(tools, cell) })));
};

/** Bloğun kendi yazısı. Kod bloğunda işaretler okunmaz. */
const writtenFrom = (tools: Tools, type: string, text: string): StoredInline[] => (type === "code" ? (text ? [{ text }] : []) : inlineFrom(tools, text));

/** Verilen blokları saklanan hâline çevirir; biri yanlışsa hiçbiri eklenmez. */
export function blocksOf(tools: Tools, given: unknown, inColumn = false, count = { left: MOST_ADDED }): StoredBlock[] {
  if (!Array.isArray(given)) return bad("Blocks must be given as a list.");
  return given.map((one: Given): StoredBlock => {
    if (typeof one !== "object" || one === null || typeof one.type !== "string") return bad('Every block must be an object with a "type".');
    if (--count.left < 0) return bad(`At most ${MOST_ADDED} blocks at a time, counting the ones inside.`);
    const { type, text, children, rows, columns, ...rest } = one;
    delete rest.id;
    if (!Object.hasOwn(KNOWN, type)) return bad(`Unknown block type "${type}". Known: ${Object.keys(KNOWN).filter((name) => !MEDIA.includes(name)).join(", ")}.`);
    if (MEDIA.includes(type)) return bad(`A new ${type} block needs a file. Use add_image for pictures; other files can only be added in Mindfern.`);
    if (text !== undefined && typeof text !== "string") return bad("text must be a string.");
    if (text && !WRITTEN.includes(type) && type !== "code") return bad(`A ${type} block has no text.`);
    if (children !== undefined && !WRITTEN.includes(type)) return bad(`A ${type} block cannot have children.`);
    if (rows !== undefined && type !== "table") return bad(`A ${type} block has no rows.`);
    if (columns !== undefined && type !== "columns") return bad(`A ${type} block has no columns.`);
    if (type === "table") {
      const { header_row = false, header_column = false, ...more } = rest;
      propsFrom(tools, type, more);
      if (typeof header_row !== "boolean" || typeof header_column !== "boolean") return bad("header_row and header_column must be true or false.");
      const table = tableBlock(cellsFrom(tools, rows), header_row ? 1 : 0);
      if (header_column) table.table!.headerColumns = 1;
      return table;
    }
    if (type === "columns") {
      if (inColumn) return bad("Columns cannot be inside columns.");
      if (!Array.isArray(columns) || columns.length < 2 || columns.length > 6) return bad("columns must be a list of 2 to 6 columns, each a list of blocks.");
      propsFrom(tools, type, rest);
      return block(type, undefined, undefined, columns.map((inside) => block("column", undefined, undefined, filled(blocksOf(tools, inside, true, count)))));
    }
    const props = propsFrom(tools, type, rest);
    if (type === "heading") props.level ??= 1;
    if ((type === "page" || type === "database") && !props.page) return bad(`A ${type} block needs page_id.`);
    if ((type === "bookmark" || type === "embed") && !props.url) return bad(`A ${type} block needs url.`);
    if (type === "math" && !props.tex) return bad("A math block needs tex.");
    checkButton(type, props);
    return block(type, text === undefined ? undefined : writtenFrom(tools, type, text), props, children === undefined ? undefined : blocksOf(tools, children, inColumn, count));
  });
}

function checkButton(type: string, { action, page, url }: Record<string, Json | undefined>) {
  if (type !== "button") return;
  if ((action === "row" || action === "page" || action === "template") && !page) bad(`A button with action "${action}" needs page_id.`);
  if (action === "web" && !url) bad('A button with action "web" needs url.');
}

/** Boş kalan sütuna yazı yazılabilsin. */
const filled = (blocks: StoredBlock[]) => (blocks.length ? blocks : [block("text")]);

/** Bloğun yapay zekâya gösterilen hâli, içindekiler dışında. */
function shown(tools: Tools, { id, type, props = {}, content, table }: StoredBlock): Record<string, unknown> {
  const text = type === "code" ? (content ?? []).map((item) => ("text" in item ? item.text : "")).join("") : inlineText(tools, content);
  const more = Object.entries(props).flatMap(([name, value]): [string, unknown][] => {
    if (name === "page") return [["page_id", value], ["page_title", nameOf(tools, tools.space.page(value as string))]];
    if (name === "file" || name === "raw" || name === "size") return [];
    if (name === "icon") {
      const icon = readIcon(value);
      return icon ? [["icon", icon]] : [];
    }
    return [[name, value]];
  });
  return {
    id,
    type,
    ...(text && { text }),
    ...Object.fromEntries(more),
    ...(table && {
      ...(table.headerRows && { header_row: true }),
      ...(table.headerColumns && { header_column: true }),
      rows: table.rows.map((row) => row.map((cell) => inlineText(tools, cell.content))),
    }),
  };
}

function readIcon(value: Json): string | undefined {
  try {
    const { emoji, name, color } = JSON.parse(value as string) as Record<string, string>;
    return emoji ?? (name && `${name}:${color}`);
  } catch {
    return undefined;
  }
}

/** Bloğun durduğu liste ve oradaki sırası. */
function placeOf(blocks: StoredBlock[], id: string, above?: StoredBlock): { list: StoredBlock[]; at: number; above?: StoredBlock } | undefined {
  for (const [at, one] of blocks.entries()) {
    if (one.id === id) return { list: blocks, at, above };
    const inside = one.children && placeOf(one.children, id, one);
    if (inside) return inside;
  }
  return undefined;
}
const find = (blocks: StoredBlock[], id: string) => placeOf(blocks, id) ?? bad(`No block with id "${id}" on this page. Use read_blocks again; nothing was changed.`);

export interface Where {
  after?: string;
  before?: string;
  inside?: string;
}
export const WHERE = {
  after: { type: "string", description: "Block id to put it after." },
  before: { type: "string", description: "Block id to put it before." },
  inside: { type: "string", description: "Block id to put it in, at the end: a toggle, list item, callout or column." },
} as const;

/** Blokları istenen yere koyar; yer verilmemişse sayfanın sonuna. */
export function put(blocks: StoredBlock[], added: StoredBlock[], { after, before, inside }: Where) {
  if ([after, before, inside].filter((each) => each !== undefined).length > 1) bad("Give only one of after, before and inside.");
  const columns = added.some(({ type }) => type === "columns");
  if (inside !== undefined) {
    const { list, at } = find(blocks, inside);
    const target = list[at]!;
    if (target.type !== "column" && !WRITTEN.includes(target.type)) bad(`Nothing can be put inside a ${target.type} block.`);
    if (columns && inColumn(blocks, inside)) bad("Columns cannot be inside columns.");
    const kept = target.type === "column" && target.children?.length === 1 && isEmpty(target.children[0]) ? [] : (target.children ?? []);
    target.children = [...kept, ...added];
    return;
  }
  const near = after ?? before;
  if (near === undefined) {
    if (isEmpty(blocks.at(-1))) blocks.pop();
    blocks.push(...added);
    return;
  }
  const { list, at } = find(blocks, near);
  if (list[at]!.type === "column") bad("Give the block next to it, or put it inside the column.");
  if (columns && inColumn(blocks, near)) bad("Columns cannot be inside columns.");
  list.splice(after === undefined ? at : at + 1, 0, ...added);
}

function inColumn(blocks: StoredBlock[], id: string): boolean {
  const place = placeOf(blocks, id);
  return !!place && (place.list[place.at]!.type === "column" || (!!place.above && inColumn(blocks, place.above.id)));
}

/** Boşalan liste ve sütun, düzenleyicinin beklediği hâlde bırakılır. */
function tidy({ above }: { above?: StoredBlock }) {
  if (!above || above.children?.length) return;
  if (above.type === "column") above.children = [block("text")];
  else delete above.children;
}

/** Markdown'da görünmeyen renk ve kenar notu bağı, aynı kalan sözlerde korunur. */
export function carry(before: StoredInline[] = [], after: StoredInline[]): StoredInline[] {
  let items = after;
  let from = 0;
  for (const old of before) {
    if (!("text" in old) || !old.text.trim() || !(old.note || old.color || old.background)) continue;
    const found = items.findIndex((item, i) => i >= from && "text" in item && item.text.includes(old.text));
    if (found < 0) continue;
    const item = items[found] as Extract<StoredInline, { text: string }>;
    const at = item.text.indexOf(old.text);
    const parts: StoredInline[] = [
      { ...item, text: item.text.slice(0, at) },
      { ...item, ...(old.note && { note: old.note }), ...(old.color && { color: old.color }), ...(old.background && { background: old.background }), text: old.text },
      { ...item, text: item.text.slice(at + old.text.length) },
    ].filter(({ text }) => text);
    items = [...items.slice(0, found), ...parts, ...items.slice(found + 1)];
    from = found + (at ? 2 : 1);
  }
  return items;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function change(tools: Tools, one: StoredBlock, { type = one.type, text, rows, ...rest }: Record<string, unknown> & { type?: string }) {
  if (!Object.hasOwn(KNOWN, one.type)) bad(`A ${one.type} block can only be moved or deleted.`);
  if (type !== one.type && !(WRITTEN.includes(one.type) && (WRITTEN.includes(type) || (type === "code" && !one.children?.length))) && !(one.type === "code" && WRITTEN.includes(type))) bad(`A ${one.type} block cannot become a ${type} block.`);
  if (rest.children !== undefined || rest.columns !== undefined) bad("Change the blocks inside by their own ids, or insert new ones with inside.");
  if (text !== undefined) {
    if (typeof text !== "string") return bad("text must be a string.");
    if (!WRITTEN.includes(type) && type !== "code") bad(`A ${type} block has no text.`);
    if (type === "code") one.content = writtenFrom(tools, type, text);
    else if (text !== inlineText(tools, one.content)) one.content = carry(one.content, writtenFrom(tools, type, text));
  } else if (type === "code" && one.type !== "code") one.content = writtenFrom(tools, type, (one.content ?? []).map((item) => ("text" in item ? item.text : inlineText(tools, [item]))).join(""));
  if (one.table) {
    const { header_row, header_column, ...more } = rest;
    propsFrom(tools, type, more);
    if (rows !== undefined) {
      const old = one.table;
      const next = tableBlock(cellsFrom(tools, rows)).table!;
      // Hücre sayıları aynıysa birleşik hücreler, renkler ve sütun genişlikleri yerinde kalır.
      const shape = (rows as string[][]).length === old.rows.length && old.rows.every((row, i) => row.length === (rows as string[][])[i]!.length);
      one.table = {
        ...old,
        columns: shape || next.columns.length === old.columns.length ? old.columns : next.columns,
        rows: (shape ? old.rows : next.rows).map((row, i) =>
          row.map((cell, j) => {
            const was = old.rows[i]?.[j];
            if (!shape && !was) return cell;
            const written = (rows as string[][])[i]![j] ?? "";
            const content = was && written === inlineText(tools, was.content) ? was.content : carry(was?.content, inlineFrom(tools, written));
            return { ...cell, content };
          }),
        ),
      };
    }
    for (const [given, name] of [[header_row, "headerRows"], [header_column, "headerColumns"]] as const) {
      if (given === undefined) continue;
      if (typeof given !== "boolean") bad("header_row and header_column must be true or false.");
      if (given) one.table[name] = 1;
      else delete one.table[name];
    }
    return;
  }
  if (rows !== undefined) bad(`A ${type} block has no rows.`);
  const changed = propsFrom(tools, type, rest);
  const kept = Object.entries(one.props ?? {}).filter(([name]) => type === one.type || LOOK.includes(name));
  const props = Object.fromEntries(Object.entries({ ...Object.fromEntries(kept), ...changed }).filter(([, value]) => value !== undefined)) as Record<string, Json>;
  if (type === "heading") props.level ??= 1;
  checkButton(type, props);
  one.type = type;
  if (Object.keys(props).length) one.props = props;
  else delete one.props;
}

const EDITS = ["update", "insert", "move", "delete"] as const;
type Edit = Where & { action: (typeof EDITS)[number]; id?: string; set?: Record<string, unknown>; blocks?: unknown };

/** Onay kartında gösterilen kısa hâl. */
const brief = (blocks: readonly StoredBlock[], tools: Tools, depth = 0): string =>
  blocks
    .map((one) => {
      const { id: _, type, text, ...rest } = shown(tools, one);
      const line = typeof text === "string" ? text : Array.isArray(rest.rows) ? (rest.rows as string[][]).map((row) => row.join(" | ")).join("\n") : String(rest.page_title ?? rest.tex ?? rest.url ?? rest.label ?? (type === "columns" || type === "column" ? "" : `(${type as string})`));
      return [line && `${"  ".repeat(depth)}${line}`, one.children && brief(one.children, tools, depth + 1)].filter(Boolean).join("\n");
    })
    .filter(Boolean)
    .join("\n");

const lineFor = (tools: Tools, one: StoredBlock) => brief([{ ...one, children: undefined }], tools).split("\n")[0] || `(${one.type})`;

/** Bütün değişiklikleri sırayla uygular. Biri olmazsa hata verir ve sayfaya hiç yazılmaz. */
function apply(tools: Tools, blocks: StoredBlock[], edits: Edit[]): { said: string[]; added: string[] } {
  const said: string[] = [];
  const added: string[] = [];
  const count = { left: MOST_ADDED };
  edits.forEach(({ action, id, set, blocks: given, ...where }, i) => {
    try {
      if (action === "insert") {
        const fresh = blocksOf(tools, given, false, count);
        if (!fresh.length) bad("blocks is empty.");
        put(blocks, fresh, where);
        added.push(...fresh.map((one) => one.id));
        said.push(`+ ${brief(fresh, tools)}`);
        return;
      }
      if (id === undefined) return bad(`${action} needs id.`);
      const place = find(blocks, id);
      const one = place.list[place.at]!;
      const name = lineFor(tools, one);
      if (one.type === "column") bad("A column cannot be changed by itself. Change the blocks in it, or delete the whole columns block.");
      if (action === "update") {
        if (!set || !Object.keys(set).length) return bad("update needs set, with the values to change.");
        change(tools, one, set);
        said.push(`${name}\n→ ${set.text === undefined && set.rows === undefined ? Object.entries(set).map(([key, value]) => `${key}: ${String(value)}`).join(", ") : brief([{ ...one, children: undefined }], tools)}`);
        return;
      }
      if (action === "move") {
        const near = where.after ?? where.before ?? where.inside;
        if (near === undefined) return bad("move needs after, before or inside.");
        if (near === id || placeOf(one.children ?? [], near)) bad("A block cannot be moved into itself.");
        find(blocks, near);
      }
      place.list.splice(place.at, 1);
      if (action === "move") {
        put(blocks, [one], where);
        said.push(`↕ ${name}`);
      } else said.push(`− ${brief([one], tools) || name}`);
      tidy(place);
    } catch (error) {
      throw error instanceof ToolError ? new ToolError(`edits[${i}]: ${error.message}`) : error;
    }
  });
  return { said, added };
}

const BLOCKS = { type: "array", minItems: 1, maxItems: MOST_ADDED, items: { type: "object", properties: { type: { type: "string", enum: Object.keys(KNOWN) } }, required: ["type"], additionalProperties: true } } as const;

/** Değişiklikleri bir kopyada dener; kullanıcı neyi onayladığını görür, olmayacak iş hiç sorulmaz. */
const planned = async (tools: Tools, id: string, edits: Edit[]) => apply(tools, (await contentOf(tools, textPage(tools, id).id)).blocks, edits).said.join("\n");

/** Yazı sayfası; okumak için kilidi sorulmaz. */
function readable(tools: Tools, given: string) {
  const page = livePage(tools, given);
  if (page.kind !== "page") bad(`"${page.title}" is a ${page.kind}, not a text page. Use the tools made for it.`);
  return page;
}

export const blockTools = [
  tool<{ page_id: string; block_id?: string; offset?: number }>({
    name: "read_blocks",
    group: "read",
    description: "Read a text page block by block, with block ids, colors and settings that Markdown does not show. One JSON object per line; blocks inside another are indented. Use it before edit_blocks. For just reading, read_page is shorter.",
    input: {
      type: "object",
      properties: { page_id: PAGE_ID, block_id: { type: "string", description: "Read only this block and what is inside it." }, offset: { type: "integer", minimum: 0, description: "How many lines to skip." } },
      required: ["page_id"],
    },
    run: async ({ page_id, block_id, offset = 0 }, tools) => {
      const page = readable(tools, page_id);
      const { blocks } = await contentOf(tools, page.id);
      const lines: string[] = [];
      const add = (list: StoredBlock[], depth: number) => {
        for (const one of list) {
          lines.push("  ".repeat(depth) + JSON.stringify(shown(tools, one)));
          if (one.children) add(one.children, depth + 1);
        }
      };
      if (block_id === undefined) add(blocks, 0);
      else {
        const { list, at } = find(blocks, block_id);
        add([list[at]!], 0);
      }
      if (!lines.length) return { text: "(empty page)" };
      let size = 0;
      const part = lines.slice(offset).filter((line, i) => (size += line.length + 1) <= MOST_TEXT || i === 0);
      const left = lines.length - offset - part.length;
      return { text: `${part.join("\n") || "(no more blocks)"}${left > 0 ? `\n(${left} more blocks. Read on with offset: ${offset + part.length})` : ""}` };
    },
  }),

  tool<{ page_id: string; blocks: unknown } & Where>({
    name: "add_blocks",
    group: "edit",
    description: `Add blocks to a text page, for things Markdown cannot hold: colors, columns, callouts, buttons, bookmarks, databases inside a page. At most ${MOST_ADDED} at a time. Without after, before or inside they go to the end.\n${FORMAT}`,
    input: { type: "object", properties: { page_id: PAGE_ID, blocks: BLOCKS, ...WHERE }, required: ["page_id", "blocks"] },
    about: async ({ page_id, blocks, ...where }, tools) => ({ title: tools.t("did.addBlocks", { page: nameOf(tools, textPage(tools, page_id)) }), detail: await planned(tools, page_id, [{ action: "insert", blocks, ...where }]) }),
    run: async ({ page_id, blocks: given, ...where }, tools) => {
      const page = textPage(tools, page_id);
      const added = blocksOf(tools, given);
      const { blocks } = await contentOf(tools, page.id);
      put(blocks, added, where);
      const undo = await putText(tools, page.id, { v: 1, blocks });
      return { text: `Added ${added.length} blocks to "${page.title}". Block ids: ${added.map(({ id }) => id).join(", ")}`, page: page.id, undo };
    },
  }),

  tool<{ page_id: string; edits: Edit[] }>({
    name: "edit_blocks",
    group: "edit",
    description: `Change, move, delete or insert blocks in a text page, by the ids from read_blocks. Edits run in order and either all happen or none. update changes only the values in set; the rest of the block stays. set may also give a new type.\n${FORMAT}`,
    input: {
      type: "object",
      properties: {
        page_id: PAGE_ID,
        edits: {
          type: "array",
          minItems: 1,
          maxItems: MOST_ADDED,
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: EDITS },
              id: { type: "string", description: "The block to update, move or delete." },
              set: { type: "object", additionalProperties: true, description: 'For update, e.g. {"text": "New text", "color": "red"}.' },
              blocks: { ...BLOCKS, description: "For insert." },
              ...WHERE,
            },
            required: ["action"],
          },
        },
      },
      required: ["page_id", "edits"],
    },
    about: async ({ page_id, edits }, tools) => ({ title: tools.t("did.editBlocks", { page: nameOf(tools, textPage(tools, page_id)), count: String(edits.length) }), detail: await planned(tools, page_id, edits) }),
    run: async ({ page_id, edits }, tools) => {
      const page = textPage(tools, page_id);
      const { blocks } = await contentOf(tools, page.id);
      const before = structuredClone(blocks);
      const { added } = apply(tools, blocks, edits);
      if (same(before, blocks)) return { text: "Nothing changed; the page already looked like that." };
      const undo = await putText(tools, page.id, { v: 1, blocks });
      return { text: `Made ${edits.length} edit${edits.length > 1 ? "s" : ""} in "${page.title}".${added.length ? ` New block ids: ${added.join(", ")}` : ""}`, page: page.id, undo };
    },
  }),
];
