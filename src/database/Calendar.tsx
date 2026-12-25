import { CaretLeft, CaretRight, Plus } from "@phosphor-icons/react";
import { type CSSProperties, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type CalendarEvent } from "../calendar/calendars";
import { EventCard } from "../calendar/EventCard";
import { lastDay } from "../calendar/ics";
import { addDays, dayDate, dayId, dayLabel } from "../editor/dates";
import { Popover } from "../editor/Popover";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { monthDays, weekdayNames } from "./DatePicker";
import { monthName, moveMonth } from "./month";
import { useDatabase } from "./host";
import { anchorOf, groundOf } from "./menus";
import { type DateValue, type Field, isLate, valueOf } from "./model";
import { Ghost, useDrag } from "./parts";
import type { ViewProps } from "./Table";
import { momentId, timeLabel } from "./values";

const MOST = 4;
const NO_EVENTS: CalendarEvent[] = [];

/** Tarihi verilen güne taşır; saati ve süresi aynı kalır. */
export function moveTo(value: DateValue, day: string): DateValue {
  const shift = Math.round((dayDate(day).getTime() - dayDate(value.start.slice(0, 10)).getTime()) / 86_400_000);
  const move = (moment: string) => dayId(addDays(dayDate(moment.slice(0, 10)), shift)) + moment.slice(10);
  return { ...value, start: move(value.start), ...(value.end && { end: move(value.end) }) };
}

/** Satırın takvimdeki günleri; oluşturulma günü değiştirilemez, yalnız gösterilir. */
function dayOf(row: Page, by: Field): DateValue | undefined {
  const value = valueOf(row, by);
  return typeof value === "number" ? { start: momentId(value) } : (value as DateValue | undefined);
}

export function CalendarView({ view, fields, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { space, commands, calendars, language, peek, rowMenu } = useDatabase();
  useSyncExternalStore(calendars.subscribe, () => calendars.version, () => calendars.version);
  const [event, setEvent] = useState<{ event: CalendarEvent; anchor: Anchor }>();
  const today = dayId(new Date());
  const [month, setMonth] = useState(today.slice(0, 7));
  const [all, setAll] = useState<{ day: string; anchor: Anchor }>();
  const grid = useRef<HTMLDivElement>(null);
  const by = groundOf(view, fields)!;
  const days = useMemo(() => monthDays(month, language), [month, language]);
  const [first, last] = [days[0]!, days.at(-1)!];
  const onDay = useMemo(() => {
    const found = new Map<string, Page[]>(days.map((day) => [day, []]));
    for (const row of rows) {
      const value = dayOf(row, by);
      if (!value) continue;
      const end = (value.end ?? value.start).slice(0, 10);
      let day = value.start.slice(0, 10);
      if (end < first || day > last) continue;
      for (day = day < first ? first : day; day <= end && day <= last; day = dayId(addDays(dayDate(day), 1))) found.get(day)!.push(row);
    }
    // Saati olanlar saatine göre; olmayanlar başta.
    const clock = (row: Page) => dayOf(row, by)!.start.slice(11);
    if (!view.sorts.length) for (const list of found.values()) list.sort((a, b) => clock(a).localeCompare(clock(b)));
    return found;
  }, [rows, days, by, first, last, view.sorts]);

  const shown = view.events !== false ? calendars.between(first, last) : NO_EVENTS;
  const eventsOn = useMemo(() => {
    const found = new Map<string, CalendarEvent[]>();
    for (const event of shown) {
      const end = lastDay(event);
      for (let day = event.start.slice(0, 10) < first ? first : event.start.slice(0, 10); day <= end && day <= last; day = dayId(addDays(dayDate(day), 1))) {
        found.set(day, [...(found.get(day) ?? []), event]);
      }
    }
    return found;
  }, [shown, first, last]);

  /** Birkaç gün süren iş ortasından tutulunca, tutulan gün bırakılan güne gelir. */
  const grabbed = useRef("");
  const { drag, start } = useDrag<string>(
    (x, y) => {
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]");
      return cell && grid.current!.contains(cell) ? cell.dataset.day : undefined;
    },
    (id, day) => {
      const value = valueOf(space.page(id)!, by) as DateValue | undefined;
      if (!value || day === grabbed.current) return;
      const shift = Math.round((dayDate(day).getTime() - dayDate(grabbed.current).getTime()) / 86_400_000);
      commands.setValue(id, by.id, moveTo(value, dayId(addDays(dayDate(value.start.slice(0, 10)), shift))));
    },
  );
  const now = momentId(Date.now());
  const item = (row: Page, day: string, onOpen?: () => void) => {
    const clock = (by.type === "created" ? "" : dayOf(row, by)!.start.split("T")[1]);
    return (
      <button
        key={row.id}
        type="button"
        data-drag
        className="day-item"
        data-late={isLate(row, by, fields, now) ? "" : undefined}
        data-moving={drag?.id === row.id ? "" : undefined}
        title={row.title || t("page.untitled")}
        onPointerDown={(event) => {
          if (!editable || row.locked || onOpen || by.compute || by.type === "created") return;
          grabbed.current = day;
          start(event, row.id);
        }}
        onClick={() => {
          onOpen?.();
          peek(row.id);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          rowMenu(row.id, { x: event.clientX, y: event.clientY });
        }}
      >
        {clock && <small>{timeLabel(clock, language)}</small>}
        {row.title || t("page.untitled")}
      </button>
    );
  };

  const eventItem = (event: CalendarEvent, day: string) => {
    const clock = event.start.startsWith(day) ? event.start.slice(11) : "";
    const title = event.title || t("event.untitled");
    return (
      <button
        key={`${event.calendar.id} ${event.uid} ${event.start}`}
        type="button"
        className="day-item day-event"
        style={{ "--event": `var(--tag-${event.calendar.color}-fill)` } as CSSProperties}
        title={`${title} · ${event.calendar.name || t("calendars.untitled")}`}
        onClick={({ currentTarget }) => setEvent({ event, anchor: anchorOf(currentTarget) })}
      >
        {clock && <small>{timeLabel(clock, language)}</small>}
        {title}
      </button>
    );
  };
  /** Günün kendi kayıtları önce, bağlı takvimlerin etkinlikleri sonra. */
  const itemsOn = (day: string, onOpen?: () => void) => [...onDay.get(day)!.map((row) => item(row, day, onOpen)), ...(eventsOn.get(day) ?? []).map((each) => eventItem(each, day))];

  return (
    <div className="calendar">
      <div className="month-bar">
        <b>{monthName(month, language)}</b>
        <button type="button" className="icon-button" aria-label={t("date.previousMonth")} onClick={() => setMonth(moveMonth(month, -1))}>
          <CaretLeft />
        </button>
        <button type="button" className="button" onClick={() => setMonth(today.slice(0, 7))}>
          {t("date.today")}
        </button>
        <button type="button" className="icon-button" aria-label={t("date.nextMonth")} onClick={() => setMonth(moveMonth(month, 1))}>
          <CaretRight />
        </button>
      </div>
      <div className="calendar-week" aria-hidden>
        {weekdayNames(language).map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div ref={grid} className="calendar-days">
        {days.map((day) => {
          const list = itemsOn(day);
          return (
            <section
              key={day}
              data-day={day}
              data-other={day.startsWith(month) ? undefined : ""}
              data-today={day === today ? "" : undefined}
              data-over={drag?.target === day ? "" : undefined}
              aria-label={dayLabel(day, language)}
            >
              <header>
                <span>{Number(day.slice(8))}</span>
                {editable && !by.compute && by.type !== "created" && (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t("calendar.add", { day: dayLabel(day, language) })}
                    onClick={() => peek(onAdd({ [by.id]: { start: day } }), true)}
                  >
                    <Plus />
                  </button>
                )}
              </header>
              {list.slice(0, MOST)}
              {list.length > MOST && (
                <button type="button" className="day-more" onClick={(event) => setAll({ day, anchor: anchorOf(event.currentTarget) })}>
                  {t("calendar.more", { count: String(list.length - MOST) })}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {all && (
        <Popover label={dayLabel(all.day, language)} anchor={all.anchor} onClose={() => setAll(undefined)}>
          <div className="menu-body">
            <p>{dayLabel(all.day, language)}</p>
            <div className="menu-list">{itemsOn(all.day, () => setAll(undefined))}</div>
          </div>
        </Popover>
      )}
      {event && <EventCard {...event} language={language} onClose={() => setEvent(undefined)} />}
      {drag && <Ghost x={drag.x} y={drag.y}>{space.page(drag.id)?.title || t("page.untitled")}</Ghost>}
    </div>
  );
}
