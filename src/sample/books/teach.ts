import type { TagColor } from "../../store/look";
import { arrow, box } from "../../starters/parts";
import type { WriteBook } from "../book";
import { BookKit } from "./kit";

/** İki sınıfı olan bir fen öğretmeninin defteri. Öğrencilerin yalnız adı yazar; notlar uydurma, açıklamalar kırıcı değildir. */
export const book: WriteBook = (options) => {
  const kit = new BookKit(options);
  const { say, day, at, workday, before, state, stateOf, date, P, H, L, T, N, Q, F } = kit;

  const group = () => ({ type: "select" as const, name: say("Sınıf", "Class"), choices: [["7A", "blue"], ["7B", "orange"]] as [string, TagColor][] });
  const text = (tr: string, en: string) => ({ type: "text" as const, name: say(tr, en) });
  const [d1, d2, d3, d4, d6, quiz, d9, d10] = kit.workdays(1, 2, 3, 4, 6, 8, 9, 10) as [number, number, number, number, number, number, number, number];
  const [past1, past2, past3, past5, past8, past10, past12, past15, ...older] = before(1, 2, 3, 5, 8, 10, 12, 15, 17, 19, 22, 24, 26, 29) as [number, number, number, number, number, number, number, number, ...number[]];
  const parents = workday(7);
  const trip = workday(16);
  const early = (after: number) => at(after, "09:00", "09:40");
  const later = (after: number) => at(after, "10:00", "10:40");

  kit.note("look", ["Buradan bak", "Look here first"], ["compass", "teal"], { pinned: true, uncounted: true, ago: 21 }, [
    kit.yours("iki sınıfı olan bir fen öğretmeninin planları, listeleri ve notları", "the plans, lists and notes of a science teacher with two classes"),
    H("Önce bunlara bak", "Start with these"),
    L("[[lessons]]: haftanın dersleri takvimde, her dersin adımları kendi içinde", "[[lessons]]: the week's lessons on a calendar, each with its own steps"),
    L("[[class]]: kim ödevini getirdi, kim hangi notu aldı", "[[class]]: who handed in homework and how the quiz went"),
    L("[[topic]]: ders notu, içindeki satırlardan soru çıkıyor", "[[topic]]: lesson notes that turn into questions"),
    kit.try(),
    T("Kuvvet ve hareket'i aç, **⋯** menüsünden **Sunum ve çalışma**'ya, sonra **Kartlarla çalış**'a bas ve **Sınav ol**'u seç", "Open Force and motion, press **Present and study** in the **⋯** menu, then **Study cards**, and choose **Take a test**"),
    T("Ara'ya “dinamometre” yaz; sözcüğün geçtiği sayfalar çıkar", "Search for “spring scale” to find every page that mentions it"),
    T("Ana sayfadaki kutuya “yarın 15.00 zümre toplantısı” yaz; takvime günüyle eklenir", "Type “staff meeting tomorrow 3pm” in the box on the home page; it lands on the calendar"),
    kit.slash(),
    kit.p(),
  ]);

  kit.list("lessons", {
    name: say("Ders planı", "Lesson plan"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), group: group(), things: text("Gereçler", "Materials") },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [say("Kuvvet nedir", "What is a force"), { day: early(d1), group: "7A", things: say("Yaylı dinamometre", "Spring scale") }, [
        N("Masadaki kitabı it, ne değiştiğini sor. 5 dakika", "Push a book across the desk and ask what changed. 5 minutes"),
        N("Kavramları [[topic]] notundan anlat. 15 dakika", "Go through the terms in [[topic]]. 15 minutes"),
        N("Dinamometreyle ikişerli ölçüm. 15 dakika", "Measure in pairs with the spring scale. 15 minutes"),
        N("Notun sorularını birlikte çöz. 5 dakika", "Answer the questions from the notes together. 5 minutes"),
      ]],
      [say("Sürtünme deneyi", "Friction experiment"), { day: later(d2), group: "7B", things: say("Tahta blok, zımpara", "Wooden block, sandpaper") }, [
        N("Bloğu önce masada, sonra zımparada çek. Her seferinde üç ölçüm.", "Pull the block across the desk, then across sandpaper. Three readings each time."),
        N("Aynı bloğu yan yüzüyle dene. Sonuç hemen hemen aynı çıkar, şaşırıyorlar.", "Try the block on its narrow side. The reading is almost the same, which surprises them."),
        N("Tabloyu tahtada birlikte doldur.", "Fill in the table on the board together."),
        P("Gösterilecek sayfa [[slides]].", "To show on screen, [[slides]]."),
      ]],
      [say("Sürat problemleri", "Speed problems"), { day: later(d3), group: "7B", things: say("Çalışma kâğıdı", "Worksheet") }],
      [say("Sürat problemleri", "Speed problems"), { day: early(d4), group: "7A", things: say("Çalışma kâğıdı", "Worksheet") }],
      [say("Dengelenmiş kuvvetler", "Balanced forces"), { day: early(d6), group: "7A", things: say("İp, iki dinamometre", "String, two spring scales") }],
      [say("Kuvvet ünitesi sınavı", "Force unit exam"), { day: early(quiz), group: "7A", things: say("Hesap makinesi yok", "No calculators") }],
      [say("Dengelenmiş kuvvetler", "Balanced forces"), { day: later(d9), group: "7B", things: say("İp, iki dinamometre", "String, two spring scales") }],
      [say("Kuvvet nedir", "What is a force"), { day: later(past1), group: "7B", things: say("Yaylı dinamometre", "Spring scale") }],
      [say("Hava direnci, kâğıt paraşüt", "Air resistance, paper parachutes"), { day: early(d10), group: "7A", things: say("Peçete, ip, bant", "Napkins, string, tape") }],
      [say("Hava direnci, kâğıt paraşüt", "Air resistance, paper parachutes"), { day: later(workday(12)), group: "7B", things: say("Peçete, ip, bant", "Napkins, string, tape") }],
      [say("Veli toplantısı", "Parents' evening"), { day: at(parents, "17:30", "19:00") }, [P("Konuşulacaklar [[parents]] sayfasında.", "What to cover is in [[parents]].")]],
      [say("Bilim merkezi gezisi", "Science centre trip"), { day: day(trip) }, [P("Liste ve saatler [[trip]] sayfasında.", "The list and times are in [[trip]].")]],
      [say("Birim çevirme", "Converting units"), { day: early(past1), group: "7A", things: say("Cetvel, kronometre", "Ruler, stopwatch") }, [P("Dakikayı saniyeye çevirmek oturdu. Kilometreyi bir daha göster.", "Minutes to seconds is fine now. Go over kilometres once more.")]],
      [say("Birim çevirme", "Converting units"), { day: later(past2), group: "7B", things: say("Cetvel, kronometre", "Ruler, stopwatch") }],
      [say("Ölçüm ve hata", "Measuring and error"), { day: early(past3), group: "7A", things: say("Kronometre", "Stopwatch") }],
      [say("Ölçüm ve hata", "Measuring and error"), { day: later(past5), group: "7B", things: say("Kronometre", "Stopwatch") }],
      [say("Grafik okuma", "Reading graphs"), { day: early(past8), group: "7A", things: say("Kareli kâğıt", "Graph paper") }],
      [say("Grafik okuma", "Reading graphs"), { day: later(past10), group: "7B", things: say("Kareli kâğıt", "Graph paper") }],
      [say("Laboratuvar kuralları", "Lab rules"), { day: early(past12), group: "7A" }],
      [say("Laboratuvar kuralları", "Lab rules"), { day: later(past15), group: "7B" }],
      // Ay sonunda takvimin ilk haftaları boş durmasın diye önceki ünitenin dersleri.
      ...[
        [say("Hücre, ünite tekrarı", "Cells, unit review"), say("Tekrar soruları", "Review questions")],
        [say("Hücre modeli", "Cell model"), say("Oyun hamuru, karton", "Modelling clay, cardboard")],
        [say("Mikroskopta soğan zarı", "Onion skin under the microscope"), say("Mikroskop, lam, lamel", "Microscope, slides, cover slips")],
      ].flatMap(([title, things], i): [string, { day: ReturnType<typeof at>; group: string; things: string }][] => [
        [title!, { day: later(older[i * 2]!), group: "7B", things: things! }],
        [title!, { day: early(older[i * 2 + 1]!), group: "7A", things: things! }],
      ]),
    ],
  });

  const students: [name: string, group: string, reading: boolean, quiz: number, note?: string][] = [
    [say("Elif", "Emma"), "7A", true, 85],
    [say("Can", "Leo"), "7A", false, 70, say("Ödevi yarın getirecek", "Bringing it tomorrow")],
    [say("Zeynep", "Maya"), "7A", true, 90, say("Deneyleri iyi anlatıyor", "Explains experiments well")],
    [say("Kaan", "Jack"), "7A", true, 75],
    [say("Defne", "Ruby"), "7A", true, 80, say("Gezide rehber olmak istiyor", "Wants to guide the trip")],
    [say("Ali", "Adam"), "7A", false, 80],
    [say("Mert", "Sam"), "7B", true, 65, say("Birim çevirmeyi tekrar et", "Go over unit conversion")],
    [say("Selin", "Nora"), "7B", false, 80],
    [say("Ece", "Ella"), "7B", true, 95],
    [say("Umut", "Theo"), "7B", true, 70, say("Tahtada çözmeyi seviyor", "Likes using the board")],
    [say("Duru", "Iris"), "7B", true, 85],
    [say("Arda", "Luke"), "7B", false, 75, say("Kitabını sınıfta unutmuş", "Left the book in class")],
  ];
  kit.note("class", ["Sınıf listesi", "Class list"], ["people", "teal"], { ago: 1 }, []);
  const list = kit.list("students", {
    name: say("Öğrenciler", "Students"),
    icon: "table",
    color: "teal",
    fields: { group: group(), reading: { type: "check", name: say("Okuma ödevi", "Reading") }, quiz: { type: "number", name: say("Kısa sınav", "Quiz") }, note: text("Not", "Note") },
    views: [{ type: "table", group: "group", sums: { quiz: "average" } }, { type: "board", by: "group" }, { type: "chart", by: "group", chart: "bar", measure: "average", of: "quiz" }],
    rows: students.map(([name, group, reading, quiz, note]) => [name, { group, quiz, ...(reading && { reading }), ...(note && { note }) }]),
  }, { in: "class", ago: 1 }, [120, 80, 130, 120, 210]);
  kit.finish(kit.idOf("class"), [
    P("Yalnız gereken bilgiyi yaz; ad yerine numara da olur.", "Write only what you need; a number works instead of a name."),
    list,
    P("Yazılılar ve ortalamalar [[grades]] tablosunda, kim nerede oturuyor [[seats]] tahtasında.", "Tests and averages are in [[grades]], who sits where is on the [[seats]] board."),
  ]);
  // İkinci yazılı daha yapılmadı; ortalama boş hücreyi saymaz.
  const marks: Record<string, [string, number, number][]> = {
    "7A": students.filter(([, group]) => group === "7A").map(([name], i) => [name, [88, 72, 94, 70, 84, 76][i]!, [90, 80, 90, 80, 90, 85][i]!]),
    "7B": students.filter(([, group]) => group === "7B").map(([name], i) => [name, [68, 82, 96, 74, 86, 70][i]!, [80, 85, 95, 90, 85, 80][i]!]),
  };
  const average = say("ORTALAMA", "AVERAGE");
  kit.sums("grades", ["Not ortalaması", "Grade averages"], ["sheet", "green"], { in: "class", ago: 4 }, Object.entries(marks).map(([name, rows], tab) => ({
    name,
    widths: { 0: 130, 1: 100, 2: 100, 3: 130, 4: 110 },
    lines: [
      kit.top("teal", say("Öğrenci", "Student"), say("1. yazılı", "Test 1"), say("2. yazılı", "Test 2"), say("Performans", "Class work"), say("Ortalama", "Average")),
      ...rows.map(([name, first, work], i) => [{ v: name }, { v: first }, null, { v: work }, { f: `=${average}(B${i + 2}:D${i + 2})` }]),
      [{ v: say("Sınıf", "Class"), s: { b: true as const } }, ...["B", null, "D", "E"].map((column) => (column ? { f: `=${average}(${column}2:${column}${rows.length + 1})`, s: { b: true as const, n: "two" as const } } : null))],
      [],
      [tab ? kit.hint("2. yazılı daha yapılmadı, sütunu o yüzden boş.", "Test 2 hasn't happened yet, so that column is empty.") : kit.hint("Bunu dene: 2. yazılıya bir not yaz, ortalama değişir.", "Try this: type a mark under Test 2.")],
    ],
  })));
  const seats = marks["7A"]!.map(([name]) => name);
  kit.draw("seats", ["7A oturma planı", "7A seating plan"], "orange", { in: "class", ago: 9 }, [
    box("board", "rect", [0, -230, 760, 70], say("Tahta", "Whiteboard"), "gray"),
    box("desk", "rect", [270, -120, 220, 80], say("Öğretmen masası", "Teacher's desk"), "amber"),
    ...seats.map((name, i) => box(`seat${i}`, "rect", [(i % 3) * 270, 40 + Math.floor(i / 3) * 150, 220, 90], name, i % 3 === 1 ? "teal" : "blue")),
    box("pair", "note", [850, 30, 220, 120], say("Deneyde yan yana oturanlar eş olur", "Neighbours are partners for experiments"), "green"),
    box("swap", "note", [850, 180, 220, 120], say("Ay başında sıralar yer değiştirir", "Rows swap at the start of the month"), "pink"),
    arrow("pair", "seat2"),
    arrow("swap", "seat5"),
  ]);

  kit.note("units", ["Ünite notları", "Unit notes"], ["books", "blue"], { ago: 2 }, [
    P("Her ünite için bir sayfa. Üstte kavramlar, altta sınıfta sorduğum sorular.", "One page per unit. Key terms at the top, the questions I ask in class below."),
    L("[[topic]], şu an buradayız", "[[topic]], where we are now"),
    L("[[heat]], yarım", "[[heat]], half done"),
    P("Her sınıfta karışan üç şey, kütle ile ağırlık, ısı ile sıcaklık, sürat ile hız.", "Three pairs every class mixes up are mass and weight, heat and temperature, speed and velocity."),
  ]);
  kit.note("topic", ["Kuvvet ve hareket", "Force and motion"], ["book", "blue"], { in: "units", ago: 1 }, [
    H("Kavramlar", "Key terms"),
    L("Kuvvet: Bir cismin hareketini ya da şeklini değiştirebilen etki", "Force: A push or pull that can change an object's motion or shape"),
    L("Net kuvvet: Cisme etki eden bütün kuvvetlerin bileşkesi", "Net force: The combined effect of all the forces on an object"),
    L("Dengelenmiş kuvvetler: Bileşkesi sıfır olan kuvvetler", "Balanced forces: Forces that add up to zero"),
    L("Sürtünme kuvveti: Birbirine değen yüzeylerin kaymasına karşı koyan kuvvet", "Friction: A force that resists surfaces sliding against each other"),
    L("Sürat: Alınan yolun geçen zamana oranı", "Speed: The distance travelled divided by the time taken"),
    H("Sorular", "Questions"),
    P("Kuvvetin birimi nedir?", "What is the unit of force?"),
    P("Newton", "The newton"),
    P("120 metreyi 60 saniyede alan bir yayanın ortalama sürati kaçtır?", "A walker covers 120 metres in 60 seconds. What is their average speed?"),
    P("Saniyede 2 metre", "2 metres per second"),
    P("Bir kitaba sağa 5 newton, sola 3 newton kuvvet uygulanıyor. Net kuvvet ne olur?", "A book is pushed right with 5 newtons and left with 3 newtons. What is the net force?"),
    P("Sağa doğru 2 newton", "2 newtons to the right"),
    H("Sınıfta işe yarayan", "What works in class"),
    F("Halıda ve parkede oyuncak araba hangisinde daha uzağa gider?", "Where does a toy car roll further, on carpet or on a wooden floor?", P("Parkede. Önce tahmin ettir, sonra dene.", "On the wooden floor. Let them guess first, then try it.")),
  ]);
  kit.note("heat", ["Isı ve sıcaklık", "Heat and temperature"], ["fire", "red"], { in: "units", ago: 6 }, [
    H("Kavramlar", "Key terms"),
    L("Isı: Sıcaklıkları farklı maddeler arasında aktarılan enerji", "Heat: Energy that moves between things at different temperatures"),
    L("Sıcaklık: Taneciklerin ortalama hareket enerjisinin göstergesi", "Temperature: A measure of the average kinetic energy of the particles"),
    L("Buharlaşma: Sıvının yüzeyinden, her sıcaklıkta gaza geçmesi", "Evaporation: A liquid turning to gas at its surface, at any temperature"),
    L("Kaynama: Sıvının belli bir sıcaklıkta her yerinden gaza geçmesi", "Boiling: A liquid turning to gas throughout, at a certain temperature"),
    H("Sorular", "Questions"),
    P("Isı hangi yöne akar?", "Which way does heat flow?"),
    P("Sıcak olandan soğuk olana", "From the hotter object to the colder one"),
    P("Isının birimi nedir?", "What is the unit of heat?"),
    P("Joule", "The joule"),
    H("Eksik", "Missing"),
    T("İletken ve yalıtkanlar kısmını yaz", "Write the part on conductors and insulators"),
  ]);
  kit.note("slides", ["Sürtünme sunumu", "Friction slides"], ["board", "purple"], { in: "units", ago: 2 }, [
    P("7B için. Her başlık bir slayt, **⋯** menüsünden gösteriliyor.", "For 7B. Each heading is a slide, shown from the **⋯** menu."),
    H("Buzda neden kayarız?", "Why do we slip on ice?"),
    P("Önce onlar söylesin.", "Let them answer first."),
    H("Yüzey değişince ne olur", "What changes with the surface"),
    L("Masa: küçük kuvvet", "Desk: a small force"),
    L("Zımpara: büyük kuvvet", "Sandpaper: a large force"),
    H("Sürtünme her zaman kötü mü", "Is friction always bad"),
    L("Yürürken işe yarar", "It helps us walk"),
    L("Fren onunla tutar", "Brakes depend on it"),
    L("Makinede parçayı aşındırır", "It wears out machine parts"),
    H("Şimdi sıra sizde", "Your turn"),
    P("Üç ölçüm yap, ortalamasını yaz.", "Take three readings and write down the average."),
  ]);

  const steps = [say("Hazırlanacak", "To prepare"), say("Okunuyor", "Marking"), say("Bitti", "Done")] as const;
  kit.list("tests", {
    name: say("Yazılılar ve ödevler", "Tests and homework"),
    icon: "pencil",
    color: "purple",
    fields: {
      state: { type: "status", name: say("Durum", "Status"), choices: [[steps[0], "gray"], [steps[1], "blue"], [steps[2], "green", true]] },
      day: date(),
      group: group(),
      read: { type: "number", name: say("Okunan", "Marked"), more: { format: "bar" } },
    },
    views: [{ type: "table", sort: "day" }, { type: "board", by: "state" }],
    rows: [
      [say("Birim çevirme ödevi", "Unit conversion homework"), { state: steps[1], day: day(0), group: "7B", read: 40 }],
      [say("Sürtünme deneyi raporu", "Friction experiment report"), { state: steps[0], day: day(d6), group: "7B", read: 0 }, [P("Bir sayfa, tablo ve iki cümle yorum. Fazlasını istemiyorum.", "One page, a table and two sentences. No more than that.")]],
      [say("7A için ünite soruları", "Unit questions for 7A"), { state: steps[0], day: day(kit.dayBefore(quiz)), group: "7A", read: 0 }, [P("Sorular [[topic]] notundan. İki tanesi grafikli olsun.", "Take them from [[topic]]. Two should have a graph.")]],
      [say("7B 2. yazılı", "7B test 2"), { state: steps[0], day: day(workday(14)), group: "7B", read: 0 }],
      [say("Okuma ödevi, bölüm 3", "Reading, chapter 3"), { state: steps[2], day: day(past3), group: "7A", read: 100 }],
      [say("Grafik çizme ödevi", "Graph homework"), { state: steps[2], day: day(past8), group: "7B", read: 100 }],
      [say("1. yazılı", "Test 1"), { state: steps[2], day: day(past10), group: "7A", read: 100 }],
      [say("1. yazılı", "Test 1"), { state: steps[2], day: day(past12), group: "7B", read: 100 }],
    ],
  }, { ago: 1 });
  kit.list("todos", {
    name: say("Yapılacaklar", "To-dos"),
    icon: "check",
    color: "green",
    fields: { state: state(), day: date(), tags: { type: "multi", name: say("Etiketler", "Tags"), choices: [[say("Sınıf", "Class"), "blue"], [say("Laboratuvar", "Lab"), "teal"], [say("Gezi", "Trip"), "orange"], [say("Veli", "Parents"), "pink"]] } },
    views: [{ type: "board", by: "state" }, { type: "table" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Okuma ödevlerini kontrol et", "Check the reading homework"), { state: stateOf("todo"), day: day(0), tags: [say("Sınıf", "Class")] }],
      [say("Dinamometreleri say", "Count the spring scales"), { state: stateOf("todo"), day: day(0), tags: [say("Laboratuvar", "Lab")] }, [P("Sekiz olmalı. Birinin yayı gevşek, ayır.", "There should be eight. One has a loose spring, set it aside.")]],
      // Kâğıt, dersinden bir iş günü önce hazır olmalı.
      [say("Çalışma kâğıdını çoğalt", "Copy the worksheet"), { state: stateOf("todo"), day: day(kit.dayBefore(d4)), tags: [say("Sınıf", "Class")] }],
      [say("Otobüs firmasını ara", "Call the bus company"), { state: stateOf("doing"), day: day(d2), tags: [say("Gezi", "Trip")] }],
      [say("Veli toplantısı için salonu ayırt", "Book the hall for parents' evening"), { state: stateOf("doing"), day: day(d3), tags: [say("Veli", "Parents")] }],
      [say("İzin kâğıtlarını topla", "Collect the permission slips"), { state: stateOf("todo"), day: day(d9), tags: [say("Gezi", "Trip")] }],
      [say("Kısa sınavı oku", "Mark the quiz"), { state: stateOf("done"), day: day(-1), tags: [say("Sınıf", "Class")] }],
      [say("Zımpara al", "Buy sandpaper"), { state: stateOf("done"), day: day(past3), tags: [say("Laboratuvar", "Lab")] }],
      [say("Laboratuvar dolabını düzenle", "Tidy the lab cupboard"), { state: stateOf("done"), day: day(past8), tags: [say("Laboratuvar", "Lab")] }],
    ],
  });

  kit.note("parents", ["Veli toplantısı", "Parents' evening"], ["chat", "pink"], { ago: 3 }, [
    P(`[[@${parents}]], 17.30, konferans salonu.`, `[[@${parents}]], 5:30 pm, main hall.`),
    H("Sıra", "Running order"),
    N("Bu dönem ne işliyoruz, 5 dakika", "What we're covering this term, 5 minutes"),
    N("Ödevler ne kadar sürmeli, 5 dakika", "How long homework should take, 5 minutes"),
    N("Bilim merkezi gezisi, 10 dakika", "The science centre trip, 10 minutes"),
    N("Sorular", "Questions"),
    H("Söylemeyi unutma", "Don't forget to say"),
    L("Ödev günde 20 dakikayı geçiyorsa haber verin.", "If homework takes more than 20 minutes a day, let me know."),
    L("Gezi izin kâğıtları bu akşam da alınır, ayrıntı [[trip]] sayfasında.", "Permission slips can be handed in on the night, details in [[trip]]."),
    F("Geçen toplantıda sorulanlar", "Asked last time", L("Hesap makinesi serbest mi", "Are calculators allowed"), L("Deney önlüğü gerekiyor mu", "Do they need a lab coat"), L("Yazılı tarihleri ne zaman belli olur", "When are the test dates announced")),
    P("Tek öğrenciyi herkesin önünde konuşmuyorum, isteyenle sonra ayrıca.", "I don't discuss one student in front of everyone. Anyone who wants to can stay afterwards."),
  ]);
  kit.note("trip", ["Bilim merkezi gezisi", "Science centre trip"], ["globe", "orange"], { ago: 2, uncounted: true, cover: { seed: 11, first: "teal", second: "amber" } }, [
    P(`[[@${trip}]], iki sınıf birlikte, 12 öğrenci.`, `[[@${trip}]], both classes together, 12 students.`),
    H("Gün", "The day"),
    kit.table([
      [say("Saat", "Time"), say("Ne", "What"), say("Not", "Note")],
      [say("08.45", "8:45 am"), say("Okulun önünde toplanma", "Meet outside school"), say("Yoklama", "Take attendance")],
      [say("10.00", "10:00 am"), say("Kuvvet ve hareket salonu", "Force and motion hall"), say("Dörderli üç grup", "Three groups of four")],
      [say("12.00", "12:00 pm"), say("Öğle yemeği", "Lunch"), say("Bahçede, yağarsa içeride", "Outside, or indoors if it rains")],
      [say("13.00", "1:00 pm"), say("Planetaryum", "Planetarium"), say("35 dakika", "35 minutes")],
      [say("15.30", "3:30 pm"), say("Dönüş", "Back at school"), ""],
    // Dar ekranda sözcük ortadan bölünmesin.
    ], [80, 130, 140]),
    H("Gitmeden", "Before we go"),
    T("Planetaryum için yer ayırt", "Book the planetarium", true),
    T("İzin kâğıtları, 9 geldi 3 kaldı", "Permission slips, 9 in and 3 to go"),
    T("Yanımızda gelecek iki öğretmen", "Two more teachers to come along"),
    T("Yedek su ve peçete", "Spare water and tissues"),
    P("Para kısmı [[cost]] tablosunda.", "The money side is in [[cost]]."),
  ]);
  const money = { n: options.turkish ? "try" : "usd" } as const;
  const [bus, entry, lunch, water] = options.turkish ? [3000, 150, 120, 240] : [210, 9, 7, 18];
  const row = (name: string, count: number, price: number, i: number) => [{ v: name }, { v: count }, { v: price, s: money }, { f: `=B${i}*C${i}`, s: money }];
  kit.sums("cost", ["Gezi bütçesi", "Trip budget"], ["wallet", "green"], { in: "trip", ago: 5 }, [
    {
      name: say("Gezi", "Trip"),
      widths: { 0: 170, 1: 80, 2: 120, 3: 130 },
      lines: [
        kit.top("orange", say("Kalem", "Item"), say("Adet", "Count"), say("Birim", "Each"), say("Tutar", "Total")),
        row(say("Otobüs", "Bus"), 1, bus!, 2),
        row(say("Giriş", "Entry"), students.length, entry!, 3),
        row(say("Öğle yemeği", "Lunch"), students.length, lunch!, 4),
        row(say("Su ve peçete", "Water and tissues"), 1, water!, 5),
        [{ v: say("Toplam", "Total"), s: { b: true } }, null, null, kit.sum("D", 2, 5, money)],
        [{ v: say("Kişi başı", "Per student"), s: { b: true } }, null, null, { f: `=D6/${students.length}`, s: { ...money, b: true } }],
      ],
    },
  ]);
  kit.note("self", ["Kendime notlar", "Notes to self"], ["idea", "amber"], { ago: 1 }, [
    P(`[[@${past1}]]`, `[[@${past1}]]`),
    P("Kronometreyi öğrencilere verince ders kendi kendine yürüdü. Ben yalnız dolaştım.", "I handed over the stopwatches and the lesson ran itself. I just walked around."),
    P(`[[@${past5}]]`, `[[@${past5}]]`),
    P("7B'de on dakika erken bitti. Yedek bir soru hep cebimde olsun.", "7B finished ten minutes early. Always keep a spare question ready."),
    Q("Sorudan sonra beş saniye bekle. Eller o zaman kalkıyor.", "Wait five seconds after a question. That's when the hands go up."),
    H("Bir gün denerim", "Someday"),
    L("Dersin sonunda tek cümlelik özet", "A one-sentence summary at the end of class"),
    L("[[heat]] için termosla deney", "A thermos experiment for [[heat]]"),
    L("Grupları kurayla kurmak", "Drawing names for groups"),
  ]);

  return kit.book("lessons", { homes: { task: "todos", event: "lessons" }, open: ["units"], recent: ["class", "topic", "tests", "trip"], busy: ["topic", "units", "self", "slides", "class"] });
};
