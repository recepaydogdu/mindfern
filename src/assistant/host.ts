import type { StoredBlock } from "../editor/format";
import type { Stopper } from "./chat";
import type { OwnCommand } from "./settings";

/** Editörün asistandan istedikleri. */
export interface AssistantHost {
  /** Paneli açar; seçili yazı soruya eklenir, `opening` soru kutusuna hazır konur. */
  ask: (quote?: string, opening?: string) => void;
  /** Soruyu yazıp gönderir. */
  send: (text: string) => void;
  write: (system: string, text: string, stopper: Stopper, onText: (text: string) => void) => Promise<string>;
  text: (blocks: StoredBlock[]) => Promise<string>;
  blocks: (markdown: string) => StoredBlock[];
  commands: () => readonly OwnCommand[];
  saveCommand: (name: string, prompt: string) => void;
  removeCommand: (id: string) => void;
  /** Asistanın ayarlarını açar. */
  settings: () => void;
}
