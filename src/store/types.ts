export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Sayfa, veritabanı, satır, tahta ve hesap tablosu aynı türden kayıttır. */
export interface Page {
  id: string;
  kind: string;
  title: string;
  icon: Json;
  cover: Json;
  parent: string | null;
  /** Kesirli sıra: taşımada yalnız taşınan kayıt değişir. */
  position: string;
  props: Json;
  fields: Json;
  views: Json;
  style: Json;
  pinned: boolean;
  locked: boolean;
  template: boolean;
  created_at: number;
  edited_at: number;
  trashed_at: number | null;
}

export type PagePatch = Partial<Omit<Page, "id">>;
export type Table = "pages" | "comments" | "versions" | "chats" | "settings";
export type Task = { block: string; text: string; done: boolean };

export type Op =
  | { op: "put"; table: Table; id: string; set: Record<string, unknown> }
  | { op: "content"; id: string; content: Json; text: string; links: string[]; tasks: Task[] }
  | { op: "keep"; id: string }
  | { op: "erase"; table: Table; ids: string[] };

export interface Snapshot {
  pages: Page[];
  settings: Record<string, Json>;
  /** Notların hangi alanın olduğu. */
  space?: string;
}

/** Sayfanın saklanmış eski hâli. */
export interface Version {
  id: string;
  title: string;
  content: Json;
  created_at: number;
}

export interface FileInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** Çalışma alanı. Her alanın notları ayrı durur. */
export interface Space {
  id: string;
  /** Boşsa adı daha verilmemiş ilk alandır. */
  name: string;
  icon: Json;
  first: boolean;
  deleted_at?: number;
}
export interface SpaceList {
  open: string;
  list: Space[];
  /** Silinip geri getirilebilen alanlar. */
  deleted: Space[];
}

export type ErrorKind = "full" | "corrupt" | "tooNew" | "missing" | "busy" | "invalid" | "signedOut" | "accountClosed" | "accountFull" | "serverFull" | "dayLimit" | "dayFull" | "notesFull" | "offline" | "other";

const kinds: readonly unknown[] = ["full", "corrupt", "tooNew", "missing", "busy", "invalid", "signedOut", "accountClosed", "accountFull", "serverFull", "dayLimit", "dayFull", "notesFull", "offline", "other"];

export function errorKind(error: unknown): ErrorKind {
  const kind = (error as { kind?: unknown } | null)?.kind;
  return kinds.includes(kind) ? (kind as ErrorKind) : "other";
}

/** Aramada seçilebilen türler: ilk altısı sayfanın kendisi ya da görünümü, sonuncusu içindeki ses. */
export const WHATS = ["page", "table", "cards", "board", "sheet", "ink", "voice"] as const;
export type What = (typeof WHATS)[number];

/** Aramayı zaman ve türle daraltır. Sayfa bu arada oluştuysa ya da en son bu arada değiştiyse uyar. */
export interface Narrow {
  since?: number;
  /** Bu an dışarıda kalır. */
  until?: number;
  what?: What;
}

/** Aramada bulunan sayfa. */
export interface Hit {
  id: string;
  /** Eşleşen yerden başlayan birkaç satır; yalnız başlık eşleştiyse sayfanın başı. */
  lines: string[];
  cut: boolean;
  inside: boolean;
}

/** Adı geçen ama bağlanmamış sayfa. */
export interface Mention {
  id: string;
  line: string;
  /** `false` ise yazı, sayfadaki eşzamanlı bir bloğun içindedir. */
  own: boolean;
}

/** Sayfadaki işaretlenmemiş yapılacak. */
export interface OpenTask {
  /** Göründüğü sayfa. */
  host: string;
  /** Yazıldığı içerik; eşzamanlı bloktaysa göründüğü sayfadan başkadır. */
  page: string;
  block: string;
  text: string;
}

/** Asistanla yapılan sohbet; içi `src/assistant/chat.ts` biçimindedir. */
export interface ChatRecord {
  id: string;
  title: string;
  /** Sohbetin başladığı sayfa. */
  page: string | null;
  messages: Json;
  created_at: number;
  edited_at: number;
}

export type RecentNote = Pick<Note, "id" | "page" | "text" | "created_at">;

/** Notun yeri. Metne bağlı notun kimliği yazının içinde de durur; yazı silinirse blok kalır. */
export interface NoteAnchor {
  block: string;
  quote?: string;
}

/** Kenar notu ya da ona yazılan yanıt. */
export interface Note {
  id: string;
  page: string;
  /** Yanıtın bağlı olduğu not. */
  parent: string | null;
  /** `null` ise not sayfanın bütününedir. */
  anchor: NoteAnchor | null;
  text: string;
  created_at: number;
  resolved_at: number | null;
}
