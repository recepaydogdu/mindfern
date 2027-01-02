import "./cards.css";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { useDevice } from "../shell/device";

/** Alan düğmesi: masaüstünde kenar çubuğunda, telefonda sayfanın üstünde. */
export const spaceButton = () => [...document.querySelectorAll<HTMLElement>("[data-space-button]")].find((each) => each.getClientRects().length > 0 && !each.closest("[inert]"));

/** İlk alan kurulunca bir kez: başka alan nereden eklenir. Altındakiler onun boyu kadar aşağı iner, hiçbir düğmeyi örtmez. */
export function SpaceTip({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  // Ekran daralınca alan düğmesi kenar çubuğundan sayfanın üstüne geçer; yer yeniden ölçülür.
  const { narrow } = useDevice();
  const tip = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number; width: number }>();
  useLayoutEffect(() => {
    const measure = () => {
      const button = spaceButton();
      const box = button?.getBoundingClientRect();
      // Kenar çubuğunda onun enine, telefonda ekranın enine sığar.
      const side = button?.closest(".sidebar")?.getBoundingClientRect() ?? { left: 0, width: innerWidth };
      setPlace(box && { top: box.bottom + 11, left: side.left + 12, width: side.width - 24 });
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [narrow]);
  const shown = !!place;
  useLayoutEffect(() => {
    if (!shown) return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty("--tip-room", `${tip.current!.offsetHeight}px`));
    root.style.setProperty("--tip-room", `${tip.current!.offsetHeight}px`);
    watch.observe(tip.current!);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--tip-room");
    };
  }, [shown]);
  useEffect(() => spaceButton()?.focus(), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onClose]);
  if (!place) return null;
  return (
    <div ref={tip} className="space-tip" role="status" style={{ "--tip-top": `${place.top}px`, "--tip-left": `${place.left}px`, "--tip-width": `${place.width}px` } as CSSProperties}>
      <p>{t("pick.tip")}</p>
      <button
        type="button"
        onClick={() => {
          onClose();
          spaceButton()?.focus();
        }}
      >
        {t("pick.tip.ok")}
      </button>
    </div>
  );
}
