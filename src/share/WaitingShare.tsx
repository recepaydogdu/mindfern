import { useEffect, useState } from "react";
import { type Language, translate } from "../i18n";
import { shares } from "../store/backend";

/** Giriş ekranında: paylaşılan yazı duruyor, girince sorulacak. Ortak cihazda kişi silebilir. */
export function WaitingShare({ language }: { language: Language }) {
  const [waits, setWaits] = useState(false);
  useEffect(() => void shares?.any().then(setWaits), []);
  if (!waits) return null;
  return (
    <section className="sign-in-left">
      <p role="status">{translate(language, "share.signIn")}</p>
      <div className="actions">
        <button type="button" className="button" onClick={() => void shares!.erase().then(() => setWaits(false))}>
          {translate(language, "share.signIn.drop")}
        </button>
      </div>
    </section>
  );
}

/** Kapatılmış hesaba yazı kaydedilmez; bekleyen silinir ve nedeni söylenir. */
export function RefusedShare({ language }: { language: Language }) {
  const [came, setCame] = useState(false);
  useEffect(() => {
    void shares?.any().then((any) => {
      if (any) setCame(true), void shares!.erase();
    });
  }, []);
  return came ? <p role="status">{translate(language, "share.closed")}</p> : null;
}
