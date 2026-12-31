import { dayTitle } from "../home/capture";
import { type Options, type Starter, StarterKit } from "./parts";

/** Günlük, planlar ve bütçe. Burada günler hafta sonuna denk gelse de kaymaz. */
export function buildPersonal(options: Options): Starter {
  const kit = new StarterKit(options);
  const { say, day, date, head, li, p, todo, step, fold } = kit;

  const journal = kit.page(say("Günlük", "Journal"), ["sun", "orange"]);
  kit.finish(journal, [kit.keep(p(say("Kenar çubuğundaki Bugün'e bas, günün sayfası burada açılır.", "Choose Today in the sidebar and the day's page opens here.")))]);
  // Mevsim söylenmez: takım yılın her günü kurulabilir.
  const yesterday = kit.add({ kind: "page", title: dayTitle(day(-1), options.turkish ? "tr" : "en"), icon: { name: "sun", color: "orange" }, parent: journal, props: { day: day(-1) } });
  kit.finish(yesterday, [
    p(say("İşten çıkınca eve yürüdüm. Köşedeki fırın yeni açılmış, sıcak simit aldım.", "I walked home after work. The bakery on the corner has just opened, so I bought warm bread.")),
    p(say("Akşam ablamla uzun uzun konuştuk. Bir ara birlikte bir yere gidelim dedik.", "Had a long call with my sister in the evening. We said we should go somewhere together soon.")),
    p(say("Günden kalan güzel şey, dönüş yolunun sessizliği.", "The good part of today was how quiet the streets were on the way back.")),
  ]);

  const calendar = kit.database({
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: { type: "text", name: say("Yer", "Place") } },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [say("Can'la kahvaltı", "Breakfast with Leo"), { day: { start: day(kit.next(6), "10:30") }, place: say("Sahildeki kafe", "Café by the shore") }],
      [say("Annemin doğum günü", "Mum's birthday"), { day: { start: day(9), repeat: { every: 1, unit: "year" } } }],
      [say("Tatil", "Holiday"), { day: { start: day(30), end: day(33) }, place: say("Kapadokya", "Lisbon") }],
    ],
  });

  const habits = kit.database({
    name: say("Alışkanlıklar", "Habits"),
    icon: "check",
    color: "teal",
    fields: {
      water: { type: "check", name: say("Su iç", "Drink water") },
      walk: { type: "check", name: say("Yürü", "Walk") },
      read: { type: "check", name: say("Kitap oku", "Read") },
      part: { type: "formula", name: say("Tamamlanan", "Done"), more: { formula: "round(({water} + {walk} + {read}) / 3 * 100)", format: "percent" } },
      day: date(),
    },
    views: [{ type: "table" }],
    rows: ([[-2, true, true, false], [-1, true, false, true], [0, false, false, false]] as const).map(([after, water, walk, read]) => [
      new Intl.DateTimeFormat(options.turkish ? "tr" : "en", { weekday: "long" }).format(new Date(`${day(after)}T12:00`)),
      { ...(water && { water }), ...(walk && { walk }), ...(read && { read }), day: day(after) },
    ]),
  });
  // Sayılsaydı bugünün satırı ana sayfada bitmemiş iş gibi dururdu.
  kit.pages.find(({ id }) => id === habits.id)!.style = { uncounted: true };

  const trip = kit.page(say("Kapadokya planı", "Lisbon plan"), ["plane", "blue"]);
  kit.finish(trip, [
    p(say("Dört gün, iki kişi. Acele yok.", "Four days, two of us. No rush.")),
    head("Gitmeden", "Before we go"),
    todo(say("Otobüs biletlerini al", "Buy the train tickets to the airport")),
    todo(say("Kalacak yeri ayır", "Book somewhere to stay"), true),
    todo(say("Ev anahtarını komşuya bırak", "Leave the house key with the neighbour")),
    head("Gün gün", "Day by day"),
    step(say("Yerleş, Göreme'de akşam yürüyüşü", "Settle in, evening walk in Alfama")),
    step(say("Erken kalk, balonları izle, sonra açık hava müzesi", "Tram ride in the morning, viewpoint at sunset")),
    step(say("Ihlara Vadisi'nde yürüyüş", "Belém and the river")),
    step(say("Kahvaltı ve dönüş", "Breakfast and home")),
    head("Çanta", "Bag"),
    fold(say("Unutma", "Don't forget"), li(say("Akşam için hırka", "Light jacket")), li(say("Yürüyüş ayakkabısı", "Walking shoes")), li(say("Şarj aleti", "Charger"))),
  ]);

  const lines: [string, number, number][] = options.turkish
    ? [["Kira", 15000, 15000], ["Market", 8000, 5200], ["Faturalar", 2500, 1900], ["Ulaşım", 1800, 1100], ["Dışarıda yemek", 2000, 2300]]
    : [["Rent", 1200, 1200], ["Groceries", 450, 310], ["Bills", 180, 165], ["Transport", 90, 60], ["Eating out", 160, 185]];
  const number = { n: "group" } as const;
  const total = { n: "group", b: true } as const;
  const top = { b: true, fill: "green" } as const;
  const last = lines.length + 1;
  const sum = (column: string) => ({ f: `=${say("TOPLA", "SUM")}(${column}2:${column}${last})`, s: total });
  kit.sheet(
    say("Aylık bütçe", "Monthly budget"),
    "wallet",
    [
      [{ v: say("Kalem", "Item"), s: top }, ...["Plan", say("Harcanan", "Spent"), say("Kalan", "Left")].map((v) => ({ v, s: { ...top, a: "right" as const } }))],
      ...lines.map(([name, plan, spent], i) => [{ v: name }, { v: plan, s: number, e: true as const }, { v: spent, s: number, e: true as const }, { f: `=B${i + 2}-C${i + 2}`, s: number }]),
      [{ v: say("Toplam", "Total"), s: { b: true } }, sum("B"), sum("C"), sum("D")],
    ],
    { 0: 150 },
  );
  return kit.done("personal", { event: calendar.id, daily: journal });
}
