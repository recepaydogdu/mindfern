import { useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";
import { push } from "../store/backend";
import { usePush } from "./push";

/** Hatırlatma seçilen yerin altında durur: uygulama kapalıyken haber gelmeyecekse bunu ve ne yapılabileceğini söyler. */
export function ReminderNote() {
  const t = useTranslate();
  const state = usePush(push)?.state;
  // Durum sorulurken, bildirimi açmış cihazda yanlış bir uyarı belirip kaybolmasın.
  if (abilities.notices || state === "on" || (!state && push?.wasOn())) return null;
  return <p className="reminder-note">{t(state === "off" || state === "install" || state === "denied" ? "date.remindOpenPush" : "date.remindOpen")}</p>;
}
