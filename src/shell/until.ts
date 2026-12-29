import { hourStyle } from "../i18n/region";
import type { Language } from "../i18n";

/** Gelecek ya da geçmiş bir an, kişinin kendi saatiyle: "yarın 03:00", "dün 14:05". */
export function untilText(until: number, language: Language, now = Date.now()): string {
  const at = new Date(until);
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / (24 * 60 * 60 * 1000));
  return `${new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(days, "day")} ${at.toLocaleTimeString(language, { hour: hourStyle(language), minute: "2-digit" })}`;
}
