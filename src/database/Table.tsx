import { ArrowSquareOut, CaretDown, CaretRight, DotsSixVertical, Plant, Plus } from "@phosphor-icons/react";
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
  useSyncExternalStore,
} from "react";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { type Anchor, Menu } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { useDatabase } from "./host";
import { AddFieldMenu, anchorOf, FieldMenu } from "./menus";
import { type Field, isMulti, TITLE, type Value, valueOf, type View } from "./model";
import { GroupHead } from "./GroupHead";
import { groupFields, type Line, type RowLine, useLines } from "./lines";
import { onTouch } from "../shell/device";
import { FieldIcon, Ghost, originOf, useDrag, useVisible } from "./parts";
import { summariesOf, summarize, type Summary } from "./query";
import { dateLabel, formatNumber } from "./values";
import { isFixed, isTyped, TextBox, TypedCell, ValuePopover, ValueView } from "./cells";
import { commandKey, mainKey } from "../actions/modifier";

const NEVER = () => () => {};
/** Satır yüksekliği temadakiyle aynıdır; hangi satırların çizileceği bununla hesaplanır. */
export const ROW = onTouch() ? 44 : 38;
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
  /** Aynı satır birkaç bölümde görünebilir; düzenlenen, bu sıradakidir. */
  line: string;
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
  grab: (event: PointerEvent, line: string) => void;
  fold: (row: string) => void;
  menu: (row: string, anchor: Anchor) => void;
};

/** Satırın gösterilen sıradaki komşusuna göre, veritabanındaki gerçek yeri. Komşu bu arada silindiyse öbürüne bakılır. */
export function placeBefore(siblings: readonly Page[], moving: string, before: string | undefined, after: string | undefined) {
  const others = siblings.filter(({ id }) => id !== moving);
  const next = others.findIndex(({ id }) => id === before);
  if (next >= 0) return next;
  return others.findIndex(({ id }) => id === after) + 1 || others.length;
}

export function TableView({ database, view, fields, shown, rows, editable, naming, onAdd, onFilter }: ViewProps) {
  const t = useTranslate();
  const { space, commands, notify, peek, follow, rowMenu, language, filler } = useDatabase();
  useSyncExternalStore(filler?.subscribe ?? NEVER, () => filler?.version ?? 0, () => 0);
  const body = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<{ line: string; col: string }>();
  const [editing, setEditing] = useState<Editing>();
  const [menu, setMenu] = useState<{ anchor: Anchor; field?: string; sum?: string }>();
  const [resizing, setResizing] = useState<{ field: string; width: number }>();
  /** Çizildikten sonra odaklanılacak hücre. */
  const wanted = useRef(false);
  const { lines, folded, toggle } = useLines(database.id, view, fields, rows);
  const visible = useVisible(body, lines.length, ROW);
  const columns = useMemo(() => [TITLE, ...shown.map(({ id }) => id)], [shown]);
  const at = useMemo(() => new Map(lines.map(({ key }, i) => [key, i])), [lines]);
  const rowLine = (key: string | undefined) => {
    const line = key === undefined ? undefined : lines[at.get(key) ?? -1];
    return line?.kind === "row" ? line : undefined;
  };
  const lineOf = (row: string) => lines.find((line) => line.kind === "row" && line.row.id === row)?.key;
  const widthOf = (id: string) =>
    resizing?.field === id ? resizing.width : Math.max(NARROWEST, view.widths[id] ?? (id === TITLE ? TITLE_WIDTH : WIDTH));
  const total = columns.reduce((sum, id) => sum + widthOf(id), 0);

  const chosen = rowLine(cursor?.line)?.row.id;
  useEffect(() => {
    // Yandaki sayfanın içindeki tablo kendi sayfasının yerini almaz.
    if (!follow || !chosen || body.current?.closest(".peek, .side")) return;
    // Oklarla hızla geçilen satırların hepsi açılmasın.
    const timer = setTimeout(() => follow(chosen), 120);
    return () => clearTimeout(timer);
  }, [follow, chosen]);

  const { drag, start } = useDrag<number>(
    (_, y) => {
      const top = body.current!.getBoundingClientRect().top;
      return Math.max(0, Math.min(lines.length, Math.round((y - top) / ROW)));
    },
    (key, index) => {
      const from = at.get(key);
      const moving = rowLine(key);
      if (!moving || index === from || index === from! + 1) return;
      // Bölümün içine bırakılan satır o bölümün değerini alır.
      let head: Line | undefined = lines.slice(0, index).findLast((line) => line.kind === "group");
      const by = groupFields(view, fields);
      // Üst bölümün başlığıyla ilk alt bölüm arasına bırakılan, o alt bölüme gider.
      if (head?.kind === "group" && by.length === 2 && !head.depth) head = lines[index];
      const [before, after] = [lines[index], lines[index - 1]];
      const next = before?.kind === "row" ? before.row.id : undefined;
      const last = after?.kind === "row" ? after.row.id : undefined;
      const id = moving.row.id;
      if (head?.kind === "group" && head.key !== moving.home) {
        if (!head.settable) return;
        const place = view.sorts.length || !(next || last) ? undefined : placeBefore(space.children(database.id), id, next, last);
        const home = lines[at.get(moving.home ?? "") ?? -1];
        const values = by.map((field) => {
          const value = head.values[field.id];
          if (!isMulti(field)) return [field.id, value];
          // Çok etiketli satırın yalnız bu bölümdeki etiketi değişir.
          const old = home?.kind === "group" ? (home.values[field.id] as string[] | undefined) : undefined;
          const kept = ((valueOf(moving.row, field) ?? []) as string[]).filter((each) => !old?.includes(each));
          const next = [...new Set([...kept, ...((value ?? []) as string[])])];
          return [field.id, next.length ? next : undefined];
        });
        commands.setValues(id, Object.fromEntries(values), place);
        return;
      }
      if (view.sorts.length) return notify(t("row.sorted"));
      commands.movePage(id, database.id, placeBefore(space.children(database.id), id, next, last));
    },
  );

  const go = (line: string | undefined, col: string | undefined) => {
    if (!line || !col) return;
    wanted.current = true;
    setCursor({ line, col });
  };
  const step = (from: { line: string; col: string }, down: number, right: number) => {
    const start = at.get(from.line) ?? 0;
    let line = Math.max(0, Math.min(lines.length - 1, start + down));
    // Bölüm başlıklarının üstünden atlanır.
    const way = down < 0 ? -1 : 1;
    while (lines[line]?.kind === "group") line += way;
    const col = Math.max(0, Math.min(columns.length - 1, columns.indexOf(from.col) + right));
    go((lines[line] ?? lines[start])?.key, columns[col]);
  };
  useLayoutEffect(() => {
    if (!wanted.current || !cursor || editing) return;
    const cell = body.current?.querySelector<HTMLElement>(`[data-line="${CSS.escape(cursor.line)}"] [data-col="${cursor.col}"]`);
    if (!cell) return;
    wanted.current = false;
    cell.focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  /** Yeni satır bir sonraki çizimde listede olur; adı o zaman açılır. */
  const [fresh, setFresh] = useState<{ row: string }>();
  useEffect(() => {
    if (naming) setFresh(naming);
  }, [naming]);
  useEffect(() => {
    if (!fresh) return;
    const line = lineOf(fresh.row);
    setFresh(undefined);
    if (!line) return peek(fresh.row, true);
    setCursor({ line, col: TITLE });
    setEditing({ line, row: fresh.row, col: TITLE });
  }, [fresh]);

  const latest = useRef<Actions>(null!);
  latest.current = {
    edit: (next, move) => {
      if (!next && editing) {
        if (move === "down") step(editing, 1, 0);
        else if (move) step(editing, 0, move === "right" ? 1 : -1);
        // Başka yere tıklanınca odak oraya gitmiştir; geri çekilmez.
        else if (document.activeElement?.closest(".table-row") || document.activeElement === document.body) go(editing.line, editing.col);
      }
      setEditing(next);
    },
    set: (row, field, value) => commands.setValue(row, field, value),
    open: peek,
    grab: start,
    menu: rowMenu,
    fold: toggle,
  };
  const actions = useMemo<Actions>(
    () => ({
      edit: (...args) => latest.current.edit(...args),
      set: (...args) => latest.current.set(...args),
      open: (row) => latest.current.open(row),
      grab: (...args) => latest.current.grab(...args),
      menu: (...args) => latest.current.menu(...args),
      fold: (row) => latest.current.fold(row),
    }),
    [],
  );

  const cellAt = (target: EventTarget) => {
    const cell = (target as Element).closest<HTMLElement>("[data-col]");
    const { row, line } = cell?.closest<HTMLElement>("[data-row]")?.dataset ?? {};
    return cell && row && line ? { cell, row, line, col: cell.dataset.col! } : undefined;
  };
  const begin = ({ row, line, col, cell }: NonNullable<ReturnType<typeof cellAt>>, typed?: string) => {
    const field = fields.find(({ id }) => id === col);
    setCursor({ line, col });
    if (!editable || space.page(row)?.locked) {
      if (col === TITLE) peek(row);
      return;
    }
    if (col === TITLE || (field && isTyped(field))) setEditing({ line, row, col, typed });
    else if (field && isFixed(field)) return;
    else if (field?.type === "check") commands.setValue(row, col, !cell.querySelector("input")!.checked);
    else if (field) setEditing({ line, row, col, anchor: anchorOf(cell, 2) });
  };
  const onClick = (event: MouseEvent) => {
    const found = cellAt(event.target);
    if (!found || (event.target as Element).closest("button, input")) return;
    // Parmakla dokunulan ad satırı açar; ad, açılan sayfanın başlığında düzenlenir.
    if (onTouch() && found.col === TITLE) {
      setCursor({ line: found.line, col: TITLE });
      return peek(found.row);
    }
    begin(found);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const found = cellAt(event.target);
    if (!found || event.target !== found.cell || event.nativeEvent.isComposing) return;
    const { key, altKey, shiftKey } = event;
    const { row, col } = found;
    const field = fields.find(({ id }) => id === col);
    const page = Math.max(1, Math.floor(innerHeight / ROW) - 6);
    if (mainKey(event) && key === "Enter") peek(row);
    else if (commandKey(event) || altKey) return;
    else if (key === "ArrowDown") step(found, 1, 0);
    else if (key === "ArrowUp") step(found, -1, 0);
    else if (key === "ArrowRight" || (key === "Tab" && !shiftKey && col !== columns.at(-1))) step(found, 0, 1);
    else if (key === "ArrowLeft" || (key === "Tab" && shiftKey && col !== TITLE)) step(found, 0, -1);
    else if (key === "PageDown") step(found, page, 0);
    else if (key === "PageUp") step(found, -page, 0);
    else if (key === "Home") step(found, 0, -columns.length);
    else if (key === "End") step(found, 0, columns.length);
    else if (key === "Enter" || key === "F2" || (key === " " && field?.type === "check")) begin(found);
    else if (key === "ContextMenu" || (key === "F10" && shiftKey)) rowMenu(row, anchorOf(found.cell));
    else if ((key === "Backspace" || key === "Delete") && editable && field && !isFixed(field) && !space.page(row)?.locked) commands.setValue(row, col, undefined);
    else if (key.length === 1 && key !== " " && editable && (col === TITLE || (field && isTyped(field)))) begin(found, key);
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

  const cursorLine = cursor && at.has(cursor.line) ? cursor : undefined;
  const indexes = Array.from({ length: visible.to - visible.from }, (_, i) => visible.from + i);
  for (const key of [cursorLine?.line, editing?.line]) {
    const index = key === undefined ? undefined : at.get(key);
    if (index !== undefined && !indexes.includes(index)) indexes.push(index);
  }
  const first = lines.slice(visible.from).find(({ kind }) => kind === "row") ?? lines.find(({ kind }) => kind === "row");
  const stop = cursorLine ?? (first && { line: first.key, col: TITLE });
  const field = menu?.field === undefined ? undefined : fields.find(({ id }) => id === menu.field);
  const sumOf = (id: string) => fields.find((each) => each.id === id);
  const template = { "--columns": columns.map((id) => `${widthOf(id)}px`).join(" "), "--table-width": `${total}px` } as React.CSSProperties;
  const editedRow = editing?.anchor && space.isLive(editing.row) ? space.page(editing.row) : undefined;
  const editedField = editing && fields.find(({ id }) => id === editing.col);

  return (
    <div className="table" role="grid" aria-label={database.title || t("page.untitled")} aria-rowcount={lines.length + 1} aria-colcount={columns.length} style={template}>
      <div ref={head} className="table-head" role="rowgroup">
        <div className="table-columns" role="row" aria-rowindex={1}>
          {columns.map((id) => {
            const column = fields.find((each) => each.id === id);
            const sort = view.sorts.find((each) => each.field === id);
            const filling = filler?.progress(id);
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
                  {column?.ai ? <Plant role="img" aria-label={t("ai.field")} /> : <FieldIcon type={column ? originOf(column) : "text"} />}
                  <span>{name}</span>
                  {filling && <small className="column-filling" role="status">{`${filling.filled}/${filling.total}`}</small>}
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
          style={{ height: lines.length * ROW }}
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
            const line = lines[index]!;
            if (line.kind === "group") {
              return (
                <div key={line.key} role="row" aria-rowindex={index + 2} className="table-group" style={{ transform: `translateY(${index * ROW}px)` }}>
                  <div role="gridcell">
                    <GroupHead
                      group={line.group}
                      field={line.field}
                      depth={line.depth}
                      open={line.open}
                      onToggle={() => toggle(line.key)}
                      onAdd={
                        editable && line.settable
                          ? () => {
                              if (!line.open) toggle(line.key);
                              setFresh({ row: onAdd(line.values) });
                            }
                          : undefined
                      }
                    />
                  </div>
                </div>
              );
            }
            const { row } = line;
            return (
              <TableRow
                key={line.key}
                line={line.key}
                row={row}
                depth={line.depth}
                all={line.under?.all}
                done={line.under?.done}
                open={!folded.has(row.id)}
                index={index}
                columns={shown}
                fields={fields}
                editable={editable && !row.locked}
                stop={stop?.line === line.key ? stop.col : undefined}
                editing={editing?.line === line.key && !editing.anchor ? editing : undefined}
                active={editing?.line === line.key && editing.anchor ? editing.col : undefined}
                moving={drag?.id === line.key}
                waiting={filler && shown.filter(({ ai, id }) => ai && filler.isWaiting(row.id, id)).map(({ id }) => id).join(" ")}
                actions={actions}
              />
            );
          })}
          {drag && drag.target !== undefined && <i className="drop-line" style={{ top: drag.target * ROW }} />}
        </div>
        {editable && (
          <button
            type="button"
            className="add-row"
            onClick={() => setFresh({ row: onAdd() })}
          >
            <Plus aria-hidden />
            {t("row.new")}
          </button>
        )}
        <div className="table-sums" role="row">
          {columns.map((id) => {
            const sum = sumIn(view, id);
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
      {drag && <Ghost x={drag.x} y={drag.y}>{rowLine(drag.id)?.row.title || t("page.untitled")}</Ghost>}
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
            checked: (sumIn(view, menu.sum!) ?? "") === sum || (!sum && sumIn(view, menu.sum!) === NO_SUM),
            run: () => {
              const { [menu.sum!]: _, ...sums } = view.sums;
              commands.setView(database.id, view.id, { sums: sum || menu.sum === TITLE ? { ...sums, [menu.sum!]: sum || NO_SUM } : sums });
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

/** Ad sütununun altında, kaldırılmadıkça satır sayısı yazar. */
const NO_SUM = "none";
const sumIn = (view: View, id: string): string | undefined => view.sums[id] ?? (id === TITLE ? "count" : undefined);

interface RowProps extends Partial<NonNullable<RowLine["under"]>> {
  line: string;
  row: Page;
  depth: number;
  /** Alt görevleri açık mı? */
  open: boolean;
  index: number;
  columns: Field[];
  fields: Field[];
  editable: boolean;
  /** Tab ile girilince odaklanan hücre. */
  stop?: string;
  editing?: Editing;
  active?: string;
  moving: boolean;
  /** Asistanın birazdan yazacağı sütunlar. */
  waiting?: string;
  actions: Actions;
}

const TableRow = memo(function TableRow({ line, row, depth, all, done, open, index, columns, fields, editable, stop, editing, active, moving, waiting, actions }: RowProps) {
  const t = useTranslate();
  const { commands } = useDatabase();
  const name = row.title || t("page.untitled");
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      className="table-row"
      data-line={line}
      data-row={row.id}
      data-moving={moving ? "" : undefined}
      style={{ transform: `translateY(${index * ROW}px)` }}
    >
      <div role="gridcell" data-col={TITLE} tabIndex={stop === TITLE ? 0 : -1} className="cell-title" aria-label={editing?.col === TITLE ? undefined : all === undefined ? name : `${name}, ${t("row.progress", { all: String(all), done: String(done) })}`} style={depth ? { paddingInlineStart: 26 + depth * 22 } : undefined}>
        {editable && (
          <button
            type="button"
            data-drag
            tabIndex={-1}
            className="row-grip"
            aria-label={t("row.menu", { name })}
            title={t("editor.grip")}
            onPointerDown={(event) => actions.grab(event, line)}
            onClick={(event) => actions.menu(row.id, anchorOf(event.currentTarget))}
          >
            <DotsSixVertical weight="bold" />
          </button>
        )}
        {all !== undefined && (
          <button type="button" tabIndex={-1} className="row-fold" aria-expanded={open} aria-label={t(open ? "row.fold" : "row.unfold")} onClick={() => actions.fold(row.id)}>
            {open ? <CaretDown weight="bold" /> : <CaretRight weight="bold" />}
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
            {all !== undefined && (
              <span className="chip" title={t("row.progress", { all: String(all), done: String(done) })}>
                {done}/{all}
              </span>
            )}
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
          data-waiting={waiting?.split(" ").includes(field.id) || undefined}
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
