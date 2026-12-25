import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { useState } from "react";
import { dayDate, dayId } from "../editor/dates";
import { type Language, useTranslate } from "../i18n";
import { firstDayOfWeek } from "../i18n/region";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import { PageIcon } from "../ui/PageIcon";
import { ACTIVITY, pagesMade, readActivity, readWeek } from "./activity";

const MOST_WEEKS = 8;
const MOST_FRESH = 6;

interface Props {
  space: Workspace;
  language: Language;
  onOpen: (id: string) => void;
  onClose: () => void;
}

export function WeekReview({ space, language, onOpen, onClose }: Props) {
  const t = useTranslate();
  const [ago, setAgo] = useState(0);
  const now = new Date();
  const week = readWeek(readActivity(space.setting(ACTIVITY)), now, ago, (id) => space.isLive(id) && space.page(id)!.kind !== "synced", firstDayOfWeek(language));
  const [first, last] = [week.days[0]!.day, week.days[6]!.day];
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, options);
  const range = format({ day: "numeric", month: "long" }).formatRange(dayDate(first), dayDate(last));
  const fresh = pagesMade(space, first, last);
  const made = fresh.length;
  const most = Math.max(1, ...week.days.map(({ done }) => done));
  const more = week.done - week.before;
  const busiest = week.busiest && space.page(week.busiest);
  return (
    <Layer label={t("week.title")} className="box week" onClose={onClose}>
      <header>
        <div>
          <h2>{t("week.title")}</h2>
          <p>{range}</p>
        </div>
        <button type="button" className="icon-button" aria-label={t("week.previous")} title={t("week.previous")} disabled={ago >= MOST_WEEKS} onClick={() => setAgo(ago + 1)}>
          <CaretLeft />
        </button>
        <button type="button" className="icon-button" aria-label={t("week.next")} title={t("week.next")} disabled={ago === 0} onClick={() => setAgo(ago - 1)}>
          <CaretRight />
        </button>
        <button type="button" className="icon-button" data-autofocus aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      {week.done + week.before + made === 0 && !busiest ? (
        <p className="week-empty">{t("week.empty")}</p>
      ) : (
        <>
          <p className="week-done">
            <strong>{week.done.toLocaleString(language)}</strong>
            <span>
              {t("week.done")}
              <small>{t(more > 0 ? "week.more" : more < 0 ? "week.fewer" : "week.same", { count: Math.abs(more).toLocaleString(language) })}</small>
            </span>
          </p>
          <ol className="week-days">
            {week.days.map(({ day, done }) => (
              <li key={day} data-today={day === dayId(now) ? "" : undefined} aria-label={t("week.day", { day: format({ weekday: "long" }).format(dayDate(day)), count: String(done) })}>
                <span aria-hidden>{done > 0 && done}</span>
                <i aria-hidden style={{ height: `${(done / most) * 100}%` }} />
                <span aria-hidden>{format({ weekday: "short" }).format(dayDate(day))}</span>
              </li>
            ))}
          </ol>
          <dl>
            {busiest && (
              <div>
                <dt>{t("week.busiest")}</dt>
                <dd>
                  <button type="button" className="row icon-row" onClick={() => (onClose(), onOpen(busiest.id))}>
                    <PageIcon value={busiest.icon} />
                    <span className="row-title">{busiest.title || t("page.untitled")}</span>
                  </button>
                </dd>
              </div>
            )}
            <div>
              <dt>{t("week.new")}</dt>
              <dd>{made.toLocaleString(language)}</dd>
            </div>
          </dl>
          {made > 0 && (
            <ul className="week-new">
              {fresh.slice(0, MOST_FRESH).map(({ id, icon, title }) => (
                <li key={id}>
                  <button type="button" className="row icon-row" onClick={() => (onClose(), onOpen(id))}>
                    <PageIcon value={icon} />
                    <span className="row-title">{title || t("page.untitled")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <footer>{t("week.local")}</footer>
    </Layer>
  );
}
