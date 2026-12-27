import type { StoredBlock, StoredInline } from "../editor/format";
import type { Json } from "../store/types";
import type { SeedPage } from "../templates/seed";
import { block, type Haul, plain, setBlocks, tagLine, titleFrom } from "./haul";
import { type Links, linkTo, readHtml } from "./html";
import { md5 } from "./md5";
import { decodeText, type Source } from "./zip";

export class BadFile extends Error {}

/** 20261225T093000Z */
function moment(text: string | null | undefined): number | undefined {
  const at = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z?$/.exec(text?.trim() ?? "");
  if (!at) return undefined;
  const [year, month, day, hour, minute, second] = at.slice(1).map(Number) as [number, number, number, number, number, number];
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

const ENDS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/wav": "wav", "audio/amr": "amr", "video/mp4": "mp4", "text/plain": "txt" };

/** Kişinin kendi notuna giden adres. Herkese açık paylaşım adresleri (`/sh/`) başkasının notu olabilir; onlar olduğu gibi kalır. */
const NOTE_LINK = /^(?:evernote:\/{2,3}view\/|https:\/\/(?:www\.|app\.)?evernote\.com\/shard\/[^/]+\/nl\/)/i;
const GUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/i;
const sameTitle = (title: string) => title.normalize("NFC").replace(/\s+/g, " ").trim();

/**
 * Notların birbirine bağlantıları. Dosyada hedef notun kimliği yazmaz; bağlantının yazısı, aynı aktarmada yalnız bir
 * notun adıyla aynıysa hedef odur. Aynı kimliğe giden öbür bağlantılar da onu izler. Kalanı tahmin edilmez.
 */
export class NoteLinks {
  private readonly links = new Map<string, { note: string; web: boolean }>();
  private readonly titles = new Map<string, SeedPage[]>();
  private readonly guids = new Map<string, SeedPage>();
  private readonly pages = new Set<SeedPage>();

  note(page: SeedPage, guid?: string) {
    const title = sameTitle(page.title);
    if (title) this.titles.set(title, [...(this.titles.get(title) ?? []), page]);
    if (guid) this.guids.set(guid.toLowerCase(), page);
  }
  /** Bağlantının, bütün notlar okununca çözülecek geçici yeri. */
  hold(href: string): string | undefined {
    if (!NOTE_LINK.test(href)) return undefined;
    // Aynı adrese iki kez bağlantı verilebilir; yazıları karışmasın.
    const id = `${this.links.size}:${href}`;
    this.links.set(id, { note: href.match(new RegExp(GUID, "gi"))?.at(-1)?.toLowerCase() ?? href, web: /^https/i.test(href) });
    return id;
  }
  wrote(page: SeedPage) {
    this.pages.add(page);
  }

  settle(haul: Haul) {
    if (!this.links.size) return;
    // Yarıda bırakılan dosyanın sayfaları hedef olamaz.
    const live = new Set(haul.pages);
    const held = new Map([...this.links].map(([id, link]) => [linkTo(id), { ...link, id }]));
    const heldBy = (item: StoredInline) => ("page" in item ? held.get(linkTo(item.page)) : "text" in item && item.link ? held.get(item.link) : undefined);
    /** Yazıdaki her satır içi listeyi gezer. */
    const each = (value: Json, change: (items: StoredInline[]) => StoredInline[]): Json => {
      if (Array.isArray(value)) return value.some((item) => heldBy((item ?? {}) as StoredInline)) ? (change(value as unknown as StoredInline[]) as unknown as Json) : value.map((item) => each(item, change));
      return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, each(item, change)])) : value;
    };
    const words = new Map<string, string>();
    for (const page of this.pages) each(page.content, (items) => {
      for (const item of items) {
        const link = heldBy(item);
        if (link) words.set(link.id, (words.get(link.id) ?? "") + plain([item]));
      }
      return items;
    });
    const found = new Map<string, Set<SeedPage>>();
    for (const [id, text] of words) {
      const { note } = this.links.get(id)!;
      const known = this.guids.get(note);
      const same = known ? [known] : (this.titles.get(sameTitle(text)) ?? []).filter((page) => live.has(page));
      if (same.length === 1) found.set(note, (found.get(note) ?? new Set()).add(same[0]!));
    }
    for (const page of this.pages) {
      const lost = new Set<string>();
      page.content = each(page.content, (items) => {
        const next: StoredInline[] = [];
        let last = "";
        for (const item of items) {
          const link = heldBy(item);
          const targets = link && found.get(link.note);
          const target = targets?.size === 1 ? [...targets][0]! : undefined;
          if (!link) next.push(item);
          else if (target && words.get(link.id) === target.title) {
            // Yazısı hedefin adı olan bağlantı, adı değişince onu izleyen sayfa bağlantısıdır.
            if (last !== link.id) next.push({ page: target.id });
          } else if ("text" in item) {
            const { link: _, ...bare } = item;
            const web = link.web ? link.id.slice(link.id.indexOf(":") + 1) : undefined;
            next.push(target ? { ...bare, link: linkTo(target.id) } : web ? { ...bare, link: web } : bare);
            if (!target && !web) lost.add(link.id);
          } else if (target) next.push({ page: target.id });
          last = link?.id ?? "";
        }
        return next;
      });
      for (const id of lost) haul.lose("noteLinks", `${page.title}: ${words.get(id)}`);
    }
  }
}

/** Evernote'un .enex dosyası: her not bir sayfa olur; ekleri notun içindedir. */
export async function readEvernote(source: Source, haul: Haul, words: { tags: string; from: string; more: string }, noteLinks: NoteLinks): Promise<void> {
  source.budget?.text(source.size);
  const text = decodeText(await source.read());
  // Büyük dosyada bütün notlar birden ağaca çevrilmez.
  const notes = text.match(/<note>[^]*?<\/note>/g);
  if (!notes) {
    if (!/<en-export\b/.test(text)) throw new BadFile();
    haul.skip(source.path, "empty");
    return;
  }
  const parser = new DOMParser();
  const parent = notes.length > 1 ? haul.frame({ title: titleFrom(source.path) }) : undefined;
  const readNote = (raw: string) => {
    const note = parser.parseFromString(raw, "text/xml");
    const child = (name: string) => [...note.documentElement.children].find((each) => each.nodeName === name);
    const title = child("title")?.textContent?.trim() ?? "";
    const place = `${source.path}: ${title || "?"}`;
    if (note.querySelector("parsererror")) {
      haul.skip(`${source.path}: ${/<title>([^<]*)/.exec(raw)?.[1] ?? "?"}`, "broken", "note");
      return;
    }
    const files = new Map<string, Source>();
    const broken: string[] = [];
    let lost = 0;
    for (const resource of note.querySelectorAll("resource")) {
      const data = resource.querySelector("data")?.textContent?.replace(/\s+/g, "");
      if (!data) continue;
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      } catch {
        broken.push(resource.querySelector("resource-attributes > file-name")?.textContent?.trim() || "?");
        continue;
      }
      const hash = md5(bytes);
      const mime = resource.querySelector("mime")?.textContent?.trim() ?? "";
      const name = resource.querySelector("resource-attributes > file-name")?.textContent?.trim() || `${title || titleFrom(source.path)}-${files.size + 1}.${ENDS[mime] ?? "bin"}`;
      files.set(hash, { path: `${place}/${hash}/${name}`, size: bytes.length, read: async () => bytes });
    }
    const links: Links = {
      to: (href) => {
        const other = noteLinks.hold(href);
        // Adı eşleşmesin diye boş; hangi nota gittiği bütün notlar okununca belli olur.
        if (other) return { page: other, title: "\0" };
        const file = href.startsWith("en-media:") ? files.get(href.slice(9).toLowerCase()) : undefined;
        if (!file) return undefined;
        used.add(file);
        return haul.file(file);
      },
      lost: () => void lost++,
    };
    const used = new Set<Source>();
    const content = (child("content")?.textContent ?? "").replace(/<!DOCTYPE[^>]*>/i, "").replace(/<\?xml[^>]*\?>/i, "");
    // Yazım kurallarına uymayan eski notlar da okunabilsin diye HTML olarak denenir.
    const strict = parser.parseFromString(content.replace(/&nbsp;/g, "\u00a0"), "text/xml");
    const body = strict.querySelector("parsererror") ? parser.parseFromString(content.replace(/<(en-(?:media|todo)\b[^>]*)\/>/gi, "<$1></$1>").replace(/<\/en-media[^>]*>/gi, "</en-media>").replace(/<\/en-todo[^>]*>/gi, "</en-todo>"), "text/html").body : strict.documentElement;
    if (body.querySelector("en-crypt")) haul.skip(place, "locked");
    const blocks: StoredBlock[] = readHtml(body, links);
    for (const task of note.querySelectorAll("task")) {
      blocks.push(block("todo", task.querySelector("title")?.textContent?.trim() ?? "", { done: task.querySelector("taskStatus")?.textContent === "completed" || undefined }));
    }
    // Yazıda gösterilmeyen ekler de kaybolmaz.
    for (const [hash, file] of files) if (!used.has(file)) blocks.push(...readHtml(parser.parseFromString(`<en-media hash="${hash}"></en-media>`, "text/html").body, links));
    // Yazının gösterip bulamadığı eklerin bir bölümü bozuk olanlardır; aynı ek iki kez sayılmaz.
    for (const [i, each] of broken.entries()) haul.skip(`${place} · ${i + 1}: ${each}`, "broken", "file");
    for (let i = broken.length; i < lost; i++) haul.skip(`${place} · ${i + 1}`, "missing");
    const tags = [...note.documentElement.children].filter(({ nodeName }) => nodeName === "tag").flatMap((tag) => tag.textContent?.trim() || []);
    const address = note.querySelector("note-attributes > source-url")?.textContent?.trim();
    const about = [
      ...tagLine(tags, words.tags),
      ...(address && /^https?:/i.test(address) ? [block("text", [{ text: `${words.from}: `, bold: true }, { text: address, link: address }])] : []),
    ];
    const created = moment(child("created")?.textContent);
    const page = haul.page({ title, parent: parent?.id, ...(created && { created_at: created, edited_at: moment(child("updated")?.textContent) ?? created }) });
    setBlocks(page, [...about, ...blocks]);
    noteLinks.note(page, child("guid")?.textContent?.trim());
    noteLinks.wrote(page);
    if (note.querySelector("note-attributes > reminder-time") && !note.querySelector("note-attributes > reminder-done-time")) haul.lose("reminders", title || "?");
  };
  for (const raw of notes) {
    const from = haul.pages.length;
    try {
      readNote(raw);
    } catch (error) {
      console.error("Not okunamadı", (error as Error).name);
      haul.pages.length = from;
      haul.skip(`${source.path}: ${/<title>([^<]*)/.exec(raw)?.[1] ?? "?"}`, "broken", "note");
    }
  }
  haul.list(parent, words.more);
  // Yarım inmiş dosyanın sonundaki not.
  const cut = text.lastIndexOf("<note>");
  if (cut > text.lastIndexOf("</note>")) haul.skip(`${source.path}: ${/<title>([^<]*)/.exec(text.slice(cut))?.[1] ?? "?"}`, "broken", "note");
}
