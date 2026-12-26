import { useRef, useState } from "react";
import { PLAIN_TYPING } from "./plain";
import { useTranslate } from "../i18n";
import { backend } from "../store/backend";
import { type Cover, newCover } from "../store/look";
import { Colors } from "./Colors";
import { ImageButton, saveImage, useImageJob } from "./images";
import { Layer } from "./Layer";
import { type Anchor, usePlace } from "./Menu";
import { abilities } from "../shell/abilities";

interface Props {
  value: Cover | null;
  anchor: Anchor;
  onPick: (cover: Cover | null) => void;
  onClose: () => void;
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
        <button
          type="button"
          className="button"
          data-autofocus
          onClick={() => {
            const next = newCover();
            // Seçilmiş renkler korunur, yalnız çizim değişir.
            onPick(drawing && "seed" in next ? { ...drawing, seed: next.seed } : next);
          }}
        >
          {t("cover.new")}
        </button>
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
        {abilities.files && (
          <>
            <hr />
            <ImageButton disabled={image.busy} onFile={(file) => void image.start(() => saveImage(file), "image.failed")} />
            <form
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
            </form>
            {image.problem ? (
              <p className="problem" role="alert">
                {t(image.problem)}
              </p>
            ) : (
              <p role="status">{t(image.busy ? "image.busy" : "image.url.help")}</p>
            )}
          </>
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
