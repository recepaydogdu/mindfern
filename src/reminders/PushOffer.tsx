import { useState } from "react";
import { useTranslate } from "../i18n";
import { push } from "../store/backend";
import { usePush } from "./push";
import { PushSteps } from "./PushSteps";

/** Hatırlatma seçilen yerde: uygulama kapalıyken de haber gelsin diye bildirimi oradan açtırır. */
export function PushOffer() {
  const t = useTranslate();
  const info = usePush(push);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState(false);
  if (!push || !info || info.state === "unsupported" || info.state === "closed") return null;
  if (info.state === "on")
    return opened ? (
      <li className="push-offer" role="status">
        {t("push.isOn")}
      </li>
    ) : null;
  return (
    <li className="push-offer">
      {info.state === "off" && (
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setFailed(false);
            setOpened(true);
            push?.on().then(
              () => setBusy(false),
              (error: unknown) => {
                console.error("Bildirim açılamadı", error);
                setBusy(false);
                setFailed(true);
              },
            );
          }}
        >
          {t("push.offer")}
        </button>
      )}
      {(info.state === "install" || info.state === "denied") && <PushSteps state={info.state} />}
      {failed && <p role="alert">{t("push.failed")}</p>}
    </li>
  );
}
