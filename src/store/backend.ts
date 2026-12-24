import { invoke } from "@tauri-apps/api/core";
import type { Json, Op, Snapshot } from "./types";

/** Rust çekirdeğinin arayüze açtığı depolama işleri. */
export const backend = {
  open: () => invoke<Snapshot>("store_open"),
  startFresh: () => invoke<Snapshot>("store_start_fresh"),
  apply: (ops: Op[]) => invoke<void>("store_apply", { ops }),
  content: (id: string) => invoke<Json>("page_content", { id }),
};
