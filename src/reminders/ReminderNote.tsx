import { useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";

/** Hatırlatma seçilen yerin altında durur: uygulama kapalıyken haber gelmeyen sürümde bunu söyler. */
export function ReminderNote() {
  const t = useTranslate();
  if (abilities.notices) return null;
  return <p className="reminder-note">{t("date.remindOpen")}</p>;
}
