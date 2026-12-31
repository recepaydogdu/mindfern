import { DATABASE, readFields, valueOf } from "../../database/model";
import { textOf } from "../../database/values";
import type { StoredBlock } from "../../editor/format";
import { newCover, PAGE_FONTS, PAGE_PAPERS, type PagePaper, type PageStyle, readCover, readStyle, TAG_COLORS } from "../../store/look";
import { CHOICES, type Choices } from "../../theme/look";
import { clearParts, isStarterRow, starterOf } from "../../samples/starter";
import type { Json, Page, PagePatch } from "../../store/types";
import { PAGE_ICONS } from "../../ui/icons";
import { align } from "../align";
import { ToolError } from "../schema";
import { blocksFrom, lineOf, pathOf, readText, seenAs } from "../text";
import { contentOf, livePage, nameOf, openPage, PAGE_ID, textPage, tool, type Tools, tracked, writer } from "../tool";

/** Bir okumada verilen en çok harf; kalanı `offset` ile istenir. */
const MOST_TEXT = 60_000;
const MOST_LISTED = 300;
const MARKDOWN = { type: "string", maxLength: 400_000, description: "Markdown. Headings start at #. Link to another page with [title](mindfern://page/<id>). - [ ] makes a to-do. $$…$$ makes a formula." } as const;
const PARENT = { type: "string", description: 'Id of the page to put it in, or "" for the top level.' } as const;

const isoDay = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

/** Üst sayfa; boşsa en üst düzey. */
export function parentFor(tools: Tools, given: string | undefined): string | null {
  if (!given) return null;
  const page = livePage(tools, given);
  if (page.kind === DATABASE) throw new ToolError(`"${page.title}" is a database. Use add_row to add a row to it.`);
  return page.id;
}

/** `🌿`, `leaf` ya da `leaf:green`. */
export function iconFrom(given: string): Json {
  if (!given) return null;
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(given)) return { emoji: given };
  const [name = "", color = "gray"] = given.split(":");
  if (!Object.hasOwn(PAGE_ICONS, name)) throw new ToolError(`Unknown icon "${name}". Use an emoji, or one of: ${Object.keys(PAGE_ICONS).join(", ")}.`);
  if (!TAG_COLORS.includes(color as (typeof TAG_COLORS)[number])) throw new ToolError(`Unknown color "${color}". Known: ${TAG_COLORS.join(", ")}.`);
  return { name, color };
}
const ICON = { type: "string", description: 'An emoji, or an icon name with an optional color such as "book:blue". "" removes the icon.' } as const;

export const isEmpty = (block: StoredBlock | undefined) => block?.type === "text" && !block.content?.length && !block.children?.length;

export const pageTools = [
  tool<{ query: string; limit?: number }>({
    name: "search_notes",
    group: "read",
    description: "Search all pages by words in the title or text. Every word must match; the start of a word is enough. Returns page ids and the matching lines.",
    input: { type: "object", properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 50 } }, required: ["query"] },
    run: async ({ query, limit = 20 }, tools) => {
      const { space, backend } = tools;
      if (!query.trim()) throw new ToolError("query is empty.");
      // Son yazılanlar henüz diske gitmemiş olabilir.
      await space.saver.flush();
      const hits = (await backend.search(query)).filter(({ id }) => space.isLive(id));
      if (!hits.length) return { text: "No page matches. Try fewer or shorter words." };
      const shown = hits.slice(0, limit).map(({ id, lines }) => {
        const page = space.page(id)!;
        const path = pathOf(tools, page);
        return [`- ${lineOf(tools, page)}${path && ` in ${path}`}`, ...lines.map((line) => `    ${line.slice(0, 300)}`)].join("\n");
      });
      return { text: `${shown.join("\n")}${hits.length > limit ? `\n(${hits.length - limit} more pages match.)` : ""}` };
    },
  }),

  tool<{ page_id: string; offset?: number }>({
    name: "read_page",
    group: "read",
    description: `Read a page as Markdown, with its properties and the pages inside it. Works for text pages, databases, boards and spreadsheets. At most ${MOST_TEXT} characters at a time; continue with offset.`,
    input: { type: "object", properties: { page_id: PAGE_ID, offset: { type: "integer", minimum: 0 } }, required: ["page_id"] },
    run: async ({ page_id, offset = 0 }, tools) => {
      const { space } = tools;
      const page = livePage(tools, page_id);
      const text = await readText(tools, page);
      const part = text.slice(offset, offset + MOST_TEXT);
      const inside = page.kind === DATABASE ? [] : space.children(page.id);
      const path = pathOf(tools, page);
      const about = [`# ${nameOf(tools, page)}`, `id: ${page.id} · ${page.kind}${path && ` · in ${path}`} · edited ${isoDay(page.edited_at)} UTC${page.locked ? " · locked" : ""}`];
      if (inside.length) about.push(`Pages inside:\n${inside.slice(0, 50).map((each) => `- ${lineOf(tools, each)}`).join("\n")}${inside.length > 50 ? `\n(${inside.length - 50} more; use list_pages)` : ""}`);
      const mark = starterOf(page);
      if (mark && (isStarterRow(page) || clearParts(await space.content(page.id), mark).gone)) about.push("Some or all of this page is sample content that came with the app, not written by the user.");
      const left = text.length - offset - part.length;
      return { text: `${about.join("\n")}\n\n---\n\n${part || "(empty)"}${left > 0 ? `\n\n---\n(${left} more characters. Read on with offset: ${offset + part.length})` : ""}` };
    },
  }),

  tool<{ parent_id?: string; depth?: number }>({
    name: "list_pages",
    group: "read",
    description: "List pages as a tree, with their ids. Without parent_id it starts at the top level. Rows of a database are listed only when parent_id is that database.",
    input: { type: "object", properties: { parent_id: PARENT, depth: { type: "integer", minimum: 1, maximum: 6, description: "How many levels to show. Default 2." } } },
    run: ({ parent_id, depth = 2 }, tools) => {
      const lines: string[] = [];
      let left = 0;
      const add = (parent: string | null, level: number) => {
        for (const page of tools.space.children(parent)) {
          if (lines.length < MOST_LISTED) lines.push(`${"  ".repeat(level)}- ${lineOf(tools, page)}`);
          else left++;
          if (level + 1 < depth && page.kind !== DATABASE) add(page.id, level + 1);
        }
      };
      add(parent_id ? livePage(tools, parent_id).id : null, 0);
      return { text: lines.length ? `${lines.join("\n")}${left ? `\n(${left} more. Give a parent_id to narrow it down.)` : ""}` : "No pages here." };
    },
  }),

  tool<{ title: string; markdown?: string; parent_id?: string; icon?: string }>({
    name: "create_page",
    group: "create",
    description: "Create a text page, optionally with content. Use create_database, create_sheet or draw_board for other kinds.",
    input: { type: "object", properties: { title: { type: "string", maxLength: 500 }, markdown: MARKDOWN, parent_id: PARENT, icon: ICON }, required: ["title"] },
    about: ({ title, markdown, parent_id, icon }, tools) => {
      const parent = parentFor(tools, parent_id);
      if (icon) iconFrom(icon);
      return { title: tools.t(parent ? "did.createIn" : "did.create", { page: title || tools.t("page.untitled"), parent: nameOf(tools, parent ? tools.space.page(parent) : undefined) }), detail: markdown };
    },
    run: ({ title, markdown = "", parent_id, icon }, tools) => {
      const { commands, space } = tools;
      const id = commands.createPage({ ...tools.newLook(), title, parent: parentFor(tools, parent_id), ...(icon !== undefined && { icon: iconFrom(icon) }) });
      if (markdown.trim()) space.putContent(id, { v: 1, blocks: blocksFrom(tools, markdown) } as unknown as Json);
      return { text: `Created "${title}" (id: ${id}).`, page: id, undo: () => space.isLive(id) && commands.trashPage(id) && true };
    },
  }),

  writer<{ page_id: string; markdown: string }>({
    name: "append_to_page",
    group: "edit",
    description: "Add content to the end of a text page. What is already there does not change.",
    input: { type: "object", properties: { page_id: PAGE_ID, markdown: MARKDOWN }, required: ["page_id", "markdown"] },
    about: ({ page_id, markdown }, tools) => ({ title: tools.t("did.append", { page: nameOf(tools, textPage(tools, page_id)) }), detail: markdown }),
    plan: async ({ page_id, markdown }, tools) => {
      const page = textPage(tools, page_id);
      const added = blocksFrom(tools, markdown);
      if (!added.length) throw new ToolError("markdown is empty.");
      const before = await contentOf(tools, page.id);
      const kept = isEmpty(before.blocks.at(-1)) ? before.blocks.slice(0, -1) : before.blocks;
      return { page: page.id, before, after: { v: 1, blocks: [...kept, ...added] }, said: `Added ${added.length} blocks to the end of "${page.title}".` };
    },
  }),

  writer<{ page_id: string; markdown: string }>({
    name: "rewrite_page",
    group: "edit",
    description:
      "Replace the whole content of a text page. Most blocks you leave as they are keep everything they have. Toggles, callouts, columns, synced blocks and tables of contents are lost, and so are the colors in lines you change, so prefer append_to_page, replace_text or edit_blocks for small changes. To keep pictures and files, keep their mindfern://file/ links from read_page. The old version stays in the page history.",
    input: { type: "object", properties: { page_id: PAGE_ID, markdown: MARKDOWN }, required: ["page_id", "markdown"] },
    about: ({ page_id, markdown }, tools) => ({ title: tools.t("did.rewrite", { page: nameOf(tools, textPage(tools, page_id)) }), detail: markdown }),
    plan: async ({ page_id, markdown }, tools) => {
      const page = textPage(tools, page_id);
      const before = await contentOf(tools, page.id);
      const fresh = blocksFrom(tools, markdown);
      return { page: page.id, before, after: { v: 1, blocks: align(before.blocks, fresh, await seenAs(tools, before.blocks, fresh)) }, said: `Rewrote "${page.title}".` };
    },
  }),

  writer<{ page_id: string; find: string; replace: string; all?: boolean }>({
    name: "replace_text",
    group: "edit",
    description: "Replace exact text in a text page and keep its formatting. find must be inside one block and match upper and lower case. If it appears more than once, set all to true or give a longer text.",
    input: { type: "object", properties: { page_id: PAGE_ID, find: { type: "string", maxLength: 20_000 }, replace: { type: "string", maxLength: 100_000 }, all: { type: "boolean" } }, required: ["page_id", "find", "replace"] },
    about: ({ page_id, find, replace }, tools) => ({ title: tools.t("did.replace", { page: nameOf(tools, textPage(tools, page_id)) }), detail: `${find}\n→ ${replace}` }),
    plan: async ({ page_id, find, replace, all = false }, tools) => {
      const page = textPage(tools, page_id);
      if (!find) throw new ToolError("find is empty.");
      const before = await contentOf(tools, page.id);
      const after = structuredClone(before);
      const count = replaceIn(after.blocks, find, replace);
      if (!count) throw new ToolError(`"${find.slice(0, 200)}" is not in this page. Read the page again; the text must match exactly and be inside one block.`);
      if (count > 1 && !all) throw new ToolError(`It appears ${count} times. Set all to true, or give a longer text that appears once.`);
      return { page: page.id, before, after, said: `Replaced ${count} time${count > 1 ? "s" : ""} in "${page.title}".` };
    },
  }),

  tool<{ page_id: string; title?: string; icon?: string; parent_id?: string; index?: number; pinned?: boolean }>({
    name: "update_page",
    group: "edit",
    description: "Change a page's title, icon, place or pin. Give only what should change. index is the 0-based place among its new neighbors; without it the page goes to the end.",
    input: {
      type: "object",
      properties: { page_id: PAGE_ID, title: { type: "string", maxLength: 500 }, icon: ICON, parent_id: PARENT, index: { type: "integer", minimum: 0 }, pinned: { type: "boolean" } },
      required: ["page_id"],
    },
    about: ({ page_id, title, parent_id, icon }, tools) => {
      const page = nameOf(tools, openPage(tools, page_id));
      if (icon) iconFrom(icon);
      const to = parent_id === undefined ? undefined : parentFor(tools, parent_id);
      return {
        title: tools.t("did.update", { page }),
        detail: [title !== undefined && `${page} → ${title}`, to !== undefined && `→ ${to ? nameOf(tools, tools.space.page(to)) : tools.t("sidebar.pages")}`, icon].filter(Boolean).join("\n") || undefined,
      };
    },
    run: ({ page_id, title, icon, parent_id, index, pinned }, tools) => {
      const { space, commands } = tools;
      const page = openPage(tools, page_id);
      const set: PagePatch = {};
      if (title !== undefined) set.title = title;
      if (icon !== undefined) set.icon = iconFrom(icon);
      if (pinned !== undefined) set.pinned = pinned;
      if (parent_id !== undefined || index !== undefined) {
        const parent = parent_id === undefined ? page.parent : parentFor(tools, parent_id);
        if (parent !== null && space.isInside(parent, page.id)) throw new ToolError("A page cannot be moved into itself.");
        set.parent = parent;
        set.position = space.positionAt(parent, index ?? space.children(parent).length, page.id);
      }
      if (!Object.keys(set).length) throw new ToolError("Nothing to change. Give title, icon, parent_id, index or pinned.");
      return { text: `Updated "${title ?? page.title}".`, page: page.id, undo: tracked(tools, () => commands.change(page.id, title === undefined ? set : { ...set, edited_at: Date.now() })).undo };
    },
  }),

  tool<{ page_id: string; font?: (typeof PAGE_FONTS)[number]; small?: boolean; wide?: boolean; paper?: PagePaper | "app"; lines?: Choices["lines"] | "app"; cover?: string }>({
    name: "style_page",
    group: "edit",
    description: "Change how a page looks: font, small text, full width, paper and cover.",
    input: {
      type: "object",
      properties: {
        page_id: PAGE_ID,
        font: { type: "string", enum: PAGE_FONTS },
        small: { type: "boolean" },
        wide: { type: "boolean" },
        paper: { type: "string", enum: ["app", ...PAGE_PAPERS], description: `Paper colors of this page only. "app" follows the app, "night" is always dark.` },
        lines: { type: "string", enum: ["app", ...CHOICES.lines] },
        cover: { type: "string", description: `"none", "new" for a random drawing, or two colors such as "green:amber". Colors: ${TAG_COLORS.join(", ")}.` },
      },
      required: ["page_id"],
    },
    about: ({ page_id }, tools) => ({ title: tools.t("did.style", { page: nameOf(tools, openPage(tools, page_id)) }) }),
    run: ({ page_id, cover, paper, lines, ...rest }, tools) => {
      const page = openPage(tools, page_id);
      const set: PagePatch = {};
      const style: Partial<PageStyle> = { ...rest, ...(paper && { paper: paper === "app" ? undefined : paper }), ...(lines && { lines: lines === "app" ? undefined : lines }) };
      if (Object.keys(style).length) set.style = { ...readStyle(page.style), ...style };
      if (cover === "none") set.cover = null;
      else if (cover === "new") set.cover = newCover() as unknown as Json;
      else if (cover !== undefined) {
        const [first, second] = cover.split(":").map((name) => TAG_COLORS.find((color) => color === name));
        if (!first || !second) throw new ToolError(`cover must be "none", "new" or two of these colors joined with ":": ${TAG_COLORS.join(", ")}.`);
        const old = readCover(page.cover);
        set.cover = { ...newCover(), ...(old && "seed" in old && { seed: old.seed }), first, second } as unknown as Json;
      }
      if (!Object.keys(set).length) throw new ToolError("Nothing to change. Give font, small, wide, paper, lines or cover.");
      return { text: `Changed the look of "${page.title}".`, page: page.id, undo: tracked(tools, () => tools.commands.change(page.id, set)).undo };
    },
  }),

  tool<{ page_id: string }>({
    name: "duplicate_page",
    group: "create",
    description: "Copy a page with everything inside it. The copy is placed right after the original.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    about: ({ page_id }, tools) => ({ title: tools.t("did.duplicate", { page: nameOf(tools, livePage(tools, page_id)) }) }),
    run: async ({ page_id }, tools) => {
      const { commands, space, t } = tools;
      const page = livePage(tools, page_id);
      const id = await commands.duplicatePage(page.id, (title) => t("page.copyName", { title: title || t("page.untitled") }));
      return { text: `Copied as "${space.page(id)!.title}" (id: ${id}).`, page: id, undo: () => space.isLive(id) && commands.trashPage(id) && true };
    },
  }),

  tool<{ page_id: string; block_id?: string }>({
    name: "open_page",
    group: "read",
    description: "Show a page to the user in the Mindfern window. Use it only when the user asks to see or open something.",
    input: { type: "object", properties: { page_id: PAGE_ID, block_id: { type: "string" } }, required: ["page_id"] },
    run: ({ page_id, block_id }, tools) => {
      const page = livePage(tools, page_id);
      tools.shell.open(page.id, block_id);
      return { text: `Opened "${page.title}".` };
    },
  }),

  tool<{ page_id: string }>({
    name: "trash_page",
    group: "trash",
    description: "Move a page and everything inside it to the trash. It can be restored with restore_page.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    about: ({ page_id }, tools) => {
      const page = openPage(tools, page_id);
      const inside = tools.space.below(page.id).length;
      return { title: tools.t("did.trash", { page: nameOf(tools, page) }), detail: inside ? tools.t("did.withInside", { count: String(inside) }) : undefined };
    },
    run: ({ page_id }, tools) => {
      const page = openPage(tools, page_id);
      return { text: `Moved "${page.title}" to the trash.`, undo: tools.commands.trashPage(page.id) };
    },
  }),

  tool<Record<string, never>>({
    name: "list_trash",
    group: "read",
    description: "List what is in the trash, newest first.",
    input: { type: "object", properties: {} },
    run: (_, tools) => {
      const items = tools.space.trash().filter(({ page }) => page.kind !== "synced");
      const lines = items.slice(0, MOST_LISTED).map(({ page, inside }) => `- ${nameOf(tools, page)} (${page.kind}, id: ${page.id}${inside.length ? `, with ${inside.length} pages inside` : ""}) trashed ${isoDay(page.trashed_at!)} UTC`);
      return { text: lines.length ? `${lines.join("\n")}${items.length > lines.length ? `\n(${items.length - lines.length} more)` : ""}` : "The trash is empty." };
    },
  }),

  tool<{ page_id: string }>({
    name: "restore_page",
    group: "trash",
    description: "Bring a page back from the trash, with everything that was trashed together with it.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    about: ({ page_id }, tools) => ({ title: tools.t("did.restore", { page: nameOf(tools, trashed(tools, page_id)) }) }),
    run: ({ page_id }, tools) => {
      const page = trashed(tools, page_id);
      const { revert } = tools.commands.group(() => tools.commands.restorePage(page.id));
      return { text: `Restored "${page.title}".`, page: page.id, undo: revert };
    },
  }),

  tool<{ page_id: string }>({
    name: "erase_page",
    group: "erase",
    description: "Delete a page in the trash forever, with everything trashed together with it. This CANNOT be undone. Only do this when the user clearly asked for permanent deletion.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    about: ({ page_id }, tools) => {
      const { inside, page } = trashItem(tools, page_id);
      return { title: tools.t("did.erase", { page: nameOf(tools, page) }), detail: inside.length ? tools.t("did.withInside", { count: String(inside.length) }) : undefined };
    },
    run: ({ page_id }, tools) => {
      const { page } = trashItem(tools, page_id);
      tools.commands.eraseTrash(page.id);
      return { text: `Deleted "${page.title}" forever.` };
    },
  }),
];

function trashed({ space }: Tools, id: string): Page {
  const page = space.page(id);
  if (!page || page.trashed_at === null) throw new ToolError(`No page with id "${id}" in the trash. Use list_trash.`);
  return page;
}
function trashItem(tools: Tools, id: string) {
  const item = tools.space.trash().find(({ page }) => page.id === id);
  if (!item) throw new ToolError(`"${trashed(tools, id).title}" was trashed inside another page. Use the id shown by list_trash.`);
  return item;
}

/** Blokların yazılarında arar ve değiştirir; bulunan yerin biçimi, başladığı parçadan alınır. */
export function replaceIn(blocks: StoredBlock[], find: string, replace: string): number {
  let count = 0;
  const change = (items: StoredBlock["content"] = []) => {
    // Sayfa ve tarih parçaları yazı sayılmaz; aralarındaki yazılar ayrı ayrı aranır.
    for (let start = 0; start < items.length; start++) {
      if (!("text" in items[start]!)) continue;
      let end = start;
      while (end < items.length && "text" in items[end]!) end++;
      const run = items.slice(start, end) as { text: string }[];
      const whole = run.map(({ text }) => text).join("");
      const found: number[] = [];
      for (let at = whole.indexOf(find); at >= 0; at = whole.indexOf(find, at + find.length)) found.push(at);
      count += found.length;
      for (const at of found.reverse()) {
        let from = 0;
        let first = true;
        for (const part of run) {
          const [a, b] = [Math.max(at - from, 0), Math.min(at + find.length - from, part.text.length)];
          from += part.text.length;
          if (a >= b) continue;
          part.text = part.text.slice(0, a) + (first ? replace : "") + part.text.slice(b);
          first = false;
        }
      }
      if (found.length) {
        const kept = run.filter(({ text }) => text);
        items.splice(start, end - start, ...(kept as typeof items));
        end = start + kept.length;
      }
      start = end;
    }
  };
  const visit = (block: StoredBlock) => {
    change(block.content);
    for (const cell of block.table?.rows.flat() ?? []) change(cell.content);
    block.children?.forEach(visit);
  };
  blocks.forEach(visit);
  return count;
}

/** Satırın değerleri, alan adlarıyla. */
export const rowValues = (row: Page, database: Page, language: string) =>
  readFields(database.fields).flatMap((field) => (valueOf(row, field) === undefined ? [] : [`${field.name}: ${textOf(row, field, language)}`]));
