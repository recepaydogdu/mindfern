import { useState } from "react";
import packageInfo from "../../package.json";
import { useTranslate } from "../i18n";
import { WEB, WINDOWS } from "../shell/abilities";
import { CONTACT } from "../spaces/contact";
import { Layer } from "../ui/Layer";

/** İletiye kendiliğinden konan tek bilgi: sürüm ve platform. */
export const ABOUT = `Mindfern ${packageInfo.version} (${WEB ? "web" : WINDOWS ? "Windows" : "Mac"})`;
export const CONTACT_LINK = `mailto:${CONTACT}?subject=${encodeURIComponent(ABOUT)}&body=${encodeURIComponent(`\n\n${ABOUT}`)}`;

/** "Bize yaz": iletiye ne konduğunu gösterir, posta uygulamasını açar; açılmayan için adres kopyalanır. */
export function Contact({ onWrite, onClose }: { onWrite: (href: string) => void; onClose: () => void }) {
  const t = useTranslate();
  const [copied, setCopied] = useState<"contact.copied" | "contact.copyFailed">();
  return (
    <Layer label={t("contact.title")} className="box confirm contact" onClose={onClose}>
      <h2>{t("contact.title")}</h2>
      <p>{t("contact.body")}</p>
      <div className="contact-address">
        <b>{CONTACT}</b>
        <button type="button" className="button" onClick={() => void navigator.clipboard.writeText(CONTACT).then(() => setCopied("contact.copied"), () => setCopied("contact.copyFailed"))}>
          {t("contact.copy")}
        </button>
      </div>
      <p role="status">{copied && t(copied)}</p>
      <p className="quiet">{t("contact.sent", { about: ABOUT })}</p>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          {t("dialog.close")}
        </button>
        <button type="button" className="button-main" data-autofocus onClick={() => onWrite(CONTACT_LINK)}>
          {t("contact.write")}
        </button>
      </div>
    </Layer>
  );
}
