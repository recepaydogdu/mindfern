import { useEffect, useState } from "react";
import { type Language, translate } from "../i18n";
import { account } from "../store/backend";
import { WaitingShare } from "../share/WaitingShare";
import { Mark } from "../ui/Mark";

const SAID = { izinsiz: "signIn.denied", olmadi: "signIn.failed", dolu: "signIn.full", silindi: "signIn.deleted", "kapali-silindi": "closed.deleted" } as const;

/** Oturum başka yerden kapandıysa gönderilemeyen yazılar tarayıcıda kalır. Kendiliğinden silinmez; ortak bilgisayarda kişi silebilir. */
function Leftovers({ language }: { language: Language }) {
  const [state, setState] = useState<"none" | "left" | "sure" | "busy" | "failed" | "done">("none");
  useEffect(() => {
    const look = () => void account?.leftovers().then((left) => setState((now) => (left ? (now === "none" || now === "done" ? "left" : now) : now === "left" || now === "sure" ? "none" : now)), () => {});
    look();
    // Yazının sahibi olan sekme bu ekran açıkken kapanmış olabilir.
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, []);
  const remove = async () => {
    setState("busy");
    setState((await account!.discard().catch(() => false)) ? "done" : "failed");
  };
  if (state === "none") return null;
  if (state === "done") return <p role="status">{translate(language, "signIn.left.done")}</p>;
  const sure = state === "sure" || state === "busy";
  return (
    <section className="sign-in-left">
      <p role="status">{translate(language, sure ? "signIn.left.sure" : "signIn.left")}</p>
      {state === "failed" && (
        <p role="alert" className="problem">
          {translate(language, "signIn.left.failed")}
        </p>
      )}
      <div className="actions">
        {sure ? (
          <>
            <button type="button" className="button" disabled={state === "busy"} onClick={() => void remove()}>
              {translate(language, "signIn.left.forever")}
            </button>
            <button type="button" className="button" autoFocus disabled={state === "busy"} onClick={() => setState("left")}>
              {translate(language, "signIn.left.keep")}
            </button>
          </>
        ) : (
          <button type="button" className="button" onClick={() => setState("sure")}>
            {translate(language, "signIn.left.remove")}
          </button>
        )}
      </div>
    </section>
  );
}

/** Web sürümünde girmemiş kişinin gördüğü tek ekran. */
export function SignIn({ language }: { language: Language }) {
  const [said] = useState(() => SAID[new URLSearchParams(location.search).get("giris") as keyof typeof SAID]);
  const deleted = said === "signIn.deleted" || said === "closed.deleted";
  // Yenileyince eski uyarı yeniden çıkmasın.
  useEffect(() => window.history.replaceState(window.history.state, "", location.pathname), []);
  // Koşullar kabul edilir; gizlilik metni yalnız bilgi verir, onun için kabul istenmez.
  const [before, after] = translate(language, "signIn.terms").split("{terms}");
  return (
    <main className="recovery">
      <div className="recovery-card sign-in">
        <Mark />
        <h1>{translate(language, "signIn.title")}</h1>
        <p>{translate(language, "signIn.body")}</p>
        {said && (
          <p role={deleted ? "status" : "alert"} className={deleted ? undefined : "problem"}>
            {translate(language, said)}
          </p>
        )}
        <a className="button google-button" href={`/auth/google?next=${encodeURIComponent(location.pathname)}`}>
          <img src="/google.svg" width="18" height="18" alt="" />
          {translate(language, "signIn.google")}
        </a>
        <small>{translate(language, "signIn.about")}</small>
        <small>
          {before}
          <a href={translate(language, "signIn.terms.url")} target="_blank" rel="noreferrer">
            {translate(language, "signIn.terms.name")}
          </a>
          {after}
        </small>
        <small>
          <a href={translate(language, "signIn.privacy.url")} target="_blank" rel="noreferrer">
            {translate(language, "signIn.privacy")}
          </a>
        </small>
        <WaitingShare language={language} />
        <Leftovers language={language} />
      </div>
    </main>
  );
}
