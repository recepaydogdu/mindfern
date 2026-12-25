import { useEffect, useState } from "react";
import { useTranslate } from "../i18n";

const BLINK_MS = 7000;

/** Eğrelti filizi: Mindfern'in küçük arkadaşı. Ara sıra göz kırpar, hareket kapalıyken durur. */
export function Buddy({ className = "" }: { className?: string }) {
  const t = useTranslate();
  /** Arada bir kısa bir hareket. Hiç durmayan bir canlandırma, sayfa boş dururken bile pil harcardı. */
  const [lively, setLively] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => !document.hidden && setLively(true), BLINK_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <svg data-lively={lively ? "" : undefined} onAnimationEnd={({ animationName }) => animationName === "buddy-sway" && setLively(false)} className={`buddy ${className}`} viewBox="0 0 64 72" role="img" aria-label={t("buddy.name")}>
      <g className="buddy-sway">
        <path className="buddy-stem" d="M31 60C31 48 33 41 40 34C48 26 46 12 34 12C23 12 20 25 29 28C36 30 39 21 33 20" />
        <path className="buddy-leaf" d="M32 47C24 46 18 41 17 34C25 34 31 39 32 47ZM35 40C42 43 50 41 54 35C47 31 39 33 35 40ZM31 55C38 56 45 54 49 48C41 46 34 48 31 55Z" />
      </g>
      <path className="buddy-pot" d="M17 53H47L44.5 66A5 5 0 0 1 39.6 70H24.4A5 5 0 0 1 19.5 66Z" />
      <g className="buddy-eyes">
        <circle cx="27" cy="60" r="1.9" />
        <circle cx="37" cy="60" r="1.9" />
      </g>
      <path className="buddy-smile" d="M29.5 63.5Q32 65.800 34.5 63.5" />
    </svg>
  );
}
