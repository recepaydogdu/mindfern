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
  addFile: async (file: File) => {
    if (file.size > MAX_FILE_SIZE) throw { kind: "invalid", message: "dosya 25 MB sınırını aşıyor" };
    const headers = { "x-name": encodeURIComponent(file.name) };
    return invoke<FileInfo>("file_add", new Uint8Array(await file.arrayBuffer()), { headers });
  },
  fileExists: (id: string) => invoke<boolean>("file_exists", { id }),
  openFile: (id: string, name: string) => invoke<void>("file_open", { id, name }),
  /** Dosyayı İndirilenler'e kopyalar; yeni yerini döndürür. */
  saveFile: (id: string, name: string) => invoke<string>("file_save", { id, name }),
  revealFile: (path: string) => invoke<void>("file_reveal", { path }),
  /** YouTube oynatıcısını taşıyan, yalnız bu bilgisayardan görünen sayfanın adresi. */
  playerAddress: () => invoke<string>("player_address"),
  readSite: async (url: string) => {
    const answer = new Uint8Array(await invoke<ArrayBuffer>("site_read", { url }));
    const line = answer.indexOf(10);
    const head = JSON.parse(new TextDecoder().decode(answer.subarray(0, line))) as { address: string; kind: string };
    return { ...head, body: answer.subarray(line + 1) };
  },
};

export const MAX_FILE_SIZE = 25 * 1024 * 1024;

/** Saklanan dosyanın ekranda kullanılacak adresi. */
export const fileUrl = (id: string) => convertFileSrc(id, "mindfern-file");
