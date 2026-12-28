import { DATABASE } from "../database/model";
import { resolveFields, rowsOf } from "../database/compute";
import { toCsv, toXlsx } from "../database/sheet";
import { INK } from "../ink/model";
import { SHEET, isSheets, readSheets } from "../sheet/model";
import { backend, type TextFile } from "../store/backend";
import type { Page } from "../store/types";
import { SYNCED, type Workspace } from "../store/workspace";
import { gather, type PaperNames } from "./gather";
import { toHtml, toPlainText } from "./html";
import { fileName, toMarkdown, unique } from "./markdown";
import { loadPictures } from "./pictures";
import { abilities } from "../shell/abilities";

export type ExportKind = "pdf" | "docx" | "pptx" | "xlsx" | "csv" | "markdown" | "html" | "site" | "print" | "mail";

/** Sayfanın türüne uyan biçimler; en çok işe yarayan başta. */
export const kindsFor = (page: Page) => allKinds(page).filter((kind) => (kind !== "pdf" || abilities.pdf) && (kind !== "print" || abilities.print));
function allKinds(page: Page): ExportKind[] {
  if (page.kind === SHEET) return ["xlsx", "csv", "pdf", "docx", "html", "markdown", "print", "mail"];
  if (page.kind === DATABASE) return ["xlsx", "csv", "pdf", "docx", "markdown", "html", "site", "print", "mail"];
  if (page.kind === INK) return ["pdf", "html", "docx", "markdown", "print"];
  return ["pdf", "docx", "pptx", "markdown", "html", "site", "print", "mail"];
}

export interface ExportNames extends PaperNames {
  /** Eklerin konduğu klasör. */
  files: string;
}

/** Katex yalnız formül varsa yüklenir. MathML ek yazı tipi istemeden her yerde görünür. */
async function mathFor(html: (math: (tex: string) => string) => string): Promise<string> {
  let used = false;
  const first = html(() => ((used = true), ""));
  if (!used) return first;
  const { default: katex } = await import("katex");
  return html((tex) => katex.renderToString(tex, { output: "mathml", throwOnError: false, displayMode: true }));
}

/** Tek dosyalık web sayfası; resimler içindedir. */
export async function pageHtml(space: Workspace, page: Page, names: ExportNames): Promise<string> {
  const paper = await gather(space, page, names);
  const pictures = await loadPictures(paper);
  return mathFor((math) => toHtml(paper, { language: names.language, pictures, math }));
}

/** Sayfa ve altındakiler, birbirine bağlı bir web sitesi olarak. */
export async function siteOf(space: Workspace, page: Page, names: ExportNames): Promise<TextFile[]> {
  const pages = [page, ...space.below(page.id).filter(({ kind }) => kind !== SYNCED)];
  const used = new Set(["index.html", names.files.toLowerCase()]);
  const paths = new Map(pages.map(({ id, title }, i) => [id, i ? `${unique(used, "", fileName(title, names.untitled), ".html")}.html` : "index.html"]));
  const address = (path: string) => path.split("/").map(encodeURIComponent).join("/");
  const texts: TextFile[] = [];
  const pictureAt = new Map<string, string>();
  for (const each of pages) {
    const paper = await gather(space, each, { ...names, page: (id) => { const path = paths.get(id); return path && address(path); } });
    const pictures = await loadPictures(paper);
    for (const [file, { type, from }] of pictures) {
      if (pictureAt.has(file) || !("base64" in from)) continue;
      const path = `${names.files}/${pictureAt.size + 1}.${type === "jpeg" ? "jpg" : type}`;
      pictureAt.set(file, path);
      texts.push({ path, text: from.base64, base64: true });
    }
    const parent = each === page ? undefined : pages.find(({ id }) => id === each.parent);
    // Yazıda geçmeyen alt sayfalara da gidilebilsin.
    const under = pages.filter((other) => other.parent === each.id && each.kind !== DATABASE);
    const mentioned = JSON.stringify(paper.blocks);
    const rest = under.filter(({ id }) => !mentioned.includes(JSON.stringify(address(paths.get(id)!))));
    paper.blocks.push(...rest.map(({ id, title }) => ({ id: `under-${id}`, type: "text", content: [{ text: title || names.untitled, link: address(paths.get(id)!) }] })));
    texts.push({
      path: paths.get(each.id)!,
      text: await mathFor((math) => toHtml(paper, { language: names.language, pictures, math, pictureUrl: (file) => address(pictureAt.get(file) ?? ""), ...(parent && { up: { href: address(paths.get(parent.id)!), title: parent.title || names.untitled } }) })),
    });
  }
  return texts;
}

/** Posta uygulamalarının adreste kabul ettiği uzunluk sınırlıdır; sığmayan yazı kesilir. */
export function mailFor(title: string, text: string, most: number): { href: string; cut: boolean } {
  let body = text;
  while (encodeURIComponent(body).length > most) body = body.slice(0, Math.floor(body.length * Math.min(0.95, most / encodeURIComponent(body).length)));
  // Yarım kalan emoji adresi bozardı.
  const cut = body.length < text.length;
  if (cut) body = `${body.replace(/[\uD800-\uDBFF]$/, "").replace(/\S*$/, "").trimEnd()} …`;
  return { href: `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, cut };
}

/** Dosyayı İndirilenler'e yazar ve yerini döndürür. Yazdırmada dosya yoktur. */
export async function exportPage(space: Workspace, page: Page, kind: Exclude<ExportKind, "mail">, names: ExportNames): Promise<string | undefined> {
  const { language } = names;
  const name = fileName(page.title, names.untitled);
  if (kind === "markdown") {
    const { texts, attachments } = await toMarkdown(space, [page], names);
    return texts.length > 1 || attachments.length ? backend.exportZip(`${name}.zip`, texts, attachments, false) : backend.exportText(`${name}.md`, texts[0]!.text);
  }
  if (kind === "xlsx" || kind === "csv") {
    if (page.kind === DATABASE) {
      const [rows, fields] = [rowsOf(space, page.id), resolveFields(space, page, language)];
      return kind === "csv" ? backend.exportText(`${name}.csv`, toCsv(rows, fields, names.name, language)) : backend.exportZip(`${name}.xlsx`, toXlsx(rows, fields, names.name, page.title, language), [], false);
    }
    const content = await space.content(page.id);
    const sheets = readSheets(isSheets(content) ? content.sheets : [], names.untitled);
    const { sheetsToXlsx, sheetToCsv } = await import("./office/xlsx");
    if (kind === "xlsx") {
      const { texts, attachments } = sheetsToXlsx(sheets, language);
      return backend.exportZip(`${name}.xlsx`, texts, attachments, false);
    }
    // CSV tek tablo tutar; birden çok sekme ayrı dosyalara yazılır.
    if (sheets.length === 1) return backend.exportText(`${name}.csv`, sheetToCsv(sheets[0]!, sheets, language));
    const used = new Set<string>();
    return backend.exportZip(`${name}.zip`, sheets.map((sheet) => ({ path: `${unique(used, "", fileName(sheet.name, names.untitled), ".csv")}.csv`, text: sheetToCsv(sheet, sheets, language) })), [], false);
  }
  if (kind === "site") return backend.exportZip(`${name}.zip`, await siteOf(space, page, names), [], false);
  if (kind === "docx" || kind === "pptx") {
    const paper = await gather(space, page, names);
    const pictures = await loadPictures(paper);
    const { texts, attachments } = kind === "docx" ? (await import("./office/docx")).toDocx(paper, pictures, language) : (await import("./office/pptx")).toPptx(paper, pictures, language);
    return backend.exportZip(`${name}.${kind}`, texts, attachments, false);
  }
  const html = await pageHtml(space, page, names);
  if (kind === "html") return backend.exportText(`${name}.html`, html);
  return (await backend.print(html, kind === "pdf" ? `${name}.pdf` : undefined)) ?? undefined;
}

export const pageText = async (space: Workspace, page: Page, names: ExportNames) => toPlainText(await gather(space, page, names));
