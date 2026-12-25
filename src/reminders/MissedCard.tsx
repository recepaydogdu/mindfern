import "./reminders.css";
import { Bell, X } from "@phosphor-icons/react";
import { dateLabel } from "../database/values";
import { type Language, useTranslate } from "../i18n";
import type { Due } from "./useReminders";

/** Uygulama kapalıyken ya da bildirim izni yokken zamanı gelen hatırlatmalar. */
export function MissedCard({ list, language, onAnswer, onClose }: { list: Due[]; language: Language; onAnswer: (page: string, action: string) => void; onClose: () => void }) {
  const t = useTranslate();
  if (!list.length) return null;
  return (
    <section className="missed" aria-label={t("missed.title")} role="status">
      <header>
        <Bell aria-hidden />
        <strong>{t("missed.title")}</strong>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      <ul>
        {list.map(({ row, value, task }) => (
          <li key={row.id}>
            <button type="button" className="missed-open" onClick={() => onAnswer(row.id, "open")}>
              <span>{row.title || t("page.untitled")}</span>
              <small>{dateLabel(value, language)}</small>
            </button>
            {task && (
              <button type="button" className="button" onClick={() => onAnswer(row.id, "done")}>
                {t("notice.done")}
              </button>
            )}
            <button type="button" className="button" onClick={() => onAnswer(row.id, "later")}>
              {t("notice.later")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
