import type { Json } from "../store/types";

/** Kenar çubuğunda gizlenebilen bölümler. */
export const SIDEBAR_PARTS = ["today", "assistant", "map", "templates", "pinned", "create", "trash"] as const;
export type SidebarPart = (typeof SIDEBAR_PARTS)[number];

/** Sayfalar iç içe ağaç ya da son düzenlenen üstte olan düz bir liste olarak durur. */
export const SIDEBAR_VIEWS = ["tree", "list"] as const;
export type SidebarView = (typeof SIDEBAR_VIEWS)[number];
export const SIDEBAR_VIEW = "sidebarView";
export const readSidebarView = (value: Json | undefined): SidebarView => SIDEBAR_VIEWS.find((choice) => choice === value) ?? "tree";

export const SIDEBAR_HIDDEN = "sidebarHidden";
export const readHidden = (value: Json | undefined): ReadonlySet<SidebarPart> =>
  new Set(SIDEBAR_PARTS.filter((part) => Array.isArray(value) && value.includes(part)));
