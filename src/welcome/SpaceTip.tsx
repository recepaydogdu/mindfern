import "./cards.css";
import { type CSSProperties, useEffect, useLayoutEffect, useState } from "react";
import { useTranslate } from "../i18n";

/** Alan düğmesi: masaüstünde kenar çubuğunda, telefonda sayfanın üstünde. */
export const spaceButton = () => [...document.querySelectorAll<HTMLElement>("[data-space-button]")].find((each) => each.getClientRects().length > 0 && !each.closest("[inert]"));

/** İlk alan kurulunca bir kez: başka alan nereden eklenir. */
export function SpaceTip({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const [place, setPlace] = useState<{ top: number; left: number }>();
  useLayoutEffect(() => {
    const measure = () => {
      const box = spaceButton()?.getBoundingClientRect();
      setPlace(box && { top: box.bottom + 11, left: Math.max(8, box.left + 6) });
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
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
    <div className="space-tip" role="status" style={{ "--tip-top": `${place.top}px`, "--tip-left": `${place.left}px` } as CSSProperties}>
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
