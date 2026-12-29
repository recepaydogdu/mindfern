import { hourStyle } from "../i18n/region";
import { useEffect, useState } from "react";
import { type Language, translate } from "../i18n";
import { shares } from "../store/backend";
import type { News } from "./shares";

/** Giriş ekranında: paylaşılan yazı duruyor; kime, ne zamana kadar sorulacağı. Ortak cihazda kişi silebilir. */
export function WaitingShare({ language }: { language: Language }) {
  const [until, setUntil] = useState<{ known?: number; nobody?: number }>({});
  const [news, setNews] = useState<News>();
  useEffect(
    () =>
      void shares?.kept().then((kept) => {
        setUntil(kept);
        setNews(shares!.news);
      }),
    [],
  );
  const time = (at: number) => new Date(at).toLocaleString(language, { ...(new Date(at).toDateString() !== new Date().toDateString() && { day: "numeric", month: "long" }), hour: hourStyle(language), minute: "2-digit" });
  const { known, nobody } = until;
  const waits = known !== undefined || nobody !== undefined;
  const missed = news && news !== "empty";
  if (!waits && !missed) return null;
  return (
    <section className="sign-in-left">
      <div role="status">
        {missed && <p>{translate(language, `share.${news}`)}</p>}
        {nobody !== undefined && <p>{translate(language, "share.signIn", { time: time(nobody) })}</p>}
        {known !== undefined && <p>{translate(language, "share.signIn.known", { time: time(known) })}</p>}
      </div>
      {waits && (
        <div className="actions">
          <button type="button" className="button" onClick={() => void shares!.erase().then(() => setUntil({}))}>
            {translate(language, "share.signIn.drop")}
          </button>
        </div>
      )}
    </section>
  );
}

/** Kapatılmış hesaba yazı kaydedilmez; onun bekleyenleri silinir ve nedeni söylenir. Başka hesabınkine dokunulmaz. */
export function RefusedShare({ language }: { language: Language }) {
  const [came, setCame] = useState(false);
  useEffect(() => {
    void shares?.waiting().then((list) => {
      if (list.length) setCame(true);
      for (const { id } of list) void shares!.drop(id);
    });
  }, []);
  return came ? <p role="status">{translate(language, "share.closed")}</p> : null;
}
