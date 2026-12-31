import { dayTitle } from "../../home/capture";
import { arrow, box } from "../../starters/parts";
import type { WriteBook } from "../book";
import { BookKit, page } from "./kit";

/** Günlük, evdeki işler, bütçe ve iki gezi planı. Günler hafta sonuna denk gelse de kaymaz; yazılar her gün ve her saat doğru olmalıdır. */
export const book: WriteBook = (options) => {
  const kit = new BookKit(options);
  const { say, day, state, stateOf, date, P, H, L, T, N, Q, F } = kit;
  const language = options.turkish ? "tr" : "en";
  const now = options.now ?? new Date();
  const text = (tr: string, en: string) => ({ type: "text" as const, name: say(tr, en) });

  // İş defterindeki fuarın ertesi günü, cumartesi.
  const city = kit.next(3) + 14 + 3;

  kit.note("look", ["Buradan bak", "Look here first"], ["compass", "red"], { pinned: true, uncounted: true, ago: 21 }, [
    kit.yours("birinin günlüğü, planları, tarifleri ve bütçesi", "someone's journal, plans, recipes and budget"),
    H("Önce bunlara bak", "Start with these"),
    L("[[journal]]: her günün kendi sayfası", "[[journal]]: a page for every day"),
    L("[[trip]]: dört günlük bir gezi, yapılacakları ve çantasıyla", "[[trip]]: four days away, with the to-dos and the packing list"),
    L("[[budget]]: bir sayı değişince toplam da değişen tablo", "[[budget]]: change a number and the total changes too"),
    kit.try(),
    T("Ana sayfadaki kutuya “yarın 20.00 berber” yaz; Takvim'e günüyle eklenir", "Type “barber tomorrow 8pm” in the box on the home page; it lands on the calendar"),
    T("Ara'ya “vapur” yaz; sözcüğün geçtiği sayfalar çıkar", "Search for “ferry” to find every page that mentions it"),
    kit.slash(),
    kit.p(),
  ]);

  kit.note("journal", ["Günlük", "Journal"], ["sun", "orange"], { ago: 1 }, [
    P("Kenar çubuğundaki Bugün'e bas, günün sayfası burada açılır. İki satır da yeter, boş kalan gün de olur.", "Choose Today in the sidebar and the day's page opens here. Two lines are plenty, and skipping a day is fine."),
    L("[[today]]", "[[today]]"),
    L("[[bakery]]", "[[bakery]]"),
    L("[[lesson]]", "[[lesson]]"),
    L("[[decision]]", "[[decision]]"),
  ]);
  const diary = (key: string, after: number, blocks: ReturnType<typeof P>[]) => {
    const title = dayTitle(day(after), language);
    kit.note(key, [title, title], ["sun", "orange"], { in: "journal", ago: -after, props: { day: day(after) } }, blocks);
  };
  diary("today", 0, [
    P("Geçen akşam işten erken çıktım, sahilde yürüdüm. Uzun zamandır ilk kez telefona bakmadım.", "The other evening I left work early and walked by the sea. First time in ages I didn't check my phone."),
    P("Bunu haftada bir yapsam yeter.", "Once a week would be enough."),
    T("Ablamı ara, tatil günlerini konuş", "Call my sister about the holiday dates"),
    P("Tatil için [[trip]] sayfasını açtım, yarısı dolu bile.", "Started [[trip]] for the holiday. It's half full already."),
    kit.p(),
  ]);
  diary("bakery", -1, [
    kit.isWeekend(-1)
      ? P("Pazardan eve yürüyerek döndüm. Köşedeki fırın yeni açılmış, sıcak simit aldım.", "I walked home from the market. The bakery on the corner has just opened, so I bought warm bread.")
      : P("İşten çıkınca eve yürüdüm. Köşedeki fırın yeni açılmış, sıcak simit aldım.", "I walked home after work. The bakery on the corner has just opened, so I bought warm bread."),
    P("Akşam ablamla uzun uzun konuştuk. Bir ara birlikte bir yere gidelim dedik.", "Had a long call with my sister in the evening. We said we should go somewhere together soon."),
    Q("Günden kalan güzel şey, dönüş yolunun sessizliği.", "The good part of today was how quiet the streets were on the way back."),
  ]);
  diary("lesson", -2, [
    kit.isWeekend(-2)
      ? P("Öğleden sonra iktisat notlarını açtım. Fırsat maliyetini sonunda anladım.", "Opened my economics notes in the afternoon. I finally understand opportunity cost.")
      : P("Akşam dersi uzadı, eve geç geldim. Fırsat maliyetini sonunda anladım.", "Evening class ran late, so I got home late. I finally understand opportunity cost."),
    P("Mercimek çorbası yaptım, tarif [[recipes]] içinde. Limonu bu sefer unutmadım.", "Made lentil soup, the recipe is in [[recipes]]. Remembered the lemon this time."),
    L("Kitap 40 sayfa ilerledi", "40 pages further in my book"),
  ]);
  diary("decision", -3, [
    P("Karar verdim, fuardan sonra hemen dönmüyorum. [[city]] bana iyi gelecek.", "Decided I'm not flying straight back after the trade fair. [[city]] will do me good."),
    P("Can da belgeseli hatırlattı, hâlâ izlemedim.", "Leo reminded me about the documentary. Still haven't watched it."),
  ]);

  kit.list("calendar", {
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: text("Yer", "Place") },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [say("Can'la kahvaltı", "Breakfast with Leo"), { day: { start: day(kit.next(6), "10:30") }, place: say("Sahildeki kafe", "Café by the shore") }],
      [say("Annemin doğum günü", "Mum's birthday"), { day: { start: day(9), repeat: { every: 1, unit: "year" } } }, [P("Hediye fikri [[ideas]] sayfasında.", "Gift idea is in [[ideas]].")]],
      [say("İzmir'de bir gün", "A day in Vancouver"), { day: day(city) }, [P("Plan [[city]] sayfasında. Vapur saatlerine bak.", "The plan is in [[city]]. Check the ferry times.")]],
      [say("Tatil", "Holiday"), { day: { start: day(30), end: day(33) }, place: say("Kapadokya", "Lisbon") }, [P("[[trip]]", "[[trip]]")]],
      ...kit.weekly(say("Yüzme", "Swimming"), 2, "19:00", "20:00", say("Mahalledeki havuz", "The local pool")),
      [say("Kombi bakımı", "Boiler service"), { day: { start: day(5, "14:00") }, place: say("Ev", "Home") }],
      [say("Sinema, ablamla", "Cinema with my sister"), { day: { start: day(-6, "19:30") }, place: say("Meydandaki salon", "The one on the square") }],
      [say("Can'ın taşınması", "Helping Leo move"), { day: { start: day(-11, "11:00") } }, [P("Dört kat, asansör yok. Pizza ondan.", "Four floors, no lift. Pizza was on him.")]],
      [say("Mahalle şenliği", "Street fair"), { day: day(-16) }],
    ],
  });

  const weekday = new Intl.DateTimeFormat(language, { weekday: "long" });
  // İlk kutu satırın bitip bitmediğini söyler; boş kalan geçmiş gün kırmızı görünürdü.
  const ticks = ["...", "xx.", "x.x", "xxx", "x..", "xx.", "x.x", "xxx", "x.x", "x..", "xx.", "xxx", "x..", "xx."];
  kit.list("habits", {
    name: say("Alışkanlıklar", "Habits"),
    icon: "check",
    color: "teal",
    fields: {
      day: date(),
      water: { type: "check", name: say("Su iç", "Drink water") },
      walk: { type: "check", name: say("Yürü", "Walk") },
      read: { type: "check", name: say("Kitap oku", "Read") },
      part: { type: "formula", name: say("Tamamlanan", "Done"), more: { formula: "round(({water} + {walk} + {read}) / 3 * 100)", format: "percent" } },
    },
    views: [{ type: "table", sort: "day", desc: true, sums: { part: "average" } }, { type: "calendar", by: "day" }],
    rows: ticks.map((marks, ago) => [
      weekday.format(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago, 12)),
      { day: day(-ago), ...Object.fromEntries(["water", "walk", "read"].filter((_, i) => marks[i] === "x").map((name) => [name, true])) },
    ]),
    // Sayılsaydı bugünün satırı ana sayfada bitmemiş iş gibi dururdu.
  }, { uncounted: true, ago: 1 }, [150, 140, 120, 120, 130, 150]);

  kit.note("trip", ["Kapadokya planı", "Lisbon plan"], ["plane", "blue"], { ago: 1 }, [
    P("Dört gün, iki kişi. Acele yok.", "Four days, two of us. No rush."),
    P("Yola çıkış [[@30]].", "We leave on [[@30]]."),
    H("Gitmeden", "Before we go"),
    T("Otobüs biletlerini al", "Buy the train tickets to the airport"),
    T("Kalacak yeri ayır", "Book somewhere to stay", true),
    T("Ev anahtarını komşuya bırak", "Leave the house key with the neighbour"),
    H("Gün gün", "Day by day"),
    N("Yerleş, Göreme'de akşam yürüyüşü", "Settle in, evening walk in Alfama"),
    N("Erken kalk, balonları izle, sonra açık hava müzesi", "Tram ride in the morning, viewpoint at sunset"),
    N("Ihlara Vadisi'nde yürüyüş", "Belém and the river"),
    N("Kahvaltı ve dönüş", "Breakfast and home"),
    P("Sırası ve yedekleri [[route]] tahtasında.", "The order and the backups are on the [[route]]."),
    H("Çanta", "Bag"),
    F("Unutma", "Don't forget", L("Akşam için hırka", "Light jacket"), L("Yürüyüş ayakkabısı", "Walking shoes"), L("Şarj aleti", "Charger"), L("Yolda okunacak kitap", "A book for the journey")),
    H("Daha karar vermedik", "Not decided yet"),
    L("Balona binecek miyiz, yoksa aşağıdan izlemek yeter mi?", "Day trip to Sintra, or a slow day in town?"),
    L("Avanos'ta çömlek denemek ablamın fikri.", "The tile workshop is my sister's idea."),
  ]);
  kit.draw("route", ["Gezi haritası", "Trip board"], "orange", { in: "trip", ago: 2 }, [
    box("one", "rect", [0, 0, 220, 110], say("1. gün\nGöreme, yürüyüş", "Day 1\nAlfama, a walk"), "blue"),
    box("two", "rect", [320, 0, 220, 110], say("2. gün\nBalonlar, müze", "Day 2\nTram, viewpoint"), "orange"),
    box("three", "rect", [320, 210, 220, 110], say("3. gün\nIhlara Vadisi", "Day 3\nBelém, the river"), "teal"),
    box("four", "rect", [0, 210, 220, 110], say("4. gün\nKahvaltı, dönüş", "Day 4\nBreakfast, home"), "purple"),
    box("rain", "note", [640, 150, 220, 130], say("Yağmur yağarsa yer altı şehri", "If it rains, the tile museum"), "green"),
    box("early", "note", [640, -40, 220, 130], say("Balon için 5.00'te kalkılacak. Ablam biliyor mu?", "First tram, before the queue. Does my sister know?"), "pink"),
    page("card", [-5, -150, 230, 90], "trip"),
    ...[["one", "two"], ["two", "three"], ["three", "four"], ["rain", "three"], ["early", "two"]].map(([from, to]) => arrow(from!, to!)),
  ]);

  const items = options.turkish ? ["Kira", "Market", "Faturalar", "Ulaşım", "Dışarıda yemek"] : ["Rent", "Groceries", "Bills", "Transport", "Eating out"];
  // Yeniden eskiye üç ay: kalem kalem [plan, harcanan].
  const months: [number, number][][] = options.turkish
    ? [
        [[15000, 15000], [8000, 5200], [2500, 1900], [1800, 1100], [2000, 2300]],
        [[15000, 15000], [8000, 8650], [2500, 2480], [1800, 1750], [2000, 1600]],
        [[15000, 15000], [7500, 7320], [2500, 2910], [1800, 1500], [2000, 2150]],
      ]
    : [
        [[1200, 1200], [450, 310], [180, 165], [90, 60], [160, 185]],
        [[1200, 1200], [450, 470], [180, 176], [90, 85], [160, 140]],
        [[1200, 1200], [430, 415], [180, 205], [90, 72], [160, 172]],
      ];
  const number = { n: "group" } as const;
  const last = items.length + 1;
  const monthName = new Intl.DateTimeFormat(language, { month: "long" });
  kit.sums("budget", ["Aylık bütçe", "Monthly budget"], ["wallet", "green"], { ago: 1 }, months.map((lines, ago) => ({
    name: monthName.format(new Date(now.getFullYear(), now.getMonth() - ago, 1, 12)),
    widths: { 0: 150 },
    lines: [
      kit.top("green", say("Kalem", "Item"), "Plan", say("Harcanan", "Spent"), say("Kalan", "Left")),
      ...lines.map(([plan, spent], i) => [{ v: items[i]! }, { v: plan, s: number }, { v: spent, s: number }, { f: `=B${i + 2}-C${i + 2}`, s: number }]),
      [{ v: say("Toplam", "Total"), s: { b: true as const } }, kit.sum("B", 2, last, number), kit.sum("C", 2, last, number), kit.sum("D", 2, last, number)],
      [],
      [ago === 0 ? kit.hint("Bunu dene: markete ekle, kalan azalır.", "Try this: spend more on groceries, less is left.") : ago === 1 ? kit.hint("Market taştı, dışarıda az yedik.", "Groceries went over, but we ate out less.") : kit.hint("Fatura yüksek geldi.", "The bills were high.")],
    ],
  })));

  kit.note("city", ["İzmir'de bir gün", "A day in Vancouver"], ["map", "teal"], { ago: 3, cover: { seed: 21, first: "orange", second: "pink" } }, [
    P(`[[@${city}]], fuar bitti, uçak akşam. Gün benim.`, `[[@${city}]], the fair is over and my flight is in the evening. The day is mine.`),
    kit.cols(
      [H("Sabah", "Morning"), L("Boyoz ve çay", "Breakfast at the Granville Island market"), L("Kemeraltı, acele etmeden", "A slow look around the stalls"), L("Kızlarağası Hanı'nda kahve", "Coffee by the water")],
      [H("Öğleden sonra", "Afternoon"), L("Konak'tan Karşıyaka'ya vapur", "The SeaBus ferry to North Vancouver and back"), L("Dönüşte Kordon'da yürüyüş", "Walk along the seawall"), L("Gün batımından önce bir bank bul", "Find a bench before I have to leave")],
    ),
    T("Bavulu bırakacak yer sor", "Ask where I can leave my suitcase"),
    H("Belki", "Maybe"),
    L("Asansörden körfeze bakmak", "Stanley Park, if my legs agree"),
    L("Ablama küçük bir şey almak", "Something small for my sister"),
  ]);

  const kinds = [say("Çorba", "Soup"), say("Ana yemek", "Main"), say("Kahvaltı", "Breakfast"), say("Tatlı", "Sweet")] as const;
  kit.list("recipes", {
    name: say("Tarifler", "Recipes"),
    icon: "recipe",
    color: "amber",
    fields: { kind: { type: "select", name: say("Tür", "Kind"), choices: [[kinds[0], "orange"], [kinds[1], "green"], [kinds[2], "amber"], [kinds[3], "pink"]] }, time: { type: "number", name: say("Dakika", "Minutes") }, stars: { type: "number", name: say("Puan", "Rating"), more: { format: "stars" } } },
    views: [{ type: "gallery" }, { type: "table", sort: "time" }],
    rows: [
      [say("Mercimek çorbası", "Lentil soup"), { kind: kinds[0], time: 35, stars: 5 }, [
        H("Malzemeler", "Ingredients"),
        L("1 su bardağı kırmızı mercimek", "1 cup red lentils"), L("1 soğan, 1 havuç, 1 patates", "1 onion, 1 carrot, 1 potato"), L("6 su bardağı su", "6 cups water"), L("1 yemek kaşığı salça, tereyağı, toz biber", "1 tbsp tomato paste, butter, paprika"),
        H("Yapılışı", "Method"),
        N("Soğanı kavur, salçayı ekle.", "Fry the onion and stir in the tomato paste."), N("Mercimek, sebze ve suyu koy, 25 dakika kısık ateşte pişir.", "Add the lentils, vegetables and water. Simmer for 25 minutes."), N("Blenderdan geçir, tuzunu ayarla.", "Blend and add salt to taste."), N("Üstüne biberli tereyağı gezdir, limonla ver.", "Pour over the paprika butter and serve with lemon."),
        P("Ablamın notu, bir tutam kimyon.", "My sister's tip is a pinch of cumin."),
      ]],
      [say("Menemen", "Eggs with tomato and peppers"), { kind: kinds[2], time: 15, stars: 5 }, [P("Soğanlı mı soğansız mı tartışması sürüyor. Bizde soğansız.", "Onion or no onion? We say no onion.")]],
      [say("Fırında sebze", "Roast vegetables"), { kind: kinds[1], time: 50, stars: 4 }, [P("Kabak en son girsin, yoksa dağılıyor.", "Put the courgette in last or it falls apart.")]],
      [say("Zeytinyağlı fasulye", "Green beans in olive oil"), { kind: kinds[1], time: 45, stars: 4 }, [P("Ertesi gün daha güzel.", "Better the next day.")]],
      [say("Sütlaç", "Rice pudding"), { kind: kinds[3], time: 40, stars: 3 }, [P("Altı tuttu. Bir dahakine kısık ateş ve sürekli karıştır.", "It stuck to the pan. Lower heat next time, and keep stirring.")]],
      [say("Muzlu kek", "Banana bread"), { kind: kinds[3], time: 60, stars: 4 }, [P("Üç kararmış muz. Şeker az yeter.", "Three very ripe bananas. Go easy on the sugar.")]],
    ],
  }, { ago: 2 });

  const watch = [say("İzlenecek", "To watch"), say("Yarıda", "Halfway"), say("İzlendi", "Watched")] as const;
  kit.list("films", {
    name: say("İzlenecekler", "To watch"),
    icon: "film",
    color: "purple",
    fields: { state: { type: "status", name: say("Durum", "Status"), choices: [[watch[0], "gray"], [watch[1], "blue"], [watch[2], "green", true]] }, from: text("Kimden", "From"), stars: { type: "number", name: say("Puan", "Rating"), more: { format: "stars" } } },
    views: [{ type: "table" }, { type: "board", by: "state" }],
    rows: [
      [say("Okyanus belgeseli", "The ocean documentary"), { state: watch[0], from: say("Can", "Leo") }, [P("Üçüncü kez hatırlattı. Bu hafta.", "He's reminded me three times now. This week.")]],
      [say("Ablamın sevdiği polisiye dizi", "The detective series my sister loves"), { state: watch[1], from: say("Ablam", "My sister") }, [P("Dördüncü bölümde kaldım. Kim olduğunu söyletme.", "I'm on episode four. Don't let her tell me who did it.")]],
      [say("Eski siyah beyaz komedi", "That old black and white comedy"), { state: watch[0], from: say("Annem", "Mum") }],
      [say("Trende geçen film", "The one set on a train"), { state: watch[2], from: say("Ablam", "My sister"), stars: 4 }, [P("Sinemada izledik. Sonu biraz uzun.", "Saw it at the cinema. The ending drags a little.")]],
      [say("Aşçı yarışması", "The cooking contest"), { state: watch[2], from: say("Kendim buldum", "Found it myself"), stars: 3 }],
      [say("Dağ kulübesi yapan adam", "The man building a cabin"), { state: watch[2], from: say("Can", "Leo"), stars: 5 }],
    ],
  }, { ago: 4 });

  kit.list("house", {
    name: say("Evdeki işler", "Around the house"),
    icon: "tools",
    color: "green",
    fields: { state: state(), day: date(), room: { type: "select", name: say("Yer", "Room"), choices: [[say("Mutfak", "Kitchen"), "amber"], [say("Salon", "Living room"), "blue"], [say("Banyo", "Bathroom"), "teal"]] } },
    views: [{ type: "board", by: "state" }, { type: "table" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Damlayan musluğu değiştir", "Replace the dripping tap"), { state: stateOf("doing"), day: day(0), room: say("Banyo", "Bathroom") }, [P("Conta aldım, olmadı. Musluğun kendisi değişecek.", "Tried a new washer, no luck. The whole tap has to go.")]],
      [say("Su faturasını öde", "Pay the water bill"), { state: stateOf("todo"), day: day(2) }],
      [say("Perde için ölçü al", "Measure for curtains"), { state: stateOf("todo"), day: day(4), room: say("Salon", "Living room") }],
      [say("Eski telefonu geri dönüşüme ver", "Recycle the old phone"), { state: stateOf("todo"), day: day(8) }],
      [say("Kombi için servis çağır", "Book the boiler service"), { state: stateOf("done"), day: day(-2), room: say("Mutfak", "Kitchen") }],
      [say("Kitap rafını duvara sabitle", "Fix the bookshelf to the wall"), { state: stateOf("done"), day: day(-5), room: say("Salon", "Living room") }],
      [say("Buzdolabını temizle", "Clean out the fridge"), { state: stateOf("done"), day: day(-9), room: say("Mutfak", "Kitchen") }],
    ],
  });

  kit.note("ideas", ["Aklıma gelenler", "Things on my mind"], ["idea", "amber"], { ago: 2 }, [
    P("Sırasız. Bir işe yarayan olursa kendi sayfasına taşınır.", "In no order. If one turns into something, it gets its own page."),
    F("Annemin hediyesi", "Mum's present", P("Eski fotoğraflardan küçük bir albüm. [[@7]] gününe kadar bastırmak lazım.", "A small album of old photos. Has to be printed by [[@7]]."), L("Yazlıktaki masa", "The table at the summer house"), L("Üçümüzün mutfaktaki resmi", "The three of us in the kitchen")),
    F("Salonun yeri", "Moving the living room around", P("Koltuk pencerenin önüne sığar mı? Perdeyle birlikte ölç.", "Would the sofa fit under the window? Measure it with the curtains.")),
    F("Bir gün öğrenirim", "Someday I'll learn", L("Ekmek yapmak, köşedeki fırın kadar olmasa da", "Baking bread, even if it's not as good as the corner bakery"), L("Yüzerken doğru nefes almak", "Breathing properly when I swim"), L("Bir şarkıyı baştan sona gitarla çalmak", "One whole song on the guitar")),
    L("Telefonsuz yürüyüş, haftada bir", "A walk without my phone, once a week"),
    L("Can'la yılda bir şehir", "One new city a year with Leo"),
    Q("Az plan, çok yürüyüş.", "Fewer plans, more walks."),
  ]);

  return kit.book("today", {
    homes: { task: "house", event: "calendar", daily: "journal" },
    recent: ["trip", "budget", "ideas", "city"],
    busy: ["bakery", "ideas", "trip", "lesson", "journal"],
    open: ["journal"],
  });
};
