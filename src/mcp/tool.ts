import type { Boards } from "../board/board";
import type { Calendars } from "../calendar/calendars";
import type { Commands } from "../commands";
import type { Documents } from "../editor/documents";
import type { StoredContent } from "../editor/format";
import type { ExportKind } from "../export/save";
import type { Language, Translate } from "../i18n";
import type { Brought } from "../import/save";
import type { Notes } from "../notes/notes";
import type { PresentControl } from "../present/Present";
import type { Books } from "../sheet/book";
import type { backend } from "../store/backend";
import { same } from "../store/merge";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { Group, Level } from "./access";
import { type Schema, ToolError } from "./schema";

/** Araçların kullandığı her şey. */
export interface Tools {
  space: Workspace;
  commands: Commands;
  documents: Documents;
  boards: Boards;
  books: Books;
  notes: Notes;
  calendars: Calendars;
  backend: Pick<typeof backend, "search" | "addImage" | "addFile" | "versions" | "openTasks">;
  language: Language;
  t: Translate;
  /** Yeni sayfaların kullanıcının seçtiği görünümü. */
  newLook: () => Partial<Page>;
  /** Kabuğun yaptığı işler. */
  shell: {
    open: (page: string, block?: string) => void;
    present: (page: string) => void;
    /** Açık sunumu yönetir; sunum yoksa `false`. */
    control: (asked: PresentControl) => boolean;
    /** Dosyayı İndirilenler'e yazar ve yerini döndürür. */
    save: (page: string, kind: ExportKind | "png") => Promise<string>;
    /** Saklanan resmin piksel olarak boyu; açılamıyorsa `undefined`. */
    measure: (file: string) => Promise<{ w: number; h: number } | undefined>;
    /** Bilgisayardaki dosyayı okur; gizli ve sistem klasörleri kapalıdır. */
    read: (path: string) => Promise<File>;
    bring: (file: File) => Promise<Brought>;
    /** Sayfadaki resimler, çizimler ve tahtanın kendisi. */
    pictures: (page: string, from: number, count: number) => Promise<{ all: string[]; shown: { data: string; mimeType: string }[] }>;
  };
}

export interface Outcome {
  /** Yapay zekâya dönen yanıt, İngilizce. */
  text: string;
  images?: { data: string; mimeType: string }[];
  /** Yapılanı geri alır; `false` ise arada başka değişiklik olduğu için geri alınamadı. */
  undo?: () => void | boolean | Promise<void | boolean>;
  /** Yapılan işin gösterileceği sayfa. */
  page?: string;
}

/** Onay kartında ve iş listesinde görünen, kullanıcının dilindeki yazı. */
export interface About {
  title: string;
  /** Eklenecek ya da değişecek metin. */
  detail?: string;
  /** Sayfanın yazısı değişecekse eski ve yeni hâli. */
  change?: Change;
}

/** Sayfanın yazısında yapılacak değişiklik. Kartta gösterilen de yazılan da budur. */
export interface Change {
  page: string;
  before: StoredContent;
  after: StoredContent;
  /** Yapılınca yapay zekâya dönen yanıt, İngilizce. */
  said: string;
}

/** Sayfa, değişiklik hazırlandıktan sonra değişmiş; üstüne yazılmadı. */
export class Stale extends Error {}

export interface Tool {
  name: string;
  group: Group;
  /** Girdiye göre başka izin gerekiyorsa. */
  groupFor?: (args: never, tools: Tools) => Group;
  /** Sürekli izin verilmiş olsa da her seferinde sorulur. */
  asks?: true;
  /** Eklenti aracının kendi izni. Varsa grup iznine bakılmaz ve araç öbür işleri bekletmez. */
  own?: Level;
  /** Yapay zekânın okuduğu açıklama, İngilizce. */
  description: string;
  input: Schema & { type: "object" };
  /** Okuyan araçlarda yoktur; onlar iş listesine yazılmaz. */
  about?: (args: never, tools: Tools) => About | Promise<About>;
  /** `shown`, kullanıcının kartta görüp onayladığı değişikliktir; varsa yalnız o yazılır. */
  run: (args: never, tools: Tools, shown?: Change) => Outcome | Promise<Outcome>;
}

/** Girdisinin türü belli olan araç tanımı. */
export const tool = <Args>(definition: Omit<Tool, "about" | "run" | "groupFor"> & { groupFor?: (args: Args, tools: Tools) => Group; about?: (args: Args, tools: Tools) => About | Promise<About>; run: (args: Args, tools: Tools, shown?: Change) => Outcome | Promise<Outcome> }) =>
  definition as unknown as Tool;

/** Sayfanın yazısını değiştiren araç. Değişikliği bir kez hazırlar; kart onu gösterir, onaylanınca o yazılır. */
export const writer = <Args>({ about, plan, ...rest }: Omit<Tool, "about" | "run" | "groupFor"> & { about: (args: Args, tools: Tools) => About; plan: (args: Args, tools: Tools) => Promise<Change & { detail?: string }> }) =>
  tool<Args>({
    ...rest,
    about: async (args, tools) => {
      const { detail, ...change } = await plan(args, tools);
      return { ...(detail && { detail }), ...about(args, tools), change };
    },
    run: async (args, tools, shown) => write(tools, shown ?? (await plan(args, tools))),
  });

export const PAGE_ID = { type: "string", description: "Page id, from search_notes, list_pages or a mindfern://page/<id> link." } as const;

export const idOf = (given: string) => /^(?:mindfern:\/\/page\/)?([^#/?]+)/.exec(given.trim())?.[1] ?? given;

/** Çöpte olmayan sayfa. */
export function livePage({ space }: Tools, given: string): Page {
  const page = space.page(idOf(given));
  if (!page || page.kind === "synced") throw new ToolError(`No page with id "${given}". Use search_notes or list_pages to find the right id.`);
  if (page.trashed_at !== null) throw new ToolError(`"${page.title}" is in the trash. Use restore_page first.`);
  return page;
}

/** Değiştirilebilen sayfa; kilidi yalnız kullanıcı açar. */
export function openPage(tools: Tools, given: string): Page {
  const page = livePage(tools, given);
  if (page.locked) throw new ToolError(`"${page.title}" is locked. Only the user can unlock it in Mindfern.`);
  return page;
}

/** Yazılardan oluşan sayfa; tahta, hesap tablosu ve el yazısı değil. */
export function textPage(tools: Tools, given: string): Page {
  const page = openPage(tools, given);
  if (page.kind !== "page") throw new ToolError(`"${page.title}" is a ${page.kind}, not a text page. Use the tools made for it.`);
  return page;
}

export const nameOf = ({ t }: Pick<Tools, "t">, page: Page | undefined) => page?.title || t("page.untitled");

export const contentOf = async ({ space }: Tools, id: string) => structuredClone((await space.content(id)) ?? { v: 1, blocks: [] }) as unknown as StoredContent;


/**
 * Sayfanın yazısını değiştirir ve geri alacak işlevi döndürür. Önceki hâl sayfa geçmişine de
 * eklenir. Sayfa sonradan değiştiyse geri alma ona dokunmaz. `expected` verilirse sayfa hâlâ
 * öyle değilse hiçbir şey yazılmaz.
 */
export async function putText(tools: Tools, id: string, content: StoredContent, expected?: StoredContent): Promise<() => Promise<boolean>> {
  const { space, documents } = tools;
  const check = async () => {
    if (expected && !same(await contentOf(tools, id), expected)) throw new Stale();
  };
  await check();
  const before = await space.content(id);
  if (before !== null) {
    await space.keepVersion(id);
    // Eski hâl saklanırken yazı yazılmış olabilir.
    await check();
  }
  await documents.replace(id, content as unknown as Json);
  const after = await space.content(id);
  return async () => {
    if (!space.isLive(id) || !same(await space.content(id), after)) return false;
    await documents.replace(id, before ?? ({ v: 1, blocks: [] } as unknown as Json));
    return true;
  };
}

/** Hazırlanan değişikliği yazar. Sayfa arada değiştiyse `Stale` atar ve dokunmaz. */
export async function write(tools: Tools, { page, before, after, said }: Change): Promise<Outcome> {
  const now = tools.space.page(page);
  if (!now || now.trashed_at !== null || now.locked) openPage(tools, page);
  if (same(before, after)) {
    if (!same(await contentOf(tools, page), before)) throw new Stale();
    return { text: "Nothing changed; the page already looked like that." };
  }
  const undo = await putText(tools, page, after, before);
  return { text: said, page, undo };
}

/** İşi tek adımda yapar. Değiştirdiği yerlerden biri sonradan yine değiştiyse geri alma hiçbirine dokunmaz. */
export function tracked<T>({ space, commands }: Tools, work: () => T): { result: T; undo: () => boolean } {
  const before = new Map(space.livePages().map((page) => [page.id, page]));
  const { result, revert } = commands.group(work);
  const touched = space.livePages().flatMap((page) => {
    const old = before.get(page.id);
    if (old === page) return [];
    const keys = (Object.keys(page) as (keyof Page)[]).filter((key) => (old ? key !== "edited_at" && old[key] !== page[key] : true));
    return [{ page, keys, added: !old }];
  });
  const untouched = ({ page, keys, added }: (typeof touched)[number]) => {
    const now = space.page(page.id);
    return !!now && now.trashed_at === null && keys.every((key) => now[key] === page[key]) && !(added && space.children(page.id).length);
  };
  return { result, undo: () => touched.every(untouched) && revert() };
}
