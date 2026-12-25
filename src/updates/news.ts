import type { Language } from "../i18n";
import list from "./news.json";

/** Bu sürümle gelen yenilikler; yayın bilgisi de aynı dosyadan yazılır. */
export const changesOf = (version: string, language: Language): string[] => list.find((each) => each.version === version)?.[language] ?? [];

/** İnternetten gelen yenilik satırları: yalnız düz yazı alınır. */
export function readChanges(value: unknown, language: Language): string[] {
  const lines = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[language] : undefined;
  return Array.isArray(lines) ? lines.filter((line): line is string => typeof line === "string" && line.trim() !== "").slice(0, 40).map((line) => line.trim().slice(0, 400)) : [];
}
