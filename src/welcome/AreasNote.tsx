import "./cards.css";
import { useTranslate } from "../i18n";
import type { Workspace } from "../store/workspace";

/** Mindfern'le tanıştı. Kişinin bütün alanlarında ve cihazlarında ortak olan ayardır; yazılı olması yeter, eski sürüm değerine bakmaz. */
export const WELCOMED = "welcomed";
/** Hazır alanları da gördü ya da duydu. Ortak ayarların listesi sunucuda ve Mac'te sabittir; yeni ad eklenmez, değer genişler. */
const TOLD = "areas";
export const wasToldAreas = (space: Pick<Workspace, "setting">) => space.setting(WELCOMED) === TOLD;
export function tellAreas(space: Pick<Workspace, "setting" | "putSetting">) {
  if (!wasToldAreas(space)) space.putSetting(WELCOMED, TOLD);
}

/** Mindfern'i önceden kullanana bir kez: hazır alanlar geldi. Öne geçmez, odağı almaz. */
export function AreasNote({ onAdd, onClose }: { onAdd: () => void; onClose: () => void }) {
  const t = useTranslate();
  return (
    <section className="areas-note" aria-labelledby="areas-note">
      <h2 id="areas-note">{t("areas.title")}</h2>
      <p>{t("areas.body")}</p>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          {t("areas.ok")}
        </button>
        <button type="button" className="button-main" onClick={onAdd}>
          {t("areas.add")}
        </button>
      </div>
    </section>
  );
}
