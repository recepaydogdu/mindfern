import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";
import "@fontsource-variable/nunito";
import "@fontsource-variable/caveat";
import "./theme/theme.css";
import "./shell/shell.css";
import "./theme/canopy.css";
import "./theme/airy.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./shell/phone.css";
import { Quick } from "./home/Quick";
import { pickLanguage } from "./i18n";
import { abilities, THIN_SCROLL, WINDOWS } from "./shell/abilities";
import { followDevice } from "./shell/device";
import { system } from "./shell/system";
import { areaIn, kindOf } from "./sample/area";
import { kindValue, mixLook } from "./spaces/own";
import { arrival } from "./spaces/spaces";
import { shares } from "./store/backend";
import { applyLook, readLook } from "./theme/look";

// Adreste gelen yazı, başka hiçbir şey adrese bakmadan alınır ve silinir.
shares?.arrive();

// Örnek defterin dili adresindedir: /ornek ya da /try.
const language = pickLanguage(abilities.sample ? [document.documentElement.lang] : navigator.languages);
document.documentElement.lang = language;
// Mac pencere düğmelerine ayrılan yer tarayıcıda ve Windows'ta boş kalmasın.
if (!abilities.window || WINDOWS) document.documentElement.dataset.browser = "";
if (abilities.sample) document.documentElement.dataset.sample = "";
if (THIN_SCROLL) document.documentElement.dataset.windows = "";
followDevice(document.documentElement);
// Notlar okunana kadar öntanımlı görünüm durur; örnekte açılacak alanınki bellidir.
const first = abilities.sample ? mixLook(null, kindValue(kindOf(areaIn(location.search, language))), undefined) : readLook(arrival?.look ?? null);
const dark = matchMedia("(prefers-color-scheme: dark)").matches;
applyLook(document.documentElement, first, arrival?.mode ?? (dark ? "dark" : "light"));
// Tarayıcının sağ tık menüsü (Yenile gibi) uygulamada görünmesin; metin alanlarında ve web sürümünde kalsın.
addEventListener("contextmenu", (event) => {
  if (abilities.window && !(event.target as Element).closest("input, textarea, [contenteditable=true]")) event.preventDefault();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {system.label() === "quick" ? <Quick language={language} /> : <App language={language} />}
  </StrictMode>,
);
