import { useLayoutEffect, useRef, useState } from "react";
import { fileName } from "../export/markdown";
import { useTranslate } from "../i18n";
import { backend } from "../store/backend";
import { Layer } from "../ui/Layer";

interface Props {
  canvas: HTMLCanvasElement;
  pages: number;
  name: string;
  notify: (text: string) => void;
  onClose: () => void;
}

/** Kaydedilecek resmi olduğu gibi gösterir; adların okunacağı kaydetmeden önce görülür. */
export function PictureSheet({ canvas, pages, name, notify, onClose }: Props) {
  const t = useTranslate();
  const place = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => void place.current!.replaceChildren(canvas), [canvas]);
  const save = async () => {
    setBusy(true);
    try {
      const blob = await new Promise<Blob>((done, fail) => canvas.toBlob((each) => (each ? done(each) : fail(new Error("Resim çizilemedi"))), "image/png"));
      const file = `${fileName(name, t("map.title"))}.png`;
      await backend.savePicture(blob, file);
      notify(t("file.saved", { name: file }));
      onClose();
    } catch (error) {
      console.error("Zihin haritası kaydedilemedi", error);
      notify(t("map.pictureFailed"));
      setBusy(false);
    }
  };
  return (
    <Layer label={t("map.save")} className="map-sheet" onClose={onClose}>
      <h2>{t("map.save")}</h2>
      <div ref={place} className="map-picture" aria-hidden />
      <p>{t("map.pictureNote", { count: String(pages) })}</p>
      <div className="map-sheet-end">
        <button type="button" className="button" onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button type="button" className="button-main" data-autofocus disabled={busy} onClick={() => void save()}>
          {t("map.pictureSave")}
        </button>
      </div>
    </Layer>
  );
}
