const DAY = 24 * 60 * 60 * 1000;

/** Yerel takvimdeki gün: `2026-12-25`. */
export function dayId(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** `2026-12-25T14:20`; tarih değerleriyle doğrudan karşılaştırılır. */
export const minuteId = (now: Date) =>
  `${dayId(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

/** Yaz saati geçişinde de aynı günde kalması için öğle vakti alınır. */
export const dayDate = (id: string) => new Date(`${id}T12:00:00`);

export const addDays = (date: Date, days: number) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);

const words = new Map<string, { near: Intl.RelativeTimeFormat; day: Intl.DateTimeFormat; year: Intl.DateTimeFormat }>();
/** Binlerce satırlık tabloda biçimleyici her hücrede yeniden kurulmaz. */
function wordsOf(language: string) {
  let found = words.get(language);
  if (!found) {
    found = {
      near: new Intl.RelativeTimeFormat(language, { numeric: "auto" }),
      day: new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }),
      year: new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric" }),
    };
    words.set(language, found);
  }
  return found;
}

/** Yakın günler adıyla (Bugün, Yarın), diğerleri tarihle yazılır. */
export function dayLabel(id: string, language: string, now = new Date()): string {
  const date = dayDate(id);
  if (Number.isNaN(date.getTime())) return id;
  const away = Math.round((date.getTime() - dayDate(dayId(now)).getTime()) / DAY);
  if (Math.abs(away) <= 1) {
    const name = wordsOf(language).near.format(away, "day");
    return name.charAt(0).toLocaleUpperCase(language) + name.slice(1);
  }
  return wordsOf(language)[date.getFullYear() === now.getFullYear() ? "day" : "year"].format(date);
}
