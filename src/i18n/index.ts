import { createContext, useCallback, useContext } from "react";
import en from "./en.json";
import tr from "./tr.json";
import sample from "./sample.json";
import web from "./web.json";
import windows from "./windows.json";
import { fill } from "./fill";
import { abilities, WEB, WINDOWS } from "../shell/abilities";

export const messages = { tr, en };
export type Language = keyof typeof messages;
export type MessageKey = keyof typeof tr;
export type Translate = (key: MessageKey, values?: Record<string, string>) => string;

export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "tr" || base === "en") return base;
  }
  return "en";
}

/** Web sürümünde, örnek defterde ve Windows'ta başka söylenenler; kalan bütün yazılar ortaktır. */
const others: Record<Language, Partial<Record<MessageKey, string>>> | null = abilities.sample ? { tr: { ...web.tr, ...sample.tr }, en: { ...web.en, ...sample.en } } : WEB ? web : WINDOWS ? windows : null;
const words = (language: Language, key: MessageKey): string => others?.[language][key] || messages[language][key];

export function translate(language: Language, key: MessageKey, values: Record<string, string> = {}): string {
  return fill(words(language, key), values);
}

export const LanguageContext = createContext<Language>("en");

export function useTranslate(): Translate {
  const language = useContext(LanguageContext);
  return useCallback((key, values) => translate(language, key, values), [language]);
}
