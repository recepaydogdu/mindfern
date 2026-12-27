import type { StoredBlock } from "../editor/format";
import type { SeedPage } from "../templates/seed";
import { block, fileOf, firstLine, type Haul, moment, plain, setBlocks, tagLine } from "./haul";
import type { Target } from "./html";
import { type MarkdownLinks, readMarkdown } from "./markdown";
import { decodeText, type Source, TooMuch } from "./zip";

/*
 * TextBundle: her not, içinde `text.md`, `info.json` ve `assets/` bulunan bir klasördür. Bear'ın yedeği (.bear2bk)
 * bunlardan oluşan bir zip'tir; tarih, arşiv ve çöp bilgisi `info.json` içindeki kendi bölümündedir.
 */

const BUNDLE = /\.(textbundle|textpack|bearnote)$/i;
const TEXT = /^text\.(md|markdown|txt|fountain)$/i;
const BEAR = "net.shinyfrog.bear";
/** Bir notun yazısının en büyük hâli. */
const LARGEST = 20 * 1024 * 1024;

const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Not klasörlerinin yerleri; boş yazı, seçilen klasörün kendisidir. */
export function bundleFolders(name: string | undefined, sources: readonly Source[]): string[] {
  const found = new Set<string>();
  for (const { path } of sources) {
    const parts = path.split("/").slice(0, -1);
    const at = parts.findIndex((part) => BUNDLE.test(part));
    if (at !== -1) {
      // .textpack'in içinde bir de .textbundle klasörü bulunur.
      const last = BUNDLE.test(parts[at + 1] ?? "") ? at + 1 : at;
      found.add(parts.slice(0, last + 1).join("/"));
    }
  }
  const here = new Set(sources.map(({ path }) => path.toLowerCase()));
  if (!found.size && name !== undefined && here.has("info.json") && sources.some(({ path }) => TEXT.test(path))) found.add("");
  return [...found];
}

const TAG_START = "[\\p{L}\\p{N}_\\p{Extended_Pictographic}]";
/** `#iki sözcük#` ya da `#tek`. Alt etiketler `/` ile ayrılır. */
const TAG = new RegExp(`(?<!\\S)#(?:(${TAG_START}(?:[^#\\n]*[^\\s#/])?)#(?![\\p{L}\\p{N}#])|(${TAG_START}[^\\s#]*))`, "gu");
const END_MARKS = /[.,;:!?)\]}"'’”…/]+$/;
/** Yalnız sayı ve renk kodu etiket değildir. */
const notTag = (tag: string) => !tag || /^\d+$/.test(tag) || (/^(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(tag) && /\d/.test(tag));
const escape = (label: string) => label.replace(/[\\`*_~=[\]<>$&!#%]/g, "\\$&");
const address = (name: string) => `bearnote:${encodeURIComponent(name).replace(/[()'*!]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`;

/** Bear'ın kendi işaretlerini okuyucunun bildiği işaretlere çevirir; kodun içine dokunmaz. */
export function prepareBear(source: string, bear: boolean): { text: string; tags: string[] } {
  const tags = new Set<string>();
  const kept: string[] = [];
  let fence = "";
  let math = false;
  for (const line of source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    const closing = fence && mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().replace(/^[`~]+/, "");
    const signs = line.split("$$").length - 1;
    if (fence || mark || math || signs) {
      if (closing) fence = "";
      else if (!fence && mark) fence = mark;
      else if (!fence && signs % 2) math = !math;
      kept.push(line);
      continue;
    }
    // Tek olan parçalar satır içi koddur.
    const parts = line.split(/((?<!`)(`+)(?!`).*?(?<!`)\2(?!`))/);
    let out = "";
    let only = true;
    let any = false;
    for (let i = 0; i < parts.length; i += 3) {
      let part = parts[i]!;
      if (bear) {
        const left = part.replace(TAG, (whole, long: string | undefined, short: string | undefined) => {
          const tag = (long ?? short!.replace(END_MARKS, "")).trim();
          if (notTag(tag)) return whole;
          tags.add(tag);
          any = true;
          return "";
        });
        if (left.trim()) only = false;
        part = part
          .replace(/\[\[([^[\]\n]+?)\]\]/g, (_, inside: string) => {
            const [wanted = "", ...shown] = inside.split("|");
            const name = wanted.replace(/\\(.)/g, "$1").trim();
            return `[${escape(shown.join("|") || name)}](${address(name)})`;
          })
          .replace(/(?<![~\\\w/])~(?=[^\s~])([^~\n]*[^~\s\n])~(?![~\w])/g, "<u>$1</u>")
          .replace(/!\[([^\]]*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)\s*<!--\s*(\{[^}]*\})\s*-->/g, (whole, alt: string, path: string, about: string) => {
            const width = Number(/"width"\s*:\s*"?(\d+)/.exec(about)?.[1]);
            return width >= 40 && width < 5000 ? `![${alt}|${width}](${path})` : whole;
          });
      }
      // Okuyucunun satır sonlarını koruyan hâli bu ikisini başka uygulamanın işareti sayardı.
      out += part.replaceAll("%%", "\\%\\%").replace(/(\s)\^(?=[\w-]+\s*$)/, "$1\\^") + (parts[i + 1] ?? "");
      if (parts[i + 1]) only = false;
    }
    // Yalnız etiketlerden oluşan satır yukarıya taşınır; cümlenin içindeki etiket yerinde de kalır.
    if (!(any && only)) kept.push(out);
  }
  return { text: kept.join("\n"), tags: [...tags] };
}

interface Note {
  folder: string;
  label: string;
  title: string;
  text: string;
  tags: string[];
  about: Record<string, unknown>;
  files: Map<string, Source>;
  page?: SeedPage;
}
const yes = (value: unknown) => value === true || value === 1 || value === "1" || value === "true";
const when = (value: unknown) => moment(typeof value === "string" ? Date.parse(value) : Number.NaN);
const readable = (href: string) => {
  try {
    return decodeURIComponent(href).normalize("NFC");
  } catch {
    return href.normalize("NFC");
  }
};

export async function readBundles(boxes: { name?: string; sources: Source[] }[], haul: Haul, words: { tags: string; archive: string; more: string }, tick: () => void): Promise<void> {
  const notes: Note[] = [];
  let fromBear = false;
  for (const { name, sources } of boxes) {
    const label = (path: string) => [name, path].filter(Boolean).join("/");
    const folders = bundleFolders(name, sources);
    const inside = new Map<string, Source[]>(folders.map((folder) => [folder, []]));
    for (const source of sources) {
      const parts = source.path.split("/");
      let at = parts.length - 1;
      while (at >= 0 && !inside.has(parts.slice(0, at).join("/"))) at--;
      inside.get(parts.slice(0, Math.max(0, at)).join("/"))?.push(source);
    }
    for (const [folder, all] of inside) {
      if (!all.length) continue;
      const shown = baseOf(folder || name || "").replace(BUNDLE, "").trim();
      const under = (source: Source) => (folder ? source.path.slice(folder.length + 1) : source.path);
      const body = all.find((source) => TEXT.test(under(source)));
      try {
        const info = all.find((source) => under(source).toLowerCase() === "info.json");
        let about: Record<string, unknown> = {};
        let bear = false;
        if (info) {
          try {
            const read = JSON.parse(decodeText(await info.read())) as Record<string, unknown> | null;
            const own = read?.[BEAR];
            bear = typeof own === "object" && own !== null || String(read?.creatorIdentifier ?? "").startsWith("net.shinyfrog.");
            if (typeof own === "object" && own !== null) about = own as Record<string, unknown>;
          } catch {
            // Yazısı sağlam not, bilgisi bozuk diye bırakılmaz; tarihsiz gelir.
            haul.skip(`${shown}: info.json`, "broken", "part");
          }
        }
        fromBear ||= bear;
        if (yes(about.trashed)) haul.skip(shown, "trashed");
        // Kilitli notun yazısı boş gelir, şifreli hâli `encryptedData` içindedir.
        else if (yes(about.encrypted) || about.encryptedData) haul.skip(shown, "encrypted", "note");
        else if (!body) haul.skip(shown, "broken", "note");
        else if (body.size > LARGEST) haul.skip(shown, "tooBig", "note");
        else {
          body.budget?.text(body.size);
          const { text, tags } = prepareBear(decodeText(await body.read()), bear);
          notes.push({ folder, label: label(folder), title: shown, text, tags, about, files: new Map(all.filter((source) => source !== body && source !== info).map((source) => [under(source).normalize("NFC").toLowerCase(), source])) });
        }
      } catch (error) {
        haul.skip(shown, error instanceof TooMuch ? "tooMuch" : "broken", "note");
      }
      for (const _ of all) tick();
    }
  }
  if (!notes.length) return;

  notes.sort((a, b) => Number(yes(a.about.archived)) - Number(yes(b.about.archived)) || Number(yes(b.about.pinned)) - Number(yes(a.about.pinned)) || (when(b.about.creationDate) ?? 0) - (when(a.about.creationDate) ?? 0));
  const holder = notes.length > 1 ? haul.frame({ title: fromBear ? "Bear" : "TextBundle" }) : undefined;
  let archive: SeedPage | undefined;
  const titles = new Map<string, Note[]>();
  const ids = new Map<string, Note>();
  // Önce bütün sayfalar açılır ki bağlantılar henüz okunmamış notları da bulsun.
  for (const note of notes) {
    const { about } = note;
    const heading = /^\s*#[ \t]+(\S.*)/.exec(note.text)?.[1]?.replace(/\s+#+\s*$/, "");
    const first = heading ?? note.text.split("\n").find((line) => line.trim()) ?? "";
    let bare = "";
    try {
      if (!first.startsWith("![")) bare = plain(readMarkdown(heading === undefined ? first : `# ${heading}`, { to: () => undefined, lost: () => {} }).blocks[0]?.content).trim();
    } catch {
      // Okunamayan ilk satır öbür notları durdurmasın; not, dosyasının adını taşır.
    }
    note.title = (heading === undefined ? firstLine(bare) : bare) || note.title;
    if (heading !== undefined) note.text = note.text.replace(/^\s*#[ \t]+\S.*\n?/, "");
    const archived = yes(about.archived);
    if (archived && holder) archive ??= haul.frame({ title: words.archive, parent: holder.id });
    const [created, edited] = [when(about.creationDate), when(about.modificationDate)];
    const at = created ?? edited;
    note.page = haul.page({ title: note.title, parent: (archived ? archive?.id : undefined) ?? holder?.id, pinned: yes(about.pinned) && !archived, ...(at && { created_at: at, edited_at: edited ?? at }) });
    const key = note.title.normalize("NFC");
    titles.set(key, [...(titles.get(key) ?? []), note]);
    if (typeof about.uniqueIdentifier === "string") ids.set(about.uniqueIdentifier.toUpperCase(), note);
  }
  /** `[[Ad]]` ya da `[[Ad/Başlık]]`. Aynı adda iki not varsa seçilmez. */
  const named = (wanted: string): Note | undefined => {
    for (let name = wanted.normalize("NFC"); name; name = name.slice(0, Math.max(0, name.lastIndexOf("/"))).trim()) {
      const same = titles.get(name);
      if (same) return same.length === 1 ? same[0] : undefined;
    }
    return undefined;
  };
  for (const note of notes) {
    const page = note.page!;
    const used = new Set<Source>();
    const take = (source: Source): Target | null => {
      used.add(source);
      return haul.file(source, `${note.label}/${note.folder ? source.path.slice(note.folder.length + 1) : source.path}`);
    };
    const links: MarkdownLinks = {
      named: () => undefined,
      to: (href) => {
        const other = /^bearnote:/.test(href) ? readable(href.slice(9)) : undefined;
        const id = /^bear:\/\/x-callback-url\/open-note\?(?:.*&)?id=([\w-]+)/i.exec(href)?.[1];
        if (other !== undefined || id) {
          const target = other !== undefined ? named(other) : ids.get(id!.toUpperCase());
          if (target) return { page: target.page!.id, title: target.title };
          haul.lose("noteLinks", `${note.title}: ${other ?? id}`);
          return undefined;
        }
        if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("#")) return undefined;
        const path = readable(href.split(/[?#]/)[0]!).replace(/^\.?\//, "").toLowerCase();
        const source = note.files.get(path) ?? note.files.get(readable(href).toLowerCase());
        if (source) return take(source);
        // Ekler hep `assets` içindedir; başkası yarım yazılmış bir site adresidir.
        if (/^assets\//.test(path)) links.lost(href);
        return undefined;
      },
      lost: (href) => haul.skip(`${note.title}: ${baseOf(readable(href)).slice(0, 200)}`, "missing"),
    };
    try {
      const { blocks, front } = readMarkdown(note.text, links);
      const about = front.flatMap(([key, value]): StoredBlock[] => (value ? [block("text", [{ text: `${key}: `, bold: true }, { text: value }])] : []));
      // Yazıda gösterilmeyen ekler de kaybolmaz.
      const more: StoredBlock[] = [];
      for (const source of note.files.values()) {
        const target = used.has(source) || !/(^|\/)assets\//i.test(source.path) ? undefined : take(source);
        if (target && "file" in target) more.push(fileOf(target));
      }
      setBlocks(page, [...tagLine(note.tags, words.tags), ...about, ...blocks, ...more]);
    } catch (error) {
      // Sayfaya bağlantı verilmiş olabilir; ham yazısıyla kalır.
      console.error("Not çevrilemedi", (error as Error).name);
      setBlocks(page, [block("text", note.text)]);
    }
  }
  haul.list(archive, words.more);
  haul.list(holder, words.more);
}
