import { CaretLeft, CaretRight, DownloadSimple, MagnifyingGlassMinus, MagnifyingGlassPlus, X } from "@phosphor-icons/react";
import { type PointerEvent, use, useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { fileUrl } from "../store/backend";
import { Layer } from "../ui/Layer";
import { HostContext } from "./host";
import type { Editor } from "./schema";
import { commandKey } from "../actions/modifier";

interface Picture {
  id: string;
  file: string;
  name: string;
  caption: string;
}

function picturesOf(editor: Editor): Picture[] {
  const found: Picture[] = [];
  editor.forEachBlock((block) => {
    if (block.type === "image") found.push({ id: block.id, ...block.props });
    return true;
  });
  return found;
}

const ZOOMS = [1, 1.5, 2, 3, 4];

/** Resmi bütün ekranda gösterir; sayfadaki öbür resimlere oklarla geçilir. */
export function Viewer({ editor, start, onClose }: { editor: Editor; start: string; onClose: () => void }) {
  const t = useTranslate();
  const host = use(HostContext);
  const [pictures] = useState(() => picturesOf(editor));
  const [at, setAt] = useState(() => Math.max(0, pictures.findIndex(({ id }) => id === start)));
  const [step, setStep] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const picture = pictures[at];
  const zoom = ZOOMS[step]!;

  // Büyütünce resmin ortası yerinde kalır.
  useEffect(() => {
    const box = stage.current;
    if (box) box.scrollTo((box.scrollWidth - box.clientWidth) / 2, (box.scrollHeight - box.clientHeight) / 2);
  }, [zoom, at]);

  if (!picture) return null;
  const go = (by: number) => {
    setAt((now) => Math.max(0, Math.min(now + by, pictures.length - 1)));
    setStep(0);
  };
  const scale = (by: number) => setStep((now) => Math.max(0, Math.min(now + by, ZOOMS.length - 1)));
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !step) return;
    const box = event.currentTarget;
    const from = { x: event.clientX + box.scrollLeft, y: event.clientY + box.scrollTop };
    box.setPointerCapture(event.pointerId);
    const move = ({ clientX, clientY }: { clientX: number; clientY: number }) => box.scrollTo(from.x - clientX, from.y - clientY);
    const stop = () => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("lostpointercapture", stop);
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("lostpointercapture", stop);
  };
  return (
    <Layer label={picture.caption || picture.name || t("block.image")} className="viewer" onClose={onClose}>
      <div
        className="viewer-body"
        onKeyDown={(event) => {
          if (commandKey(event)) return;
          const act = { ArrowLeft: () => go(-1), ArrowRight: () => go(1), "+": () => scale(1), "=": () => scale(1), "-": () => scale(-1) }[event.key];
          if (!act) return;
          event.preventDefault();
          act();
        }}
      >
        <div className="viewer-bar">
          <span className="file-name">
            {picture.caption || picture.name}
            {pictures.length > 1 && <i> {`${at + 1} / ${pictures.length}`}</i>}
          </span>
          <button type="button" disabled={step === 0} aria-label={t("viewer.smaller")} title={t("viewer.smaller")} onClick={() => scale(-1)}>
            <MagnifyingGlassMinus />
          </button>
          <button type="button" disabled={step === ZOOMS.length - 1} aria-label={t("viewer.bigger")} title={t("viewer.bigger")} onClick={() => scale(1)}>
            <MagnifyingGlassPlus />
          </button>
          <button type="button" aria-label={t("file.save")} title={t("file.save")} onClick={() => host?.saveFile(picture.file, picture.name)}>
            <DownloadSimple />
          </button>
          <button type="button" data-autofocus aria-label={t("viewer.close")} title={t("viewer.close")} onClick={onClose}>
            <X />
          </button>
        </div>
        <div
          ref={stage}
          className="viewer-stage"
          data-big={step > 0 || undefined}
          onPointerDown={drag}
          onClick={(event) => {
            if (event.target === event.currentTarget && !step) onClose();
          }}
        >
          <img
            src={fileUrl(picture.file)}
            alt={picture.caption || picture.name}
            draggable={false}
            style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
            onDoubleClick={() => setStep(step ? 0 : 2)}
          />
        </div>
        {at > 0 && (
          <button type="button" className="viewer-step" data-side="start" aria-label={t("viewer.previous")} onClick={() => go(-1)}>
            <CaretLeft weight="bold" />
          </button>
        )}
        {at < pictures.length - 1 && (
          <button type="button" className="viewer-step" data-side="end" aria-label={t("viewer.next")} onClick={() => go(1)}>
            <CaretRight weight="bold" />
          </button>
        )}
      </div>
    </Layer>
  );
}
