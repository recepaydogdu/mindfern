/* Dosyanın türü; `src-tauri/src/images.rs` ve `files.rs` ile aynı liste. Web'de tarayıcı da sunucu da bunu kullanır. */

/** Hiçbir yerde sayfa ya da resim olarak gösterilmeyen tür. HTML, SVG ve tanınmayan her şey budur. */
export const PLAIN = "application/octet-stream";

const SOUND_AND_FILM: Record<string, string> = {
  mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mp3: "audio/mpeg", weba: "audio/webm", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav",
  flac: "audio/flac", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", aif: "audio/aiff", aiff: "audio/aiff",
};

/** Türü anlamak için dosyanın başından gereken bayt. */
export const HEAD = 16;

/** Resmin türü adından değil içeriğinden bulunur. Kod taşıyabilen SVG resim sayılmaz. */
export function imageMime(head: Uint8Array): string | undefined {
  const at = (from: number, text: string) => [...text].every((char, i) => head[from + i] === char.charCodeAt(0));
  if (at(0, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (at(0, "\xff\xd8\xff")) return "image/jpeg";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(4, "ftypavif") || at(4, "ftypavis")) return "image/avif";
  if (at(4, "ftyphei") || at(4, "ftypmif1")) return "image/heic";
  return undefined;
}

/** Ses ve videonun türü adından bulunur; kalanlar ekranda gösterilmez. */
export const mimeOf = (name: string, head: Uint8Array): string => imageMime(head) ?? SOUND_AND_FILM[/\.([^.]*)$/.exec(name)?.[1]?.trim().toLowerCase() ?? ""] ?? PLAIN;

/** Ekranda gösterilebilen türler; sunucu bunların dışındakini düz dosya olarak verir. */
export const SHOWN: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/heic", ...Object.values(SOUND_AND_FILM)]);

/** Dosyanın kimliği: içeriğinin SHA-256 özeti. */
export const isFileId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{64}$/.test(id);

/** Yazıda geçen dosya kimlikleri. Emin olunamayan da sayılır: fazlası zararsızdır, eksiği dosya kaybettirir. */
export const fileIdsIn = (text: string): string[] => (text.length < 64 ? [] : (text.match(/[0-9a-f]{64}/gi) ?? []).map((id) => id.toLowerCase()));

export async function digestOf(bytes: BufferSource): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
