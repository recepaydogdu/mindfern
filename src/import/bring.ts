import { generateNKeysBetween } from "fractional-indexing";
import { DATABASE, newView } from "../database/model";
import { parseCsv, readSheet } from "../database/sheet";
import type { StoredBlock } from "../editor/format";
import type { Json } from "../store/types";
import type { SeedPage } from "../templates/seed";
import { fold } from "../ui/Menu";
import { BadFile, NoteLinks, readEvernote } from "./evernote";
import { block, dataFile, Haul, plain, setBlocks, titleFrom } from "./haul";
import { bundleFolders, readBundles } from "./bear";
import { APP_BACKUP, appBackupIn, isAppBackup, readAppBackup } from "./appBackup";
import { type Links, readHtml, type Target } from "./html";
import { isKeepNote, type KeepBox, keepFolders, readKeep } from "./keep";
import { type MarkdownLinks, readMarkdown, readText } from "./markdown";
import { readDocx } from "./office/docx";
import { readPptx } from "./office/pptx";
import { readXlsx } from "./office/xlsx";
import { BadZip, Budget, decodeText, readZip, type Source, TooBig, TooMuch } from "./zip";

/** Dosya seçme penceresinde görünen türler. */
export const IMPORTED = ".md,.markdown,.txt,.zip,.enex,.bear2bk,.textpack,.bearnote,.docx,.xlsx,.xlsm,.pptx,.html,.htm,.csv,.tsv,.json";

const TYPES: Record<string, "markdown" | "text" | "html" | "table" | "docx" | "xlsx" | "pptx" | "evernote"> = {
  md: "markdown", markdown: "markdown", txt: "text", html: "html", htm: "html", csv: "table", tsv: "table",
  docx: "docx", xlsx: "xlsx", xlsm: "xlsx", pptx: "pptx", enex: "evernote",
};
/** İçinde not klasörleri bulunan, adı başka zip'ler. */
const PACKS = new Set(["bear2bk", "textpack", "bearnote"]);
const isZip = (path: string) => endOf(path) === "zip" || PACKS.has(endOf(path));
const OLD = new Set(["doc", "xls", "ppt", "dot", "rtf", "odt", "ods", "odp", "pages", "numbers", "key"]);
/** Bunları her program kendiliğinden bırakır; söylenmeleri kalabalık yapardı. */
const DUST = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._)/i;
/** Yazı dosyasının okunacak en büyük hâli. */
const LARGEST_TEXT = 200 * 1024 * 1024;

const endOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const NOTION_ID = /[ -]([0-9a-f]{32})(?=$|[._])/i;
/** Notion her adın sonuna 32 harfli bir kimlik ekler. */
const bare = (name: string) => name.replace(NOTION_ID, "").replace(/_all$/, "").trim();
const compare = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

export interface BringOptions {
  language: string;
  words: { tags: string; from: string; untitled: string; archive: string; more: string };
  /** Okunan ve toplam dosya sayısı. */
  onProgress?: (done: number, all: number) => void;
}

/** Aynı klasörden ya da zip'ten gelen dosyalar. Adı olmayanda tek tek seçilmiş dosyalar durur. */
interface Box {
  name?: string;
  sources: Source[];
  /** Tek başına seçilmiş uygulama yedeği. */
  backup?: unknown;
}

/** Seçilen dosyaları okuyup kaydedilmeye hazır sayfalara çevirir. Hiçbir dosya değiştirilmez. */
export async function bring(chosen: Source[], options: BringOptions): Promise<Haul> {
  const haul = new Haul();
  const loose: Source[] = [];
  const folders = new Map<string, Source[]>();
  const boxes: Box[] = [];
  const budget = new Budget();
  for (const one of chosen) {
    const source = { ...one, budget };
    if (DUST.test(source.path)) continue;
    const slash = source.path.indexOf("/");
    if (slash > 0) {
      const name = source.path.slice(0, slash);
      folders.set(name, [...(folders.get(name) ?? []), { ...source, path: source.path.slice(slash + 1) }]);
    } else if (isZip(source.path)) {
      try {
        const sources = await openZip(source, haul);
        if (sources.length) boxes.push({ name: titleFrom(source.path), sources });
        else haul.skip(source.path, "empty");
      } catch (error) {
        haul.skip(source.path, reasonOf(error));
      }
    } else if (endOf(source.path) === "json") {
      const backup = await appBackupIn(source);
      if (backup) boxes.push({ sources: [source], backup });
      else loose.push(source);
    } else loose.push(source);
  }
  for (const [name, sources] of folders) boxes.push({ name, sources });
  if (loose.length) boxes.unshift({ sources: loose });
  const all = boxes.reduce((sum, { sources }) => sum + sources.length, 0);
  let done = 0;
  const tick = () => options.onProgress?.(Math.min(++done, all), all);
  const noteLinks = new NoteLinks();
  const own = await takeOwn(boxes);
  await readKeep(own.keep, haul, options, tick);
  await readBundles(own.bundles, haul, options.words, tick);
  for (const box of own.rest) {
    const inside = box.sources.find(({ path }) => APP_BACKUP.test(path));
    const backup = box.backup ?? (inside && (await appBackupIn(inside)));
    if (isAppBackup(backup)) {
      await readAppBackup(backup, box.name, box.sources, haul, options.language);
      done += box.sources.length;
      options.onProgress?.(done, all);
    } else await readBox(box, haul, options, noteLinks, tick);
  }
  noteLinks.settle(haul);
  return haul;
}

/** Kendi düzeni olan notları (Google Keep ve not klasörleri) kutulardan ayırır. Parça parça inen zip'ler birlikte okunur. */
async function takeOwn(boxes: Box[]): Promise<{ keep: KeepBox[]; bundles: Box[]; rest: Box[] }> {
  const [keep, bundles, rest]: [KeepBox[], Box[], Box[]] = [[], [], []];
  const found = new Map<Box, Set<string>>();
  for (const box of boxes) found.set(box, box.backup ? new Set() : await keepFolders(box.sources));
  // Yalnız ek taşıyan parçada not yoktur; öbür parçadaki Keep klasörüyle aynı yerde durur.
  const shared = new Set([...found.values()].flatMap((folders) => [...folders]).filter(Boolean));
  for (const box of boxes) {
    const folders = new Set([...found.get(box)!, ...(box.name === undefined ? [] : shared)]);
    const own = bundleFolders(box.name, box.sources);
    const [mine, packed, left]: [Source[], Source[], Source[]] = [[], [], []];
    for (const source of box.sources) {
      const folder = folderOf(source.path);
      if (own.some((each) => !each || source.path.startsWith(`${each}/`))) packed.push(source);
      // Tek tek seçilenlerin arasında başka dosyalar da olabilir; Keep'in olmayanlar geri verilir.
      else if (folders.has(folder)) (box.name !== undefined || (await isLooseKeep(source, box.sources)) ? mine : left).push(source);
      else left.push(source);
    }
    if (mine.length) keep.push({ name: box.name, sources: mine });
    if (packed.length) bundles.push({ name: box.name, sources: packed });
    const others = mine.length || packed.length ? left.filter(({ path }) => !/(^|\/)(archive_browser\.html|tags\.json|backup\.json)$/i.test(path)) : left;
    // Google'dan inen pakette başka ürünler de olabilir; onlar not değildir, sayfaya çevrilmez.
    if (mine.length && ([...folders].some((folder) => folder.includes("/")) || /^takeout/i.test(box.name ?? ""))) keep.at(-1)!.others = others;
    else if (others.length || !(mine.length || packed.length)) rest.push({ ...box, sources: others });
  }
  return { keep, bundles, rest };
}
const isLooseKeep = async (source: Source, all: Source[]) => {
  if (endOf(source.path) === "json") return (await isKeepNote(source)) || undefined;
  if (endOf(source.path) !== "html") return !TYPES[endOf(source.path)] && !OLD.has(endOf(source.path)) && endOf(source.path) !== "pdf";
  const twin = all.find(({ path }) => path === source.path.replace(/html$/i, "json"));
  return !!twin && isKeepNote(twin);
};

const reasonOf = (error: unknown) => {
  if (!(error instanceof BadZip || error instanceof BadFile || error instanceof TooBig || error instanceof TooMuch)) console.error("Dosya okunamadı", error);
  return error instanceof TooMuch ? ("tooMuch" as const) : error instanceof TooBig ? ("tooBig" as const) : ("broken" as const);
};

/** Notion büyük dışa aktarmayı zip içinde zip'lere böler; hepsi tek ağaçta birleşir. */
async function openZip(source: Source, haul: Haul, deep = 0): Promise<Source[]> {
  const parts = (await readZip(source.blob ?? new Blob([await source.read()]), source.budget)).filter(({ path }) => !DUST.test(path));
  const all: Source[] = [];
  for (const part of parts) {
    if (!isZip(part.path) || deep >= 3) all.push(part);
    else {
      try {
        const folder = PACKS.has(endOf(part.path)) ? part.path : folderOf(part.path);
        all.push(...(await openZip(part, haul, deep + 1)).map((inside) => ({ ...inside, path: folder ? `${folder}/${inside.path}` : inside.path })));
      } catch (error) {
        haul.skip(`${source.path}/${part.path}`, reasonOf(error));
      }
    }
  }
  return all;
}

interface Doc {
  source: Source;
  type: (typeof TYPES)[string];
  /** Uzantısız yeri. */
  stem: string;
  text?: string;
  page?: SeedPage;
}

async function readBox({ name, sources }: Box, haul: Haul, { language, words }: BringOptions, noteLinks: NoteLinks, tick: () => void): Promise<void> {
  if (sources.some(({ path }) => path === "mindfern.json")) {
    haul.skip(`${name}.zip`, "backup");
    return;
  }
  const label = (path: string) => (name === undefined ? path : `${name}/${path}`);
  const seen = sources.filter(({ path }) => {
    const hidden = path.split("/").findIndex((part) => part.startsWith("."));
    if (hidden === -1) return true;
    // `.obsidian` gibi ayar klasörleri dosya dosya değil, bir kez söylenir.
    haul.skip(label(path.split("/").slice(0, hidden + 1).join("/")), "hidden");
    return false;
  });
  // Tek klasörden ibaret zip, o klasörün kendisidir.
  const [first] = seen;
  const top = first?.path.includes("/") && !TYPES[endOf(first.path.split("/")[0]!)] ? `${first.path.split("/")[0]}/` : "";
  if (name !== undefined && top && seen.every(({ path }) => path.startsWith(top)) && !seen.some(({ path }) => TYPES[endOf(path)] && !path.slice(top.length).includes("/") && titleFrom(path) === top.slice(0, -1))) {
    for (const [i, source] of seen.entries()) seen[i] = { ...source, path: source.path.slice(top.length) };
  }
  const byPath = new Map(seen.map((source) => [source.path.toLowerCase(), source]));
  const notion = seen.some(({ path }) => TYPES[endOf(path)] && NOTION_ID.test(titleFrom(path)));

  const docs = new Map<Source, Doc>();
  const stems = new Map<string, Doc>();
  const stemKey = (stem: string) => (notion ? stem.split("/").map(bare).join("/") : stem).toLowerCase();
  const ordered = [...seen].sort((a, b) => compare(a.path, b.path));
  for (const source of ordered) {
    const type = TYPES[endOf(source.path)];
    if (!type) continue;
    // Notion'ın süzülmüş tablosunun yanında bütün satırları tutan ikizi durur.
    if (notion && type === "table" && byPath.has(source.path.replace(/\.csv$/i, "_all.csv").toLowerCase())) continue;
    const stem = source.path.replace(/\.[^./]+$/, "");
    const doc: Doc = { source, type, stem };
    docs.set(source, doc);
    // Adları eş, kimlikleri farklı sayfalar birbirine karışmasın.
    stems.set(stem.toLowerCase(), doc);
    if (!stems.has(stemKey(stem))) stems.set(stemKey(stem), doc);
  }
  for (const doc of docs.values()) {
    if (!["markdown", "text", "html", "table"].includes(doc.type)) continue;
    try {
      if (doc.source.size > LARGEST_TEXT) throw new TooBig();
      doc.source.budget?.text(doc.source.size);
      doc.text = decodeText(await doc.source.read());
      if (name === undefined && !doc.text.trim()) {
        haul.skip(label(doc.source.path), "empty");
        docs.delete(doc.source);
      }
    } catch (error) {
      haul.skip(label(doc.source.path), reasonOf(error));
      docs.delete(doc.source);
    }
  }
  const obsidian = !notion && (sources.some(({ path }) => /(^|\/)\.obsidian\//.test(path)) || [...docs.values()].some(({ type, text }) => type === "markdown" && /!?\[\[[^\]\n]+\]\]/.test(text!)));
  const holder = name === undefined ? undefined : haul.frame({ title: notion ? bare(name) : name });
  const root = holder?.id ?? null;

  // Önce bütün sayfalar açılır ki yazılardaki bağlantılar henüz okunmamış sayfaları da bulsun.
  const folders = new Map<string, string | null>([["", root]]);
  const waiting = new Map<string, Map<string, SeedPage[]>>();
  /** Veritabanının sütun adları; satırın yazısında yinelenen değerler alınmaz. */
  const columns = new Map<string, Set<string>>();
  const folderPage = async (folder: string): Promise<string | null> => {
    const known = folders.get(folder);
    if (known !== undefined) return known;
    const own = stems.get(folder.toLowerCase()) ?? stems.get(stemKey(folder)) ?? stems.get(`${folder}/${baseOf(folder)}`.toLowerCase());
    const page = own && docs.has(own.source) ? await open(own) : undefined;
    const id = page?.id ?? haul.frame({ title: notion ? bare(baseOf(folder)) : baseOf(folder), parent: await folderPage(folderOf(folder)) }).id;
    folders.set(folder, id);
    return id;
  };
  const open = async (doc: Doc): Promise<SeedPage | undefined> => {
    if (doc.page) return doc.page;
    const { source, type, stem, text = "" } = doc;
    let folder = folderOf(stem);
    // Klasörün kendi adını taşıyan not, klasörün sayfası olur.
    if (folder && baseOf(folder).toLowerCase() === baseOf(stem).toLowerCase() && !stems.has(folder.toLowerCase())) folder = folderOf(folder);
    const parent = await folderPage(folder);
    if (doc.page) return doc.page;
    const file = notion ? bare(baseOf(stem)) : baseOf(stem);
    if (type === "table") return openTable(doc, file, parent);
    if (type === "docx" || type === "xlsx" || type === "pptx" || type === "evernote") {
      const from = haul.pages.length;
      haul.home = parent;
      try {
        const shown = { ...source, path: label(source.path) };
        if (type === "docx") await readDocx(shown, haul);
        else if (type === "pptx") await readPptx(shown, haul);
        else if (type === "xlsx") await readXlsx(shown, haul, language);
        else await readEvernote(shown, haul, words, noteLinks);
      } catch (error) {
        haul.skip(label(source.path), reasonOf(error));
        haul.pages.length = from;
      }
      haul.home = null;
      return (doc.page = haul.pages[from]);
    }
    let title = file;
    if (type === "html") {
      const at = /<h1\b[^>]*class="[^"]*page-title[^"]*"[^>]*>([^]*?)<\/h1>|<title[^>]*>([^]*?)<\/title>/i.exec(text);
      const found = at && new DOMParser().parseFromString(at[1] ?? at[2]!, "text/html").body.textContent!.replace(/\s+/g, " ").trim();
      if (found) title = found;
    } else if (type === "markdown" && !obsidian) {
      const heading = firstHeading(text);
      if (heading !== undefined) title = plain(readMarkdown(heading, nowhere).blocks.flatMap(({ content = [] }) => content)) || title;
    }
    // Notion tablosunun satırı zaten açıldıysa yazısı onun içine konur.
    const row = parent ? waiting.get(parent)?.get(fold(title))?.shift() : undefined;
    return (doc.page = row ?? haul.page({ title, parent }));
  };
  const openTable = ({ source, text = "" }: Doc, title: string, parent: string | null): SeedPage | undefined => {
    const doc = docs.get(source)!;
    const cells = parseCsv(text, endOf(source.path) === "tsv" ? "\t" : undefined);
    if (!cells.length) {
      haul.skip(label(source.path), "empty");
      return undefined;
    }
    // Notion bağlantılı satırın yerini parantez içinde yazar; görünen ad yeter.
    const clean = notion ? cells.map((row) => row.map((cell) => dates(cell.replace(/ \((?:https:\/\/www\.notion\.so\/|[^()]*%20)[^()]*\)/g, "")))) : cells.map((row) => row.map(dates));
    const { fields, rows } = readSheet(clean, [], language);
    const page = haul.page({ title, parent, kind: DATABASE, icon: { name: "table", color: "blue" }, fields: fields as unknown as Json, views: [newView("table")] as unknown as Json });
    doc.page = page;
    columns.set(page.id, new Set(cells[0]!.map((head) => fold(head.trim()))));
    const places = generateNKeysBetween(null, null, rows.length);
    const byTitle = new Map<string, SeedPage[]>();
    rows.forEach(({ title: own, values }, i) => {
      const row = haul.page({ title: own, parent: page.id, position: places[i], props: values as unknown as Json });
      byTitle.set(fold(own), [...(byTitle.get(fold(own)) ?? []), row]);
    });
    waiting.set(page.id, byTitle);
    return page;
  };
  for (const doc of docs.values()) {
    await open(doc);
    tick();
  }

  const used = new Set<Source>();
  const byId = new Map([...docs.values()].flatMap((doc) => { const id = NOTION_ID.exec(baseOf(doc.stem))?.[1]; return id ? [[id.toLowerCase(), doc] as const] : []; }));
  const names = new Map<string, Source[]>();
  if (obsidian) {
    for (const source of ordered) {
      const parts = source.path.toLowerCase().split("/");
      const markdown = TYPES[endOf(source.path)] === "markdown";
      // `[[klasör/ad]]` da `[[ad]]` da aynı notu gösterir.
      for (let i = 0; i < parts.length; i++) {
        const key = parts.slice(i).join("/");
        for (const each of markdown ? [key, key.replace(/\.[^.]+$/, "")] : [key]) names.set(each, [...(names.get(each) ?? []), source]);
      }
    }
  }
  const targetOf = (source: Source | undefined): Target | null | undefined => {
    if (!source) return undefined;
    const page = docs.get(source)?.page;
    if (page) return { page: page.id, title: page.title };
    if (TYPES[endOf(source.path)]) return undefined;
    used.add(source);
    return haul.file(source, label(source.path));
  };
  const linksFor = ({ source: { path } }: Doc): MarkdownLinks => {
    const folder = folderOf(path);
    const links: Links = {
      to: (href) => {
        if (/^data:/i.test(href)) return dataFile(href, haul);
        const notionPage = notion && /^https:\/\/(?:www\.)?notion\.so\/.*?([0-9a-f]{32})(?:[?#]|$)/i.exec(href);
        if (notionPage) return targetOf(byId.get(notionPage[1]!.toLowerCase())?.source);
        if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("#")) return undefined;
        const [clean = ""] = href.split(/[?#]/);
        for (const each of [href, clean, readable(clean)]) {
          const at = join(folder, each).toLowerCase();
          const found = byPath.get(at) ?? byPath.get(`${at}.md`);
          if (found) return targetOf(twin(found));
        }
        // Yanında gelmemiş dosyaya giden bağlantı sessizce kaybolmaz.
        if (endOf(clean)) links.lost(href);
        return undefined;
      },
      lost: (href) => haul.skip(`${label(path)}: ${readable(href).slice(0, 200)}`, "missing"),
    };
    return {
      ...links,
      ...(obsidian && {
        named: (wanted: string) => {
          const same = byPath.get(join(folder, wanted).toLowerCase());
          const all = names.get(wanted.normalize("NFC").toLowerCase()) ?? [];
          // Aynı adda birkaç not varsa en üstteki, Obsidian'daki gibi.
          return targetOf(same ?? all.reduce<Source | undefined>((best, next) => (!best || next.path.split("/").length < best.path.split("/").length ? next : best), undefined));
        },
      }),
    };
  };
  /** Süzülmüş tabloya giden bağlantı, bütün satırları tutan ikizine gider. */
  const twin = (source: Source) => (docs.has(source) ? source : (byPath.get(source.path.replace(/\.csv$/i, "_all.csv").toLowerCase()) ?? source));

  const opened = new Map(haul.pages.map((page) => [page.id, page]));
  for (const doc of docs.values()) {
    const { page, type, text = "" } = doc;
    if (!page || page.kind === DATABASE || !["markdown", "text", "html"].includes(type)) continue;
    const links = linksFor(doc);
    let blocks: StoredBlock[];
    if (type === "text") blocks = readText(text);
    else if (type === "html") blocks = pageHtml(text, page.title, links);
    else {
      const read = readMarkdown(text, links);
      blocks = read.blocks;
      const heads = blocks.filter((each) => each.type === "heading" && each.props?.level === 1);
      if (blocks[0] === heads[0] && heads.length && fold(plain(blocks[0]!.content).trim() || page.title) === fold(page.title)) {
        blocks = blocks.slice(1);
        // Tek büyük başlık sayfanın adıysa altındakiler bir düzey yükselir; dışa aktarırken de tersi yapılır.
        if (heads.length === 1 && !notion && !obsidian) blocks = blocks.map((each) => (each.type === "heading" ? { ...each, props: { ...each.props, level: Math.max(1, Number(each.props?.level) - 1) } } : each));
      }
      const values = page.parent && columns.get(page.parent);
      if (values) blocks = withoutValues(blocks, values);
      blocks = [...read.front.flatMap(([key, value]) => (value && !(key === "title" && value === page.title) ? [block("text", [{ text: `${key === "tags" ? words.tags : key}: `, bold: true }, { text: value }])] : [])), ...blocks];
    }
    setBlocks(page, blocks.map((each) => standing(each, opened, page.id)));
  }
  for (const source of ordered) {
    if (TYPES[endOf(source.path)] || used.has(source)) continue;
    const end = endOf(source.path);
    const reason = name !== undefined && !OLD.has(end) ? "unused" : end === "pdf" ? "pdf" : OLD.has(end) ? "old" : "type";
    haul.skip(label(source.path), reason);
  }

  if (!holder) return;
  const inside = haul.pages.filter(({ parent }) => parent === holder.id);
  const at = haul.pages.indexOf(holder);
  if (!inside.length) haul.pages.splice(at, 1);
  else if (inside.length === 1) {
    // Tek sayfalık klasör için fazladan bir üst sayfa açılmaz.
    haul.pages.splice(at, 1);
    inside[0]!.parent = null;
    inside[0]!.position = holder.position;
  } else setBlocks(holder, inside.map(({ id, kind }) => block(kind === DATABASE ? "database" : "page", undefined, { page: id })));
}

const nowhere: MarkdownLinks = { to: () => undefined, lost: () => {} };
const readable = (href: string) => {
  try {
    return decodeURIComponent(href).normalize("NFC");
  } catch {
    return href.normalize("NFC");
  }
};
function join(folder: string, path: string): string {
  const parts = path.startsWith("/") ? [] : folder.split("/").filter(Boolean);
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

/** Yazının ilk dolu satırı büyük başlıksa kendisi. */
function firstHeading(text: string): string | undefined {
  const body = text.replace(/^\uFEFF/, "").replace(/^---\r?\n[^]*?\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/, "").trimStart();
  return /^#\s+\S.*/.exec(body)?.[0] ?? /^\S.*\r?\n=+\s*(?=\r?\n|$)/.exec(body)?.[0];
}

function pageHtml(text: string, title: string, links: Links): StoredBlock[] {
  const page = new DOMParser().parseFromString(text, "text/html");
  const articles = page.querySelectorAll("article");
  const root = page.querySelector(".page-body") ?? page.querySelector("main") ?? (articles.length === 1 ? articles[0]! : page.body);
  const blocks = readHtml(root, links);
  const [first] = blocks;
  return first?.type === "heading" && fold(plain(first.content)) === fold(title) ? blocks.slice(1) : blocks;
}

/** Notion satırın değerlerini yazının başında `Ad: değer` diye yineler. */
function withoutValues(blocks: StoredBlock[], names: ReadonlySet<string>): StoredBlock[] {
  const [first, ...rest] = blocks;
  if (first?.type !== "text") return blocks;
  const lines = plain(first.content).split(/\n/);
  return lines.every((line) => names.has(fold(line.split(":")[0]!.trim()))) || [...names].some((name) => name && fold(lines[0]!).startsWith(`${name}:`)) ? rest : blocks;
}

/** Tek başına duran sayfa bağlantısı, sayfa bloğu olur; alt veritabanı yerinde açılır. */
function standing(each: StoredBlock, opened: ReadonlyMap<string, SeedPage>, page: string): StoredBlock {
  const [only, ...more] = each.content ?? [];
  if (each.type !== "text" || more.length || !only || !("page" in only) || each.children) return each;
  const target = opened.get(only.page);
  return target?.parent === page ? block(target.kind === DATABASE ? "database" : "page", undefined, { page: only.page }) : each;
}

const MONTHS = ["ocak january jan", "subat february feb", "mart march mar", "nisan april apr", "mayis may", "haziran june jun", "temmuz july jul", "agustos august aug", "eylul september sep sept", "ekim october oct", "kasim november nov", "aralik december dec"].map((names) => names.split(" "));
/** "December 25, 2026 2:30 PM" ya da "25 Aralık 2026" → 2026-12-25T14:30; başka yazıya dokunmaz. */
export function dates(text: string): string {
  const one = (part: string) => {
    const found = /^@?(?:(\p{L}+)\.? (\d{1,2}),? (\d{4})|(\d{1,2}) (\p{L}+)\.? (\d{4}))(?:,? (\d{1,2}):(\d\d)(?: ?([ap]m))?)?(?: \([^)]*\))?$/iu.exec(part.trim());
    if (!found) return undefined;
    const month = MONTHS.findIndex((names) => names.includes(fold(found[1] ?? found[5]!))) + 1;
    if (!month) return undefined;
    const hour = found[7] === undefined ? undefined : (Number(found[7]) % (found[9] ? 12 : 24)) + (/pm/i.test(found[9] ?? "") ? 12 : 0);
    const pad = (value: number | string) => String(value).padStart(2, "0");
    return `${found[3] ?? found[6]}-${pad(month)}-${pad(found[2] ?? found[4]!)}${hour === undefined ? "" : ` ${pad(hour)}:${found[8]}`}`;
  };
  const parts = text.split(/ → /).map(one);
  return parts.every((part) => part !== undefined) ? parts.join(" → ") : text;
}
