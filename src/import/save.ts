import type { Commands } from "../commands";
import { swapIds } from "../templates/seed";
import { backend, MAX_FILE_SIZE } from "../store/backend";
import { errorKind, type Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { DAILY_PARENT } from "../home/capture";
import { bringProgress } from "../study/cards";
import type { Haul, Skipped, Trait } from "./haul";
import type { Source } from "./zip";

export interface Brought {
  /** En üstte açılan sayfalar. */
  roots: string[];
  pages: number;
  files: number;
  /** Kenar notları. */
  notes: number;
  skipped: Skipped[];
  /** Gelen notlar; yalnız onları toplamak için açılan sayfalar sayılmaz. */
  written: number;
  /** Taşınamayan özellikler ve notların adları. */
  traits: ReadonlyMap<Trait, string[]>;
  /** Gelen kutular ana sayfadaki işlere sayılmaz. */
  uncounted: boolean;
  /** Kaynağın dosyasında hatırlatma hiç bulunmaz. */
  noReminders: boolean;
  /** `false`: sayfalar açıldı ama daha saklanamadı. */
  saved: boolean;
  undo: () => void;
}

/** Ekleri saklar, sonra bütün sayfaları tek adımda ekler. Saklanamayan ek yazıda boş yer bırakmaz. */
export async function saveHaul(haul: Haul, space: Workspace, commands: Commands, onProgress?: (done: number, all: number) => void): Promise<Brought> {
  const ids = new Map<string, string>();
  const failed = new Set<string>();
  let done = 0;
  /** Web'de yer dolduysa: sığmayan ilk ekin boyu ve nedeni. Ondan büyükler boşuna gönderilmez. */
  let full: { size: number; reason: "accountFull" | "serverFull" } | undefined;
  for (const { id, name, path, read } of haul.files.values()) {
    let size = 0;
    try {
      const bytes = await read();
      if (bytes.length > MAX_FILE_SIZE) {
        haul.skip(path, "tooBig", "file");
        failed.add(id);
      } else if (full && bytes.length >= full.size) {
        haul.skip(path, full.reason);
        failed.add(id);
      } else {
        size = bytes.length;
        ids.set(id, (await backend.addFile(new File([bytes], name))).id);
      }
    } catch (error) {
      const kind = errorKind(error);
      if (kind === "accountFull" || kind === "serverFull") {
        full = { size, reason: kind };
        haul.skip(path, kind);
      } else {
        console.error("Ek alınamadı", error);
        haul.skip(path, "broken", "file");
      }
      failed.add(id);
    }
    onProgress?.(++done, haul.files.size);
  }
  const days = new Set(space.livePages().map(({ props }) => dayOf(props)));
  for (const page of haul.pages) {
    if (failed.size) {
      page.content = withoutFiles(page.content, failed);
      page.props = withoutFiles(page.props, failed);
      page.icon = withoutFiles(page.icon, failed);
      page.cover = withoutFiles(page.cover, failed);
    }
    if (ids.size) {
      page.content = swapIds(page.content, ids);
      page.props = swapIds(page.props, ids);
      page.icon = swapIds(page.icon, ids);
      page.cover = swapIds(page.cover, ids);
    }
    // Aynı günün iki günlük sayfası olmaz; gelen, sıradan sayfa olarak kalır.
    const day = dayOf(page.props);
    if (day !== undefined && days.has(day)) {
      const { day: _, ...rest } = page.props as Record<string, Json>;
      page.props = rest;
    }
  }
  const { roots, ids: made, undo } = commands.bring(haul.pages);
  if (haul.notes.length) {
    space.saver.push(haul.notes.map(({ id, page, ...note }) => ({ op: "put", table: "comments", id, set: { ...note, page: made.get(page)! } })));
  }
  bringProgress(space, Object.fromEntries(Object.entries(haul.study).map(([page, progress]) => [made.get(page)!, progress])));
  if (haul.daily && space.setting(DAILY_PARENT) === undefined) space.putSetting(DAILY_PARENT, made.get(haul.daily)!);
  // Uygulama hemen kapatılırsa yarısı kalmasın: "geldi" demeden önce yazılır.
  const saved = await space.saver.flush();
  const written = haul.pages.filter(({ id }) => !haul.frames.has(id)).length;
  return { roots, undo, written, saved, traits: haul.traits, noReminders: haul.noReminders, uncounted: haul.uncounted, pages: haul.pages.length, files: ids.size, notes: haul.notes.length, skipped: haul.skipped };
}

const dayOf = (props: Json): Json | undefined => (typeof props === "object" && props !== null && !Array.isArray(props) ? props.day : undefined);
/** Saklanamayan ekin bloğu, tahta öğesi, satır değeri ya da simgesi boş yer bırakmadan çıkar. */
function withoutFiles(value: Json, failed: ReadonlySet<string>): Json {
  const holds = (item: Json): boolean => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
    return failed.has(item.file as string) || (item.type !== "bookmark" && typeof item.props === "object" && holds(item.props!));
  };
  if (Array.isArray(value)) return value.filter((item) => !holds(item)).map((item) => withoutFiles(item, failed));
  if (typeof value !== "object" || value === null) return value;
  if (failed.has(value.file as string)) {
    const { file: _, ...rest } = value;
    return "url" in rest ? rest : null;
  }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, withoutFiles(item, failed)]));
}

export const sourceOf = (file: File, path = file.webkitRelativePath || file.name): Source => ({
  path: path.normalize("NFC"),
  size: file.size,
  blob: file,
  read: async () => new Uint8Array(await file.arrayBuffer()),
});

/** Bırakılan dosyalar; klasörlerin içi de okunur. */
export async function droppedSources(data: DataTransfer): Promise<Source[]> {
  // Girdiler olay bitmeden alınmalı; sonradan boş gelirler.
  const entries = [...data.items].flatMap((item) => item.webkitGetAsEntry() ?? []);
  const found: Source[] = [];
  const read = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((done, failed) => (entry as FileSystemFileEntry).file(done, failed));
      found.push(sourceOf(file, entry.fullPath.replace(/^\//, "")));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // Klasör parça parça listelenir; boş parça sonudur.
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((done, failed) => reader.readEntries(done, failed));
      if (!some.length) return;
      for (const each of some) await read(each);
    }
  };
  for (const entry of entries) await read(entry);
  return found;
}
