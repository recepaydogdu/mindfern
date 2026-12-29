import { CalendarPlus, CaretLeft, CaretRight } from "@phosphor-icons/react";
import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { addDays, dayDate, dayId, dayLabel } from "../editor/dates";
import { type Translate, useTranslate } from "../i18n";
import { PushOffer } from "../reminders/PushOffer";
import { ReminderNote } from "../reminders/ReminderNote";
import { Switch } from "../ui/Controls";
import { type DateValue, REMINDERS, type Repeat, REPEAT_UNITS } from "./model";
import { monthName, moveMonth } from "./month";
import { weekStart } from "./query";

/** Ayın görünen günleri: ilk haftanın başından altı hafta. */
export function monthDays(month: string, language: string): string[] {
  const first = weekStart(dayDate(`${month}-01`), language);
  const days = Array.from({ length: 42 }, (_, i) => dayId(addDays(first, i)));
  // Son hafta bütünüyle öbür aydaysa gösterilmez.
  while (!days.at(-7)!.startsWith(month)) days.length -= 7;
  return days;
}

export const weekdayNames = (language: string) => {
  const format = new Intl.DateTimeFormat(language, { weekday: "short" });
  const first = weekStart(new Date(), language);
  return Array.from({ length: 7 }, (_, i) => format.format(addDays(first, i)));
};

interface Props {
  value: DateValue | undefined;
  language: string;
  onChange: (value: DateValue | undefined) => void;
  /** Yalnız satırın tarihinde: hatırlatma ve tekrar. */
  repeats?: boolean;
  /** Yalnız satırın tarihinde: tarihi takvim dosyası olarak verir. */
  onCalendar?: () => void;
}

/** Başlangıç, bitiş ve saat seçilen takvim. */
export function DatePicker({ value, language, onChange: save, repeats, onCalendar }: Props) {
  const repeat = value?.repeat;
  const remind = value?.remind;
  const onChange = (next: DateValue | undefined) => {
    if (!next) return save(next);
    // Saati kalkan tarihte "10 dakika önce" anlamını yitirir; o günün sabahına döner.
    const before = remind !== undefined && next.start.length === 10 && remind % 1440 ? 0 : remind;
    save({ ...next, ...(repeat && { repeat }), ...(before !== undefined && { remind: before }) });
  };
  const setRemind = (next: number | undefined) => {
    const { remind: _, ...quiet } = value!;
    save(next === undefined ? quiet : { ...quiet, remind: next });
  };
  const setRepeat = (next: Repeat | undefined) => {
    const { repeat: _, ...once } = value!;
    save(next ? { ...once, repeat: next } : once);
  };
  const t = useTranslate();
  const today = dayId(new Date());
  const [side, setSide] = useState<"start" | "end">("start");
  const [startDay, startClock] = (value?.start ?? "").split("T");
  const [endDay, endClock] = (value?.end ?? "").split("T");
  const chosen = (side === "end" ? endDay : startDay) || startDay || today;
  const [month, setMonth] = useState(chosen.slice(0, 7));
  const [focus, setFocus] = useState(chosen);
  const grid = useRef<HTMLDivElement>(null);
  const ids = useId();
  const days = useMemo(() => monthDays(month, language), [month, language]);
  const names = useMemo(() => weekdayNames(language), [language]);

  const join = (day: string, clock?: string) => (clock ? `${day}T${clock}` : day);
  const put = (start: string, end?: string) => onChange(end && end >= start ? { start, end } : { start });
  const pick = (day: string) => {
    setFocus(day);
    setMonth(day.slice(0, 7));
    if (side === "end" && startDay) {
      // Bitiş başlangıçtan önce seçilirse ikisi yer değiştirir.
      if (day < startDay) onChange({ start: join(day, startClock), end: join(startDay, endClock) });
      else put(value!.start, join(day, endClock));
      return;
    }
    const start = join(day, startClock);
    if (!value?.end) return put(start);
    // Başlangıç kayınca iş aynı sürede kalır.
    const length = Math.round((dayDate(endDay!).getTime() - dayDate(startDay!).getTime()) / 86_400_000);
    put(start, join(dayId(addDays(dayDate(day), length)), endClock));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = dayId(addDays(dayDate(focus), step));
    setFocus(next);
    setMonth(next.slice(0, 7));
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus());
  };
  const setClock = (which: "start" | "end", clock: string) => {
    if (!value) return;
    if (which === "start") put(join(startDay!, clock), value.end);
    else put(value.start, join(endDay!, clock));
  };
  const tabDay = days.includes(focus) ? focus : days.find((day) => day.startsWith(month))!;

  return (
    <div className="date-picker">
      {value?.end && (
        <div className="segments" role="radiogroup" aria-label={t("date.sides")}>
          {(["start", "end"] as const).map((name) => (
            <label key={name}>
              <input type="radio" name={`${ids}-side`} checked={side === name} onChange={() => setSide(name)} />
              <span>
                {t(`date.${name}`)}: {dayLabel(name === "start" ? startDay! : endDay!, language)}
              </span>
            </label>
          ))}
        </div>
      )}
      <div className="month-bar">
        <b>{monthName(month, language)}</b>
        <button type="button" className="icon-button" aria-label={t("date.previousMonth")} onClick={() => setMonth(moveMonth(month, -1))}>
          <CaretLeft />
        </button>
        <button type="button" className="button" onClick={() => pick(today)}>
          {t("date.today")}
        </button>
        <button type="button" className="icon-button" aria-label={t("date.nextMonth")} onClick={() => setMonth(moveMonth(month, 1))}>
          <CaretRight />
        </button>
      </div>
      <div ref={grid} className="month-grid" role="group" aria-label={monthName(month, language)} onKeyDown={onKeyDown}>
        {names.map((name) => (
          <span key={name} aria-hidden>
            {name}
          </span>
        ))}
        {days.map((day) => {
          const inside = !!startDay && day >= startDay && day <= (endDay || startDay);
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              data-autofocus={day === tabDay ? "" : undefined}
              tabIndex={day === tabDay ? 0 : -1}
              aria-label={dayLabel(day, language)}
              aria-pressed={inside}
              data-edge={day === startDay || day === endDay ? "" : undefined}
              data-other={day.startsWith(month) ? undefined : ""}
              data-today={day === today ? "" : undefined}
              onClick={() => pick(day)}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
      {value && (
        <ul className="date-options">
          <li>
            <span id={`${ids}-end`}>{t("date.hasEnd")}</span>
            <Switch
              labelId={`${ids}-end`}
              on={!!value.end}
              onChange={(on) => {
                setSide(on ? "end" : "start");
                if (on) put(value.start, startClock ? join(startDay!, nextHour(startClock)) : startDay);
                else onChange({ start: value.start });
              }}
            />
          </li>
          <li>
            <span id={`${ids}-time`}>{t("date.hasTime")}</span>
            {startClock && (
              <>
                <input type="time" aria-label={t("date.startTime")} value={startClock} onChange={(e) => setClock("start", e.target.value)} />
                {value.end && (
                  <input type="time" aria-label={t("date.endTime")} value={endClock ?? ""} onChange={(e) => setClock("end", e.target.value)} />
                )}
              </>
            )}
            <Switch
              labelId={`${ids}-time`}
              on={!!startClock}
              onChange={(on) => {
                if (on) put(join(startDay!, "09:00"), value.end && join(endDay!, "10:00"));
                else put(startDay!, endDay || undefined);
              }}
            />
          </li>
          {repeats && (
            <li>
              <span id={`${ids}-remind`}>{t("date.remind")}</span>
              <select
                className="select small"
                aria-labelledby={`${ids}-remind`}
                value={remind ?? ""}
                onChange={({ target }) => setRemind(target.value === "" ? undefined : Number(target.value))}
              >
                <option value="">{t("date.remindNone")}</option>
                {[...new Set([...REMINDERS, ...(remind === undefined ? [] : [remind])])]
                  .filter((minutes) => startClock || minutes % 1440 === 0)
                  .sort((a, b) => a - b)
                  .map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {remindLabel(minutes, !!startClock, t)}
                    </option>
                  ))}
              </select>
            </li>
          )}
          {repeats && remind !== undefined && (
            <li className="date-note">
              <ReminderNote />
            </li>
          )}
          {repeats && remind !== undefined && <PushOffer />}
          {repeats && (
            <li>
              <span id={`${ids}-repeat`}>{t("date.repeat")}</span>
              {repeat && repeat.unit !== "weekday" && (
                <input
                  type="number"
                  min={1}
                  max={999}
                  aria-label={t("date.every")}
                  value={repeat.every}
                  onChange={(event) => {
                    const every = event.target.valueAsNumber;
                    if (Number.isInteger(every) && every >= 1 && every <= 999) setRepeat({ ...repeat, every });
                  }}
                />
              )}
              <select
                className="select small"
                aria-labelledby={`${ids}-repeat`}
                value={repeat?.unit ?? ""}
                onChange={(event) => {
                  const unit = REPEAT_UNITS.find((each) => each === event.target.value);
                  setRepeat(unit && { every: unit === "weekday" ? 1 : (repeat?.every ?? 1), unit });
                }}
              >
                <option value="">{t("date.repeatNone")}</option>
                {REPEAT_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`date.unit.${unit}`, { count: String(repeat?.every ?? 2) })}
                  </option>
                ))}
              </select>
            </li>
          )}
          {onCalendar && (
            <li>
              <button type="button" className="menu-row" onClick={onCalendar}>
                <CalendarPlus aria-hidden />
                {t("date.toCalendar")}
              </button>
            </li>
          )}
          <li>
            <button type="button" className="menu-row" onClick={() => onChange(undefined)}>
              {t("value.clear")}
            </button>
          </li>
        </ul>
      )}
    </div>
  );
}

function remindLabel(minutes: number, timed: boolean, t: Translate): string {
  if (!timed) return minutes ? t("date.remindDayMorning", { count: String(minutes / 1440) }) : t("date.remindMorning");
  if (!minutes) return t("date.remindNow");
  const [unit, size] = minutes % 1440 === 0 ? (["Days", 1440] as const) : minutes % 60 === 0 ? (["Hours", 60] as const) : (["Minutes", 1] as const);
  return t(`date.remind${unit}`, { count: String(minutes / size) });
}

const nextHour = (clock: string) => (clock >= "23:00" ? "23:59" : `${String(Number(clock.slice(0, 2)) + 1).padStart(2, "0")}${clock.slice(2)}`);
