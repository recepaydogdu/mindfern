import type { Commands } from "../commands";
import { type StoredBlock, type StoredContent } from "../editor/format";
import { hasBlocks, swapIds } from "../templates/seed";
import { backend, MAX_FILE_SIZE } from "../store/backend";
import type { Json } from "../store/types";
import type { Haul, Skipped } from "./haul";
import type { Source } from "./zip";

export interface Brought {
  /** En üstte açılan sayfalar. */
  roots: string[];
  pages: number;
  files: number;
  skipped: Skipped[];
  undo: () => void;
}

/** Ekleri saklar, sonra bütün sayfaları tek adımda ekler. Saklanamayan ek yazıda boş yer bırakmaz. */
export async function saveHaul(haul: Haul, commands: Commands, onProgress?: (done: number, all: number) => void): Promise<Brought> {
  const ids = new Map<string, string>();
  const failed = new Set<string>();
  let done = 0;
  for (const { id, name, path, read } of haul.files.values()) {
    try {
      const bytes = await read();
      if (bytes.length > MAX_FILE_SIZE) {
        haul.skip(path, "tooBig");
        failed.add(id);
      } else ids.set(id, (await backend.addFile(new File([bytes], name))).id);
    } catch (error) {
      console.error("Ek alınamadı", error);
      haul.skip(path, "broken");
      failed.add(id);
    }
    onProgress?.(++done, haul.files.size);
  }
  const without = (blocks: StoredBlock[]): StoredBlock[] =>
    blocks.flatMap((block) => (failed.has(block.props?.file as string) ? [] : [block.children ? { ...block, children: without(block.children) } : block]));
  for (const page of haul.pages) {
    if (!page.content) continue;
    if (failed.size && hasBlocks(page.content)) page.content = { ...(page.content as unknown as StoredContent), blocks: without(page.content.blocks) } as unknown as Json;
    if (ids.size) page.content = swapIds(page.content, ids);
  }
  return { ...commands.bring(haul.pages), pages: haul.pages.length, files: ids.size, skipped: haul.skipped };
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
