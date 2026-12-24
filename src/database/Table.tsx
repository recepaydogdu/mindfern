import { ArrowSquareOut, DotsSixVertical, Plus } from "@phosphor-icons/react";
import {
  type KeyboardEvent,
  memo,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { type Anchor, Menu } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { useDatabase } from "./host";
import { AddFieldMenu, anchorOf, FieldMenu } from "./menus";
import { type Field, TITLE, type Value, type View } from "./model";
import { FieldIcon, Ghost, useDrag, useVisible } from "./parts";
import { summariesOf, summarize, type Summary } from "./query";
import { dateLabel, formatNumber } from "./values";
import { isFixed, isTyped, TextBox, TypedCell, ValuePopover, ValueView } from "./cells";

/** Satır yüksekliği temadakiyle aynıdır; hangi satırların çizileceği bununla hesaplanır. */
export const ROW = 38;
const TITLE_WIDTH = 280;
const WIDTH = 168;
const NARROWEST = 90;

export interface ViewProps {
  database: Page;
  view: View;
  fields: Field[];
  /** Bu görünümde gizlenmemiş alanlar. */
  shown: Field[];
  rows: Page[];
  editable: boolean;
  /** Adı hemen yazılacak yeni satır; tabloya özgüdür. */
  naming?: { row: string };
  /** Satır ekler ve kimliğini döndürür. */
  onAdd: (values?: Record<string, Value>) => string;
  onFilter: (field: string) => void;
}

interface Editing {
  row: string;
  col: string;
  /** Hücreyi açan ilk harf. */
  typed?: string;
  anchor?: Anchor;
}
type Actions = {
  edit: (editing: Editing | undefined, move?: "down" | "right" | "left") => void;
  set: (row: string, field: string, value: Value | undefined) => void;
  open: (row: string) => void;
  grab: (event: PointerEvent, row: string) => void;
  menu: (row: string, anchor: Anchor) => void;
};

/** Satırın gösterilen sıradaki komşusuna göre, veritabanındaki gerçek yeri. */
export function placeBefore(siblings: readonly Page[], moving: string, before: string | undefined, after: string | undefined) {
  const others = siblings.filter(({ id }) => id !== moving);
  if (before) return others.findIndex(({ id }) => id === before);
  return after ? others.findIndex(({ id }) => id === after) + 1 : others.length;
}

export function TableView({ database, view, fields, shown, rows, editable, naming, onAdd, onFilter }: ViewProps) {
  const t = useTranslate();
  const { space, commands, notify, peek, rowMenu, language } = useDatabase();
  const body = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ row: string; col: string }>();
  const [editing, setEditing] = useState<Editing>();
  const [menu, setMenu] = useState<{ anchor: Anchor; field?: string; sum?: string }>();
  const [resizing, setResizing] = useState<{ field: string; width: number }>();
  /** Çizildikten sonra odaklanılacak hücre. */
  const wanted = useRef(false);
  const visible = useVisible(body, rows.length, ROW);
  const columns = useMemo(() => [TITLE, ...shown.map(({ id }) => id)], [shown]);
  const at = useMemo(() => new Map(rows.map(({ id }, i) => [id, i])), [rows]);
  const widthOf = (id: string) =>
    resizing?.field === id ? resizing.width : Math.max(NARROWEST, view.widths[id] ?? (id === TITLE ? TITLE_WIDTH : WIDTH));
  const total = columns.reduce((sum, id) => sum + widthOf(id), 0);

  const { drag, start } = useDrag<number>(
    (_, y) => {
      const top = body.current!.getBoundingClientRect().top;
      return Math.max(0, Math.min(rows.length, Math.round((y - top) / ROW)));
    },
    (id, index) => {
      if (view.sorts.length) return notify(t("row.sorted"));
      const from = at.get(id)!;
      if (index === from || index === from + 1) return;
      commands.movePage(id, database.id, placeBefore(space.children(database.id), id, rows[index]?.id, rows.at(-1)?.id));
    },
  );

  const go = (row: string | undefined, col: string | undefined) => {
    if (!row || !col) return;
    wanted.current = true;
    setCursor({ row, col });
  };
  const step = (from: { row: string; col: string }, down: number, right: number) => {
    const row = Math.max(0, Math.min(rows.length - 1, (at.get(from.row) ?? 0) + down));
    const col = Math.max(0, Math.min(columns.length - 1, columns.indexOf(from.col) + right));
    go(rows[row]?.id, columns[col]);
  };
  useLayoutEffect(() => {
    if (!wanted.current || !cursor || editing) return;
    const cell = body.current?.querySelector<HTMLElement>(`[data-row="${cursor.row}"] [data-col="${cursor.col}"]`);
    if (!cell) return;
    wanted.current = false;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  const nameRow = (row: string) => {
    setCursor({ row, col: TITLE });
    setEditing({ row, col: TITLE });
  };
  useEffect(() => {
    if (naming) nameRow(naming.row);
  }, [naming]);

  const latest = useRef<Actions>(null!);
  latest.current = {
    edit: (next, move) => {
      if (!next && editing) {
        if (move === "down") step(editing, 1, 0);
        else if (move) step(editing, 0, move === "right" ? 1 : -1);
        // Başka yere tıklanınca odak oraya gitmiştir; geri çekilmez.
        else if (document.activeElement?.closest(".table-row") || document.activeElement === document.body) go(editing.row, editing.col);
      }
      setEditing(next);
    },
    set: (row, field, value) => commands.setValue(row, field, value),
    open: peek,
    grab: start,
    menu: rowMenu,
  };
  const actions = useMemo<Actions>(
    () => ({
      edit: (...args) => latest.current.edit(...args),
      set: (...args) => latest.current.set(...args),
      open: (row) => latest.current.open(row),
      grab: (...args) => latest.current.grab(...args),
      menu: (...args) => latest.current.menu(...args),
    }),
    [],
  );

  const cellAt = (target: EventTarget) => {
    const cell = (target as Element).closest<HTMLElement>("[data-col]");
    const row = cell?.closest<HTMLElement>("[data-row]")?.dataset.row;
    return cell && row ? { cell, row, col: cell.dataset.col! } : undefined;
  };
  const begin = (row: string, col: string, cell: HTMLElement, typed?: string) => {
    const field = fields.find(({ id }) => id === col);
    setCursor({ row, col });
    if (!editable || space.page(row)?.locked) {
      if (col === TITLE) peek(row);
      return;
    }
    if (col === TITLE || (field && isTyped(field))) setEditing({ row, col, typed });
    else if (field?.type === "check") commands.setValue(row, col, !cell.querySelector("input")!.checked);
    else if (field && !isFixed(field)) setEditing({ row, col, anchor: anchorOf(cell, 2) });
  };
  const onClick = (event: MouseEvent) => {
    const found = cellAt(event.target);
    if (!found || (event.target as Element).closest("button, input")) return;
    begin(found.row, found.col, found.cell);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const found = cellAt(event.target);
    if (!found || event.target !== found.cell || event.nativeEvent.isComposing) return;
    const { key, metaKey, ctrlKey, altKey, shiftKey } = event;
    const { row, col } = found;
    const field = fields.find(({ id }) => id === col);
    const page = Math.max(1, Math.floor(innerHeight / ROW) - 6);
    if (metaKey && key === "Enter") peek(row);
    else if (metaKey || ctrlKey || altKey) return;
    else if (key === "ArrowDown") step(found, 1, 0);
    else if (key === "ArrowUp") step(found, -1, 0);
    else if (key === "ArrowRight" || (key === "Tab" && !shiftKey && col !== columns.at(-1))) step(found, 0, 1);
    else if (key === "ArrowLeft" || (key === "Tab" && shiftKey && col !== TITLE)) step(found, 0, -1);
    else if (key === "PageDown") step(found, page, 0);
    else if (key === "PageUp") step(found, -page, 0);
    else if (key === "Home") step(found, 0, -columns.length);
    else if (key === "End") step(found, 0, columns.length);
    else if (key === "Enter" || key === "F2" || (key === " " && field?.type === "check")) begin(row, col, found.cell);
    else if (key === "ContextMenu" || (key === "F10" && shiftKey)) rowMenu(row, anchorOf(found.cell));
    else if ((key === "Backspace" || key === "Delete") && editable && field && !isFixed(field)) commands.setValue(row, col, undefined);
    else if (key.length === 1 && key !== " " && editable && (col === TITLE || (field && isTyped(field)))) begin(row, col, found.cell, key);
    else return;
    event.preventDefault();
  };

  const resize = (event: PointerEvent, id: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const from = event.clientX;
    const before = widthOf(id);
    let now = before;
    const grip = event.currentTarget;
    grip.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      now = Math.max(NARROWEST, Math.round(before + e.clientX - from));
      setResizing({ field: id, width: now });
    };
    const stop = () => {
      grip.removeEventListener("pointermove", move as EventListener);
      grip.removeEventListener("lostpointercapture", stop);
      setResizing(undefined);
      if (now !== before) commands.setView(database.id, view.id, { widths: { ...view.widths, [id]: now } });
    };
    grip.addEventListener("pointermove", move as EventListener);
    grip.addEventListener("lostpointercapture", stop);
  };

  const cursorRow = cursor && at.has(cursor.row) ? cursor : undefined;
  const indexes = Array.from({ length: visible.to - visible.from }, (_, i) => visible.from + i);
  for (const id of [cursorRow?.row, editing?.row]) {
    const index = id === undefined ? undefined : at.get(id);
    if (index !== undefined && !indexes.includes(index)) indexes.push(index);
  }
  const stop = cursorRow ?? (rows[0] && { row: rows[visible.from]?.id ?? rows[0].id, col: TITLE });
  const field = menu?.field === undefined ? undefined : fields.find(({ id }) => id === menu.field);
  const sumOf = (id: string) => fields.find((each) => each.id === id);
  const template = { "--columns": columns.map((id) => `${widthOf(id)}px`).join(" "), "--table-width": `${total}px` } as React.CSSProperties;
  const editedRow = editing?.anchor && space.isLive(editing.row) ? space.page(editing.row) : undefined;
  const editedField = editing && fields.find(({ id }) => id === editing.col);

  return (
    <div className="table" role="grid" aria-label={database.title || t("page.untitled")} aria-rowcount={rows.length + 1} aria-colcount={columns.length} style={template}>
      <div ref={head} className="table-head" role="rowgroup">
        <div className="table-columns" role="row" aria-rowindex={1}>
          {columns.map((id) => {
            const column = fields.find((each) => each.id === id);
            const sort = view.sorts.find((each) => each.field === id);
            const name = column ? column.name || t("page.untitled") : t("field.title");
            return (
              <div key={id} role="columnheader" aria-sort={sort ? (sort.desc ? "descending" : "ascending") : undefined}>
                <button
                  type="button"
                  disabled={!editable}
                  title={name}
                  onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget), field: id })}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    if (editable) setMenu({ anchor: { x: event.clientX, y: event.clientY }, field: id });
                  }}
                >
                  <FieldIcon type={column?.type ?? "text"} />
                  <span>{name}</span>
                </button>
                {editable && (
                  <i
                    className="column-grip"
                    onPointerDown={(event) => resize(event, id)}
                    onDoubleClick={() => {
                      const { [id]: _, ...widths } = view.widths;
                      commands.setView(database.id, view.id, { widths });
                    }}
                  />
                )}
              </div>
            );
          })}
          {editable && (
            <button type="button" className="icon-button" aria-label={t("field.add")} title={t("field.add")} onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}>
              <Plus />
            </button>
          )}
        </div>
      </div>
      <div
        className="table-scroll"
        data-scroll-x
        onScroll={(event) => {
          head.current!.scrollLeft = event.currentTarget.scrollLeft;
        }}
      >
        <div
          ref={body}
          role="rowgroup"
          className="table-body"
          style={{ height: rows.length * ROW }}
          onClick={onClick}
          onKeyDown={onKeyDown}
          onContextMenu={(event) => {
            const found = cellAt(event.target);
            if (!found || (event.target as Element).closest("input:not([type=checkbox])")) return;
            event.preventDefault();
            rowMenu(found.row, { x: event.clientX, y: event.clientY });
          }}
        >
          {indexes.map((index) => {
            const row = rows[index]!;
            return (
              <TableRow
                key={row.id}
                row={row}
                index={index}
                columns={shown}
                fields={fields}
                editable={editable && !row.locked}
                stop={stop?.row === row.id ? stop.col : undefined}
                editing={editing?.row === row.id && !editing.anchor ? editing : undefined}
                active={editing?.row === row.id && editing.anchor ? editing.col : undefined}
                moving={drag?.id === row.id}
                actions={actions}
              />
            );
          })}
          {drag && !view.sorts.length && drag.target !== undefined && <i className="drop-line" style={{ top: drag.target * ROW }} />}
        </div>
        {editable && (
          <button
            type="button"
            className="add-row"
            onClick={() => nameRow(onAdd())}
          >
            <Plus aria-hidden />
            {t("row.new")}
          </button>
        )}
        <div className="table-sums" role="row">
          {columns.map((id) => {
            const sum = view.sums[id];
            const column = sumOf(id);
            const shownSum = sum && summariesOf(column?.type ?? TITLE).includes(sum as Summary);
            const value = shownSum ? summarize(rows, column, sum) : undefined;
            return (
              <div key={id} role="gridcell">
                <button type="button" disabled={!editable} data-on={shownSum ? "" : undefined} onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget), sum: id })}>
                  {shownSum ? (
                    <>
                      <span>{t(`sum.${sum as Summary}`)}</span>
                      <b>{sumLabel(value, sum, column, language)}</b>
                    </>
                  ) : (
                    <span>{t("sum.add")}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
      {drag && <Ghost x={drag.x} y={drag.y}>{space.page(drag.id)?.title || t("page.untitled")}</Ghost>}
      {menu?.field !== undefined && (field || menu.field === TITLE) && (
        <FieldMenu database={database} field={field} view={view} anchor={menu.anchor} onFilter={onFilter} onClose={() => setMenu(undefined)} />
      )}
      {menu && menu.field === undefined && menu.sum === undefined && (
        <AddFieldMenu database={database.id} anchor={menu.anchor} onClose={() => setMenu(undefined)} />
      )}
      {menu?.sum !== undefined && (
        <Menu
          label={t("sum.add")}
          anchor={menu.anchor}
          items={["", ...summariesOf(sumOf(menu.sum)?.type ?? TITLE)].map((sum) => ({
            id: sum || "none",
            label: t(sum ? `sum.${sum as Summary}` : "sum.none"),
            checked: (view.sums[menu.sum!] ?? "") === sum,
            run: () => {
              const { [menu.sum!]: _, ...sums } = view.sums;
              commands.setView(database.id, view.id, { sums: sum ? { ...sums, [menu.sum!]: sum } : sums });
            },
          }))}
          onClose={() => setMenu(undefined)}
        />
      )}
      {editedRow && editedField && (
        <ValuePopover row={editedRow} field={editedField} anchor={editing!.anchor!} onClose={() => setEditing(undefined)} />
      )}
    </div>
  );
}

function sumLabel(value: number | string | undefined, sum: string, field: Field | undefined, language: string): string {
  if (value === undefined) return "–";
  if (typeof value === "string") return dateLabel({ start: value }, language);
  if (sum === "checkedPercent") return formatNumber(Math.round(value * 10) / 10, language, "percent");
  const counted = ["count", "filled", "empty", "unique", "checked"].includes(sum);
  const format = counted || field?.format === "bar" || field?.format === "stars" ? "grouped" : field?.format;
  return formatNumber(counted ? value : Number(value.toFixed(2)), language, format);
}

interface RowProps {
  row: Page;
  index: number;
  columns: Field[];
  fields: Field[];
  editable: boolean;
  /** Tab ile girilince odaklanan hücre. */
  stop?: string;
  editing?: Editing;
  active?: string;
  moving: boolean;
  actions: Actions;
}

const TableRow = memo(function TableRow({ row, index, columns, fields, editable, stop, editing, active, moving, actions }: RowProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const name = row.title || t("page.untitled");
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      className="table-row"
      data-row={row.id}
      data-moving={moving ? "" : undefined}
      style={{ transform: `translateY(${index * ROW}px)` }}
    >
      <div role="gridcell" data-col={TITLE} tabIndex={stop === TITLE ? 0 : -1} className="cell-title">
        {editable && (
          <button
            type="button"
            data-drag
            tabIndex={-1}
            className="row-grip"
            aria-label={t("row.menu", { name })}
            title={t("editor.grip")}
            onPointerDown={(event) => actions.grab(event, row.id)}
            onClick={(event) => actions.menu(row.id, anchorOf(event.currentTarget))}
          >
            <DotsSixVertical weight="bold" />
          </button>
        )}
        {editing?.col === TITLE ? (
          <TextBox
            label={t("field.title")}
            value={row.title}
            typed={editing.typed}
            onSave={(title) => commands.renamePage(row.id, title.trim())}
            onDone={(move) => actions.edit(undefined, move)}
          />
        ) : (
          <>
            {row.icon !== null && <PageIcon value={row.icon} />}
            <span className={row.title ? "written" : "written quiet"}>{name}</span>
            <button type="button" tabIndex={-1} className="row-open" onClick={() => actions.open(row.id)}>
              <ArrowSquareOut aria-hidden />
              {t("row.open")}
            </button>
          </>
        )}
      </div>
      {columns.map((field) => (
        <div
          key={field.id}
          role="gridcell"
          data-col={field.id}
          data-active={active === field.id ? "" : undefined}
          data-type={field.type}
          tabIndex={stop === field.id ? 0 : -1}
        >
          {editing?.col === field.id ? (
            <TypedCell row={row} field={field} typed={editing.typed} onDone={(move) => actions.edit(undefined, move)} />
          ) : (
            <ValueView row={row} field={field} fields={fields} onChange={editable ? (value) => actions.set(row.id, field.id, value) : undefined} />
          )}
        </div>
      ))}
    </div>
  );
});
