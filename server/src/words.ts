import { fill } from "../../src/i18n/fill";
import type { Language, MessageKey, Translate } from "../../src/i18n";

/** Bildirimlerde geçen yazılar. Bütün yazıları taşımamak için yalnız gerekenler; `tr.json` ve `en.json` ile aynı olduklarını sınama denetler. */
export const WORDS = {
  tr: {
    "page.untitled": "Adsız",
    "notice.again": "Bir saat önce ertelediğin hatırlatma",
    "notice.test": "Mindfern bildirimleri çalışıyor",
    "notice.testBody": "Hatırlatmaların böyle gelecek.",
    "push.hidden": "Vakti gelen bir işin var",
    "push.hiddenBody": "Görmek için dokun.",
    "push.more": "{count} işin daha vakti geldi",
  },
  en: {
    "page.untitled": "Untitled",
    "notice.again": "You snoozed this an hour ago",
    "notice.test": "Mindfern notifications work",
    "notice.testBody": "This is how your reminders will arrive.",
    "push.hidden": "Something is due",
    "push.hiddenBody": "Tap to see it.",
    "push.more": "{count} more {count|thing is|things are} due",
  },
} as const satisfies Record<Language, Partial<Record<MessageKey, string>>>;

export const wordsIn = (language: Language): Translate => (key, values = {}) => fill((WORDS[language] as Partial<Record<MessageKey, string>>)[key] ?? "", values);
