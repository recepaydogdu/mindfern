import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { mainKey } from "../actions/modifier";

export interface Intent {
  /** ⌘ ile tıklama yeni sekmede, ⌥ ile tıklama yanda açar. */
  to: "here" | "tab" | "beside";
  from: "main" | "side";
}

const NONE: Intent = { to: "here", from: "main" };
const EVENTS = ["pointerup", "mouseup", "click", "dblclick", "keydown"];

/**
 * O anda işlenen tıklamanın ya da Enter'ın niyeti. Sayfa açan her yer (yazıdaki bağlantı, ağaç, arama,
 * tahta kartı) aynı kurala uysun diye tek yerde okunur; olay bitince silinir.
 */
export function useIntent(): RefObject<Intent> {
  const intent = useRef<Intent>(NONE);
  useEffect(() => {
    let timer = 0;
    const read = (event: Event) => {
      const pressed = event as MouseEvent & KeyboardEvent;
      const { altKey, key } = pressed;
      const plain = event.type === "keydown" && key !== "Enter";
      const from = (event.target as Element | null)?.closest?.("[data-pane=side]") ? "side" : "main";
      intent.current = { to: plain ? "here" : mainKey(pressed) ? "tab" : altKey ? "beside" : "here", from };
      clearTimeout(timer);
      timer = window.setTimeout(() => (intent.current = NONE));
    };
    for (const name of EVENTS) addEventListener(name, read, true);
    return () => {
      clearTimeout(timer);
      for (const name of EVENTS) removeEventListener(name, read, true);
    };
  }, []);
  return intent;
}

const TRIES = 40;

/** Sekmeye ya da sayfaya dönünce, bırakılan yere kaydırır. */
export function useScrollMemory(key: string, skip: boolean): RefObject<HTMLElement | null> {
  const pane = useRef<HTMLElement>(null);
  const places = useRef(new Map<string, number>());
  const now = useRef(key);
  now.current = key;
  useEffect(() => {
    const element = pane.current!;
    const remember = ({ target }: Event) => {
      if (target instanceof Element && target.matches(".paper-scroll")) places.current.set(now.current, target.scrollTop);
    };
    element.addEventListener("scroll", remember, true);
    return () => element.removeEventListener("scroll", remember, true);
  }, []);
  useLayoutEffect(() => {
    const top = places.current.get(key);
    if (!top || skip) return;
    let frame = 0;
    let tries = 0;
    // İçerik sonradan geldiği için sayfa uzayana kadar birkaç kare beklenir.
    const settle = () => {
      const scroller = pane.current?.querySelector(".paper-scroll");
      if (scroller) scroller.scrollTop = top;
      if ((!scroller || Math.abs(scroller.scrollTop - top) > 1) && ++tries < TRIES) frame = requestAnimationFrame(settle);
    };
    settle();
    const stop = () => cancelAnimationFrame(frame);
    addEventListener("wheel", stop, { once: true, passive: true });
    return () => {
      stop();
      removeEventListener("wheel", stop);
    };
  }, [key]);
  return pane;
}
