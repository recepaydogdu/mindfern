const formats = new Map<string, Intl.DateTimeFormat>();

/** "24 Ara 2026"; saatliyse "24 Ara 2026 15:30". Tablo tarihleri saat diliminden bağımsızdır. */
export function dayLabelShort(date: Date, language: string, timed: boolean): string {
  const key = `${language} ${timed}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(language, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", ...(timed && { hour: "2-digit", minute: "2-digit", hour12: false }) });
    formats.set(key, format);
  }
  return format.format(date);
}
