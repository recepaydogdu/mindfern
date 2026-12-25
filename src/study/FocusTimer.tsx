import "./study.css";
import { Pause, Play, SkipForward, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { clock, leftOf, MINUTES, nextPhase, type Phase, type Timer, toggleTimer } from "./timer";

interface Props {
  timer: Timer;
  onChange: (timer: Timer | undefined) => void;
  /** Bir bölüm bitti, sıradaki başladı. */
  onPhase: (phase: Phase) => void;
}

/** Köşede yüzen odak sayacı. */
export function FocusTimer({ timer, onChange, onPhase }: Props) {
  const t = useTranslate();
  const [now, setNow] = useState(Date.now);
  const latest = useRef({ onChange, onPhase });
  latest.current = { onChange, onPhase };
  useEffect(() => {
    if (timer.ends === undefined) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time < timer.ends!) return;
      const next = nextPhase(timer, time);
      latest.current.onChange(next);
      latest.current.onPhase(next.phase);
    };
    tick();
    const every = setInterval(tick, 500);
    return () => clearInterval(every);
  }, [timer]);
  const left = leftOf(timer, now);
  const paused = timer.ends === undefined;
  return (
    <section className="focus-timer" data-phase={timer.phase} aria-label={t("timer.title")}>
      <i aria-hidden style={{ width: `${Math.min(100, (1 - left / (MINUTES[timer.phase] * 60_000)) * 100)}%` }} />
      <span>{t(`timer.${timer.phase}`)}</span>
      <strong role="timer">{clock(left)}</strong>
      <button type="button" className="icon-button" aria-label={t(paused ? "timer.resume" : "timer.pause")} title={t(paused ? "timer.resume" : "timer.pause")} onClick={() => onChange(toggleTimer(timer, Date.now()))}>
        {paused ? <Play weight="fill" /> : <Pause weight="fill" />}
      </button>
      <button type="button" className="icon-button" aria-label={t("timer.skip")} title={t("timer.skip")} onClick={() => onChange(nextPhase(timer, Date.now()))}>
        <SkipForward weight="fill" />
      </button>
      <button type="button" className="icon-button" aria-label={t("timer.close")} title={t("timer.close")} onClick={() => onChange(undefined)}>
        <X />
      </button>
    </section>
  );
}
