import { CaretRight, DotsThree, Plus } from "@phosphor-icons/react";
import { type CSSProperties, type KeyboardEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useReveal, useVisible } from "../database/parts";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { Anchor } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { DATABASE } from "../database/model";
import { dropTarget, keyboardTarget, type Target, type TreePart, visibleNodes, type Zone } from "./tree";
import { commandKey } from "../actions/modifier";

interface Props {
  space: Workspace;
  openId: string | null;
  onOpen: (id: string) => void;
  onMove: (id: string, target: Target) => void;
  onAdd: (parent: string) => void;
  onMenu: (id: string, anchor: Anchor) => void;
  part: TreePart;
  label: string;
  /** Sürüklenen sayfa; iki ağaç arasında da taşınabilsin diye ikisinin üstünde tutulur. */
  drag: Drag | undefined;
  setDrag: (drag: Drag | undefined) => void;
}

/** `from` sürüklemenin başladığı, `into` üstünde durulan ağaç. */
export type Drag = { id: string; from: TreePart; x: number; y: number; into?: TreePart; over?: string; zone?: Zone };

const DRAG_START = 5;
const SCROLL_EDGE = 32;
/** Daha derindeki sayfalar da aynı girintide durur; yoksa adlarına yer kalmaz. */
const DEEPEST_INDENT = 7;
/** Bundan uzun ağacın yalnız ekranda görünen satırları çizilir. */
const MOST_DRAWN = 120;

export function readExpanded(space: Workspace): Set<string> {
  const value = space.setting("expanded");
  return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
}

export function setExpanded(space: Workspace, id: string, open: boolean) {
  const expanded = readExpanded(space);
  if (expanded.has(id) === open) return;
  if (open) expanded.add(id);
  else expanded.delete(id);
  space.putSetting(
    "expanded",
    [...expanded].filter((page) => space.page(page)),
  );
}

export function PageTree({ space, openId, onOpen, onMove, onAdd, onMenu, part, label, drag, setDrag }: Props) {
  const t = useTranslate();
  const { version } = space;
  const nodes = useMemo(() => visibleNodes(space, readExpanded(space), part), [space, version, part]);
  const [focusId, setFocusId] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const cancelDrag = useRef<() => void>(undefined);
  useEffect(() => () => cancelDrag.current?.(), []);

  const tabStop = [focusId, openId].find((id) => nodes.some((n) => n.page.id === id)) ?? nodes[0]?.page.id;
  useReveal(list, nodes.findIndex((node) => node.page.id === openId), nodes.length, openId);
  const seen = useVisible(list, nodes.length, undefined, "[data-scroll]");
  const { from, to } = nodes.length > MOST_DRAWN ? seen : { from: 0, to: nodes.length };
  // Klavyenin durduğu satır görünmese de çizilir; yoksa odak kaybolur, ağaca Tab ile girilemez.
  const drawn = nodes.flatMap((node, at) => ((at >= from && at < to) || node.page.id === tabStop ? [{ node, at }] : []));
  const rowOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);
  const focus = (id: string | undefined) => {
    if (!id) return;
    flushSync(() => setFocusId(id));
    rowOf(id)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent, at: number) => {
    if (event.target !== event.currentTarget || commandKey(event)) return;
    const { page, open, hasChildren, depth } = nodes[at]!;
    const { key } = event;
    if (event.altKey) {
      const direction = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "out", ArrowRight: "in" } as const;
      if (!(key in direction)) return;
      event.preventDefault();
      const target = keyboardTarget(space, page.id, direction[key as keyof typeof direction], part);
      if (target) onMove(page.id, target);
      requestAnimationFrame(() => focus(page.id));
      return;
    }
    if (key === "ArrowDown") focus(nodes[at + 1]?.page.id);
    else if (key === "ArrowUp") focus(nodes[at - 1]?.page.id);
    else if (key === "Home") focus(nodes[0]?.page.id);
    else if (key === "End") focus(nodes.at(-1)?.page.id);
    else if (key === "ArrowRight" && hasChildren) {
      if (open) focus(nodes[at + 1]?.page.id);
      else setExpanded(space, page.id, true);
    } else if (key === "ArrowLeft") {
      if (open) setExpanded(space, page.id, false);
      else if (depth > 0) focus(space.parentOf(page) ?? undefined);
    } else if (key === "Enter" || key === " ") onOpen(page.id);
    else if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      const box = event.currentTarget.getBoundingClientRect();
      onMenu(page.id, { x: box.left + 24, y: box.bottom });
    } else return;
    event.preventDefault();
  };

  const onPointerDown = (event: PointerEvent, id: string) => {
    // Parmakla kaydırırken sayfa yerinden oynamasın; telefonda menüdeki "Şuraya taşı" kullanılır.
    if (event.button !== 0 || event.pointerType === "touch" || (event.target as Element).closest("button")) return;
    const start = { x: event.clientX, y: event.clientY };
    const scroller = list.current!.closest<HTMLElement>("[data-scroll]");
    let now: Drag | undefined;
    let frame = 0;

    const update = (x: number, y: number) => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-id]");
      const tree = row?.closest<HTMLElement>("[data-tree]");
      now = { id, from: part, x, y };
      if (row && tree && scroller?.contains(tree)) {
        const box = row.getBoundingClientRect();
        const share = (y - box.top) / box.height;
        now.into = tree.dataset.tree as TreePart;
        now.over = row.dataset.id;
        // Sabitlenenlerin sırası sürüklemeyle değişmez; üstlerine bırakılan içlerine girer.
        const only = now.into === "pinned" && row.ariaLevel === "1";
        now.zone = only || (share >= 0.28 && share <= 0.72) ? "inside" : share < 0.28 ? "before" : "after";
      }
      setDrag(now);
    };
    const scroll = () => {
      if (now && scroller) {
        const box = scroller.getBoundingClientRect();
        const by = now.y < box.top + SCROLL_EDGE ? -8 : now.y > box.bottom - SCROLL_EDGE ? 8 : 0;
        const before = scroller.scrollTop;
        scroller.scrollTop += by;
        if (scroller.scrollTop !== before) update(now.x, now.y);
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: globalThis.PointerEvent) => {
      if (!now) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_START) return;
        frame = requestAnimationFrame(scroll);
      }
      e.preventDefault();
      update(e.clientX, e.clientY);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("blur", stop);
      removeEventListener("keydown", escape, true);
      cancelDrag.current = undefined;
      setDrag(undefined);
    };
    const up = () => {
      const dropped = now;
      stop();
      if (!dropped) return;
      // Bırakmanın ardından gelen tıklama sayfayı açmasın.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true));
      const target = targetOf(dropped);
      if (target) onMove(id, target);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !now) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    cancelDrag.current = stop;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("blur", stop);
    addEventListener("keydown", escape, true);
  };

  const targetOf = ({ id, into, over, zone }: Drag) => {
    const node = visibleNodes(space, readExpanded(space), into).find((n) => n.page.id === over);
    if (into === "pinned" && node?.depth === 0 && node.page.kind === DATABASE) return undefined;
    return node && zone && dropTarget(space, id, node, zone);
  };
  const allowed = drag?.into === part && targetOf(drag);
  const now: RowActions = {
    open: onOpen,
    menu: onMenu,
    add: onAdd,
    focus: setFocusId,
    press: onPointerDown,
    fold: (id, open) => setExpanded(space, id, open),
    key: (event, id) => {
      const at = nodes.findIndex((node) => node.page.id === id);
      if (at >= 0) onKeyDown(event, at);
    },
  };
  const latest = useRef(now);
  latest.current = now;
  /** Kendisi hiç değişmez, hep son işlevleri çağırır; satırlar boşuna yeniden çizilmez. */
  const actions = useMemo<RowActions>(
    () => ({
      open: (id) => latest.current.open(id),
      menu: (id, anchor) => latest.current.menu(id, anchor),
      add: (id) => latest.current.add(id),
      focus: (id) => latest.current.focus(id),
      press: (event, id) => latest.current.press(event, id),
      fold: (id, open) => latest.current.fold(id, open),
      key: (event, id) => latest.current.key(event, id),
    }),
    [],
  );
  const moving = drag && space.page(drag.id);

  return (
    <div ref={list} role="tree" data-tree={part} aria-label={label} className={drag ? "tree dragging" : "tree"} style={{ height: `calc(${nodes.length} * var(--row-height))`, paddingTop: `calc(${from} * var(--row-height))` }}>
      {drawn.map(({ node: { page, depth, open, hasChildren, place, siblings }, at }) => (
        <TreeRow
          key={page.id}
          page={page}
          depth={depth}
          open={open}
          hasChildren={hasChildren}
          place={place}
          siblings={siblings}
          away={at < from || at >= to ? at : undefined}
          stop={page.id === tabStop}
          selected={page.id === openId && !(part === "pages" && page.pinned)}
          drop={allowed && drag?.over === page.id ? drag.zone : undefined}
          actions={actions}
        />
      ))}
      {drag?.from === part && moving && (
        <div className="drag-ghost" style={{ left: drag.x + 10, top: drag.y + 6 }} aria-hidden>
          <PageIcon value={moving.icon} />
          {moving.title || t("page.untitled")}
        </div>
      )}
    </div>
  );
}

interface RowActions {
  open: (id: string) => void;
  menu: (id: string, anchor: Anchor) => void;
  add: (id: string) => void;
  focus: (id: string) => void;
  press: (event: PointerEvent, id: string) => void;
  fold: (id: string, open: boolean) => void;
  key: (event: KeyboardEvent, id: string) => void;
}

interface RowProps {
  page: Page;
  depth: number;
  open: boolean;
  hasChildren: boolean;
  place: number;
  siblings: number;
  /** Görünen satırların dışında kalıyorsa ağaçtaki yeri. */
  away?: number;
  /** Sekme tuşuyla gelinen satır. */
  stop: boolean;
  selected: boolean;
  drop?: Zone;
  actions: RowActions;
}

/** Binlerce sayfada her tuşta bütün ağaç çizilmesin diye yalnız kendisi değişen satır çizilir. */
const TreeRow = memo(function TreeRow({ page, depth, open, hasChildren, place, siblings, away, stop, selected, drop, actions }: RowProps) {
  const t = useTranslate();
  const { id } = page;
  return (
    <div
      role="treeitem"
      data-id={id}
      className="row tree-row"
      style={{ "--depth": Math.min(depth, DEEPEST_INDENT), ...(away !== undefined && { position: "absolute", top: `calc(${away} * var(--row-height))` }) } as CSSProperties}
      tabIndex={stop ? 0 : -1}
      aria-level={depth + 1}
      aria-posinset={place}
      aria-setsize={siblings}
      aria-expanded={hasChildren ? open : undefined}
      aria-selected={selected}
      // Yoksa ekran okuyucu satırın içindeki düğmeleri de adına katar.
      aria-label={page.title || t("page.untitled")}
      data-drop={drop}
      onClick={() => actions.open(id)}
      onFocus={() => actions.focus(id)}
      onKeyDown={(event) => actions.key(event, id)}
      onPointerDown={(event) => actions.press(event, id)}
      onContextMenu={(event) => {
        event.preventDefault();
        actions.menu(id, { x: event.clientX, y: event.clientY });
      }}
    >
      <span className="tree-icon">
        <PageIcon value={page.icon} />
        {hasChildren && (
          <button
            type="button"
            tabIndex={-1}
            className="tree-caret"
            aria-label={t(open ? "tree.collapse" : "tree.expand")}
            onClick={(event) => {
              event.stopPropagation();
              actions.fold(id, !open);
            }}
          >
            <CaretRight weight="bold" />
          </button>
        )}
      </span>
      <span className="tree-title">{page.title || t("page.untitled")}</span>
      <span className="tree-tools">
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("page.menu")}
          onClick={(event) => {
            event.stopPropagation();
            const box = event.currentTarget.getBoundingClientRect();
            actions.menu(id, { x: box.left, y: box.bottom + 4 });
          }}
        >
          <DotsThree weight="bold" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={t("page.addInside")}
          onClick={(event) => {
            event.stopPropagation();
            actions.add(id);
          }}
        >
          <Plus />
        </button>
      </span>
    </div>
  );
});
