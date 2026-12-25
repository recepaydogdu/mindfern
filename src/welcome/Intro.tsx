import { useEffect } from "react";

const LASTS_MS = 1500;
/** Hareket azaltılmışsa açılış sahnesi hiç görünmez. */
export const canPlay = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Açılışta logonun bir çizgide çizilmesi. Tıklama ya da herhangi bir tuş geçer. */
export function Intro({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, LASTS_MS);
    addEventListener("keydown", onDone);
    addEventListener("pointerdown", onDone);
    return () => {
      clearTimeout(timer);
      removeEventListener("keydown", onDone);
      removeEventListener("pointerdown", onDone);
    };
  }, [onDone]);
  return (
    <div className="intro" aria-hidden>
      <svg viewBox="0 0 256 256">
        <path pathLength={1} d="M206 164V196A22 22 0 0 1 184 218H72A22 22 0 0 1 50 196V72A22 22 0 0 1 72 50H164A42 42 0 0 1 206 92V96A33 33 0 0 1 140 96A12 12 0 0 1 152 84" />
        <path pathLength={1} d="M86 178H146" />
      </svg>
    </div>
  );
}
