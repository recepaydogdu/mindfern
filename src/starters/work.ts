import { type Options, type Starter, StarterKit } from "./parts";

/** Ofiste çalışan tek kişinin defteri. */
export function buildWork(options: Options): Starter {
  const kit = new StarterKit(options);
  const { say, day, workday, stateOf, state, date, head, li, todo, quote, p, linked } = kit;

  const report = say("Rapor", "Reports");
  const talk = say("Sunum", "Presentation");
  const catalogue = say("Katalog", "Catalogue");
  const fair = say("Fuar", "Trade fair");
  const tasks = kit.database({
    name: say("Bu haftanın işleri", "This week's tasks"),
    icon: "check",
    color: "blue",
    fields: { state: state(), day: date(), topic: { type: "select", name: say("Konu", "Topic"), choices: [[report, "teal"], [talk, "purple"], [catalogue, "amber"], [fair, "orange"]] } },
    views: [{ type: "board", by: "state" }, { type: "table" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Haftalık raporu gönder", "Send the weekly report"), { state: stateOf("todo"), day: day(0), topic: report }, [p(say("Geçen haftanın sayılarını ekle. Üç maddeden uzun olmasın.", "Add last week's numbers. Keep it to three points."))]],
      [say("Sunumun ilk hâlini yaz", "Draft the presentation"), { state: stateOf("doing"), day: day(0), topic: talk }],
      [say("Matbaadan fiyat iste", "Ask the printer for a quote"), { state: stateOf("todo"), day: day(workday(1)), topic: catalogue }],
      [say("Fuar için otel ayır", "Book a hotel for the trade fair"), { state: stateOf("todo"), day: day(workday(3)), topic: fair }],
      [say("Masraf fişlerini topla", "Collect the expense receipts"), { state: stateOf("done"), day: day(-1), topic: report }],
    ],
  });

  const name = say("Pazartesi toplantısı", "Monday meeting");
  const meeting = kit.page(name, ["people", "teal"]);

  const print = workday(8);
  const project = kit.database({
    name: say("Yeni katalog", "New catalogue"),
    icon: "book",
    color: "amber",
    fields: { state: state(), day: date(), note: { type: "text", name: say("Not", "Note") } },
    views: [{ type: "board", by: "state" }, { type: "table" }],
    rows: [
      [say("Fotoğrafları seç", "Choose the photos"), { state: stateOf("done"), day: day(-2), note: say("18 fotoğraf", "18 photos") }],
      [say("Metinleri kısalt", "Shorten the text"), { state: stateOf("doing"), day: day(workday(2)), note: say("Sayfa başına 60 sözcük", "60 words a page") }],
      [say("Kapağı seç", "Choose the cover"), { state: stateOf("todo"), day: day(workday(4)), note: say("İki seçenek", "Two options") }],
      [say("Baskıya gönder", "Send to print"), { state: stateOf("todo"), day: day(print) }],
    ],
  });

  // Baskı beş günde biter; ay o güne yetmiyorsa "ay sonu" denmez.
  const inTime = day(print + 5).slice(0, 7) === day(0).slice(0, 7);
  kit.finish(meeting, [
    head("Konuşulanlar", "What we covered"),
    li(
      inTime
        ? say("Katalog ay sonuna yetişiyor, kapak daha seçilmedi.", "The catalogue is on track for the end of the month. No cover yet.")
        : say("Katalog gelecek ayın ortasına yetişiyor, kapak daha seçilmedi.", "The catalogue is on track for the middle of next month. No cover yet."),
    ),
    li(say("Fuarda iki kişilik masa bize ayrıldı.", "We have a table for two at the trade fair.")),
    li(say("Bütçe sunumu on dakikayı geçmeyecek.", "The budget presentation stays under ten minutes.")),
    head("Bana kalan işler", "On my list"),
    todo(say("Kapak için iki seçenek hazırla", "Prepare two options for the cover")),
    todo(say("Fuar masasının ölçülerini sor", "Ask for the table size at the fair")),
    todo(say("Toplantı notunu temize çek", "Tidy up the meeting notes"), true),
    head("Karar", "Decision"),
    quote(say("Katalog 24 sayfa olacak.", "The catalogue will be 24 pages.")),
    linked(p(), ...(options.turkish ? [{ text: "Ayrıntılar " }, { page: project.id }, { text: " sayfasında." }] : [{ text: "Details are in " }, { page: project.id }, { text: "." }])),
  ]);

  const large = say("Büyük oda", "Large room");
  const calendar = kit.database({
    name: say("Takvim", "Calendar"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), place: { type: "text", name: say("Yer", "Place") } },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [name, { day: kit.at(kit.next(1), "10:00", "10:45", "week"), place: large }],
      [say("Müşteri görüşmesi", "Client call"), { day: kit.at(workday(1), "14:00", "14:30"), place: say("Telefon", "Phone") }],
      [say("Bütçe sunumu", "Budget presentation"), { day: kit.at(workday(3), "11:00", "11:30"), place: large }],
    ],
  });
  return kit.done("work", { task: tasks.id, event: calendar.id });
}
