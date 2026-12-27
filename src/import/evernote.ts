import type { StoredBlock } from "../editor/format";
import { block, type Haul, setBlocks, titleFrom } from "./haul";
import { type Links, readHtml } from "./html";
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

/** Evernote'un .enex dosyası: her not bir sayfa olur; ekleri notun içindedir. */
export async function readEvernote(source: Source, haul: Haul, words: { tags: string; from: string }): Promise<void> {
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
  const parent = notes.length > 1 ? haul.page({ title: titleFrom(source.path) }).id : undefined;
  for (const raw of notes) {
    const note = parser.parseFromString(raw, "text/xml");
    const child = (name: string) => [...note.documentElement.children].find((each) => each.nodeName === name);
    const title = child("title")?.textContent?.trim() ?? "";
    const place = `${source.path}: ${title || "?"}`;
    if (note.querySelector("parsererror")) {
      haul.skip(`${source.path}: ${/<title>([^<]*)/.exec(raw)?.[1] ?? "?"}`, "broken");
      continue;
    }
    const files = new Map<string, Source>();
    for (const resource of note.querySelectorAll("resource")) {
      const data = resource.querySelector("data")?.textContent?.replace(/\s+/g, "");
      if (!data) continue;
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      } catch {
        haul.skip(place, "broken");
        continue;
      }
      const hash = md5(bytes);
      const mime = resource.querySelector("mime")?.textContent?.trim() ?? "";
      const name = resource.querySelector("resource-attributes > file-name")?.textContent?.trim() || `${title || titleFrom(source.path)}-${files.size + 1}.${ENDS[mime] ?? "bin"}`;
      files.set(hash, { path: `${place}/${hash}/${name}`, size: bytes.length, read: async () => bytes });
    }
    const links: Links = {
      to: (href) => {
        const file = href.startsWith("en-media:") ? files.get(href.slice(9).toLowerCase()) : undefined;
        if (!file) return undefined;
        const name = file.path.split("/").at(-1)!;
        used.add(file);
        return { file: haul.attach(file, name), name, size: file.size };
      },
      lost: () => haul.skip(place, "missing"),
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
    const tags = [...note.documentElement.children].filter(({ nodeName }) => nodeName === "tag").map((tag) => tag.textContent?.trim()).filter(Boolean);
    const address = note.querySelector("note-attributes > source-url")?.textContent?.trim();
    const about = [
      ...(tags.length ? [block("text", [{ text: `${words.tags}: `, bold: true }, { text: tags.join(", ") }])] : []),
      ...(address && /^https?:/i.test(address) ? [block("text", [{ text: `${words.from}: `, bold: true }, { text: address, link: address }])] : []),
    ];
    const created = moment(child("created")?.textContent);
    const page = haul.page({ title, parent, ...(created && { created_at: created, edited_at: moment(child("updated")?.textContent) ?? created }) });
    setBlocks(page, [...about, ...blocks]);
  }
}
