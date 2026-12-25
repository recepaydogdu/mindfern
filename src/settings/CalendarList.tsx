import "../calendar/calendar.css";
import { ArrowsClockwise, Trash } from "@phosphor-icons/react";
import { type FormEvent, useId, useState, useSyncExternalStore } from "react";
import type { Calendars, Subscription } from "../calendar/calendars";
import { Popover } from "../editor/Popover";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { errorKind } from "../store/types";
import { Colors } from "../ui/Colors";
import { Confirm } from "../ui/Confirm";
import { Switch } from "../ui/Controls";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { timeAgo } from "../ui/time";

export const CALENDAR_KEYS: MessageKey[] = ["calendars.address", "calendars.google", "calendars.apple", "calendars.outlook"];

/** Abone olunan takvimler: ekleme, ad, renk, açma kapama, yenileme. */
export function CalendarList({ calendars, language }: { calendars: Calendars; language: Language }) {
  const t = useTranslate();
  const ids = useId();
  useSyncExternalStore(calendars.subscribe, () => calendars.version, () => calendars.version);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey>();
  const [removing, setRemoving] = useState<Subscription>();
  const [coloring, setColoring] = useState<{ id: string; anchor: Anchor }>();
  const list = calendars.list();
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    setProblem(undefined);
    try {
      await calendars.add(url);
      setUrl("");
    } catch (error) {
      setProblem(errorKind(error) === "invalid" ? "calendars.refused" : "calendars.offline");
    } finally {
      setBusy(false);
    }
  };
  const nameOf = ({ name }: Subscription) => name || t("calendars.untitled");
  const colored = list.find(({ id }) => id === coloring?.id);

  return (
    <>
      <p className="calendar-note">{t("calendars.help")}</p>
      {list.length > 0 && (
        <ul className="settings-list calendar-list">
          {list.map((calendar) => {
            const { id, color, name, on } = calendar;
            const { feed, fetchedAt, trouble, busy: loading } = calendars.state(id);
            const facts = [feed && t("calendars.count", { count: feed.entries.length.toLocaleString(language) }), fetchedAt && t("calendars.fetched", { time: timeAgo(fetchedAt, language) })].filter(Boolean);
            return (
              <li key={id} aria-busy={loading}>
                <button
                  type="button"
                  className="calendar-dot"
                  aria-label={t("calendars.color", { name: nameOf(calendar) })}
                  style={{ background: `var(--tag-${color}-fill)` }}
                  onClick={(event) => {
                    const box = event.currentTarget.getBoundingClientRect();
                    setColoring({ id, anchor: { x: box.left, y: box.bottom + 4 } });
                  }}
                />
                <span className="settings-name">
                  <input
                    className="calendar-name"
                    aria-label={t("calendars.name")}
                    {...PLAIN_TYPING}
                    placeholder={t("calendars.untitled")}
                    value={name}
                    onChange={({ target }) => calendars.change(id, { name: target.value })}
                  />
                  <small id={`${ids}-${id}`} className="unseen">
                    {nameOf(calendar)}
                  </small>
                  <small>{loading ? t("calendars.loading") : facts.join(" · ")}</small>
                  {trouble && !loading && (
                    <small role="alert" className="problem">
                      {t(`calendars.${trouble}`)}
                    </small>
                  )}
                </span>
                <button type="button" className="icon-button" disabled={loading} aria-label={t("calendars.refresh", { name: nameOf(calendar) })} title={t("calendars.refreshShort")} onClick={() => void calendars.refresh(id)}>
                  <ArrowsClockwise />
                </button>
                <button type="button" className="icon-button" aria-label={t("calendars.remove", { name: nameOf(calendar) })} title={t("calendars.removeShort")} onClick={() => setRemoving(calendar)}>
                  <Trash />
                </button>
                <Switch labelId={`${ids}-${id}`} on={on} onChange={(next) => calendars.change(id, { on: next })} />
              </li>
            );
          })}
        </ul>
      )}
      <form className="calendar-add" onSubmit={(event) => void add(event)}>
        <label htmlFor={`${ids}-url`}>{t("calendars.address")}</label>
        <div>
          <input id={`${ids}-url`} className="field" type="text" inputMode="url" {...PLAIN_TYPING} placeholder="https://…/basic.ics" value={url} aria-describedby={`${ids}-problem`} onChange={({ target }) => setUrl(target.value)} />
          <button type="submit" className="button" disabled={busy || !url.trim()}>
            {t(busy ? "calendars.loading" : "calendars.add")}
          </button>
        </div>
        <p id={`${ids}-problem`} role="alert" className="problem">
          {problem && t(problem)}
        </p>
      </form>
      <dl className="calendar-note">
        {(["google", "apple", "outlook"] as const).map((name) => (
          <div key={name}>
            <dt>{t(`calendars.${name}`)}</dt>
            <dd>{t(`calendars.${name}.help`)}</dd>
          </div>
        ))}
      </dl>
      <p className="calendar-note">{t("calendars.private")}</p>
      {coloring && colored && (
        <Popover label={t("calendars.color", { name: nameOf(colored) })} anchor={coloring.anchor} onClose={() => setColoring(undefined)}>
          <Colors
            label={t("calendars.color", { name: nameOf(colored) })}
            value={colored.color}
            onPick={(color) => {
              calendars.change(colored.id, { color });
              setColoring(undefined);
            }}
          />
        </Popover>
      )}
      {removing && (
        <Confirm
          danger
          title={t("calendars.ask", { name: nameOf(removing) })}
          body={t("calendars.askBody")}
          action={t("calendars.removeShort")}
          onConfirm={() => void calendars.remove(removing.id).catch(() => setProblem("calendars.removeFailed"))}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </>
  );
}
