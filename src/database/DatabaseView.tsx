import "./database.css";
import { ArrowsDownUp, CaretDown, Copy, Funnel, MagnifyingGlass, PencilSimple, Plus, SlidersHorizontal, Trash, X } from "@phosphor-icons/react";
import { type ReactNode, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Popover } from "../editor/Popover";
import { type Translate, useTranslate } from "../i18n";
import { fileName } from "../export/markdown";
import type { Page } from "../store/types";
import { chooseFiles } from "../ui/files";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { CalendarView } from "./Calendar";
import { BoardView, GalleryView, ListView } from "./cards";
import { ChartView } from "./ChartView";
import { resolveFields } from "./compute";
import { FormView } from "./FormView";
import { useDatabase } from "./host";
import { TemplateMenu } from "./setup";
import { parseCsv, readSheet, toCsv, toXlsx } from "./sheet";
import { TimelineView } from "./Timeline";
import { anchorOf, FilterPanel, groundOf, groundsOf, newField, newFilter, opLabel, SortPanel, ViewPanel } from "./menus";
import { type Field, type Filter, newId, newView, optionOf, readFields, readViews, TITLE, type Value, type View, VIEW_TYPES, type ViewType } from "./model";
import { VIEW_ICONS, viewLabel } from "./parts";
import { isComplete, needsValue, selectRows, valuesForNew } from "./query";
import { TableView, type ViewProps } from "./Table";
import { dateLabel, formatNumber } from "./values";

/** Yeni veritabanının alanları ve görünümleri; istenen görünüm başa gelir. */
export function starter(t: Translate, first: ViewType = "table"): { fields: Field[]; views: View[] } {
  const [status, date, tags] = [newField("status", t), newField("date", t), { ...newField("multi", t), name: t("field.tags") }];
  const views = [newView("table"), newView("board", status!.id), newView("calendar", date!.id)];
  return {
    fields: [status!, date!, tags!],
    views: views.sort((a, b) => Number(b.type === first) - Number(a.type === first)),
  };
}

/** Son bakılan görünüm; sayfadan çıkıp dönünce de aynı görünüm açılır. */
const lastView = new Map<string, string>();

const VIEWS: Record<ViewType, (props: ViewProps) => ReactNode> = {
  table: TableView,
  board: BoardView,
  calendar: CalendarView,
  list: ListView,
  gallery: GalleryView,
  timeline: TimelineView,
  chart: ChartView,
  form: FormView,
};

interface Props {
  database: Page;
  /** Sıfırdan farklı her yeni değerde arama kutusu açılır. */
  find?: number;
  /** Aynı veritabanı birkaç sayfada gösteriliyorsa her birinin görünümü ayrı hatırlanır. */
  place?: string;
}

type Panel = { name: "filter" | "sort" | "settings" | "add" | "view" | "rename" | "templates" | "views"; anchor: Anchor };

export function DatabaseView({ database, find = 0, place = database.id }: Props) {
  const t = useTranslate();
  const { space, commands, language, peek, notify, save } = useDatabase();
  const { id } = database;
  const editable = !database.locked;
  const fields = resolveFields(space, database, language);
  const views = readViews(database.views);
  const [chosen, setChosen] = useState(() => lastView.get(place));
  const [search, setSearch] = useState<string>();
  const [panel, setPanel] = useState<Panel>();
  /** Tabloda adı yazılacak yeni satır. */
  const [naming, setNaming] = useState<{ row: string }>();
  const tools = useRef<HTMLDivElement>(null);
  const view = views.find((each) => each.id === chosen) ?? views[0];
  const sought = useDeferredValue(search ?? "");
  const { version } = space;
  const rows = useMemo(
    () => (view ? selectRows(space.children(id), view, { fields, language, now: new Date() }, sought) : []),
    [space, version, id, view, fields, language, sought],
  );
  const shown = useMemo(() => fields.filter((field) => !view?.hidden.includes(field.id)), [fields, view?.hidden]);
  useEffect(() => {
    if (find) setSearch((now) => now ?? "");
  }, [find]);

  const show = (next: string) => {
    lastView.set(place, next);
    setChosen(next);
  };
  const addView = (type: ViewType) => {
    const added = newView(type);
    commands.setViews(id, (all) => [...all, added]);
    show(added.id);
  };
  const viewItems = (doing: (type: ViewType) => void): MenuItem[] =>
    VIEW_TYPES.map((type) => {
      const Drawn = VIEW_ICONS[type];
      return { id: type, icon: <Drawn />, label: t(viewLabel(type)), run: () => doing(type) };
    });
  const add = (values?: Record<string, Value>, template?: string): string => {
    const start = view ? valuesForNew(view, fields) : {};
    return commands.addRow(id, { values: { ...start, ...values }, template });
  };
  const sheet = async (what: "import" | "csv" | "xlsx") => {
    const name = fileName(database.title, t("page.untitled"));
    // Elde ne görünüyorsa o verilir: süzgeç, sıralama ve gizli alanlar uygulanır.
    if (what === "csv") return save(`${name}.csv`, toCsv(rows, shown, t("field.title"), language));
    if (what === "xlsx") return save(`${name}.xlsx`, toXlsx(rows, shown, t("field.title"), database.title, language));
    const [file] = await chooseFiles(".csv,.tsv,text/csv", false);
    if (!file) return;
    const cells = parseCsv(await readText(file));
    if (cells.length < 2) return notify(t("import.empty"));
    const { fields: all, rows: added, lost } = readSheet(cells, readFields(database.fields), language);
    const revert = commands.addRows(id, added, all);
    notify([t("import.done", { count: String(added.length) }), ...(lost ? [t("import.lost", { count: String(lost) })] : [])].join(", "), revert);
  };
  /** Tabloda yeni satırın adı yerinde yazılır; görünmeyecekse ve öbür görünümlerde yanda açılır. */
  const addAnywhere = () => {
    const row = add();
    const seen = view && selectRows([space.page(row)!], view, { fields, language, now: new Date() }, sought).length > 0;
    if (view?.type === "table" && seen) setNaming({ row });
    else peek(row, true);
  };

  if (!view) {
    return (
      <div className="database">
        <div className="database-empty">
          <p>{t("view.noneLeft")}</p>
          {editable && (
            <button type="button" className="button-main" onClick={() => addView("table")}>
              {t("view.add")}
            </button>
          )}
        </div>
      </div>
    );
  }

  const Shown = VIEWS[view.type as ViewType];
  const nameOf = (each: View) => each.name || t(viewLabel(each.type));
  const active = view.filters.filter(isComplete);
  const grounds = groundsOf(view.type, fields);
  const clear = () => {
    commands.setView(id, view.id, { filters: [] });
    setSearch(undefined);
  };
  let content: ReactNode;
  if (!Shown) content = <Empty text={t("view.unknownBody")} />;
  else if (grounds && !groundOf(view, fields)) {
    const type = view.type === "board" || view.type === "chart" ? "status" : "date";
    content = (
      <Empty text={t(({ board: "board.noField", chart: "chart.noField", timeline: "timeline.noField" } as const)[view.type as "board"] ?? "calendar.noField")}>
        {editable && (
          <button type="button" className="button-main" onClick={() => commands.setFields(id, (all) => [...all, newField(type, t)])}>
            {t(type === "status" ? "board.makeField" : "calendar.makeField")}
          </button>
        )}
      </Empty>
    );
  } else {
    const nothing = view.type !== "form" && !rows.length && (active.length > 0 || !!sought.trim());
    const props: ViewProps = {
      database,
      view,
      fields,
      shown,
      rows,
      editable,
      naming,
      onAdd: add,
      onFilter: (field) => {
        commands.setView(id, view.id, { filters: [...view.filters, newFilter(field, fields)] });
        openPanel("filter");
      },
    };
    content = (
      <>
        {!(nothing && view.type !== "table") && <Shown key={view.id} {...props} />}
        {nothing ? (
          <Empty text={t("view.noMatch")}>
            <button type="button" className="button" onClick={clear}>
              {t("view.clear")}
            </button>
          </Empty>
        ) : (
          !rows.length && ["table", "list", "gallery", "chart"].includes(view.type) && <Empty text={t("view.noRows")} />
        )}
      </>
    );
  }

  /** Süzgeç gibi pencereler, nereden istenirse istensin araçların altında açılır. */
  const openPanel = (name: Panel["name"], element?: Element) => {
    const target = element ?? tools.current!.querySelector(`[data-tool="${name}"]`)!;
    setPanel({ name, anchor: anchorOf(target) });
  };
  const tool = (name: "filter" | "sort" | "settings", label: string, icon: ReactNode, count = 0) => (
    <button
      type="button"
      data-tool={name}
      className="icon-button"
      aria-label={count ? `${label} (${count})` : label}
      title={label}
      data-on={count ? "" : undefined}
      onClick={() => openPanel(name)}
    >
      {icon}
    </button>
  );
  const close = () => setPanel(undefined);
  const strip = useRef<HTMLDivElement>(null);
  const [crowded, setCrowded] = useState(false);
  const tabNames = views.map((each) => each.id + each.name + each.type).join();
  useLayoutEffect(() => {
    const box = strip.current!;
    const measure = () => setCrowded(box.scrollWidth > box.clientWidth + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.parentElement!);
    return () => watch.disconnect();
  }, [tabNames, language]);
  useLayoutEffect(() => {
    const box = strip.current!;
    const tab = box.querySelector<HTMLElement>("[aria-selected=true]");
    if (!tab) return;
    const [at, area] = [tab.getBoundingClientRect(), box.getBoundingClientRect()];
    // Sağdaki solma payı seçili adın üstüne gelmez.
    if (at.left < area.left) box.scrollLeft += at.left - area.left;
    else if (at.right > area.right - 28) box.scrollLeft += at.right - area.right + 28;
  }, [view.id, crowded]);
  const panelProps = panel && { database, view, fields, anchor: panel.anchor, onClose: close };

  return (
    <div className="database">
      <div className="database-bar">
        <div className="view-strip">
        <div ref={strip} className="view-tabs" role="tablist" aria-label={t("view.all")} data-more={crowded ? "" : undefined}>
          {views.map((each) => {
            const Drawn = VIEW_ICONS[each.type as ViewType];
            const now = each.id === view.id;
            const openMenu = (element: Element) => {
              show(each.id);
              if (editable) openPanel("view", element);
            };
            return (
              <button
                key={each.id}
                type="button"
                role="tab"
                aria-selected={now}
                tabIndex={now ? 0 : -1}
                onClick={(event) => (now ? openMenu(event.currentTarget) : show(each.id))}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu(event.currentTarget);
                }}
                onKeyDown={(event) => {
                  const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                  if (!by) return;
                  event.preventDefault();
                  const next = views[(views.indexOf(each) + by + views.length) % views.length]!;
                  show(next.id);
                  const tab = event.currentTarget.parentElement!.children[views.indexOf(next)] as HTMLElement;
                  tab.focus();
                }}
              >
                {Drawn && <Drawn aria-hidden />}
                {nameOf(each)}
              </button>
            );
          })}
        </div>
          {crowded && (
            <button type="button" className="icon-button" aria-label={t("view.all")} title={t("view.all")} onClick={(event) => openPanel("views", event.currentTarget)}>
              <CaretDown />
            </button>
          )}
          {editable && (
            <button type="button" className="icon-button" aria-label={t("view.add")} title={t("view.add")} onClick={(event) => openPanel("add", event.currentTarget)}>
              <Plus />
            </button>
          )}
        </div>
        <div ref={tools} className="database-tools">
          {search === undefined ? (
            <button type="button" className="icon-button" aria-label={t("view.search")} title={t("view.search")} onClick={() => setSearch("")}>
              <MagnifyingGlass />
            </button>
          ) : (
            <SearchField key="search" find={find} value={search} onChange={setSearch} />
          )}
          {editable && (
            <>
              {tool("filter", t("filter.title"), <Funnel />, active.length)}
              {tool("sort", t("sort.title"), <ArrowsDownUp />, view.sorts.length)}
              {tool("settings", t("view.settings"), <SlidersHorizontal />)}
              <button type="button" className="button-main" onClick={addAnywhere}>
                <Plus aria-hidden />
                {t("row.new")}
              </button>
              <button type="button" className="icon-button" aria-label={t("template.title")} title={t("template.title")} onClick={(event) => openPanel("templates", event.currentTarget)}>
                <CaretDown weight="bold" />
              </button>
            </>
          )}
        </div>
      </div>
      {active.length > 0 && (
        <div className="filter-tags">
          {active.map((filter) => {
            const label = filterLabel(filter, fields, language, t);
            return (
              <span key={filter.id}>
                <button type="button" disabled={!editable} onClick={() => openPanel("filter")}>
                  {label}
                </button>
                {editable && (
                  <button
                    type="button"
                    aria-label={`${t("filter.remove")}: ${label}`}
                    onClick={() => commands.setView(id, view.id, { filters: view.filters.filter((other) => other.id !== filter.id) })}
                  >
                    <X />
                  </button>
                )}
              </span>
            );
          })}
          {editable && active.length > 1 && (
            <button type="button" onClick={() => commands.setView(id, view.id, { filters: [] })}>
              {t("filter.clear")}
            </button>
          )}
        </div>
      )}
      {content}
      {panel?.name === "filter" && <FilterPanel {...panelProps!} />}
      {panel?.name === "sort" && <SortPanel {...panelProps!} />}
      {panel?.name === "settings" && <ViewPanel {...panelProps!} onSheet={(what) => void sheet(what).catch(() => notify(t("import.failed")))} />}
      {panel?.name === "templates" && <TemplateMenu database={database} anchor={panel.anchor} onPick={(template) => peek(add(undefined, template))} onClose={close} />}
      {panel?.name === "views" && (
        <Menu
          key="views"
          label={t("view.all")}
          items={views.map((each) => {
            const Drawn = VIEW_ICONS[each.type as ViewType];
            return { id: each.id, icon: Drawn && <Drawn />, label: nameOf(each), checked: each.id === view.id, run: () => show(each.id) };
          })}
          anchor={panel.anchor}
          onClose={close}
        />
      )}
      {panel?.name === "add" && <Menu key="add" label={t("view.add")} items={viewItems(addView)} anchor={panel.anchor} onClose={close} />}
      {panel?.name === "view" && (
        <Menu
          key="view"
          label={nameOf(view)}
          anchor={panel.anchor}
          onClose={close}
          items={[
            { id: "rename", icon: <PencilSimple />, label: t("page.rename"), run: () => setPanel({ name: "rename", anchor: panel.anchor }) },
            {
              id: "copy",
              icon: <Copy />,
              label: t("page.duplicate"),
              run: () => {
                const copy = { ...view, id: newId(), name: t("page.copyName", { title: nameOf(view) }) };
                commands.setViews(id, (all) => all.flatMap((each) => (each.id === view.id ? [each, copy] : [each])));
                show(copy.id);
              },
            },
            "-",
            ...viewItems((type) => commands.setView(id, view.id, { type })).map((item) => (item === "-" ? item : { ...item, checked: item.id === view.type })),
            ...(views.length > 1
              ? ([
                  "-",
                  {
                    id: "remove",
                    icon: <Trash />,
                    label: t("view.remove"),
                    danger: true,
                    run: () => {
                      const revert = commands.setViews(id, (all) => all.filter((each) => each.id !== view.id));
                      notify(t("view.removed", { name: nameOf(view) }), revert);
                    },
                  },
                ] as MenuItem[])
              : []),
          ]}
        />
      )}
      {panel?.name === "rename" && (
        <Popover label={t("page.rename")} anchor={panel.anchor} onClose={close}>
          <div className="menu-body">
            <input
              data-autofocus
              className="field"
              aria-label={t("view.name")}
              placeholder={t(viewLabel(view.type))}
              {...PLAIN_TYPING}
              value={view.name}
              onChange={(event) => commands.setView(id, view.id, { name: event.target.value }, "view")}
              onKeyDown={(event) => event.key === "Enter" && close()}
            />
          </div>
        </Popover>
      )}
    </div>
  );
}

/** Excel'in eski Türkçe dosyaları UTF-8 değildir. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1254").decode(bytes);
  }
}

function SearchField({ find, value, onChange }: { find: number; value: string; onChange: (value: string | undefined) => void }) {
  const t = useTranslate();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current!.focus(), [find]);
  return (
    <input
      ref={field}
      type="search"
      className="field small"
      aria-label={t("view.search")}
      placeholder={t("view.search")}
      {...PLAIN_TYPING}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => !value && onChange(undefined)}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onChange(undefined);
      }}
    />
  );
}

function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="database-empty" role="status">
      <p>{text}</p>
      {children}
    </div>
  );
}

function filterLabel({ field: id, op, value }: Filter, fields: Field[], language: string, t: Translate): string {
  const field = fields.find((each) => each.id === id);
  const type = field?.type ?? TITLE;
  const name = field?.name ?? t("field.title");
  if (type === "check") return `${name}: ${t(value === true ? "filter.checked" : "filter.unchecked")}`;
  const wanted = field?.options
    ? [value ?? []].flat().map((each) => optionOf(field, each)?.name).filter(Boolean).join(", ")
    : typeof value === "number"
      ? formatNumber(value, language, field?.format === "bar" || field?.format === "stars" ? "plain" : field?.format)
      : ["date", "created", "edited"].includes(type)
        ? dateLabel({ start: String(value) }, language)
        : `“${value}”`;
  return `${name} ${t(opLabel(op, type))}${needsValue(op) ? ` ${wanted}` : ""}`;
}
