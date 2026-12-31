import type { Language } from "../i18n";
import { type Area, withArea } from "./area";

/* Örnek defterin adresleri. Asıl uygulama da buradan okur; bu dosya örneğin kodunu çağırmaz. */

/** Örnek, uygulamanın içindeki ayrı pencerede mi açık? (`start.ts` yazar) */
export const inApp = () => document.documentElement.hasAttribute("data-app");

/** O pencerenin çağırabildiği bir komut yoktur; bu adrese gidilince uygulama pencereyi kapatır (`sample.rs`). */
export const closeSample = () => location.assign("/kapat");

export const ADDRESS_OWN = "https://app.mindfern.app/";
const ADDRESS = { tr: "https://mindfern.app/ornek/", en: "https://mindfern.app/try/" };
export const sampleAddress = (language: Language, area?: Area) => (area ? withArea(ADDRESS[language], area, language) : ADDRESS[language]);
