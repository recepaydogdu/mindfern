import type { Json } from "../store/types";
import { abilities } from "./abilities";

const PARTS = ["today", "assistant", "map", "templates", "pinned", "create", "trash"] as const;
export type SidebarPart = (typeof PARTS)[number];
/** Kenar çubuğunda gizlenebilen bölümler; bu sürümde olmayanlar hep gizlidir. */
export const SIDEBAR_PARTS = PARTS.filter((part) => (part === "assistant" ? abilities.assistant : part !== "map" || abilities.links));

/** Sayfalar iç içe ağaç ya da son düzenlenen üstte olan düz bir liste olarak durur. */
export const SIDEBAR_VIEWS = ["tree", "list"] as const;
export type SidebarView = (typeof SIDEBAR_VIEWS)[number];
export const SIDEBAR_VIEW = "sidebarView";
export const readSidebarView = (value: Json | undefined): SidebarView => SIDEBAR_VIEWS.find((choice) => choice === value) ?? "tree";

export const SIDEBAR_HIDDEN = "sidebarHidden";
export const readHidden = (value: Json | undefined): ReadonlySet<SidebarPart> =>
  new Set(PARTS.filter((part) => !SIDEBAR_PARTS.includes(part) || (Array.isArray(value) && value.includes(part))));
