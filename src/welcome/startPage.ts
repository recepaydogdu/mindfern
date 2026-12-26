import type { Seed } from "../templates/seed";
import { Kit } from "../templates/kit";
import { buildTemplate, LIBRARY, type Shelf } from "../templates/library";
import { abilities } from "../shell/abilities";

/** İlk açılışta kurulan "Buradan başla" sayfası; kutuları bekleyen iş sayılmaz. `search` arama kısayolunun yazılışıdır. */
export function buildStart(turkish: boolean, search: string | undefined, now = new Date()): Seed {
  const kit = new Kit(turkish, now);
  const { say, h, p, todo, li, tip, fold } = kit;
  const root = kit.add({ kind: "page", title: say("Buradan başla", "Start here"), icon: { name: "compass", color: "green" }, style: { uncounted: true } });
  return kit.finish(root, [
    p(say("Bu sayfa senin; istediğin gibi değiştir ya da sil. Denedikçe kutuları işaretle.", "This page is yours, so change it or delete it. Tick the boxes as you go.")),
    h(say("Birkaç küçük deneme", "A few small things to try")),
    todo(say("Boş bir satırda **/** tuşuna bas ve listeden bir şey seç", "Press **/** on an empty line and pick something from the list")),
    todo(say("Bir sözcüğü seç; üstünde çıkan araçlarla kalın yap ya da boya", "Select a word, then make it bold or colour it with the tools above it")),
    todo(say("Satırın solundaki tutamağı sürükleyip yerini değiştir", "Drag the handle on the left of a line to move it")),
    ...(search ? [todo(say(`**${search}** ile ara: sayfa adı ya da içindeki bir sözcük yeter`, `Search with **${search}**: a page name or any word inside it will do`))] : []),
    todo(say("Ana sayfadaki kutuya “yarın 15.00 dişçi” yaz; takvimine düşsün", "Type “dentist tomorrow 3pm” in the box on the home page and see it land in your calendar")),
    h(say("Bilmek isteyebileceklerin", "Good to know")),
    li(abilities.dailyBackups ? say("Yazdıkların kendiliğinden kaydedilir, her gün bir yedek alınır.", "What you write is saved by itself, and a backup is made every day.") : say("Yazdıkların kendiliğinden kaydedilir.", "What you write is saved by itself.")),
    li(say("Sildiğin sayfa önce çöpe gider; oradan geri alabilirsin.", "A page you delete goes to the trash first, and you can bring it back.")),
    ...(abilities.place ? [li(say("Notların bu bilgisayarda durur; hesap açman gerekmez.", "Your notes stay on this computer. You don't need an account."))] : []),
    fold(say("Bu ok bir bölümü açıp kapatır", "This arrow opens and closes a section"), p(say("Uzun notlarda ayrıntıyı buraya saklayabilirsin.", "Handy for tucking away details in long notes."))),
    tip("🌿", "green", say("Görünümü, yazıyı ve renkleri Ayarlar'dan dilediğin zaman değiştirebilirsin.", "You can change the look, font and colours in Settings whenever you like.")),
  ]);
}

/** Seçilen konuların her biri için bir öneri şablon. */
export const suggested = (topics: readonly Shelf[]) =>
  topics.flatMap((topic) => {
    const shelf = LIBRARY.filter((template) => template.shelf === topic);
    return shelf.find((template) => template.star) ?? shelf[0] ?? [];
  });

export const buildSuggested = (topics: readonly Shelf[], turkish: boolean, now = new Date()) => suggested(topics).map((template) => buildTemplate(template, turkish, now));
