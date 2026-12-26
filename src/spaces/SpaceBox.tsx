import { useId, useState } from "react";
import { useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";
import type { Json, Space } from "../store/types";
import { Switch } from "../ui/Controls";
import { IconPicker } from "../ui/IconPicker";
import { Layer } from "../ui/Layer";
import { PLAIN_TYPING } from "../ui/plain";
import { SpaceMark } from "./SpaceMark";
import { spaceName } from "./spaces";

export const LONGEST_NAME = 60;

interface Props {
  /** Verilirse var olan alan düzenlenir. */
  space?: Space;
  /** Yeni alanın önerilen simgesi. */
  icon?: Json;
  seen: boolean;
  /** Bitince kutu kapanır; hata verirse açık kalır. */
  onSave: (space: { name: string; icon: Json; seen: boolean }) => Promise<void>;
  onDelete?: () => void;
  onClose: () => void;
}

/** Yeni alan açma ve var olanın adını, simgesini değiştirme. */
export function SpaceBox({ space, icon: first = null, seen: seenNow, onSave, onDelete, onClose }: Props) {
  const t = useTranslate();
  const [name, setName] = useState(space ? spaceName(space, t) : "");
  const [icon, setIcon] = useState<Json>(space ? space.icon : first);
  const [seen, setSeen] = useState(seenNow);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = useId();
  const title = t(space ? "spaces.edit" : "spaces.new");
  const save = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onSave({ name: name.trim(), icon, seen });
      onClose();
    } catch (error) {
      console.error("Alan kaydedilemedi", error);
      setFailed(true);
      setBusy(false);
    }
  };
  return (
    <Layer label={title} className="box space-box" onClose={onClose}>
      <h2>{title}</h2>
      {!space && <p>{t("spaces.new.help")}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="space-name">
          <button type="button" className="space-icon" aria-label={t("spaces.icon")} title={t("spaces.icon")} onClick={() => setPicking(true)}>
            <SpaceMark icon={icon} />
          </button>
          <input data-autofocus className="field" aria-label={t("spaces.name")} {...PLAIN_TYPING} placeholder={t("spaces.name.hint")} maxLength={LONGEST_NAME} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        {abilities.apps && (
          <div className="space-seen">
            <span className="settings-name">
              <span id={label}>{t("spaces.seen")}</span>
              <small>{t(seen ? "spaces.seen.on" : "spaces.seen.off")}</small>
            </span>
            <Switch labelId={label} on={seen} onChange={setSeen} />
          </div>
        )}
        {failed && (
          <p role="alert" className="problem">
            {t("spaces.failed")}
          </p>
        )}
        <div className="actions">
          {onDelete && (
            <button type="button" className="button danger space-delete" onClick={onDelete}>
              {t("spaces.delete")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("dialog.cancel")}
          </button>
          <button type="submit" className="button-main" disabled={!name.trim() || busy}>
            {t(space ? "spaces.save" : "spaces.create")}
          </button>
        </div>
      </form>
      {picking && <IconPicker value={icon} drawn onPick={(next) => setIcon(next as Json)} onClose={() => setPicking(false)} />}
    </Layer>
  );
}
