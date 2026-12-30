import "./welcome.css";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import { BRIEF, Drawing, SCENES } from "./scenes";
import { commandKey } from "../actions/modifier";

interface Props {
  /** Yalnız not isteyene birkaç sahne; Ayarlar'dan açılınca hepsi. */
  brief?: boolean;
  /** `finished` değilse yarıda bırakılmıştır. */
  onClose: (finished: boolean) => void;
}

/** "Mindfern'i tanı": küçük sahneler. Yalnız gösterir; hiçbir not yazmaz, hiçbir ayarı değiştirmez. */
export function Meet({ brief = false, onClose }: Props) {
  const t = useTranslate();
  const scenes = brief ? BRIEF : SCENES;
  const [at, setAt] = useState(0);
  const scene = scenes[at]!;
  const last = at === scenes.length - 1;
  const next = useRef<HTMLButtonElement>(null);
  const go = (to: number) => setAt(Math.max(0, Math.min(scenes.length - 1, to)));
  // İlk sahnede Geri düğmesi yoktur; odak boşta kalırsa Enter çalışmazdı.
  useEffect(() => {
    if (!document.activeElement?.closest(".meet")) next.current?.focus();
  }, [at]);
  const onKeyDown = (event: KeyboardEvent) => {
    if (commandKey(event) || event.altKey) return;
    if (event.key === "ArrowRight") go(at + 1);
    else if (event.key === "ArrowLeft") go(at - 1);
    else return;
    event.preventDefault();
    next.current?.focus();
  };
  return (
    <Layer label={t("meet.label")} className="box meet" onClose={() => onClose(last)}>
      <div className="meet-body" onKeyDown={onKeyDown}>
        {/* Her sahne baştan oynasın diye çizim yeniden kurulur. */}
        <Drawing key={scene} scene={scene} t={t} />
        <div className="meet-words" aria-live="polite">
          <h2>{t(`meet.${scene}`)}</h2>
          <p>{t(brief && last ? "meet.ready.notes" : `meet.${scene}.body`)}</p>
        </div>
        <div className="meet-dots" role="group" aria-label={t("meet.scenes")}>
          {scenes.map((each, i) => (
            <button key={each} type="button" aria-label={`${i + 1}. ${t(`meet.${each}`)}`} title={t(`meet.${each}`)} aria-current={i === at ? "step" : undefined} onClick={() => go(i)} />
          ))}
        </div>
        <footer>
          {!last && (
            <button type="button" className="button meet-skip" onClick={() => onClose(false)}>
              {t("welcome.skip")}
            </button>
          )}
          {at > 0 && (
            <button type="button" className="button" onClick={() => go(at - 1)}>
              {t("welcome.back")}
            </button>
          )}
          <button ref={next} type="button" className="button-main" data-autofocus onClick={() => (last ? onClose(true) : go(at + 1))}>
            {t(last ? "welcome.start" : "welcome.next")}
          </button>
        </footer>
      </div>
    </Layer>
  );
}
