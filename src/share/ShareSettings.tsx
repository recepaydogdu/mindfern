import "./share.css";
import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";

/** iPhone kestirmesinin iCloud bağlantısı. Boşken yalnız elle kurma adımları görünür. */
export const SHORTCUT = "";

export const SHARE_KEYS: MessageKey[] = ["share.android", "share.iphone"];
const ANDROID = ["share.android.add", "share.android.use"] as const satisfies readonly MessageKey[];
const IPHONE = ["share.iphone.new", "share.iphone.sheet", "share.iphone.encode", "share.iphone.open", "share.iphone.done"] as const satisfies readonly MessageKey[];

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);

/** Ayarlar > Telefondan gönder: telefonda yalnız o telefonun, bilgisayarda ikisinin de adımları. */
export function ShareSettings({ link = SHORTCUT }: { link?: string }) {
  const t = useTranslate();
  const [copied, setCopied] = useState<MessageKey>();
  const address = `${location.origin}/gonder#`;
  const steps = (keys: readonly MessageKey[]) => (
    <ol>
      {keys.map((key) => (
        <li key={key}>{t(key)}</li>
      ))}
    </ol>
  );
  return (
    <div className="share-guide">
      <p>{t("share.about")}</p>
      {!isApple() && (
        <section>
          <h3>{t("share.android")}</h3>
          {steps(ANDROID)}
          <p className="quiet">{t("share.android.note")}</p>
        </section>
      )}
      {!isAndroid() && (
        <section>
          <h3>{t("share.iphone")}</h3>
          <p>{t(link ? "share.iphone.ready" : "share.iphone.about")}</p>
          {link && (
            <a className="button" href={link} target="_blank" rel="noreferrer">
              {t("share.iphone.get")}
            </a>
          )}
          {!link && steps(IPHONE)}
          {!link && (
            <p>
              <code>{address}</code>{" "}
              <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied("share.copied"), () => setCopied("contact.copyFailed"))}>
                {t("share.copy")}
              </button>
            </p>
          )}
          <p role="status">{copied && t(copied)}</p>
          <p className="quiet">{t("share.iphone.note")}</p>
        </section>
      )}
    </div>
  );
}
