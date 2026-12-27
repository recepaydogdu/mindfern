import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { addDays, dayDate, dayId } from "../editor/dates";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { Segments } from "../ui/Controls";
import { useDatabase } from "./host";
import { anchorOf, groundOf } from "./menus";
import { type DateValue, isLate, SCALES, type Scale, valueOf } from "./model";
import { monthName } from "./month";
import { useVisible } from "./parts";
import { ROW, type ViewProps } from "./Table";
import { dateLabel, momentId } from "./values";

/** Bir günün genişliği. */
const DAY_WIDTH: Record<Scale, number> = { week: 104, month: 32, quarter: 11 };
const MARGIN: Record<Scale, number> = { week: 21, month: 62, quarter: 185 };
/** Yanlış yazılmış uzak bir tarih çizelgeyi yüzyıllarca uzatmasın; dışında kalan işin yalnız ucu görünür. */
const FARTHEST = 5 * 366;

const gap = (from: string, to: string) => Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / 86_400_000);
const move = (moment: string, days: number) => dayId(addDays(dayDate(moment.slice(0, 10)), days)) + moment.slice(10);

type Side = "move" | "start" | "end";
/** İşi kaydırır ya da bir ucundan uzatıp kısaltır; uçlar birbirini geçmez. */
export function stretch(value: DateValue, side: Side, days: number): DateValue {
  const { start, end = start } = value;
  const length = gap(start.slice(0, 10), end.slice(0, 10));
  if (side === "move") return { ...value, start: move(start, days), ...(value.end && { end: move(end, days) }) };
  const [from, to] = side === "start" ? [move(start, Math.min(days, length)), end] : [start, move(end, Math.max(days, -length))];
  if (from.slice(0, 10) !== to.slice(0, 10) || (value.end && from <= to)) return { ...value, start: from, end: to };
  const { end: _, ...single } = value;
  return { ...single, start: from };
}

export function TimelineView({ database, view, fields, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { commands, language, peek, rowMenu } = useDatabase();
  const by = groundOf(view, fields)!;
  const scale = view.scale ?? "month";
  const width = DAY_WIDTH[scale];
  const today = dayId(new Date());
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState({ from: 0, to: 60 });
  const [drag, setDrag] = useState<{ row: string; side: Side; days: number }>();
  const dragged = useRef(false);

  const { dated, undated, first, days } = useMemo(() => {
    const dated: { row: Page; value: DateValue }[] = [];
    const undated: Page[] = [];
    let [low, high] = [today, today];
    for (const row of rows) {
      const value = valueOf(row, by) as DateValue | undefined;
      if (!value) {
        undated.push(row);
        continue;
      }
      dated.push({ row, value });
      const [start, end] = [value.start.slice(0, 10), (value.end ?? value.start).slice(0, 10)];
      if (start < low) low = start;
      if (end > high) high = end;
    }
    if (!view.sorts.length) dated.sort((a, b) => (a.value.start < b.value.start ? -1 : a.value.start > b.value.start ? 1 : 0));
    const now = dayDate(today);
    const [earliest, latest] = [dayId(addDays(now, -FARTHEST)), dayId(addDays(now, FARTHEST))];
    const from = dayId(addDays(dayDate(low < earliest ? earliest : low), -MARGIN[scale]));
    const to = dayId(addDays(dayDate(high > latest ? latest : high), MARGIN[scale]));
    return { dated, undated, first: from, days: gap(from, to) + 1 };
  }, [rows, by, scale, today, view.sorts]);
  const visible = useVisible(body, dated.length, ROW);

  // Açılışta ve ölçek değişince bugün, soldan biraz içeride durur.
  const showToday = () => {
    const box = scroller.current!;
    box.scrollLeft = Math.max(0, gap(first, today) * width - box.clientWidth * 0.3);
  };
  useLayoutEffect(showToday, [scale, by.id]);
  useLayoutEffect(() => {
    const box = scroller.current!;
    const measure = () => {
      const step = 14;
      const from = Math.max(0, Math.floor(box.scrollLeft / width / step) * step - step);
      const to = Math.min(days, Math.ceil((box.scrollLeft + box.clientWidth) / width / step) * step + step);
      setSeen((old) => (old.from === from && old.to === to ? old : { from, to }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    box.addEventListener("scroll", measure, { passive: true });
    return () => {
      watch.disconnect();
      box.removeEventListener("scroll", measure);
    };
  }, [days, width]);

  const shownDays = Array.from({ length: Math.max(0, seen.to - seen.from) }, (_, i) => {
    const at = seen.from + i;
    return { at, id: dayId(addDays(dayDate(first), at)) };
  });
  const months = shownDays.filter(({ id }, i) => i === 0 || id.endsWith("-01"));
  const weekday = new Intl.DateTimeFormat(language, { weekday: "short" });

  const grab = (event: PointerEvent, row: Page, value: DateValue) => {
    dragged.current = false;
    if (event.button !== 0 || event.pointerType === "touch" || !editable || row.locked || by.compute) return;
    const side = ((event.target as HTMLElement).dataset.side as Side | undefined) ?? "move";
    const from = event.clientX;
    const scrolled = scroller.current!.scrollLeft;
    let now = 0;
    const onMove = (e: globalThis.PointerEvent) => {
      const by = e.clientX - from + scroller.current!.scrollLeft - scrolled;
      if (!dragged.current && Math.abs(by) < 5) return;
      dragged.current = true;
      e.preventDefault();
      now = Math.round(by / width);
      setDrag({ row: row.id, side, days: now });
    };
    const stop = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("blur", stop);
      removeEventListener("keydown", escape, true);
      setDrag(undefined);
    };
    const up = () => {
      stop();
      if (now) commands.setValue(row.id, by.id, stretch(value, side, now));
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("blur", stop);
    addEventListener("keydown", escape, true);
  };
  const onKeyDown = (event: KeyboardEvent, row: Page, value: DateValue) => {
    const days = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) rowMenu(row.id, anchorOf(event.currentTarget));
    else if (days && editable && !row.locked && !by.compute) commands.setValue(row.id, by.id, stretch(value, event.shiftKey ? "end" : "move", days));
    else return;
    event.preventDefault();
  };
  const now = momentId(Date.now());

  return (
    <div className="timeline">
      <div className="month-bar">
        <b />
        <button type="button" className="button" onClick={showToday}>
          {t("date.today")}
        </button>
        <span id={`${view.id}-scale`} className="unseen">
          {t("timeline.scale")}
        </span>
        <Segments
          labelId={`${view.id}-scale`}
          value={scale}
          options={SCALES.map((value) => ({ value, label: t(`timeline.${value}`) }))}
          onChange={(next) => commands.setView(database.id, view.id, { scale: next })}
        />
      </div>
      <div ref={scroller} className="timeline-scroll" data-scroll-x>
        <div className="timeline-inside" style={{ width: days * width }}>
          <header aria-hidden>
            {months.map(({ at, id }, i) => (
              <b key={id.slice(0, 7)} style={{ left: at * width, width: ((months[i + 1]?.at ?? seen.to) - at) * width }}>
                <span>{monthName(id.slice(0, 7), language)}</span>
              </b>
            ))}
            {shownDays
              .filter(({ id }) => scale !== "quarter" || dayDate(id).getDay() === 1)
              .map(({ at, id }) => (
                <span key={id} data-today={id === today ? "" : undefined} style={{ left: at * width, width }}>
                  {scale === "week" && `${weekday.format(dayDate(id))} `}
                  {Number(id.slice(8))}
                </span>
              ))}
          </header>
          <div
            ref={body}
            className="timeline-body"
            style={{ height: Math.max(3, dated.length) * ROW, "--day": `${width}px` } as React.CSSProperties}
            onDoubleClick={(event) => {
              if (!editable || by.compute || event.target !== event.currentTarget) return;
              const at = Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left) / width);
              peek(onAdd({ [by.id]: { start: dayId(addDays(dayDate(first), at)) } }), true);
            }}
          >
            {scale !== "quarter" &&
              shownDays.filter(({ id }) => [0, 6].includes(dayDate(id).getDay())).map(({ at, id }) => <i key={id} className="weekend" style={{ left: at * width, width }} />)}
            <i className="now" style={{ left: (gap(first, today) + 0.5) * width }} />
            {dated.slice(visible.from, visible.to).map(({ row, value: saved }, i) => {
              const value = drag?.row === row.id ? stretch(saved, drag.side, drag.days) : saved;
              const start = Math.max(0, Math.min(days - 1, gap(first, value.start.slice(0, 10))));
              const end = Math.max(start, Math.min(days - 1, gap(first, (value.end ?? value.start).slice(0, 10))));
              const name = row.title || t("page.untitled");
              return (
                <button
                  key={row.id}
                  type="button"
                  className="timeline-bar"
                  data-row={row.id}
                  data-late={isLate(row, by, fields, now) ? "" : undefined}
                  data-moving={drag?.row === row.id ? "" : undefined}
                  aria-label={`${name}, ${dateLabel(value, language)}`}
                  title={`${name}\n${dateLabel(value, language)}`}
                  style={{ left: start * width, width: (end - start + 1) * width, top: (visible.from + i) * ROW + 4 }}
                  onPointerDown={(event) => grab(event, row, saved)}
                  onClick={() => {
                    if (!dragged.current) peek(row.id);
                    dragged.current = false;
                  }}
                  onKeyDown={(event) => onKeyDown(event, row, saved)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    rowMenu(row.id, { x: event.clientX, y: event.clientY });
                  }}
                >
                  <span>{name}</span>
                  {editable && !row.locked && !by.compute && (
                    <>
                      <i data-side="start" title={t("timeline.from")} />
                      <i data-side="end" title={t("timeline.to")} />
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {undated.length > 0 && (
        <section className="timeline-undated">
          <p>
            {t("timeline.undated")} ({undated.length})
          </p>
          <div>
            {undated.slice(0, 100).map((row) => (
              <button key={row.id} type="button" className="chip" onClick={() => peek(row.id)} onContextMenu={(event) => {
                event.preventDefault();
                rowMenu(row.id, { x: event.clientX, y: event.clientY });
              }}>
                {row.title || t("page.untitled")}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
