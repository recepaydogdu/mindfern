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
/** Seçimden önce kişinin kendi gizlediği bölümün işareti: seçim bitince o bölüm gizli kalır. */
const OWN = "own:";
/** Daha fazlası'nda toplanabilenler; sabitlenenler ve çöp özellik sayılmaz. */
export const FEATURES: readonly string[] = ["today", "assistant", "map", "templates", "create"];
const saved = (value: Json | undefined) => (Array.isArray(value) ? value.filter((each) => typeof each === "string") : []);
/** Gizli özellik kalmadıysa Daha fazlası boş olurdu; o zaman seçim de bitmiş sayılır. */
export const isNotesOnly = (value: Json | undefined) => saved(value).includes(REST) && SIDEBAR_PARTS.some((part) => FEATURES.includes(part) && saved(value).includes(part));
/** Ayarlar'da seçili görünen; bölümlerin bir kısmı gizliyse hiçbiri. */
export const screenOf = (value: Json | undefined): "all" | "notes" | undefined => {
  const hidden = SIDEBAR_PARTS.filter((part) => saved(value).includes(part));
  if (!hidden.length) return "all";
  return isNotesOnly(value) && SIDEBAR_PARTS.every((part) => !FEATURES.includes(part) || hidden.includes(part)) ? "notes" : undefined;
};
/** Kapatınca yalnız bu seçimin gizledikleri açılır. Seçim zaten yoksa "Her şey" kişinin gizlediklerini de açar; yoksa düğme hiçbir iş yapmazdı. */
export const withNotesOnly = (value: Json | undefined, on: boolean): string[] => {
  const already = isNotesOnly(value);
  if (!on && !already) return [];
  const parts = saved(value).filter((part) => part !== REST && !part.startsWith(OWN));
  const own = already ? saved(value).filter((part) => part.startsWith(OWN)) : parts.filter((part) => FEATURES.includes(part)).map((part) => OWN + part);
  const others = parts.filter((part) => !FEATURES.includes(part));
  return on ? [...others, ...FEATURES, REST, ...own] : [...others, ...own.map((part) => part.slice(OWN.length))];
};
/** Bütün özellikleri açar; gizlenmiş çöp ve sabitlenenler gizli kalır. */
export const withoutFeatures = (value: Json | undefined): string[] => saved(value).filter((part) => part !== REST && !part.startsWith(OWN) && !FEATURES.includes(part));
/** Tek tek açıp kapatmak "Yalnız not" seçimini bozmaz; kişinin açtığı bölümün işareti kalkar. */
export const withHidden = (value: Json | undefined, parts: readonly SidebarPart[]): string[] => {
  const next = [...parts, ...saved(value).filter((each) => each === REST || parts.some((part) => each === OWN + part))];
  return isNotesOnly(value) && isNotesOnly(next) ? next : [...parts];
};
