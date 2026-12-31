import { CaretRight } from "@phosphor-icons/react";
import { type Language, useTranslate } from "../i18n";

/** Türü olan alanın ana sayfasındaki parçalar. */

/** İş alanında başlığın solundaki yaprak takvim. Süstür; gün başlıkta yazar. */
export const LeafCalendar = ({ now, language }: { now: Date; language: Language }) => (
  <span className="home-calendar" aria-hidden>
    <span>{new Intl.DateTimeFormat(language, { month: "short" }).format(now)}</span>
    <b>{now.getDate()}</b>
  </span>
);

/** Öğrenenin en yakın sınavı: kalan gün büyük yazar, basınca bugünün kartları açılır. */
export function ExamStrip({ title, days, cards, language, onOpen }: { title: string; days: number; cards: number; language: Language; onOpen: () => void }) {
  const t = useTranslate();
  return (
    <button type="button" className="home-strip" onClick={onOpen}>
      {days > 0 && <b aria-hidden>{days}</b>}
      <span>
        <strong>{t(days === 0 ? "home.examToday" : days === 1 ? "home.examTomorrow" : "home.exam", { title, days: String(days) })}</strong>
        {cards > 0 && <span>{t("home.study", { count: cards.toLocaleString(language) })}</span>}
      </span>
      <CaretRight aria-hidden />
    </button>
  );
}

export function StarterLine({ onClear }: { onClear: () => void }) {
  const t = useTranslate();
  return (
    <p className="home-starter">
      <span>{t("starter.line")}</span>
      <button type="button" onClick={onClear}>
        {t("starter.clear")}
      </button>
    </p>
  );
}
