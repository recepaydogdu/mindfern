import en from "./en.json";
import tr from "./tr.json";

export const messages = { tr, en };
export type Language = keyof typeof messages;
export type MessageKey = keyof typeof tr;

export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "tr" || base === "en") return base;
  }
  return "en";
}

export function translate(language: Language, key: MessageKey): string {
  return messages[language][key];
}
