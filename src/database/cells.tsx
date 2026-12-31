import { ArrowLeft, ArrowsClockwise, Bell, File as FileGlyph, PencilSimple, Plus, Star, Trash, X } from "@phosphor-icons/react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { type Translate, useTranslate } from "../i18n";
import { Picture } from "../ui/Picture";
import type { Page } from "../store/types";
import { Colors } from "../ui/Colors";
import { Switch } from "../ui/Controls";
import { chooseFiles } from "../ui/files";
import { Popover } from "../editor/Popover";
import { type Anchor, fold } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { DatePicker } from "./DatePicker";
import { useTyping } from "../ui/typing";
import { useDatabase } from "./host";
import { type DateValue, type Field, type FieldError, type FileValue, isLate, isMulti, newOption, optionOf, type Option, type Value, valueOf } from "./model";
import { Chip, originOf } from "./parts";
import { dateLabel, editNumber, formatNumber, momentId, parseNumber, timeLabel } from "./values";

const PICTURE = /\.(png|jpe?g|gif|webp|heic|avif)$/i;
export const isTyped = ({ type, compute }: Field) => !compute && ["text", "number", "url", "email", "phone"].includes(type);
/** Elle yazılamayan alan. İlişkinin değeri hesaplansa da seçilebilir. */
export const isFixed = (field: Field) => field.type === "created" || field.type === "edited" || !!field.error || (!!field.compute && originOf(field) !== "relation");

const linkOf = (type: string, text: string) => {
  if (type === "email") return `mailto:${text}`;
  if (type === "phone") return `tel:${text.replace(/[^\d+*#]/g, "")}`;
  return /^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`;
};

/** Formülün ya da ilişkinin neden hesaplanamadığı. */
export const errorText = ({ problem, part }: FieldError, t: Translate) => t(`formula.${problem}`, { part });

interface ViewProps {
  row: Page;
  field: Field;
  fields: Field[];
  /** Verilirse yıldız ve onay kutusu yerinde değiştirilebilir. */
  onChange?: (value: Value | undefined) => void;
}

/** Değerin okunan hâli. */
export function ValueView({ row, field, fields, onChange }: ViewProps) {
  const t = useTranslate();
  const { language, openLink, peek } = useDatabase();
  if (field.error) return <span className="late" title={errorText(field.error, t)}>{t("value.wrong")}</span>;
  if (isFixed(field)) onChange = undefined;
  const value = valueOf(row, field);
  if (field.type === "check") {
    return (
      <input
        type="checkbox"
        className="tick"
        tabIndex={-1}
        aria-label={field.name}
        checked={value === true}
        disabled={!onChange}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => onChange?.(event.target.checked)}
      />
    );
  }
  if (field.type === "number" && field.format === "stars" && (value !== undefined || onChange)) {
    const stars = Math.round((value as number) ?? 0);
    return (
      <span className="stars" role={onChange ? undefined : "img"} aria-label={t("value.stars", { count: String(stars) })}>
        {[1, 2, 3, 4, 5].map((at) =>
          onChange ? (
            <button
              key={at}
              type="button"
              tabIndex={-1}
              aria-label={t("value.stars", { count: String(at) })}
              onClick={(event) => {
                event.stopPropagation();
                onChange(at === stars ? undefined : at);
              }}
            >
              <Star weight={at <= stars ? "fill" : "regular"} />
            </button>
          ) : (
            <Star key={at} weight={at <= stars ? "fill" : "regular"} />
          ),
        )}
      </span>
    );
  }
  if (value === undefined) return null;
  switch (field.type) {
    case "number": {
      const number = value as number;
      if (field.format !== "bar") return <span className="number">{formatNumber(number, language, field.format)}</span>;
      return (
        <span className="bar">
          <i style={{ "--full": `${Math.max(0, Math.min(100, number))}%` } as React.CSSProperties} />
          {formatNumber(number, language)}
        </span>
      );
    }
    case "select":
    case "status":
      return <Chip option={optionOf(field, value)!} dot={field.type === "status"} />;
    case "relation":
      return (
        <span className="chips">
          {(value as string[]).map((id) => (
            <button
              key={id}
              type="button"
              tabIndex={-1}
              className="chip"
              onClick={(event) => {
                event.stopPropagation();
                peek(id);
              }}
            >
              {optionOf(field, id)!.name || t("page.untitled")}
            </button>
          ))}
        </span>
      );
    case "multi":
    case "person":
      return (
        <span className="chips">
          {(value as string[]).map((id) => (
            <Chip key={id} option={optionOf(field, id)!} person={field.type === "person"} />
          ))}
        </span>
      );
    case "date": {
      const late = isLate(row, field, fields, momentId(Date.now()));
      return (
        <time className={late ? "late" : undefined} title={late ? t("value.late") : undefined}>
          {dateLabel(value as DateValue, language)}
          {(value as DateValue).remind !== undefined && <Bell role="img" aria-label={t("value.reminds")} />}
          {(value as DateValue).repeat && <ArrowsClockwise role="img" aria-label={t("value.repeats")} />}
          {late && <span className="unseen"> ({t("value.late")})</span>}
        </time>
      );
    }
    case "created":
    case "edited": {
      const [day, clock] = momentId(value as number).split("T");
      return <time>{`${dateLabel({ start: day! }, language)} ${timeLabel(clock!, language)}`}</time>;
    }
    case "files":
      return (
        <span className="chips">
          {(value as FileValue[]).map(({ file, name }) =>
            PICTURE.test(name) ? (
              <Picture key={file} file={file} alt={name} loading="lazy" />
            ) : (
              <span key={file} className="chip">
                <FileGlyph aria-hidden />
                {name}
              </span>
            ),
          )}
        </span>
      );
    case "url":
    case "email":
    case "phone": {
      const text = value as string;
      return (
        <a
          role="link"
          tabIndex={-1}
          draggable={false}
          title={text}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            openLink(linkOf(field.type, text));
          }}
        >
          {field.type === "url" ? text.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : text}
        </a>
      );
    }
    default:
      return <span className="written">{value as string}</span>;
  }
}

interface TextProps {
  label: string;
  value: string;
  placeholder?: string;
  /** Yazılan ilk harfle açıldıysa o harf; eski yazının yerine geçer. */
  typed?: string;
  numeric?: boolean;
  onSave: (text: string) => void;
  /** Düzenleme bitti. `move`: Enter ile alta, Tab ile yana geçilir. */
  onDone: (move?: "down" | "right" | "left") => void;
}

/** Hücrenin içinde açılan yazı kutusu. Esc vazgeçer; başka yere geçince kaydeder. */
export function TextBox({ label, value, placeholder, typed, numeric, onSave, onDone }: TextProps) {
  const over = useRef(false);
  const finish = (field: HTMLInputElement, keep: boolean, move?: "down" | "right" | "left") => {
    if (over.current) return;
    over.current = true;
    if (keep && field.value !== value) onSave(field.value);
    onDone(move);
  };
  const box = useRef<HTMLInputElement>(null);
  /** Kabul edilmeyen yazı yeniden denenip uyarı yinelenmesin. */
  const tried = useRef<string>(undefined);
  useTyping(() => {
    const text = box.current!.value;
    if (over.current || text === value || text === tried.current) return;
    tried.current = text;
    onSave(text);
  });
  return (
    <input
      ref={box}
      autoFocus
      className="cell-input"
      aria-label={label}
      placeholder={placeholder}
      defaultValue={typed ?? value}
      inputMode={numeric ? "decimal" : undefined}
      {...PLAIN_TYPING}
      onFocus={(event) => typed === undefined && event.target.select()}
      onBlur={(event) => finish(event.target, true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const { key, shiftKey, currentTarget } = event;
        if (key === "Escape") finish(currentTarget, false);
        else if (key === "Enter") finish(currentTarget, true, "down");
        else if (key === "Tab") finish(currentTarget, true, shiftKey ? "left" : "right");
        else return;
        event.preventDefault();
      }}
    />
  );
}

/** Yazılan alanlar için kutunun ilk hâli ve kaydı. */
function useTyped(row: Page, field: Field) {
  const { commands, language, notify } = useDatabase();
  const t = useTranslate();
  const value = valueOf(row, field);
  const numeric = field.type === "number";
  return {
    value: value === undefined ? "" : numeric ? editNumber(value as number, language) : (value as string),
    numeric,
    save: (text: string) => {
      const clean = text.trim();
      const next = numeric ? parseNumber(clean, language) : clean || undefined;
      if (numeric && clean && next === undefined) return notify(t("value.notNumber", { text: clean }));
      if (next !== value) commands.setValue(row.id, field.id, next);
    },
  };
}

const MOST = 60;

interface PickerProps {
  database: string;
  field: Field;
  chosen: string[];
  /** Seçilince kapanır; çoklu seçimde açık kalır. */
  onPick: (ids: string[]) => void;
  onClose: () => void;
}

/** Seçenek bulma, ekleme ve düzenleme. */
export function OptionPicker({ database, field, chosen, onPick, onClose }: PickerProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const [editing, setEditing] = useState<string>();
  const list = useId();
  const linked = field.type === "relation";
  const options = field.options ?? [];
  const wanted = fold(query.trim());
  // Bağlı satırlar başta durur; binlerce satırın yalnız ilkleri çizilir.
  const matching = options.filter(({ name }) => fold(name).includes(wanted));
  const found = linked ? [...matching.filter(({ id }) => chosen.includes(id)), ...matching.filter(({ id }) => !chosen.includes(id))].slice(0, MOST) : matching;
  const canAdd = !!wanted && !options.some(({ name }) => fold(name) === wanted);
  const count = found.length + (canAdd ? 1 : 0);
  const multi = isMulti(field);

  const change = (next: (options: Option[]) => Option[], key?: string) =>
    commands.setFields(database, (fields) => fields.map((each) => (each.id === field.id ? { ...each, options: next(each.options ?? []) } : each)), key);
  const pick = (id: string) => {
    if (multi) {
      onPick(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);
      setQuery("");
      setAt(0);
      return;
    }
    onClose();
    onPick(chosen[0] === id ? [] : [id]);
  };
  const choose = (index: number) => {
    const option = found[index];
    if (option) return pick(option.id);
    if (!canAdd) return;
    if (linked) return pick(commands.addRow(field.to!, { title: query.trim() }));
    const added = newOption(query.trim(), options);
    change((all) => [...all, added]);
    pick(added.id);
  };
  const edited = options.find(({ id }) => id === editing);
  if (edited) {
    const set = (part: Partial<Option>, key?: string) =>
      change((all) => all.map((option) => (option.id === edited.id ? { ...option, ...part } : option)), key);
    return (
      <div className="picker">
        <div className="picker-head">
          <button type="button" className="icon-button" aria-label={t("value.back")} onClick={() => setEditing(undefined)}>
            <ArrowLeft />
          </button>
          <input
            autoFocus
            className="field"
            aria-label={t("option.name")}
            {...PLAIN_TYPING}
            value={edited.name}
            onChange={(event) => set({ name: event.target.value }, `option:${edited.id}`)}
            onKeyDown={(event) => event.key === "Enter" && setEditing(undefined)}
          />
        </div>
        <Colors label={t("option.color")} value={edited.color} onPick={(color) => set({ color })} />
        {field.type === "status" && (
          <div className="picker-switch">
            <span id={`${list}-done`}>{t("option.done")}</span>
            <Switch labelId={`${list}-done`} on={!!edited.done} onChange={(on) => set({ done: on || undefined })} />
          </div>
        )}
        <button
          type="button"
          className="menu-row danger"
          onClick={() => {
            change((all) => all.filter(({ id }) => id !== edited.id));
            setEditing(undefined);
          }}
        >
          <Trash aria-hidden />
          {t("option.remove")}
        </button>
      </div>
    );
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") choose(at);
    else if (event.key === "ArrowDown") setAt((at + 1) % Math.max(1, count));
    else if (event.key === "ArrowUp") setAt((at - 1 + count) % Math.max(1, count));
    else if (event.key === "Backspace" && !query && multi && chosen.length) onPick(chosen.slice(0, -1));
    else return;
    event.preventDefault();
  };
  return (
    <div className="picker">
      <input
        data-autofocus
        className="field"
        role="combobox"
        aria-label={t(linked ? "relation.find" : "option.find")}
        aria-expanded
        aria-controls={list}
        aria-activedescendant={count ? `${list}-${at}` : undefined}
        placeholder={t(linked ? "relation.find" : "option.find")}
        {...PLAIN_TYPING}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div id={list} role="listbox" aria-multiselectable={multi} aria-label={field.name} className="picker-list">
        {found.map((option, i) => (
          <div
            key={option.id}
            id={`${list}-${i}`}
            role="option"
            aria-selected={chosen.includes(option.id)}
            data-now={i === at ? "" : undefined}
            className="menu-row"
            onPointerMove={() => i !== at && setAt(i)}
            onClick={() => pick(option.id)}
          >
            <span className="menu-label">
              {linked ? option.name || t("page.untitled") : <Chip option={option} dot={field.type === "status"} person={field.type === "person"} />}
            </span>
            {chosen.includes(option.id) && <X aria-hidden />}
            {!linked && (
              <button
                type="button"
                tabIndex={-1}
                className="option-edit"
                aria-label={t("option.edit", { name: option.name })}
                onClick={(event) => {
                  event.stopPropagation();
                  setEditing(option.id);
                }}
              >
                <PencilSimple />
              </button>
            )}
          </div>
        ))}
        {canAdd && (
          <div
            id={`${list}-${found.length}`}
            role="option"
            aria-selected={false}
            data-now={at === found.length ? "" : undefined}
            className="menu-row"
            onPointerMove={() => setAt(found.length)}
            onClick={() => choose(found.length)}
          >
            <Plus aria-hidden />
            <span className="menu-label">{t("option.add", { name: query.trim() })}</span>
          </div>
        )}
      </div>
      {count === 0 && <p role="status">{t("option.none")}</p>}
    </div>
  );
}

function FilesEditor({ value, onChange }: { value: FileValue[]; onChange: (files: FileValue[]) => void }) {
  const t = useTranslate();
  const { addFiles, openFile } = useDatabase();
  const latest = useRef(value);
  latest.current = value;
  return (
    <div className="picker">
      <div className="picker-list">
        {value.map(({ file, name }, i) => (
          <div key={`${file}-${i}`} className="menu-row">
            <FileGlyph aria-hidden />
            <button type="button" className="menu-label link" onClick={() => openFile(file, name)}>
              {name}
            </button>
            <button
              type="button"
              className="option-edit"
              aria-label={t("value.removeFile", { name })}
              onClick={() => onChange(value.filter((_, other) => other !== i))}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        data-autofocus
        className="menu-row"
        onClick={() =>
          void chooseFiles("")
            .then(addFiles)
            .then((added) => added.length && onChange([...latest.current, ...added]))
        }
      >
        <Plus aria-hidden />
        {t("value.addFile")}
      </button>
    </div>
  );
}

interface EditorProps {
  database: string;
  field: Field;
  value: Value | undefined;
  onChange: (value: Value | undefined) => void;
  /** Kaydı olan satırda; formda satır daha yoktur. */
  row?: string;
  onClose: () => void;
}

/** Seçim, tarih ve dosya alanlarının açılan kutusunun içi. */
export function ValueEditor({ database, field, value, onChange: set, row, onClose }: EditorProps) {
  const { language, toCalendar } = useDatabase();
  if (field.type === "date") return <DatePicker repeats value={value as DateValue | undefined} language={language} onChange={set} onCalendar={row === undefined ? undefined : () => toCalendar(row, field.id)} />;
  if (field.type === "files") {
    return <FilesEditor value={(value as FileValue[] | undefined) ?? []} onChange={(files) => set(files.length ? files : undefined)} />;
  }
  return (
    <OptionPicker
      database={database}
      field={field}
      chosen={[value ?? []].flat() as string[]}
      onPick={(ids) => set(isMulti(field) ? (ids.length ? ids : undefined) : ids[0])}
      onClose={onClose}
    />
  );
}

export function TypedCell({ row, field, typed, onDone }: { row: Page; field: Field; typed?: string; onDone: (move?: "down" | "right" | "left") => void }) {
  const { value, numeric, save } = useTyped(row, field);
  return <TextBox label={field.name} value={value} typed={typed} numeric={numeric} onSave={save} onDone={onDone} />;
}

/** Seçim, tarih ve dosya hücrelerinin altında açılan kutu. */
export function ValuePopover({ row, field, anchor, onClose }: { row: Page; field: Field; anchor: Anchor; onClose: () => void }) {
  const { commands } = useDatabase();
  return (
    <Popover label={field.name} anchor={anchor} onClose={onClose}>
      <div className="menu-body">
        <ValueEditor
          database={row.parent!}
          field={field}
          value={valueOf(row, field)}
          onChange={(value) => commands.setValue(row.id, field.id, value)}
          row={row.id}
          onClose={onClose}
        />
      </div>
    </Popover>
  );
}
