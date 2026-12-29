import type { Language } from "../i18n";

/* Örnek defterin adresleri. Asıl uygulama da buradan okur; bu dosya örneğin kodunu çağırmaz. */

/** Örnek, uygulamanın içindeki ayrı pencerede mi açık? (`start.ts` yazar) */
export const inApp = () => document.documentElement.hasAttribute("data-app");

/** O pencerenin çağırabildiği bir komut yoktur; bu adrese gidilince uygulama pencereyi kapatır (`sample.rs`). */
export const closeSample = () => location.assign("/kapat");

export const ADDRESS_OWN = "https://app.mindfern.app/";
export const sampleAddress = (language: Language) => (language === "tr" ? "https://mindfern.app/ornek/" : "https://mindfern.app/try/");
