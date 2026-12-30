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
import { onTouch } from "../shell/device";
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
/** Bu kadar (ms) kıpırdamadan duran parmak tuttuğunu kaldırır; daha önce kayan parmak kaydırır. */
const HOLD = 340;
/** Kaldırdığını oynatmadan bırakan parmak bu kadar durduysa menü ister; daha azı dokunmadır. */
const LONG = 500;
/** Duran parmak da bu kadar oynar. */
const SLOP = 9;

export interface Dragging<T> {
  x: number;
  y: number;
  touch: boolean;
  target: T | undefined;
}

/**
 * Fareyle sürükleme. `find` imlecin altındaki yeri bulur; bırakınca `drop` çağrılır.
 * Esc vazgeçirir; kenara yaklaşınca kaydırılan alan kayar.
 * `hold` verilirse o alanda parmakla da, basılı tutunca başlar; ikinci parmak vazgeçirir, oynatmadan bırakmak `menu`yü açar.
 */
export function useDrag<T>(
  find: (x: number, y: number, id: string, touch: boolean) => T | undefined,
  drop: (id: string, target: T, touch: boolean) => void,
  hold?: { area: RefObject<HTMLElement | null>; menu: (id: string, at: { x: number; y: number }) => void },
) {
  const [drag, setDrag] = useState<Dragging<T> & { id: string }>();
  const latest = useRef({ find, drop, hold });
  latest.current = { find, drop, hold };
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);
  /** Parmak bir şey kaldırdı; ekrandan çekilene dek sayfa onunla kaymaz, dokunma da sayılmaz. */
  const lifted = useRef(false);
  const area = hold?.area;
  useEffect(() => {
    const box = onTouch() ? area?.current : undefined;
    if (!box) return;
    // WebKit kaydırmayı yalnız parmak değmeden önce konmuş dinleyiciye durdurtur; bu yüzden hep durur.
    const keep = (e: TouchEvent) => {
      if (e.type !== "touchstart" && lifted.current && e.cancelable) e.preventDefault();
      if (e.type === "touchmove") return;
      // Alanda önceden kalan parmak yoksa taşıma bitmiştir; yeni değen parmaklarla sayfa kaydırılır, yakınlaştırılır.
      const fresh = e.type === "touchstart" ? [...e.changedTouches].map(({ identifier }) => identifier) : [];
      lifted.current &&= [...e.touches].some(({ identifier, target }) => !fresh.includes(identifier) && box.contains(target as Node));
    };
    const names = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
    for (const name of names) box.addEventListener(name, keep, { passive: name === "touchstart" });
    return () => names.forEach((name) => box.removeEventListener(name, keep));
  }, [area]);

  const start = (event: ReactPointerEvent, id: string) => {
    if (event.button !== 0 || (event.target as Element).closest("button:not([data-drag]), input, a, dialog")) return;
    const from = { x: event.clientX, y: event.clientY };
    const element = event.currentTarget as HTMLElement;
    // Parmakla kaydırırken kart yerinden oynamasın; parmak yalnız bunun için ayrılmış tutamaçlardan tutar.
    const touch = event.pointerType === "touch";
    const held = touch && getComputedStyle(element).touchAction !== "none";
    if (held && !(hold && onTouch() && event.isPrimary)) return;
    let now: (Dragging<T> & { id: string }) | undefined;
    let moved = false;
    let frame = 0;
    const update = (x: number, y: number) => setDrag((now = { id, x, y, touch, target: latest.current.find(x, y, id, touch) }));
    let last = from;
    const lift = () => {
      lifted.current = true;
      navigator.vibrate?.(12);
      update(last.x, last.y);
    };
    const timer = held ? setTimeout(lift, HOLD) : undefined;
    const scroll = () => {
      if (now) {
        let scrolled = false;
        for (const [selector, side] of [[".paper-scroll", "y"], ["[data-scroll-x]", "x"]] as const) {
          const area = element.closest<HTMLElement>(selector);
          if (!area) continue;
          const box = area.getBoundingClientRect();
          const [at, low, high] = side === "y" ? [now.y, box.top, box.bottom] : [now.x, box.left, box.right];
          const deep = at < low + EDGE ? at - low - EDGE : at > high - EDGE ? at - high + EDGE : 0;
          // Dar ekranda sütun kaçmasın: parmak kenara ne kadar yakınsa o kadar hızlı.
          const by = touch ? Math.max(-10, Math.min(10, Math.trunc(deep / 4))) : Math.sign(deep) * 10;
          if (!by) continue;
          const key = side === "y" ? "scrollTop" : "scrollLeft";
          const before = area[key];
          area[key] += by;
          scrolled ||= area[key] !== before;
        }
        if (scrolled) update(now.x, now.y);
      }
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      if (!moved) {
        last = { x: e.clientX, y: e.clientY };
        if (Math.hypot(last.x - from.x, last.y - from.y) < (held ? SLOP : DRAG_START)) return;
        // Kaldırmadan kayan parmak sayfayı kaydırıyordur.
        if (held && !now) return stop();
        moved = true;
        frame = requestAnimationFrame(scroll);
      }
      e.preventDefault();
      update(e.clientX, e.clientY);
    };
    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("blur", stop);
      removeEventListener("keydown", escape, true);
      removeEventListener("pointerdown", stop, true);
      removeEventListener("contextmenu", ask, true);
      cancel.current = undefined;
      setDrag(undefined);
    };
    const up = (e: PointerEvent) => {
      const done = now;
      stop();
      if (!done) return;
      if (!moved) {
        if (e.timeStamp - event.timeStamp >= LONG) latest.current.hold?.menu(id, last);
        // Biraz uzun süren dokunma da kartı açar.
        else lifted.current = false;
        return;
      }
      // Bırakmanın ardından gelen tıklama satırı açmasın.
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true));
      if (done.target !== undefined) latest.current.drop(id, done.target, touch);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !now) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    // Android basılı tutunca kendisi de menü ister; kalkan kartınki bırakınca açılır.
    const ask = (e: Event) => {
      if (!now) return stop();
      e.preventDefault();
      e.stopPropagation();
    };
    cancel.current = stop;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("blur", stop);
    addEventListener("keydown", escape, true);
    if (!held) return;
    addEventListener("pointerdown", stop, true);
    addEventListener("contextmenu", ask, true);
  };
  return { drag, start };
}

/** Taşınanın adı; parmağın altında kalmasın diye onun üstünde, ekranın dışına taşmadan durur. */
export function Ghost({ x, y, touch = false, children }: { x: number; y: number; touch?: boolean; children: React.ReactNode }) {
  const style = touch ? { left: x, top: y - 64, transform: `translateX(${(-100 * x) / innerWidth}%)` } : { left: x + 10, top: y + 6 };
  return (
    <div className="drag-ghost" style={style} aria-hidden>
      {children}
    </div>
  );
}
