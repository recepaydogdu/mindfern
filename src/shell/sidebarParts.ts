import type { Json } from "../store/types";

/** Kenar çubuğunda gizlenebilen bölümler. */
export const SIDEBAR_PARTS = ["today", "assistant", "map", "templates", "pinned", "create", "trash"] as const;
export type SidebarPart = (typeof SIDEBAR_PARTS)[number];

export const SIDEBAR_HIDDEN = "sidebarHidden";
export const readHidden = (value: Json | undefined): ReadonlySet<SidebarPart> =>
  new Set(SIDEBAR_PARTS.filter((part) => Array.isArray(value) && value.includes(part)));
