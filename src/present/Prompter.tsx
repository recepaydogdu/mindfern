import "./present.css";
import { ArrowCounterClockwise, FlipHorizontal, Minus, Pause, Play, Plus, TextAa, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { StoredContent } from "../editor/format";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { clock } from "../study/timer";
import { Layer } from "../ui/Layer";
import { useKeys } from "../ui/useKeys";
import { linesOf, readingTime, SPEEDS, wordsOf } from "./slides";

const SETTING = "prompter";
const SIZES = [28, 36, 44, 54, 66, 80, 96];
const COUNTDOWN = 3;

/** Metni okuma hızında kendiliğinden akıtır. */
export function Prompter({ space, page, onClose }: { space: Workspace; page: Page; onClose: () => void }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<ReturnType<typeof linesOf>>();
  const saved = (space.setting(SETTING) ?? {}) as { speed?: number; size?: number };
  const speed = Math.min(SPEEDS.most, Math.max(SPEEDS.least, Number(saved.speed) || SPEEDS.usual));
  const size = SIZES.includes(saved.size!) ? SIZES.indexOf(saved.size!) : 3;
  const [mirror, setMirror] = useState(false);
  const [count, setCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [share, setShare] = useState(0);
  const { id } = page;

  useEffect(() => {
    let current = true;
    space.content(id).then(
      (content) => current && setLines(linesOf((content as unknown as StoredContent | null)?.blocks ?? [], (other) => space.page(other)?.title || t("page.untitled"))),
      () => current && setLines([]),
    );
    return () => void (current = false);
  }, [space, id, t]);
  const words = useMemo(() => wordsOf(lines ?? []), [lines]);
  const seconds = readingTime(words, speed);
  const canRun = words > 0;

  const put = (change: { speed?: number; size?: number }) => space.putSetting(SETTING, { speed, size: SIZES[size]!, ...change });
  const change = (by: number) => put({ speed: Math.min(SPEEDS.most, Math.max(SPEEDS.least, speed + by * SPEEDS.step)) });
  const resize = (by: number) => put({ size: SIZES[Math.max(0, Math.min(size + by, SIZES.length - 1))]! });
  const measure = () => {
    const { scrollTop, scrollHeight, clientHeight } = area.current!;
    setShare(Math.min(1, scrollTop / Math.max(1, scrollHeight - clientHeight)));
  };
  const rewind = () => {
    setRunning(false);
    setCount(0);
    area.current!.scrollTo(0, 0);
  };
  const toggle = () => {
    if (!canRun) return;
    if (running || count) {
      setRunning(false);
      setCount(0);
      return;
    }
    if (share >= 0.999) area.current!.scrollTo(0, 0);
    setCount(COUNTDOWN);
  };

  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => {
      setCount(count - 1);
      if (count === 1) setRunning(true);
    }, 1000);
    return () => clearTimeout(timer);
  }, [count]);
  useEffect(() => {
    if (!running) return;
    const field = area.current!;
    let last = performance.now();
    // Kaydırma tam piksele yuvarlanır; ara değer burada tutulur.
    let place = field.scrollTop;
    let frame = requestAnimationFrame(function flow(now) {
      const length = field.scrollHeight - field.clientHeight;
      // Elle kaydırıldıysa oradan sürer.
      if (Math.abs(field.scrollTop - place) > 2) place = field.scrollTop;
      place = Math.min(length, place + ((now - last) / 1000) * (length / seconds));
      last = now;
      field.scrollTop = place;
      if (place >= length) return setRunning(false);
      frame = requestAnimationFrame(flow);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, seconds]);
  // Yazı boyu değişince okunan yer kaybolmasın.
  const kept = useRef(0);
  kept.current = share;
  useEffect(() => {
    const field = area.current!;
    field.scrollTop = kept.current * (field.scrollHeight - field.clientHeight);
  }, [size]);

  useKeys(box, (key) => {
    if (key === " " || key === "Enter") toggle();
    else if (key === "+" || key === "=" || key === "ArrowRight") change(1);
    else if (key === "-" || key === "ArrowLeft") change(-1);
    else if (key === "ArrowDown" || key === "ArrowUp") area.current!.scrollBy({ top: (key === "ArrowDown" ? 1 : -1) * SIZES[size]! * 1.5 });
    else if (key === "Home") rewind();
    else if (key.toLowerCase() === "m") setMirror(!mirror);
    else return key.length === 1;
    return true;
  });
  const active = running || count > 0;

  return (
    <Layer label={t("prompter.title")} className="viewer prompter" onClose={onClose}>
      <div ref={box} tabIndex={-1} data-autofocus className="prompter-body">
        <div ref={area} className="prompter-text" data-mirror={mirror || undefined} style={{ fontSize: SIZES[size] }} onScroll={measure}>
          {lines?.map(({ text, heading }, i) => (
            <p key={i} data-heading={heading || undefined}>
              {text}
            </p>
          ))}
          {lines && !canRun && <p>{t("prompter.empty")}</p>}
        </div>
        <i className="prompter-mark" aria-hidden />
        {count > 0 && (
          <div className="prompter-count" role="status">
            {count}
          </div>
        )}
        <div className="present-line" aria-hidden>
          <i style={{ width: `${share * 100}%` }} />
        </div>
        <footer>
          <span className="file-name">{page.title || t("page.untitled")}</span>
          <button type="button" aria-label={t("prompter.slower")} title={t("prompter.slower")} disabled={speed <= SPEEDS.least} onClick={() => change(-1)}>
            <Minus />
          </button>
          <span aria-live="polite">{t("prompter.speed", { count: String(speed) })}</span>
          <button type="button" aria-label={t("prompter.faster")} title={t("prompter.faster")} disabled={speed >= SPEEDS.most} onClick={() => change(1)}>
            <Plus />
          </button>
          <button type="button" className="prompter-small" aria-label={t("prompter.smaller")} title={t("prompter.smaller")} disabled={size === 0} onClick={() => resize(-1)}>
            <TextAa />
          </button>
          <button type="button" aria-label={t("prompter.bigger")} title={t("prompter.bigger")} disabled={size === SIZES.length - 1} onClick={() => resize(1)}>
            <TextAa />
          </button>
          <button type="button" aria-label={t("prompter.mirror")} title={t("prompter.mirror")} aria-pressed={mirror} onClick={() => setMirror(!mirror)}>
            <FlipHorizontal />
          </button>
          <button type="button" aria-label={t("prompter.rewind")} title={t("prompter.rewind")} onClick={rewind}>
            <ArrowCounterClockwise />
          </button>
          <span title={t("prompter.left")}>{clock((1 - share) * seconds * 1000)}</span>
          <button type="button" className="prompter-main" disabled={!canRun} onClick={toggle}>
            {active ? <Pause weight="fill" aria-hidden /> : <Play weight="fill" aria-hidden />}
            {t(active ? "prompter.stop" : "prompter.start")}
          </button>
          <button type="button" aria-label={t("dialog.close")} title={t("dialog.close")} onClick={onClose}>
            <X />
          </button>
        </footer>
      </div>
    </Layer>
  );
}
