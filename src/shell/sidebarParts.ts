import type { Json } from "../store/types";
import { abilities } from "./abilities";

const PARTS = ["today", "assistant", "map", "templates", "pinned", "create", "trash"] as const;
export type SidebarPart = (typeof PARTS)[number];
/** Kenar çubuğunda gizlenebilen bölümler; bu sürümde olmayanlar hep gizlidir. */
export const SIDEBAR_PARTS = PARTS.filter((part) => part !== "assistant" || abilities.assistant);

/** Sayfalar iç içe ağaç ya da son düzenlenen üstte olan düz bir liste olarak durur. */
export const SIDEBAR_VIEWS = ["tree", "list"] as const;
export type SidebarView = (typeof SIDEBAR_VIEWS)[number];
export const SIDEBAR_VIEW = "sidebarView";
export const readSidebarView = (value: Json | undefined): SidebarView => SIDEBAR_VIEWS.find((choice) => choice === value) ?? "tree";

export const SIDEBAR_HIDDEN = "sidebarHidden";
export const readHidden = (value: Json | undefined): ReadonlySet<SidebarPart> =>
  new Set(PARTS.filter((part) => !SIDEBAR_PARTS.includes(part) || (Array.isArray(value) && value.includes(part))));

/** "Yalnız not" seçildi: gizlenenler Daha fazlası'nda toplanır, "/" listesi kısa açılır. Bir bölüm değildir; eski sürümler tanımaz, atlar. */
const REST = "rest";
const NOTES_ONLY: readonly string[] = ["today", "assistant", "map", "templates", "create", REST];
const saved = (value: Json | undefined) => (Array.isArray(value) ? value.filter((each) => typeof each === "string") : []);
export const isNotesOnly = (value: Json | undefined) => saved(value).includes(REST);
/** Kişinin kendi gizlediği çöp ve sabitlenenler iki yönde de olduğu gibi kalır. */
export const withNotesOnly = (value: Json | undefined, on: boolean): string[] => [...saved(value).filter((part) => !NOTES_ONLY.includes(part)), ...(on ? NOTES_ONLY : [])];
/** Tek tek açıp kapatmak "Yalnız not" seçimini bozmaz. */
export const withHidden = (value: Json | undefined, parts: readonly SidebarPart[]): string[] => [...parts, ...(isNotesOnly(value) ? [REST] : [])];
