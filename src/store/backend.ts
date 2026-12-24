import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { FileInfo, Json, Op, Snapshot } from "./types";

/** Rust çekirdeğinin arayüze açtığı depolama işleri. */
export const backend = {
  open: () => invoke<Snapshot>("store_open"),
  startFresh: () => invoke<Snapshot>("store_start_fresh"),
  apply: (ops: Op[]) => invoke<void>("store_apply", { ops }),
  content: (id: string) => invoke<Json>("page_content", { id }),
  addImage: async (image: Blob) => invoke<FileInfo>("image_add", new Uint8Array(await image.arrayBuffer())),
  fetchImage: (url: string) => invoke<FileInfo>("image_fetch", { url }),
};

export const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** Saklanan dosyanın ekranda kullanılacak adresi. */
export const fileUrl = (id: string) => convertFileSrc(id, "mindfern-file");
