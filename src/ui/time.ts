import type { Language } from "../i18n";

const UNITS = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
] as const;

/** "5 dakika önce", "dün" gibi. */
export function timeAgo(time: number, language: Language, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  const [unit, size] = UNITS.find(([, length]) => now - time >= length) ?? UNITS[2];
  return format.format(-Math.floor(Math.max(0, now - time) / size), unit);
}
