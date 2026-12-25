import type { Json } from "../store/types";

/** Ana sayfanın tek tek kapatılabilen bölümleri. */
export const HOME_PARTS = ["capture", "tasks", "upcoming", "study", "week", "recent", "review", "notes"] as const;
export type HomePart = (typeof HOME_PARTS)[number];
export const HOME_HIDDEN = "homeHidden";
export const readHomeHidden = (value: Json | undefined): ReadonlySet<HomePart> =>
  new Set(HOME_PARTS.filter((part) => Array.isArray(value) && value.includes(part)));
