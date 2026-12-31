import { newcomer, recall, remember } from "./memory";
import type { Language } from "../i18n";
import type { Mascot, MascotArea } from "./settings";

/*
 * Potto ile Ferni'nin sözleri. Söz eklemek için ilgili yere bir satır yazmak yeter:
 * "P:" Potto (kibar, bilmiş, süslü), "F:" Ferni (sabırsız, açık sözlü, lafı ters anlar). Bir satırdaki sözler arka arkaya
 * söylenir ve iki dilde de aynı sırayla konuşurlar. İngilizcesi çeviri değildir, kendi şakasını yapar.
 * `alone`: yalnız biri seçiliyken, atışmanın tek başına da anlam taşıyan sözünü kimin söyleyebileceği.
 * `solo`: yalnız biri seçiliyken söylenir; ikisi birlikteyken atışmaları yeter.
 * `again`: kişiyi önceden tanıyan söz; Mindfern'i ilk kez açtığı gün söylenmez.
 * Sözleri kullanıcı onayladı; değişiklik ve yeni söz yine sorulur.
 */
type Written = `${"P" | "F"}: ${string}`;
interface Entry {
  tr: readonly Written[];
  en: readonly Written[];
  alone?: readonly ("P" | "F")[];
  solo?: true;
  again?: true;
}

export const LINES = {
  /** Arama açılınca. */
  open: [
    { tr: ["P: Söyle bakalım istediğini."], en: ["P: Do tell, what are we seeking?"] },
    { tr: ["F: Yine ne unuttun? Söyle de beraber bulalım."], en: ["F: What did you lose this time? Spit it out, we'll find it."], again: true },
    { tr: ["P: Buyurunuz, hafızam emrinizde.", "F: Hangi hafıza? Dün adını unuttun!"], en: ["P: My memory is at your service.", "F: What memory? You forgot your own name yesterday!"], alone: ["P"] },
    { tr: ["F: Geldin mi yine? Yuh sana, daha dün buradaydın!"], en: ["F: You again? You were here yesterday!"], again: true },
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

export type Moment = keyof typeof LINES | "dress";

/**
 * Alanın kendi sözleri: yalnız o alan açıkken, yukarıdakilere ek olarak söylenir. Hepsi atışmadır ve Potto açar; Potto'nun
 * sözü tek başına da söylenir. `dress` kıyafetleri ilk giydiklerinde söylenir, alan türü başına bir kez.
 */
export const AREA_LINES = {
  /** İş. */
  work: {
    dress: [
      { tr: ["P: Ceketim pek vakur durdu efendim.", "F: Vapur mu? Hangi iskeleden?"], en: ["P: I radiate executive poise today.", "F: You radiate damp potting soil, pal."], alone: ["P"] },
      { tr: ["P: Düğme iliklemek edeptendir efendim.", "F: Saksıda düğme mi olur, çorba kasesiyiz biz!"], en: ["P: Formal attire elevates the mind.", "F: Fix my collar before I drop a frond."], alone: ["P", "F"] },
      { tr: ["P: Kravatım pek şık ve muntazam.", "F: Muntazam kim, yeni müdür mü?"], en: ["P: Behold this corporate knot.", "F: Did you get tangled in the blinds?"], alone: ["P"] },
    ],
    open: [
      { tr: ["P: İlim hazinesinde bir arayış mevcut.", "F: Hazine mi? Kazma kürek getirin!"], en: ["P: A noble quest for buried wisdom.", "F: Hope it's not buried under my roots."], alone: ["P"] },
    ],
    none: [
      { tr: ["P: Nafile, sükûtun derinliklerinde kaybolmuş.", "F: Kaybolmadı, masanın altına yuvarlanmıştır."], en: ["P: Alas, lost to the mists of time.", "F: Check behind the couch cushions."], alone: ["P", "F"] },
    ],
    found: [
      { tr: ["P: Fevkalade bir isabet kaydedildi efendim.", "F: Gol oldu, çıkarın kravatları!"], en: ["P: A most triumphant retrieval indeed.", "F: Finally, can I take this collar off?"], alone: ["P"] },
    ],
    much: [
      { tr: ["P: Kaleminizden bal damlıyor maşallah.", "F: Bal değil, mürekkep taştı saksıma!"], en: ["P: Such a torrent of brilliant prose!", "F: My soil is flooding with commas!"], alone: ["P", "F"] },
    ],
    little: [
      { tr: ["P: İktisatlı bir ifade tarzı.", "F: Harfler zamlandı mı?"], en: ["P: Such admirable economy of language.", "F: Are we paying by the letter now?"], alone: ["P", "F"] },
    ],
    idle: [
      { tr: ["P: Heykel gibi beklemek sabır işidir.", "F: Ben de heykel oldum, örümcek ağ ördü!"], en: ["P: Stillness is the mark of a true sage.", "F: A spider just claimed my left leaf."], alone: ["P", "F"] },
      { tr: ["P: Acaba bir mâni mi zuhur etti?", "F: Mâni değil, simitçiyi yakalamaya gitmiştir."], en: ["P: Perhaps they are lost in contemplation.", "F: They're staring at a pigeon."], alone: ["P", "F"] },
    ],
    back: [
      { tr: ["P: Kaldığımız yerden şerefle devam edelim.", "F: Önce şu papyonu bir gevşetin!"], en: ["P: Your return revives our spirits!", "F: I was two minutes from composting!"], alone: ["P", "F"] },
    ],
    night: [
      { tr: ["P: Mehtap altında mesai pek latif.", "F: Ne mehtabı, o ekranın ışığı!"], en: ["P: Such late dedication is admirable.", "F: Plants need sunlight, not overtime!"], alone: ["P"] },
    ],
    click: [
      { tr: ["P: Bir emriniz mi vardı efendim?", "F: Dürtme! Yaprak bu, asansör düğmesi değil!"], en: ["P: Do you require my humble counsel?", "F: Quit poking! My soil is ticklish!"], alone: ["P", "F"] },
    ],
  },
  /** Eğitim: Öğreniyorum. */
  learn: {
    dress: [
      { tr: ["P: Çantamda koca bir külliyat taşıyorum.", "F: Külliyat mı? Mangalda kül mü kalmış?"], en: ["P: My backpack holds boundless intellect.", "F: Great, is there room for a banana?"], alone: ["P"] },
      { tr: ["P: Çantamda mürekkep ve irfan var.", "F: İrfan kim, kantinden mi?"], en: ["P: A true scholar dons his finest satchel.", "F: You look like a radish in luggage."], alone: ["P"] },
      { tr: ["P: İlmi sırtıma yükledim bugün.", "F: Piknik tüpü gibi mi yani?"], en: ["P: Prepare for scholarly elevation!", "F: Wake me when the bell rings for lunch."], alone: ["P"] },
    ],
    open: [
      { tr: ["P: Hafıza deryasına dalış vakti.", "F: Kollukları takmayı unutma!"], en: ["P: Let us scour the grand archives!", "F: Check under the couch cushions first."], alone: ["P"] },
      { tr: ["P: Meçhul bir ibareyi arıyoruz.", "F: Biberiye mi? Mutfağa bak."], en: ["P: A noble quest for lost wisdom!", "F: I lost my snack wrapper last Tuesday."], alone: ["P"] },
    ],
    none: [
      { tr: ["P: Aradığımız sırra kadem bastı.", "F: Bastıysa kaldır ayağını, altına bakalım!"], en: ["P: Alas, an elusive phantom of text.", "F: Did you look behind the toaster?"], alone: ["P"] },
      { tr: ["P: Bu bilgi bizden hicap duyuyor.", "F: Çalının arkasına mı saklandı?"], en: ["P: The archives yield naught but void.", "F: Empty, like the cookie jar again."], alone: ["P"] },
    ],
    found: [
      { tr: ["P: İşte o nadide cevher!", "F: Cevher mi, kayısı çekirdeği mi?"], en: ["P: Eureka! A gem from obscurity!", "F: Oh good, like finding a clean sock."], alone: ["P"] },
    ],
    much: [
      { tr: ["P: Kalemden adeta bir nehir akıyor.", "F: Sel bastı, sandalı getir!"], en: ["P: What a magnificent cascade of ink!", "F: Somebody fetch a canoe!"], alone: ["P", "F"] },
    ],
    little: [
      { tr: ["P: Veciz ve özlü bir beyan.", "F: Vecihi kim, yeni mi geldi?"], en: ["P: Brevity is the soul of wit.", "F: Gravy? Did someone mention gravy?"], alone: ["P"] },
    ],
    idle: [
      { tr: ["P: Derin bir tefekkür hâli bu.", "F: Yoksa teneffüse mi kaçtı?"], en: ["P: Steeped in philosophical stillness.", "F: Definitely counting ceiling tiles."], alone: ["P", "F"] },
      { tr: ["P: Sükûnet içinde ilham bekliyoruz.", "F: Ben zili bekliyorum."], en: ["P: Behold, a mind at rest.", "F: Or they forgot where the fridge is."], alone: ["P", "F"] },
    ],
    back: [
      { tr: ["P: Kutlu avdetiniz pek sevindirdi.", "F: Afiyet mi? Ne yiyoruz?"], en: ["P: Welcome back, seeker of enlightenment!", "F: You missed recess. Tragic, really."], alone: ["P"] },
    ],
    night: [
      { tr: ["P: Gece kandilini yaktık efendim.", "F: Söndür, güneş sanıp açıyorum!"], en: ["P: We burn the midnight oil.", "F: So that's why it smells like fries."], alone: ["P"] },
    ],
    click: [
      { tr: ["P: Yapraklarıma nazikçe dokununuz.", "F: Gıdıklandım, bir daha yap!"], en: ["P: A most decisive tap!", "F: Nice tap, now give me a sandwich."], alone: ["P", "F"] },
    ],
  },
  /** Eğitim: Öğretiyorum. */
  teach: {
    dress: [
      { tr: ["P: Gözlüğüm bana müthiş bir vakar kattı.", "F: Bakar mı? Gözlük bu, tabii bakar."], en: ["P: These spectacles sharpen my sagacity.", "F: Then why are you facing the wall?"], alone: ["P"] },
      { tr: ["P: Bu çerçeve irfanımı taçlandırdı.", "F: Çerçeveye fotoğraf mı koyacağız?"], en: ["P: Behold, a beacon of pedagogy!", "F: Bacon? Before the first bell?"], alone: ["P"] },
    ],
    open: [
      { tr: ["P: Kayıp bir bilgi kırıntısı arayalım.", "F: Simit kırıntısıysa ben buldum."], en: ["P: Summon the ledger of past lectures!", "F: Try the drawer with the old mints."], alone: ["P", "F"] },
    ],
    none: [
      { tr: ["P: Sanki uçtu gitti bu cümle.", "F: Pencereyi açık unutmuşuz!"], en: ["P: Alas, the scroll has vanished!", "F: Probably swept out with the chalk dust."], alone: ["P", "F"] },
    ],
    found: [
      { tr: ["P: Aranan inci sonunda bulundu!", "F: Zili çalayım da kutlayalım!"], en: ["P: Retrieved with utmost precision!", "F: It was in the lost and found."], alone: ["P", "F"] },
    ],
    much: [
      { tr: ["P: Ne velut bir kalem!", "F: Bulut mu? Yağmur mu yağacak?"], en: ["P: An epic treatise unfolds before us!", "F: We're going to need more chalk."], alone: ["P"] },
      { tr: ["P: Muazzam bir metin birikiyor.", "F: Tahtada yer kalmadı, duvara geçiyorum!"], en: ["P: Such abundant eloquence!", "F: Elephants? In the hallway?"], alone: ["P", "F"] },
    ],
    little: [
      { tr: ["P: Kısa ama hikmetli bir kelam.", "F: Zil çaldı, dağılabiliriz bence."], en: ["P: A jewel of austere concision!", "F: Great, early recess for everyone."], alone: ["P"] },
    ],
    idle: [
      { tr: ["P: Derin bir istişare yürütülüyor.", "F: İstasyon mu? Tren mi kalktı?"], en: ["P: An interlude of quiet erudition.", "F: You mean a nap with your glasses on."], alone: ["P"] },
      { tr: ["P: Sessizlik de bir öğretidir aslında.", "F: Sessizse ben zili bir deneyeyim."], en: ["P: Gathering thoughts before the bell.", "F: Let me ring it anyway, just for fun."], alone: ["P"] },
      { tr: ["P: Fikirler demlenmeye bırakılmış.", "F: Demlendiyse bir bardak da bana!"], en: ["P: Such dignified repose.", "F: Nobody's running. My job is boring."], alone: ["P"] },
    ],
    back: [
      { tr: ["P: Şeref verdiniz, başlayabiliriz.", "F: Şeker mi? Ben de alırım."], en: ["P: Order resumes in the grand salon!", "F: Wipe your shoes, I just swept."], alone: ["P"] },
      { tr: ["P: Gıyabınızda pek çok şey düşündüm.", "F: Kebap mı? Kokusu geldi."], en: ["P: Our scholar graces us once more!", "F: Finally! Show me your hall pass."], alone: ["P"] },
    ],
    night: [
      { tr: ["P: Gece mesaisi ilme adanmıştır.", "F: Işığı kapat, nöbet bitti!"], en: ["P: Guiding minds by moonlight.", "F: Lights out! Hall duty is over."], alone: ["P", "F"] },
    ],
    click: [
      { tr: ["P: Dikkat ediniz, gözlüğüm düşebilir.", "F: Zile bastın, teneffüs başladı!"], en: ["P: Careful, my spectacles!", "F: Ding ding! You just started recess."], alone: ["P", "F"] },
    ],
  },
} as const satisfies Record<MascotArea, Partial<Record<Moment, readonly Entry[]>>>;

/** Kıyafeti olmayan alan ilk açılınca bir kez söylenen karşılama. */
export const GREETINGS = {
  personal: { tr: ["P: Zatıalinizi ağırlamak bir şereftir.", "F: Zati Ali kim? Birlikte mi geldiniz?"], en: ["P: Enchanted to make your acquaintance.", "F: A quaint what? Just say hi, Potto."], alone: ["P"] },
  blank: LINES.open[0],
} as const satisfies Record<string, Entry>;

export interface Turn {
  who: Mascot;
  text: string;
}
export interface Talk {
  id: string;
  turns: Turn[];
}

const speaker = (line: string): Mascot => (line[0] === "P" ? "potto" : "ferni");

/**
 * O an söylenebilecek sözler. Sahnede biri varsa atışmalardan yalnız onun sözü alınır; `lead` verilirse sözü o açar.
 * Alanın sözlerini hep Potto açar; dürtülen Ferni ise kendi sözünü tek başına söyler.
 */
function fitting(moment: Moment, language: Language, cast: readonly Mascot[], lead?: Mascot, area?: MascotArea): Talk[] {
  const entries: readonly Entry[] = area ? ((AREA_LINES[area] as Partial<Record<Moment, readonly Entry[]>>)[moment] ?? []) : moment === "dress" ? [] : LINES[moment];
  return entries.flatMap((entry, i) => {
    if ((entry.solo && cast.length > 1) || (entry.again && newcomer())) return [];
    const turns = entry[language].map((line) => ({ who: speaker(line), text: line.slice(3) }));
    const id = `${area ? `${area} ` : ""}${moment} ${i}`;
    const whole = turns.every(({ who }) => cast.includes(who));
    if (whole && (!lead || turns[0]!.who === lead)) return [{ id, turns }];
    if (whole && !(area && moment === "click")) return [];
    const own = turns.find(({ who }) => (whole ? who === lead : cast.includes(who)) && entry.alone?.some((each) => speaker(each) === who));
    return own ? [{ id: `${id} ${own.who}`, turns: [own] }] : [];
  });
}

/** Kıyafet sözünün yerine; söyleyecek kimse yoksa susulur. */
export function greeting(space: keyof typeof GREETINGS, language: Language, cast: readonly Mascot[]): Talk | undefined {
  const turns = GREETINGS[space][language].map((line) => ({ who: speaker(line), text: line.slice(3) }));
  if (turns.every(({ who }) => cast.includes(who))) return { id: `greet ${space}`, turns };
  return cast.includes("potto") ? { id: `greet ${space}`, turns: turns.slice(0, 1) } : undefined;
}

const KEPT = "mascot-said";
/** Bu kadar söz geriye bakılır; en uzun listeden uzundur. */
const REMEMBERED = 120;
const readSaid = () => {
  const kept = recall(KEPT);
  return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
};

/**
 * Söylenmemişlerden birini, hepsi söylendiyse en eskisini seçer. Tek seçenek az önce söylenen sözse susulur:
 * aynı söz art arda gelmez. Alanın söylenmemiş sözleri genel sözlerden önce gelir. Yalnız sözün numarası bu cihazda tutulur.
 */
export function pickTalk(moment: Moment, language: Language, cast: readonly Mascot[], lead?: Mascot, area?: MascotArea, random = Math.random): Talk | undefined {
  newcomer();
  const own = area ? fitting(moment, language, cast, lead, area) : [];
  let all = [...own, ...fitting(moment, language, cast, lead)];
  // İlk gün açacak sözü olmayan, sırasını öbürüne bırakır.
  if (!all.length && lead) all = [...(area ? fitting(moment, language, cast, undefined, area) : []), ...fitting(moment, language, cast)];
  // Öbür sekmede söylenen de sayılır.
  const said = readSaid();
  const unsaid = (talks: readonly Talk[]) => talks.filter(({ id }) => !said.includes(id));
  const ours = unsaid(own);
  const fresh = ours.length ? ours : unsaid(all);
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
