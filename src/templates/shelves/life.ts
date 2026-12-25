import { type Sketch, sketches } from "../sketch";

const PERSONAL: Sketch[] = [
  ["month", "moon", "purple", "blue", "ay aylık plan takvim month monthly", "Aylık bakış ~ Month at a glance", "Ayın işleri takvimde, niyetin en üstte ~ The month on a calendar with your intention on top", `
! 🌙 purple Bu ayın tek cümlelik niyeti: ~ This month in one sentence:
@
# Ay biterken ~ At the end of the month
- En çok neye sevindim? ~ What made me happiest?
- Neyi bırakıyorum? ~ What am I letting go of?`,
    { name: "Bu ay ~ This month", fields: { day: "date; Gün ~ Day", state: "steps", kind: "select; Tür ~ Kind; Ev ~ Home:blue, İş ~ Work:orange, Dostlar ~ Friends:pink, Kendim ~ Me:green" }, views: ["calendar by:day", "table sort:day", "board by:state"], rows: [["Dostlarla yemek ~ Dinner with friends", { day: "4 19:30", kind: 2, state: 0 }], ["Kendime boş gün ~ A free day for me", { day: 9, kind: 3, state: 0 }]] }],
  ["year", "confetti", "amber", "pink", "yıl hedef yeni yıl karar year goals resolution", "Yıl planı ~ Year plan", "Hayatının alanları, dört çeyrek ve yıl sonu mektubu ~ Areas of life, four quarters and a letter to yourself", `
> Gelecek yıl bu gün, nerede olmak isterim? ~ Where would I like to be a year from today?
{
## Sağlık ~ Health
[] 
## İş ve okul ~ Work and school
[] 
;
## Yakınlarım ~ People I love
[] 
## Merakım ~ Curiosity
[] 
}
# Dört çeyrek ~ Four quarters
= Çeyrek ~ Quarter | Tek önemli şey ~ The one thing | Nasıl anlarım? ~ How will I know?
= Ocak - Mart ~ Jan - Mar | |
= Nisan - Haziran ~ Apr - Jun | |
= Temmuz - Eylül ~ Jul - Sep | |
= Ekim - Aralık ~ Oct - Dec | |
# Yıl sonunda okuyacağım mektup ~ A letter to read at the end
Sevgili ben, ~ Dear me,`],
  ["moving", "package", "orange", "amber", "taşınma ev nakliye koli moving house boxes", "Taşınma planı ~ Moving plan", "Koliler, haber verilecek yerler ve taşınma günü ~ Boxes, who to notify and the day itself", `
! 📦 orange Taşınma günü ve nakliyecinin numarası: ~ Moving day and the mover's number:
# Koliler ~ Boxes
@
# Adres değişikliği ~ Change of address
{
[] Elektrik, su, gaz ~ Electricity, water, gas
[] İnternet ~ Internet
[] Banka ~ Bank
;
[] İş yeri ya da okul ~ Work or school
[] Kargo adresleri ~ Delivery addresses
[] Sigorta ~ Insurance
}
# İlk gece çantası ~ First night bag
[] Çarşaf ve havlu ~ Sheets and towels
[] Şarj aleti ve priz ~ Charger and power strip
[] Tornavida, makas, bant ~ Screwdriver, scissors, tape`,
    { name: "Koliler ~ Boxes", fields: { room: "select; Oda ~ Room; Salon ~ Living room:teal, Mutfak ~ Kitchen:orange, Yatak odası ~ Bedroom:purple, Banyo ~ Bathroom:blue", what: "text; İçindekiler ~ Contents", fragile: "check; Kırılır ~ Fragile", state: "status; Durum ~ Status; Toplanıyor ~ Packing:amber, Hazır ~ Ready:blue, Açıldı ~ Unpacked:green!" }, views: ["table group:room", "board by:state"], rows: [["Koli 1 ~ Box 1", { room: 1, what: "Tabak ve bardak ~ Plates and glasses", fragile: true, state: 0 }], ["Koli 2 ~ Box 2", { room: 0, what: "Kitaplar ~ Books", state: 1 }]] }],
  ["cleaning", "sparkle", "teal", "blue", "temizlik ev düzen cleaning chores home", "Ev düzeni ~ House chores", "Kendini tekrar eden ev işleri ve kimde olduğu ~ Repeating chores and whose turn it is", `
Az ama sık yapılan iş birikmez. ~ Little and often keeps it from piling up.
@
# On beş dakikan varsa ~ If you have fifteen minutes
[] Masanın üstünü boşalt ~ Clear one table
[] Bir çekmece ~ One drawer
[] Çöpleri çıkar ~ Take the bins out`,
    { name: "Ev işleri ~ Chores", fields: { often: "select; Ne sıklıkla ~ How often; Her gün ~ Daily:red, Her hafta ~ Weekly:amber, Her ay ~ Monthly:blue", who: "text; Kimde ~ Whose turn", next: "date; Sıradaki ~ Next", done: "check; Yapıldı ~ Done" }, views: ["table group:often sort:next", "calendar by:next"], rows: [["Bulaşık ~ Dishes", { often: 0, next: 0 }], ["Yerleri süpür ~ Vacuum", { often: 1, next: 2 }], ["Buzdolabını sil ~ Wipe the fridge", { often: 2, next: 12 }]] }],
  ["homecare", "hammer", "gray", "orange", "tamir bakım usta ev repair maintenance home", "Ev bakım defteri ~ Home maintenance log", "Ne zaman, kim yaptı, kaça mal oldu ~ When, who did it and what it cost", `
@
# Bilinmesi iyi ~ Good to know
= Nerede? ~ Where is it? | Yeri ~ Place
= Su vanası ~ Water valve |
= Sigorta kutusu ~ Fuse box |
= Boya renginin kodu ~ Paint colour code |`,
    { name: "Bakım ve tamir ~ Repairs", fields: { day: "date; Gün ~ Day", who: "text; Yapan ~ Done by", phone: "phone; Telefon ~ Phone", cost: "number; Tutar ~ Cost; money", next: "date; Yeniden bak ~ Check again" }, views: ["table sort:day desc:1 sum:cost=sum", "calendar by:next"], rows: [["Kombi bakımı ~ Boiler service", { day: -20, cost: 1500, next: 345 }], ["Damlatan musluk ~ Dripping tap", { day: -3, cost: 300 }]] }],
  ["movies", "ticket", "red", "purple", "film dizi izleme sinema movie series watch", "Film ve dizi listesi ~ Movies and shows", "İzlenecekler, izlenenler ve puanların ~ What to watch, what you saw and your ratings", `
@`,
    { name: "İzleme listesi ~ Watchlist", fields: { state: "status; Durum ~ Status; İzlenecek ~ To watch:gray, İzliyorum ~ Watching:blue, İzledim ~ Watched:green!", kind: "select; Tür ~ Kind; Film ~ Movie:red, Dizi ~ Series:purple, Belgesel ~ Documentary:teal", stars: "number; Puan ~ Rating; stars", from: "text; Öneren ~ Suggested by" }, views: ["board by:state", "gallery", "table sort:stars desc:1"], rows: [["Örnek film ~ Sample movie", { state: 2, kind: 0, stars: 4 }, "# Neden sevdim? ~ Why I liked it\n\n# Aklımda kalan replik ~ A line that stayed\n> "], ["Örnek dizi ~ Sample series", { state: 1, kind: 1 }]] }],
  ["gifts", "gift", "pink", "red", "hediye doğum günü fikir gift birthday idea", "Hediye fikirleri ~ Gift ideas", "Yıl boyunca duyduğun küçük ipuçları ~ Small hints you hear all year", `
! 🎁 pink Biri "ah, keşke" dediğinde hemen buraya yaz. ~ When someone says "I wish I had", write it here.
@`,
    { name: "Fikirler ~ Ideas", fields: { whom: "text; Kime ~ For", day: "date; Özel gün ~ Occasion", price: "number; Tutar ~ Price; money", link: "url; Adres ~ Link", state: "status; Durum ~ Status; Fikir ~ Idea:gray, Alındı ~ Bought:blue, Verildi ~ Given:green!" }, views: ["table sort:day sum:price=sum", "board by:state", "calendar by:day"], rows: [["El yapımı kupa ~ Handmade mug", { whom: "Örnek kişi ~ Sample person", day: 25, price: 400, state: 0 }]] }],
  ["party", "balloon", "red", "amber", "parti davet doğum günü kutlama party birthday guest", "Davet planı ~ Party plan", "Konuklar, alışveriş ve günün akışı ~ Guests, shopping and the run of the day", `
= Gün ve saat ~ Date and time | Yer ~ Place | Bütçe ~ Budget
= | |
# Konuklar ~ Guests
@
{
# Alınacaklar ~ To buy
[] İçecek ~ Drinks
[] Pasta ~ Cake
[] Mum ~ Candles
;
# O gün ~ On the day
1. Masayı kur ~ Set the table
1. Müziği aç ~ Start the music
1. Konukları karşıla ~ Welcome the guests
}`,
    { name: "Konuklar ~ Guests", fields: { answer: "status; Yanıt ~ Reply; Bekleniyor ~ Waiting:gray, Geliyor ~ Coming:green!, Gelemiyor ~ Can't come:red!", count: "number; Kişi ~ People", food: "text; Yemediği ~ Does not eat" }, views: ["table group:answer sum:count=sum"], rows: [["Örnek konuk ~ Sample guest", { answer: 1, count: 2, food: "Fıstık ~ Nuts" }], ["Başka konuk ~ Another guest", { answer: 0, count: 1 }]] }],
  ["plants", "plant", "green", "teal", "bitki çiçek sulama saksı bahçe plant garden water", "Bitki bakımı ~ Plant care", "Hangi bitki nerede, en son ne zaman sulandı ~ Which plant is where and when it was watered", `
@
! 🪴 green Yaprak sararıyorsa önce toprağa dokun: ıslaksa beklet, kuruysa sula. ~ Yellow leaves? Touch the soil first: wait if wet, water if dry.`,
    { name: "Bitkilerim ~ My plants", fields: { place: "select; Yeri ~ Place; Güneşli ~ Sunny:amber, Yarı gölge ~ Half shade:green, Gölge ~ Shade:blue", every: "number; Kaç günde bir ~ Every how many days", last: "date; Son sulama ~ Last watered", pot: "date; Saksı değişimi ~ Repotting" }, views: ["gallery", "table sort:last", "calendar by:pot"], rows: [["Fesleğen ~ Basil", { place: 0, every: 2, last: -1 }], ["Paşa kılıcı ~ Snake plant", { place: 2, every: 14, last: -6, pot: 60 }]] }],
  ["pet", "paw", "orange", "green", "kedi köpek hayvan aşı veteriner pet cat dog vet", "Evcil hayvan defteri ~ Pet notebook", "Aşılar, veteriner ve bakan kişiye notlar ~ Vaccines, vet visits and notes for the sitter", `
= Adı ~ Name | Doğum günü ~ Birthday | Çip numarası ~ Chip number | Veteriner ~ Vet
= | | |
# Sağlık ~ Health
@
# Bakacak kişiye ~ For the sitter
- Mama: ne kadar, ne zaman ~ Food: how much and when
- Korktuğu şeyler ~ Things that scare them
- En sevdiği oyun ~ Favourite game`,
    { name: "Sağlık kaydı ~ Health record", fields: { day: "date; Gün ~ Day", kind: "select; Tür ~ Kind; Aşı ~ Vaccine:blue, Muayene ~ Check-up:green, İlaç ~ Medicine:orange", weight: "number; Kilo (kg) ~ Weight (kg)", next: "date; Sıradaki ~ Next" }, views: ["table sort:day desc:1", "calendar by:next"], rows: [["Yıllık aşı ~ Yearly vaccine", { day: -30, kind: 0, weight: 4.2, next: 335 }]] }],
  ["car", "car", "blue", "gray", "araba araç yakıt servis bakım car fuel service", "Araba defteri ~ Car log", "Yakıt, bakım, sigorta ve muayene günleri ~ Fuel, service, insurance and inspection days", `
= Plaka ~ Plate | Sigorta bitişi ~ Insurance ends | Muayene ~ Inspection | Lastik ölçüsü ~ Tyre size
= | | |
@
# Yola çıkmadan ~ Before a long drive
[] Lastik havası ~ Tyre pressure
[] Yağ ve cam suyu ~ Oil and washer fluid
[] Yedek lastik ve kriko ~ Spare tyre and jack`,
    { name: "Giderler ~ Expenses", fields: { day: "date; Gün ~ Day", kind: "select; Tür ~ Kind; Yakıt ~ Fuel:orange, Bakım ~ Service:blue, Sigorta ve vergi ~ Insurance and tax:gray", km: "number; Kilometre ~ Odometer; grouped", cost: "number; Tutar ~ Cost; money" }, views: ["table sort:day desc:1 sum:cost=sum", "chart by:kind chart:ring measure:sum of:cost"], rows: [["Depo doldu ~ Full tank", { day: -5, kind: 0, km: 42150, cost: 1800 }], ["Yağ değişimi ~ Oil change", { day: -40, kind: 1, km: 41000, cost: 3500 }]] }],
];

const MONEY: Sketch[] = [
  ["debts", "scales", "orange", "red", "borç alacak taksit kredi debt loan owe", "Borç ve alacak ~ Debts and loans", "Kime ne kadar kaldı, ne zaman bitiyor ~ What is left, to whom and until when", `
@
! 🧮 orange Önce faizi en yüksek olan borcu kapatmak toplam ödemeni azaltır. ~ Paying the highest interest first lowers the total you pay.`,
    { name: "Borçlar ~ Debts", fields: { side: "select; Yön ~ Direction; Borcum ~ I owe:red, Alacağım ~ Owed to me:green", all: "number; Toplam ~ Total; money", paid: "number; Ödenen ~ Paid; money", left: "formula; Kalan ~ Left; {all} - {paid}; money", end: "date; Son gün ~ Due" }, views: ["table group:side sum:left=sum", "calendar by:end"], rows: [["Örnek taksit ~ Sample instalment", { side: 0, all: 12000, paid: 4000, end: 90 }], ["Arkadaşa verilen ~ Lent to a friend", { side: 1, all: 500, paid: 0, end: 14 }]] }],
  ["saving", "piggy", "green", "teal", "birikim hedef kumbara tasarruf saving goal", "Birikim hedefi ~ Savings goal", "Hedefe ne kadar kaldı, her ay ne koydun ~ How close you are and what you put in each month", `
! 🐷 green Ne için, ne kadar, ne zamana kadar? ~ What for, how much and by when?
@
# Kısabileceğim üç şey ~ Three things I can cut
- 
- 
- `,
    { name: "Hedefler ~ Goals", fields: { now: "number; Biriken ~ Saved; money", goal: "number; Hedef ~ Target; money", part: "formula; Gidişat ~ Progress; round({now} / {goal} * 100); bar", end: "date; Ne zamana ~ By" }, views: ["table sum:now=sum", "gallery"], rows: [["Tatil ~ Holiday", { now: 6000, goal: 20000, end: 180 }], ["Zor gün parası ~ Emergency fund", { now: 9000, goal: 30000 }]] }],
  ["bills", "receipt", "blue", "amber", "fatura elektrik su ödeme bills payment due", "Fatura takvimi ~ Bill calendar", "Son ödeme günleri kaçmasın ~ Never miss a due date", `
@
# Abone numaraları ~ Account numbers
= Fatura ~ Bill | Numara ~ Number | Telefon ~ Phone
= Elektrik ~ Electricity | |
= Su ~ Water | |
= İnternet ~ Internet | |`,
    { name: "Faturalar ~ Bills", fields: { due: "date; Son ödeme ~ Due", cost: "number; Tutar ~ Amount; money", state: "status; Durum ~ Status; Bekliyor ~ Waiting:amber, Ödendi ~ Paid:green!", auto: "check; Otomatik ~ Automatic" }, views: ["calendar by:due", "table sort:due sum:cost=sum", "board by:state"], rows: [["Elektrik ~ Electricity", { due: 6, cost: 850, state: 0 }], ["İnternet ~ Internet", { due: 11, cost: 600, state: 0, auto: true }]] }],
  ["compare", "cart", "purple", "blue", "satın alma karşılaştırma ürün fiyat buying compare product", "Satın almadan önce ~ Before you buy", "Seçenekleri puanla, acele etme ~ Score the options and take your time", `
# Neye ihtiyacım var? ~ What do I need?
- Olmazsa olmaz ~ Must have
- Olsa iyi olur ~ Nice to have
# Seçenekler ~ Options
@
# Bir gün bekle ~ Sleep on it
[] Evdeki bir şey aynı işi görür mü? ~ Could something I own do the job?
[] İkinci elini aradım ~ I looked for a used one
[] İade koşulunu okudum ~ I read the return policy`,
    { name: "Seçenekler ~ Options", fields: { price: "number; Fiyat ~ Price; money", stars: "number; Puanım ~ My score; stars", shop: "text; Satıcı ~ Shop", link: "url; Adres ~ Link", bad: "text; Eksisi ~ Downside" }, views: ["table sort:price", "gallery"], rows: [["A seçeneği ~ Option A", { price: 4200, stars: 4, bad: "Ağır ~ Heavy" }], ["B seçeneği ~ Option B", { price: 3100, stars: 3, bad: "Garantisi kısa ~ Short warranty" }]] }],
  ["invoices", "coins", "teal", "green", "fatura serbest gelir tahsilat invoice freelance income", "Kesilen faturalar ~ Invoices sent", "Hangisi ödendi, hangisi gecikti ~ Which are paid and which are late", `
@
# Hatırlatma yazısı ~ Reminder text
Merhaba, ekteki faturanın son ödeme günü geçti. Ödeme yapıldıysa bu iletiyi dikkate almayabilirsiniz. ~ Hello, the attached invoice is now past its due date. If you have already paid, please ignore this message.`,
    { name: "Faturalar ~ Invoices", fields: { client: "text; Müşteri ~ Client", sum: "number; Tutar ~ Amount; money", sent: "date; Kesildiği gün ~ Sent", due: "date; Son ödeme ~ Due", state: "status; Durum ~ Status; Taslak ~ Draft:gray, Gönderildi ~ Sent:blue, Gecikti ~ Late:red, Ödendi ~ Paid:green!" }, views: ["table sort:due sum:sum=sum", "board by:state", "chart by:state chart:bar measure:sum of:sum"], rows: [["No 001", { client: "Örnek müşteri ~ Sample client", sum: 8000, sent: -10, due: 20, state: 1 }], ["No 002", { client: "Başka müşteri ~ Another client", sum: 3500, sent: -45, due: -15, state: 2 }]] }],
  ["papers", "bank", "gray", "blue", "belge vergi evrak banka tax documents paperwork", "Evrak listesi ~ Paperwork checklist", "Vergi ya da başvuru için toplanacak belgeler ~ Documents to gather for taxes or an application", `
! 📎 gray Son gün: ~ Deadline:
@
# Sorularım ~ My questions
- `,
    { name: "Belgeler ~ Documents", fields: { state: "status; Durum ~ Status; Aranacak ~ To find:red, İstendi ~ Requested:amber, Hazır ~ Ready:green!", where: "text; Nereden ~ From", copy: "files; Kopyası ~ Copy", note: "text; Not ~ Note" }, views: ["board by:state", "table sort:state"], rows: [["Kimlik fotokopisi ~ Copy of ID", { state: 2 }], ["Gelir belgesi ~ Proof of income", { state: 1, where: "İş yeri ~ Employer" }], ["Kira sözleşmesi ~ Rental agreement", { state: 0 }]] }],
  ["shared", "handshake", "pink", "orange", "ortak harcama ev arkadaşı tatil bölüşme split shared expenses", "Ortak harcamalar ~ Shared expenses", "Kim ne ödedi, kişi başı ne düştü ~ Who paid what and each person's share", `
@
# Hesaplaşma ~ Settling up
= Kim ~ Who | Kime ~ To whom | Ne kadar ~ How much
= | |`,
    { name: "Harcamalar ~ Expenses", fields: { who: "text; Ödeyen ~ Paid by", cost: "number; Tutar ~ Amount; money", people: "number; Kaç kişi ~ Split by", each: "formula; Kişi başı ~ Each; {cost} / {people}; money", day: "date; Gün ~ Day" }, views: ["table group:who sort:day sum:cost=sum", "chart by:who chart:bar measure:sum of:cost"], rows: [["Market ~ Groceries", { who: "Ada", cost: 900, people: 3, day: -2 }], ["Benzin ~ Fuel", { who: "Can", cost: 1200, people: 3, day: -1 }]] }],
  ["warranty", "shield", "blue", "purple", "garanti belge cihaz fiş warranty receipt device", "Garanti belgeleri ~ Warranties", "Ne aldın, fişi nerede, garantisi ne zaman bitiyor ~ What you bought, the receipt and when cover ends", `
@
Fişin fotoğrafını çek; termal kâğıt birkaç yılda silinir. ~ Take a photo of the receipt; thermal paper fades in a few years.`,
    { name: "Eşyalar ~ Items", fields: { bought: "date; Alındı ~ Bought", end: "date; Garanti bitişi ~ Cover ends", shop: "text; Satıcı ~ Shop", serial: "text; Seri numarası ~ Serial number", receipt: "files; Fiş ~ Receipt" }, views: ["table sort:end", "calendar by:end"], rows: [["Çamaşır makinesi ~ Washing machine", { bought: -200, end: 530 }], ["Kulaklık ~ Headphones", { bought: -30, end: 700 }]] }],
];

const HEALTH: Sketch[] = [
  ["sleep", "bed", "purple", "blue", "uyku yatış sleep bedtime", "Uyku defteri ~ Sleep log", "Kaçta yattın, nasıl uyandın ~ When you slept and how you woke", `
@
# Yatmadan önce ~ Before bed
[] Işıkları kıs ~ Dim the lights
[] Telefonu odanın dışına bırak ~ Leave the phone outside
[] Yarının işini yaz, aklından çıksın ~ Write down tomorrow's task and let it go`,
    { name: "Geceler ~ Nights", fields: { day: "date; Gün ~ Day", hours: "number; Saat ~ Hours", stars: "number; Nasıldı ~ Quality; stars", late: "check; Geç kahve ~ Late coffee", note: "text; Not ~ Note" }, views: ["table sort:day desc:1 sum:hours=average", "chart by:day chart:line measure:sum of:hours"], rows: [["Dün gece ~ Last night", { day: -1, hours: 7.5, stars: 4 }], ["Önceki gece ~ The night before", { day: -2, hours: 6, stars: 2, late: true }]] }],
  ["medicine", "medicine", "red", "pink", "ilaç doz saat hatırlatma medicine dose pill", "İlaç takibi ~ Medicine tracker", "Hangi ilaç, ne kadar, ne zaman ~ Which medicine, how much and when", `
! 💊 red Dozu ve süreyi yalnız doktorunun ya da eczacının dediği gibi yaz. ~ Write the dose and duration exactly as your doctor or pharmacist told you.
@
# Bilmesi gerekenler ~ Important to know
- Alerjilerim: ~ My allergies:
- Kan grubum: ~ My blood type:`,
    { name: "İlaçlar ~ Medicines", fields: { dose: "text; Doz ~ Dose", time: "multi; Vakit ~ When; Sabah ~ Morning:amber, Öğle ~ Noon:orange, Akşam ~ Evening:purple", meal: "select; Yemekle ~ With food; Aç ~ Empty stomach:blue, Tok ~ After food:green", end: "date; Bitiş ~ Until", left: "number; Kalan ~ Left" }, views: ["table", "calendar by:end"], rows: [["Örnek ilaç ~ Sample medicine", { dose: "1 tablet", time: [0, 2], meal: 1, end: 7, left: 14 }]] }],
  ["doctor", "pulse", "teal", "red", "doktor randevu muayene şikâyet doctor visit appointment", "Doktor görüşmesi ~ Doctor visit", "Soruların unutulmasın, denilenler kalsın ~ Remember your questions and keep the answers", `
= Doktor ~ Doctor | Gün ve saat ~ Date and time | Yer ~ Place
= | |
# Gitmeden önce ~ Before the visit
- Şikâyetim ne zaman başladı? ~ When did it start?
- Ne iyi, ne kötü geliyor? ~ What helps and what makes it worse?
- Kullandığım ilaçlar ~ Medicines I take
# Soracaklarım ~ My questions
[] 
[] 
# Söylenenler ~ What I was told

# Sıradaki adım ~ Next steps
[] Tahlil ~ Tests
[] Kontrol randevusu ~ Follow-up visit`],
  ["mood", "smile", "amber", "purple", "ruh hâli duygu günlük mood feelings diary", "Ruh hâli günlüğü ~ Mood diary", "Günün rengi ve onu değiştiren şey ~ The colour of each day and what changed it", `
Yargılamadan yaz. Amaç iyi görünmek değil, fark etmek. ~ Write without judging. The point is to notice, not to look good.
@
Uzun süredir zorlanıyorsan bir yakınına ya da bir uzmana söylemek iyi gelir. ~ If it has been hard for a while, telling someone close or a professional can help.`,
    { name: "Günler ~ Days", fields: { day: "date; Gün ~ Day", mood: "select; Nasıl ~ Mood; Çok iyi ~ Great:green, İyi ~ Good:teal, Orta ~ Okay:amber, Zor ~ Hard:red", why: "text; Ne etkiledi ~ What shaped it", slept: "check; Uykumu aldım ~ Slept well", moved: "check; Hareket ettim ~ Moved" }, views: ["calendar by:day", "table sort:day desc:1", "chart by:mood chart:ring"], rows: [["Bugün ~ Today", { day: 0, mood: 1, why: "Uzun bir yürüyüş ~ A long walk", moved: true }], ["Dün ~ Yesterday", { day: -1, mood: 2 }]] }],
  ["measures", "scales", "blue", "teal", "ölçü kilo tansiyon boy measurements weight blood pressure", "Ölçüm defteri ~ Measurements", "Kilo, tansiyon ya da başka bir ölçü, zamanla ~ Weight, blood pressure or anything else over time", `
Hep aynı saatte ölçersen sayılar karşılaştırılabilir. ~ Measure at the same time of day so the numbers can be compared.
@`,
    { name: "Ölçümler ~ Measurements", fields: { day: "date; Gün ~ Day", kind: "select; Ölçü ~ Measure; Kilo ~ Weight:blue, Nabız ~ Pulse:red, Bel ~ Waist:orange", value: "number; Değer ~ Value", note: "text; Not ~ Note" }, views: ["table group:kind sort:day", "chart by:day chart:line measure:sum of:value"], rows: [["Ölçüm 1 ~ Reading 1", { day: -7, kind: 0, value: 71 }], ["Ölçüm 2 ~ Reading 2", { day: 0, kind: 0, value: 70.6 }]] }],
  ["running", "medal", "green", "amber", "koşu yürüyüş maraton running walk race", "Koşu planı ~ Running plan", "Haftalık koşular, mesafe ve nasıl geçtiği ~ Weekly runs, distance and how they felt", `
! 👟 green Hedef yarışım ya da mesafem: ~ My race or distance goal:
@
# Koşudan önce ~ Before a run
[] Isın ~ Warm up
[] Havaya bak ~ Check the weather
[] Birine rotanı söyle ~ Tell someone your route`,
    { name: "Koşular ~ Runs", fields: { day: "date; Gün ~ Day", kind: "select; Tür ~ Kind; Yavaş ~ Easy:green, Uzun ~ Long:blue, Hızlı ~ Fast:red", km: "number; Kilometre ~ Kilometres", min: "number; Dakika ~ Minutes", pace: "formula; Dakika / km ~ Min / km; round({min} / {km}, 1)", state: "steps" }, views: ["calendar by:day", "table sort:day sum:km=sum", "chart by:day chart:bar measure:sum of:km"], rows: [["Isınma koşusu ~ First run", { day: -2, kind: 0, km: 4, min: 28, state: 2 }], ["Hafta sonu uzunu ~ Weekend long run", { day: 3, kind: 1, km: 8, min: 58, state: 0 }]] }],
  ["fooddiary", "bread", "orange", "amber", "yemek günlüğü beslenme alerji food diary allergy", "Yemek günlüğü ~ Food diary", "Ne yedin, sonrasında nasıl hissettin ~ What you ate and how you felt after", `
Bir yemeğin sana dokunup dokunmadığını anlamak için iki hafta yeterli olabilir. ~ Two weeks may be enough to notice whether a food bothers you.
@`,
    { name: "Öğünler ~ Meals", fields: { day: "date; Zaman ~ When", meal: "select; Öğün ~ Meal; Kahvaltı ~ Breakfast:amber, Öğle ~ Lunch:green, Akşam ~ Dinner:purple, Ara ~ Snack:gray", what: "text; Ne yedim ~ What I ate", after: "select; Sonrası ~ After; İyi ~ Good:green, Şişkin ~ Bloated:orange, Yorgun ~ Tired:red" }, views: ["table sort:day desc:1", "calendar by:day"], rows: [["Bugünkü kahvaltı ~ Today's breakfast", { day: "0 08:30", meal: 0, what: "Yulaf, muz ~ Oats, banana", after: 0 }]] }],
  ["checkups", "calendar", "teal", "purple", "kontrol diş göz aşı check-up dentist eye", "Kontrol takvimi ~ Check-up calendar", "Diş, göz, kan tahlili: bir sonraki ne zaman ~ Dentist, eyes, blood test: when is the next one", `
Ne sıklıkla gideceğini doktorun söyler; buraya yalnız günü yaz. ~ Your doctor tells you how often; just write the day here.
@`,
    { name: "Kontroller ~ Check-ups", fields: { who: "text; Kimin ~ For", last: "date; Son ~ Last", next: "date; Sıradaki ~ Next", where: "text; Nerede ~ Where", phone: "phone; Telefon ~ Phone" }, views: ["table sort:next", "calendar by:next"], rows: [["Diş ~ Dentist", { last: -150, next: 30 }], ["Göz ~ Eyes", { last: -300, next: 65 }]] }],
  ["rest", "leaf", "green", "blue", "dinlenme meditasyon nefes mola rest self care breathing", "Dinlenme listesi ~ Rest list", "Yorulduğunda düşünmeden seçebileceğin şeyler ~ Things to pick without thinking when you are tired", `
{
## Beş dakika ~ Five minutes
- Pencereyi aç, on derin nefes ~ Open a window, ten deep breaths
- Bir bardak su ~ A glass of water
- Gözlerini kapat ~ Close your eyes
;
## Yarım saat ~ Half an hour
- Telefonsuz yürüyüş ~ A walk without the phone
- Sıcak duş ~ A warm shower
- Bir arkadaşı ara ~ Call a friend
;
## Yarım gün ~ Half a day
- Hiç plan yapma ~ Make no plans
- Ağaç olan bir yere git ~ Go where there are trees
- 
}
# Bana iyi gelmeyenler ~ What does not help me
- 
# Bu hafta söz ~ My promise this week
[] Şu gün hiçbir şey yapmayacağım: ~ On this day I will do nothing:`],
];

export const LIFE = [...sketches("personal", PERSONAL), ...sketches("money", MONEY), ...sketches("health", HEALTH)];
