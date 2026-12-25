import "./welcome.css";
import { useLayoutEffect, useRef, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import { Buddy } from "./Buddy";

/** Turun durakları ve ekrandaki yerleri. Yeri görünmeyen durağın kartı ortada durur. */
const STOPS = [
  { id: "write", at: "main .paper-scroll, .paper-scroll" },
  { id: "pages", at: "[data-tour=pages]" },
  { id: "search", at: "[data-tour=search]" },
  { id: "home", at: "[data-tour=home]" },
  { id: "settings", at: "[data-tour=settings]" },
] as const;
const GAP = 14;

/** Durakların küçük çizimleri; hepsi burada, tema renkleriyle çizilir. */
const DRAWINGS: Record<(typeof STOPS)[number]["id"], React.ReactNode> = {
  write: (
    <>
      <rect x="22" y="10" width="116" height="70" rx="8" />
      <path className="quiet" d="M36 26H92M36 38H116" />
      <path className="lead" d="M38 60L44 48" />
      <rect className="fill" x="54" y="48" width="58" height="22" rx="5" />
      <path className="on" d="M62 56H92M62 63H82" />
    </>
  ),
  pages: (
    <>
      <path className="quiet" d="M46 28V66M46 46H58M46 66H58" />
      <rect className="fill" x="36" y="12" width="60" height="16" rx="5" />
      <rect x="58" y="38" width="60" height="16" rx="5" />
      <rect x="58" y="58" width="60" height="16" rx="5" />
    </>
  ),
  search: (
    <>
      <path className="quiet" d="M30 22H78M30 38H64M30 54H70M30 70H110" />
      <circle className="fill" cx="98" cy="40" r="20" />
      <path className="lead" d="M113 55L128 70" />
      <path className="on" d="M88 40H108" />
    </>
  ),
  home: (
    <>
      <rect x="24" y="12" width="112" height="24" rx="8" />
      <path className="lead" d="M36 24H84" />
      <path className="quiet" d="M56 42L48 54M104 42L112 54" />
      <rect className="fill" x="24" y="58" width="50" height="20" rx="5" />
      <rect x="86" y="58" width="50" height="20" rx="5" />
    </>
  ),
  settings: (
    <>
      <path className="quiet" d="M34 24H126M34 45H126M34 66H126" />
      <circle className="fill" cx="58" cy="24" r="8" />
      <circle className="fill" cx="102" cy="45" r="8" />
      <circle className="fill" cx="74" cy="66" r="8" />
    </>
  ),
};

/** Ekranın bölümlerini sırayla gösteren kısa tanıtım. */
export function Tour({ buddy, onClose }: { buddy: boolean; onClose: () => void }) {
  const t = useTranslate();
  const [at, setAt] = useState(0);
  const stop = STOPS[at]!;
  const card = useRef<HTMLDivElement>(null);
  const light = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const target = document.querySelector(stop.at)?.getBoundingClientRect();
      const seen = target && target.width > 0 && target.height > 0 ? target : undefined;
      const box = card.current!.getBoundingClientRect();
      const [width, height] = [innerWidth, innerHeight];
      light.current!.hidden = !seen;
      if (seen) Object.assign(light.current!.style, { left: `${seen.left}px`, top: `${seen.top}px`, width: `${seen.width}px`, height: `${seen.height}px` });
      // Yanında yer varsa yanına, yoksa ortaya.
      const beside = seen && seen.right + GAP + box.width < width;
      const left = beside ? seen.right + GAP : (width - box.width) / 2;
      const top = beside ? seen.top : (height - box.height) / 2;
      Object.assign(card.current!.style, { left: `${left}px`, top: `${Math.max(GAP, Math.min(top, height - box.height - GAP))}px` });
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [stop]);
  const last = at === STOPS.length - 1;
  return (
    <Layer label={t("tour.label")} className="tour" onClose={onClose}>
      <div ref={light} className="tour-light" aria-hidden />
      <div ref={card} className="tour-card">
        <svg className="tour-drawing" viewBox="0 0 160 90" aria-hidden>
          {DRAWINGS[stop.id]}
        </svg>
        <div aria-live="polite">
          <h2>{t(`tour.${stop.id}` satisfies MessageKey)}</h2>
          <p>{t(`tour.${stop.id}.body` satisfies MessageKey)}</p>
        </div>
        <footer>
          {buddy && <Buddy />}
          <span className="welcome-count">{t("welcome.count", { at: String(at + 1), all: String(STOPS.length) })}</span>
          {at > 0 && (
            <button type="button" className="button" onClick={() => setAt(at - 1)}>
              {t("welcome.back")}
            </button>
          )}
          <button type="button" className="button-main" data-autofocus onClick={() => (last ? onClose() : setAt(at + 1))}>
            {t(last ? "tour.done" : "welcome.next")}
          </button>
        </footer>
      </div>
    </Layer>
  );
}
