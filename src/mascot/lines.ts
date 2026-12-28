import { recall, remember } from "./memory";
import type { Language } from "../i18n";
import type { Mascot } from "./settings";

/*
 * Potto ile Ferni'nin sözleri. Söz eklemek için ilgili yere bir satır yazmak yeter:
 * "P:" Potto (kibar, bilmiş, süslü), "F:" Ferni (sabırsız, açık sözlü, lafı ters anlar). Bir satırdaki sözler arka arkaya
 * söylenir ve iki dilde de aynı sırayla konuşurlar. İngilizcesi çeviri değildir, kendi şakasını yapar.
 * `alone`: yalnız biri seçiliyken, atışmanın tek başına da anlam taşıyan sözünü kimin söyleyebileceği.
 * `solo`: yalnız biri seçiliyken söylenir; ikisi birlikteyken atışmaları yeter.
 * Sözleri kullanıcı onayladı; değişiklik ve yeni söz yine sorulur.
 */
type Written = `${"P" | "F"}: ${string}`;
interface Entry {
  tr: readonly Written[];
  en: readonly Written[];
  alone?: readonly ("P" | "F")[];
  solo?: true;
}

export const LINES = {
  /** Arama açılınca. */
  open: [
    { tr: ["P: Söyle bakalım istediğini."], en: ["P: Do tell, what are we seeking?"] },
    { tr: ["F: Yine ne unuttun? Söyle de beraber bulalım."], en: ["F: What did you lose this time? Spit it out, we'll find it."] },
    { tr: ["P: Buyurunuz, hafızam emrinizde.", "F: Hangi hafıza? Dün adını unuttun!"], en: ["P: My memory is at your service.", "F: What memory? You forgot your own name yesterday!"], alone: ["P"] },
    { tr: ["F: Geldin mi yine? Yuh sana, daha dün buradaydın!"], en: ["F: You again? You were here yesterday!"] },
    { tr: ["P: Bir ipucu lütfedin, gerisini bana bırakın.", "F: Ona bırakma, akşamı bulursun."], en: ["P: One small clue, and leave the rest to me.", "F: Don't. You'll be here till dinner."], alone: ["P"] },
  ],
  /** Bulamayınca. */
  none: [
    { tr: ["F: Bir türlü bulamadın Potto, yuh sana! Elini çabuk tut.", "P: Efendim, usulünce arıyorum.", "F: Usulünce ara da bugün bul!"], en: ["F: Still nothing, Potto? Shame on you, hurry up!", "P: I am searching with method.", "F: Then find it with method, today!"], alone: ["P"] },
    { tr: ["P: Kayıtlarımızda böyle bir şey görünmüyor.", "F: Kayıt dediğin çekmece, onu da ben karıştırdım."], en: ["P: Our records show no such thing.", "F: Your records are a drawer, and I messed it up."], alone: ["P"] },
    { tr: ["F: Yok işte! Yazmadın ki bulalım, yuh sana!", "P: Belki başka bir kelimeyle yazmışsınızdır."], en: ["F: It's not there! You never wrote it, shame on you!", "P: Perhaps you used another word."], alone: ["F", "P"] },
    { tr: ["P: Müsaade edin, bir de şu rafa bakayım.", "F: O raf değil, ben oturuyorum orada!"], en: ["P: Allow me to check this shelf.", "F: That's no shelf, I'm sitting there!"], alone: ["P"] },
  ],
  /** Bulunca. */
  found: [
    { tr: ["P: Arz ederim efendim, buyurunuz.", "F: Ben buldum, o eğildi."], en: ["P: Voilà, as requested.", "F: I found it. He took the bow."], alone: ["P"] },
    { tr: ["F: Al, burnunun dibindeymiş!"], en: ["F: There! Right under your nose!"] },
  ],
  /** Çok yazınca. */
  much: [
    { tr: ["P: Maşallah, kaleminize kuvvet."], en: ["P: Splendid. May your pen never tire."] },
    { tr: ["F: Roman mı bu? Beni de yaz, yakışıklı olayım."], en: ["F: Is this a novel? Put me in it. Make me handsome."] },
    { tr: ["P: Pek mufassal olmuş.", "F: Müfettiş mi gelmiş?"], en: ["P: Most copious!", "F: Who's copying us?"], alone: ["P"] },
    { tr: ["F: Yeter, klavye duman attı!", "P: İlham efendim, ilham."], en: ["F: Enough, the keyboard is smoking!", "P: That is called inspiration."], alone: ["F", "P"] },
  ],
  /** Az yazınca. */
  little: [
    { tr: ["P: Kısa ve öz, pek zarif.", "F: Mürekkep parayla mı?"], en: ["P: Brief and elegant.", "F: What, is ink expensive now?"], alone: ["P", "F"] },
    { tr: ["F: Bu kadar mı? Yuh sana, bakkal listem bundan uzun!"], en: ["F: That's it? Shame on you, my shopping list is longer!"] },
    { tr: ["P: Az söz, çok mana.", "F: Çok mama mı? Nerede?"], en: ["P: Few words, much meaning.", "F: Much eating? Where?"], alone: ["P"] },
  ],
  /** Uzun süre yazmayınca. */
  idle: [
    { tr: ["P: Zannederim tefekküre daldı.", "F: Ne tefekkürü, çay koymaya gitti."], en: ["P: Lost in contemplation, I presume.", "F: Lost in the kitchen, more like."], alone: ["P"] },
    { tr: ["F: Hişt! Uyudun mu?"], en: ["F: Psst! Did you fall asleep?"] },
    { tr: ["P: Sükût altındır.", "F: Bozduralım da bir simit alalım."], en: ["P: Silence is golden.", "F: Great, let's sell it and buy a snack."], alone: ["P"] },
    { tr: ["F: Ben burada kök saldım, sen hâlâ bakıyorsun!"], en: ["F: I've grown roots here and you're still staring!"] },
  ],
  /** Geri dönünce. */
  back: [
    { tr: ["P: Teşrifinizle şenlendik.", "F: Neredeydin? Potto anlattı da anlattı, kulağım soldu."], en: ["P: Your return delights us.", "F: Where were you? He talked till my leaves wilted."], alone: ["P"] },
    { tr: ["F: Neredeydin? Sıkıntıdan yaprak saydım!"], en: ["F: Where were you? I was counting leaves!"], solo: true },
  ],
  /** Gece geç saatte. */
  night: [
    { tr: ["P: Vakit hayli ilerledi efendim.", "F: Yat artık, ben bile kapandım!"], en: ["P: The hour grows late.", "F: Go to bed! Even I have folded up."], alone: ["P", "F"] },
  ],
  /** Üstlerine tıklayınca. */
  click: [
    { tr: ["P: Rica ederim, saksıma dokunmayınız."], en: ["P: Kindly mind the pot."] },
    { tr: ["F: Dürtme! Yaprak bu, kapı zili değil!"], en: ["F: Quit poking! It's a leaf, not a doorbell!"] },
  ],
  /** Susturunca. */
  mute: [
    { tr: ["P: Hay hay, sustuk.", "F: Ben susmadım, o sustu. Peki, tamam."], en: ["P: As you wish, not a word.", "F: He's quiet, I'm not. Fine, fine."], alone: ["P"] },
    { tr: ["F: İyi be, sustum! Sonra yalvarma ama."], en: ["F: Fine, I'm quiet! Don't come begging later."], solo: true },
  ],
} as const satisfies Record<string, readonly Entry[]>;

export type Moment = keyof typeof LINES;
export interface Turn {
  who: Mascot;
  text: string;
}
export interface Talk {
  id: string;
  turns: Turn[];
}

const speaker = (line: string): Mascot => (line[0] === "P" ? "potto" : "ferni");

/** O an söylenebilecek sözler. Sahnede biri varsa atışmalardan yalnız onun sözü alınır; `lead` verilirse sözü o açar. */
function fitting(moment: Moment, language: Language, cast: readonly Mascot[], lead?: Mascot): Talk[] {
  return (LINES[moment] as readonly Entry[]).flatMap((entry, i) => {
    if (entry.solo && cast.length > 1) return [];
    const turns = entry[language].map((line) => ({ who: speaker(line), text: line.slice(3) }));
    const id = `${moment} ${i}`;
    if (turns.every(({ who }) => cast.includes(who))) return !lead || turns[0]!.who === lead ? [{ id, turns }] : [];
    const own = turns.find(({ who }) => cast.includes(who) && entry.alone?.some((each) => speaker(each) === who));
    return own ? [{ id: `${id} ${own.who}`, turns: [own] }] : [];
  });
}

const KEPT = "mascot-said";
/** Bu kadar söz geriye bakılır; en uzun listeden uzundur. */
const REMEMBERED = 60;
const readSaid = () => {
  const kept = recall(KEPT);
  return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
};

/**
 * Söylenmemişlerden birini, hepsi söylendiyse en eskisini seçer. Tek seçenek az önce söylenen sözse susulur:
 * aynı söz art arda gelmez. Yalnız sözün numarası bu cihazda tutulur.
 */
export function pickTalk(moment: Moment, language: Language, cast: readonly Mascot[], lead?: Mascot, random = Math.random): Talk | undefined {
  const all = fitting(moment, language, cast, lead);
  // Öbür sekmede söylenen de sayılır.
  const said = readSaid();
  const fresh = all.filter(({ id }) => !said.includes(id));
  const chosen = fresh.length ? fresh[Math.floor(random() * fresh.length)]! : all.toSorted((a, b) => said.lastIndexOf(a.id) - said.lastIndexOf(b.id))[0];
  if (!chosen || chosen.id === said.at(-1)) return undefined;
  remember(KEPT, [...said.filter((id) => id !== chosen.id), chosen.id].slice(-REMEMBERED));
  return chosen;
}

/** Susturulunca söylenecek; `note` nereden açılacağını söyler. Tek başına bir vedası olmayan yalnız notu söyler. */
export const farewell = (language: Language, cast: readonly Mascot[], note: string): [Talk, string] => {
  const talk = pickTalk("mute", language, cast);
  return talk ? [talk, note] : [{ id: "mute", turns: [{ who: cast[0]!, text: note }] }, ""];
};

/** Bir sözün ekranda kalma süresi: okunacak kadar uzun, bekletmeyecek kadar kısa. */
export const readingTime = (text: string) => Math.min(6500, Math.max(2600, 1300 + 62 * text.length));

const LAST = "mascot";
let last: string | null = null;
/** Aramayı sırayla açarlar: bir Potto, bir Ferni. Sıra yalnız bu cihazda tutulur. */
export function nextMascot(): Mascot {
  try {
    last = localStorage.getItem(LAST) ?? last;
  } catch {
    // Saklama kapalıysa sıra pencere kapanana kadar sürer.
  }
  const next = last === "potto" ? "ferni" : "potto";
  last = next;
  try {
    localStorage.setItem(LAST, next);
  } catch {
    // Yukarıdakiyle aynı.
  }
  return next;
}
