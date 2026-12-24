import "@fontsource-variable/wix-madefor-text";
import "@fontsource-variable/wix-madefor-display";
import "./theme/theme.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { pickLanguage } from "./i18n";
import { applyMode } from "./theme/mode";

const language = pickLanguage(navigator.languages);
document.documentElement.lang = language;
applyMode(document.documentElement, matchMedia("(prefers-color-scheme: dark)"), "system");
// Tarayıcının sağ tık menüsü (Yenile gibi) uygulamada görünmesin; metin alanlarında kalsın.
addEventListener("contextmenu", (event) => {
  if (!(event.target as Element).closest("input, textarea, [contenteditable=true]")) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App language={language} />
  </StrictMode>,
);
