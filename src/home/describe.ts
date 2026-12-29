import { formatNumber, dateLabel } from "../database/values";
import type { Language, Translate } from "../i18n";
import type { Kind, Understood } from "./understand";

/** Anlaşılan tarih, tekrar ve tutarın kısa yazılışı: "Yarın 15:00 · her hafta". */
export function describe({ start, end, repeat, amount, currency }: Understood, kind: Kind, language: Language, t: Translate): string {
  if (kind === "note" || kind === "idea") return "";
  const parts: string[] = [];
  if (amount !== undefined && kind === "budget") parts.push(formatNumber(amount, language, currency));
  if (start) parts.push(dateLabel({ start, end }, language));
  if (repeat) {
    const unit = t(`date.unit.${repeat.unit}`, { count: String(repeat.every) });
    parts.push(repeat.unit === "weekday" ? unit : repeat.every === 1 ? t("capture.every", { unit }) : t("capture.everyMany", { unit, count: String(repeat.every) }));
  }
  return parts.join(" · ");
}
