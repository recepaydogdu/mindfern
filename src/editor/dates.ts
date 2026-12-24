const DAY = 24 * 60 * 60 * 1000;

/** Yerel takvimdeki gün: `2026-12-25`. */
export function dayId(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Yaz saati geçişinde de aynı günde kalması için öğle vakti alınır. */
export const dayDate = (id: string) => new Date(`${id}T12:00:00`);

export const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);

/** Yakın günler adıyla (Bugün, Yarın), diğerleri tarihle yazılır. */
export function dayLabel(id: string, language: string, now = new Date()): string {
  const date = dayDate(id);
  if (Number.isNaN(date.getTime())) return id;
  const away = Math.round((date.getTime() - dayDate(dayId(now)).getTime()) / DAY);
  if (Math.abs(away) <= 1) {
    const name = new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(away, "day");
    return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
  }
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year }).format(date);
}
