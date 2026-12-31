import { arrow, box } from "../../starters/parts";
import { fold } from "../../ui/fold";
import type { WriteBook } from "../book";
import { BookKit, page } from "./kit";

/**
 * Ders çalışan birinin defteri: on iki gün sonra iktisat sınavı, önümüzdeki hafta tarih sunumu var.
 * Kart olan sayfalarda iki noktalı ve soru işaretli her satır karttır; açıklamalar bu yüzden onlarsız yazılır.
 */
export const book: WriteBook = (options) => {
  const kit = new BookKit(options);
  const { say, day, at, workday, before, state, stateOf, date, P, H, L, T, N, Q, F, math } = kit;

  const [economics, statistics, history, language] = [say("İktisat", "Economics"), say("İstatistik", "Statistics"), say("Tarih", "History"), say("İngilizce", "Spanish")];
  const subject = () => ({ type: "select" as const, name: say("Ders", "Subject"), choices: [[economics, "blue"], [statistics, "teal"], [history, "orange"], [language, "purple"]] as [string, "blue" | "teal" | "orange" | "purple"][] });
  const [past3, past6, past9, past12] = before(3, 6, 9, 12) as [number, number, number, number];
  // Sunum, hazırlığın bittiği günden sonraki ilk tarih dersinde.
  const ready = workday(6);
  let talk = kit.next(4);
  while (talk <= ready) talk += 7;

  kit.note("look", ["Buradan bak", "Look here first"], ["compass", "teal"], { pinned: true, uncounted: true, ago: 21 }, [
    kit.yours("ders çalışan birinin notları, ödevleri ve yaklaşan bir sınavı", "someone's class notes, assignments and an exam coming up"),
    H("Önce bunlara bak", "Start with these"),
    L("[[notes]]: notun içindeki kartlar sınava kadarki günlere dağılmış", "[[notes]]: the cards in these notes are spread over the days until the exam"),
    L("[[homework]]: neyin ne zaman teslim edileceği", "[[homework]]: what's due and when"),
    L("[[plan]]: sunumun oklarla bağlı planı", "[[plan]]: a presentation planned with notes and arrows"),
    kit.try(),
    T("İktisat ders notunu aç, **⋯** menüsünden **Sunum ve çalışma**'ya, sonra **Kartlarla çalış**'a bas", "Open the economics notes, press **Present and study** in the **⋯** menu, then **Study cards**"),
    T("Kenar çubuğundan Zihin haritası'nı aç; bir sayfayı tutup başka bir dala taşı", "Open Mind map in the sidebar and drag a page to another branch"),
    T("Ara'ya “kömür” yaz; sözcüğün geçtiği sayfalar çıkar", "Search for “coal” to find every page that mentions it"),
    kit.slash(),
    kit.p(),
  ]);

  kit.note("notes", ["İktisat ders notu", "Economics notes"], ["book", "teal"], { ago: 0, props: { exam: [day(12), day(-2)] } }, [
    H("Bu dersin özeti", "Summary"),
    P("Kaynaklar sınırlı olduğu için her seçimin bir bedeli var. Fiyat, alıcı ile satıcının buluştuğu yeri gösterir.", "Resources are limited, so every choice has a cost. The price shows where buyers and sellers meet."),
    H("Kavramlar", "Key terms"),
    L("Fırsat maliyeti: Bir seçim yapınca vazgeçilen en iyi seçeneğin değeri", "Opportunity cost: The value of the best option you give up when you choose"),
    L("Talep kanunu: Öbür koşullar aynıyken fiyat artınca talep edilen miktar azalır", "Law of demand: When the price rises and all else stays equal, the quantity demanded falls"),
    L("Arz kanunu: Öbür koşullar aynıyken fiyat artınca arz edilen miktar artar", "Law of supply: When the price rises and all else stays equal, the quantity supplied rises"),
    L("Denge fiyatı: Talep edilen miktarın arz edilen miktara eşit olduğu fiyat", "Equilibrium price: The price at which quantity demanded equals quantity supplied"),
    H("Kendime sorular", "Questions for myself"),
    P("Enflasyon nedir?", "What is inflation?"),
    P("Fiyatların genel düzeyinin sürekli artması", "A sustained rise in the general level of prices"),
    P("Kıtlık ne demek?", "What does scarcity mean?"),
    P("İsteklerin, eldeki kaynaklarla karşılanabilecek olandan fazla olması", "People want more than the available resources can provide"),
    H("Sınavda çıkacak konular", "On the exam"),
    L("[[supply]]", "[[supply]]"),
    L("[[elasticity]]", "[[elasticity]]"),
    L("[[inflation]]", "[[inflation]]"),
  ]);
  const supply = [
    L("İkame mallar: Biri pahalanınca öbürüne talebin arttığı mallar", "Substitutes: Goods where a higher price for one raises demand for the other"),
    L("Tamamlayıcı mallar: Biri pahalanınca öbürüne talebin azaldığı mallar", "Complements: Goods where a higher price for one lowers demand for the other"),
    L("Normal mal: Gelir artınca talebi artan mal", "Normal good: A good people buy more of when their income rises"),
    L("Düşük mal: Gelir artınca talebi azalan mal", "Inferior good: A good people buy less of when their income rises"),
    L("Talep fazlası: Belli bir fiyatta talep edilen miktarın arz edileni aşması", "Shortage: At a given price, the quantity demanded is greater than the quantity supplied"),
    L("Arz fazlası: Belli bir fiyatta arz edilen miktarın talep edileni aşması", "Surplus: At a given price, the quantity supplied is greater than the quantity demanded"),
    L("Tavan fiyat: Bir malın satılabileceği, kuralla konmuş en yüksek fiyat", "Price ceiling: The highest price a good may legally be sold for"),
    L("Taban fiyat: Bir malın satılabileceği, kuralla konmuş en düşük fiyat", "Price floor: The lowest price a good may legally be sold for"),
  ];
  kit.note("supply", ["Arz ve talep", "Supply and demand"], ["book", "blue"], { in: "notes", ago: 2 }, [
    P("Fiyat değişirse eğrinin üzerinde yürürüz. Gelir ya da zevk değişirse eğrinin kendisi kayar. Bunu iki kez karıştırdım.", "If the price changes, we move along the curve. If income or taste changes, the curve itself shifts. I've mixed these up twice."),
    H("Kavramlar", "Key terms"),
    ...supply,
    H("Sorular", "Questions"),
    P("Kahve pahalanırsa çayın talebi ne olur?", "Coffee gets more expensive. What happens to demand for tea?"),
    P("Artar, çünkü çay kahvenin ikamesidir", "It rises, because tea is a substitute for coffee"),
    P("Talep eğrisi neden aşağı eğimlidir?", "Why does the demand curve slope down?"),
    P("Fiyat düştükçe insanlar daha çok satın almak ister", "People want to buy more as the price falls"),
  ]);
  const minus = options.turkish ? "-0{,}5" : "-0.5";
  const percent = (n: number) => (options.turkish ? `\\%${n}` : `${n}\\%`);
  const elasticity = [
    L("Talebin fiyat esnekliği: Miktardaki yüzde değişimin fiyattaki yüzde değişime oranı", "Price elasticity of demand: The percentage change in quantity divided by the percentage change in price"),
    L("Esnek talep: Esnekliğin mutlak değeri 1'den büyük", "Elastic demand: The absolute value of elasticity is greater than 1"),
    L("Esnek olmayan talep: Esnekliğin mutlak değeri 1'den küçük", "Inelastic demand: The absolute value of elasticity is less than 1"),
    L("Birim esnek talep: Esnekliğin mutlak değeri tam 1", "Unit elastic demand: The absolute value of elasticity is exactly 1"),
  ];
  kit.note("elasticity", ["Esneklik", "Elasticity"], ["chart", "blue"], { in: "notes", ago: 1 }, [
    math(options.turkish ? "E_d = \\frac{\\text{miktardaki yüzde değişim}}{\\text{fiyattaki yüzde değişim}}" : "E_d = \\frac{\\text{percentage change in quantity}}{\\text{percentage change in price}}"),
    H("Kavramlar", "Key terms"),
    ...elasticity,
    H("Çözülmüş örnek", "Worked example"),
    P("Fiyat yüzde 10 arttı, satılan miktar yüzde 5 azaldı.", "The price went up 10 percent and the quantity sold fell 5 percent."),
    math(`E_d = \\frac{-${percent(5)}}{${percent(10)}} = ${minus}`),
    P("Mutlak değeri 0,5. Birden küçük, yani talep esnek değil.", "The absolute value is 0.5. That's less than one, so demand is inelastic."),
    H("Sorular", "Questions"),
    P("Talep esnek değilken fiyat artarsa satıcının geliri ne olur?", "Demand is inelastic and the price rises. What happens to the seller's revenue?"),
    P("Artar, çünkü miktar fiyattan daha küçük oranda azalır", "It rises, because quantity falls by a smaller percentage than the price rises"),
    P("Hangi malların talebi genelde daha az esnektir?", "Which goods usually have less elastic demand?"),
    P("İkamesi az olan ve kolay vazgeçilmeyen mallar", "Goods with few substitutes that are hard to do without"),
  ]);
  kit.note("inflation", ["Enflasyon ve işsizlik", "Inflation and unemployment"], ["chart", "orange"], { in: "notes", ago: 3 }, [
    kit.table([
      [say("Kavram", "Term"), say("Anlamı", "Meaning")],
      [say("Tüketici fiyat endeksi", "Consumer price index"), say("Hanelerin aldığı mal ve hizmetlerden oluşan bir sepetin fiyatını izleyen gösterge", "A measure that tracks the price of a basket of goods and services households buy")],
      [say("Deflasyon", "Deflation"), say("Fiyatların genel düzeyinin sürekli düşmesi", "A sustained fall in the general level of prices")],
      [say("Dezenflasyon", "Disinflation"), say("Fiyatların artmayı sürdürmesi ama daha yavaş artması", "Prices still rise, but more slowly than before")],
      [say("İş gücü", "Labour force"), say("Çalışanlar ile iş arayan işsizlerin toplamı", "People with a job plus unemployed people looking for one")],
      [say("İşsizlik oranı", "Unemployment rate"), say("İşsizlerin iş gücü içindeki payı", "The share of the labour force that is unemployed")],
      [say("Geçici işsizlik", "Frictional unemployment"), say("İş değiştirirken ya da ilk işini ararken yaşanan kısa süreli işsizlik", "Short spells between jobs or while looking for a first job")],
      [say("Yapısal işsizlik", "Structural unemployment"), say("Becerilerin ya da yerin açık işlere uymamasından doğan işsizlik", "Skills or location don't match the jobs on offer")],
      [say("Dönemsel işsizlik", "Cyclical unemployment"), say("Ekonomi daralınca artan işsizlik", "Unemployment that rises when the economy shrinks")],
    ]),
    P("İş gücü 200 kişi, işsiz 18 kişiyse oran yüzde 9 olur.", "With 200 people in the labour force and 18 out of work, the rate is 9 percent."),
    T("Dersin son on dakikasını kaçırdım, Zeynep'in notuna bak", "I missed the last ten minutes, check Maya's notes"),
  ]);

  kit.list("homework", {
    name: say("Ödevler ve sınavlar", "Assignments and exams"),
    icon: "pencil",
    color: "blue",
    fields: { state: state(), day: date(), course: subject() },
    views: [{ type: "table", sort: "day" }, { type: "board", by: "state" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Problem setini bitir", "Finish the problem set"), { state: stateOf("doing"), day: day(0), course: economics }, [P("Son iki soru kaldı, ikisi de esneklik.", "Two questions left, both on elasticity."), P("Örnek [[elasticity]] notunda.", "There's an example in [[elasticity]].")]],
      [say("İstatistik ödevini yükle", "Hand in the statistics homework"), { state: stateOf("todo"), day: day(workday(2)), course: statistics }, [P("Tablo hazır, [[data]]. Yorum kısmı eksik.", "The table is ready, [[data]]. Still need the write-up.")]],
      [say("Grup ödevinin sorularını yaz", "Write the group project questions"), { state: stateOf("doing"), day: day(workday(3)), course: statistics }, [P("[[group]] sayfasında on soru var, altıya inecek.", "There are ten in [[group]]. Cut to six.")]],
      [say("20 yeni sözcük", "20 new words"), { state: stateOf("todo"), day: day(workday(4)), course: language }],
      [say("Kitabı kütüphaneye geri ver", "Return the library book"), { state: stateOf("todo"), day: day(workday(5)), course: history }],
      [say("Tarih sunumunu hazırla", "Prepare the history presentation"), { state: stateOf("todo"), day: day(ready), course: history }, [P("Plan [[plan]] tahtasında, bilgiler [[industrial]] notunda.", "The outline is on the [[plan]] board, the facts are in [[industrial]].")]],
      // Kaymaz: "12 gün" sözü ders notundaki sınav günüyle tutmalıdır.
      [say("İktisat sınavı", "Economics exam"), { state: stateOf("todo"), day: day(12, "10:00"), course: economics }, [L("Hesap makinesi götür", "Bring a calculator"), L("Konular [[notes]] sayfasında", "Topics are listed in [[notes]]")]],
      [say("İstatistik sınavı", "Statistics exam"), { state: stateOf("todo"), day: day(workday(19), "13:00"), course: statistics }],
      [say("Okuma özetini yaz", "Write the reading summary"), { state: stateOf("done"), day: day(-1), course: history }],
      [say("Esneklik alıştırmaları", "Elasticity exercises"), { state: stateOf("done"), day: day(past3), course: economics }],
      [say("Anket taslağı", "Survey draft"), { state: stateOf("done"), day: day(past6), course: statistics }],
      [say("Sunum konusunu seç", "Pick a presentation topic"), { state: stateOf("done"), day: day(past9), course: history }],
    ],
  });

  const room = (n: number) => say(`Derslik ${n}`, `Room ${n}`);
  const library = say("Kütüphane, ikinci kat", "Library, second floor");
  kit.list("calendar", {
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: { type: "text", name: say("Yer", "Place") } },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [economics, { day: at(kit.next(1) - 35, "10:00", "11:30", "week"), place: room(2) }],
      [statistics, { day: at(kit.next(3) - 35, "13:00", "14:30", "week"), place: room(5) }],
      // 10.00'da biter: sınav perşembeye denk gelirse üst üste binmez.
      [history, { day: at(kit.next(4) - 35, "08:30", "10:00", "week"), place: room(1) }],
      [language, { day: at(kit.next(5) - 35, "11:00", "12:30", "week"), place: room(3) }],
      [say("Zeynep ve Can'la çalışma", "Study session with Maya and Leo"), { day: at(workday(4), "17:00", "18:30"), place: library }, [P("Önce [[group]], kalan sürede iktisat.", "[[group]] first, then economics with whatever time is left.")]],
      [say("Tarih sunumum", "My history presentation"), { day: day(talk), place: room(1) }],
      [say("Zeynep'le çalışma", "Study session with Maya"), { day: at(past6, "17:00", "18:00"), place: library }],
      [say("Kitap değişimi", "Book swap"), { day: day(past12), place: say("Giriş katı", "Ground floor") }],
    ],
  });

  const terms = [
    L("Ortalama: Değerlerin toplamının değer sayısına bölümü", "Mean: The sum of the values divided by how many there are"),
    L("Ortanca: Sıralanmış verinin tam ortasındaki değer", "Median: The middle value once the data is in order"),
    L("Tepe değer: Veride en sık görülen değer", "Mode: The value that appears most often"),
    L("Açıklık: En büyük değer ile en küçük değerin farkı", "Range: The largest value minus the smallest"),
    L("Varyans: Ortalamadan sapmaların karelerinin ortalaması", "Variance: The average of the squared distances from the mean"),
    L("Standart sapma: Varyansın karekökü", "Standard deviation: The square root of the variance"),
  ];
  kit.note("statistics", ["İstatistik", "Statistics"], ["chart", "teal"], { ago: 4 }, [
    H("Kavramlar", "Key terms"),
    ...terms,
    math("\\bar{x} = \\frac{x_1 + x_2 + \\dots + x_n}{n}"),
    H("Elle bir örnek", "One by hand"),
    P("Beş değer var, 2, 3, 3, 5 ve 7. Toplam 20, ortalama 4. Ortanca 3, tepe değer 3, açıklık 5.", "Five values, 2, 3, 3, 5 and 7. The sum is 20 and the mean is 4. The median is 3, the mode is 3 and the range is 5."),
    P("Sapmaların kareleri 4, 1, 1, 1 ve 9. Toplamı 16, beşe bölünce varyans 3,2.", "The squared distances are 4, 1, 1, 1 and 9. They add up to 16, and dividing by five gives a variance of 3.2."),
    P("Aynısını on iki değerle [[data]] tablosu yapıyor.", "[[data]] does the same with twelve values."),
    kit.try(),
    P("Bu sayfanın sınav günü yok. **Kartlarla çalış**'ı aç ve **Sınav günü ekle**'ye bas; kartlar o güne kadar dağılır.", "This page has no exam date yet. Open **Study cards** and press **Add exam date** to spread the cards until then."),
  ]);
  const walks = [14, 16, 15, 18, 15, 13, 17, 15, 21, 16, 14, 18];
  const end = walks.length + 1;
  const measure = (tr: string, en: string, name: string) => [{ v: say(tr, en), s: { b: true as const } }, { f: `=${name}(B2:B${end})`, s: { b: true as const } }];
  const side = [measure("Ortalama", "Mean", say("ORTALAMA", "AVERAGE")), measure("Ortanca", "Median", say("ORTANCA", "MEDIAN")), measure("En az", "Lowest", say("MİN", "MIN")), measure("En çok", "Highest", say("MAK", "MAX"))];
  kit.sums("data", ["Yürüme süreleri", "Walking times"], ["sheet", "green"], { in: "statistics", ago: 5 }, [
    {
      name: say("Ölçüm", "Data"),
      widths: { 0: 110, 1: 120, 2: 40, 3: 120, 4: 90 },
      lines: [
        [...kit.top("teal", say("Gün", "Day"), say("Dakika", "Minutes")), null, ...kit.top("teal", say("Sonuç", "Result"), "")],
        ...walks.map((v, i) => [{ v: say(`${i + 1}. gün`, `Day ${i + 1}`) }, { v }, ...(side[i] ? [null, ...side[i]] : [])]),
        [],
        [kit.hint("Bunu dene: bir süreyi değiştir, ortalama hemen değişir.", "Try this: change one of the times and watch the mean.")],
      ],
    },
  ]);
  kit.note("group", ["Grup ödevi", "Group project"], ["people", "purple"], { in: "statistics", ago: 2 }, [
    P("Soru şu, okula gelirken yolda ne kadar zaman geçiyor. Otuz kişiye soracağız.", "We're asking how long people spend getting here. Thirty people should be enough."),
    kit.table([
      [say("Kim", "Who"), say("Ne yapıyor", "Doing what"), say("Durum", "Status")],
      [say("Ben", "Me"), say("Sorular ve tablo", "Questions and the table"), say("Sürüyor", "In progress")],
      [say("Zeynep", "Maya"), say("Anketi dağıtacak", "Handing out the survey"), say("Soruları bekliyor", "Waiting for the questions")],
      [say("Can", "Leo"), say("Grafikler ve kapak", "Charts and the cover"), say("Daha başlamadı", "Not started")],
    ]),
    H("Kalacak sorular", "Questions we're keeping"),
    N("Okula neyle geliyorsun?", "How do you get here?"),
    N("Yol kaç dakika sürüyor?", "How many minutes does it take?"),
    N("Yolda ne yapıyorsun?", "What do you do on the way?"),
    F("Çıkarılanlar", "Dropped", L("Yolun kaç kilometre olduğu, kimse bilmiyor", "The distance, because nobody knows it"), L("Yol parası, sormak tuhaf kaçıyor", "What they pay for it, which feels nosy")),
    P("Kendi sürelerimle denedim, [[data]].", "I tried it with my own times first, [[data]]."),
  ]);

  kit.note("industrial", ["Sanayi Devrimi", "The Industrial Revolution"], ["building", "orange"], { ago: 1 }, [
    P(`Sunum [[@${talk}]] günü, on dakika. Plan [[plan]] tahtasında.`, `I present on [[@${talk}]], ten minutes. The outline is on the [[plan]] board.`),
    H("Okuma özeti", "Reading summary"),
    P("18. yüzyılın ikinci yarısında Britanya'da dokuma ve demir işi el emeğinden makineye geçmeye başladı. İş evden fabrikaya, insanlar köyden kente taşındı.", "In the second half of the 18th century, spinning, weaving and ironwork in Britain began to move from hand to machine. Work moved from the home to the factory, and people moved from villages to towns."),
    Q("Fabrikada günü güneş değil, saat böler.", "In a factory the clock divides the day, not the sun."),
    H("Tarihler", "Dates"),
    L("1769: James Watt, buhar makinesinin yakıtını azaltan buluşunun patentini aldı", "1769: James Watt patented an improvement that made steam engines use less fuel"),
    L("1825: Stockton ve Darlington demiryolu açıldı", "1825: The Stockton and Darlington Railway opened"),
    L("1851: Sayımda İngiltere ve Galler'de kentte yaşayanlar ilk kez kırda yaşayanları geçti", "1851: The census showed more people in towns than in the countryside of England and Wales, for the first time"),
    F("Sorarlarsa", "If someone asks", L("Neden Britanya? Kömür yüzeye yakındı, sermaye ve deniz ticareti vardı.", "Why Britain? Coal close to the surface, money to invest and trade by sea."), L("İlk buhar makineleri kömür madenlerine dolan suyu boşaltıyordu.", "The first steam engines pumped water out of coal mines.")),
    T("Haritayı büyük bas", "Print the map larger"),
  ]);
  kit.draw("plan", ["Tarih sunumu planı", "History presentation plan"], "orange", { in: "industrial", ago: 1 }, [
    box("topic", "oval", [0, 0, 260, 130], say("Sanayi Devrimi", "The Industrial Revolution"), "orange"),
    box("where", "note", [-360, -230, 220, 110], say("Nerede başladı: Britanya", "Where it began: Britain"), "blue"),
    box("when", "note", [20, -250, 220, 110], say("Ne zaman: 18. yüzyılın ikinci yarısı", "When: second half of the 18th century"), "blue"),
    box("engine", "note", [400, -230, 220, 110], say("Buhar makinesi ve kömür", "The steam engine and coal"), "amber"),
    box("rail", "note", [400, 10, 220, 110], say("Demiryolu, 1825", "Railways, 1825"), "amber"),
    box("factory", "note", [-360, 10, 220, 110], say("İş evden fabrikaya taşındı", "Work moved into factories"), "teal"),
    box("cities", "note", [-360, 250, 220, 110], say("Kentler büyüdü", "Cities grew"), "teal"),
    box("left", "note", [400, 250, 220, 110], say("Bana kalan: 8 slayt, 10 dakika", "To do: 8 slides, 10 minutes"), "pink"),
    page("card", [15, 260, 230, 90], "industrial"),
    ...[["topic", "where"], ["topic", "when"], ["topic", "engine"], ["engine", "rail"], ["topic", "factory"], ["factory", "cities"]].map(([from, to]) => arrow(from!, to!)),
  ]);

  const progress = [say("Okunacak", "To read"), say("Okunuyor", "Reading"), say("Bitti", "Finished")] as const;
  kit.list("reading", {
    name: say("Okuma listesi", "Reading list"),
    icon: "books",
    color: "orange",
    fields: {
      state: { type: "status", name: say("Durum", "Status"), choices: [[progress[0], "gray"], [progress[1], "blue"], [progress[2], "green", true]] },
      course: subject(),
      pages: { type: "number", name: say("Sayfa", "Pages") },
      stars: { type: "number", name: say("İşe yaradı mı", "Was it useful"), more: { format: "stars" } },
    },
    views: [{ type: "gallery" }, { type: "table" }, { type: "board", by: "state" }],
    rows: [
      [say("Ders kitabı, bölüm 5: Esneklik", "Textbook, chapter 5: Elasticity"), { state: progress[1], course: economics, pages: 24 }, [P("12. sayfada kaldım.", "Stopped at page 12.")]],
      [say("Ders kitabı, bölüm 4: Arz ve talep", "Textbook, chapter 4: Supply and demand"), { state: progress[2], course: economics, pages: 31, stars: 5 }, [P("Sondaki sorular sınav gibi. Özeti [[supply]] notunda.", "The questions at the end feel like the exam. My summary is in [[supply]].")]],
      [say("Fabrika saatleri üzerine makale", "Article on factory clocks"), { state: progress[2], course: history, pages: 14, stars: 4 }, [P("Alıntı buradan çıktı, [[industrial]].", "The quote idea came from here, [[industrial]].")]],
      [say("Kömürün yolculuğu, ders okuması", "The journey of coal, class reading"), { state: progress[1], course: history, pages: 18 }],
      [say("Grafikler nasıl yanıltır", "How charts mislead"), { state: progress[0], course: statistics, pages: 9 }],
      [say("Ders kitabı, bölüm 9: Enflasyon", "Textbook, chapter 9: Inflation"), { state: progress[0], course: economics, pages: 27 }],
      [say("Kısa öyküler, ilk ikisi", "Short stories, the first two"), { state: progress[2], course: language, pages: 22, stars: 3 }, [P("İkincisi zor. Bilmediğim sözcükler [[words]] sayfasında.", "The second one is hard. New words are in [[words]].")]],
    ],
  }, { ago: 3 });

  const pairs: [string, string][] = options.turkish
    ? [["deadline", "son teslim günü"], ["to borrow", "ödünç almak"], ["average", "ortalama"], ["although", "-e rağmen"], ["to increase", "artmak"], ["to give up", "vazgeçmek"], ["reliable", "güvenilir"], ["by the way", "bu arada"]]
    : [["la fecha límite", "deadline"], ["pedir prestado", "to borrow"], ["la media", "average"], ["aunque", "although"], ["aumentar", "to increase"], ["rendirse", "to give up"], ["fiable", "reliable"], ["por cierto", "by the way"]];
  const words = kit.table([[say("İngilizce", "Spanish"), say("Türkçe", "English")], ...pairs]);
  kit.note("words", ["İngilizce sözcükler", "Spanish words"], ["globe", "purple"], { ago: 2 }, [
    P("Okurken takıldıklarım. Tablonun her satırı bir kart, solu soru sağı cevap.", "Words I got stuck on while reading. Each row is a card, question on the left and answer on the right."),
    words,
    P("Hafta sonuna kadar on iki tane daha.", "Twelve more by the weekend."),
  ]);

  kit.note("weeks", ["Çalışma planı", "Study plan"], ["target", "amber"], { ago: 1, uncounted: true }, [
    P("Günde 40 dakika. Fazlasını yazınca tutmuyorum.", "Forty minutes a day. When I plan more, I don't stick to it."),
    kit.cols(
      [H("Bu hafta", "This week"), T("[[supply]], baştan sona", "[[supply]], start to end", true), T("[[elasticity]], iki problem", "[[elasticity]], two problems"), T("Bugünün kartları", "Today's cards"), T("Bir akşam boş", "One evening off")],
      [H("Sonraki hafta", "Next week"), T("[[inflation]]", "[[inflation]]"), T("Sunumu bir kez sesli dene", "Say the presentation out loud once"), T("Eski sınav sorularına bak", "Go through old exam questions"), T("Son iki gün yalnız kart", "Cards only for the last two days")],
    ),
    P("Sınav [[@12]].", "The exam is on [[@12]]."),
    Q("Masada telefon yok.", "No phone on the desk."),
  ]);
  const marks: [string, number, number][] = [[economics, 80, 72], [statistics, 90, 84], [history, 85, 90], [language, 78, 88]];
  const lastMark = marks.length + 1;
  kit.sums("grades", ["Not ortalaması", "Grade average"], ["trophy", "amber"], { ago: 6 }, [
    {
      name: say("Bu dönem", "This term"),
      widths: { 0: 120, 1: 120, 2: 120, 3: 120 },
      lines: [
        kit.top("teal", say("Ders", "Subject"), say("Ödev, %40", "Homework, 40%"), say("Sınav, %60", "Exam, 60%"), say("Ortalama", "Average")),
        ...marks.map(([name, homework, exam], i) => [{ v: name }, { v: homework }, { v: exam }, { f: `=(B${i + 2}*2+C${i + 2}*3)/5` }]),
        [{ v: say("Genel", "Overall"), s: { b: true as const } }, null, null, { f: `=${say("ORTALAMA", "AVERAGE")}(D2:D${lastMark})`, s: { b: true as const } }],
        [],
        [kit.hint("İlk sınavlarla. İkinciler gelince sınav sütunu değişecek.", "First exams only. The exam column changes after the second round.")],
      ],
    },
  ]);

  return kit.book("notes", {
    homes: { task: "homework", event: "calendar" },
    open: ["notes"],
    recent: ["elasticity", "plan", "homework", "group"],
    busy: ["notes", "elasticity", "industrial", "supply", "statistics"],
    studied: {
      [kit.idOf("supply")]: { [supply[0]!.id]: [2, day(0)], [supply[1]!.id]: [1, day(0)], [supply[2]!.id]: [2, day(1)], [supply[3]!.id]: [3, day(4)], [supply[4]!.id]: [1, day(2)] },
      [kit.idOf("elasticity")]: { [elasticity[0]!.id]: [1, day(0)], [elasticity[1]!.id]: [1, day(1)] },
      [kit.idOf("statistics")]: { [terms[0]!.id]: [3, day(3)], [terms[1]!.id]: [2, day(0)], [terms[2]!.id]: [2, day(1)] },
      [kit.idOf("words")]: Object.fromEntries(pairs.slice(0, 5).map(([word], i) => [`${words.id}:${fold(word)}`, [1 + (i % 3), day(i % 4)]])),
    },
  });
};
