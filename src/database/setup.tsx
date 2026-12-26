import { PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { Popover } from "../editor/Popover";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { errorText } from "./cells";
import { isComputed, resolveFields, rowsOf, sourcesOf, tryFormula } from "./compute";
import { FUNCTION_NAMES, toShown, toStored } from "./formula";
import { useDatabase } from "./host";
import { NoteField } from "../notes/NoteThread";
import { type Field, readFields, type RollupHow, ROLLUPS, TITLE } from "./model";
import { originOf } from "./parts";
import { textOf } from "./values";
import { mainKey } from "../actions/modifier";

interface Props {
  database: Page;
  /** Kayıttaki alan; hesaplanmış hâli değil. */
  field: Field;
  anchor: Anchor;
  onClose: () => void;
}

/** Özet, formül ve kimlik alanlarının ayarı. */
export function FieldSetup(props: Props) {
  const { type } = props.field;
  if (type === "formula") return <FormulaSetup {...props} />;
  if (type === "rollup") return <RollupSetup {...props} />;
  return <SerialSetup {...props} />;
}

/** Asistanın sütuna ne yazacağı. */
export function AiSetup({ value, anchor, onSave, onClose }: { value?: string; anchor: Anchor; onSave: (ai: string) => void; onClose: () => void }) {
  const t = useTranslate();
  return (
    <Popover label={t("ai.what")} anchor={anchor} onClose={onClose}>
      <div className="note-new">
        <h2>{t("ai.what")}</h2>
        <NoteField
          autoFocus
          label={t("ai.example")}
          value={value}
          onSend={(text) => {
            onClose();
            onSave(text);
          }}
        />
      </div>
    </Popover>
  );
}

function useChange({ database, field }: Props) {
  const { commands } = useDatabase();
  return (next: Partial<Field>, key?: string) =>
    commands.setFields(database.id, (all) => all.map((other) => (other.id === field.id ? { ...other, ...next } : other)), key);
}

function SerialSetup(props: Props) {
  const t = useTranslate();
  const change = useChange(props);
  return (
    <Popover label={t("serial.setup")} anchor={props.anchor} onClose={props.onClose}>
      <div className="menu-body">
        <input
          data-autofocus
          className="field"
          aria-label={t("serial.prefix")}
          placeholder={t("serial.prefix")}
          {...PLAIN_TYPING}
          value={props.field.prefix ?? ""}
          onChange={(event) => change({ prefix: event.target.value }, `prefix:${props.field.id}`)}
          onKeyDown={(event) => event.key === "Enter" && props.onClose()}
        />
      </div>
    </Popover>
  );
}

function RollupSetup(props: Props) {
  const t = useTranslate();
  const { space, language } = useDatabase();
  const change = useChange(props);
  const { database, field } = props;
  const relations = readFields(database.fields).filter(({ type }) => type === "relation");
  const through = relations.find(({ id }) => id === field.relation);
  const target = through?.to ? space.page(through.to) : undefined;
  const targets = target ? resolveFields(space, target, language).filter(({ error }) => !error) : [];
  const row = (label: string, value: string, options: { value: string; label: string }[], pick: (value: string) => void, first = false) => (
    <label className="rule">
      <span className="rule-name">{label}</span>
      <select data-autofocus={first ? "" : undefined} className="select small" value={value} onChange={(event) => pick(event.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
  const how = field.how ?? "show";
  return (
    <Popover label={t("rollup.setup")} anchor={props.anchor} onClose={props.onClose}>
      <div className="rules narrow">
        {row(t("rollup.relation"), field.relation ?? "", relations.map(({ id, name }) => ({ value: id, label: name })), (relation) => change({ relation, target: undefined }), true)}
        {row(t("rollup.how"), how, ROLLUPS.map((each) => ({ value: each, label: t(`rollup.${each}`) })), (each) => change({ how: each as RollupHow }))}
        {how !== "count" &&
          row(
            t("rollup.target"),
            field.target ?? TITLE,
            [{ value: TITLE, label: t("field.title") }, ...targets.map(({ id, name }) => ({ value: id, label: name }))],
            (id) => change({ target: id === TITLE ? undefined : id }),
          )}
      </div>
    </Popover>
  );
}

function FormulaSetup(props: Props) {
  const t = useTranslate();
  const { space, language } = useDatabase();
  const change = useChange(props);
  const { database, field, onClose } = props;
  const others = resolveFields(space, database, language).filter(({ id }) => id !== field.id);
  const sources = sourcesOf(others);
  const [text, setText] = useState(() => toShown(field.formula ?? "", sources));
  const box = useRef<HTMLTextAreaElement>(null);

  const formula = toStored(text.trim(), sources) || undefined;
  const { version } = space;
  // Kaydedilmeden önce ilk satırda denenir.
  const { error, result } = useMemo(() => {
    const shown = tryFormula(space, database, { ...field, formula }, language);
    const row = rowsOf(space, database.id)[0];
    return { error: shown.error, result: row ? textOf(row, shown, language) : "" };
  }, [space, version, database, field, formula, language]);
  const insert = (piece: string, back = 0) => {
    const area = box.current!;
    area.focus();
    // Yazma geçmişi korunur; ⌘Z eklenen parçayı geri alır.
    if (!document.execCommand("insertText", false, piece)) area.setRangeText(piece, area.selectionStart, area.selectionEnd, "end");
    area.selectionEnd = area.selectionStart = area.selectionStart - back;
    setText(area.value);
  };
  const save = () => {
    if (error) return;
    change({ formula });
    onClose();
  };
  return (
    <Popover label={t("formula.edit")} anchor={props.anchor} onClose={onClose}>
      <div className="formula">
        <textarea
          ref={box}
          data-autofocus
          rows={3}
          className="field"
          onFocus={({ currentTarget }) => currentTarget.setSelectionRange(text.length, text.length)}
          aria-label={t("formula.label")}
          aria-invalid={!!error}
          placeholder={t("formula.placeholder")}
          {...PLAIN_TYPING}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || !mainKey(event)) return;
            event.preventDefault();
            save();
          }}
        />
        <p role="status" className={error ? "late" : "quiet"}>
          {error ? errorText(error, t) : text.trim() ? t("formula.result", { text: result || t("value.empty") }) : " "}
        </p>
        <div className="formula-parts">
          {[{ id: TITLE, name: t("field.title") }, ...others.filter(({ id }) => sources.some((source) => source.id === id))].map(({ id, name }) => (
            <button key={id} type="button" className="chip" onClick={() => insert(/[[\]]/.test(name) ? `prop(${JSON.stringify(name)})` : `[${name}]`)}>
              {name}
            </button>
          ))}
        </div>
        <div className="formula-parts">
          {FUNCTION_NAMES.map((name) => (
            <button key={name} type="button" className="chip plain" onClick={() => insert(`${name}()`, ["now", "today"].includes(name) ? 0 : 1)}>
              {name}
            </button>
          ))}
        </div>
        <button type="button" className="button-main" disabled={!!error} onClick={save}>
          {t("formula.save")}
        </button>
      </div>
    </Popover>
  );
}

/** Yeni satırın dayanabileceği hazır sayfalar. */
export function TemplateMenu({ database, anchor, onPick, onClose }: { database: Page; anchor: Anchor; onPick: (id: string) => void; onClose: () => void }) {
  const t = useTranslate();
  const { space, commands, peek, notify } = useDatabase();
  const templates = space.children(database.id).filter((row) => row.template);
  return (
    <Popover label={t("template.title")} anchor={anchor} onClose={onClose}>
      <div className="menu-body">
        {!templates.length && <p>{t("template.none")}</p>}
        {templates.map(({ id, title }, i) => {
          const name = title || t("page.untitled");
          return (
            <div key={id} className="template-row">
              <button type="button" data-autofocus={i ? undefined : ""} className="menu-row" onClick={() => { onClose(); onPick(id); }}>
                <span className="menu-label">{name}</span>
              </button>
              <button type="button" className="icon-button" aria-label={t("template.edit", { name })} onClick={() => { onClose(); peek(id); }}>
                <PencilSimple />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t("template.remove", { name })}
                onClick={() => notify(t("page.trashed", { title: name }), commands.trashPage(id))}
              >
                <Trash />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          data-autofocus={templates.length ? undefined : ""}
          className="menu-row"
          onClick={() => {
            onClose();
            peek(commands.addTemplate(database.id, t("template.name")), true);
          }}
        >
          <Plus aria-hidden />
          <span className="menu-label">{t("template.add")}</span>
        </button>
      </div>
    </Popover>
  );
}

/** Alanın kendine özgü bir ayar penceresi var mı? */
export const hasSetup = (field: Field) => isComputed(originOf(field)) && originOf(field) !== "relation";
