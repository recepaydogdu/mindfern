import type { StoredBlock, StoredInline } from "../editor/format";
import type { SeedPage } from "../templates/seed";
import { block, fileOf, firstLine, type Haul, joinInline, linked, moment, plain, setBlocks, tagLine } from "./haul";
import { type Links, outside, readHtml } from "./html";
import { readText } from "./markdown";
import { decodeText, type Source, TooMuch } from "./zip";

/*
 * Google Keep, Google Takeout'tan iner: her not bir JSON ve onun HTML ikizidir, ekler aynı klasörde durur. Klasörün
 * adı hesabın diline göre değişir; bu yüzden ada değil, JSON'un içine bakılır.
 */

export interface KeepBox {
  /** Zip'in ya da klasörün adı. */
  name?: string;
  /** Keep klasöründekiler. */
  sources: Source[];
  /** Aynı pakette gelen, Keep'in olmayan dosyalar. */
  others?: Source[];
}

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Bag) : {});
const bags = (value: unknown): Bag[] => (Array.isArray(value) ? value.map(bag) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Mikrosaniye; kimi araçlar sayıyı yazı olarak verir. */
const time = (value: unknown) => moment(Number(typeof value === "string" || typeof value === "number" ? value : 0) / 1000);

/** Keep notu en çok 20.000 harftir; bundan büyük JSON not olamaz. */
const LARGEST = 8 * 1024 * 1024;
/** Klasörün Keep olup olmadığını anlamak için bakılan dosya; fotoğraf klasörlerinde binlerce JSON olabilir. */
const LOOKED = 20;
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stemOf = (path: string) => baseOf(path).replace(/\.[^.]+$/, "").toLowerCase();
const endOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";

const looksKeep = (value: unknown) => {
  const note = bag(value);
  return ("userEditedTimestampUsec" in note || "createdTimestampUsec" in note) && ["title", "textContent", "listContent", "attachments", "isTrashed", "isArchived", "color"].some((name) => name in note);
};
export async function isKeepNote(source: Source): Promise<boolean> {
  if (source.size > LARGEST) return false;
  try {
    return looksKeep(JSON.parse(decodeText(await source.read())));
  } catch {
    return false;
  }
}
/** Keep notu bulunan klasörler. */
export async function keepFolders(sources: readonly Source[]): Promise<Set<string>> {
  const jsons = new Map<string, Source[]>();
  for (const source of sources) {
    if (endOf(source.path) !== "json") continue;
    const folder = folderOf(source.path);
    const some = jsons.get(folder);
    if (some) some.push(source);
    else jsons.set(folder, [source]);
  }
  const found = new Set<string>();
  for (const [folder, all] of jsons) {
    // Tek tek seçilmiş dosyalarda ya da klasörün kökünde başka JSON'lar da bulunabilir.
    for (const source of folder ? all.slice(0, LOOKED) : all) {
      if (!(await isKeepNote(source))) continue;
      found.add(folder);
      break;
    }
  }
  return found;
}

const nowhere: Links = { to: () => undefined, lost: () => {} };
const said = (blocks: readonly StoredBlock[]): string => blocks.map(({ content, children, table }) => plain(content) + (table?.rows ?? []).flat().map((cell) => plain(cell.content)).join("") + said(children ?? [])).join("");
const compact = (value: string) => value.replace(/[\s\u200b\ufeff]+/g, "");
/** Biçimli yazı; düz yazıdan eksik çıkarsa düz yazı alınır, hiçbir söz kaybolmaz. */
function rich(html: string, bare: string): StoredBlock[] {
  if (html) {
    const blocks = readHtml(new DOMParser().parseFromString(html, "text/html").body, nowhere);
    if (compact(said(blocks)).length >= compact(bare).length) return blocks;
  }
  return readText(bare).map((each) => ({ ...each, content: linked(plain(each.content)) }));
}
const inOneLine = (blocks: StoredBlock[]): StoredInline[] => joinInline(blocks.flatMap((each, i) => [...(i ? [{ text: "\n" }] : []), ...(each.content ?? []), ...(each.children?.length ? [{ text: "\n" }, ...inOneLine(each.children)] : [])]));

interface Note {
  data: Bag;
  /** Kişiye gösterilen adı. */
  name: string;
  created?: number;
  edited?: number;
  folder: string;
}

export async function readKeep(boxes: KeepBox[], haul: Haul, { language, words }: { language: string; words: { tags: string; archive: string; more: string } }, tick: () => void): Promise<void> {
  if (!boxes.length) return;
  const notes: Note[] = [];
  const files = new Map<string, Source[]>();
  const stems = new Map<string, Source[]>();
  const put = (map: Map<string, Source[]>, key: string, source: Source) => {
    const some = map.get(key);
    if (some) some.push(source);
    else map.set(key, [source]);
  };
  const media: Source[] = [];
  const pages = new Set(boxes.flatMap(({ sources }) => sources.filter(({ path }) => endOf(path) === "json").map(({ path }) => stemOf(path))));
  for (const { name, sources, others = [] } of boxes) {
    const label = (path: string) => (name === undefined ? path : `${name}/${path}`);
    const deep = Math.max(1, folderOf(sources[0]!.path).split("/").filter(Boolean).length);
    for (const { path } of others) haul.skip(label(path.split("/").slice(0, deep).join("/")), "product");
    for (const source of sources) {
      const shown = { ...source, path: label(source.path) };
      const end = endOf(source.path);
      if (end !== "json") {
        // Notların HTML ikizi ve etiket listesi yeni bir şey taşımaz.
        if (end === "txt" || (end === "html" && pages.has(stemOf(source.path)))) tick();
        else if (end === "html") haul.skip(shown.path, "twin", "note");
        else {
          media.push(shown);
          put(files, baseOf(source.path).toLowerCase(), shown);
          put(stems, stemOf(source.path), shown);
        }
        continue;
      }
      try {
        if (source.size > LARGEST) haul.skip(shown.path, "tooBig", "note");
        else {
          source.budget?.text(source.size);
          const data: unknown = JSON.parse(decodeText(await source.read()));
          if (!looksKeep(data)) throw new SyntaxError();
          const note = bag(data);
          const [created, edited] = [time(note.createdTimestampUsec), time(note.userEditedTimestampUsec)];
          const own = text(note.title).replace(/\s+/g, " ").trim() || firstLine(text(note.textContent)) || firstLine(bags(note.listContent).map((item) => text(item.text)).join("\n"));
          const at = created ?? edited;
          notes.push({ data: note, folder: folderOf(shown.path), name: own || (at ? new Date(at).toLocaleString(language, { dateStyle: "long", timeStyle: "short" }) : titleOf(source.path)), created: at, edited: edited ?? at });
        }
      } catch (error) {
        haul.skip(shown.path, error instanceof TooMuch ? "tooMuch" : "broken", "note");
      }
      tick();
    }
  }

  // Keep'teki sıra: sabitlenenler önde, sonra en yeni; arşiv en sonda.
  notes.sort((a, b) => Number(a.data.isArchived === true) - Number(b.data.isArchived === true) || Number(b.data.isPinned === true) - Number(a.data.isPinned === true) || (b.created ?? 0) - (a.created ?? 0));
  const kept = notes.filter(({ data, name }) => {
    if (data.isTrashed !== true) return true;
    haul.skip(name, "trashed");
    return false;
  });
  const used = new Set<Source>();
  /** Yazılan uzantı ile dosyanınki ayrı olabilir (.jpeg ve .jpg). */
  const find = (path: string, folder: string): Source | undefined => {
    const name = baseOf(path).normalize("NFC").toLowerCase();
    const same = files.get(name) ?? [];
    const near = same.length ? same : (stems.get(stemOf(name)) ?? []);
    return near.find((source) => folderOf(source.path) === folder) ?? (near.length === 1 || same.length ? near[0] : undefined);
  };
  if (kept.length) haul.noReminders = true;
  const holder = kept.length > 1 ? haul.frame({ title: "Google Keep" }) : undefined;
  let archive: SeedPage | undefined;
  const made: SeedPage[] = [];
  for (const { data, name, created, edited, folder } of kept) {
    const archived = data.isArchived === true;
    if (archived && holder) archive ??= haul.frame({ title: words.archive, parent: holder.id });
    try {
      const written = rich(text(data.textContentHtml), text(data.textContent));
      const list = bags(data.listContent).flatMap((item) => {
        const content = inOneLine(rich(text(item.textHtml), text(item.text)));
        return content.length ? [block("todo", content, { done: item.isChecked === true || undefined })] : [];
      });
      const added = bags(data.attachments).flatMap((each): StoredBlock[] => {
        const path = text(each.filePath);
        if (!path) return [];
        const source = find(path, folder);
        if (!source) {
          haul.skip(`${name}: ${baseOf(path)}`, "missing");
          return [];
        }
        used.add(source);
        const target = haul.file(source);
        return target && "file" in target ? [fileOf(target)] : [];
      });
      // Bağlantı kartının adresi yazıda da geçiyorsa yinelenmez.
      const shown = `${JSON.stringify([written, list])}`;
      const cards = bags(data.annotations).flatMap((each) => {
        const url = outside(text(each.url));
        return url && !shown.includes(JSON.stringify(url).slice(1, -1).replace(/\/$/, "")) ? [block("bookmark", undefined, { url, title: text(each.title), description: text(each.description) })] : [];
      });
      const labels = bags(data.labels).flatMap((label) => text(label.name).trim() || []);
      // Alışveriş listeleri ana sayfadaki işleri doldurmasın; kutular sayfada işaretlenir, sayılması sayfanın menüsünden açılır.
      const lists = list.some(({ props }) => !props?.done);
      if (lists) haul.uncounted = true;
      const page = haul.page({ title: name, style: lists ? { uncounted: true } : null, parent: (archived ? archive?.id : undefined) ?? holder?.id, pinned: data.isPinned === true && !archived, ...(created && { created_at: created, edited_at: edited }) });
      made.push(page);
      setBlocks(page, [...tagLine(labels, words.tags), ...written, ...list, ...added, ...cards]);
      if (text(data.color) && data.color !== "DEFAULT") haul.lose("color", name);
      if (bags(data.sharees).some((one) => one.isOwner !== true)) haul.lose("shared", name);
      if (bags(data.tasks).length) haul.lose("reminders", name);
    } catch (error) {
      console.error("Not okunamadı", (error as Error).name);
      haul.skip(name, "broken", "note");
    }
  }
  if (archive && !made.some(({ parent }) => parent === archive!.id)) {
    haul.pages.splice(haul.pages.indexOf(archive), 1);
    archive = undefined;
  }
  haul.list(archive, words.more);
  haul.list(holder, words.more);
  // Çöpteki notun eki de notuyla birlikte sayılmıştır.
  const thrown = new Set(notes.filter(({ data }) => data.isTrashed === true).flatMap(({ data, folder }) => bags(data.attachments).flatMap((each) => find(text(each.filePath), folder) ?? [])));
  for (const source of media) if (!used.has(source) && !thrown.has(source)) haul.skip(source.path, "unused");
}
const titleOf = (path: string) => baseOf(path).replace(/\.json$/i, "");
