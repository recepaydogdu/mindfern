import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";
import "@fontsource-variable/nunito";
import "@fontsource-variable/caveat";
import "./theme/theme.css";
import "./shell/shell.css";
import "./theme/canopy.css";
import "./theme/airy.css";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Quick } from "./home/Quick";
import { pickLanguage } from "./i18n";
import { arrival } from "./spaces/spaces";
import { applyLook, readLook } from "./theme/look";

const language = pickLanguage(navigator.languages);
document.documentElement.lang = language;
// Notlar okunana kadar öntanımlı görünüm durur.
const dark = matchMedia("(prefers-color-scheme: dark)").matches;
applyLook(document.documentElement, readLook(arrival?.look ?? null), arrival?.mode ?? (dark ? "dark" : "light"));
// Tarayıcının sağ tık menüsü (Yenile gibi) uygulamada görünmesin; metin alanlarında kalsın.
addEventListener("contextmenu", (event) => {
  if (!(event.target as Element).closest("input, textarea, [contenteditable=true]")) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {getCurrentWebviewWindow().label === "quick" ? <Quick language={language} /> : <App language={language} />}
  </StrictMode>,
);
