import type { Language } from "../i18n";

export interface Announcement {
  /** Bir kez kullanılır: kapatan kişi bu kimliği bir daha görmez. Küçük harf, rakam ve tire. */
  id: string;
  /** İlk ve son gün ("2027-01-31"), ikisi de dahil; kişinin kendi takvimine göre. */
  from: string;
  until: string;
  text: Record<Language, string>;
  /** Ayrıntının adresi; yalnız https. */
  link?: Record<Language, string>;
}

/**
 * Web uygulamasında gösterilen duyurular; web yüklenince yayımlanır. Aynı anda biri görünür: listede önce yazan. Örnek:
 *
 *   {
 *     id: "kosullar-2027-02",
 *     from: "2027-02-01",
 *     until: "2027-03-01",
 *     text: { tr: "Kullanım koşulları 1 Mart'ta değişiyor.", en: "The terms of use change on March 1." },
 *     link: { tr: "https://mindfern.app/tr/kosullar/", en: "https://mindfern.app/terms/" },
 *   },
 */
export const ANNOUNCEMENTS: readonly Announcement[] = [];
