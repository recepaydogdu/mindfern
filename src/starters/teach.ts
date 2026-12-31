import { type Options, type Starter, StarterKit } from "./parts";

/** Ders anlatan kişinin defteri. */
export function buildTeach(options: Options): Starter {
  const kit = new StarterKit(options);
  const { say, day, stateOf, state, date, head, li, p, step, linked } = kit;
  const group = () => ({ type: "select" as const, name: say("Sınıf", "Class"), choices: [["7A", "blue"], ["7B", "orange"]] as [string, "blue" | "orange"][] });

  // Konu notu listede üçüncüdür ama ders planı ona bağlantı verir; kimliği önceden belli olur.
  const topicId = crypto.randomUUID() as string;
  const [first, second, third] = kit.workdays(1, 2, 4) as [number, number, number];
  const lessons = kit.database({
    name: say("Ders planı", "Lesson plan"),
    icon: "calendar",
    color: "red",
    fields: { day: date(), group: group(), things: { type: "text", name: say("Gereçler", "Materials") } },
    views: [{ type: "calendar", by: "day" }, { type: "table", sort: "day" }],
    rows: [
      [
        say("Kuvvet nedir", "What is a force"),
        { day: kit.at(first, "09:00", "09:40"), group: "7A", things: say("Yaylı dinamometre", "Spring scale") },
        [
          step(say("Masadaki kitabı it, ne değiştiğini sor. 5 dakika", "Push a book across the desk and ask what changed. 5 minutes")),
          linked(step(""), ...(options.turkish ? [{ text: "Kavramları " }, { page: topicId }, { text: " notundan anlat. 15 dakika" }] : [{ text: "Go through the terms in " }, { page: topicId }, { text: ". 15 minutes" }])),
          step(say("Dinamometreyle ikişerli ölçüm. 15 dakika", "Measure in pairs with the spring scale. 15 minutes")),
          step(say("Notun sorularını birlikte çöz. 5 dakika", "Answer the questions from the notes together. 5 minutes")),
        ],
      ],
      [say("Sürtünme deneyi", "Friction experiment"), { day: kit.at(second, "10:00", "10:40"), group: "7B", things: say("Tahta blok, zımpara", "Wooden block, sandpaper") }],
      [say("Sürat problemleri", "Speed problems"), { day: kit.at(third, "09:00", "09:40"), group: "7A", things: say("Çalışma kâğıdı", "Worksheet") }],
    ],
  });

  // Veritabanının kendi yazısı olmadığı için liste, uyarı satırıyla birlikte bir sayfanın içinde durur.
  const list = kit.page(say("Sınıf listesi", "Class list"), ["people", "teal"]);
  const students = kit.database(
    {
      name: say("Öğrenciler", "Students"),
      icon: "table",
      color: "teal",
      fields: {
        group: group(),
        reading: { type: "check", name: say("Okuma ödevi", "Reading") },
        quiz: { type: "number", name: say("Kısa sınav", "Quiz") },
        note: { type: "text", name: say("Not", "Note") },
      },
      views: [{ type: "table" }],
      rows: [
        [say("Elif", "Emma"), { group: "7A", reading: true, quiz: 85 }],
        [say("Can", "Leo"), { group: "7A", quiz: 70, note: say("Ödevi yarın getirecek", "Bringing it tomorrow") }],
        [say("Zeynep", "Maya"), { group: "7A", reading: true, quiz: 90 }],
        [say("Mert", "Sam"), { group: "7B", reading: true, quiz: 65, note: say("Birim çevirmeyi tekrar et", "Go over unit conversion") }],
        [say("Selin", "Nora"), { group: "7B", quiz: 80 }],
      ],
    },
    list,
  );
  kit.finish(list, [kit.keep(p(say("Yalnız gereken bilgiyi yaz; ad yerine numara da olur.", "Write only what you need; a number works instead of a name."))), kit.keep(students.block)]);

  const topic = kit.add({ id: topicId, kind: "page", title: say("Kuvvet ve hareket", "Force and motion"), icon: { name: "book", color: "blue" } });
  kit.stays.push(topic);
  kit.finish(topic, [
    head("Kavramlar", "Key terms"),
    li(say("Kuvvet: Bir cismin hareketini ya da şeklini değiştirebilen etki", "Force: A push or pull that can change an object's motion or shape")),
    li(say("Net kuvvet: Cisme etki eden bütün kuvvetlerin bileşkesi", "Net force: The combined effect of all the forces on an object")),
    li(say("Dengelenmiş kuvvetler: Bileşkesi sıfır olan kuvvetler", "Balanced forces: Forces that add up to zero")),
    li(say("Sürtünme kuvveti: Birbirine değen yüzeylerin kaymasına karşı koyan kuvvet", "Friction: A force that resists surfaces sliding against each other")),
    li(say("Sürat: Alınan yolun geçen zamana oranı", "Speed: The distance travelled divided by the time taken")),
    head("Sorular", "Questions"),
    p(say("Kuvvetin birimi nedir?", "What is the unit of force?")),
    p(say("Newton", "The newton")),
    p(say("120 metreyi 60 saniyede alan bir yayanın ortalama sürati kaçtır?", "A walker covers 120 metres in 60 seconds. What is their average speed?")),
    p(say("Saniyede 2 metre", "2 metres per second")),
  ]);

  const todos = kit.database({
    name: say("Yapılacaklar", "To-dos"),
    icon: "check",
    color: "green",
    fields: { state: state(), day: date(), tags: kit.tags() },
    views: [{ type: "board", by: "state" }, { type: "table" }, { type: "calendar", by: "day" }],
    rows: [
      [say("Okuma ödevlerini kontrol et", "Check the reading homework"), { state: stateOf("todo"), day: day(0) }],
      [say("Dinamometreleri say", "Count the spring scales"), { state: stateOf("todo"), day: day(0) }],
      // Kâğıt, dersinden bir iş günü önce hazır olmalı.
      [say("Çalışma kâğıdını çoğalt", "Copy the worksheet"), { state: stateOf("todo"), day: day(kit.dayBefore(third)) }],
      [say("Kısa sınavı oku", "Mark the quiz"), { state: stateOf("done"), day: day(-1) }],
    ],
  });
  return kit.done("study-teach", { task: todos.id, event: lessons.id });
}
