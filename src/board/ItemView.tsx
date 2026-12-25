import { memo, useLayoutEffect, useRef } from "react";
import { useTranslate } from "../i18n";
import { fileUrl } from "../store/backend";
import type { Page } from "../store/types";
import { PageIcon } from "../ui/PageIcon";
import { type Arrow, arrowRoute, type Box, isWritten, type Rect, type Route, strokePath } from "./model";

export const curve = ({ from, to, a, b }: Route) => `M${from.x} ${from.y}C${a.x} ${a.y} ${b.x} ${b.y} ${to.x} ${to.y}`;

/** Ok ucu; eğrinin bittiği yöne bakar. */
export function head({ to, b }: Route, size = 9): string {
  const angle = Math.atan2(to.y - b.y, to.x - b.x);
  const wing = (turn: number) => `${to.x - size * Math.cos(angle + turn)} ${to.y - size * Math.sin(angle + turn)}`;
  return `M${wing(0.5)}L${to.x} ${to.y}L${wing(-0.5)}`;
}

interface BoxProps {
  box: Box;
  chosen: boolean;
  /** Okun bağlanacağı kutu. */
  aimed: boolean;
  editing: boolean;
  /** Kutu sayfa kartıysa sayfanın kendisi. */
  page?: Page;
  onText: (id: string, text: string, height: number) => void;
}

export const BoxView = memo(function BoxView({ box, chosen, aimed, editing, page, onText }: BoxProps) {
  const t = useTranslate();
  const { id, type, x, y, w, h, text = "" } = box;
  return (
    <div
      className="board-item"
      data-item={id}
      data-type={type}
      data-fill={box.color}
      data-size={box.size}
      data-chosen={chosen ? "" : undefined}
      data-aimed={aimed ? "" : undefined}
      style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h }}
    >
      {type === "draw" && (
        <svg aria-hidden>
          <path className="stroke-hit" d={strokePath(box)} />
          <path className="stroke" d={strokePath(box)} />
        </svg>
      )}
      {type === "image" && <img src={fileUrl(box.file!)} alt="" draggable={false} />}
      {type === "page" && (
        <span className="board-page-card">
          <PageIcon value={page?.icon ?? null} />
          <span>{page && page.trashed_at === null ? page.title || t("page.untitled") : t("editor.pageGone")}</span>
        </span>
      )}
      {isWritten(box) && (editing ? <Writing box={box} onText={onText} /> : <div className="board-text">{text}</div>)}
    </div>
  );
});

/** Kutunun içindeki yazma alanı; yazı uzadıkça kutu büyür. */
function Writing({ box, onText }: { box: Box; onText: BoxProps["onText"] }) {
  const t = useTranslate();
  const field = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const area = field.current!;
    area.style.height = "0";
    const { scrollHeight } = area;
    area.style.height = `${scrollHeight}px`;
    return scrollHeight;
  };
  useLayoutEffect(() => {
    const area = field.current!;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  useLayoutEffect(() => void fit(), [box.text, box.w, box.size]);
  return (
    <textarea
      ref={field}
      className="board-text"
      rows={1}
      aria-label={t("board.text")}
      placeholder={box.type === "text" ? t("board.write") : undefined}
      value={box.text ?? ""}
      onChange={(event) => onText(box.id, event.target.value, fit())}
    />
  );
}

interface ArrowProps {
  arrow: Arrow;
  from: Rect | undefined;
  to: Rect | undefined;
  twin: boolean;
  chosen: boolean;
  editing: boolean;
  onText: (id: string, text: string, height: number) => void;
  onDone: () => void;
}

export const ArrowView = memo(function ArrowView({ arrow, from, to, twin, chosen, editing, onText, onDone }: ArrowProps) {
  const t = useTranslate();
  const boxes = new Map<string, Box>();
  if ("item" in arrow.from) boxes.set(arrow.from.item, from as Box);
  if ("item" in arrow.to) boxes.set(arrow.to.item, to as Box);
  const path = arrowRoute(arrow, boxes, twin);
  const { x, y } = path.middle;
  return (
    <div className="board-arrow" data-item={arrow.id} data-fill={arrow.color} data-chosen={chosen ? "" : undefined}>
      <svg aria-hidden>
        <path className="stroke-hit" d={curve(path)} />
        <path className="stroke" d={curve(path)} />
        <path className="stroke" d={head(path)} />
      </svg>
      {(arrow.text || editing) && (
        <span className="board-label" style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}>
          {editing ? (
            <input
              autoFocus
              aria-label={t("board.label")}
              size={Math.max(6, arrow.text?.length ?? 0)}
              value={arrow.text ?? ""}
              onChange={(event) => onText(arrow.id, event.target.value, 0)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                onDone();
              }}
            />
          ) : (
            arrow.text
          )}
        </span>
      )}
    </div>
  );
});
