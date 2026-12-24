import { CaretRight, DotsThree, Plus } from "@phosphor-icons/react";
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import type { Workspace } from "../store/workspace";
import type { Anchor } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { dropTarget, keyboardTarget, type Target, visibleNodes, type Zone } from "./tree";

interface Props {
  space: Workspace;
  openId: string | null;
  onOpen: (id: string) => void;
  onMove: (id: string, target: Target) => void;
  onAdd: (parent: string) => void;
  onMenu: (id: string, anchor: Anchor) => void;
}

type Drag = { id: string; x: number; y: number; over?: string; zone?: Zone };

const DRAG_START = 5;
const SCROLL_EDGE = 32;
/** Daha derindeki sayfalar da aynı girintide durur; yoksa adlarına yer kalmaz. */
const DEEPEST_INDENT = 7;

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

export function PageTree({ space, openId, onOpen, onMove, onAdd, onMenu }: Props) {
  const t = useTranslate();
  const { version } = space;
  const nodes = useMemo(() => visibleNodes(space, readExpanded(space)), [space, version]);
  const [focusId, setFocusId] = useState<string>();
  const [drag, setDrag] = useState<Drag>();
  const list = useRef<HTMLDivElement>(null);
  const cancelDrag = useRef<() => void>(undefined);
  useEffect(() => () => cancelDrag.current?.(), []);

  const tabStop = [focusId, openId].find((id) => nodes.some((n) => n.page.id === id)) ?? nodes[0]?.page.id;
  const rowOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);
  const focus = (id: string | undefined) => {
    if (!id) return;
    setFocusId(id);
    rowOf(id)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent, at: number) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey) return;
    const { page, open, hasChildren, depth } = nodes[at]!;
    const { key } = event;
    if (event.altKey) {
      const direction = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "out", ArrowRight: "in" } as const;
      if (!(key in direction)) return;
      event.preventDefault();
      const target = keyboardTarget(space, page.id, direction[key as keyof typeof direction]);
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
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    const start = { x: event.clientX, y: event.clientY };
    const scroller = list.current!.closest<HTMLElement>("[data-scroll]");
    let now: Drag | undefined;
    let frame = 0;

    const update = (x: number, y: number) => {
      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-id]");
      now = { id, x, y };
      if (row && list.current?.contains(row)) {
        const box = row.getBoundingClientRect();
        const part = (y - box.top) / box.height;
        now.over = row.dataset.id;
        now.zone = part < 0.28 ? "before" : part > 0.72 ? "after" : "inside";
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

  const targetOf = ({ id, over, zone }: Drag) => {
    const node = visibleNodes(space, readExpanded(space)).find((n) => n.page.id === over);
    return node && zone && dropTarget(space, id, node, zone);
  };
  const allowed = drag && targetOf(drag);
  const moving = drag && space.page(drag.id);

  return (
    <div ref={list} role="tree" aria-label={t("sidebar.pages")} className={drag ? "tree dragging" : "tree"}>
      {nodes.map(({ page, depth, open, hasChildren }, at) => (
        <div
          key={page.id}
          role="treeitem"
          data-id={page.id}
          className="row tree-row"
          style={{ paddingInlineStart: `calc(var(--sidebar-gap) + ${Math.min(depth, DEEPEST_INDENT)} * var(--tree-indent))` }}
          tabIndex={page.id === tabStop ? 0 : -1}
          aria-level={depth + 1}
          aria-expanded={hasChildren ? open : undefined}
          aria-selected={page.id === openId}
          data-drop={allowed && drag?.over === page.id ? drag.zone : undefined}
          onClick={() => onOpen(page.id)}
          onFocus={() => setFocusId(page.id)}
          onKeyDown={(event) => onKeyDown(event, at)}
          onPointerDown={(event) => onPointerDown(event, page.id)}
          onContextMenu={(event) => {
            event.preventDefault();
            onMenu(page.id, { x: event.clientX, y: event.clientY });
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
                  setExpanded(space, page.id, !open);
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
                onMenu(page.id, { x: box.left, y: box.bottom + 4 });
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
                onAdd(page.id);
              }}
            >
              <Plus />
            </button>
          </span>
        </div>
      ))}
      {drag && moving && (
        <div className="drag-ghost" style={{ left: drag.x + 10, top: drag.y + 6 }} aria-hidden>
          <PageIcon value={moving.icon} />
          {moving.title || t("page.untitled")}
        </div>
      )}
    </div>
  );
}
