import { type RefObject, useEffect, useRef } from "react";
import { commandKey } from "../actions/modifier";

/**
 * Bütün ekranı kaplayan pencerelerin tuşları. Odak düşse de çalışır; tuş arkadaki sayfaya geçmez.
 * Üstünde başka bir pencere açıksa karışmaz. `run` tuşu kullandıysa `true` döndürür.
 */
export function useKeys(box: RefObject<HTMLElement | null>, run: (key: string, event: KeyboardEvent) => boolean) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (commandKey(event) || event.altKey || event.isComposing) return;
      const top = [...document.querySelectorAll("dialog[open]")].at(-1);
      if (top !== box.current?.closest("dialog")) return;
      // Seçili düğmeye boşluk ya da Enter ile basmak o düğmenin işidir.
      const target = event.target as Element | null;
      if ((event.key === " " || event.key === "Enter") && target?.matches?.("button, select, input, a")) return;
      if (target?.matches?.("input") || (target?.matches?.("select") && /^Arrow(Up|Down)$/.test(event.key))) return;
      if (!latest.current(event.key, event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    addEventListener("keydown", pressed, true);
    return () => removeEventListener("keydown", pressed, true);
  }, [box]);
}
