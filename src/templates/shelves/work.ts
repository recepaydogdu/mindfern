import { type Sketch, sketches } from "../sketch";

const WORK: Sketch[] = [
  ["report", "clipboard", "blue", "teal", "haftalık rapor durum weekly report status", "Haftalık rapor ~ Weekly report", "Bitti, sürüyor, takıldı: bir sayfada ~ Done, ongoing and stuck on one page", `
! 📝 blue Tek cümleyle hafta: ~ The week in one sentence:
{
## Bitti ~ Done
- 
;
## Sürüyor ~ Ongoing
- 
;
## Takıldı ~ Stuck
- 
}
# Sayılar ~ Numbers
= Ölçü ~ Measure | Geçen hafta ~ Last week | Bu hafta ~ This week
= | |
# Gelecek hafta ~ Next week
[] 
# Yardım istediğim konu ~ Where I need help
`],
  ["jobs", "search", "green", "blue", "iş başvuru özgeçmiş mülakat job application interview", "İş başvuruları ~ Job applications", "Başvurudan teklife her adım ~ Every step from applying to an offer", `
@
# Görüşmeden önce ~ Before an interview
[] Şirketin son haberlerini oku ~ Read the company's latest news
[] İki örnek iş hazırla ~ Prepare two examples of your work
[] Soracağın üç soru yaz ~ Write three questions to ask`,
    { name: "Başvurular ~ Applications", fields: { stage: "status; Aşama ~ Stage; İlgimi çekti ~ Interested:gray, Başvurdum ~ Applied:blue, Görüşme ~ Interview:amber, Teklif ~ Offer:green!, Olmadı ~ Closed:red!", role: "text; İş ~ Role", next: "date; Sıradaki adım ~ Next step", link: "url; İlan ~ Listing", person: "text; İlgili kişi ~ Contact" }, views: ["board by:stage", "table sort:next", "calendar by:next"], rows: [["Örnek şirket ~ Sample company", { stage: 2, role: "Tasarımcı ~ Designer", next: "3 14:00" }, "# Neden burası? ~ Why here?\n- \n# Görüşme notları ~ Interview notes\n- "], ["Başka şirket ~ Another company", { stage: 1, next: 7 }]] }],
  ["proposal", "handshake", "amber", "green", "teklif müşteri proje sunmak proposal offer client", "Teklif mektubu ~ Proposal", "İhtiyaç, çözüm, süre ve fiyat ~ The need, the solution, timing and price", `
= Kime ~ For | Hazırlayan ~ From | Geçerlilik ~ Valid until
= | |
# İhtiyacınız ~ What you need
Sizi dinledikten sonra anladığım: ~ What I understood after listening to you:
# Önerim ~ What I suggest

# Teslim edilecekler ~ What you will get
1. 
1. 
# Süre ve fiyat ~ Timing and price
= Aşama ~ Phase | Süre ~ Time | Tutar ~ Price
= Hazırlık ~ Preparation | |
= Yapım ~ Production | |
= Teslim ~ Delivery | |
# Kapsam dışında kalanlar ~ Not included
- 
# Başlamak için ~ To begin
[] Teklifin onayı ~ Approve the proposal
[] İlk görüşme günü ~ Pick a first meeting day`],
  ["campaign", "megaphone", "red", "pink", "kampanya pazarlama reklam tanıtım marketing campaign", "Kampanya planı ~ Campaign plan", "Kime, ne söylenecek, nerede ve ne kadara ~ Who, what to say, where and for how much", `
# Kime sesleniyoruz? ~ Who are we talking to?

> Aklında kalmasını istediğimiz tek cümle ~ The one sentence we want them to remember
# İşler ~ Work
@
# Sonuç ~ Result
= Ölçü ~ Measure | Beklenen ~ Expected | Olan ~ Actual
= Görüntülenme ~ Views | |
= Satış ~ Sales | |`,
    { name: "Yayınlar ~ Placements", fields: { state: "steps", place: "select; Kanal ~ Channel; E-posta ~ Email:blue, Sosyal medya ~ Social:pink, Basın ~ Press:gray, Etkinlik ~ Event:green", out: "date; Yayın günü ~ Goes out", cost: "number; Bütçe ~ Budget; money", owner: "person; Kim ~ Owner" }, views: ["calendar by:out", "board by:state", "table sort:out sum:cost=sum"], rows: [["Duyuru e-postası ~ Launch email", { state: 1, place: 0, out: 5, cost: 0 }], ["Tanıtım videosu ~ Teaser video", { state: 0, place: 1, out: 9, cost: 5000 }]] }],
  ["event", "ticket", "purple", "amber", "etkinlik konferans organizasyon event conference organize", "Etkinlik planı ~ Event plan", "Hazırlık listesi, bütçe ve günün akışı ~ Preparation, budget and the running order", `
= Ad ~ Name | Gün ~ Date | Yer ~ Venue | Beklenen kişi ~ Expected guests
= | | |
# Hazırlık ~ Preparation
@
# Günün akışı ~ Running order
= Saat ~ Time | Ne ~ What | Kim ~ Who
= 09:00 | Kurulum ~ Set-up |
= 10:00 | Kapılar açılır ~ Doors open |
= 10:30 | Açılış ~ Opening |
# Yağmur yağarsa ~ If it rains
`,
    { name: "Hazırlık işleri ~ Preparation tasks", fields: { state: "steps", area: "select; Alan ~ Area; Yer ~ Venue:blue, Yemek ~ Food:orange, Duyuru ~ Promotion:pink, Teknik ~ Technical:gray", due: "date; Son gün ~ Due", cost: "number; Tutar ~ Cost; money", owner: "person; Kim ~ Owner" }, views: ["table group:area sort:due sum:cost=sum", "board by:state", "timeline by:due scale:month"], rows: [["Salonu ayırt ~ Book the venue", { state: 1, area: 0, due: 4, cost: 10000 }], ["Davetiyeyi hazırla ~ Prepare the invitation", { state: 0, area: 2, due: 10 }], ["Ses düzenini dene ~ Test the sound", { state: 0, area: 3, due: 28 }]] }],
  ["timesheet", "clock", "teal", "amber", "saat çalışma süresi serbest ücret timesheet hours billing", "Çalışma saatleri ~ Timesheet", "Hangi işe kaç saat gitti, ne kadar tuttu ~ Hours spent on each job and what they are worth", `
@`,
    { name: "Saatler ~ Hours", fields: { day: "date; Gün ~ Day", job: "select; İş ~ Job; Örnek müşteri ~ Sample client:blue, Kendi işim ~ My own work:green", hours: "number; Saat ~ Hours", rate: "number; Saat ücreti ~ Hourly rate; money", sum: "formula; Tutar ~ Total; {hours} * {rate}; money", billed: "check; Faturalandı ~ Billed" }, views: ["table group:job sort:day sum:hours=sum sum:sum=sum", "chart by:job chart:bar measure:sum of:hours", "calendar by:day"], rows: [["Taslak ~ Draft", { day: -1, job: 0, hours: 3.5, rate: 500 }], ["Düzeltmeler ~ Revisions", { day: 0, job: 0, hours: 1, rate: 500 }]] }],
  ["procedure", "gear", "gray", "blue", "iş talimatı süreç adım prosedür procedure process how-to", "Nasıl yapılır? ~ How we do it", "Bir işi ilk kez yapanın da bitirebileceği tarif ~ Steps clear enough for a first-timer", `
= Sahibi ~ Owner | Son gözden geçirme ~ Last reviewed | Ne kadar sürer ~ Takes
= | |
# Ne zaman yapılır? ~ When to do this

# Gerekenler ~ You will need
- 
# Adımlar ~ Steps
1. 
1. 
1. 
! ⚠️ amber Geri dönüşü olmayan adım: ~ Step that cannot be undone:
# Bittiğini nasıl anlarım? ~ How do I know it worked?
[] 
# Sorun çıkarsa ~ If something goes wrong
+ Belirti ve çözümü ~ Symptom and fix`],
  ["swot", "scales", "orange", "blue", "swot güçlü zayıf fırsat tehdit strateji strengths weaknesses", "Güçlü ve zayıf yanlar ~ Strengths and weaknesses", "İçeriden ve dışarıdan dört bakış ~ Four views from inside and outside", `
{
## 💪 Güçlü yanlar ~ 💪 Strengths
- Başkasından iyi yaptığımız ~ What we do better than others
## 🌱 Fırsatlar ~ 🌱 Opportunities
- Dışarıda değişen ve işimize yarayan ~ A change outside that helps us
;
## 🩹 Zayıf yanlar ~ 🩹 Weaknesses
- Bizi yavaşlatan ~ What slows us down
## ⛈️ Tehditler ~ ⛈️ Threats
- Elimizde olmayan risk ~ A risk we do not control
}
# Buna göre ne yapıyoruz? ~ So what do we do?
[] Güçlü yanı fırsata bağla ~ Match a strength with an opportunity
[] En ağır tehdide hazırlan ~ Prepare for the biggest threat`],
  ["suppliers", "factory", "gray", "orange", "tedarikçi satıcı firma sözleşme supplier vendor contract", "Tedarikçiler ~ Suppliers", "Kimden ne alınıyor, sözleşme ne zaman bitiyor ~ Who supplies what and when contracts end", `
@
# Yenisini seçerken ~ Choosing a new one
[] En az iki teklif al ~ Get at least two quotes
[] Bir müşterisiyle konuş ~ Talk to one of their customers
[] İptal koşulunu oku ~ Read the cancellation terms`,
    { name: "Firmalar ~ Companies", fields: { what: "text; Ne alıyoruz ~ What we buy", mail: "email; E-posta ~ Email", phone: "phone; Telefon ~ Phone", end: "date; Sözleşme bitişi ~ Contract ends", stars: "number; Memnuniyet ~ Satisfaction; stars", cost: "number; Yıllık ~ Per year; money" }, views: ["table sort:end sum:cost=sum", "calendar by:end"], rows: [["Örnek matbaa ~ Sample printer", { what: "Kartvizit, broşür ~ Cards, leaflets", end: 120, stars: 4, cost: 9000 }]] }],
  ["customertalk", "chat", "pink", "teal", "müşteri görüşme araştırma dinleme customer interview research", "Müşteri görüşmesi ~ Customer interview", "Satmadan dinlemek için sorular ~ Questions for listening instead of selling", `
= Kiminle ~ With | Gün ~ Date | Ne iş yapıyor ~ What they do
= | |
! 👂 teal Çok dinle, az konuş. "Yapar mıydın?" yerine "En son ne yaptın?" diye sor. ~ Listen more than you talk. Ask "what did you do last time?" instead of "would you?"
# Sorular ~ Questions
1. Bu işi en son ne zaman yaptın, anlatır mısın? ~ When did you last do this? Tell me about it.
1. En zor yeri neresiydi? ~ What was the hardest part?
1. Çözmek için ne denedin? ~ What have you tried?
1. Neden o işe yaramadı? ~ Why did that not work?
# Kendi sözleriyle ~ In their own words
> 
# Öğrendiklerim ~ What I learned
- 
# Şaşırdığım şey ~ What surprised me
`],
];

const TEAM: Sketch[] = [
  ["oneonone", "people", "blue", "green", "birebir görüşme yönetici çalışan one on one 1:1", "Birebir görüşme ~ One-on-one", "Her görüşme bir satır, konuşulanlar içinde ~ One row per meeting with notes inside", `
{
## Benim konularım ~ My topics
- 
;
## Senin konuların ~ Your topics
- 
}
# Görüşmeler ~ Meetings
@
+ Konu bulamazsan ~ If you run out of topics`,
    { name: "Görüşmeler ~ Meetings", fields: { day: "date; Gün ~ Day", mood: "select; Hava ~ Mood; Güneşli ~ Sunny:amber, Bulutlu ~ Cloudy:gray, Fırtınalı ~ Stormy:purple", promise: "text; Söz ~ Promise", kept: "check; Tutuldu ~ Kept" }, views: ["table sort:day desc:1", "calendar by:day"], rows: [["İlk görüşme ~ First meeting", { day: 1, mood: 0 }, "# Nasılsın? ~ How are you?\n\n# İyi giden ~ Going well\n- \n# Zorlayan ~ Hard right now\n- \n# Bir dahakine kadar ~ Before next time\n[] "]] }],
  ["teamhome", "home", "green", "amber", "ekip ana sayfa wiki bilgi team home hub wiki", "Ekip ana sayfası ~ Team home", "Kim kimdir, neler sürüyor, nerede ne var ~ Who is who, what is going on and where things are", `
! 👋 green Bu ekip ne yapar? Tek cümle: ~ What does this team do? In one sentence:
{
## Bu hafta ~ This week
- 
;
## Sık açılanlar ~ Quick links
- 
}
# Kim kimdir? ~ Who is who?
@
# Alışkanlıklarımız ~ Our habits
- Hangi gün toplanıyoruz? ~ When do we meet?
- Acil olan nereye yazılır? ~ Where do urgent things go?`,
    { name: "Kişiler ~ People", fields: { role: "text; Görevi ~ Role", ask: "text; Bana şunu sor ~ Ask me about", mail: "email; E-posta ~ Email", day: "date; Doğum günü ~ Birthday" }, views: ["gallery", "table", "calendar by:day"], rows: [["Örnek kişi ~ Sample person", { role: "Tasarım ~ Design", ask: "Renkler ~ Colours" }]] }],
  ["roles", "puzzle", "orange", "purple", "sorumluluk görev raci rol kim roles responsibility", "Kim neden sorumlu? ~ Who owns what?", "İşi yapan, onaylayan ve haberi olan ~ Who does it, who approves and who is told", `
Her işin yalnız bir sahibi olsun; iki sahibi olan işin sahibi yoktur. ~ Give each task one owner. With two owners, it has none.
@`,
    { name: "İşler ~ Areas", fields: { owner: "person; Sahibi ~ Owner", helper: "text; Yardım eden ~ Helps", ok: "text; Onaylayan ~ Approves", told: "text; Haberi olan ~ Is told", state: "select; Açık mı ~ Clear?; Net ~ Clear:green, Konuşulmalı ~ To discuss:red" }, views: ["table", "board by:state"], rows: [["Müşteri yanıtları ~ Customer replies", { helper: "Örnek kişi ~ Sample person", state: 0 }], ["Web sitesi ~ Website", { state: 1 }]] }],
  ["leave", "umbrella", "teal", "amber", "izin tatil takvim kim yok leave holiday out of office", "İzin takvimi ~ Time off calendar", "Kim ne zaman yok, işine kim bakıyor ~ Who is away and who covers", `
@`,
    { name: "İzinler ~ Time off", fields: { when: "date; Günler ~ Days", kind: "select; Tür ~ Kind; Yıllık izin ~ Holiday:green, Uzaktan ~ Remote:blue, Diğer ~ Other:gray", cover: "text; Yerine bakan ~ Covered by", state: "status; Durum ~ Status; İstendi ~ Requested:amber, Onaylandı ~ Approved:green!" }, views: ["calendar by:when", "timeline by:when scale:month", "table sort:when"], rows: [["Örnek kişi ~ Sample person", { when: 8, kind: 0, cover: "Başka kişi ~ Another person", state: 1 }]] }],
  ["hiring", "badge", "purple", "blue", "işe alım aday mülakat hiring candidate recruit", "İşe alım ~ Hiring", "Aranan kişi, adaylar ve aynı sorular ~ The role, the candidates and the same questions for all", `
# Kimi arıyoruz? ~ Who are we looking for?
{
## Olmazsa olmaz ~ Must have
- 
;
## Öğrenebilir ~ Can learn
- 
}
# Adaylar ~ Candidates
@
! ⚖️ purple Herkese aynı soruları sor; karşılaştırmak ancak öyle adil olur. ~ Ask everyone the same questions. It is the only fair way to compare.`,
    { name: "Adaylar ~ Candidates", fields: { stage: "status; Aşama ~ Stage; Başvurdu ~ Applied:gray, Görüşme ~ Interview:blue, Deneme işi ~ Trial task:amber, Teklif ~ Offer:green!, Uygun değil ~ No:red!", day: "date; Görüşme ~ Interview", stars: "number; Puan ~ Score; stars", mail: "email; E-posta ~ Email" }, views: ["board by:stage", "table sort:day", "calendar by:day"], rows: [["Örnek aday ~ Sample candidate", { stage: 1, day: "2 11:00", stars: 4 }, "# Sorular ~ Questions\n1. Gurur duyduğun bir işi anlat. ~ Tell me about work you are proud of.\n1. Takıldığında ne yaparsın? ~ What do you do when you are stuck?\n# İzlenim ~ Impression\n"]] }],
  ["agreement", "handshake", "amber", "pink", "çalışma anlaşması kural ekip working agreement norms", "Birlikte çalışma sözü ~ Working agreement", "Ekibin kendi yazdığı birkaç kural ~ A few rules the team writes for itself", `
Az kural koyun, hepsini tutun. ~ Keep the rules few and keep all of them.
# Ne zaman çalışıyoruz? ~ When do we work?
- Hepimizin açık olduğu saatler: ~ Hours when everyone is around:
# Nasıl haberleşiyoruz? ~ How do we communicate?
- Acil: ~ Urgent:
- Bekleyebilir: ~ Can wait:
# Toplantılar ~ Meetings
- Gündemi olmayan toplantı yapılmaz ~ No agenda, no meeting
# Anlaşamadığımızda ~ When we disagree
- 
# Bu sayfaya yeniden bakacağımız gün ~ The day we look at this again
[] `],
  ["ideabox", "idea", "amber", "teal", "fikir kutusu öneri oylama ideas suggestion vote", "Fikir kutusu ~ Idea box", "Herkes yazar, herkes oylar ~ Everyone adds, everyone votes", `
Önce yaz, sonra ele. İlk turda hiçbir fikre "olmaz" denmez. ~ Write first, sort later. No idea gets a "no" in the first round.
@`,
    { name: "Fikirler ~ Ideas", fields: { votes: "number; Oy ~ Votes", effort: "select; Emek ~ Effort; Az ~ Low:green, Orta ~ Medium:amber, Çok ~ High:red", state: "status; Durum ~ Status; Yeni ~ New:gray, Deneniyor ~ Trying:blue, Yapıldı ~ Done:green!, Vazgeçildi ~ Dropped:red!", from: "text; Kimden ~ From" }, views: ["table sort:votes desc:1", "board by:state"], rows: [["Cuma öğleden sonra toplantısız ~ No meetings on Friday afternoons", { votes: 5, effort: 0, state: 1 }], ["Ortak okuma saati ~ A shared reading hour", { votes: 2, effort: 0, state: 0 }]] }],
  ["handover", "toolbox", "gray", "green", "iş devri teslim ayrılış handover transition", "İş devri ~ Handover", "İşi bırakanın yazacağı, alanın arayacağı her şey ~ What the leaver writes and the taker looks for", `
= Bırakan ~ From | Alan ~ To | Devir günü ~ Date
= | |
# Süren işler ~ Ongoing work
@
# Bilmeden olmaz ~ You must know
- 
# Kimlere sorulur? ~ Who to ask
= Konu ~ Topic | Kişi ~ Person
= |
# Son kontrol ~ Final check
[] Hesaplar ve yetkiler devredildi ~ Accounts and access handed over
[] Dosyaların yeri gösterildi ~ File locations shown
[] Bir hafta soru sorulabilecek ~ Available for questions for a week`,
    { name: "Süren işler ~ Ongoing work", fields: { state: "text; Nerede kaldı ~ Where it stands", next: "text; Sıradaki adım ~ Next step", due: "date; Son gün ~ Due", done: "check; Devredildi ~ Handed over" }, views: ["table sort:due"], rows: [["Örnek iş ~ Sample task", { state: "Taslak onayda ~ Draft awaiting approval", next: "Yanıtı bekle ~ Wait for the reply", due: 6 }]] }],
];

export const WORKING = [...sketches("work", WORK), ...sketches("team", TEAM)];
