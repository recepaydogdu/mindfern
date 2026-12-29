/** Dilden ayrı seçilebilen saat biçimi ve haftanın ilk günü. "auto" dile uyar. */
export const CLOCKS = ["auto", "24", "12"] as const;
export type Clock = (typeof CLOCKS)[number];
export const WEEKS = ["auto", "monday", "sunday", "saturday"] as const;
export type Week = (typeof WEEKS)[number];
export interface Region {
  clock: Clock;
  week: Week;
}

const pick = <T extends string>(options: readonly T[], value: unknown): T => options.find((option) => option === value) ?? options[0]!;
export const readRegion = (clock: unknown, week: unknown): Region => ({ clock: pick(CLOCKS, clock), week: pick(WEEKS, week) });

// Saat yüzlerce yerde yazılır; seçim her birine ayrı ayrı taşınmaz. Değişince kabuk baştan çizilir.
let region: Region = { clock: "auto", week: "auto" };
export const setRegion = (next: Region) => void (region = next);

/** Saat yazan biçimlere verilecek dil etiketi. */
export const clockTag = (language: string): string => (region.clock === "auto" ? language : `${language}-u-hc-${region.clock === "24" ? "h23" : "h12"}`);

/** İngilizcenin öğleden önce/sonra düzeninde saat başta sıfırsız yazılır: "1:00 PM". Türkçede ve 24 saatte iki hanelidir. */
export const hourStyle = (tag: string) => (tag.startsWith("en") && !tag.endsWith("h23") ? "numeric" : "2-digit");

/** Haftanın ilk günü: 1 pazartesi, 6 cumartesi, 7 pazar. */
export function firstDayOfWeek(language: string): number {
  if (region.week !== "auto") return { monday: 1, saturday: 6, sunday: 7 }[region.week];
  const locale = new Intl.Locale(language) as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number };
    weekInfo?: { firstDay: number };
  };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}
