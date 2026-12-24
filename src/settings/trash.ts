import type { Workspace } from "../store/workspace";

export const TRASH_DAYS = "trashDays";
/** Sıfır, çöpün hiç kendiliğinden boşalmaması demektir. */
export const TRASH_CHOICES = [0, 7, 30, 90] as const;
export type TrashDays = (typeof TRASH_CHOICES)[number];

/** Tanınmayan değerde hiçbir şey silinmez. */
export const readTrashDays = (space: Workspace): TrashDays =>
  TRASH_CHOICES.find((days) => days === space.setting(TRASH_DAYS)) ?? 0;
