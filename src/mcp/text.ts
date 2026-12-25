import { DATABASE } from "../database/model";
import { readPageLink, type StoredBlock } from "../editor/format";
import { toMarkdown } from "../export/markdown";
import { readMarkdown } from "../import/markdown";
import type { Page } from "../store/types";
import { nameOf, type Tools } from "./tool";

const FILE = /^mindfern:\/\/file\/([0-9a-f]{64})(?:\/([^?#]*))?/;
export const pageAddress = (id: string) => `mindfern://page/${id}`;
const fileAddress = (id: string, name: string) => `mindfern://file/${id}/${encodeURIComponent(name).replace(/[()]/g, (char) => (char === "(" ? "%28" : "%29"))}`;

/** Sayfanın yapay zekâya verilen hâli. Bağlantılar sayfa ve dosya kimliklerini taşır. */
export async function readText({ space, language, t }: Tools, page: Page): Promise<string> {
  const names = { untitled: t("page.untitled"), name: t("field.title"), files: "files", language };
  const { texts } = await toMarkdown(space, [page], names, undefined, {
    page: (id) => (space.isLive(id) ? pageAddress(id) : undefined),
    file: fileAddress,
  });
  const text = texts.find(({ path }) => path.endsWith(".md"))!.text;
  // İlk satırdaki sayfa adı ayrıca söylenir.
  return text.replace(/^# .*\n+/, "").trimEnd();
}

/** Markdown'ı bloklara çevirir; `mindfern://` adresleri sayfaya ve saklanan dosyaya bağlanır. */
export function blocksFrom({ space, t }: Tools, markdown: string): StoredBlock[] {
  const { blocks } = readMarkdown(markdown, {
    to: (href) => {
      const linked = readPageLink(href);
      const page = linked && space.page(linked.page);
      if (page) return { page: page.id, title: nameOf({ t }, page) };
      const [, file, name] = FILE.exec(href) ?? [];
      return file ? { file, name: decode(name) || "file", size: 0 } : undefined;
    },
    lost: () => {},
  });
  return blocks;
}

const decode = (text = "") => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Listede bir satır: ad, tür, kimlik. */
export function lineOf(tools: Tools, page: Page): string {
  const inside = tools.space.children(page.id).length;
  const home = page.parent === null ? undefined : tools.space.page(page.parent);
  const kind = home?.kind === DATABASE ? "row" : page.kind;
  return `${nameOf(tools, page)} (${kind}, id: ${page.id}${inside ? `, ${inside} ${page.kind === DATABASE ? "rows" : "inside"}` : ""})`;
}

/** Üst sayfaların adları. */
export function pathOf(tools: Tools, page: Page): string {
  const names: string[] = [];
  const seen = new Set<string>([page.id]);
  for (let id = tools.space.parentOf(page); id && !seen.has(id); ) {
    const above = tools.space.page(id)!;
    seen.add(id);
    names.unshift(nameOf(tools, above));
    id = tools.space.parentOf(above);
  }
  return names.join(" / ");
}
