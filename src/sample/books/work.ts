import { arrow, box } from "../../starters/parts";
import type { WriteBook } from "../book";
import { BookKit } from "./kit";

/** Ofiste çalışan birinin son haftaları: bir katalog basılacak, üç hafta sonra da fuar var. */
export const book: WriteBook = (options) => {
  const kit = new BookKit(options);
  const { say, day, at, workday, before, state, stateOf, date, P, H, L, T, N, Q, F } = kit;

  const [first, past3, past6, past8, past11, past13] = before(1, 3, 6, 8, 11, 13) as [number, number, number, number, number, number];
  const [d2, d3, d4, d5, d6, d7, print] = kit.workdays(2, 3, 4, 5, 6, 7, 8) as [number, number, number, number, number, number, number];
  // Fuar iki hafta sonraki çarşamba başlar, cuma biter.
  const fair = kit.next(3) + 14;
  const [report, talk, catalogue, show, office] = [say("Rapor", "Reports"), say("Sunum", "Presentation"), say("Katalog", "Catalogue"), say("Fuar", "Trade fair"), say("Ofis", "Office")];
  const text = (tr: string, en: string) => ({ type: "text" as const, name: say(tr, en) });

  kit.note("look", ["Buradan bak", "Look here first"], ["compass", "blue"], { pinned: true, uncounted: true, ago: 21 }, [
    kit.yours("ofiste çalışan birinin son haftaları", "a few busy weeks for someone who works in an office"),
    H("Önce bunlara bak", "Start with these"),
    L("[[tasks]]: aynı işler pano, tablo ve takvimde", "[[tasks]]: the same tasks as a board, a table and a calendar"),
    L("[[meeting]]: toplantıda yazılan işler ana sayfada da görünür", "[[meeting]]: to-dos written in the meeting show up on the home page too"),
    L("[[fair]]: yolu, bütçesi ve masa planı tek sayfanın altında", "[[fair]]: travel, budget and table plan under one page"),
    kit.try(),
    T("Ana sayfadaki kutuya “yarın 15.00 toplantı” yaz; Takvim'e günüyle eklenir", "Type “meeting tomorrow 3pm” in the box on the home page; it lands on the calendar"),
    T("Ara'ya “priz” yaz; sözcüğün geçtiği sayfalar çıkar", "Search for “outlet” to find every page that mentions it"),
    kit.slash(),
    kit.p(),
  ]);

  kit.list("tasks", {
    name: say("Bu haftanın işleri", "This week's tasks"),
    icon: "check",
    color: "blue",
    fields: { state: state(), day: date(), topic: { type: "select", name: say("Konu", "Topic"), choices: [[report, "teal"], [talk, "purple"], [catalogue, "amber"], [show, "orange"], [office, "gray"]] } },
    views: [{ type: "board", by: "state" }, { type: "table", sort: "day" }, { type: "calendar", by: "day" }],
    rows: [
      [kit.touch ? say("Bunu dene: karta basılı tut, Bitti'ye taşı", "Try this: press and hold this card, then move it to Done") : say("Bunu dene: bu kartı Bitti'ye sürükle", "Try this: drag this card to Done"), { state: stateOf("todo"), day: day(workday(1)) }],
      [say("Haftalık raporu gönder", "Send the weekly report"), { state: stateOf("todo"), day: day(0), topic: report }, [P("Geçen haftanın sayılarını ekle. Üç maddeden uzun olmasın.", "Add last week's numbers. Keep it to three points."), P("Eskileri [[reports]] sayfasında.", "Older ones are in [[reports]].")]],
      [say("Sunumun ilk hâlini yaz", "Draft the presentation"), { state: stateOf("doing"), day: day(0), topic: talk }, [P("Başlıklar [[draft]] sayfasında, sayılar eksik.", "The outline is in [[draft]]. Numbers still missing.")]],
      [say("Matbaadan fiyat iste", "Ask the printer for a quote"), { state: stateOf("todo"), day: day(workday(1)), topic: catalogue }, [P("Kalın kapakla yeniden sor. İlk iki teklif [[printer]] notunda.", "Ask again with the heavier cover. The first two quotes are in [[printer]].")]],
      [say("Fiyat listesini güncelle", "Update the price list"), { state: stateOf("doing"), day: day(d2), topic: catalogue }, [P("Eskisi hâlâ ortak klasörde. Bitince sil, karışmasın.", "The old one is still in the shared folder. Delete it afterwards so nobody mixes them up.")]],
      [say("Fuar için otel ayır", "Book a hotel for the trade fair"), { state: stateOf("todo"), day: day(workday(3)), topic: show }, [P("Fuar alanına yürünebilsin. Üç gece şirketten, cuma gecesi benden.", "Within walking distance of the hall. Three nights on the company, Friday night on me.")]],
      [say("Yeni yazıcı için onay al", "Get approval for the new printer"), { state: stateOf("doing"), day: day(d4), topic: office }],
      [say("Kartvizitleri bastır", "Print the business cards"), { state: stateOf("todo"), day: day(d6), topic: show }],
      [say("Müşterilere fuar davetini yaz", "Write the fair invitation to clients"), { state: stateOf("todo"), day: day(workday(9)), topic: show }],
      [say("Masraf fişlerini topla", "Collect the expense receipts"), { state: stateOf("done"), day: day(-1), topic: report }],
      [say("Büyük odayı ayırt", "Reserve the large room"), { state: stateOf("done"), day: day(past3), topic: talk }],
      [say("Fuara kaydol", "Register for the trade fair"), { state: stateOf("done"), day: day(past8), topic: show }],
      [say("Geçen ayın raporunu dosyala", "File last month's report"), { state: stateOf("done"), day: day(past6), topic: report }],
      [say("Fotoğrafçıyla konuş", "Talk to the photographer"), { state: stateOf("done"), day: day(past13), topic: catalogue }],
    ],
  });

  const monday = say("Pazartesi toplantısı", "Monday meeting");
  const large = say("Büyük oda", "Large room");
  kit.list("calendar", {
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: text("Yer", "Place") },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [monday, { day: at(kit.next(1) - 35, "10:00", "10:45", "week"), place: large }],
      [say("Müşteri görüşmesi", "Client call"), { day: at(workday(1), "14:00", "14:30"), place: say("Telefon", "Phone") }],
      [say("Bütçe sunumu", "Budget presentation"), { day: at(workday(3), "11:00", "11:30"), place: large }, [P("On dakika. Taslağı [[draft]] sayfasında.", "Ten minutes. The draft is in [[draft]].")]],
      [say("Öğle yemeği, Selin'le", "Lunch with Nora"), { day: at(d5, "12:30", "13:30"), place: say("Köşedeki lokanta", "Café on the corner") }],
      [say("Katalog baskıya gidiyor", "Catalogue goes to print"), { day: day(print) }],
      [say("İzmir fuarı", "Vancouver trade fair"), { day: { start: day(fair), end: day(fair + 2) }, place: say("İkinci salon", "Hall 2") }, [P("Hepsi [[fair]] sayfasında.", "It's all in [[fair]].")]],
      [say("Matbaa görüşmesi", "Call with the printer"), { day: at(past3, "15:00", "15:30"), place: say("Telefon", "Phone") }],
      [say("Bütçe toplantısı", "Budget meeting"), { day: at(past6, "13:30", "14:30"), place: say("Küçük oda", "Small room") }],
      [say("Katalog çekimi", "Catalogue photo shoot"), { day: at(past11, "13:00", "17:00"), place: say("Depo", "Storeroom") }],
      [say("Fuar başvurusu için son gün", "Trade fair sign-up closes"), { day: day(past8) }],
    ],
  });

  kit.note("meetings", ["Toplantılar", "Meetings"], ["people", "teal"], { ago: 3 }, [
    P("Toplantıdan çıkınca beş dakika: ne konuşuldu, bana ne kaldı, ne karar çıktı.", "Five minutes after each one: what we covered, what's on me, what we decided."),
    H("Kararlar", "Decisions"),
    L("Katalog 24 sayfa olacak. [[meeting]]", "The catalogue will be 24 pages. [[meeting]]"),
    L("Kâğıt mat olacak, parlak değil. [[printer]]", "Matte paper, not glossy. [[printer]]"),
    L("Fuar 60.000 lirayı geçmeyecek, son onay sunumdan sonra. [[money]]", "The fair stays under $3,500. Sign-off comes after the presentation. [[money]]"),
    H("Havada kalanlar", "Still open"),
    L("Kapak hangisi olacak?", "Which cover?"),
    L("Fuara kim geliyor, tek mi gidiyorum?", "Who else is coming to the fair, or is it just me?"),
  ]);
  // Baskı beş günde biter; ay o güne yetmiyorsa "ay sonu" denmez.
  const inTime = day(print + 5).slice(0, 7) === day(0).slice(0, 7);
  kit.note("meeting", ["Pazartesi toplantısı", "Monday meeting"], ["people", "blue"], { in: "meetings", ago: 1 }, [
    H("Konuşulanlar", "What we covered"),
    inTime ? L("Katalog ay sonuna yetişiyor, kapak daha seçilmedi.", "The catalogue is on track for the end of the month. No cover yet.") : L("Katalog gelecek ayın ortasına yetişiyor, kapak daha seçilmedi.", "The catalogue is on track for the middle of next month. No cover yet."),
    L("Fuarda iki kişilik masa bize ayrıldı.", "We have a table for two at the trade fair."),
    L("Bütçe sunumu on dakikayı geçmeyecek.", "The budget presentation stays under ten minutes."),
    H("Bana kalan işler", "On my list"),
    T("Kapak için iki seçenek hazırla", "Prepare two options for the cover"),
    T("Fuar masasının ölçülerini sor", "Ask for the table size at the fair"),
    T("Toplantı notunu temize çek", "Tidy up the meeting notes", true),
    H("Karar", "Decision"),
    Q("Katalog 24 sayfa olacak.", "The catalogue will be 24 pages."),
    P("Ayrıntılar [[catalogue]] sayfasında.", "Details are in [[catalogue]]."),
    kit.try(),
    P("Yeni bir satıra **[[** yaz ve bir sayfa seç; iki not birbirine bağlanır.", "Type **[[** on a new line and pick a page to link two notes together."),
    kit.p(),
  ]);
  kit.note("money", ["Bütçe toplantısı", "Budget meeting"], ["wallet", "teal"], { in: "meetings", ago: -past6 }, [
    P(`[[@${past6}]], küçük oda. Aslı da vardı.`, `[[@${past6}]], small room. Alice joined.`),
    H("Sorulanlar", "What they asked"),
    F("Otel neden geçen yıldan pahalı?", "Why is the hotel more than last year?", P("Salona yürüyerek gidiliyor, taksi parası kalkıyor.", "It's a walk to the hall, so there are no taxis to pay for.")),
    F("Broşür sayısı neden arttı?", "Why more flyers?", P("Geçen yıl ikinci gün bitti.", "We ran out on day two last year.")),
    F("Para artarsa?", "What if there's money left?", P("Dönüşte numuneleri kargoyla yollarım. Kalanı iade.", "I'll ship the samples back. The rest goes back too.")),
    H("Sonuç", "Outcome"),
    Q("Rakamlar uygun. Son onay sunumdan sonra.", "The numbers look fine. Sign-off comes after the presentation."),
    P("Güncel hâli [[budget]] tablosunda.", "The current version is in [[budget]]."),
    T("Tabloyu Aslı'ya gönder", "Send the sheet to Alice", true),
  ]);
  kit.note("printer", ["Matbaa görüşmesi", "Call with the printer"], ["phone", "amber"], { in: "meetings", ago: -past3 }, [
    P("Burak'la telefonda konuştum, iki teklif verdi. İkisi de 500 adet.", "Spoke to Ben on the phone. Two quotes, both for 500 copies."),
    kit.table([
      ["", say("Birinci", "First"), say("İkinci", "Second")],
      [say("Kâğıt", "Paper"), say("115 gram, mat", "115 gsm, matte"), say("135 gram, mat", "135 gsm, matte")],
      [say("Kapak", "Cover"), say("Aynı kâğıt", "Same paper"), say("300 gram", "300 gsm")],
      [say("Süre", "Time"), say("5 iş günü", "5 working days"), say("5 iş günü", "5 working days")],
      [say("Tutar", "Price"), say("38.000 ₺", "$1,900"), say("46.500 ₺", "$2,300")],
    ]),
    P("İkincisi elde daha iyi duruyor. Kapağı seçmeden söz vermedim.", "The second one feels better in the hand. I didn't commit before we pick a cover."),
    P("Kapak belli olunca [[catalogue]] için son fiyatı isteyeceğim.", "Once the cover is settled I'll ask for the last price on [[catalogue]]."),
    Q("Kâğıt mat olacak, parlak değil.", "Matte paper, not glossy."),
  ]);

  kit.list("catalogue", {
    name: say("Yeni katalog", "New catalogue"),
    icon: "book",
    color: "amber",
    fields: { state: state(), day: date(), part: { type: "number", name: say("İlerleme", "Progress"), more: { format: "bar" } }, note: text("Not", "Note") },
    views: [{ type: "board", by: "state" }, { type: "table", sort: "day" }, { type: "timeline", by: "day", scale: "month" }],
    rows: [
      [say("Kapağı seç", "Choose the cover"), { state: stateOf("todo"), day: day(d4), part: 0, note: say("İki seçenek", "Two options") }, [L("Deponun önü, sabah ışığı", "Front of the storeroom, morning light"), L("Tek ürün, düz zemin", "One product, plain background"), P("İçim birincisinde. Selin'e de soracağım.", "I'm leaning towards the first. Going to ask Nora too.")]],
      [say("Arka kapağa yeni adresi koy", "Put the new address on the back"), { state: stateOf("todo"), day: day(d5), part: 0 }],
      [say("Yazım denetimi", "Proofread"), { state: stateOf("todo"), day: day(d6), part: 0, note: say("İki kişi ayrı ayrı okusun", "Two people, separately") }],
      [say("Numune baskıya bak", "Check the test print"), { state: stateOf("todo"), day: day(d7), part: 0, note: say("Renklere gün ışığında", "Colours in daylight") }],
      [say("Baskıya gönder", "Send to print"), { state: stateOf("todo"), day: day(print), part: 0 }],
      [say("Metinleri kısalt", "Shorten the text"), { state: stateOf("doing"), day: { start: day(past3), end: day(d2) }, part: 60, note: say("Sayfa başına 60 sözcük", "60 words a page") }],
      [say("Ölçü tablolarını çiz", "Draw the size charts"), { state: stateOf("doing"), day: { start: day(first), end: day(d3) }, part: 60, note: say("5 tablo, 3'ü hazır", "3 of 5 ready") }],
      [say("Fiyatları kontrol et", "Check the prices"), { state: stateOf("doing"), day: { start: day(0), end: day(d3) }, part: 20, note: say("Yeni liste bekleniyor", "Waiting for the new list") }],
      [say("Fotoğrafları seç", "Choose the photos"), { state: stateOf("done"), day: { start: day(past6), end: day(past3) }, part: 100, note: say("18 fotoğraf", "18 photos") }],
      [say("Sayfa sırasını belirle", "Set the page order"), { state: stateOf("done"), day: { start: day(past8), end: day(past6) }, part: 100, note: say("24 sayfa", "24 pages") }],
      [say("Fotoğrafları çek", "Take the photos"), { state: stateOf("done"), day: day(past11), part: 100, note: say("Depoda, yarım gün", "Storeroom, half a day") }],
    ],
  });

  kit.note("fair", ["İzmir fuarı", "Vancouver trade fair"], ["flag", "orange"], { ago: 2, uncounted: true, cover: { seed: 7, first: "blue", second: "teal" } }, [
    P(`[[@${fair}]] sabahı başlıyor, üç gün sürüyor. Günü [[calendar]] sayfasında da var.`, `Starts on the morning of [[@${fair}]] and runs for three days. It's on the [[calendar]] too.`),
    H("Yol ve otel", "Travel and hotel"),
    L("Gidiş bir gün önce, akşam uçağı. Bilet alındı.", "Flying out the evening before. Ticket booked."),
    L("Otel daha ayrılmadı. Salona yürünebilsin.", "Hotel not booked yet. Walking distance to the hall."),
    L("Dönüş cumartesi akşamı, bir gün kendime kalıyorum.", "Back on Saturday evening. I'm keeping a day for myself."),
    H("Masa", "Table"),
    L("İki metre olduğunu sanıyorum, Defne'ye soracağım.", "I think it's two metres. Going to ask Diana."),
    L("Solunda iki priz var, uzatma kablosu yine de gelsin.", "Two power outlets on the left. Bring an extension cord anyway."),
    L("Yerleşim [[layout]] tahtasında.", "Who stands where is on the [[layout]] board."),
    H("Götürülecekler", "What to bring"),
    T("Masa örtüsü", "Tablecloth", true),
    T("Uzatma kablosu", "Extension cord"),
    T("200 katalog", "200 catalogues"),
    T("Kartvizitler", "Business cards"),
    T("Yedek kalem, bant, makas", "Spare pens, tape, scissors"),
    F("Geçen yıl neyi unuttuk?", "What did we forget last year?", L("Uzatma kablosunu", "The extension cord"), L("İkinci günün broşürlerini", "Flyers for day two"), L("Masada su bulundurmayı", "Water for the table")),
  ]);
  const money = { n: options.turkish ? "try" : "usd" } as const;
  const costs: [string, number, number][] = options.turkish
    ? [["Uçak", 9000, 8450], ["Otel, 3 gece", 18000, 0], ["Masa ücreti", 15000, 15000], ["Broşür ve kartvizit", 8000, 2400], ["Yemek", 6000, 0], ["Kargo", 4000, 0]]
    : [["Flights", 480, 455], ["Hotel, 3 nights", 900, 0], ["Table fee", 840, 840], ["Flyers and cards", 420, 130], ["Meals", 360, 0], ["Shipping", 500, 0]];
  const last = costs.length + 1;
  kit.sums("budget", ["Fuar bütçesi", "Fair budget"], ["sheet", "green"], { in: "fair", ago: 4 }, [
    {
      name: say("Fuar", "Fair"),
      widths: { 0: 170, 1: 120, 2: 120, 3: 120 },
      lines: [
        kit.top("blue", say("Kalem", "Item"), "Plan", say("Harcanan", "Spent"), say("Kalan", "Left")),
        ...costs.map(([name, plan, spent], i) => [{ v: name }, { v: plan, s: money }, { v: spent, s: money }, { f: `=B${i + 2}-C${i + 2}`, s: money }]),
        [{ v: say("Toplam", "Total"), s: { b: true as const } }, kit.sum("B", 2, last, money), kit.sum("C", 2, last, money), kit.sum("D", 2, last, money)],
        [],
        [kit.hint("Bunu dene: bir tutarı değiştir, toplam kendiliğinden yenilenir.", "Try this: change an amount and the total follows.")],
      ],
    },
  ]);
  kit.draw("layout", ["Masa düzeni", "Table layout"], "orange", { in: "fair", ago: 5 }, [
    box("table", "rect", [0, 0, 380, 150], say("Masa", "Table"), "amber"),
    box("banner", "rect", [40, -200, 300, 90], say("Pano, arkada", "Banner, behind us"), "blue"),
    box("outlet", "oval", [-370, -190, 200, 110], say("İki priz", "Two outlets"), "red"),
    box("laptop", "note", [-370, 20, 220, 110], say("Bilgisayar burada, prize yakın", "Laptop here, close to the outlets"), "teal"),
    box("flyers", "note", [530, -60, 220, 120], say("Broşürler önde. İnsan uzanmadan alsın.", "Flyers at the front, easy to grab"), "green"),
    box("cards", "note", [80, 250, 220, 110], say("Kartvizit kutusu ortada", "Box of cards in the middle"), "purple"),
    box("ask", "note", [530, 120, 220, 120], say("Defne'ye sor: masa iki metre mi?", "Ask Diana: is the table two metres?"), "pink"),
    ...[["outlet", "laptop"], ["laptop", "table"], ["flyers", "table"], ["cards", "table"], ["banner", "table"]].map(([from, to]) => arrow(from!, to!)),
    { id: "try", type: "text", x: -370, y: 250, w: 330, h: 110, text: kit.touch ? say("Bunu dene: bir notu sürükle, oku peşinden gelir. Boş yere iki kez dokun ve yaz.", "Try this: drag a note and its arrow follows. Double-tap an empty spot and type.") : say("Bunu dene: bir notu sürükle, oku peşinden gelir. Boş yere çift tıkla ve yaz.", "Try this: drag a note and its arrow follows. Double-click an empty spot and type.") },
  ]);

  kit.note("reports", ["Haftalık raporlar", "Weekly reports"], ["chart", "teal"], { ago: 1 }, [
    P("Üç madde: ne bitti, ne sürüyor, ne takıldı.", "Three points: what's done, what's moving, what's stuck."),
    H("Bu hafta", "This week"),
    L("Katalog fotoğrafları seçildi, metinlerin yarıdan çoğu kısaldı.", "Catalogue photos chosen, more than half the text cut down."),
    L("Fuar kaydı tamam, otel daha ayrılmadı.", "Registered for the fair. Hotel still to book."),
    L("Fiyat listesi gecikti, katalog onu bekliyor.", "The price list is late and the catalogue is waiting on it."),
    P("İşlerin tamamı [[tasks]] panosunda.", "Everything is on the [[tasks]] board."),
    F("Geçen hafta", "Last week", L("Bütçe sorularına yanıtlar hazırlandı", "Answers ready for the budget questions"), L("Sayfa sırası belli oldu, 24 sayfa", "Page order settled, 24 pages"), L("Yazıcı iki kez sıkıştı", "The printer jammed twice")),
    F("İki hafta önce", "Two weeks ago", L("Depoda yarım günlük çekim", "Half-day photo shoot in the storeroom"), L("Fuara başvuruldu", "Applied for the trade fair"), L("Masraf fişlerinden ikisi kayıp", "Two expense receipts missing")),
  ]);
  const jobs = { accounts: say("Muhasebe", "Accounts"), print: say("Matbaa", "Printing"), design: say("Tasarım", "Design"), client: say("Müşteri", "Client"), fair: show, store: say("Depo", "Storeroom"), photo: say("Fotoğraf", "Photos"), it: say("Bilgi işlem", "IT") };
  kit.list("people", {
    name: say("Kişiler", "Contacts"),
    icon: "person",
    color: "purple",
    fields: { job: { type: "select", name: say("Konu", "Topic"), choices: [[jobs.accounts, "teal"], [jobs.print, "amber"], [jobs.design, "purple"], [jobs.client, "blue"], [jobs.fair, "orange"], [jobs.store, "gray"], [jobs.photo, "pink"], [jobs.it, "green"]] }, day: { type: "date", name: say("Son görüşme", "Last spoke") }, note: text("Not", "Note") },
    views: [{ type: "table", sort: "day", desc: true }, { type: "gallery" }],
    rows: [
      [say("Aslı", "Alice"), { job: jobs.accounts, day: day(first), note: say("Fişleri ay bitmeden istiyor", "Wants receipts before the month ends") }],
      [say("Selin", "Nora"), { job: jobs.design, day: day(first), note: say("Kapağı ona da sor", "Ask her about the cover too") }],
      [say("Burak", "Ben"), { job: jobs.print, day: day(past3), note: say("Aramak yazmaktan hızlı", "Quicker to call than to write") }],
      [say("Defne", "Diana"), { job: jobs.fair, day: day(past8), note: say("Masanın ölçüsü sorulacak", "Ask for the table size") }],
      [say("Kerem", "Kevin"), { job: jobs.client, day: day(past8), note: say("Yeni katalogdan iki tane istedi", "Asked for two copies of the catalogue") }],
      [say("Onur", "Owen"), { job: jobs.store, day: day(past11), note: say("Anahtar onda", "Has the key") }],
      [say("Nazlı", "Nina"), { job: jobs.photo, day: day(past11), note: say("Ham dosyaları da yollayacak", "Sending the raw files as well") }],
      [say("Emre", "Eric"), { job: jobs.it, day: day(past13), note: say("Yazıcı için üç model önerdi", "Suggested three printer models") }],
    ],
  }, { uncounted: true, ago: 1 });
  kit.note("draft", ["Sunum taslağı", "Presentation draft"], ["board", "purple"], { ago: 0 }, [
    P(`[[@${workday(3)}]] için, on dakika. Her başlık bir slayt.`, `For [[@${workday(3)}]], ten minutes. Each heading is a slide.`),
    H("Geçen yıl ne oldu", "What happened last year"),
    L("Üç günde 140 kişi masaya uğradı", "140 people stopped by in three days"),
    L("Broşürler ikinci gün bitti", "We ran out of flyers on day two"),
    H("Bu yıl ne istiyoruz", "What we want this year"),
    L("İki kişilik masa", "A table for two"),
    L("24 sayfalık yeni katalog", "The new 24-page catalogue"),
    H("Ne kadar tutuyor", "What it costs"),
    L("Toplam 60.000 ₺", "$3,500 in total"),
    L("En büyük kalem otel, 18.000 ₺", "The hotel is the biggest item, $900"),
    P("Kalem kalem [[budget]] tablosunda.", "Line by line in [[budget]]."),
    H("Ne ters gidebilir", "What could go wrong"),
    L("Katalog yetişmezse eskisiyle gideriz", "If the catalogue is late, we take the old one"),
    H("Sizden istediğim", "What I need from you"),
    L("Otel için bu hafta onay", "A yes on the hotel this week"),
  ]);
  kit.note("handy", ["İşe yarar notlar", "Handy notes"], ["idea", "amber"], { ago: 12 }, [
    H("Masraf nasıl girilir", "How to file an expense"),
    N("Fişin fotoğrafını çek, yazılar okunsun.", "Take a photo of the receipt. The print has to be readable."),
    N("Dosya adına günü ve tutarı yaz.", "Put the date and the amount in the file name."),
    N("Ay bitmeden Aslı'ya gönder.", "Send it to Alice before the month ends."),
    H("Yazıcı sıkışınca", "When the printer jams"),
    N("Kapat, arka kapağı aç.", "Turn it off and open the back."),
    N("Kâğıdı iki elle, yavaşça çek.", "Pull the paper out slowly, with both hands."),
    N("Alt çekmeceyi tam oturt. Çoğu zaman sebep o.", "Push the bottom tray all the way in. It's usually that."),
    H("Büyük oda", "The large room"),
    P("Ekranın kablosu dolapta, ikinci rafta. Priz masanın altında.", "The screen cable is in the cupboard, second shelf. The outlet is under the table."),
  ]);

  return kit.book("tasks", { homes: { task: "tasks", event: "calendar" }, open: ["meetings", "fair"], recent: ["meeting", "fair", "catalogue", "draft"], busy: ["meeting", "catalogue", "reports", "fair", "draft"] });
};
