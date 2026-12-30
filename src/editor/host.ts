import { createContext } from "react";
import type { AssistantHost } from "../assistant/host";
import type { Notes } from "../notes/notes";
import type { Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import type { Documents } from "./documents";
import type { StoredContent } from "./format";

/** Bir bloğun, editörün dışında açılan küçük penceresi. */
export type BlockEdit = { block: string; anchor: Anchor } & (
  | { name: "icon" | "math" | "language" | "button" }
  | { name: "viewer" }
  | { name: "address"; kind: "embed" | "bookmark" }
  | { name: "cells"; line: TableLine }
);

/** Düğmenin işi: satır ekler, sayfa ya da site açar. */
export interface ButtonProps {
  action: string;
  /** Açılacak sayfa ya da satırın ekleneceği veritabanı. */
  page: string;
  template: string;
  url: string;
}

/** Tablonun, menüsü açılan satırı veya sütunu. */
export interface TableLine {
  id: string;
  axis: "row" | "column";
  targetCell: { row: number; col: number };
}

/** Yazının içindeki blokların çalışması için kabuktan ve editörden gelenler. */
export interface EditorHost {
  language: string;
  subscribe: (listener: () => void) => () => void;
  page: (id: string) => Page | undefined;
  openPage: (id: string, block?: string) => void;
  /** Bağlanabilecek sayfalar, en son açılan önce. */
  linkable: () => Page[];
  /** Açık sayfanın altında yeni sayfa açar ve kimliğini döndürür. */
  createPage: (title: string, beside?: boolean) => string;
  /** Açık sayfanın altında, istenen görünümle açılan bir veritabanı kurar. */
  createDatabase: (view: "table" | "board" | "calendar") => string;
  /** Açık sayfanın altında boş bir tahta açar. */
  createBoard: () => string;
  /** Sayfanın içinde duracak boş bir çizim. */
  createInk: () => string;
  /** Sayfanın altına boş bir hesap tablosu. */
  createSheet: () => string;
  /** Az önce açılan alt sayfaya, adı yazılsın diye başlığından girer. */
  openNew: (id: string) => void;
  /** Birden çok yerde gösterilecek içeriği saklar ve kimliğini döndürür. */
  createSynced: (content: StoredContent) => string;
  spellcheck: boolean;
  /** "/" ve "Ekle" kısa açılsın; yazınca yine hepsinde arar. */
  brief?: boolean;
  /** Metni panoya koyar ve verilen bildirimi gösterir. */
  copy: (text: string, done: string) => void;
  notify: (text: string) => void;
  /** Düğmenin işini yapar; işi seçilmemişse ya da hedefi silinmişse `false`. */
  runButton: (button: ButtonProps) => boolean;
  /** Şablon olarak kaydedilen sayfalar. */
  ownTemplates: () => readonly Page[];
  /** Veritabanının satır şablonları. */
  templatesOf: (database: string) => Page[];
  openLink: (href: string) => void;
  openFile: (id: string, name: string) => void;
  saveFile: (id: string, name: string) => void;
  documents: Documents;
  notes: Notes;
  /** Notu yandaki panelde gösterir. */
  openNote: (page: string, note: string) => void;
  /** Silinen notun geri alınabileceğini bildirir. */
  noteRemoved: (undo: () => void) => void;
  /** Uygulamanın asistanı; şablon önizlemesinde yoktur. */
  assistant?: AssistantHost;
  edit: (edit: BlockEdit) => void;
  /** Bu editörün yazdığı sayfa; eşzamanlı bloğun içindeyse o içeriğin kendisi. */
  pageId?: string;
  /** Bu editör bir eşzamanlı bloğun içinde mi? */
  inside: boolean;
}
export const HostContext = createContext<EditorHost | null>(null);
