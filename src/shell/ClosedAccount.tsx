import { useState } from "react";
import { everything } from "../export/everything";
import { type Language, translate } from "../i18n";
import { LeaveAccount } from "../settings/LeaveAccount";
import { RefusedShare } from "../share/WaitingShare";
import { CONTACT } from "../spaces/contact";
import { account } from "../store/backend";
import { Mark } from "../ui/Mark";

/** Sahibin kapattığı hesap: notlar açılmaz, yalnız indirilir ve silinir. Sunucu da başka işe izin vermez. */
export function ClosedAccount({ language, onExpired }: { language: Language; onExpired: () => void }) {
  const [state, setState] = useState<"busy" | "failed">();
  const about = everything(language);
  const leave = async () => {
    setState("busy");
    await account!.signOut(false).catch(() => setState("failed"));
  };
  return (
    <main className="recovery">
      <div className="recovery-card sign-in closed-account">
        <Mark />
        <h1>{translate(language, "closed.title")}</h1>
        <p>{translate(language, "closed.body")}</p>
        <RefusedShare language={language} />
        <p>{translate(language, "closed.ask", { address: CONTACT })}</p>
        <div>
          <LeaveAccount account={account!} onDownload={() => account!.download(about)} onWaiting={() => account!.waiting(about.nameOf)} onExpired={onExpired} />
        </div>
        <small>{translate(language, "closed.stays")}</small>
        <div className="closed-account-who">
          <small>{account!.email}</small>
          <button type="button" className="button" disabled={state === "busy"} onClick={() => void leave()}>
            {translate(language, "account.signOut")}
          </button>
        </div>
        {state === "failed" && (
          <p role="alert" className="problem">
            {translate(language, "account.failed")}
          </p>
        )}
        <small>
          <a href={translate(language, "signIn.terms.url")} target="_blank" rel="noreferrer">
            {translate(language, "closed.terms")}
          </a>
        </small>
      </div>
    </main>
  );
}
