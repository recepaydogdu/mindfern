import "@fontsource-variable/wix-madefor-text";
import "@fontsource-variable/wix-madefor-display";
import "./theme/theme.css";
import "./shell/shell.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pickLanguage } from "./i18n";
import { Shell } from "./shell/Shell";
import { followSystemMode } from "./theme/mode";

const language = pickLanguage(navigator.languages);
document.documentElement.lang = language;
followSystemMode(document.documentElement, matchMedia("(prefers-color-scheme: dark)"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Shell language={language} />
  </StrictMode>,
);
