import { arrow, box, type Options, type Starter, StarterKit } from "./parts";

/** Ders çalışan kişinin defteri. */
export function buildLearn(options: Options): Starter {
  const kit = new StarterKit(options);
  const { say, day, workday, stateOf, state, date, head, li, p } = kit;

  // Plan iki gün önce başlamış sayılır; sekiz kartın ikisi bugüne düşer.
  const notes = kit.page(say("İktisat ders notu", "Economics notes"), ["book", "teal"], { props: { exam: [day(12), day(-2)] } });
  kit.finish(notes, [
    head("Bu dersin özeti", "Summary"),
    // Özette iki nokta yoktur; olsaydı bu satır da kart olurdu.
    p(say("Kaynaklar sınırlı olduğu için her seçimin bir bedeli var. Fiyat, alıcı ile satıcının buluştuğu yeri gösterir.", "Resources are limited, so every choice has a cost. The price shows where buyers and sellers meet.")),
    head("Kavramlar", "Key terms"),
    li(say("Fırsat maliyeti: Bir seçim yapınca vazgeçilen en iyi seçeneğin değeri", "Opportunity cost: The value of the best option you give up when you choose")),
    li(say("Talep kanunu: Öbür koşullar aynıyken fiyat artınca talep edilen miktar azalır", "Law of demand: When the price rises and all else stays equal, the quantity demanded falls")),
    li(say("Arz kanunu: Öbür koşullar aynıyken fiyat artınca arz edilen miktar artar", "Law of supply: When the price rises and all else stays equal, the quantity supplied rises")),
    li(say("Denge fiyatı: Talep edilen miktarın arz edilen miktara eşit olduğu fiyat", "Equilibrium price: The price at which quantity demanded equals quantity supplied")),
    li(say("İkame mallar: Biri pahalanınca öbürüne talebin arttığı mallar", "Substitutes: Goods where a higher price for one raises demand for the other")),
    li(say("Tamamlayıcı mallar: Biri pahalanınca öbürüne talebin azaldığı mallar", "Complements: Goods where a higher price for one lowers demand for the other")),
    head("Kendime sorular", "Questions for myself"),
    p(say("Talebin fiyat esnekliği neyi ölçer?", "What does price elasticity of demand measure?")),
    p(say("Fiyat değişince talep edilen miktarın ne kadar değiştiğini", "How much the quantity demanded changes when the price changes")),
    p(say("Enflasyon nedir?", "What is inflation?")),
    p(say("Fiyatların genel düzeyinin sürekli artması", "A sustained rise in the general level of prices")),
  ]);

  const [economics, statistics, history] = [say("İktisat", "Economics"), say("İstatistik", "Statistics"), say("Tarih", "History")];
  const work = kit.database({
    name: say("Ödevler ve sınavlar", "Assignments and exams"),
    icon: "pencil",
    color: "blue",
    fields: { state: state(), day: date(), course: { type: "select", name: say("Ders", "Subject"), choices: [[economics, "blue"], [statistics, "teal"], [history, "orange"]] } },
    views: [{ type: "table" }, { type: "board", by: "state" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Problem setini bitir", "Finish the problem set"), { state: stateOf("doing"), day: day(0), course: economics }],
      [say("İstatistik ödevini yükle", "Hand in the statistics homework"), { state: stateOf("todo"), day: day(workday(2)), course: statistics }],
      [say("Tarih sunumunu hazırla", "Prepare the history presentation"), { state: stateOf("todo"), day: day(workday(6)), course: history }],
      // Kaymaz: "12 gün" sözü ders notundaki sınav günüyle tutmalıdır.
      [say("İktisat sınavı", "Economics exam"), { state: stateOf("todo"), day: day(12, "10:00"), course: economics }],
      [say("Okuma özetini yaz", "Write the reading summary"), { state: stateOf("done"), day: day(-1), course: history }],
    ],
  });

  const room = (n: number) => say(`Derslik ${n}`, `Room ${n}`);
  const calendar = kit.database({
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: { type: "text", name: say("Yer", "Place") } },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [economics, { day: kit.at(kit.next(1), "10:00", "11:30", "week"), place: room(2) }],
      [statistics, { day: kit.at(kit.next(3), "13:00", "14:30", "week"), place: room(5) }],
      // 10.00'da biter: sınav perşembeye denk gelirse üst üste binmez.
      [history, { day: kit.at(kit.next(4), "08:30", "10:00", "week"), place: room(1) }],
    ],
  });

  kit.board(say("Tarih sunumu planı", "History presentation plan"), "orange", [
    box("topic", "oval", [0, 0, 250, 130], say("Sanayi Devrimi", "The Industrial Revolution"), "orange"),
    box("where", "note", [-310, -190, 220, 110], say("Nerede başladı: Britanya", "Where it began: Britain"), "blue"),
    box("engine", "note", [340, -190, 220, 110], say("Buhar makinesi", "The steam engine"), "amber"),
    box("cities", "note", [-310, 210, 220, 110], say("Kentler büyüdü", "Cities grew"), "teal"),
    box("left", "note", [340, 210, 220, 110], say("Bana kalan: 8 slayt, 10 dakika", "To do: 8 slides, 10 minutes"), "pink"),
    ...["where", "engine", "cities", "left"].map((to) => arrow("topic", to)),
  ]);
  return kit.done("study-learn", { task: work.id, event: calendar.id });
}
