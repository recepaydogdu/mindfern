import "./calendar.css";
import { dateLabel } from "../database/values";
import { Popover } from "../editor/Popover";
import { type Language, useTranslate } from "../i18n";
import type { Anchor } from "../ui/Menu";
import type { CalendarEvent } from "./calendars";

/** Bağlı takvimdeki etkinliğin ayrıntısı; buradan değiştirilemez. */
export function EventCard({ event, anchor, language, onClose }: { event: CalendarEvent; anchor: Anchor; language: Language; onClose: () => void }) {
  const t = useTranslate();
  const title = event.title || t("event.untitled");
  return (
    <Popover label={title} anchor={anchor} onClose={onClose}>
      <div className="event-card" tabIndex={-1} data-autofocus="">
        <strong>{title}</strong>
        <span>{dateLabel(event, language)}</span>
        {event.place && <span className="event-place">{event.place}</span>}
        <small>
          <i style={{ background: `var(--tag-${event.calendar.color}-fill)` }} aria-hidden />
          {event.calendar.name || t("calendars.untitled")} · {t("event.readOnly")}
        </small>
      </div>
    </Popover>
  );
}
