import "./scenes.css";
import { type AnimationEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type Area, type Pair, say, type SceneLanguage } from "./draw";
import { SceneArt, SCENES } from "./scenes";

const WORDS: Record<"play" | "pause" | "scenes", Pair> = { play: ["Oynat", "Play"], pause: ["Durdur", "Pause"], scenes: ["Sahneler", "Scenes"] };

/**
 * Alanın sahnelerini sırayla oynatır. Süreyi seçili sahnenin çizgisi tutar: dolunca sıradaki gelir, durdurulunca ikisi birlikte durur.
 * Ekranda değilken ve sekme gizliyken durur. Az hareket isteyende çizgi hiç dolmaz; sahne son karesinde kalır, adına basınca öbürü gelir.
 * Yerleşimi onu kullanan ekran verir: `.s-caption`, `.s-view` ve `.s-names`. `children`, sekme sırasında sahnelerden önce gelir.
 */
export function ScenePlayer({ area, language, mode, className = "", children }: { area: Area; language: SceneLanguage; mode: "light" | "dark"; className?: string; children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [turn, setTurn] = useState({ area, at: 0, round: 0 });
  const [paused, setPaused] = useState(false);
  const [away, setAway] = useState(true);
  // Alan değişince ilk sahneden başlanır; çizim bir kare bile eski sırada kalmaz.
  if (turn.area !== area) setTurn({ area, at: 0, round: 0 });
  const at = turn.area === area ? turn.at : 0;
  const scenes = SCENES[area];
  const scene = scenes[at]!;

  useEffect(() => {
    let seen = false;
    const look = () => setAway(!seen || document.hidden);
    const watch = new IntersectionObserver((list) => {
      seen = list.at(-1)!.isIntersecting;
      look();
    }, { threshold: 0.1 });
    watch.observe(root.current!);
    document.addEventListener("visibilitychange", look);
    return () => {
      watch.disconnect();
      document.removeEventListener("visibilitychange", look);
    };
  }, []);

  const show = (next: number) => setTurn(({ round }) => ({ area, at: next, round: round + 1 }));
  const ended = (event: AnimationEvent) => {
    if (event.animationName === "s-progress") show((at + 1) % scenes.length);
  };
  return (
    <div ref={root} className={`s-player ${className}`.trim()} data-play="" data-paused={paused || away ? "" : undefined} onAnimationEnd={ended}>
      {children}
      <p className="s-caption">{say(language, scene.caption)}</p>
      <div className="s-view" key={`${area}.${at}.${turn.round}`}>
        <SceneArt area={area} scene={scene} language={language} mode={mode} />
      </div>
      <div className="s-names" role="group" aria-label={say(language, WORDS.scenes)}>
        <button type="button" className="s-toggle" onClick={() => setPaused(!paused)}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d={paused ? "M4 2l10 6-10 6z" : "M3 2h4v12H3zM9 2h4v12H9z"} />
          </svg>
          {say(language, paused ? WORDS.play : WORDS.pause)}
        </button>
        {scenes.map((each, i) => (
          <button key={each.id} type="button" className="s-scene-name" aria-current={i === at || undefined} onClick={() => show(i)}>
            {say(language, each.name)}
            {i === at && <span key={turn.round} className={`s-progress s-d${Math.round(each.seconds * 10)}`} />}
          </button>
        ))}
      </div>
    </div>
  );
}
