import type { Language } from "../i18n";

/* Örnek defterin adresleri. Asıl uygulama da buradan okur; bu dosya örneğin kodunu çağırmaz. */

export const ADDRESS_OWN = "https://app.mindfern.app/";
export const sampleAddress = (language: Language) => (language === "tr" ? "https://mindfern.app/ornek/" : "https://mindfern.app/try/");
