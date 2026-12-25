import "./present.css";
import { CaretLeft, CaretRight, CornersIn, CornersOut, X } from "@phosphor-icons/react";
import { type MouseEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createEditor } from "../editor/documents";
import { EditorSurface } from "../editor/EditorSurface";
import type { EditorViewProps } from "../editor/EditorView";
import { type EditorBlock, fromStored, type StoredBlock, type StoredContent } from "../editor/format";
import { type Language, useTranslate } from "../i18n";
import { fileUrl } from "../store/backend";
import { readCover, readStyle } from "../store/look";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Select } from "../ui/Controls";
import { CoverArt } from "../ui/CoverArt";
import { Layer } from "../ui/Layer";
import { PageIcon } from "../ui/PageIcon";
import { useKeys } from "../ui/useKeys";
import { slidesOf } from "./slides";

/** Açık sunuma dışarıdan verilen iş. */
export interface PresentControl {
  by?: number;
  to?: number;
  /** Kendiliğinden ilerleme aralığı; 0 durdurur. */
  seconds?: number;
  stop?: true;
}
export const PRESENT = "mindfern-present";
/** Açık sunum yoksa `false`. */
export const controlPresent = (detail: PresentControl) => !dispatchEvent(new CustomEvent(PRESENT, { detail, cancelable: true }));

const HIDE_MS = 2600;
const SECONDS = [0, 5, 10, 20, 30, 60];
const BIGGEST = 2.2;
const SMALLEST = 0.8;
/** Bunların kendi düğmeleri vardır; tıklanınca slayt ilerlemez. */
const OWN_CLICKS = "button, a, select, video, audio, iframe, [role=button]";

interface Props {
  space: Workspace;
  page: Page;
  host: EditorViewProps["host"];
  language: Language;
  onFullscreen: (on?: boolean) => Promise<boolean>;
  onClose: () => void;
}

/** Sayfayı slayt slayt gösterir. Sayfada hiçbir şeyi değiştirmez. */
export function Present({ space, page, host, language, onFullscreen, onClose }: Props) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [slides, setSlides] = useState<StoredBlock[][]>([]);
  const [failed, setFailed] = useState(false);
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(0);
  const [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false);
  const hiding = useRef(0);
  const { id } = page;

  useEffect(() => {
    let current = true;
    space.content(id).then(
      (content) => current && setSlides(slidesOf((content as unknown as StoredContent | null)?.blocks ?? [])),
      () => current && setFailed(true),
    );
    return () => void (current = false);
  }, [space, id]);

  const last = slides.length;
  const go = (to: number) => setAt(Math.max(0, Math.min(to, last)));
  const wake = () => {
    setIdle(false);
    clearTimeout(hiding.current);
    hiding.current = window.setTimeout(() => setIdle(true), HIDE_MS);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(hiding.current);
  }, []);
  useEffect(() => {
    if (!auto || at >= last) return;
    const timer = setTimeout(() => setAt(at + 1), auto * 1000);
    return () => clearTimeout(timer);
  }, [auto, at, last]);

  // Asistan ya da bağlı uygulama sunumu buradan yönetir.
  const control = useRef<(asked: PresentControl) => void>(undefined);
  control.current = ({ by, to, seconds, stop }) => {
    if (stop) return onClose();
    if (to !== undefined) go(to);
    else if (by) go(at + by);
    if (seconds !== undefined) setAuto(seconds);
  };
  useEffect(() => {
    const take = (event: Event) => (event.preventDefault(), control.current!((event as CustomEvent<PresentControl>).detail));
    addEventListener(PRESENT, take);
    return () => removeEventListener(PRESENT, take);
  }, []);

  // Sunum tam ekrana geçirdiyse çıkarken pencereyi eski hâline döndürür.
  const wentFull = useRef(false);
  const latest = useRef(onFullscreen);
  latest.current = onFullscreen;
  useEffect(() => {
    void latest.current().then(setFull, () => {});
    return () => void (wentFull.current && latest.current(false).catch(() => {}));
  }, []);
  const toggleFull = () =>
    void onFullscreen(!full).then(
      (now) => {
        wentFull.current = now;
        setFull(now);
      },
      (error) => console.error("Tam ekran açılamadı", error),
    );

  useKeys(box, (key, { shiftKey }) => {
    wake();
    const by = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, Enter: 1, " ": shiftKey ? -1 : 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1, Backspace: -1 }[key];
    if (by) go(at + by);
    else if (key === "Home") go(0);
    else if (key === "End") go(last);
    else if (key.toLowerCase() === "f") toggleFull();
    else return key.length === 1;
    return true;
  });
  const click = (event: MouseEvent) => {
    if ((event.target as Element).closest(OWN_CLICKS)) return;
    // Yazı seçmek için sürüklemek ilerletmez.
    if (getSelection()?.toString()) return;
    go(at + (event.clientX < innerWidth / 4 ? -1 : 1));
  };
  const cover = readCover(page.cover);
  const { font } = readStyle(page.style);
  const slide = slides[at - 1];

  return (
    <Layer label={t("present.title")} className="present" onClose={onClose}>
      <div ref={box} tabIndex={-1} data-autofocus className="present-body page-look" data-font={font} data-idle={idle || undefined} onPointerMove={wake} onPointerDown={wake} onClick={click}>
        {at === 0 ? (
          <div className="slide-cover" data-plain={cover ? undefined : ""}>
            {cover && <div aria-hidden>{"seed" in cover ? <CoverArt {...cover} /> : <img src={fileUrl(cover.file)} alt="" draggable={false} />}</div>}
            {page.icon !== null && <PageIcon value={page.icon} />}
            <h1>{page.title || t("page.untitled")}</h1>
            {failed && <p role="alert">{t("study.failed")}</p>}
          </div>
        ) : (
          slide && <Slide key={at} blocks={slide} pageId={id} host={host} language={language} />
        )}
        <div className="present-line" aria-hidden>
          <i style={{ width: `${last ? (at / last) * 100 : 100}%` }} />
        </div>
        <div className="present-bar" role="toolbar" aria-label={t("present.tools")} onClick={(event) => event.stopPropagation()}>
          <button type="button" className="icon-button" disabled={at === 0} aria-label={t("present.previous")} title={t("present.previous")} onClick={() => go(at - 1)}>
            <CaretLeft />
          </button>
          <span aria-live="polite">{`${at + 1} / ${last + 1}`}</span>
          <button type="button" className="icon-button" disabled={at === last} aria-label={t("present.next")} title={t("present.next")} onClick={() => go(at + 1)}>
            <CaretRight />
          </button>
          <span id="present-auto" hidden>
            {t("present.auto")}
          </span>
          <Select
            labelId="present-auto"
            value={String(auto)}
            options={SECONDS.map((seconds) => ({ value: String(seconds), label: seconds ? t("present.seconds", { count: String(seconds) }) : t("present.byHand") }))}
            onChange={(value) => setAuto(Number(value))}
          />
          <button type="button" className="icon-button" aria-label={t(full ? "present.window" : "present.full")} title={t(full ? "present.window" : "present.full")} onClick={toggleFull}>
            {full ? <CornersIn /> : <CornersOut />}
          </button>
          <button type="button" className="icon-button" aria-label={t("present.close")} title={t("present.close")} onClick={onClose}>
            <X />
          </button>
        </div>
      </div>
    </Layer>
  );
}

/** Bir slayt. Yazı ekrana sığacak en büyük boyda durur; yine de sığmazsa kaydırılır. */
function Slide({ blocks, pageId, host, language }: { blocks: StoredBlock[]; pageId: string; host: EditorViewProps["host"]; language: Language }) {
  const stage = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const editor = useMemo(() => createEditor(fromStored({ v: 1, blocks } as unknown as Json) as EditorBlock[], language, (href) => host.documents.onLink(href)), [blocks, language, host.documents]);
  useLayoutEffect(() => {
    const [outer, inner] = [stage.current!, content.current!];
    const fit = () => {
      let zoom = BIGGEST;
      for (; zoom > SMALLEST; zoom -= 0.1) {
        inner.style.zoom = String(zoom);
        if (outer.scrollHeight <= outer.clientHeight) break;
      }
    };
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const watch = new ResizeObserver(later);
    watch.observe(outer);
    // Resim yüklenince ve veritabanı açılınca boy değişir.
    inner.addEventListener("load", later, true);
    const settle = setTimeout(fit, 250);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      watch.disconnect();
      inner.removeEventListener("load", later, true);
    };
  }, [editor]);
  return (
    <div ref={stage} className="slide">
      <div ref={content} className="slide-page">
        <EditorSurface editor={editor} pageId={pageId} editable={false} host={host} />
      </div>
    </div>
  );
}
