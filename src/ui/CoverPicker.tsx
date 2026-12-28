import { ArrowsClockwise } from "@phosphor-icons/react";
import { type KeyboardEvent, useRef, useState } from "react";
import { PLAIN_TYPING } from "./plain";
import { useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";
import { backend } from "../store/backend";
import { type Cover, newCover, randomInt } from "../store/look";
import { Colors } from "./Colors";
import { CoverArt, SCENE_NAMES, sceneOf } from "./CoverArt";
import { ImageButton, saveImage, useImageJob } from "./images";
import { Layer } from "./Layer";
import { type Anchor, usePlace } from "./Menu";

interface Props {
  value: Cover | null;
  anchor: Anchor;
  onPick: (cover: Cover | null) => void;
  onClose: () => void;
}

type Drawing = Extract<Cover, { seed: number }>;

const COLUMNS = 3;
const EACH = 3;

/** Her çizimden eşit sayıda kapak; `keep` verilirse `at` yerinde ya da kendi türünün ilk yerinde durur. */
export function drawSeeds(keep?: number, at = -1): number[] {
  const seeds = Array.from({ length: SCENE_NAMES.length * EACH }, (_, i) => {
    let seed: number;
    do seed = randomInt(2 ** 32);
    while (sceneOf(seed) !== i % SCENE_NAMES.length);
    return seed;
  });
  if (keep !== undefined) seeds[at < 0 ? sceneOf(keep) : at] = keep;
  return seeds;
}

/** Seçilebilecek kapaklar; ok tuşlarıyla gezilir, Tab ile tek durak sayılır. */
function Covers({ drawing, onPick }: { drawing: Drawing | null; onPick: (cover: Cover) => void }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [seeds, setSeeds] = useState(() => drawSeeds(drawing?.seed));
  // Kapak yokken hepsi aynı iki renkle çizilir; biri seçilince öbürleri renk değiştirmez.
  const [plain, setPlain] = useState(() => newCover() as Drawing);
  const { first, second } = drawing ?? plain;
  const now = seeds.findIndex((seed) => seed === drawing?.seed);
  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = [...box.current!.children] as HTMLElement[];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + COLUMNS, ArrowUp: at - COLUMNS, Home: 0, End: buttons.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  };
  return (
    <>
      <div ref={box} role="group" aria-label={t("cover.drawings")} className="cover-grid" onKeyDown={onKeyDown}>
        {seeds.map((seed, i) => (
          <button
            key={i}
            type="button"
            tabIndex={i === Math.max(0, now) ? 0 : -1}
            data-autofocus={i === Math.max(0, now) ? "" : undefined}
            aria-label={`${t(`cover.scene.${SCENE_NAMES[sceneOf(seed)]!}`)} ${Math.floor(i / SCENE_NAMES.length) + 1}`}
            aria-pressed={i === now}
            onClick={() => onPick({ seed, first, second })}
          >
            <CoverArt seed={seed} first={first} second={second} />
          </button>
        ))}
      </div>
      <button
        type="button"
        className="button cover-others"
        onClick={() => {
          setSeeds(drawSeeds(drawing?.seed, now));
          if (!drawing) setPlain(newCover() as Drawing);
        }}
      >
        <ArrowsClockwise aria-hidden />
        {t("cover.others")}
      </button>
    </>
  );
}

export function CoverPicker({ value, anchor, onPick, onClose }: Props) {
  const t = useTranslate();
  const [url, setUrl] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, anchor);
  const drawing = value && "seed" in value ? value : null;
  const image = useImageJob((file) => {
    onPick({ file });
    onClose();
  });
  return (
    <Layer
      label={t("cover.change")}
      className="menu"
      style={{ left: place.x, top: place.y }}
      onClose={onClose}
    >
      <div ref={box} className="cover-picker">
        <Covers drawing={drawing} onPick={onPick} />
        {drawing && (
          <>
            <h3>{t("cover.first")}</h3>
            <Colors
              label={t("cover.first")}
              value={drawing.first}
              onPick={(first) => onPick({ ...drawing, first })}
            />
            <h3>{t("cover.second")}</h3>
            <Colors
              label={t("cover.second")}
              value={drawing.second}
              onPick={(second) => onPick({ ...drawing, second })}
            />
          </>
        )}
        <hr />
        <ImageButton disabled={image.busy} onFile={(file) => void image.start(() => saveImage(file), "image.failed")} />
        {abilities.outside && <form
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) void image.start(() => backend.fetchImage(url.trim()), "image.unreachable");
          }}
        >
          <input
            className="field"
            aria-label={t("image.url")}
            {...PLAIN_TYPING}
            placeholder={t("image.url")}
            spellCheck={false}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit" className="button" disabled={image.busy || !url.trim()}>
            {t("image.add")}
          </button>
        </form>}
        {image.problem ? (
          <p className="problem" role="alert">
            {t(image.problem)}
          </p>
        ) : (
          (abilities.outside || image.busy) && <p role="status">{t(image.busy ? "image.busy" : "image.url.help")}</p>
        )}
        {value && (
          <button
            type="button"
            className="button danger"
            onClick={() => {
              onPick(null);
              onClose();
            }}
          >
            {t("cover.remove")}
          </button>
        )}
      </div>
    </Layer>
  );
}
