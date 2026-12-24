import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  EyeSlash,
  Funnel,
  NumberSquareOne,
  Plus,
  Swap,
  Trash,
  X,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Popover } from "../editor/Popover";
import { dayLabel } from "../editor/dates";
import { type Translate, useTranslate } from "../i18n";
import type { Json, Page } from "../store/types";
import { Switch } from "../ui/Controls";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { DatePicker } from "./DatePicker";
import { useDatabase } from "./host";
import {
  type Field,
  FIELD_TYPES,
  type FieldType,
  type Filter,
  hasOptions,
  isDay,
  newId,
  NUMBER_FORMATS,
  readFields,
  TITLE,
  type View,
} from "./model";
import { Chip, FieldIcon } from "./parts";
import { needsValue, OPERATORS } from "./query";
import { editNumber, formatNumber, parseNumber } from "./values";

export const anchorOf = (element: Element, gap = 4): Anchor => {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.bottom + gap };
};

export const newField = (type: FieldType, t: Translate): Field => ({
  id: newId(),
  name: t(`field.${type}`),
  type,
  ...(type === "status" && { options: statusOptions(t) }),
  ...((type === "select" || type === "multi") && { options: [] }),
});

const statusOptions = (t: Translate): Field["options"] => [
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

export function AddFieldMenu({ database, anchor, onAdded, onClose }: { database: string; anchor: Anchor; onAdded?: (id: string) => void; onClose: () => void }) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const items = FIELD_TYPES.map((type): MenuItem => ({
    id: type,
    icon: <FieldIcon type={type} />,
    label: t(`field.${type}`),
    run: () => {
      const field = newField(type, t);
      commands.setFields(database, (fields) => [...fields, { ...field, name: unique(field.name, fields) }]);
      onAdded?.(field.id);
    },
  }));
  return <Menu label={t("field.add")} items={items} anchor={anchor} searchable onClose={onClose} />;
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
  const { commands, language, notify } = useDatabase();
  const [part, setPart] = useState<"type" | "format">();
  const { id } = database;
  const fields = readFields(database.fields);
  const key = field?.id ?? TITLE;
  const at = fields.findIndex((other) => other.id === key);
  const change = (next: Partial<Field>, merge?: string) =>
    commands.setFields(id, (all) => all.map((other) => (other.id === key ? { ...other, ...next } : other)), merge);

  if (part === "type" && field) {
    const items = FIELD_TYPES.map((type): MenuItem => ({
      id: type,
      icon: <FieldIcon type={type} />,
      label: t(`field.${type}`),
      checked: type === field.type,
      run: () => {
        const { lost, revert } = commands.changeType(id, field.id, type, language);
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
        {field && row("type", <Swap />, `${t("field.type")}: ${t(typeLabel(field.type))}`, () => setPart("type"), { stay: true })}
        {field?.type === "number" &&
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
              const revert = commands.setFields(id, (all) => all.filter((other) => other.id !== key));
              notify(t("field.removed", { name: field.name }), revert);
            },
            { danger: true },
          )}
      </div>
    </Popover>
  );
}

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

function FilterValue({ filter, field, onChange }: { filter: Filter; field?: Field; onChange: (value: Json) => void }) {
  const t = useTranslate();
  const { language } = useDatabase();
  const [anchor, setAnchor] = useState<Anchor>();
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
  if (field && hasOptions(field)) {
    const chosen = [value ?? []].flat() as string[];
    return (
      <span className="filter-options" role="group" aria-label={t("filter.value")}>
        {field.options!.map((option) => {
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
        {!field.options!.length && t("option.none")}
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
export function ViewPanel({ database, view, fields, anchor, onClose }: PanelProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const ids = useId();
  const [menu, setMenu] = useState<{ anchor: Anchor; field?: string }>();
  const field = menu?.field && fields.find(({ id }) => id === menu.field);
  const grounds = groundsOf(view.type, fields);
  return (
    <Popover label={t("view.settings")} anchor={anchor} onClose={onClose}>
      <div className="rules">
        {grounds && grounds.length > 0 && (
          <div className="rule">
            <span className="rule-name">{t(view.type === "board" ? "view.byColumn" : "view.byDay")}</span>
            <Choice
              label={t(view.type === "board" ? "view.byColumn" : "view.byDay")}
              value={groundOf(view, fields)?.id ?? ""}
              options={grounds.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(by) => commands.setView(database.id, view.id, { by })}
            />
          </div>
        )}
        <p>{t("view.fields")}</p>
        {fields.map(({ id, name, type }, i) => (
          <div key={id} className="rule">
            <button type="button" className="menu-row" id={`${ids}-${id}`} data-autofocus={i ? undefined : ""} onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget), field: id })}>
              <FieldIcon type={type} />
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
      </div>
      {field && <FieldMenu database={database} field={field} anchor={menu!.anchor} onClose={() => setMenu(undefined)} />}
      {menu && !menu.field && <AddFieldMenu database={database.id} anchor={menu.anchor} onClose={() => setMenu(undefined)} />}
    </Popover>
  );
}

/** Panoyu ya da takvimi kurabilecek alanlar; öbür görünümlerde gerekmez. */
export function groundsOf(type: string, fields: Field[]): Field[] | undefined {
  if (type === "board") return fields.filter((field) => field.type === "status" || field.type === "select");
  if (type === "calendar") return fields.filter((field) => field.type === "date");
  return undefined;
}
export const groundOf = (view: View, fields: Field[]) => {
  const grounds = groundsOf(view.type, fields);
  return grounds?.find(({ id }) => id === view.by) ?? grounds?.[0];
};
