import { around, BOARD, type Box, imageSize, isBox } from "../../board/model";
import { DATABASE, type FileValue, readFields, type Value, valueOf } from "../../database/model";
import { type ExportKind, kindsFor } from "../../export/save";
import { fileBlock } from "../../import/haul";
import { ToolError } from "../schema";
import { lineOf } from "../text";
import { contentOf, idOf, livePage, nameOf, openPage, PAGE_ID, putText, textPage, tool, type Tools, tracked } from "../tool";
import { put, WHERE, type Where } from "./blocks";
import { boardPage, changeBoard } from "./boards";
import { fieldOf } from "./databases";
import { parentFor } from "./pages";

const AT_ONCE = 4;
/** Resmin base64 yazısının en uzun hâli; yaklaşık 10 MB. */
const MOST_BASE64 = 14_000_000;
const SAVED = ["markdown", "pdf", "docx", "pptx", "xlsx", "csv", "html", "site", "png"] as const satisfies readonly (ExportKind | "png")[];
const PATH = 'Full path of a file in the user\'s home folder; may start with "~/". Hidden and system folders are closed.';

const fail = (error: unknown): never => {
  throw new ToolError(`The file could not be read: ${(error as { message?: string } | undefined)?.message ?? "unknown error"}`);
};

function imageFrom(data: string, name: string): File {
  const clean = data.replace(/^data:[^,]*,/, "").replace(/\s/g, "");
  try {
    return new File([Uint8Array.from(atob(clean), (char) => char.charCodeAt(0))], name);
  } catch {
    throw new ToolError("data is not valid base64.");
  }
}

interface NewImage extends Where {
  page_id: string;
  path?: string;
  data?: string;
  name?: string;
  caption?: string;
  width?: number;
  as?: "picture" | "cover" | "icon";
  field?: string;
  x?: number;
  y?: number;
}

const BOARD_GAP = 60;
const PLACE = { type: "number", minimum: -100_000, maximum: 100_000 } as const;
const isOnBoard = ({ space }: Tools, { page_id, as = "picture" }: NewImage) => as === "picture" && space.page(idOf(page_id))?.kind === BOARD;

/** Resmin gideceği yer: sayfanın yazısı, tahta, satırın dosya alanı, kapak ya da simge. */
function targetOf(tools: Tools, args: NewImage) {
  const { page_id, as = "picture", field, caption, width, x, y, after, before, inside } = args;
  const no = (given: Record<string, unknown>, where: string) => {
    const name = Object.keys(given).find((key) => given[key] !== undefined);
    if (name) throw new ToolError(`${name} is ${where}. Leave it out.`);
  };
  if (field !== undefined) {
    no({ as: args.as, caption, width, x, y, after, before, inside }, "not used with field");
    const page = openPage(tools, page_id);
    const home = page.parent === null ? undefined : tools.space.page(page.parent);
    if (home?.kind !== DATABASE) throw new ToolError(`"${page.title}" is not a database row, so it has no fields.`);
    openPage(tools, home.id);
    const found = fieldOf(readFields(home.fields), field);
    if (found.type !== "files") throw new ToolError(`"${found.name}" is a ${found.type} field, not a files field.`);
    return { kind: "field" as const, page, field: found };
  }
  if (as !== "picture") {
    no({ caption, width, x, y, after, before, inside }, "only for as: picture");
    return { kind: as, page: openPage(tools, page_id) };
  }
  if (isOnBoard(tools, args)) {
    no({ caption, after, before, inside }, "only for text pages");
    return { kind: "board" as const, page: boardPage(tools, page_id, openPage) };
  }
  no({ x, y }, "only for whiteboards");
  return { kind: "text" as const, page: textPage(tools, page_id) };
}

export const fileTools = [
  tool<NewImage>({
    name: "add_image",
    group: "edit",
    groupFor: (args, tools) => (typeof args.page_id === "string" && isOnBoard(tools, args) ? "draw" : "edit"),
    description: "Add a picture to a text page, a whiteboard or a files field of a database row, from a file path or from base64 data. Give one of path and data. On a text page it goes to the end unless after, before or inside is given. On a whiteboard give x and y, or it goes to the right of what is there. For a row's files field, page_id is the row and field is the name of the field. It can also become the page's cover or icon. Web addresses are not accepted.",
    input: {
      type: "object",
      properties: {
        page_id: PAGE_ID,
        path: { type: "string", description: PATH },
        data: { type: "string", maxLength: MOST_BASE64, description: "The picture as base64 (PNG, JPEG, GIF or WebP)." },
        name: { type: "string", maxLength: 200, description: "File name, for data." },
        caption: { type: "string", maxLength: 1000 },
        width: { type: "integer", minimum: 60, maximum: 2000, description: "Width in pixels on the page or board. Default: the picture's own; at most 420 on a board." },
        as: { type: "string", enum: ["picture", "cover", "icon"], description: "Default: picture, inside the text. cover and icon work on every kind of page." },
        field: { type: "string", description: "Database rows only: the files field that gets the picture." },
        x: { ...PLACE, description: "Whiteboards only: left edge. Give x and y together." },
        y: { ...PLACE, description: "Whiteboards only: top edge." },
        ...WHERE,
      },
      required: ["page_id"],
    },
    about: (args, tools) => {
      const { path, data, name, caption, x, y } = args;
      if ((path === undefined) === (data === undefined)) throw new ToolError("Give either path or data.");
      if ((x === undefined) !== (y === undefined)) throw new ToolError("Give x and y together, or leave both out.");
      return { title: tools.t("did.addImage", { page: nameOf(tools, targetOf(tools, args).page) }), detail: [path ?? name, caption].filter(Boolean).join("\n") || undefined };
    },
    run: async (args, tools) => {
      const { path, data, name = "image.png", caption, width, x, y, after, before, inside } = args;
      const where: Where = { ...(after !== undefined && { after }), ...(before !== undefined && { before }), ...(inside !== undefined && { inside }) };
      const { page, ...target } = targetOf(tools, args);
      // Yer yanlışsa resim boşuna saklanmasın.
      if (target.kind === "text") put((await contentOf(tools, page.id)).blocks, [], where);
      const file = path === undefined ? imageFrom(data!, name) : await tools.shell.read(path).catch(fail);
      const { id } = await tools.backend.addImage(file).catch(fail);
      // Resim okunurken sayfa kilitlenmiş ya da silinmiş olabilir.
      targetOf(tools, args);
      switch (target.kind) {
        case "cover":
        case "icon": {
          const { undo } = tracked(tools, () => tools.commands.change(page.id, { [target.kind]: { file: id } }));
          return { text: `The picture is now the ${target.kind} of "${page.title}".`, page: page.id, undo };
        }
        case "field": {
          const { field } = target;
          const old = (valueOf(tools.space.page(page.id)!, field) as FileValue[] | undefined) ?? [];
          const { undo } = tracked(tools, () => tools.commands.setValue(page.id, field.id, [...old, { file: id, name: file.name }] satisfies Value));
          return { text: `Added the picture to "${field.name}" of "${page.title}".`, page: page.id, undo };
        }
        case "board": {
          const size = imageSize((await tools.shell.measure(id)) ?? { w: 420, h: 280 }, width);
          let box!: Box;
          const { undo } = await changeBoard(tools, page.id, (items) => {
            const area = around(items.filter(isBox));
            box = { id: crypto.randomUUID(), type: "image", x: x ?? (area ? area.x + area.w + BOARD_GAP : 0), y: y ?? area?.y ?? 0, ...size, file: id };
            return [...items, box];
          });
          return { text: `Added the picture to the board "${page.title}" (item id: ${box.id}) at ${Math.round(box.x)},${Math.round(box.y)}, ${Math.round(box.w)}x${Math.round(box.h)}.`, page: page.id, undo };
        }
        case "text": {
          const { blocks } = await contentOf(tools, page.id);
          const added = { ...fileBlock(id, file.name, { caption, width }), type: "image" };
          put(blocks, [added], where);
          const undo = await putText(tools, page.id, { v: 1, blocks });
          return { text: `Added the picture to "${page.title}" (block id: ${added.id}).`, page: page.id, undo };
        }
      }
    },
  }),

  tool<{ page_id: string; offset?: number }>({
    name: "read_images",
    group: "read",
    description: `See the pictures and handwritten drawings on a page or board. ${AT_ONCE} at a time; continue with offset.`,
    input: { type: "object", properties: { page_id: PAGE_ID, offset: { type: "integer", minimum: 0 } }, required: ["page_id"] },
    run: async ({ page_id, offset = 0 }, tools) => {
      const page = livePage(tools, page_id);
      const { all, shown } = await tools.shell.pictures(page.id, offset, AT_ONCE);
      const asked = all.slice(offset, offset + AT_ONCE);
      if (!asked.length) return { text: all.length ? `There are only ${all.length} pictures.` : "No pictures on this page." };
      const left = all.length - offset - asked.length;
      const lost = asked.length - shown.length;
      return {
        text: `Pictures ${offset + 1}-${offset + asked.length} of ${all.length}: ${asked.map((name) => name || "untitled").join(", ")}.${lost ? ` ${lost} could not be opened.` : ""}${left ? ` See more with offset: ${offset + asked.length}.` : ""}`,
        images: shown,
      };
    },
  }),

  tool<{ page_id: string; format?: (typeof SAVED)[number] }>({
    name: "export_page",
    group: "create",
    description: "Save a page as a file in the user's Downloads folder. An existing file is never overwritten. Default: markdown. Text pages: markdown, pdf, docx, pptx, html, site. Spreadsheets and databases also: xlsx, csv. Whiteboards also: png.",
    input: { type: "object", properties: { page_id: PAGE_ID, format: { type: "string", enum: SAVED } }, required: ["page_id"] },
    about: ({ page_id, format = "markdown" }, tools) => {
      const page = livePage(tools, page_id);
      const kinds: string[] = [...kindsFor(page).filter((kind) => (SAVED as readonly string[]).includes(kind)), ...(page.kind === BOARD ? ["png"] : [])];
      if (!kinds.includes(format)) throw new ToolError(`A ${page.kind} cannot be saved as ${format}. Possible: ${kinds.join(", ")}.`);
      return { title: tools.t("did.export", { page: nameOf(tools, page), kind: format }) };
    },
    run: async ({ page_id, format = "markdown" }, tools) => {
      const page = livePage(tools, page_id);
      return { text: `Saved "${page.title}" to ${await tools.shell.save(page.id, format)}`, page: page.id };
    },
  }),

  tool<{ path: string; parent_id?: string }>({
    name: "import_file",
    group: "create",
    description: "Turn a file on this computer into pages: Markdown, text, HTML, Word, Excel, PowerPoint, CSV, Evernote (.enex), Google Keep (Takeout .zip), Bear (.bear2bk) or a .zip of them. The file itself does not change.",
    input: { type: "object", properties: { path: { type: "string", description: PATH }, parent_id: { type: "string", description: 'Id of the page to put it in, or "" for the top level.' } }, required: ["path"] },
    about: ({ path, parent_id }, tools) => {
      const parent = parentFor(tools, parent_id);
      return { title: tools.t("did.import"), detail: [path, parent && `→ ${nameOf(tools, tools.space.page(parent))}`].filter(Boolean).join("\n") };
    },
    run: async ({ path, parent_id }, tools) => {
      const { space, commands, shell } = tools;
      const parent = parentFor(tools, parent_id);
      const { roots, pages, skipped } = await shell.bring(await shell.read(path).catch(fail));
      if (!roots.length) throw new ToolError(`Nothing could be imported from this file${skipped.length ? ` (${skipped.map(({ reason }) => reason).join(", ")})` : ""}.`);
      if (parent) for (const id of roots) commands.change(id, { parent, position: space.positionAt(parent, space.children(parent).length, id) });
      const listed = roots.slice(0, 20).map((id) => `- ${lineOf(tools, space.page(id)!)}`);
      return {
        text: `Imported ${pages} page${pages > 1 ? "s" : ""}.${skipped.length ? ` Left out: ${skipped.slice(0, 10).map(({ path: left, reason }) => `${left} (${reason})`).join(", ")}${skipped.length > 10 ? `, and ${skipped.length - 10} more` : ""}.` : ""}\n${listed.join("\n")}${roots.length > 20 ? `\n(${roots.length - 20} more)` : ""}`,
        page: roots[0],
        undo: () => {
          const live = roots.filter((id) => space.isLive(id));
          commands.group(() => live.forEach((id) => commands.trashPage(id)));
          return live.length > 0;
        },
      };
    },
  }),
];
