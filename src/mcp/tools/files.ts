import { type ExportKind, kindsFor } from "../../export/save";
import { fileBlock } from "../../import/haul";
import { ToolError } from "../schema";
import { lineOf } from "../text";
import { contentOf, livePage, nameOf, openPage, PAGE_ID, putText, textPage, tool, tracked } from "../tool";
import { put, WHERE, type Where } from "./blocks";
import { parentFor } from "./pages";

const AT_ONCE = 4;
/** Resmin base64 yazısının en uzun hâli; yaklaşık 10 MB. */
const MOST_BASE64 = 14_000_000;
const SAVED = ["markdown", "pdf", "docx", "pptx", "xlsx", "csv", "html", "site"] as const satisfies readonly ExportKind[];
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

export const fileTools = [
  tool<{ page_id: string; path?: string; data?: string; name?: string; caption?: string; width?: number; as?: "picture" | "cover" | "icon" } & Where>({
    name: "add_image",
    group: "edit",
    description: "Add a picture to a text page, from a file path or from base64 data. Give one of path and data. Without after, before or inside it goes to the end. It can also become the page's cover or icon. Web addresses are not accepted.",
    input: {
      type: "object",
      properties: {
        page_id: PAGE_ID,
        path: { type: "string", description: PATH },
        data: { type: "string", maxLength: MOST_BASE64, description: "The picture as base64 (PNG, JPEG, GIF or WebP)." },
        name: { type: "string", maxLength: 200, description: "File name, for data." },
        caption: { type: "string", maxLength: 1000 },
        width: { type: "integer", minimum: 60, maximum: 2000, description: "Width on the page in pixels. Default: the picture's own." },
        as: { type: "string", enum: ["picture", "cover", "icon"], description: "Default: picture, inside the text. cover and icon work on every kind of page." },
        ...WHERE,
      },
      required: ["page_id"],
    },
    about: ({ page_id, path, data, name, caption, as }, tools) => {
      if ((path === undefined) === (data === undefined)) throw new ToolError("Give either path or data.");
      return { title: tools.t("did.addImage", { page: nameOf(tools, as && as !== "picture" ? livePage(tools, page_id) : textPage(tools, page_id)) }), detail: [path ?? name, caption].filter(Boolean).join("\n") || undefined };
    },
    run: async ({ page_id, path, data, name = "image.png", caption, width, as = "picture", ...where }, tools) => {
      if (as !== "picture") {
        const page = openPage(tools, page_id);
        const { id } = await tools.backend.addImage(path === undefined ? imageFrom(data!, name) : await tools.shell.read(path).catch(fail)).catch(fail);
        const { undo } = tracked(tools, () => tools.commands.change(page.id, { [as]: { file: id } }));
        return { text: `The picture is now the ${as} of "${page.title}".`, page: page.id, undo };
      }
      const page = textPage(tools, page_id);
      const { blocks } = await contentOf(tools, page.id);
      // Yer yanlışsa resim boşuna saklanmasın.
      put(structuredClone(blocks), [], where);
      const file = path === undefined ? imageFrom(data!, name) : await tools.shell.read(path).catch(fail);
      const { id } = await tools.backend.addImage(file).catch(fail);
      const added = { ...fileBlock(id, file.name, { caption, width }), type: "image" };
      put(blocks, [added], where);
      const undo = await putText(tools, page.id, { v: 1, blocks });
      return { text: `Added the picture to "${page.title}" (block id: ${added.id}).`, page: page.id, undo };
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
    description: "Save a page as a file in the user's Downloads folder. An existing file is never overwritten. Default: markdown. Text pages: markdown, pdf, docx, pptx, html, site. Spreadsheets and databases also: xlsx, csv.",
    input: { type: "object", properties: { page_id: PAGE_ID, format: { type: "string", enum: SAVED } }, required: ["page_id"] },
    about: ({ page_id, format = "markdown" }, tools) => {
      const page = livePage(tools, page_id);
      const kinds = kindsFor(page).filter((kind) => (SAVED as readonly string[]).includes(kind));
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
    description: "Turn a file on this computer into pages: Markdown, text, HTML, Word, Excel, PowerPoint, CSV, Evernote (.enex) or a .zip of them. The file itself does not change.",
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
