import { PencilSimple, Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import { useState, useSyncExternalStore } from "react";
import { type Language, useTranslate } from "../i18n";
import { clockTag } from "../i18n/region";
import type { Workspace } from "../store/workspace";
import { Confirm } from "../ui/Confirm";
import { SettingRow, Switch } from "../ui/Controls";
import { Layer } from "../ui/Layer";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import type { Routines } from "./routines";
import { addRoutine, BRAIN_TIMES, changeRoutine, type Draft, EVERY_DAY, MOST_ROUTINES, READIES, readBrain, readRoutines, readyDraft, type Routine, TODAY, weekDays, writeBrain, writeRoutines } from "./schedule";

interface Props {
  space: Workspace;
  language: Language;
  routines: Routines;
  /** Asistan kuruldu ve notlara bakabiliyor. */
  ready: boolean;
  onOpenPage: (id: string) => void;
}

const dayName = (day: number, language: string, weekday: "short" | "long") => new Date(2026, 1, 1 + day).toLocaleDateString(language, { weekday });
const clockName = (time: string, language: string) => new Date(`2026-01-01T${time}`).toLocaleTimeString(clockTag(language), { hour: "numeric", minute: "2-digit" });

/** İkinci beyin ve belli saatte kendiliğinden yapılan işler. */
export function RoutineSettings({ space, language, routines, ready, onOpenPage }: Props) {
  const t = useTranslate();
  useSyncExternalStore(routines.subscribe, () => routines.version, () => routines.version);
  const [menu, setMenu] = useState<Anchor>();
  const [form, setForm] = useState<{ id?: string; draft: Draft }>();
  const [removing, setRemoving] = useState<Routine>();
  const list = readRoutines(space);
  const brain = readBrain(space);
  const page = brain.page && space.isLive(brain.page) ? brain.page : undefined;
  const { running } = routines;
  const when = ({ days, time }: Routine) => {
    const names = weekDays(language).filter((day) => days.includes(day)).map((day) => dayName(day, language, "short"));
    return `${days.length === 7 ? t("routine.everyDay") : names.join(", ")} · ${clockName(time, language)}`;
  };
  const items: MenuItem[] = [
    ...READIES.map((id): MenuItem => ({ id, label: t(`routine.${id}`), run: () => setForm({ draft: readyDraft(id, t) }) })),
    "-",
    { id: "own", icon: <PencilSimple />, label: t("routine.own"), run: () => setForm({ draft: { name: "", prompt: "", days: [...EVERY_DAY], time: "09:00" } }) },
  ];
  return (
    <>
      <h3 className="settings-group">{t("routine.title")}</h3>
      <p className="calendar-note">{t(ready ? "routine.help" : "routine.notReady")}</p>
      <ul className="settings-list">
        <SettingRow label={t("brain.title")} help={t("brain.help", { times: new Intl.ListFormat(language).format(BRAIN_TIMES.map((time) => clockName(time, language))) })}>
          {(id) => (
            <>
              {running === "brain" ? (
                <button type="button" className="button" onClick={routines.stop}>
                  <Stop aria-hidden />
                  {t("assistant.stop")}
                </button>
              ) : page ? (
                <>
                  <button type="button" className="button" onClick={() => onOpenPage(page)}>
                    {t("brain.open")}
                  </button>
                  <button type="button" className="button" disabled={!ready || !!running} onClick={() => void routines.updateBrain()}>
                    {t("brain.update")}
                  </button>
                </>
              ) : (
                <button type="button" className="button" disabled={!ready || !!running} onClick={() => void routines.setUpBrain()}>
                  {t("brain.setUp")}
                </button>
              )}
              {page && <Switch labelId={id} on={brain.on} onChange={(on) => writeBrain(space, { on, since: Date.now() })} />}
            </>
          )}
        </SettingRow>
        {list.map((routine) => (
            <SettingRow key={routine.id} label={routine.name} help={when(routine)}>
              {(id) => (
                <>
                  {running === routine.id ? (
                    <button type="button" className="icon-button" aria-label={`${t("assistant.stop")}: ${routine.name}`} title={t("assistant.stop")} onClick={routines.stop}>
                      <Stop weight="fill" />
                    </button>
                  ) : (
                    <button type="button" className="icon-button" disabled={!ready || !!running} aria-label={`${t("routine.run")}: ${routine.name}`} title={t("routine.run")} onClick={() => void routines.run(routine.id)}>
                      <Play weight="fill" />
                    </button>
                  )}
                  <button type="button" className="icon-button" aria-label={`${t("routine.edit")}: ${routine.name}`} title={t("routine.edit")} onClick={() => setForm({ id: routine.id, draft: routine })}>
                    <PencilSimple />
                  </button>
                  <button type="button" className="icon-button" aria-label={`${t("routine.remove")}: ${routine.name}`} title={t("routine.remove")} onClick={() => setRemoving(routine)}>
                    <Trash />
                  </button>
                  <Switch labelId={id} on={routine.on} onChange={(on) => changeRoutine(space, routine.id, { on, since: Date.now() })} />
                </>
              )}
            </SettingRow>
          ))}
      </ul>
      <button
        type="button"
        className="button routine-add"
        disabled={list.length >= MOST_ROUTINES}
        onClick={({ currentTarget }) => {
          const { left, bottom } = currentTarget.getBoundingClientRect();
          setMenu({ x: left, y: bottom + 4 });
        }}
      >
        <Plus aria-hidden />
        {t("routine.add")}
      </button>
      {menu && <Menu label={t("routine.add")} anchor={menu} items={items} onClose={() => setMenu(undefined)} />}
      {form && (
        <RoutineForm
          key={form.id ?? "new"}
          space={space}
          language={language}
          draft={form.draft}
          onSave={(draft) => (form.id ? changeRoutine(space, form.id, { ...draft, since: Date.now() }) : void addRoutine(space, draft))}
          onClose={() => setForm(undefined)}
        />
      )}
      {removing && (
        <Confirm
          title={t("routine.removeAsk", { name: removing.name })}
          body={t("routine.removeBody")}
          action={t("routine.remove")}
          danger
          onConfirm={() => writeRoutines(space, readRoutines(space).filter(({ id }) => id !== removing.id))}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </>
  );
}

const MOST_PLACES = 200;

function RoutineForm({ space, language, draft, onSave, onClose }: { space: Workspace; language: Language; draft: Draft; onSave: (draft: Draft) => void; onClose: () => void }) {
  const t = useTranslate();
  const [name, setName] = useState(draft.name);
  const [prompt, setPrompt] = useState(draft.prompt);
  const [days, setDays] = useState(draft.days);
  const [time, setTime] = useState(draft.time);
  const [page, setPage] = useState(draft.page && (draft.page === TODAY || space.isLive(draft.page)) ? draft.page : "");
  const [end, setEnd] = useState(!!draft.end);
  const places = space
    .livePages()
    .filter(({ id, kind, template, parent }) => kind === "page" && !template && (parent === null || id === page))
    .slice(0, MOST_PLACES);
  const whole = name.trim() && prompt.trim() && days.length && time;
  return (
    <Layer label={t("routine.title")} className="box routine-form" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!whole) return;
          onSave({ name: name.trim(), prompt: prompt.trim(), days, time, page: page || undefined, end: (page && page !== TODAY && end) || undefined });
          onClose();
        }}
      >
        <label>
          <span>{t("routine.name")}</span>
          <input data-autofocus data-app-undo className="field" maxLength={80} value={name} onChange={({ target }) => setName(target.value)} />
        </label>
        <label>
          <span>{t("routine.what")}</span>
          <textarea data-app-undo className="field assistant-instruction" rows={5} maxLength={4000} value={prompt} onChange={({ target }) => setPrompt(target.value)} />
        </label>
        <fieldset>
          <legend>{t("routine.days")}</legend>
          <div className="routine-days">
            {weekDays(language).map((day) => (
              <button key={day} type="button" aria-pressed={days.includes(day)} aria-label={dayName(day, language, "long")} onClick={() => setDays(days.includes(day) ? days.filter((each) => each !== day) : [...days, day].sort())}>
                {dayName(day, language, "short")}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="routine-row">
          <label>
            <span>{t("routine.time")}</span>
            <input type="time" required className="field" value={time} onChange={({ target }) => setTime(target.value)} />
          </label>
          <label>
            <span>{t("routine.place")}</span>
            <select className="select" value={page} onChange={({ target }) => setPage(target.value)}>
              <option value="">{t("routine.ownPage")}</option>
              <option value={TODAY}>{t("routine.today")}</option>
              {places.map(({ id, title }) => (
                <option key={id} value={id}>
                  {title || t("page.untitled")}
                </option>
              ))}
            </select>
          </label>
        </div>
        {page && page !== TODAY && (
          <label className="routine-end">
            <input type="checkbox" checked={end} onChange={({ target }) => setEnd(target.checked)} />
            <span>{t("routine.end")}</span>
          </label>
        )}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>
            {t("dialog.cancel")}
          </button>
          <button type="submit" className="button-main" disabled={!whole}>
            {t("assistant.save")}
          </button>
        </div>
      </form>
    </Layer>
  );
}
