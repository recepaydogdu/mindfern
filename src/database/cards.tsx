import { ArrowDown, ArrowsLeftRight, ArrowUp, Plus } from "@phosphor-icons/react";
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { Picture } from "../ui/Picture";
import { type Cover, readCover, TAG_COLORS } from "../store/look";
import type { Page } from "../store/types";
import { CoverArt } from "../ui/CoverArt";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { useDatabase } from "./host";
import { anchorOf, groundOf } from "./menus";
import { GroupHead } from "./GroupHead";
import { groupFields, useFolded, useLines } from "./lines";
import { rowsOf } from "./compute";
import { canPlace, type Field, isDone, isMulti, optionOf, type Value, valueOf } from "./model";
import { branches, canGroup, groupRows } from "./query";
import { Chip, Ghost, useDrag, useVisible } from "./parts";
import { placeBefore, ROW, type ViewProps } from "./Table";
import { ValueView } from "./cells";

const FIELDS_ON_CARD = 4;
/** Binlerce kart bir anda çizilmez; kalanı düğmeyle açılır. */
const STEP = 60;

/** Boş değer kartta yer tutmaz. */
const filled = (row: Page, field: Field) => {
  const value = valueOf(row, field);
  return value !== undefined && value !== false;
};

/** Kapağı olmayan satıra kimliğinden hep aynı çizim kapak üretilir. */
function drawnCover(id: string): Cover {
  let seed = 0;
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const colors = TAG_COLORS.slice(1);
  const first = seed % colors.length;
  return { seed, first: colors[first]!, second: colors[(first + 1 + ((seed >>> 8) % (colors.length - 1))) % colors.length]! };
}

export function CardCover({ row }: { row: Page }) {
  const cover = readCover(row.cover) ?? drawnCover(row.id);
  return (
    <div className="card-cover" aria-hidden>
      {"seed" in cover ? <CoverArt {...cover} /> : <Picture file={cover.file} alt="" loading="lazy" />}
    </div>
  );
}

interface CardProps {
  row: Page;
  fields: Field[];
  shown: Field[];
  className?: string;
  moving?: boolean;
  onGrab?: (event: React.PointerEvent, id: string) => void;
  before?: ReactNode;
  /** Menüsüne eklenecekler. */
  more?: (anchor: Anchor) => MenuItem[] | undefined;
  /** Alt görevler içeriden başlar. */
  depth?: number;
  /** Alt görev sayısı ve bitenleri. */
  all?: number;
  done?: number;
  /** Listede satır, adının yanındaki kutuyla bitirilir. */
  tick?: boolean;
}

const UNFOLDED: ReadonlySet<string> = new Set();
/** Alt görevi olan satırların sayaçları. */
function useCounts(database: string, fields: Field[]) {
  const { space } = useDatabase();
  const { version } = space;
  return useMemo(() => {
    const all = rowsOf(space, database);
    return new Map(branches(all, all, fields, UNFOLDED).flatMap(({ row, under }) => (under ? [[row.id, under]] : [])));
  }, [space, version, database, fields]);
}

/** Tıklanınca satırı yanda açan kart ya da liste satırı. */
export function RowCard({ row, fields, shown, className = "card", moving, onGrab, before, more, depth, all, done, tick }: CardProps) {
  const t = useTranslate();
  const { commands, peek, rowMenu } = useDatabase();
  const openMenu = (anchor: Anchor) => rowMenu(row.id, anchor, more?.(anchor));
  const ticked = tick ? isDone(row, fields) : undefined;
  const values = shown.filter((field) => filled(row, field)).slice(0, FIELDS_ON_CARD);
  return (
    <div
      role="button"
      tabIndex={0}
      className={className}
      style={depth ? { paddingInlineStart: 10 + depth * 22 } : undefined}
      data-row={row.id}
      data-moving={moving ? "" : undefined}
      onPointerDown={(event) => onGrab?.(event, row.id)}
      onClick={() => peek(row.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openMenu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") peek(row.id);
        else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) openMenu(anchorOf(event.currentTarget));
        else return;
        event.preventDefault();
      }}
    >
      {before}
      {ticked !== undefined && (
        <input
          type="checkbox"
          className="tick"
          aria-label={t("row.done", { name: row.title || t("page.untitled") })}
          checked={ticked}
          disabled={row.locked}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => commands.setDone(row.id, event.target.checked)}
        />
      )}
      <span className="card-name">
        {row.icon !== null && <PageIcon value={row.icon} />}
        <span className={row.title ? undefined : "quiet"}>{row.title || t("page.untitled")}</span>
        {all !== undefined && (
          <small className="chip" title={t("row.progress", { all: String(all), done: String(done) })}>
            {done}/{all}
          </small>
        )}
      </span>
      {values.map((field) => (
        <span key={field.id} className="card-value" title={field.name}>
          {field.type === "check" && <span className="quiet">{field.name}</span>}
          <ValueView row={row} field={field} fields={fields} />
        </span>
      ))}
    </div>
  );
}

const Card = memo(RowCard);

function More({ left, onMore }: { left: number; onMore: () => void }) {
  const t = useTranslate();
  if (left <= 0) return null;
  return (
    <button type="button" className="add-row" onClick={onMore}>
      {t("view.more", { count: String(left) })}
    </button>
  );
}

/** Bırakılacak yer: sütundaki sırası ve çizilen komşuları. Komşular bu arada giderse sırasına bakılır. */
type Drop = { column: string; at: number; before?: string; after?: string };

/** İkinci düzeyde bölünen panoda her bölümün kendi sütunları olur. */
export function BoardView(props: ViewProps) {
  const { view, fields, rows } = props;
  const { language } = useDatabase();
  const [folded, toggle] = useFolded(view.id);
  const split = fields.find((field) => field.id === view.split && canGroup(field));
  if (!split || split.id === groundOf(view, fields)?.id) return <Lane {...props} />;
  return groupRows(rows, split, language)
    .filter((group) => group.rows.length)
    .map((group) => {
      const key = `/${split.id}:${group.key}`;
      const open = !folded.has(key);
      const values = group.value === undefined ? undefined : { [split.id]: group.value };
      const fixed = !canPlace(split) || (group.key !== "" && !values);
      return (
        <section key={key} className="lane">
          <GroupHead group={group} field={split} open={open} onToggle={() => toggle(key)} />
          {open && <Lane {...props} rows={group.rows} onAdd={(more) => props.onAdd({ ...values, ...more })} fixed={fixed} />}
        </section>
      );
    });
}

function Lane({ database, view, fields, shown, rows, editable, onAdd, fixed = false }: ViewProps & { fixed?: boolean }) {
  const t = useTranslate();
  const { space, commands, peek, rowMenu, notify } = useDatabase();
  const board = useRef<HTMLDivElement>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const by = groundOf(view, fields)!;
  const counts = useCounts(database.id, fields);
  const check = by.type === "check";
  const options = check ? [] : by.options!;
  const groups = new Map<string, Page[]>((check ? ["false", "true"] : ["", ...options.map(({ id }) => id)]).map((id) => [id, []]));
  for (const row of rows) {
    const value = valueOf(row, by);
    // Birden çok etiketi olan satır, her birinin sütununda durur.
    const homes = check ? [String(value === true)] : isMulti(by) ? (value as string[] | undefined) : value === undefined ? undefined : [value as string];
    for (const id of homes?.length ? homes : [""]) groups.get(id)!.push(row);
  }
  /** Sütunun satıra yazdığı değer; çoklu seçimde bırakılan sütunun etiketi kalkanın yerini alır. */
  const valueIn = (column: string, row?: Page, from?: string): Value | undefined => {
    if (check) return column === "true";
    if (!isMulti(by)) return column || undefined;
    const others = ((row && (valueOf(row, by) as string[] | undefined)) ?? []).filter((id) => id !== from && id !== column);
    return column ? [...others, column] : others.length ? others : undefined;
  };
  const nameOf = (column: string) =>
    check ? t(column === "true" ? "board.checked" : "board.unchecked", { name: by.name }) : (optionOf(by, column)?.name ?? t("board.none", { name: by.name }));
  /** Boş sütunlar da durur; yalnız değeri olmayanlarınki boşken gizlenir. */
  const seen = [...groups.keys()].filter((id) => check || optionOf(by, id) || groups.get(id)!.length || !options.length);
  const limitOf = (column: string) => limits[column] ?? STEP;
  // Kart eldeyken ya da menüsü açıkken başka yerden kilitlenmiş, silinmiş olabilir.
  const canMove = (row: Page | undefined): row is Page => !!row && editable && !space.page(database.id)?.locked && !row.locked && row.trashed_at === null && canPlace(by);
  /** Taşınan kart: çizilen kartların sonunda kalırsa liste ona kadar uzar; menüden taşındıysa odak onunla gider. */
  const follow = useRef<{ id: string; column: string; focus: boolean }>(undefined);
  useEffect(() => {
    if (!follow.current) return;
    const { id, column, focus } = follow.current;
    const at = groups.get(column)?.findIndex((row) => row.id === id) ?? -1;
    const limit = limitOf(column);
    // Sıralı görünümde kart çok aşağıya düşebilir; binlerce kart birden çizilmez.
    if (at >= limit && at < limit + STEP) return setLimits({ ...limits, [column]: at + 1 });
    follow.current = undefined;
    if (focus) board.current!.querySelector<HTMLElement>(`[data-column="${CSS.escape(column)}"] [data-row="${CSS.escape(id)}"]`)?.focus();
  });
  /** `aloud`, parmakla ve menüden taşımadır: ⌘Z olmayan yerde de geri alınır, ekran okuyucu yeni yerini söyler. */
  const place = (id: string, from: string, { column, at: wanted, before, after }: Drop, aloud?: "touch" | "menu") => {
    const group = groups.get(column);
    const row = space.page(id);
    // Sütun taşırken silinmiş olabilir.
    if (!group || !canMove(row)) return;
    const others = group.filter((row) => row.id !== id);
    const [next, last] = [before, after].map((other) => others.findIndex((row) => row.id === other));
    const at = next! >= 0 ? next! : last! >= 0 ? last! + 1 : Math.min(wanted, others.length);
    const sorted = view.sorts.length > 0;
    if (aloud && column === from) {
      const was = group.findIndex((row) => row.id === id);
      if (was === at) return;
      if (was >= 0 && sorted) return notify(t("row.sorted"));
    }
    // Sıralama açıkken kartın yeri değil yalnız değeri değişir; boş sütunda da yeri aynı kalır.
    const index = sorted || !others.length ? undefined : placeBefore(space.children(database.id), id, others[at]?.id, others[at - 1]?.id);
    if (aloud === "menu" || !sorted) follow.current = { id, column, focus: aloud === "menu" };
    const { revert } = commands.group(() => commands.setValue(id, by.id, valueIn(column, row, from), index));
    if (!aloud) return;
    const words = { name: row.title || t("page.untitled"), place: nameOf(column), at: String(at + 1) };
    notify(t(sorted ? "board.moved" : "board.movedTo", words), () => void revert());
  };
  /** Kartın durduğu sütun; menüsü açıkken başka yerden taşınmış olabilir. */
  const homeOf = (id: string, from: string) => [from, ...groups.keys()].find((column) => groups.get(column)?.some((row) => row.id === id));
  const step = (id: string, from: string, by: 1 | -1) => {
    const column = homeOf(id, from);
    if (column === undefined) return;
    const group = groups.get(column)!;
    const at = group.findIndex((row) => row.id === id) + by;
    if (at >= 0 && at < group.length) place(id, column, { column, at }, "menu");
  };
  /** Menü açıkken gelen değişiklikler de görülsün. */
  const live = useRef(step);
  live.current = step;
  const [picking, setPicking] = useState<{ id: string; from: string; anchor: Anchor }>();
  const home = picking && (homeOf(picking.id, picking.from) ?? picking.from);
  /** Sürüklemeden taşıma. */
  const moves = (id: string, from: string, anchor: Anchor): MenuItem[] | undefined => {
    if (!canMove(space.page(id))) return undefined;
    const group = groups.get(from) ?? [];
    const at = group.findIndex((row) => row.id === id);
    return [
      ...(seen.length > 1 ? [{ id: "column", icon: <ArrowsLeftRight />, label: t("board.moveTo"), run: () => setPicking({ id, from, anchor }) }] : []),
      ...(at > 0 && !view.sorts.length ? [{ id: "up", icon: <ArrowUp />, label: t("editor.moveUp"), run: () => live.current(id, from, -1) }] : []),
      ...(at < group.length - 1 && !view.sorts.length ? [{ id: "down", icon: <ArrowDown />, label: t("editor.moveDown"), run: () => live.current(id, from, 1) }] : []),
    ];
  };
  const grabbed = useRef("");
  const others = shown.filter(({ id }) => id !== by.id);

  const { drag, start } = useDrag<Drop>(
    (x, y, id, touch) => {
      const columns = [...board.current!.querySelectorAll<HTMLElement>("[data-column]")];
      const area = board.current!.getBoundingClientRect();
      // Telefonda parmak ekranın kenarında, panonun dışında kalabilir; görünen en yakın sütuna bırakır.
      const inside = touch ? Math.max(area.left, Math.min(area.right - 1, x)) : x;
      const away = (each: HTMLElement) => {
        const box = each.getBoundingClientRect();
        return Math.max(box.left - inside, inside - box.right, 0);
      };
      const column = columns.length ? columns.reduce((best, each) => (away(each) < away(best) ? each : best)) : undefined;
      if (!column || (!touch && away(column) > 9)) return undefined;
      const cards = [...column.querySelectorAll<HTMLElement>("[data-row]")].filter((card) => card.dataset.row !== id);
      const next = cards.findIndex((card) => {
        const box = card.getBoundingClientRect();
        return y < box.top + box.height / 2;
      });
      const at = next < 0 ? cards.length : next;
      return { column: column.dataset.column!, at, before: cards[at]?.dataset.row, after: cards[at - 1]?.dataset.row };
    },
    (id, drop, touch) => place(id, grabbed.current, drop, touch ? "touch" : undefined),
    { area: board, menu: (id, at) => rowMenu(id, at, moves(id, grabbed.current, at)) },
  );

  return (
    <div ref={board} className="board" data-scroll-x>
      {seen.map((id) => {
        const group = groups.get(id)!;
        const option = check ? undefined : optionOf(by, id);
        const limit = limitOf(id);
        const name = nameOf(id);
        return (
          <section key={id} className="board-column" data-column={id} data-over={drag?.target?.column === id ? "" : undefined} aria-label={name}>
            <h3>
              {option ? <Chip option={option} dot={by.type === "status"} /> : <span className="quiet">{name}</span>}
              <span className="quiet">{group.length}</span>
              {editable && !fixed && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("board.add", { name })}
                  title={t("row.new")}
                  onClick={() => peek(onAdd(id && id !== "false" ? { [by.id]: valueIn(id)! } : undefined), true)}
                >
                  <Plus />
                </button>
              )}
            </h3>
            {group.slice(0, limit).map((row) => (
              <div key={row.id} data-before={drag?.target?.column === id && drag.target.before === row.id && !view.sorts.length ? "" : undefined}>
                <Card
                  row={row}
                  fields={fields}
                  shown={others}
                  moving={drag?.id === row.id}
                  {...counts.get(row.id)}
                  onGrab={
                    canMove(row)
                      ? (event, grabbedRow) => {
                          grabbed.current = id;
                          start(event, grabbedRow);
                        }
                      : undefined
                  }
                  before={view.covers !== false && readCover(row.cover) && <CardCover row={row} />}
                  more={(anchor) => moves(row.id, id, anchor)}
                />
              </div>
            ))}
            <More left={group.length - limit} onMore={() => setLimits({ ...limits, [id]: limit + STEP })} />
          </section>
        );
      })}
      {drag && <Ghost x={drag.x} y={drag.y} touch={drag.touch}>{space.page(drag.id)?.title || t("page.untitled")}</Ghost>}
      {picking && (
        <Menu
          label={t("board.moveTo")}
          items={seen
            .filter((id) => id !== home)
            .map((id) => ({
              id,
              label: nameOf(id),
              // Çok uzun sütunda çizilen kartların sonuna gider.
              run: () => place(picking.id, home!, { column: id, at: limitOf(id) }, "menu"),
            }))}
          anchor={picking.anchor}
          onClose={() => setPicking(undefined)}
        />
      )}
    </div>
  );
}

export function GalleryView({ database, view, fields, shown, rows, editable, onAdd }: ViewProps) {
  const { language } = useDatabase();
  const [folded, toggle] = useFolded(view.id);
  const [first, second] = groupFields(view, fields);
  const counts = useCounts(database.id, fields);
  const cards = (list: Page[], values?: Record<string, Value>, canAdd = true) => (
    <Cards counts={counts} covers={view.covers !== false} rows={list} fields={fields} shown={shown} onAdd={editable && canAdd ? () => onAdd(values) : undefined} />
  );
  if (!first) return cards(rows);
  const sections = (list: Page[], field: Field, depth: number, above: string, values: Record<string, Value>): ReactNode =>
    groupRows(list, field, language)
      .filter((group) => group.rows.length)
      .map((group) => {
        const key = `${above}/${field.id}:${group.key}`;
        const open = !folded.has(key);
        const inside = { ...values, ...(group.value !== undefined && { [field.id]: group.value }) };
        const settable = canPlace(field) && (group.key === "" || group.value !== undefined);
        return (
          <section key={key} className="lane">
            <GroupHead group={group} field={field} depth={depth} open={open} onToggle={() => toggle(key)} />
            {open && (second && !depth ? sections(group.rows, second, 1, key, inside) : cards(group.rows, inside, settable))}
          </section>
        );
      });
  return sections(rows, first, 0, "", {});
}

function Cards({ counts, covers, rows, fields, shown, onAdd }: { counts: ReturnType<typeof useCounts>; covers: boolean; rows: Page[]; fields: Field[]; shown: Field[]; onAdd?: () => string }) {
  const t = useTranslate();
  const { peek } = useDatabase();
  const [limit, setLimit] = useState(STEP);
  return (
    <>
      <div className="gallery">
        {rows.slice(0, limit).map((row) => (
          <Card key={row.id} row={row} fields={fields} shown={shown} {...counts.get(row.id)} before={covers && <CardCover row={row} />} />
        ))}
        {onAdd && (
          <button type="button" className="card card-new" onClick={() => peek(onAdd(), true)}>
            <Plus aria-hidden />
            {t("row.new")}
          </button>
        )}
      </div>
      <More left={rows.length - limit} onMore={() => setLimit(limit + STEP)} />
    </>
  );
}

export function ListView({ database, view, fields, shown, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { peek } = useDatabase();
  const list = useRef<HTMLDivElement>(null);
  const { lines, toggle } = useLines(database.id, view, fields, rows);
  const { from, to } = useVisible(list, lines.length, ROW);
  return (
    <>
      <div ref={list} className="list" style={{ paddingTop: from * ROW, height: lines.length * ROW }}>
        {lines.slice(from, to).map((line) =>
          line.kind === "group" ? (
            <GroupHead
              key={line.key}
              group={line.group}
              field={line.field}
              depth={line.depth}
              open={line.open}
              onToggle={() => toggle(line.key)}
              onAdd={editable && line.settable ? () => peek(onAdd(line.values), true) : undefined}
            />
          ) : (
            <Card key={line.key} row={line.row} depth={line.depth} fields={fields} shown={shown} all={line.under?.all} done={line.under?.done} tick={editable} className="list-row" />
          ),
        )}
      </div>
      {editable && (
        <button type="button" className="add-row" onClick={() => peek(onAdd(), true)}>
          <Plus aria-hidden />
          {t("row.new")}
        </button>
      )}
    </>
  );
}
