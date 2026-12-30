import { createContext, use } from "react";
import type { Calendars } from "../calendar/calendars";
import type { Commands } from "../commands";
import type { Language } from "../i18n";
import type { TextFile } from "../store/backend";
import type { Workspace } from "../store/workspace";
import type { Anchor, MenuItem } from "../ui/Menu";
import type { Filler } from "./fill";

/** Veritabanı ekranlarının kabuktan istedikleri. */
export interface DatabaseHost {
  space: Workspace;
  /** Abone olunan takvimler; yalnız okunur. */
  calendars: Calendars;
  /** Asistanın yazdığı sütunlar; asistan yoksa verilmez. */
  filler?: Filler;
  commands: Commands;
  language: Language;
  /** Satırı yanda açar; yeni satırda başlığa odaklanır. */
  peek: (id: string, title?: boolean) => void;
  /** Tabloda seçilen satırı yanda gösterir; ayarda istenmediyse yoktur. */
  follow?: (id: string) => void;
  openLink: (href: string) => void;
  openFile: (id: string, name: string) => void;
  /** Dosyaları saklar; saklanamayanları kullanıcıya bildirir. */
  addFiles: (files: File[]) => Promise<{ file: string; name: string }[]>;
  notify: (text: string, undo?: () => void) => void;
  /** Dosyayı İndirilenler'e koyar. Parçalı içerik zip olarak paketlenir (.xlsx de bir zip'tir). */
  save: (name: string, content: string | TextFile[]) => void;
  /** Satırın tarihini takvim dosyası olarak verir. */
  toCalendar: (row: string, field: string) => void;
  /** `more`: yalnız o görünümde yapılabilenler; satır düzenlenebiliyorsa menüye eklenir. */
  rowMenu: (id: string, anchor: Anchor, more?: MenuItem[]) => void;
}
export const DatabaseContext = createContext<DatabaseHost | null>(null);
export const useDatabase = () => use(DatabaseContext)!;
