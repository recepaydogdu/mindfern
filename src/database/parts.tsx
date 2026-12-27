import {
  At,
  CalendarBlank,
  CalendarDots,
  CheckSquare,
  Clock,
  Hash,
  type Icon,
  Kanban,
  LinkSimple,
  List,
  ListChecks,
  Paperclip,
  Phone,
  PencilSimple,
  Question,
  SquaresFour,
  Table,
  Tag,
  TextT,
  CircleHalf,
  ArrowsLeftRight,
  ChartBar,
  ChartBarHorizontal,
  Function as FunctionGlyph,
  IdentificationBadge,
  ListMagnifyingGlass,
  Textbox,
  User,
} from "@phosphor-icons/react";
import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import type { Field, FieldType, Option, ViewType } from "./model";

export const FIELD_ICONS: Record<FieldType, Icon> = {
  text: TextT,
  number: Hash,
  select: Tag,
  multi: ListChecks,
  status: CircleHalf,
  date: CalendarBlank,
  check: CheckSquare,
  files: Paperclip,
  url: LinkSimple,
  email: At,
  phone: Phone,
  person: User,
  relation: ArrowsLeftRight,
  rollup: ListMagnifyingGlass,
  formula: FunctionGlyph,
  serial: IdentificationBadge,
  created: Clock,
  edited: PencilSimple,
};
export const VIEW_ICONS: Record<ViewType, Icon> = {
  table: Table,
  board: Kanban,
  calendar: CalendarDots,
  timeline: ChartBarHorizontal,
  list: List,
  gallery: SquaresFour,
  chart: ChartBar,
  form: Textbox,
};

export function FieldIcon({ type }: { type: string }) {
  const Drawn = FIELD_ICONS[type as FieldType] ?? Question;
  return <Drawn aria-hidden />;
}
export const viewLabel = (type: string): MessageKey => (type in VIEW_ICONS ? `view.${type as ViewType}` : "view.unknown");

export const originOf = ({ type, origin }: Pick<Field, "type" | "origin">) => origin ?? type;

export function Chip({ option, dot, person }: { option: Option; dot?: boolean; person?: boolean }) {
  return (
    <span className="chip" style={{ "--chip": `var(--tag-${option.color})` } as React.CSSProperties}>
      {dot && <i data-state={option.done ? "done" : option.color === "gray" ? "new" : "going"} />}
      {person && <b aria-hidden>{[...option.name][0]?.toLocaleUpperCase()}</b>}
      {option.name}
    </span>
  );
}

/** Açılan sayfanın satırı kenar çubuğunda görünmüyorsa oraya kaydırır. */
export function useReveal(box: RefObject<HTMLElement | null>, at: number, count: number, id: string | null) {
  const listed = at >= 0;
  useEffect(() => {
    const list = box.current;
    const scroller = list?.closest<HTMLElement>("[data-scroll]");
    if (!list || !scroller || !listed) return;
    const [bounds, area] = [list.getBoundingClientRect(), scroller.getBoundingClientRect()];
    const height = bounds.height / count;
    const top = bounds.top + at * height;
    if (top < area.top) scroller.scrollTop += top - area.top - height;
    else if (top + height > area.bottom) scroller.scrollTop += top + height - area.bottom + height;
    // Yalnız başka sayfa açılınca; liste sonradan değişince kullanıcının kaydırdığı yer bozulmaz.
  }, [box, id, listed]);
}

/**
 * Kutunun, içinde bulunduğu kaydırılan alana göre görünen satırları. Geri kalanı çizilmez.
 * Satır yüksekliği verilmezse kutunun boyundan bulunur.
 */
export function useVisible(box: RefObject<HTMLElement | null>, count: number, height?: number, area = ".paper-scroll"): { from: number; to: number } {
  const [range, setRange] = useState({ from: 0, to: Math.min(count, 40) });
  useLayoutEffect(() => {
    const scroller = box.current?.closest<HTMLElement>(area);
    if (!scroller) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (!box.current) return;
      const bounds = box.current.getBoundingClientRect();
      const top = bounds.top - scroller.getBoundingClientRect().top;
      const row = height ?? (bounds.height / count || 1);
      const step = 10;
      // Adım adım büyür; her pikselde yeniden çizilmez.
      const from = Math.max(0, Math.floor(-top / row / step) * step - step);
      const to = Math.min(count, Math.ceil((scroller.clientHeight - top) / row / step) * step + step);
      setRange((old) => (old.from === from && old.to === to ? old : { from, to: Math.max(from, to) }));
    };
    const later = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    const watch = new ResizeObserver(later);
    watch.observe(scroller);
    watch.observe(box.current!.parentElement!);
    if (height === undefined) watch.observe(box.current!);
    scroller.addEventListener("scroll", later, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      scroller.removeEventListener("scroll", later);
    };
  }, [box, count, height, area]);
  return { from: Math.min(range.from, count), to: Math.min(range.to, count) };
}

const DRAG_START = 5;
const EDGE = 44;

export interface Dragging<T> {
  x: number;
  y: number;
  target: T | undefined;
}

/**
 * Fareyle sürükleme. `find` imlecin altındaki yeri bulur; bırakınca `drop` çağrılır.
 * Esc vazgeçirir; kenara yaklaşınca kaydırılan alan kayar.
 */
export function useDrag<T>(find: (x: number, y: number, id: string) => T | undefined, drop: (id: string, target: T) => void) {
  const [drag, setDrag] = useState<Dragging<T> & { id: string }>();
  const latest = useRef({ find, drop });
  latest.current = { find, drop };
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);

  const start = (event: ReactPointerEvent, id: string) => {
    if (event.button !== 0 || (event.target as Element).closest("button:not([data-drag]), input, a, dialog")) return;
    const from = { x: event.clientX, y: event.clientY };
    const element = event.currentTarget as HTMLElement;
    // Parmakla kaydırırken kart yerinden oynamasın; parmak yalnız bunun için ayrılmış tutamaçlardan tutar.
    if (event.pointerType === "touch" && getComputedStyle(element).touchAction !== "none") return;
    let now: (Dragging<T> & { id: string }) | undefined;
    let frame = 0;
    const update = (x: number, y: number) => setDrag((now = { id, x, y, target: latest.current.find(x, y, id) }));
    const scroll = () => {
      if (now) {
        let moved = false;
        for (const [selector, side] of [[".paper-scroll", "y"], ["[data-scroll-x]", "x"]] as const) {
          const area = element.closest<HTMLElement>(selector);
          if (!area) continue;
          const box = area.getBoundingClientRect();
          const [at, low, high] = side === "y" ? [now.y, box.top, box.bottom] : [now.x, box.left, box.right];
          const by = at < low + EDGE ? -10 : at > high - EDGE ? 10 : 0;
          if (!by) continue;
          const key = side === "y" ? "scrollTop" : "scrollLeft";
          const before = area[key];
          area[key] += by;
          moved ||= area[key] !== before;
        }
        if (moved) update(now.x, now.y);
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      if (!now) {
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_START) return;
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
      cancel.current = undefined;
      setDrag(undefined);
    };
    const up = () => {
      const done = now;
      stop();
      if (!done) return;
      // Bırakmanın ardından gelen tıklama satırı açmasın.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true));
      if (done.target !== undefined) latest.current.drop(id, done.target);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !now) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    cancel.current = stop;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("blur", stop);
    addEventListener("keydown", escape, true);
  };
  return { drag, start };
}

export function Ghost({ x, y, children }: { x: number; y: number; children: React.ReactNode }) {
  return (
    <div className="drag-ghost" style={{ left: x + 10, top: y + 6 }} aria-hidden>
      {children}
    </div>
  );
}
