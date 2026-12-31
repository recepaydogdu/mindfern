import "./cards.css";
import { useTranslate } from "../i18n";
import { recall, remember } from "../mascot/memory";
import type { Workspace } from "../store/workspace";

/** Hazır alanları gördü ya da duydu. Hem alanda hem bu cihazda durur: bilgi öbür alanda da, web'e geçince de yinelenmez. */
const AREAS_TOLD = "areasTold";
export const wasToldAreas = (space: Pick<Workspace, "setting">) => space.setting(AREAS_TOLD) === true || recall(AREAS_TOLD) === true;
export function tellAreas(space: Pick<Workspace, "setting" | "putSetting">) {
  if (space.setting(AREAS_TOLD) !== true) space.putSetting(AREAS_TOLD, true);
  remember(AREAS_TOLD, true);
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
