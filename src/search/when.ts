import { firstDayOfWeek } from "../i18n/region";
import type { Narrow } from "../store/types";

export const WHENS = ["today", "week", "month", "last", "older"] as const;
export type When = (typeof WHENS)[number];

/** Yanıtın kapsadığı günler, bu bilgisayarın saatine göre. "Bu ay", "geçen ay" ve "daha eski" arada boşluk bırakmaz. */
export function spanOf(when: When, now: Date, language: string): Pick<Narrow, "since" | "until"> {
  const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const at = (month: number, day = 1) => new Date(year, month, day).getTime();
  switch (when) {
    case "today":
      return { since: at(month, day) };
    case "week":
      return { since: at(month, day - ((now.getDay() - (firstDayOfWeek(language) % 7) + 7) % 7)) };
    case "month":
      return { since: at(month) };
    case "last":
      return { since: at(month - 1), until: at(month) };
    case "older":
      return { until: at(month - 1) };
  }
}
