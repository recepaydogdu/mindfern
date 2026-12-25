import { DATABASE } from "../database/model";
import { readPageLink, type StoredBlock, type StoredInline } from "../editor/format";
import { inline, toMarkdown } from "../export/markdown";
import { type MarkdownLinks, readInline, readMarkdown } from "../import/markdown";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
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

/** Bir sayfanın parçası olan blokların Markdown hâli. */
export function blocksText(tools: Tools, blocks: StoredBlock[]): Promise<string> {
  const page = { id: crypto.randomUUID(), kind: "page", title: "", parent: null, props: null, cover: null, icon: null } as Page;
  const { space } = tools;
  const alone = Object.create(space, {
    content: { value: async (id: string) => (id === page.id ? { v: 1, blocks } : space.content(id)) },
    parentOf: { value: (each: Page) => (each.id === page.id ? null : space.parentOf(each)) },
  }) as Workspace;
  return readText({ ...tools, space: alone }, page);
}

/** Markdown'ı bloklara çevirir; `mindfern://` adresleri sayfaya ve saklanan dosyaya bağlanır. */
export const blocksFrom = (tools: Tools, markdown: string): StoredBlock[] => readMarkdown(markdown, linksOf(tools)).blocks;
export const inlineFrom = (tools: Tools, text: string): StoredInline[] => readInline(text, linksOf(tools));
export const inlineText = (tools: Tools, items: StoredInline[] | undefined) =>
  inline(items, { title: (id) => nameOf(tools, tools.space.page(id)), page: (id) => (tools.space.isLive(id) ? pageAddress(id) : undefined) });

const linksOf = ({ space, t }: Tools): MarkdownLinks => ({
  to: (href) => {
    const linked = readPageLink(href);
    const page = linked && space.page(linked.page);
    if (page) return { page: page.id, title: nameOf({ t }, page) };
    const [, file, name] = FILE.exec(href) ?? [];
    return file ? { file, name: decode(name) || "file", size: 0 } : undefined;
  },
  lost: () => {},
});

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
