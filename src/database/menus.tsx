import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  EyeSlash,
  Funnel,
  NumberSquareOne,
  Plant,
  Plus,
  DownloadSimple,
  MicrosoftExcelLogo,
  Swap,
  UploadSimple,
  Trash,
  Wrench,
  X,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Popover } from "../editor/Popover";
import { dayLabel } from "../editor/dates";
import { type Translate, useTranslate } from "../i18n";
import type { Json, Page } from "../store/types";
import { Switch } from "../ui/Controls";
import { type Anchor, fold, Menu, type MenuItem } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { DatePicker } from "./DatePicker";
import { useDatabase } from "./host";
import { canFill } from "./fill";
import {
  CHARTS,
  DATABASE,
  MEASURES,
  type Field,
  FIELD_TYPES,
  type FieldType,
  type Filter,
  isDay,
  newId,
  NUMBER_FORMATS,
  type Option,
  readFields,
  TITLE,
  type View,
} from "./model";
import { Chip, FieldIcon, originOf } from "./parts";
import { AiSetup, FieldSetup, hasSetup } from "./setup";
import { isComputed } from "./compute";
import { PageIcon } from "../ui/PageIcon";
import { canGroup, needsValue, OPERATORS } from "./query";
import { editNumber, formatNumber, parseNumber } from "./values";
import { abilities } from "../shell/abilities";

export const anchorOf = (element: Element, gap = 4): Anchor => {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.bottom + gap };
};

export const newField = (type: FieldType, t: Translate, more: Partial<Field> = {}): Field => ({
  id: newId(),
  name: t(`field.${type}`),
  type,
  ...(type === "status" && { options: statusOptions(t) }),
  ...((type === "select" || type === "multi" || type === "person") && { options: [] }),
  ...more,
});

export const statusOptions = (t: Translate): Option[] => [
  { id: newId(), name: t("status.todo"), color: "gray" },
  { id: newId(), name: t("status.doing"), color: "blue" },
  { id: newId(), name: t("status.done"), color: "green", done: true },
];

/** Aynı adda iki alan olmasın: "Metin", "Metin 2". */
function unique(name: string, fields: Field[]) {
  const names = new Set(fields.map((field) => field.name));
  let next = name;
  for (let i = 2; names.has(next); i++) next = `${name} ${i}`;
  return next;
}

/** Menülerde seçilebilen türler. */
const OFFERED = FIELD_TYPES.filter((type) => type !== "files" || abilities.files);
/** Asistanın sütununa istekten verilen adın uzunluğu. */
const MOST_NAME = 40;

export function AddFieldMenu({ database, anchor, onAdded, onClose }: { database: string; anchor: Anchor; onAdded?: (id: string) => void; onClose: () => void }) {
  const t = useTranslate();
  const { space, commands, notify, filler } = useDatabase();
  const [part, setPart] = useState<"relation" | "ai" | { setup: string }>();
  const page = space.page(database)!;
  const fields = readFields(page.fields);
  const add = (type: FieldType, more?: Partial<Field>) => {
    const field = newField(type, t, more);
    commands.addField(database, { ...field, name: unique(field.name, fields) });
    onAdded?.(field.id);
    return field.id;
  };
  /** Menü seçimden hemen önce kapanır; ayarı olan türlerde yerine ayar penceresi gelir. */
  const next = useRef(false);
  const closeLater = () => queueMicrotask(() => (next.current ? (next.current = false) : onClose()));
  const pick = (type: FieldType) => {
    if (type === "relation") {
      next.current = true;
      setPart("relation");
    } else if (type === "rollup") {
      const through = fields.find((field) => field.type === "relation");
      if (!through) return notify(t("rollup.needsRelation"));
      next.current = true;
      setPart({ setup: add(type, { relation: through.id, how: "show" }) });
    } else if (type === "formula") {
      next.current = true;
      setPart({ setup: add(type) });
    } else add(type);
  };
  if (part === "relation") {
    const items = space
      .livePages()
      .filter(({ kind }) => kind === DATABASE)
      .map(
        ({ id, title, icon }): MenuItem => ({
          id,
          icon: <PageIcon value={icon} />,
          label: title || t("page.untitled"),
          run: () => add("relation", { to: id, ...(id !== database && title && { name: title }) }),
        }),
      );
    return <Menu key="relation" label={t("relation.pick")} items={items} anchor={anchor} footer={t("relation.pick")} searchable onClose={onClose} />;
  }
  if (part === "ai" && filler) {
    return (
      <AiSetup
        anchor={anchor}
        onSave={(ai) => {
          const made = add("text", { ai, name: ai.length > MOST_NAME ? `${ai.slice(0, MOST_NAME).trimEnd()}…` : ai });
          void filler.fill(database, made, filler.blanks(database, made));
        }}
        onClose={onClose}
      />
    );
  }
  const made = typeof part === "object" && fields.find(({ id }) => id === part.setup);
  if (made) return <FieldSetup database={page} field={made} anchor={anchor} onClose={onClose} />;
  const items: MenuItem[] = OFFERED.map((type) => ({ id: type, icon: <FieldIcon type={type} />, label: t(`field.${type}`), run: () => pick(type) }));
  if (filler) {
    items.push("-", {
      id: "ai",
      icon: <Plant />,
      label: t("ai.field"),
      run: () => {
        next.current = true;
        setPart("ai");
      },
    });
  }
  return <Menu label={t("field.add")} items={items} anchor={anchor} searchable onClose={closeLater} />;
}

interface FieldMenuProps {
  database: Page;
  /** Boşsa satırın adı sütunudur. */
  field?: Field;
  view?: View;
  anchor: Anchor;
  onFilter?: (field: string) => void;
  onClose: () => void;
}

/** Sütun başlığının menüsü. */
export function FieldMenu({ database, field, view, anchor, onFilter, onClose }: FieldMenuProps) {
  const t = useTranslate();
  const { space, commands, language, notify, filler } = useDatabase();
  const [part, setPart] = useState<"type" | "format" | "setup" | "ai">();
  const { id } = database;
  const fields = readFields(database.fields);
  const key = field?.id ?? TITLE;
  const at = fields.findIndex((other) => other.id === key);
  const change = (next: Partial<Field>, merge?: string) =>
    commands.setFields(id, (all) => all.map((other) => (other.id === key ? { ...other, ...next } : other)), merge);

  const raw = fields.find((other) => other.id === key);
  if (part === "ai" && raw && filler) {
    return (
      <AiSetup
        anchor={anchor}
        value={raw.ai}
        onSave={(ai) => {
          change({ ai });
          void filler.fill(id, key, filler.blanks(id, key));
        }}
        onClose={onClose}
      />
    );
  }
  if (part === "setup" && raw) return <FieldSetup database={database} field={raw} anchor={anchor} onClose={onClose} />;
  if (part === "type" && field) {
    // Başka satırlara bakan türler değer çevirerek kurulamaz; "Alan ekle" ile açılır.
    const items = OFFERED.filter((type) => !isComputed(type)).map((type): MenuItem => ({
      id: type,
      icon: <FieldIcon type={type} />,
      label: t(`field.${type}`),
      checked: type === field.type,
      run: () => {
        const { lost, revert } = commands.changeType(id, field.id, type, language, statusOptions(t));
        if (lost) notify(t("field.lost", { count: String(lost) }), revert);
      },
    }));
    return <Menu key="type" label={t("field.type")} items={items} anchor={anchor} onClose={onClose} />;
  }
  if (part === "format" && field) {
    const items = NUMBER_FORMATS.map((format): MenuItem => ({
      id: format,
      label: t(`number.${format}`),
      detail: format === "bar" || format === "stars" ? undefined : formatNumber(1234.5, language, format),
      checked: format === (field.format ?? "plain"),
      run: () => change({ format }),
    }));
    return <Menu key="format" label={t("field.format")} items={items} anchor={anchor} onClose={onClose} />;
  }
  const row = (name: string, icon: ReactNode, label: string, run: () => void, options: { stay?: boolean; danger?: boolean } = {}) => (
    <button
      key={name}
      type="button"
      className={options.danger ? "menu-row danger" : "menu-row"}
      onClick={() => {
        if (!options.stay) onClose();
        run();
      }}
    >
      {icon}
      <span className="menu-label">{label}</span>
    </button>
  );
  const sort = (desc: boolean) => () =>
    commands.setView(id, view!.id, { sorts: [{ field: key, ...(desc && { desc }) }, ...view!.sorts.filter((old) => old.field !== key)] });
  const move = (by: number) => () =>
    commands.setFields(id, (all) => {
      const next = all.filter((other) => other.id !== key);
      next.splice(at + by, 0, all[at]!);
      return next;
    });
  return (
    <Popover label={field?.name ?? t("field.title")} anchor={anchor} onClose={onClose}>
      <div className="menu-body">
        {field && (
          <input
            data-autofocus
            className="field"
            aria-label={t("field.name")}
            {...PLAIN_TYPING}
            value={field.name}
            onChange={(event) => change({ name: event.target.value }, `field:${key}`)}
            onKeyDown={(event) => event.key === "Enter" && onClose()}
          />
        )}
        {field && row("type", <Swap />, `${t("field.type")}: ${t(typeLabel(originOf(field)))}`, () => setPart("type"), { stay: true })}
        {raw && hasSetup(raw) && row("setup", <Wrench />, t(setupLabel(raw.type)), () => setPart("setup"), { stay: true })}
        {raw && canFill(raw) && filler && !raw.ai && row("ai", <Plant />, t("ai.start"), () => setPart("ai"), { stay: true })}
        {raw && canFill(raw) && filler && raw.ai && (
          <>
            {filler.progress(key)
              ? row("aiStop", <Plant />, t("ai.stop"), () => filler.stop(key))
              : row("aiFill", <Plant />, t("ai.fill"), () => void filler.fill(id, key, filler.blanks(id, key)))}
            {!filler.progress(key) && row("aiEvery", <Plant />, t("ai.every"), () => void filler.fill(id, key, filler.every(id, key)))}
            {row("aiChange", <Wrench />, t("ai.change"), () => setPart("ai"), { stay: true })}
            <label className="menu-row">
              <Plus aria-hidden />
              <span className="menu-label" id={`${key}-new`}>
                {t("ai.new")}
              </span>
              <Switch labelId={`${key}-new`} on={!!raw.aiSince} onChange={(on) => change({ aiSince: on ? Date.now() : undefined })} />
            </label>
            {row("aiEnd", <X />, t("ai.end"), () => {
              filler.stop(key);
              change({ ai: undefined, aiSince: undefined });
            })}
          </>
        )}
        {raw?.type === "relation" && <p>{t("relation.to", { name: space.page(raw.to ?? "")?.title || t("page.untitled") })}</p>}
        {field?.type === "number" && field.origin !== "serial" &&
          row("format", <NumberSquareOne />, `${t("field.format")}: ${t(`number.${field.format ?? "plain"}`)}`, () => setPart("format"), { stay: true })}
        {view && row("up", <ArrowUp />, t("sort.up"), sort(false))}
        {view && row("down", <ArrowDown />, t("sort.down"), sort(true))}
        {view && onFilter && row("filter", <Funnel />, t("filter.byThis"), () => onFilter(key))}
        {field && at > 0 && row("left", <ArrowLeft />, t("field.left"), move(-1))}
        {field && at < fields.length - 1 && row("right", <ArrowRight />, t("field.right"), move(1))}
        {field &&
          view &&
          row("hide", <EyeSlash />, t("field.hide"), () => commands.setView(id, view.id, { hidden: [...view.hidden, key] }))}
        {field &&
          row(
            "remove",
            <Trash />,
            t("field.remove"),
            () => {
              const revert = commands.removeField(id, key);
              notify(t("field.removed", { name: field.name }), revert);
            },
            { danger: true },
          )}
      </div>
    </Popover>
  );
}

const setupLabel = (type: string) => (type === "formula" ? "formula.edit" : type === "rollup" ? "rollup.setup" : "serial.setup");
export const typeLabel = (type: string) => (FIELD_TYPES.includes(type as FieldType) ? `field.${type as FieldType}` : "field.unknown") as `field.${FieldType}`;

function Choice<T extends string>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <select className="select small" aria-label={props.label} value={props.value} onChange={(event) => props.onChange(event.target.value as T)}>
      {props.options.map(({ value, label }) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

interface PanelProps {
  database: Page;
  view: View;
  fields: Field[];
  anchor: Anchor;
  onClose: () => void;
}

const fieldChoices = (fields: Field[], t: Translate) => [
  { value: TITLE, label: t("field.title") },
  ...fields.filter(({ type }) => OPERATORS[type]).map(({ id, name }) => ({ value: id, label: name })),
];
const typeOf = (id: string, fields: Field[]) => (id === TITLE ? TITLE : fields.find((field) => field.id === id)?.type);
export const newFilter = (field: string, fields: Field[]): Filter => {
  const type = typeOf(field, fields)!;
  return { id: newId(), field, op: OPERATORS[type]![0]!, ...(type === "check" && { value: true }) };
};

const MOST_CHOICES = 24;

function FilterValue({ filter, field, onChange }: { filter: Filter; field?: Field; onChange: (value: Json) => void }) {
  const t = useTranslate();
  const { language } = useDatabase();
  const [anchor, setAnchor] = useState<Anchor>();
  const [query, setQuery] = useState("");
  const { value } = filter;
  if (!needsValue(filter.op)) return <span className="filter-value" />;
  if (field?.type === "check") {
    return (
      <Choice
        label={t("filter.value")}
        value={value === true ? "yes" : "no"}
        options={[
          { value: "yes", label: t("filter.checked") },
          { value: "no", label: t("filter.unchecked") },
        ]}
        onChange={(next) => onChange(next === "yes")}
      />
    );
  }
  if (field?.options) {
    const chosen = [value ?? []].flat() as string[];
    // Çok satırlı ilişkide seçilenler ve aranana uyan ilk birkaçı gösterilir.
    const wanted = fold(query.trim());
    const options = field.options.filter(({ id, name }) => chosen.includes(id) || fold(name).includes(wanted)).slice(0, chosen.length + MOST_CHOICES);
    return (
      <span className="filter-options" role="group" aria-label={t("filter.value")}>
        {field.options.length > MOST_CHOICES && (
          <input className="field small" aria-label={t("relation.find")} placeholder={t("relation.find")} {...PLAIN_TYPING} value={query} onChange={(event) => setQuery(event.target.value)} />
        )}
        {options.map((option) => {
          const on = chosen.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? chosen.filter((id) => id !== option.id) : [...chosen, option.id])}
            >
              <Chip option={option} />
            </button>
          );
        })}
        {!options.length && t("option.none")}
      </span>
    );
  }
  if (field && ["date", "created", "edited"].includes(field.type)) {
    return (
      <>
        <button type="button" className="button" onClick={(event) => setAnchor(anchorOf(event.currentTarget))}>
          {isDay(value) ? dayLabel(value, language) : t("filter.pickDay")}
        </button>
        {anchor && (
          <Popover label={t("filter.pickDay")} anchor={anchor} onClose={() => setAnchor(undefined)}>
            <DatePicker
              value={undefined}
              language={language}
              onChange={(next) => {
                setAnchor(undefined);
                onChange(next!.start.slice(0, 10));
              }}
            />
          </Popover>
        )}
      </>
    );
  }
  const numeric = field?.type === "number";
  return (
    <input
      className="field small"
      aria-label={t("filter.value")}
      placeholder={t("filter.value")}
      {...PLAIN_TYPING}
      inputMode={numeric ? "decimal" : undefined}
      defaultValue={typeof value === "number" ? editNumber(value, language) : typeof value === "string" ? value : ""}
      onChange={(event) => onChange(numeric ? (parseNumber(event.target.value, language) ?? null) : event.target.value)}
    />
  );
}

export function FilterPanel({ database, view, fields, anchor, onClose }: PanelProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const add = useRef<HTMLButtonElement>(null);
  const rules = useRef<HTMLDivElement>(null);
  const { filters } = view;
  const count = useRef(filters.length);
  // Yeni süzgecin değeri hemen yazılabilsin.
  useEffect(() => {
    if (filters.length > count.current) {
      const inputs = [...rules.current!.querySelectorAll<HTMLElement>(".rule")].at(-1)!;
      (inputs.querySelector<HTMLElement>("input") ?? inputs.querySelector("select"))?.focus();
    }
    count.current = filters.length;
  }, [filters.length]);
  const set = (next: Filter[], key?: string) => commands.setView(database.id, view.id, { filters: next }, key);
  const change = (id: string, part: Partial<Filter>, key?: string) =>
    set(
      filters.map((filter) => (filter.id === id ? { ...filter, ...part } : filter)),
      key,
    );
  return (
    <Popover label={t("filter.title")} anchor={anchor} onClose={onClose}>
      <div ref={rules} className="rules">
        {filters.length > 1 && (
          <Choice
            label={t("filter.match")}
            value={view.match}
            options={[
              { value: "all", label: t("filter.all") },
              { value: "any", label: t("filter.any") },
            ]}
            onChange={(match) => commands.setView(database.id, view.id, { match })}
          />
        )}
        {filters.map((filter) => {
          const type = typeOf(filter.field, fields);
          return (
            <div key={filter.id} className="rule">
              <Choice
                label={t("filter.field")}
                value={filter.field}
                options={fieldChoices(fields, t)}
                onChange={(field) => change(filter.id, { value: undefined, ...newFilter(field, fields), id: filter.id })}
              />
              {type && OPERATORS[type]!.length > 1 && (
                <Choice
                  label={t("filter.op")}
                  value={filter.op}
                  options={OPERATORS[type]!.map((op) => ({ value: op, label: t(opLabel(op, type)) }))}
                  onChange={(op) => change(filter.id, { op })}
                />
              )}
              <FilterValue
                key={filter.field}
                filter={filter}
                field={fields.find(({ id }) => id === filter.field)}
                onChange={(value) => change(filter.id, { value }, "filter")}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={t("filter.remove")}
                onClick={() => {
                  set(filters.filter(({ id }) => id !== filter.id));
                  add.current?.focus();
                }}
              >
                <X />
              </button>
            </div>
          );
        })}
        {!filters.length && <p>{t("filter.none")}</p>}
        <button ref={add} type="button" data-autofocus className="menu-row" onClick={() => set([...filters, newFilter(TITLE, fields)])}>
          <Plus aria-hidden />
          {t("filter.add")}
        </button>
      </div>
    </Popover>
  );
}

type OpKey = `op.${string}` & Parameters<Translate>[0];
/** "eşit" sayıda "=" diye, tarihte "o gün" diye yazılır. */
export const opLabel = (op: string, type: string): OpKey =>
  (["date", "created", "edited"].includes(type) && op === "is" ? "op.onDay" : type === "number" && ["is", "isNot"].includes(op) ? `op.number.${op}` : `op.${op}`) as OpKey;

export function SortPanel({ database, view, fields, anchor, onClose }: PanelProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const { sorts } = view;
  const set = (next: View["sorts"]) => commands.setView(database.id, view.id, { sorts: next });
  const free = fieldChoices(fields, t).filter(({ value }) => !sorts.some(({ field }) => field === value));
  return (
    <Popover label={t("sort.title")} anchor={anchor} onClose={onClose}>
      <div className="rules">
        {sorts.map((sort, i) => (
          <div key={sort.field} className="rule">
            <Choice
              label={t("filter.field")}
              value={sort.field}
              options={fieldChoices(fields, t).filter(({ value }) => value === sort.field || free.some((other) => other.value === value))}
              onChange={(field) => set(sorts.map((old, at) => (at === i ? { ...old, field } : old)))}
            />
            <Choice
              label={t("sort.direction")}
              value={sort.desc ? "down" : "up"}
              options={[
                { value: "up", label: t("sort.up") },
                { value: "down", label: t("sort.down") },
              ]}
              onChange={(way) => set(sorts.map((old, at) => (at === i ? { field: old.field, ...(way === "down" && { desc: true }) } : old)))}
            />
            <button type="button" className="icon-button" aria-label={t("sort.remove")} onClick={() => set(sorts.filter((_, at) => at !== i))}>
              <X />
            </button>
          </div>
        ))}
        {!sorts.length && <p>{t("sort.none")}</p>}
        {free[0] && (
          <button type="button" data-autofocus className="menu-row" onClick={() => set([...sorts, { field: free[0]!.value }])}>
            <Plus aria-hidden />
            {t("sort.add")}
          </button>
        )}
      </div>
    </Popover>
  );
}

/** Görünümün göreceği alanlar, panonun ve takvimin dayandığı alan. */
export function ViewPanel({ database, view, fields, anchor, onClose, onSheet }: PanelProps & { onSheet: (what: "import" | "csv" | "xlsx") => void }) {
  const t = useTranslate();
  const { commands, calendars } = useDatabase();
  const ids = useId();
  const [menu, setMenu] = useState<{ anchor: Anchor; field?: string }>();
  const field = menu?.field && fields.find(({ id }) => id === menu.field);
  const grounds = groundsOf(view.type, fields);
  const groupChoice = (key: "group" | "split", label: string, taken?: string) => (
    <div className="rule">
      <span className="rule-name">{label}</span>
      <Choice
        label={label}
        value={fields.some((each) => each.id === view[key] && each.id !== taken) ? view[key]! : ""}
        options={[{ value: "", label: t("view.noGroup") }, ...fields.filter((each) => canGroup(each) && each.id !== taken).map(({ id, name }) => ({ value: id, label: name }))]}
        onChange={(id) => commands.setView(database.id, view.id, { [key]: id || undefined, ...(key === "group" && !id && { split: undefined }) })}
      />
    </div>
  );
  return (
    <Popover label={t("view.settings")} anchor={anchor} onClose={onClose}>
      <div className="rules">
        {grounds && grounds.length > 0 && (
          <div className="rule">
            <span className="rule-name">{t(groundLabel(view.type))}</span>
            <Choice
              label={t(groundLabel(view.type))}
              value={groundOf(view, fields)?.id ?? ""}
              options={grounds.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(by) => commands.setView(database.id, view.id, { by })}
            />
          </div>
        )}
        {view.type === "calendar" && calendars.list().length > 0 && (
          <div className="rule">
            <span className="rule-name" id={`${ids}-events`}>
              {t("view.events")}
            </span>
            <Switch labelId={`${ids}-events`} on={view.events !== false} onChange={(on) => commands.setView(database.id, view.id, { events: on ? undefined : false })} />
          </div>
        )}
        {(view.type === "board" || view.type === "gallery") && (
          <div className="rule">
            <span className="rule-name" id={`${ids}-covers`}>
              {t("view.covers")}
            </span>
            <Switch labelId={`${ids}-covers`} on={view.covers !== false} onChange={(on) => commands.setView(database.id, view.id, { covers: on ? undefined : false })} />
          </div>
        )}
        {["table", "list", "gallery"].includes(view.type) && groupChoice("group", t("view.group"))}
        {(view.type === "board" || (view.group && ["table", "list", "gallery"].includes(view.type))) &&
          groupChoice("split", t("view.split"), view.type === "board" ? groundOf(view, fields)?.id : view.group)}
        {view.type === "chart" && <ChartRules database={database} view={view} fields={fields} />}
        {view.type !== "chart" && <p>{t("view.fields")}</p>}
        {(view.type === "chart" ? [] : fields).map(({ id, name, type, origin }, i) => (
          <div key={id} className="rule">
            <button type="button" className="menu-row" id={`${ids}-${id}`} data-autofocus={i ? undefined : ""} onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget), field: id })}>
              <FieldIcon type={origin ?? type} />
              <span className="menu-label">{name || t("page.untitled")}</span>
            </button>
            <Switch
              labelId={`${ids}-${id}`}
              on={!view.hidden.includes(id)}
              onChange={(on) =>
                commands.setView(database.id, view.id, { hidden: on ? view.hidden.filter((other) => other !== id) : [...view.hidden, id] })
              }
            />
          </div>
        ))}
        <button type="button" className="menu-row" onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}>
          <Plus aria-hidden />
          {t("field.add")}
        </button>
        <hr />
        <button type="button" className="menu-row" onClick={() => { onClose(); onSheet("import"); }}>
          <UploadSimple aria-hidden />
          {t("view.import")}
        </button>
        <button type="button" className="menu-row" onClick={() => { onClose(); onSheet("csv"); }}>
          <DownloadSimple aria-hidden />
          {t("view.csv")}
        </button>
        <button type="button" className="menu-row" onClick={() => { onClose(); onSheet("xlsx"); }}>
          <MicrosoftExcelLogo aria-hidden />
          {t("view.xlsx")}
        </button>
      </div>
      {field && <FieldMenu database={database} field={field} anchor={menu!.anchor} onClose={() => setMenu(undefined)} />}
      {menu && !menu.field && <AddFieldMenu database={database.id} anchor={menu.anchor} onClose={() => setMenu(undefined)} />}
    </Popover>
  );
}

const groundLabel = (type: string) => (type === "board" ? "view.byColumn" : type === "chart" ? "chart.by" : "view.byDay");

/** Grafiğin türü ve gösterdiği değer. */
function ChartRules({ database, view, fields }: Pick<PanelProps, "database" | "view" | "fields">) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const set = (next: Partial<View>) => commands.setView(database.id, view.id, next);
  const numbers = fields.filter(({ type }) => type === "number");
  const measure = view.measure ?? "count";
  return (
    <>
      <div className="rule">
        <span className="rule-name">{t("chart.type")}</span>
        <Choice label={t("chart.type")} value={view.chart ?? "bar"} options={CHARTS.map((value) => ({ value, label: t(`chart.${value}`) }))} onChange={(chart) => set({ chart })} />
      </div>
      <div className="rule">
        <span className="rule-name">{t("chart.measure")}</span>
        <Choice label={t("chart.measure")} value={measure} options={MEASURES.map((value) => ({ value, label: t(`chart.${value}`) }))} onChange={(next) => set({ measure: next })} />
      </div>
      {measure !== "count" && !numbers.length && <p>{t("chart.noNumbers")}</p>}
      {measure !== "count" && numbers.length > 0 && (
        <div className="rule">
          <span className="rule-name">{t("chart.of")}</span>
          <Choice
            label={t("chart.of")}
            value={numbers.some(({ id }) => id === view.of) ? view.of! : numbers[0]!.id}
            options={numbers.map(({ id, name }) => ({ value: id, label: name }))}
            onChange={(of) => set({ of })}
          />
        </div>
      )}
    </>
  );
}

/** Panoyu ya da takvimi kurabilecek alanlar; öbür görünümlerde gerekmez. */
export function groundsOf(type: string, fields: Field[]): Field[] | undefined {
  if (type === "board") {
    // Durum ve tek seçim önde durur; alanı seçilmemiş pano onlarla kurulur.
    const first = fields.filter((field) => field.type === "status" || field.type === "select");
    return [...first, ...fields.filter((field) => !field.compute && ["multi", "person", "check"].includes(field.type))];
  }
  if (type === "chart") return fields.filter(canGroup);
  if (type === "calendar" || type === "timeline") return fields.filter(({ type: kind }) => kind === "date" || (type === "calendar" && kind === "created"));
  return undefined;
}
export const groundOf = (view: View, fields: Field[]) => {
  const grounds = groundsOf(view.type, fields);
  return grounds?.find(({ id }) => id === view.by) ?? grounds?.[0];
};
