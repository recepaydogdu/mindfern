import { clockTag, hourStyle } from "../i18n/region";

const formats = new Map<string, Intl.DateTimeFormat>();

/** "24 Ara 2026"; saatliyse "24 Ara 2026 15:30". Tablo tarihleri saat diliminden bağımsızdır. */
export function dayLabelShort(date: Date, language: string, timed: boolean): string {
  const tag = timed ? clockTag(language) : language;
  const key = `${tag} ${timed}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(tag, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", ...(timed && { hour: hourStyle(tag), minute: "2-digit" }) });
    formats.set(key, format);
  }
  return format.format(date);
}
