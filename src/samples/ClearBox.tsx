import { useEffect, useRef, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { errorKind } from "../store/types";
import { Layer } from "../ui/Layer";
import type { StarterClear, StarterCount } from "./clear";

interface Props {
  preview: () => Promise<StarterCount>;
  clear: () => Promise<StarterClear>;
  onDone: (cleared: StarterClear) => void;
  onClose: () => void;
}

/** "Örnekleri temizle": önce ne gideceğini söyler, onaylanınca temizler. Olmazsa açık kalır ve nedenini yazar. */
export function ClearBox({ preview, clear, onDone, onClose }: Props) {
  const t = useTranslate();
  const [count, setCount] = useState<StarterCount>();
  const [problem, setProblem] = useState<MessageKey>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    preview().then(
      (found) => current && setCount(found),
      (error) => {
        console.error("Örneklere bakılamadı", error);
        if (current) setProblem("starter.unseen");
      },
    );
    return () => void (current = false);
  }, []);
  const gone = count ? count.rows + count.parts : 0;
  const kept = count ? count.keptRows + count.keptParts : 0;
  const unread = count?.unread.length ?? 0;
  const values = { gone: String(gone), kept: String(kept), unread: String(unread) };
  const running = useRef(false);
  const run = async () => {
    if (running.current || !gone) return;
    running.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const cleared = await clear();
      onClose();
      onDone(cleared);
    } catch (error) {
      console.error("Örnekler temizlenemedi", error);
      setProblem(errorKind(error) === "busy" ? "starter.busy" : "starter.failed");
      setBusy(false);
      running.current = false;
    }
  };
  return (
    <Layer role="alertdialog" label={t("starter.ask")} className="box confirm starter-box" onClose={() => busy || onClose()}>
      <h2>{t("starter.ask")}</h2>
      <div aria-live="polite">
        {!count && !problem && <p>{t("starter.looking")}</p>}
        {busy && <p>{t("starter.doing")}</p>}
        {count && !busy && <p>{t(!gone ? "starter.none" : kept ? "starter.goKeep" : "starter.go", values)}</p>}
        {gone > 0 && !busy && <p>{t("starter.safe")}</p>}
        {unread > 0 && !busy && <p>{t("starter.unread", values)}</p>}
        {problem && (
          <p role="alert" className="problem">
            {t(problem)}
          </p>
        )}
      </div>
      <div className="actions">
        <button type="button" className="button" data-autofocus disabled={busy} onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button type="button" className="button-main" disabled={!gone || busy} onClick={() => void run()}>
          {t("starter.do")}
        </button>
      </div>
    </Layer>
  );
}
