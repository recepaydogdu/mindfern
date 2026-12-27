import { Plus, X } from "@phosphor-icons/react";
import { type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import type { Anchor } from "../ui/Menu";

export interface TabLabel {
  id: string;
  title: string;
  icon: ReactNode;
}

interface Props {
  tabs: readonly TabLabel[];
  active: string;
  /** Çekmece açıkken arkada kalır. */
  inert?: boolean;
  onPick: (id: string) => void;
  onClose: (id: string) => void;
  onMove: (id: string, to: number) => void;
  onNew: () => void;
  onMenu: (id: string, anchor: Anchor) => void;
}

const PULL = 5;

/** Açık sekmeler. Tek sekmede hiç görünmez. */
export function TabBar({ tabs, active, inert, onPick, onClose, onMove, onNew, onMenu }: Props) {
  const t = useTranslate();
  const list = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<string>();
  const latest = useRef({ tabs, onMove });
  latest.current = { tabs, onMove };
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);

  const drag = (start: ReactPointerEvent, id: string) => {
    let pulled = false;
    const move = (event: PointerEvent) => {
      if (!pulled && Math.abs(event.clientX - start.clientX) < PULL) return;
      pulled = true;
      setDragged(id);
      const boxes = [...list.current!.querySelectorAll("[role=tab]")].map((tab) => tab.getBoundingClientRect());
      const from = latest.current.tabs.findIndex((tab) => tab.id === id);
      // Komşunun ortası geçilince yer değiştirilir; eni farklı sekmeler titremez.
      let to = from;
      while (to > 0 && event.clientX < boxes[to - 1]!.left + boxes[to - 1]!.width / 2) to--;
      while (to < boxes.length - 1 && event.clientX > boxes[to + 1]!.left + boxes[to + 1]!.width / 2) to++;
      if (to !== from) latest.current.onMove(id, to);
    };
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      setDragged(undefined);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };

  return (
    <div className="tabs" data-tauri-drag-region inert={inert}>
      <div ref={list} className="tabs-list" role="tablist" aria-label={t("tabs.label")}>
        {tabs.map(({ id, title, icon }, index) => (
          <div
            key={id}
            role="tab"
            className="tab"
            aria-selected={id === active}
            tabIndex={id === active ? 0 : -1}
            title={title}
            data-dragged={id === dragged ? "" : undefined}
            onPointerDown={(event) => {
              if (event.button !== 0 || (event.target as Element).closest("button")) return;
              onPick(id);
              drag(event, id);
            }}
            onAuxClick={(event) => event.button === 1 && onClose(id)}
            onContextMenu={(event) => {
              event.preventDefault();
              onMenu(id, { x: event.clientX, y: event.clientY });
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
              const box = event.currentTarget.getBoundingClientRect();
              if (by && event.altKey) onMove(id, index + by);
              else if (by) {
                const next = (index + by + tabs.length) % tabs.length;
                onPick(tabs[next]!.id);
                (list.current!.querySelectorAll("[role=tab]")[next] as HTMLElement).focus();
              } else if (event.key === "Delete" || event.key === "Backspace") onClose(id);
              else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) onMenu(id, { x: box.left, y: box.bottom + 4 });
              else return;
              event.preventDefault();
            }}
          >
            {icon}
            <span>{title}</span>
            <button type="button" className="icon-button" tabIndex={-1} aria-label={t("tabs.close", { title })} onClick={() => onClose(id)}>
              <X />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="icon-button" aria-label={t("action.newTab")} title={t("action.newTab")} onClick={onNew}>
        <Plus />
      </button>
    </div>
  );
}
