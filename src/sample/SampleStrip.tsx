import "./strip.css";
import { ArrowUpRight, X } from "@phosphor-icons/react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { type Language, translate } from "../i18n";
import { runMenu } from "../shell/menuKeys";
import { ADDRESS_OWN, inApp } from "./tryOut";

/** Örnek defterin üstünde hep duran şerit: yazılanların kalmadığını söyler. */
export function SampleStrip({ language }: { language: Language }) {
  const app = inApp();
  // Uygulamanın menü çubuğu ortaktır; bu pencere öndeyken seçilen komut buraya gelir (`sample.rs`).
  useEffect(() => {
    if (!app) return;
    const chosen = (event: Event) => runMenu((event as CustomEvent<string>).detail);
    addEventListener("mindfern-menu", chosen);
    return () => removeEventListener("mindfern-menu", chosen);
  }, [app]);
  return createPortal(
    <aside className="sample-strip" aria-label={translate(language, "sampleBook.title")}>
      <p>
        <b>{translate(language, "sampleBook.title")}</b> <span className="sample-strip-long">{translate(language, app ? "sampleBook.window" : "sampleBook.tab")}</span>
        <span className="sample-strip-short">{translate(language, "sampleBook.short")}</span>
      </p>
      {app ? (
        <button type="button" onClick={() => location.assign("/kapat")}>
          {translate(language, "sampleBook.close")}
          <X aria-hidden />
        </button>
      ) : (
        <a href={ADDRESS_OWN} target="_blank" rel="noopener noreferrer">
          {translate(language, "sampleBook.own")}
          <ArrowUpRight aria-hidden />
        </a>
      )}
    </aside>,
    document.body,
  );
}
