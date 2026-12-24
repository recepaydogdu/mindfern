import { Plus } from "@phosphor-icons/react";
import { memo, type ReactNode, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { fileUrl } from "../store/backend";
import { type Cover, readCover, TAG_COLORS } from "../store/look";
import type { Page } from "../store/types";
import { CoverArt } from "../ui/CoverArt";
import { PageIcon } from "../ui/PageIcon";
import { useDatabase } from "./host";
import { anchorOf, groundOf } from "./menus";
import { type Field, valueOf } from "./model";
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
      {"seed" in cover ? <CoverArt {...cover} /> : <img src={fileUrl(cover.file)} alt="" loading="lazy" draggable={false} />}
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
}

/** Tıklanınca satırı yanda açan kart ya da liste satırı. */
export function RowCard({ row, fields, shown, className = "card", moving, onGrab, before }: CardProps) {
  const t = useTranslate();
  const { peek, rowMenu } = useDatabase();
  const values = shown.filter((field) => filled(row, field)).slice(0, FIELDS_ON_CARD);
  return (
    <div
      role="button"
      tabIndex={0}
      className={className}
      data-row={row.id}
      data-moving={moving ? "" : undefined}
      onPointerDown={(event) => onGrab?.(event, row.id)}
      onClick={() => peek(row.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        rowMenu(row.id, { x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") peek(row.id);
        else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) rowMenu(row.id, anchorOf(event.currentTarget));
        else return;
        event.preventDefault();
      }}
    >
      {before}
      <span className="card-name">
        {row.icon !== null && <PageIcon value={row.icon} />}
        <span className={row.title ? undefined : "quiet"}>{row.title || t("page.untitled")}</span>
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

type Drop = { column: string; before?: string };

export function BoardView({ database, view, fields, shown, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { space, commands, peek } = useDatabase();
  const board = useRef<HTMLDivElement>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const by = groundOf(view, fields)!;
  const groups = new Map<string, Page[]>([["", []], ...by.options!.map(({ id }): [string, Page[]] => [id, []])]);
  for (const row of rows) groups.get((valueOf(row, by) as string | undefined) ?? "")!.push(row);
  const others = shown.filter(({ id }) => id !== by.id);

  const { drag, start } = useDrag<Drop>(
    (x, y, id) => {
      const columns = [...board.current!.querySelectorAll<HTMLElement>("[data-column]")];
      const column = columns.find((each) => {
        const box = each.getBoundingClientRect();
        return x >= box.left - 9 && x < box.right + 9;
      });
      if (!column) return undefined;
      const next = [...column.querySelectorAll<HTMLElement>("[data-row]")].find((card) => {
        const box = card.getBoundingClientRect();
        return card.dataset.row !== id && y < box.top + box.height / 2;
      });
      return { column: column.dataset.column!, before: next?.dataset.row };
    },
    (id, { column, before }) => {
      const group = groups.get(column)!.filter((row) => row.id !== id);
      const last = group.at(-1)?.id;
      // Sıralama açıkken kartın yeri değil yalnız değeri değişir; boş sütunda da yeri aynı kalır.
      const index = view.sorts.length || !(before || last) ? undefined : placeBefore(space.children(database.id), id, before, last);
      commands.setValue(id, by.id, column || undefined, index);
    },
  );

  return (
    <div ref={board} className="board" data-scroll-x>
      {[...groups].map(([id, group]) => {
        const option = by.options!.find((each) => each.id === id);
        if (!option && !group.length && by.options!.length) return null;
        const limit = limits[id] ?? STEP;
        const name = option?.name ?? t("board.none", { name: by.name });
        return (
          <section key={id} className="board-column" data-column={id} data-over={drag?.target?.column === id ? "" : undefined} aria-label={name}>
            <h3>
              {option ? <Chip option={option} dot={by.type === "status"} /> : <span className="quiet">{name}</span>}
              <span className="quiet">{group.length}</span>
              {editable && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("board.add", { name })}
                  title={t("row.new")}
                  onClick={() => peek(onAdd(id ? { [by.id]: id } : undefined), true)}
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
                  onGrab={editable && !row.locked ? start : undefined}
                  before={readCover(row.cover) && <CardCover row={row} />}
                />
              </div>
            ))}
            <More left={group.length - limit} onMore={() => setLimits({ ...limits, [id]: limit + STEP })} />
          </section>
        );
      })}
      {drag && <Ghost x={drag.x} y={drag.y}>{space.page(drag.id)?.title || t("page.untitled")}</Ghost>}
    </div>
  );
}

export function GalleryView({ fields, shown, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { peek } = useDatabase();
  const [limit, setLimit] = useState(STEP);
  return (
    <>
      <div className="gallery">
        {rows.slice(0, limit).map((row) => (
          <Card key={row.id} row={row} fields={fields} shown={shown} before={<CardCover row={row} />} />
        ))}
        {editable && (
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

export function ListView({ fields, shown, rows, editable, onAdd }: ViewProps) {
  const t = useTranslate();
  const { peek } = useDatabase();
  const list = useRef<HTMLDivElement>(null);
  const { from, to } = useVisible(list, rows.length, ROW);
  return (
    <>
      <div ref={list} className="list" style={{ paddingTop: from * ROW, height: rows.length * ROW }}>
        {rows.slice(from, to).map((row) => (
          <Card key={row.id} row={row} fields={fields} shown={shown} className="list-row" />
        ))}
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
