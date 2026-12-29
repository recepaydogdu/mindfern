import { generateNKeysBetween } from "fractional-indexing";
import { fill } from "../i18n/fill";
import type { StoredBlock, StoredInline } from "../editor/format";
import { newId } from "../database/model";
import { MAX_FILE_SIZE } from "../store/backend";
import type { Json, Note } from "../store/types";
import type { PageProgress } from "../study/cards";
import type { SeedPage } from "../templates/seed";
import type { Target } from "./html";
import type { Source } from "./zip";

/** Dosyanın alınmama nedeni. */
export type Reason = "type" | "empty" | "broken" | "tooBig" | "tooMuch" | "pdf" | "old" | "locked" | "missing" | "hidden" | "unused" | "backup" | "part" | "trashed" | "settings" | "routine" | "repeat" | "form" | "filter" | "version" | "accountFull" | "serverFull" | "product" | "encrypted" | "twin";
/**
 * Özetteki öbek. `note`: gelmeyen not. `trash`: kaynakta çöpte olan not. `file`: gelmeyen ek. `source`: hiç okunamayan
 * zip ya da dışa aktarma dosyası. `part`: not geldi, bir bölümü gelmedi. `other`: not olmayan dosyalar ve ayarlar.
 */
export const LEFT = ["note", "trash", "file", "source", "part", "other"] as const;
export type Left = (typeof LEFT)[number];
export interface Skipped {
  path: string;
  reason: Reason;
  what: Left;
}

/** Not geldi ama bu özelliğinin karşılığı yok ya da dosyada eksik. */
export const TRAITS = ["noteLinks", "reminders", "shared", "color"] as const;
export type Trait = (typeof TRAITS)[number];

const DOCUMENT = /\.(md|markdown|txt|html?|csv|tsv|docx|xls[xm]|pptx)$/i;
const LEFT_OF: Partial<Record<Reason, Left>> = {
  trashed: "trash", missing: "file", accountFull: "file", serverFull: "file", locked: "part", part: "part", repeat: "part", form: "part", filter: "part",
  hidden: "other", product: "other", unused: "other", backup: "other", settings: "other", routine: "other", pdf: "other", old: "other",
};
const leftOf = (path: string, reason: Reason): Left => LEFT_OF[reason] ?? (reason === "type" ? (path.includes(": ") ? "part" : "other") : DOCUMENT.test(path) ? "note" : "source");

/** İçe alınacak ek. `id` yalnız aktarma boyunca geçerlidir; kaydedilince gerçek kimliğiyle değişir. */
export interface Attached {
  id: string;
  name: string;
  path: string;
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}

/** Toplayan sayfada bağlantısı gösterilen en çok not; binlercesi sayfayı ağırlaştırırdı. */
const LISTED = 200;

type NewPage = Partial<Omit<SeedPage, "content">> & { title: string; blocks?: StoredBlock[]; content?: Json };

/** Okunan dosyalardan çıkan sayfalar, ekler ve alınamayanlar. Hiçbir şey kaydedilmeden önce toplanır. */
export class Haul {
  readonly pages: SeedPage[] = [];
  readonly files = new Map<string, Attached>();
  readonly skipped: Skipped[] = [];
  /** Kenar notları; sayfa kimlikleri buradaki sayfalarınkidir. */
  readonly notes: Note[] = [];
  /** Çalışma kartlarının ilerlemesi, sayfa sayfa. */
  readonly study: Record<string, PageProgress> = {};
  /** Yalnız notları bir arada tutmak için açılan sayfalar; gelen not sayılmazlar. */
  readonly frames = new Set<string>();
  /** Taşınamayan özellikler ve hangi notta oldukları. */
  readonly traits = new Map<Trait, string[]>();
  /** Kutuları ana sayfadaki işlere sayılmayan notlar geldi. */
  uncounted = false;
  /** Dosyasında hatırlatma hiç bulunmayan kaynaktan not geldi. */
  noReminders = false;
  /** Günlük sayfaların altında durduğu sayfa. */
  daily?: string;
  /** Üstü verilmeyen sayfaların konacağı yer. */
  home: string | null = null;
  private readonly last = new Map<string | null, string>();
  private readonly attached = new Map<string, string>();
  private readonly told = new Set<string>();

  /** Sayfa ekler; verilen sıra korunur. Döndürülen kayıt sonradan değiştirilebilir. */
  page({ blocks, ...page }: NewPage): SeedPage {
    const parent = page.parent ?? this.home;
    const position = page.position ?? generateNKeysBetween(this.last.get(parent) ?? null, null, 1)[0]!;
    this.last.set(parent, position);
    const made: SeedPage = {
      id: crypto.randomUUID(), kind: "page", icon: null, cover: null, props: null, fields: null, views: null, style: null, template: false, content: null,
      ...page,
      parent,
      position,
    };
    if (blocks) setBlocks(made, blocks);
    this.pages.push(made);
    return made;
  }

  /** Not olmayan, yalnız altındakileri toplayan sayfa. */
  frame(page: NewPage): SeedPage {
    const made = this.page(page);
    this.frames.add(made.id);
    return made;
  }

  /** Toplayan sayfa boş açılıp notlar gelmemiş gibi durmasın: altındakilerin bağlantıları konur. */
  list(frame: SeedPage | undefined, more: string) {
    if (!frame) return;
    const under = this.pages.filter(({ parent }) => parent === frame.id);
    setBlocks(frame, [...under.slice(0, LISTED).map(({ id }) => block("page", undefined, { page: id })), ...(under.length > LISTED ? [block("text", fill(more, { count: String(under.length - LISTED) }))] : [])]);
  }

  /** Notun eki: alınır ya da neden alınmadığı söylenir. */
  file(source: Source, path = source.path, name = path.split("/").at(-1)!): Target | null {
    if (source.size > MAX_FILE_SIZE) {
      this.skip(path, "tooBig", "file");
      return null;
    }
    return { file: this.attach({ ...source, path }, name), name, size: source.size };
  }

  /** Eki bir kez alır; aynı dosya birçok yerde geçebilir. */
  attach(source: Source, name = source.path.split("/").at(-1)!): string {
    const known = this.attached.get(source.path);
    if (known) return known;
    const id = crypto.randomUUID();
    this.attached.set(source.path, id);
    this.files.set(id, { id, name, path: source.path, read: source.read });
    return id;
  }

  skip(path: string, reason: Reason, what = leftOf(path, reason)) {
    // Aynı ek birkaç yerde geçse de bir kez söylenir. Notlar aynı adı taşıyabilir; her biri sayılır.
    const key = `${reason} ${path}`;
    if (what !== "note" && what !== "trash" && this.told.has(key)) return;
    this.told.add(key);
    this.skipped.push({ path, reason, what });
  }

  lose(trait: Trait, note: string) {
    const all = this.traits.get(trait);
    if (all) all.push(note);
    else this.traits.set(trait, [note]);
  }
}

export const setBlocks = (page: SeedPage, blocks: StoredBlock[]) => {
  page.content = blocks.length ? ({ v: 1, blocks } as unknown as Json) : null;
};

/** Saklanan biçimde blok; boş özellikler yazılmaz. */
export function block(type: string, content?: string | StoredInline[], props?: Record<string, Json | undefined>, children?: StoredBlock[]): StoredBlock {
  const kept = Object.entries(props ?? {}).filter(([, value]) => value !== undefined && value !== "") as [string, Json][];
  const inline = typeof content === "string" ? (content ? [{ text: content }] : []) : content;
  return {
    id: newId(),
    type,
    ...(kept.length && { props: Object.fromEntries(kept) }),
    ...(inline?.length && { content: inline }),
    ...(children?.length && { children }),
  };
}

const KINDS: [RegExp, string][] = [
  [/\.(png|jpe?g|gif|webp|avif|heic|heif|bmp|svg|tiff?|ico)$/i, "image"],
  [/\.(mp4|mov|m4v|webm)$/i, "video"],
  [/\.(mp3|m4a|weba|wav|aac|ogg|oga|flac|aiff?)$/i, "audio"],
];
/** Ekin türüne uyan blok. */
export function fileBlock(file: string, name: string, more: { caption?: string; size?: number; width?: number } = {}): StoredBlock {
  const type = KINDS.find(([end]) => end.test(name))?.[1] ?? "file";
  const { caption, size, width } = more;
  return block(type, undefined, { file, name, ...(type === "file" ? { size } : type === "audio" ? {} : { caption }), ...(type === "image" && { width }) });
}

export const fileOf = ({ file, name, size }: Extract<Target, { file: string }>): StoredBlock => fileBlock(file, name, { size });

export interface TableCell {
  content: StoredInline[];
  colspan?: number;
  rowspan?: number;
}
/** Satırları eşit genişliğe tamamlanmış tablo. */
export function tableBlock(rows: TableCell[][], headerRows = 0): StoredBlock {
  const width = Math.max(1, ...rows.map((row) => row.reduce((sum, { colspan = 1 }) => sum + colspan, 0)));
  // Aşağı uzayan hücrelerin kapladığı yerler sayılmazsa satırlar fazladan hücre alırdı.
  const covered: number[] = Array(rows.length).fill(0);
  return {
    id: newId(),
    type: "table",
    table: {
      columns: Array(width).fill(null),
      ...(headerRows && { headerRows }),
      rows: rows.map((cells, at) => {
        for (const { colspan = 1, rowspan = 1 } of cells) for (let i = 1; i < rowspan && at + i < rows.length; i++) covered[at + i]! += colspan;
        const used = covered[at]! + cells.reduce((sum, { colspan = 1 }) => sum + colspan, 0);
        const all = [...cells, ...Array.from({ length: Math.max(0, width - used) }, (): TableCell => ({ content: [] }))];
        return all.map(({ content, colspan = 1, rowspan = 1 }) => ({
          content,
          ...((colspan > 1 || rowspan > 1) && { props: { ...(colspan > 1 && { colspan }), ...(rowspan > 1 && { rowspan: Math.min(rowspan, rows.length - at) }) } }),
        }));
      }),
    },
  };
}

export type Marks = Omit<Extract<StoredInline, { text: string }>, "text">;
/** Yan yana aynı biçimli parçaları birleştirir, boşları atar. */
export function joinInline(items: StoredInline[]): StoredInline[] {
  const joined: StoredInline[] = [];
  const look = ({ text: _, ...marks }: Extract<StoredInline, { text: string }>) => JSON.stringify(Object.entries(marks).sort());
  for (const item of items) {
    const last = joined.at(-1);
    if ("text" in item && !item.text) continue;
    if ("text" in item && last && "text" in last && look(last) === look(item)) joined[joined.length - 1] = { ...last, text: last.text + item.text };
    else joined.push(item);
  }
  return joined;
}
export function trimInline(items: StoredInline[]): StoredInline[] {
  const all = joinInline(items);
  const cut = (at: number, pattern: RegExp) => {
    const item = all.at(at);
    if (item && "text" in item) all[at < 0 ? all.length - 1 : at] = { ...item, text: item.text.replace(pattern, "") };
  };
  cut(0, /^\s+/);
  cut(-1, /\s+$/);
  return all.filter((item) => !("text" in item) || item.text);
}
export const plain = (items: StoredInline[] = []) => items.map((item) => ("text" in item ? item.text : "date" in item ? item.date : "")).join("");

/** Düz yazı; içindeki adresler bağlantı olur, başka hiçbir işaret yorumlanmaz. */
export function linked(text: string): StoredInline[] {
  const items: StoredInline[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    let link = found.replace(/[?!.,:;'’”]+$/, "");
    while (link.endsWith(")") && link.split(")").length > link.split("(").length) link = link.slice(0, -1);
    items.push({ text: text.slice(from, index) }, { text: link, link });
    from = index + link.length;
  }
  return joinInline([...items, { text: text.slice(from) }]);
}
/** Adı olmayan notun adı: yazısının ilk satırı. Yazı yerinde de kalır. */
export function firstLine(text: string): string {
  const line = text.split("\n").map((each) => each.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  return `${(cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : [...cut].slice(0, -1).join("")).trim()}…`;
}
/** Notun etiketleri, yazının başında. */
export const tagLine = (tags: readonly string[], word: string): StoredBlock[] => (tags.length ? [block("text", [{ text: `${word}: `, bold: true }, { text: tags.join(", ") }])] : []);
/** Geçerli bir an değilse `undefined`. */
export const moment = (time: number): number | undefined => (time > 0 && time < 8.64e15 ? Math.floor(time) : undefined);

/** Dosya adından sayfa adı. */
export const titleFrom = (path: string) => path.split("/").at(-1)!.replace(/\.[^.]{1,8}$/, "").trim();

/** Yazının içine gömülmüş dosya (`data:` adresi). */
export function dataFile(href: string, haul: Haul): Target | undefined {
  const found = /^data:([\w.+-]+\/[\w.+-]+)?((?:;[^,;]*)*),/i.exec(href);
  if (!found) return undefined;
  try {
    const body = href.slice(found[0].length);
    const bytes = /;base64/i.test(found[2]!) ? Uint8Array.from(atob(decodeURIComponent(body).replace(/\s+/g, "")), (char) => char.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
    const mime = found[1]?.toLowerCase() ?? "";
    const name = `resim-${haul.files.size + 1}.${{ "image/jpeg": "jpg", "image/svg+xml": "svg" }[mime] ?? mime.split("/")[1] ?? "bin"}`;
    return { file: haul.attach({ path: `data:${haul.files.size}/${name}`, size: bytes.length, read: async () => bytes }), name, size: bytes.length };
  } catch {
    return undefined;
  }
}
