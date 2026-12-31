import type { Language } from "../i18n";

export interface Announcement {
  /** Bir kez kullanılır: kapatan kişi bu kimliği bir daha görmez. Küçük harf, rakam ve tire. */
  id: string;
  /** İlk ve son gün ("2027-01-31"), ikisi de dahil; kişinin kendi takvimine göre. */
  from: string;
  until: string;
  /** Yenilik haberi: Mindfern'e bu haberden sonra başlayan görmez, onun için yeni bir şey yoktur. Yazılmazsa uyarıdır, herkese çıkar. */
  news?: true;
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
export const ANNOUNCEMENTS: readonly Announcement[] = [
  {
    id: "yenilik-0-4-0",
    from: "2026-12-28",
    until: "2027-01-18",
    news: true,
    text: { tr: "Yeni: notlarını Google Keep ve Bear'dan getirebilirsin. Mindfern artık internetsiz de açılıyor; istersen hatırlatmalar bildirim olarak gelir.", en: "New: you can bring your notes from Google Keep and Bear. Mindfern now opens without internet too, and reminders can arrive as notifications." },
    link: { tr: "https://mindfern.app/tr/rehber/#telefon", en: "https://mindfern.app/guide/#phone" },
  },
];
