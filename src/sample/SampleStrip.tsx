import "./strip.css";
import { ArrowUpRight, X } from "@phosphor-icons/react";
import { createPortal } from "react-dom";
import { type Language, translate } from "../i18n";
import { ADDRESS_OWN } from "./tryOut";

/** Uygulamanın içindeki ayrı pencerede açık mı? (`start.ts` yazar) */
const inApp = () => document.documentElement.hasAttribute("data-app");

/** Örnek defterin üstünde hep duran şerit: yazılanların kalmadığını söyler. */
export function SampleStrip({ language }: { language: Language }) {
  const app = inApp();
  return createPortal(
    <aside className="sample-strip" aria-label={translate(language, "sampleBook.title")}>
      <p>
        <b>{translate(language, "sampleBook.title")}</b> <span className="sample-strip-long">{translate(language, app ? "sampleBook.window" : "sampleBook.tab")}</span>
        <span className="sample-strip-short">{translate(language, "sampleBook.short")}</span>
      </p>
      {app ? (
        <button type="button" onClick={() => window.close()}>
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
