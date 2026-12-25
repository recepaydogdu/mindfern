import { type PointerEvent as ReactPointerEvent, useEffect, useState } from "react";
import { useTranslate } from "../i18n";

export const LEAST_WIDTH = 320;
/** Pencerenin en çok bu kadarı. */
export const MOST_SHARE = 0.62;
const KEY_STEP = 24;

const clamp = (width: number) => Math.round(Math.max(LEAST_WIDTH, Math.min(innerWidth * MOST_SHARE, width)));

interface Props {
  width: number | undefined;
  /** `undefined` öntanımlı genişliktir. */
  onChange: (width: number | undefined) => void;
}

/** Sağdaki bölmenin sol kenarı: sürüklenince genişler, çift tıklayınca ilk hâline döner. */
export function Resizer({ width, onChange }: Props) {
  const t = useTranslate();
  const [handle, setHandle] = useState<HTMLElement | null>(null);
  const place = handle?.parentElement;
  useEffect(() => {
    if (!place) return;
    if (width === undefined) place.style.removeProperty("width");
    else place.style.width = `${width}px`;
  }, [place, width]);

  const drag = (start: ReactPointerEvent) => {
    if (start.button !== 0 || !place) return;
    start.preventDefault();
    const from = place.getBoundingClientRect().width;
    let next: number | undefined;
    const move = (event: PointerEvent) => {
      next = clamp(from + start.clientX - event.clientX);
      place.style.width = `${next}px`;
    };
    const stop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      document.documentElement.removeAttribute("data-resizing");
      if (next !== undefined && next !== width) onChange(next);
    };
    document.documentElement.setAttribute("data-resizing", "");
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };

  return (
    <div
      ref={setHandle}
      className="resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("panel.resize")}
      aria-valuemin={LEAST_WIDTH}
      aria-valuenow={width ?? Math.round(place?.getBoundingClientRect().width ?? LEAST_WIDTH)}
      tabIndex={0}
      onPointerDown={drag}
      onDoubleClick={() => onChange(undefined)}
      onKeyDown={(event) => {
        const by = event.key === "ArrowLeft" ? KEY_STEP : event.key === "ArrowRight" ? -KEY_STEP : 0;
        if (!by || !place) return;
        event.preventDefault();
        onChange(clamp(place.getBoundingClientRect().width + by));
      }}
    />
  );
}
