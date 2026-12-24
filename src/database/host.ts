import { createContext, use } from "react";
import type { Commands } from "../commands";
import type { Language } from "../i18n";
import type { Workspace } from "../store/workspace";
import type { Anchor } from "../ui/Menu";

/** Veritabanı ekranlarının kabuktan istedikleri. */
export interface DatabaseHost {
  space: Workspace;
  commands: Commands;
  language: Language;
  /** Satırı yanda açar; yeni satırda başlığa odaklanır. */
  peek: (id: string, title?: boolean) => void;
  openLink: (href: string) => void;
  openFile: (id: string, name: string) => void;
  /** Dosyaları saklar; saklanamayanları kullanıcıya bildirir. */
  addFiles: (files: File[]) => Promise<{ file: string; name: string }[]>;
  notify: (text: string, undo?: () => void) => void;
  rowMenu: (id: string, anchor: Anchor) => void;
}
export const DatabaseContext = createContext<DatabaseHost | null>(null);
export const useDatabase = () => use(DatabaseContext)!;
