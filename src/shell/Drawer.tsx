import { type ReactNode, useEffect, useRef } from "react";
import { useBackCloses } from "./backLayer";

/** Kapalı çekmece, sol kenarın bu kadarından başlayan kaydırmayla açılır. */
const EDGE = 32;
const PULL = 10;
/** Hızlı bir çekiş (px/ms), yarıya varmadan da yeter. */
const FAST = 0.4;
/** Kendi kaydırması ve çizmesi olan yerler. */
const OWN = ".whiteboard, .ink[data-tool], .map canvas, .sheet, input[type=range]";

interface Props {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Üstünde başka bir bölme açıkken kenardan çekilmez. */
  blocked: boolean;
  label: string;
  children: ReactNode;
}

/** Dar ekranda kenar çubuğu: kenardan kayar, dışına dokununca, Esc ve geri tuşuyla kapanır. */
export function Drawer({ open, onOpen, onClose, blocked, label, children }: Props) {
  const drawer = useRef<HTMLElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  const latest = useRef({ open, onOpen, onClose, blocked });
  latest.current = { open, onOpen, onClose, blocked };
  useBackCloses(open, onClose);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    drawer.current!.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => {
      const lost = document.activeElement === document.body || drawer.current?.contains(document.activeElement);
      if (lost && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      latest.current.onClose();
    };
    addEventListener("keydown", escape);
    return () => removeEventListener("keydown", escape);
  }, [open]);

  useEffect(() => {
    let stop = () => {};
    const start = (event: TouchEvent) => {
      stop();
      const box = drawer.current!;
      const { open, blocked } = latest.current;
      const [touch] = event.touches;
      if (event.touches.length !== 1 || document.querySelector("dialog[open]")) return;
      const target = event.target as Element;
      if (open ? !box.contains(target) && target !== shade.current : blocked || touch!.clientX > EDGE || target.closest(OWN)) return;
      const [x, y] = [touch!.clientX, touch!.clientY];
      const width = box.offsetWidth;
      let [by, last, speed, pulling] = [0, { x, at: event.timeStamp }, 0, false];
      const move = (event: TouchEvent) => {
        // Parmak panoda bir kart taşıyor.
        if (event.defaultPrevented) return stop();
        const { clientX, clientY } = event.touches[0]!;
        by = clientX - x;
        if (!pulling) {
          if (Math.max(Math.abs(by), Math.abs(clientY - y)) < PULL) return;
          // Yukarı aşağı kaydırma listenindir.
          if (event.touches.length > 1 || Math.abs(clientY - y) > Math.abs(by) || by > 0 === open) return stop();
          pulling = true;
          box.dataset.pulled = "";
        }
        if (event.cancelable) event.preventDefault();
        speed = (clientX - last.x) / Math.max(1, event.timeStamp - last.at);
        last = { x: clientX, at: event.timeStamp };
        const at = Math.max(-width, Math.min(0, (open ? 0 : -width) + by));
        box.style.transform = `translateX(${at}px)`;
        shade.current!.style.opacity = `${1 + at / width}`;
      };
      const end = (event: TouchEvent) => {
        const far = Math.abs(by) > width / 2 || (open ? speed < -FAST : speed > FAST);
        const turn = pulling && far && event.type === "touchend";
        stop();
        if (turn) (open ? latest.current.onClose : latest.current.onOpen)();
      };
      stop = () => {
        removeEventListener("touchmove", move);
        removeEventListener("touchend", end);
        removeEventListener("touchcancel", end);
        delete box.dataset.pulled;
        box.style.transform = "";
        shade.current!.style.opacity = "";
        stop = () => {};
      };
      addEventListener("touchmove", move, { passive: false });
      addEventListener("touchend", end);
      addEventListener("touchcancel", end);
    };
    addEventListener("touchstart", start, { passive: true });
    return () => {
      stop();
      removeEventListener("touchstart", start);
    };
  }, []);

  return (
    <>
      <div ref={shade} className="drawer-shade" data-open={open ? "" : undefined} aria-hidden onClick={onClose} />
      <aside
        ref={drawer}
        id="drawer"
        className="sidebar drawer"
        aria-label={label}
        data-open={open ? "" : undefined}
        inert={!open}
      >
        {children}
      </aside>
    </>
  );
}
