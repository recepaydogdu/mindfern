import { WINDOWS } from "../shell/abilities";
import type { StoredBlock, StoredContent, StoredInline } from "../editor/format";
import { isArrow, isBoard, isBox, type Item, readItems } from "../board/model";
import { toSvg } from "../ink/draw";
import { bottomOf, type InkColor, isInk, type Pen, readInk } from "../ink/model";
import { Calc, usedSize } from "../sheet/calc";
import { isSheets, readSheets, type Sheet } from "../sheet/model";
import { show } from "../sheet/value";
import { readPageLink } from "../editor/format";
import { resolveFields, rowsOf } from "../database/compute";
import { DATABASE, type Field, valueOf } from "../database/model";
import { textOf } from "../database/values";
import type { Attachment, TextFile } from "../store/backend";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";

interface Places {
  title: (page: string) => string;
  /** Sayfanın ya da ekin, yazılan dosyaya göre yeri. Dışarıda kalmışsa `undefined`. */
  page: (page: string) => string | undefined;
  file: (id: string, name: string) => string;
  synced: (page: string) => StoredBlock[];
  /** Şu an içi yazılan eşzamanlı bloklar; kendi kendini içeren sonsuza kadar açılmasın. */
  open: Set<string>;
  /** Başlıklar `#` ile başlar; dosyalarda ilk düzey sayfanın adına ayrılmıştır. */
  bare?: boolean;
}

/** Metnin içinde kendiliğinden biçime dönüşecek işaretler. */
const escape = (text: string) => text.replace(/[\\`*_[\]<>~|]/g, "\\$&");
/** Satır başında liste, başlık veya ayraç sayılacak işaretler. */
const escapeStart = (line: string) =>
  line.replace(/^(\s*)([#+=-])/gm, "$1\\$2").replace(/^(\s*\d+)([.)])(?=\s|$)/gm, "$1\\$2");
/** Parantez, Markdown'da adresin bittiği yer sanılır. */
const brackets = (text: string) => text.replace(/\(/g, "%28").replace(/\)/g, "%29");
const address = (path: string) => path.startsWith("mindfern://") ? path : brackets(path.split("/").map(encodeURIComponent).join("/"));
const url = (href: string) => brackets(href.replace(/[\s<>]/g, encodeURIComponent));

function code(text: string) {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = longest || /^\s.*\s$/s.test(text) ? " " : "";
  return fence + pad + text + pad + fence;
}

/** Bir bloğun yazısı, satır içi Markdown olarak. */
export function inline(items: StoredInline[] = [], places: Pick<Places, "title" | "page">): string {
  return items
    .map((item) => {
      if ("date" in item) return item.date;
      if ("page" in item) {
        const path = places.page(item.page);
        const title = escape(places.title(item.page));
        return path ? `[${title}](${address(path)})` : title;
      }
      // İşaretler boşluğa bitişince Markdown'da biçim sayılmaz; boşluklar dışarıda kalır.
      const [, before = "", core = "", after = ""] = /^(\s*)(.*?)(\s*)$/s.exec(item.text) ?? [];
      if (!core) return item.text;
      let text = item.code ? code(core) : escape(core);
      if (item.underline) text = `<u>${text}</u>`;
      if (item.strike) text = `~~${text}~~`;
      if (item.italic) text = `*${text}*`;
      if (item.bold) text = `**${text}**`;
      if (item.link) {
        const inside = readPageLink(item.link);
        const path = inside ? places.page(inside.page) : undefined;
        if (path) text = `[${text}](${address(path)})`;
        else if (!item.link.startsWith("mindfern:")) text = `[${text}](${url(item.link)})`;
      }
      return before + text + after;
    })
    .join("");
}

const indent = (text: string, by: string) => text.replace(/^(?=.)/gm, by);
const LISTS = new Set(["bullet", "number", "todo", "toggle"]);

function table(block: StoredBlock, places: Places): string {
  const rows = block.table!.rows.map((cells) =>
    cells.map(({ content }) => inline(content, places).replace(/\s*\n\s*/g, "<br>") || " "),
  );
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? " ").join(" | ")} |`;
  // Markdown tablosunun ilk satırı hep başlıktır; başlıksız tabloda boş bırakılır.
  const [head, ...rest] = block.table!.headerRows ? rows : [[], ...rows];
  return [line(head ?? []), line(Array(width).fill("---")), ...rest.map(line)].join("\n");
}

function write(blocks: StoredBlock[], places: Places): string {
  const parts: { text: string; list: boolean }[] = [];
  let number = 0;
  for (const block of blocks) {
    const { type, props = {}, children = [] } = block;
    const string = (name: string) => (typeof props[name] === "string" ? props[name] : "");
    const line = inline(block.content, places);
    const text = escapeStart(line).replace(/\n/g, "  \n");
    const inside = children.length ? write(children, places) : "";
    const join = (...pieces: string[]) => pieces.filter(Boolean).join("\n\n");
    const list = LISTS.has(type);
    number = type === "number" ? (number ? number + 1 : typeof props.start === "number" ? props.start : 1) : 0;
    let out: string;
    if (list) {
      const mark = type === "number" ? `${number}. ` : type === "todo" ? `- [${props.done ? "x" : " "}] ` : "- ";
      const pad = " ".repeat(type === "number" ? mark.length : 2);
      out = mark + indent(text, pad).slice(text ? pad.length : 0) + (inside && `\n${indent(inside, pad)}`);
    } else if (type === "heading") {
      const level = typeof props.level === "number" ? props.level : 1;
      out = join(line && `${"#".repeat(Math.min(places.bare ? level : level + 1, 6))} ${line.replace(/\n/g, " ")}`, inside);
    } else if (type === "quote" || type === "callout") {
      out = join(text, inside).replace(/^/gm, "> ").replace(/ +$/gm, (end) => (end.length > 1 ? end : ""));
    } else if (type === "divider") out = "---";
    else if (type === "code") {
      const body = (block.content ?? []).map((item) => ("text" in item ? item.text : "")).join("");
      const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`+/g)].map(([run]) => run.length + 1)));
      const language = string("language");
      out = `${fence}${language === "text" || language === "plaintext" ? "" : language}\n${body}\n${fence}`;
    } else if (type === "table" && block.table) out = table(block, places);
    else if (type === "math") out = string("tex") && `$$\n${string("tex")}\n$$`;
    else if (type === "contents") out = "";
    else if (type === "page" || type === "database" || type === "ink") {
      const path = places.page(string("page"));
      const title = escape(places.title(string("page")));
      out = path ? `[${title}](${address(path)})` : title;
    } else if (type === "synced") {
      const id = string("page");
      out = "";
      if (!places.open.has(id)) {
        places.open.add(id);
        out = write(places.synced(id), places);
        places.open.delete(id);
      }
    } else if (type === "image" || type === "video" || type === "audio" || type === "file") {
      const label = escape(string("caption") || string("name"));
      // Henüz kaydedilmemiş sesli notun dosyası yoktur.
      out = string("file") && `${type === "image" ? "!" : ""}[${label}](${address(places.file(string("file"), string("name")))})`;
    } else if (type === "button") {
      // Dışarıda satır ekleyemez; gittiği yer varsa bağlantı olarak kalır.
      const label = escape(string("label"));
      const target = string("action") === "web" ? url(string("url")) : string("action") === "page" ? address(places.page(string("page")) ?? "") : "";
      out = target ? `[${label || target}](${target})` : label;
    } else if (type === "embed" || type === "bookmark") {
      const about = escape(string("description"));
      out = `[${escape(string("title") || string("url"))}](${url(string("url"))})${about && `  \n${about}`}`;
    } else out = join(text, inside);
    if (out) parts.push({ text: out, list });
  }
  // Liste maddeleri arasında boş satır olmaz; öbür bloklar boş satırla ayrılır.
  return parts.reduce((all, part, i) => all + (i ? (part.list && parts[i - 1]!.list ? "\n" : "\n\n") : "") + part.text, "");
}

/** Alanın dışarıya yazılan hâli. */
function value(row: Page, field: Field, language: string, places: Places): string {
  if (field.type !== "files") return escape(textOf(row, field, language)).replace(/\s*\n\s*/g, " ");
  const files = (valueOf(row, field) ?? []) as { file: string; name: string }[];
  return files.map(({ file, name }) => `[${escape(name)}](${address(places.file(file, name))})`).join(", ");
}

/** Veritabanının satırları, adları kendi sayfalarına bağlı bir tablo olarak. */
function rowsTable(rows: readonly Page[], fields: Field[], title: string, language: string, places: Places): string {
  const line = (cells: string[]) => `| ${cells.map((cell) => cell || " ").join(" | ")} |`;
  const name = (row: Page) => {
    const path = places.page(row.id);
    const text = escape(places.title(row.id));
    return path ? `[${text}](${address(path)})` : text;
  };
  return [
    line([title, ...fields.map((field) => escape(field.name))]),
    line(["---", ...fields.map(() => "---")]),
    ...rows.map((row) => line([name(row), ...fields.map((field) => value(row, field, language, places))])),
  ].join("\n");
}

/** Tahtadaki yazılar madde madde, oklar “A → B” diye yazılır. */
function boardText(items: Item[], places: Places): string {
  const one = (text = "") => escape(text.trim()).replace(/\s*\n\s*/g, " ");
  const names = new Map<string, string>();
  const lines = items.filter(isBox).flatMap((box) => {
    const path = box.page && places.page(box.page);
    const name = box.type === "page" ? (path ? `[${one(places.title(box.page!))}](${address(path)})` : one(places.title(box.page!))) : one(box.text);
    names.set(box.id, name || "…");
    if (box.type === "image") return [`- ![](${address(places.file(box.file!, "resim.png"))})`];
    return name ? [`- ${name}`] : [];
  });
  const links = items.filter(isArrow).flatMap(({ from, to, text }) =>
    "item" in from && "item" in to ? [`- ${names.get(from.item)} → ${names.get(to.item)}${text ? `: ${one(text)}` : ""}`] : [],
  );
  return [lines.join("\n"), links.join("\n")].filter(Boolean).join("\n\n");
}

/** Sayfa adı ya da ek adı, her işletim sisteminde dosya adı olabilecek hâlde. */
export function fileName(name: string, fallback: string): string {
  const clean = name
    .normalize("NFC")
    .replace(/[/\\:*?"<>|\p{C}]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "");
  const short = [...clean].slice(0, 80).join("").trim() || fallback;
  if (!WINDOWS) return short;
  // Windows'ta bu adlar aygıtlarındır; klasör adının sonundaki nokta da düşer.
  return short.replace(/[. ]+$/, "").replace(/^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³])(?=$|\.)/i, "_$1");
}

/** Aynı klasörde ikinci kez geçen ada sayı ekler; büyük küçük harf ayrımına güvenilmez. */
export function unique(used: Set<string>, folder: string, name: string, end = ""): string {
  for (let n = 1; ; n++) {
    const path = `${folder}${name}${n > 1 ? ` ${n}` : ""}`;
    const key = (path + end).toLowerCase();
    if (used.has(key)) continue;
    used.add(key);
    return path;
  }
}

/** `from` dosyasının klasöründen `to` dosyasına giden yol. */
function relative(from: string, to: string): string {
  const [a, b] = [from.split("/").slice(0, -1), to.split("/")];
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

interface Names {
  untitled: string;
  /** Eklerin konduğu klasör. */
  files: string;
  /** Veritabanı tablosunda satır adlarının başlığı. */
  name: string;
  language: string;
}

/** Yazı rengi, resmi gösteren programda siyahtır; koyu temadaki açık renk beyaz kâğıtta görünmezdi. */
export const printed = (color: InkColor, pen: Pen) => (color === "text" ? "currentColor" : color.startsWith("#") ? color : getComputedStyle(document.documentElement).getPropertyValue(pen === "highlighter" ? `--marker-${color}` : `--tag-${color}-fill`).trim() || "currentColor");

/** Her sekme bir tablo olur; formüllerin sonuçları yazılır. */
function sheetsText(sheets: Sheet[], language: string): string {
  const calc = new Calc(sheets, language);
  return sheets
    .flatMap((sheet) => {
      const { rows, cols } = usedSize(sheet);
      if (!rows) return [];
      const lines = Array.from({ length: rows }, (_, row) => `| ${Array.from({ length: cols }, (_, col) => escape(show(calc.value(sheet, row, col), calc.format(sheet, row, col), language)).replace(/\s*\n\s*/g, "<br>") || " ").join(" | ")} |`);
      lines.splice(1, 0, `| ${Array(cols).fill("---").join(" | ")} |`);
      return [`${sheets.length > 1 ? `## ${escape(sheet.name)}\n\n` : ""}${lines.join("\n")}`];
    })
    .join("\n\n");
}

/** Klasör aynasının her seferinde aynı kalması gereken adları. */
export interface Fixed {
  /** Bütün sayfaların uzantısız yeri. */
  paths: ReadonlyMap<string, string>;
  /** Eklerin yeri; yeni ekler buna eklenir. */
  files: Map<string, string>;
  /** Yazılan her sayfanın blok blok Markdown'ı. */
  parts: Map<string, string[]>;
}

/** Verilen sayfaları, aralarındaki bağlantıları koruyarak Markdown dosyalarına çevirir. */
export async function toMarkdown(
  space: Workspace,
  pages: readonly Page[],
  names: Names,
  fixed?: Fixed,
  /** Verilirse sayfalar ve ekler dosya yolu yerine bu adreslerle yazılır. */
  links?: { page: (id: string) => string | undefined; file: (id: string, name: string) => string },
): Promise<{ texts: TextFile[]; attachments: Attachment[] }> {
  const used = new Set<string>([names.files.toLowerCase(), ...(fixed ? [...fixed.files.values()].map((path) => path.toLowerCase()) : [])]);
  const paths = new Map<string, string>(fixed?.paths);
  const wanted = new Set(pages.map(({ id }) => id));
  const place = (page: Page): string => {
    const known = paths.get(page.id);
    if (known) return known;
    const parent = space.parentOf(page);
    const folder = parent && wanted.has(parent) ? `${place(space.page(parent)!)}/` : "";
    const path = unique(used, folder, fileName(page.title, names.untitled), ".md");
    paths.set(page.id, path);
    return path;
  };
  pages.forEach(place);

  const files = fixed?.files ?? new Map<string, string>();
  const synced = new Map<string, StoredBlock[]>();
  const boards = new Map<string, Item[]>();
  const books = new Map<string, Sheet[]>();
  const drawings = new Map<string, string>();
  const blocksOf = async (id: string) => {
    const content = await space.content(id);
    if (isInk(content)) {
      const { strokes } = readInk(content);
      if (strokes.length) drawings.set(id, toSvg(strokes, Math.max(100, bottomOf(strokes) + 20), printed));
      return [];
    }
    if (isSheets(content)) {
      books.set(id, readSheets(content.sheets, names.untitled));
      return [];
    }
    if (!isBoard(content)) return (content as unknown as StoredContent | null)?.blocks ?? [];
    boards.set(id, readItems(content.items));
    return [];
  };
  const texts: TextFile[] = [];
  for (const page of pages) {
    const blocks = await blocksOf(page.id);
    const find = async (list: StoredBlock[]): Promise<void> => {
      for (const { type, props, children } of list) {
        const id = props?.page;
        if (type === "synced" && typeof id === "string" && !synced.has(id)) {
          synced.set(id, []);
          const content = await blocksOf(id);
          synced.set(id, content);
          await find(content);
        }
        if (children) await find(children);
      }
    };
    await find(blocks);
    const path = `${paths.get(page.id)!}.md`;
    const title = (id: string) => space.page(id)?.title || names.untitled;
    const places: Places = {
      title,
      bare: !!links,
      page: (id) => links ? links.page(id) : (paths.has(id) ? relative(path, `${paths.get(id)!}.md`) : undefined),
      file: (id, name) => {
        if (links) return links.file(id, name);
        let to = files.get(id);
        if (!to) {
          const [, stem = "", end = ""] = /^(.*?)(\.[^.]*)?$/s.exec(fileName(name, "file"))!;
          to = unique(used, `${names.files}/`, stem || "file", end) + end;
          files.set(id, to);
        }
        return relative(path, to);
      },
      synced: (id) => synced.get(id) ?? [],
      open: new Set(),
    };
    const parent = space.parentOf(page);
    const home = parent === null ? undefined : space.page(parent);
    const about =
      // Aynada satırın değerleri yalnız veritabanının dosyasında durur; yazısına karışmaz.
      home?.kind === DATABASE && !fixed
        ? resolveFields(space, home, names.language)
            .map((field) => ({ name: escape(field.name), text: value(page, field, names.language, places) }))
            .filter(({ text }) => text)
            .map(({ name, text }) => `- **${name}:** ${text}`)
            .join("\n")
        : "";
    const rows = page.kind === DATABASE ? rowsTable(rowsOf(space, page.id), resolveFields(space, page, names.language), names.name, names.language, places) : "";
    fixed?.parts.set(page.id, blocks.map((block) => write([block], places)));
    const drawing = drawings.get(page.id);
    const picture = drawing && `${unique(used, `${names.files}/`, fileName(page.title, "drawing"), ".svg")}.svg`;
    if (drawing && picture) texts.push({ path: picture, text: drawing });
    const body = [about, rows, picture && `![](${address(relative(path, picture))})`, boardText(boards.get(page.id) ?? [], places), sheetsText(books.get(page.id) ?? [], names.language), write(blocks, places)].filter(Boolean).join("\n\n");
    texts.push({ path, text: `# ${escape(title(page.id))}\n${body && `\n${body}\n`}` });
  }
  return { texts, attachments: [...files].map(([id, path]) => ({ id, path })) };
}
