import type { StoredBlock } from "../editor/format";
import type { Cover, TagColor } from "../store/look";
import type { Json } from "../store/types";
import { Kit } from "./kit";
import type { Seed } from "./seed";
import { LIFE } from "./shelves/life";
import { MAKING } from "./shelves/making";
import { WORKING } from "./shelves/work";

export const SHELVES = ["personal", "work", "team", "school", "money", "health", "creative", "software"] as const;
export type Shelf = (typeof SHELVES)[number];
type Two = [tr: string, en: string];

export interface Template {
  id: string;
  shelf: Shelf;
  icon: string;
  color: TagColor;
  name: Two;
  about: Two;
  /** Kartta ve sayfanın tepesinde aynı çizim görünür. */
  second: TagColor;
  /** Yalnız kapaksız sade sayfa. */
  bare?: true;
  star?: true;
  words: string;
  build: (kit: Kit, root: string) => StoredBlock[];
}

const DONE = (k: Kit): [string, TagColor, true?][] => [[k.say("Yapılacak", "To do"), "gray"], [k.say("Yapılıyor", "In progress"), "blue"], [k.say("Bitti", "Done"), "green", true]];

const FIRST: Template[] = [
  {
    id: "week", shelf: "personal", icon: "calendar", color: "green", second: "teal", star: true, words: "hafta plan ajanda week planner",
    name: ["Haftalık plan", "Weekly plan"], about: ["Haftanın üç önemli işi ve gün gün yapılacaklar", "Three things that matter and a list for each day"],
    build: ({ say, h, p, todo, cols, tip }) => [
      tip("🎯", "green", say("Bu hafta yalnız üç şey bitse, hangileri olsun?", "If only three things got done this week, what would they be?")),
      todo(""), todo(""), todo(""),
      cols([h(say("Pazartesi", "Monday"), 3), todo(""), h(say("Salı", "Tuesday"), 3), todo(""), h(say("Çarşamba", "Wednesday"), 3), todo("")], [h(say("Perşembe", "Thursday"), 3), todo(""), h(say("Cuma", "Friday"), 3), todo(""), h(say("Hafta sonu", "Weekend"), 3), todo("")]),
      h(say("Haftayı kapatırken", "Closing the week")), p(say("**İyi giden:** ", "**Went well:** ")), p(say("**Haftaya kalan:** ", "**Moves to next week:** ")),
    ],
  },
  {
    id: "journal", shelf: "personal", icon: "sun", color: "amber", second: "orange", words: "günlük sabah şükran journal diary gratitude",
    name: ["Günlük sayfası", "Daily journal"], about: ["Sabah niyet, akşam kısa bir değerlendirme", "A morning intention and a short evening look back"],
    build: ({ say, h, p, li, todo }) => [
      h(say("Sabah", "Morning")), p(say("Bugün kendimi nasıl hissetmek istiyorum?", "How do I want to feel today?")), p(), todo(say("Günün tek önemli işi: ", "The one thing for today: ")),
      h(say("Akşam", "Evening")), p(say("Bugün iyi ki olan üç şey", "Three good things about today")), li(""), li(""), li(""),
      p(say("Yarın neyi başka türlü yaparım?", "What would I do differently tomorrow?")), p(),
    ],
  },
  {
    id: "trip", shelf: "personal", icon: "plane", color: "blue", second: "teal", star: true, words: "gezi seyahat tatil bavul travel trip packing",
    name: ["Gezi planı", "Trip plan"], about: ["Gün gün program, bavul listesi ve harcamalar", "Day by day plan, packing list and spending"],
    build: (k, root) => [
      k.tip("🧳", "blue", k.say("Nereye, ne zaman, kiminle?", "Where, when and with whom?")),
      k.h(k.say("Program", "Itinerary")),
      k.base(root, {
        name: k.say("Program", "Itinerary"), icon: "map", color: "blue",
        fields: { day: { type: "date", name: k.say("Gün", "Day") }, kind: { type: "select", name: k.say("Tür", "Kind"), choices: [[k.say("Yol", "Transport"), "gray"], [k.say("Gezilecek", "Sight"), "green"], [k.say("Yemek", "Food"), "orange"], [k.say("Konaklama", "Stay"), "purple"]] }, cost: { type: "number", name: k.say("Tutar", "Cost"), more: { format: k.turkish ? "try" : "usd" } } },
        views: [{ type: "table", sort: "day", sums: { cost: "sum" } }, { type: "calendar", by: "day" }],
        rows: [[k.say("Yola çıkış", "Departure"), { day: k.day(30, "09:00"), kind: k.say("Yol", "Transport") }], [k.say("Otele giriş", "Hotel check-in"), { day: k.day(30, "15:00"), kind: k.say("Konaklama", "Stay") }], [k.say("Eski şehirde yürüyüş", "Old town walk"), { day: k.day(31, "10:00"), kind: k.say("Gezilecek", "Sight") }]],
      }),
      k.h(k.say("Bavul", "Packing")),
      k.cols([k.todo(k.say("Kimlik ve pasaport", "ID and passport")), k.todo(k.say("Şarj aletleri", "Chargers")), k.todo(k.say("İlaçlar", "Medicine"))], [k.todo(k.say("Rahat ayakkabı", "Comfortable shoes")), k.todo(k.say("Yağmurluk", "Rain jacket")), k.todo(k.say("Diş fırçası", "Toothbrush"))]),
      k.h(k.say("Gerekebilecek bilgiler", "Good to have")), k.p(k.say("Rezervasyon numaraları, adresler, acil durumda aranacaklar", "Booking numbers, addresses, emergency contacts")),
    ],
  },
  {
    id: "books", shelf: "personal", icon: "books", color: "orange", second: "red", words: "kitap okuma kitaplık book reading library",
    name: ["Okuma listesi", "Reading list"], about: ["Okunan, sırada bekleyen kitaplar ve puanları", "Books you read, books waiting, and your ratings"],
    build: (k, root) => {
      const [wait, now, done] = [k.say("Sırada", "Up next"), k.say("Okuyorum", "Reading"), k.say("Okudum", "Read")];
      return [
        k.base(root, {
          name: k.say("Kitaplar", "Books"), icon: "books", color: "orange",
          fields: { state: { type: "status", name: k.say("Durum", "Status"), choices: [[wait, "gray"], [now, "blue"], [done, "green", true]] }, author: { type: "text", name: k.say("Yazar", "Author") }, stars: { type: "number", name: k.say("Puan", "Rating"), more: { format: "stars" } }, end: { type: "date", name: k.say("Bitiş", "Finished") } },
          views: [{ type: "board", by: "state" }, { type: "table", sort: "state" }, { type: "gallery" }],
          rows: [[k.say("Örnek kitap", "Sample book"), { state: now }, [k.h(k.say("Aklımda kalanlar", "What stayed with me")), k.li(""), k.h(k.say("Altını çizdiklerim", "Highlights")), k.quote("")]]],
        }),
      ];
    },
  },
  {
    id: "recipe", shelf: "personal", icon: "recipe", color: "red", second: "amber", words: "tarif yemek mutfak recipe cooking food",
    name: ["Yemek tarifi", "Recipe"], about: ["Malzemeler, yapılışı ve bir dahaki sefere notlar", "Ingredients, steps and notes for next time"],
    build: ({ say, h, todo, step, tip, cols, p }) => [
      tip("⏱️", "orange", say("Hazırlık: 15 dk · Pişirme: 30 dk · 4 kişilik", "Prep: 15 min · Cook: 30 min · Serves 4")),
      cols([h(say("Malzemeler", "Ingredients")), todo(""), todo(""), todo("")], [h(say("Yapılışı", "Steps")), step(""), step(""), step("")]),
      h(say("Bir dahaki sefere", "Next time")), p(),
    ],
  },
  {
    id: "project", shelf: "work", icon: "rocket", color: "blue", second: "purple", star: true, words: "proje iş görev plan project task",
    name: ["Proje sayfası", "Project hub"], about: ["Amaç, kapsam, iş listesi ve kararlar tek yerde", "Goal, scope, tasks and decisions in one place"],
    build: (k, root) => {
      const [todo, doing] = DONE(k).map(([name]) => name) as [string, string];
      return [
        k.tip("🚀", "blue", k.say("Bu proje bittiğinde ne değişmiş olacak? Tek cümleyle yaz.", "What will be different when this is done? One sentence.")),
        k.cols([k.h(k.say("Kapsamda", "In scope"), 3), k.li("")], [k.h(k.say("Kapsam dışı", "Out of scope"), 3), k.li("")]),
        k.h(k.say("İşler", "Tasks")),
        k.base(root, {
          name: k.say("Proje işleri", "Project tasks"), icon: "check", color: "blue",
          fields: { state: { type: "status", name: k.say("Durum", "Status"), choices: DONE(k) }, due: { type: "date", name: k.say("Son gün", "Due") }, who: { type: "person", name: k.say("Kim", "Who"), choices: [] }, weight: { type: "select", name: k.say("Önem", "Priority"), choices: [[k.say("Yüksek", "High"), "red"], [k.say("Orta", "Medium"), "amber"], [k.say("Düşük", "Low"), "gray"]] } },
          views: [{ type: "board", by: "state" }, { type: "table", sort: "due" }, { type: "timeline", by: "due", scale: "month" }],
          rows: [[k.say("Kapsamı netleştir", "Agree on the scope"), { state: doing, due: { start: k.day(0), end: k.day(2) }, weight: k.say("Yüksek", "High") }], [k.say("İlk taslağı çıkar", "Make a first draft"), { state: todo, due: { start: k.day(3), end: k.day(8) }, weight: k.say("Orta", "Medium") }], [k.say("Geri bildirim topla", "Collect feedback"), { state: todo, due: { start: k.day(9), end: k.day(12) } }]],
        }),
        k.h(k.say("Kararlar", "Decisions")), k.li(k.say("Tarih, karar ve nedeni", "Date, decision and why")),
        k.h(k.say("Riskler", "Risks")), k.li(""),
      ];
    },
  },
  {
    id: "meeting", shelf: "work", icon: "people", color: "teal", second: "blue", star: true, words: "toplantı not gündem meeting notes agenda",
    name: ["Toplantı notu", "Meeting notes"], about: ["Gündem, konuşulanlar, kararlar ve kim ne yapacak", "Agenda, discussion, decisions and who does what"],
    build: ({ say, h, li, todo, p, tip }) => [
      tip("🗓️", "teal", say("Tarih, katılanlar, süre", "Date, people, length")),
      h(say("Gündem", "Agenda")), li(""), li(""), h(say("Konuşulanlar", "Discussion")), p(), h(say("Kararlar", "Decisions")), li(""), h(say("Yapılacaklar", "Action items")), todo(say("Kim, ne, ne zamana kadar", "Who, what, by when")), todo(""),
    ],
  },
  {
    id: "clients", shelf: "work", icon: "briefcase", color: "purple", second: "pink", words: "müşteri satış teklif serbest client crm sales freelance",
    name: ["Müşteri takibi", "Client tracker"], about: ["Görüşmelerden anlaşmaya kadar her müşteri", "Every client from first talk to signed deal"],
    build: (k, root) => {
      const stages: [string, TagColor, true?][] = [[k.say("İlk görüşme", "First talk"), "gray"], [k.say("Teklif verildi", "Offer sent"), "blue"], [k.say("Anlaşıldı", "Won"), "green", true], [k.say("Olmadı", "Lost"), "red", true]];
      return [
        k.base(root, {
          name: k.say("Müşteriler", "Clients"), icon: "briefcase", color: "purple",
          fields: { stage: { type: "status", name: k.say("Aşama", "Stage"), choices: stages }, worth: { type: "number", name: k.say("Tutar", "Value"), more: { format: k.turkish ? "try" : "usd" } }, mail: { type: "email", name: k.say("E-posta", "Email") }, phone: { type: "phone", name: k.say("Telefon", "Phone") }, next: { type: "date", name: k.say("Sıradaki temas", "Next contact") } },
          views: [{ type: "board", by: "stage" }, { type: "table", sort: "next", sums: { worth: "sum" } }, { type: "chart", by: "stage", chart: "bar", measure: "sum", of: "worth" }],
          rows: [[k.say("Örnek müşteri", "Sample client"), { stage: stages[1]![0], worth: 12000, next: k.day(3) }, [k.h(k.say("Görüşme notları", "Call notes")), k.li(""), k.h(k.say("İhtiyaçları", "What they need")), k.li("")]]],
        }),
        k.h(k.say("Teklif yazarken", "When writing an offer")), k.todo(k.say("İhtiyacı kendi sözleriyle özetle", "Repeat the need in their own words")), k.todo(k.say("Fiyatı ve süreyi açık yaz", "State price and timing clearly")), k.todo(k.say("Sonraki adımı öner", "Suggest the next step")),
      ];
    },
  },
  {
    id: "decision", shelf: "work", icon: "compass", color: "orange", second: "amber", bare: true, words: "karar seçenek karşılaştırma decision options",
    name: ["Karar kaydı", "Decision record"], about: ["Seçenekleri yan yana koy, nedenini yaz", "Lay options side by side and write down why"],
    build: ({ say, h, p, table, tip }) => [
      h(say("Neye karar veriyoruz?", "What are we deciding?")), p(),
      h(say("Seçenekler", "Options")), table([[say("Seçenek", "Option"), say("Artısı", "Pros"), say("Eksisi", "Cons"), say("Maliyeti", "Cost")], ["A", "", "", ""], ["B", "", "", ""]]),
      tip("✅", "green", say("Karar: ", "Decision: ")), h(say("Neden?", "Why?")), p(), h(say("Ne zaman yeniden bakarız?", "When do we look again?")), p(),
    ],
  },
  {
    id: "retro", shelf: "team", icon: "chat", color: "pink", second: "purple", words: "ekip değerlendirme retro geriye bakış team retrospective",
    name: ["Ekip değerlendirmesi", "Team retrospective"], about: ["Neyi sürdürelim, bırakalım, deneyelim?", "What to keep, stop and try"],
    build: ({ say, h, li, cols, todo }) => [
      cols([h(say("Sürdürelim", "Keep"), 3), li("")], [h(say("Bırakalım", "Stop"), 3), li("")], [h(say("Deneyelim", "Try"), 3), li("")]),
      h(say("Bu sefer söz verdiklerimiz", "What we commit to")), todo(say("En çok iki şey seç", "Pick two at most")),
    ],
  },
  {
    id: "onboarding", shelf: "team", icon: "compass", color: "green", second: "blue", words: "işe alıştırma yeni çalışan onboarding new hire",
    name: ["Yeni gelene rehber", "New teammate guide"], about: ["İlk gün, ilk hafta ve ilk ay için liste", "Checklists for the first day, week and month"],
    build: ({ say, h, p, todo, fold }) => [
      p(say("Aramıza hoş geldin! Bu sayfa ilk ayında yol göstersin diye hazırlandı.", "Welcome! This page is here to guide you through your first month.")),
      h(say("İlk gün", "First day")), todo(say("Hesapları aç", "Set up accounts")), todo(say("Ekiple tanış", "Meet the team")),
      h(say("İlk hafta", "First week")), todo(say("Kullandığımız araçları dene", "Try the tools we use")), todo(say("Küçük bir iş bitir", "Finish one small task")),
      h(say("İlk ay", "First month")), todo(say("Bir işi baştan sona üstlen", "Own one thing end to end")),
      h(say("Sık sorulanlar", "Common questions")), fold(say("İzin nasıl alınır?", "How do I take time off?"), p()), fold(say("Takıldığımda kime sorarım?", "Who do I ask when stuck?"), p()),
    ],
  },
  {
    id: "goals", shelf: "team", icon: "target", color: "red", second: "orange", words: "hedef okr çeyrek goals objectives quarter",
    name: ["Üç aylık hedefler", "Quarterly goals"], about: ["Her hedefin ölçüsü, sahibi ve gidişatı", "A measure, an owner and progress for every goal"],
    build: (k, root) => [
      k.tip("🎯", "red", k.say("Hedef az olsun. Üçten fazlası, öncelik yok demektir.", "Keep it short. More than three goals means no priority.")),
      k.base(root, {
        name: k.say("Hedefler", "Goals"), icon: "target", color: "red",
        fields: { now: { type: "number", name: k.say("Şu an", "Now") }, goal: { type: "number", name: k.say("Hedef", "Target") }, part: { type: "formula", name: k.say("Gidişat", "Progress"), more: { formula: "round({now} / {goal} * 100)", format: "bar" } }, who: { type: "person", name: k.say("Sahibi", "Owner"), choices: [] } },
        views: [{ type: "table" }],
        rows: [[k.say("Örnek: 200 yeni üye", "Example: 200 new members"), { now: 80, goal: 200 }], [k.say("Örnek: 10 müşteri görüşmesi", "Example: 10 customer talks"), { now: 3, goal: 10 }]],
      }),
      k.h(k.say("Haftalık not", "Weekly note")), k.li(k.say("Ne ilerledi, ne takıldı?", "What moved, what is stuck?")),
    ],
  },
  {
    id: "lesson", shelf: "school", icon: "school", color: "blue", second: "green", star: true, words: "ders not cornell okul lecture notes class",
    name: ["Ders notu", "Lecture notes"], about: ["Solda sorular, sağda notlar, sonda özet", "Questions on the left, notes on the right, summary below"],
    build: ({ say, h, li, cols, tip }) => [
      cols([h(say("Sorular", "Questions"), 3), li(""), li("")], [h(say("Notlar", "Notes"), 3), li(""), li(""), li("")]),
      tip("📌", "amber", say("Dersi üç cümleyle özetle: ", "Sum up the class in three sentences: ")),
    ],
  },
  {
    id: "exam", shelf: "school", icon: "notebook", color: "purple", second: "blue", words: "sınav çalışma konu tekrar exam study revision",
    name: ["Sınav planı", "Exam plan"], about: ["Konular, tekrar günleri ve ne kadar hazırsın", "Topics, review days and how ready you are"],
    build: (k, root) => {
      const levels: [string, TagColor, true?][] = [[k.say("Bakılmadı", "Not started"), "gray"], [k.say("Tekrar gerek", "Needs review"), "amber"], [k.say("Hazır", "Ready"), "green", true]];
      return [
        k.tip("⏳", "purple", k.say("Sınav günü ve yeri", "Exam date and place")),
        k.base(root, {
          name: k.say("Konular", "Topics"), icon: "notebook", color: "purple",
          fields: { level: { type: "status", name: k.say("Durum", "Status"), choices: levels }, lesson: { type: "select", name: k.say("Ders", "Subject"), choices: [[k.say("Matematik", "Maths"), "blue"], [k.say("Tarih", "History"), "orange"]] }, next: { type: "date", name: k.say("Tekrar günü", "Review day") } },
          views: [{ type: "table", group: "lesson" }, { type: "board", by: "level" }, { type: "calendar", by: "next" }],
          rows: [[k.say("Türev", "Derivatives"), { level: levels[1]![0], lesson: k.say("Matematik", "Maths"), next: k.day(1) }], [k.say("Olasılık", "Probability"), { level: levels[0]![0], lesson: k.say("Matematik", "Maths"), next: k.day(2) }], [k.say("İlk Çağ", "Ancient ages"), { level: levels[2]![0], lesson: k.say("Tarih", "History") }]],
        }),
        k.h(k.say("Son gün", "The day before")), k.todo(k.say("Yanlış yaptıklarına bak", "Go over your mistakes")), k.todo(k.say("Kalem, kimlik, su", "Pen, ID, water")), k.todo(k.say("Erken yat", "Sleep early")),
      ];
    },
  },
  {
    id: "homework", shelf: "school", icon: "pencil", color: "amber", second: "red", words: "ödev teslim proje homework assignment",
    name: ["Ödev takibi", "Assignment tracker"], about: ["Teslim günleri takvimde, kalanlar listede", "Due dates on a calendar, open ones in a list"],
    build: (k, root) => [
      k.base(root, {
        name: k.say("Ödevler", "Assignments"), icon: "pencil", color: "amber",
        fields: { state: { type: "status", name: k.say("Durum", "Status"), choices: DONE(k) }, due: { type: "date", name: k.say("Teslim", "Due") }, lesson: { type: "text", name: k.say("Ders", "Subject") }, mark: { type: "number", name: k.say("Not", "Grade") } },
        views: [{ type: "table", sort: "due", sums: { mark: "average" } }, { type: "calendar", by: "due" }, { type: "board", by: "state" }],
        rows: [[k.say("Örnek ödev", "Sample assignment"), { state: DONE(k)[0]![0], due: k.day(5) }]],
      }),
    ],
  },
  {
    id: "budget", shelf: "money", icon: "wallet", color: "green", second: "amber", star: true, words: "bütçe para gelir gider harcama budget money expense",
    name: ["Aylık bütçe", "Monthly budget"], about: ["Gelir ve giderler, türüne göre toplam ve grafik", "Income and spending with totals and a chart"],
    build: (k, root) => {
      const kinds: [string, TagColor][] = [[k.say("Ev", "Home"), "blue"], [k.say("Market", "Groceries"), "green"], [k.say("Ulaşım", "Transport"), "orange"], [k.say("Keyif", "Fun"), "pink"], [k.say("Fatura", "Bills"), "gray"]];
      return [
        k.table([[k.say("Bu ay", "This month"), k.say("Plan", "Planned"), k.say("Gerçek", "Actual")], [k.say("Gelir", "Income"), "", ""], [k.say("Gider", "Spending"), "", ""], [k.say("Kalan", "Left"), "", ""]]),
        k.h(k.say("Harcamalar", "Spending")),
        k.base(root, {
          name: k.say("Harcamalar", "Spending"), icon: "wallet", color: "green",
          fields: { amount: { type: "number", name: k.say("Tutar", "Amount"), more: { format: k.turkish ? "try" : "usd" } }, kind: { type: "select", name: k.say("Tür", "Kind"), choices: kinds }, day: { type: "date", name: k.say("Gün", "Day") } },
          views: [{ type: "table", sort: "day", desc: true, sums: { amount: "sum" } }, { type: "chart", by: "kind", chart: "ring", measure: "sum", of: "amount" }],
          rows: [[k.say("Kira", "Rent"), { amount: 900, kind: kinds[0]![0], day: k.day(-3) }], [k.say("Haftalık alışveriş", "Weekly groceries"), { amount: 120, kind: kinds[1]![0], day: k.day(-1) }], [k.say("Sinema", "Cinema"), { amount: 30, kind: kinds[3]![0], day: k.day(0) }]],
        }),
      ];
    },
  },
  {
    id: "subscriptions", shelf: "money", icon: "bell", color: "pink", second: "red", words: "abonelik fatura ödeme yenileme subscription bill",
    name: ["Abonelikler", "Subscriptions"], about: ["Yenileme günleri ve yıllık toplam", "Renewal days and what they cost per year"],
    build: (k, root) => [
      k.base(root, {
        name: k.say("Abonelikler", "Subscriptions"), icon: "bell", color: "pink",
        fields: { price: { type: "number", name: k.say("Aylık", "Monthly"), more: { format: k.turkish ? "try" : "usd" } }, year: { type: "formula", name: k.say("Yıllık", "Yearly"), more: { formula: "{price} * 12", format: k.turkish ? "try" : "usd" } }, next: { type: "date", name: k.say("Yenileme", "Renews") }, keep: { type: "check", name: k.say("Hâlâ gerekli", "Still needed") } },
        views: [{ type: "table", sort: "next", sums: { price: "sum", year: "sum" } }, { type: "calendar", by: "next" }],
        rows: [[k.say("Müzik", "Music"), { price: 60, next: { start: k.day(4), repeat: { every: 1, unit: "month" } }, keep: true }], [k.say("Depolama", "Storage"), { price: 40, next: { start: k.day(12), repeat: { every: 1, unit: "month" } } }]],
      }),
      k.tip("💡", "pink", k.say("Üç aydır açmadığın bir şey varsa bugün iptal et.", "If you have not opened something in three months, cancel it today.")),
    ],
  },
  {
    id: "habits", shelf: "health", icon: "check", color: "teal", second: "green", star: true, words: "alışkanlık takip rutin habit tracker routine",
    name: ["Alışkanlık takibi", "Habit tracker"], about: ["Her gün birkaç işaret, ay sonunda yüzdesi", "A few checks a day and the percentage at the end"],
    build: (k, root) => [
      k.p(k.say("Küçük başla. İki dakikada yapılabilen alışkanlık daha kolay tutar.", "Start small. A habit that takes two minutes is easier to keep.")),
      k.base(root, {
        name: k.say("Günler", "Days"), icon: "check", color: "teal",
        fields: { day: { type: "date", name: k.say("Gün", "Day") }, water: { type: "check", name: k.say("Su", "Water") }, walk: { type: "check", name: k.say("Yürüyüş", "Walk") }, read: { type: "check", name: k.say("Okuma", "Reading") }, sleep: { type: "check", name: k.say("Erken uyku", "Early sleep") } },
        views: [{ type: "table", sort: "day", sums: { water: "checkedPercent", walk: "checkedPercent", read: "checkedPercent", sleep: "checkedPercent" } }, { type: "calendar", by: "day" }],
        rows: Array.from({ length: 7 }, (_, i) => [k.say(`${i + 1}. gün`, `Day ${i + 1}`), { day: k.day(i), ...(i === 0 && { water: true }) }]),
      }),
    ],
  },
  {
    id: "workout", shelf: "health", icon: "sport", color: "red", second: "purple", words: "spor antrenman egzersiz workout training gym",
    name: ["Antrenman defteri", "Workout log"], about: ["Hareket, set, tekrar ve ağırlık", "Exercise, sets, reps and weight"],
    build: (k, root) => [
      k.base(root, {
        name: k.say("Antrenmanlar", "Workouts"), icon: "sport", color: "red",
        fields: { day: { type: "date", name: k.say("Gün", "Day") }, area: { type: "select", name: k.say("Bölge", "Area"), choices: [[k.say("Bacak", "Legs"), "orange"], [k.say("Sırt", "Back"), "blue"], [k.say("Göğüs", "Chest"), "red"]] }, sets: { type: "number", name: "Set" }, reps: { type: "number", name: k.say("Tekrar", "Reps") }, weight: { type: "number", name: k.say("Ağırlık (kg)", "Weight (kg)") }, total: { type: "formula", name: k.say("Toplam yük", "Volume"), more: { formula: "{sets} * {reps} * {weight}", format: "grouped" } } },
        views: [{ type: "table", sort: "day", desc: true }, { type: "chart", by: "day", chart: "line", measure: "sum", of: "total" }],
        rows: [[k.say("Squat", "Squat"), { day: k.day(-2), area: k.say("Bacak", "Legs"), sets: 3, reps: 8, weight: 40 }], [k.say("Barfiks", "Pull-up"), { day: k.day(0), area: k.say("Sırt", "Back"), sets: 3, reps: 6, weight: 70 }]],
      }),
    ],
  },
  {
    id: "meals", shelf: "health", icon: "food", color: "orange", second: "green", words: "yemek menü öğün alışveriş meal plan menu grocery",
    name: ["Haftalık menü", "Meal plan"], about: ["Yedi günün öğünleri ve alışveriş listesi", "Seven days of meals and a shopping list"],
    build: ({ say, h, table, todo, cols }) => [
      table([[say("Gün", "Day"), say("Kahvaltı", "Breakfast"), say("Öğle", "Lunch"), say("Akşam", "Dinner")], ...[["Pazartesi", "Monday"], ["Salı", "Tuesday"], ["Çarşamba", "Wednesday"], ["Perşembe", "Thursday"], ["Cuma", "Friday"], ["Cumartesi", "Saturday"], ["Pazar", "Sunday"]].map(([tr, en]) => [say(tr!, en!), "", "", ""])]),
      h(say("Alışveriş", "Shopping")), cols([h(say("Manav", "Produce"), 3), todo("")], [h(say("Kiler", "Pantry"), 3), todo("")], [h(say("Soğuk", "Fridge"), 3), todo("")]),
    ],
  },
  {
    id: "content", shelf: "creative", icon: "film", color: "pink", second: "blue", star: true, words: "içerik video yayın sosyal medya content calendar social",
    name: ["İçerik takvimi", "Content calendar"], about: ["Fikirden yayına bütün içerikler", "Every piece from idea to published"],
    build: (k, root) => {
      const steps: [string, TagColor, true?][] = [[k.say("Fikir", "Idea"), "gray"], [k.say("Yazılıyor", "Writing"), "amber"], [k.say("Çekiliyor", "Producing"), "blue"], [k.say("Yayında", "Published"), "green", true]];
      return [
        k.base(root, {
          name: k.say("İçerikler", "Content"), icon: "film", color: "pink",
          fields: { step: { type: "status", name: k.say("Aşama", "Stage"), choices: steps }, out: { type: "date", name: k.say("Yayın günü", "Publish day") }, place: { type: "multi", name: k.say("Kanal", "Channel"), choices: [["Video", "red"], ["Blog", "blue"], [k.say("Bülten", "Newsletter"), "purple"]] }, link: { type: "url", name: k.say("Adres", "Link") } },
          views: [{ type: "board", by: "step" }, { type: "calendar", by: "out" }, { type: "table", sort: "out" }],
          rows: [[k.say("İlk video", "First video"), { step: steps[1]![0], out: k.day(6), place: ["Video"] }, [k.h(k.say("İlk beş saniye", "First five seconds")), k.p(), k.h(k.say("Anlatılacaklar", "Outline")), k.li(""), k.h(k.say("Kapanış", "Ending")), k.p()]], [k.say("Sık sorulan sorular yazısı", "Common questions post"), { step: steps[0]![0], place: ["Blog"] }]],
        }),
      ];
    },
  },
  {
    id: "story", shelf: "creative", icon: "book", color: "purple", second: "orange", words: "hikâye roman yazı karakter kurgu story novel character",
    name: ["Hikâye taslağı", "Story outline"], about: ["Karakterler, dünya ve sahne sahne akış", "Characters, world and scenes in order"],
    build: ({ say, h, p, li, cols, step, fold }) => [
      p(say("**Tek cümlede:** Biri bir şey istiyor ama önünde bir engel var.", "**In one line:** Someone wants something but something is in the way.")),
      h(say("Karakterler", "Characters")), cols([h(say("Kahraman", "Hero"), 3), li(say("Ne istiyor?", "What do they want?")), li(say("Neyden korkuyor?", "What do they fear?"))], [h(say("Karşısındaki", "Opponent"), 3), li(say("Ne istiyor?", "What do they want?")), li(say("Neden haklı olabilir?", "Why might they be right?"))]),
      h(say("Sahneler", "Scenes")), step(say("Her zamanki gün", "An ordinary day")), step(say("Bir şey değişir", "Something changes")), step(say("İşler kötüleşir", "It gets worse")), step(say("Seçim anı", "The choice")), step(say("Yeni düzen", "A new normal")),
      fold(say("Kullanmadığım parçalar", "Pieces I cut"), p()),
    ],
  },
  {
    id: "bugs", shelf: "software", icon: "tools", color: "red", second: "blue", words: "hata sorun yazılım bug issue tracker",
    name: ["Hata listesi", "Bug tracker"], about: ["Önem sırası, durumu ve nasıl oluştuğu", "Severity, status and steps to reproduce"],
    build: (k, root) => {
      const severe: [string, TagColor][] = [[k.say("Durduruyor", "Blocker"), "red"], [k.say("Önemli", "Major"), "orange"], [k.say("Küçük", "Minor"), "gray"]];
      const report = [k.h(k.say("Nasıl oluşuyor?", "Steps to reproduce")), k.step(""), k.h(k.say("Beklenen", "Expected")), k.p(), k.h(k.say("Olan", "Actual")), k.p()];
      return [
        k.base(root, {
          name: k.say("Hatalar", "Bugs"), icon: "tools", color: "red",
          fields: { no: { type: "serial", name: "No", more: { prefix: "H-", next: 3 } }, state: { type: "status", name: k.say("Durum", "Status"), choices: DONE(k) }, severity: { type: "select", name: k.say("Önem", "Severity"), choices: severe }, version: { type: "text", name: k.say("Sürüm", "Version") } },
          views: [{ type: "board", by: "state" }, { type: "table", group: "severity" }],
          rows: [[k.say("Örnek: pencere küçülünce yazı taşıyor", "Example: text overflows in small windows"), { no: 1, state: DONE(k)[0]![0], severity: severe[1]![0], version: "1.0" }, report], [k.say("Örnek: yanlış simge", "Example: wrong icon"), { no: 2, state: DONE(k)[1]![0], severity: severe[2]![0] }]],
        }),
      ];
    },
  },
  {
    id: "spec", shelf: "software", icon: "code", color: "teal", second: "purple", words: "tasarım belge teknik yazılım design doc spec technical",
    name: ["Teknik tasarım", "Design document"], about: ["Sorun, önerilen yol, diğer yollar ve riskler", "Problem, proposal, alternatives and risks"],
    build: ({ say, h, p, li, fold, todo, table }) => [
      table([[say("Yazan", "Author"), say("Durum", "Status"), say("Tarih", "Date")], ["", say("Taslak", "Draft"), ""]]),
      h(say("Sorun", "Problem")), p(say("Bugün ne oluyor, kim etkileniyor?", "What happens today and who is affected?")),
      h(say("Hedefler", "Goals")), li(""), h(say("Hedef olmayanlar", "Non-goals")), li(""),
      h(say("Önerilen yol", "Proposal")), p(), h(say("Diğer yollar", "Alternatives")), fold(say("Seçenek ve neden elendiği", "Option and why it was dropped"), p()),
      h(say("Riskler", "Risks")), li(""), h(say("Yayına alırken", "Rollout")), todo(say("Geri dönüş yolu hazır", "There is a way back")), todo(say("Ölçümler tanımlı", "Metrics are defined")),
    ],
  },
];

export const LIBRARY: Template[] = [...FIRST, ...LIFE, ...WORKING, ...MAKING];

/** Kapak çizimi; aynı şablonda hep aynıdır. */
export const coverOf = ({ id, color, second }: Pick<Template, "id" | "color" | "second">): Extract<Cover, { seed: number }> => ({ seed: [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7), first: color, second });

export function buildTemplate(template: Template, turkish: boolean, now = new Date()): Seed {
  const kit = new Kit(turkish, now);
  const { icon, color, name, bare } = template;
  const root = kit.add({ kind: "page", title: name[turkish ? 0 : 1], icon: { name: icon, color }, cover: bare ? null : (coverOf(template) as unknown as Json) });
  return kit.finish(root, template.build(kit, root));
}
