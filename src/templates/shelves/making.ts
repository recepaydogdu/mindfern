import { type Sketch, sketches } from "../sketch";

const SCHOOL: Sketch[] = [
  ["thesis", "teacher", "purple", "orange", "tez araştırma bitirme danışman thesis dissertation research", "Tez planı ~ Thesis plan", "Bölümler, kaynaklar ve danışman görüşmeleri ~ Chapters, sources and supervisor meetings", `
> Araştırma sorum: ~ My research question:
# Bölümler ~ Chapters
@
# Danışmana soracaklarım ~ Questions for my supervisor
[] 
# Kaynakları yazarken ~ While citing
- Okuduğun gün künyesini yaz, sona bırakma ~ Write the reference the day you read it`,
    { name: "Bölümler ~ Chapters", fields: { state: "status; Durum ~ Status; Başlamadı ~ Not started:gray, Taslak ~ Draft:amber, Danışmanda ~ With supervisor:blue, Bitti ~ Done:green!", now: "number; Yazılan sözcük ~ Words written; grouped", goal: "number; Hedef ~ Target; grouped", part: "formula; Gidişat ~ Progress; round({now} / {goal} * 100); bar", due: "date; Son gün ~ Due" }, views: ["table sort:due sum:now=sum", "board by:state", "timeline by:due scale:month"], rows: [["Giriş ~ Introduction", { state: 1, now: 600, goal: 1500, due: 14 }], ["Yöntem ~ Methods", { state: 0, now: 0, goal: 3000, due: 40 }], ["Bulgular ~ Findings", { state: 0, now: 0, goal: 5000, due: 80 }]] }],
  ["timetable", "alarm", "green", "blue", "ders programı saat haftalık timetable class schedule", "Ders programı ~ Class timetable", "Haftanın dersleri, saatleri ve sınıfları ~ Classes, times and rooms for the week", `
= Saat ~ Time | Pazartesi ~ Mon | Salı ~ Tue | Çarşamba ~ Wed | Perşembe ~ Thu | Cuma ~ Fri
= 09:00 | | | | |
= 10:00 | | | | |
= 11:00 | | | | |
= 13:00 | | | | |
= 14:00 | | | | |
# Dersler ~ Classes
= Ders ~ Class | Öğretmen ~ Teacher | Sınıf ~ Room | Devamsızlık ~ Absences
= | | |`],
  ["vocabulary", "book", "teal", "purple", "kelime dil ezber sözlük vocabulary language words", "Kelime defteri ~ Vocabulary book", "Kelime, anlamı, örnek cümle ve ne kadar biliyorsun ~ Word, meaning, example and how well you know it", `
Kelimeyi cümle içinde öğren; yalnız başına kelime çabuk unutulur. ~ Learn words in a sentence. Alone, they are quickly forgotten.
@`,
    { name: "Kelimeler ~ Words", fields: { means: "text; Anlamı ~ Meaning", example: "text; Örnek ~ Example", level: "status; Biliyor muyum ~ Do I know it; Yeni ~ New:red, Karıştırıyorum ~ Shaky:amber, Biliyorum ~ Known:green!", next: "date; Tekrar ~ Review" }, views: ["table sort:next", "board by:level", "calendar by:next"], rows: [["fern", { means: "eğrelti otu ~ a green plant without flowers", example: "Ferns grow in the shade.", level: 1, next: 1 }]] }],
  ["lab", "flask", "blue", "teal", "deney rapor laboratuvar fen lab experiment report science", "Deney raporu ~ Lab report", "Soru, tahmin, ölçümler ve sonuç ~ Question, guess, measurements and result", `
# Soru ~ Question

# Tahminim ~ My prediction
... olursa ... olur, çünkü ... ~ If ... then ... because ...
{
## Malzemeler ~ Materials
- 
;
## Değişkenler ~ Variables
- Değiştirdiğim: ~ What I change:
- Ölçtüğüm: ~ What I measure:
- Aynı tuttuğum: ~ What stays the same:
}
# Yapılışı ~ Method
1. 
1. 
# Ölçümler ~ Data
= Deneme ~ Trial | 1 | 2 | 3 | Ortalama ~ Average
= | | | |
# Sonuç ~ Conclusion
Tahminim doğru muydu? ~ Was my prediction right?
# Hata nereden gelmiş olabilir? ~ Where could the error come from?
- `],
  ["essay", "feather", "orange", "purple", "kompozisyon yazı deneme makale essay writing outline", "Yazı planı ~ Essay outline", "Ana düşünce, üç dayanak ve kapanış ~ Main idea, three supports and an ending", `
> Ana düşüncem, tek cümle: ~ My main idea in one sentence:
# Giriş ~ Opening
- Okuyanı içeri alan ilk cümle ~ A first sentence that pulls the reader in
# Birinci dayanak ~ First point
- Örnek ya da kanıt ~ Example or evidence
# İkinci dayanak ~ Second point
- Örnek ya da kanıt ~ Example or evidence
# Karşı görüş ~ The other side
- Katılmayan biri ne derdi? Yanıtım ne? ~ What would someone who disagrees say, and what is my answer?
# Kapanış ~ Ending
- 
# Teslimden önce ~ Before handing in
[] Yüksek sesle okudum ~ I read it out loud
[] Kaynakları yazdım ~ I listed the sources
[] Bir gün bekletip yeniden baktım ~ I looked again after a day`],
  ["article", "newspaper", "gray", "purple", "makale okuma notu kaynak özet article paper reading note", "Makale notları ~ Article notes", "Okuduğun her kaynak, özeti ve künyesiyle ~ Every source with a summary and its reference", `
@`,
    { name: "Kaynaklar ~ Sources", fields: { author: "text; Yazar ~ Author", year: "number; Yıl ~ Year", topic: "multi; Konu ~ Topic; Yöntem ~ Method:blue, Kuram ~ Theory:purple, Örnek ~ Case:green", link: "url; Adres ~ Link", state: "status; Durum ~ Status; Okunacak ~ To read:gray, Okundu ~ Read:green!", use: "number; İşe yarar mı ~ Useful?; stars" }, views: ["table sort:state", "gallery", "board by:state"], rows: [["Örnek makale ~ Sample article", { author: "A. Yazar ~ A. Author", year: 2024, topic: [0], state: 1, use: 4 }, "# Ne diyor? ~ What does it say?\n\n# Nasıl biliyor? ~ How does it know?\n\n# Benim işime nerede yarar? ~ Where can I use it?\n\n# Alıntı ~ Quote\n> "]] }],
  ["groupwork", "people", "pink", "blue", "grup ödevi takım öğrenci group project students", "Grup ödevi ~ Group project", "İş bölümü, buluşmalar ve tek teslim listesi ~ Who does what, meetings and one hand-in list", `
= Ders ~ Class | Konu ~ Topic | Teslim ~ Due
= | |
# İş bölümü ~ Who does what
@
# Buluşmalar ~ Meetings
- Gün, yer, konuşulacak ~ Day, place, topic
# Teslimden önce ~ Before we hand in
[] Herkes bütün ödevi okudu ~ Everyone read the whole thing
[] Adlar ve kaynaklar yazıldı ~ Names and sources are there`,
    { name: "İşler ~ Tasks", fields: { who: "text; Kim ~ Who", state: "steps", due: "date; Son gün ~ Due" }, views: ["board by:state", "table group:who sort:due"], rows: [["Araştırma ~ Research", { who: "Ada", state: 1, due: 3 }], ["Sunum dosyası ~ Slides", { who: "Can", state: 0, due: 8 }], ["Prova ~ Rehearsal", { who: "Hepimiz ~ All of us", state: 0, due: 10 }]] }],
  ["language", "globe", "blue", "orange", "dil öğrenme konuşma pratik language learning speaking", "Dil öğrenme planı ~ Language learning plan", "Dinle, konuş, oku, yaz: haftaya yay ~ Listen, speak, read, write through the week", `
! 🗣️ blue Üç ay sonra bu dilde ne yapabilmek istiyorum? ~ What do I want to do in this language in three months?
@
# Bu haftanın beş kalıbı ~ Five phrases this week
1. 
1. 
1. 
1. 
1. 
# Kendime ses kaydı ~ A recording for myself
Her ay aynı konuyu anlat, eskisiyle karşılaştır. ~ Talk about the same topic each month and compare.`,
    { name: "Çalışmalar ~ Sessions", fields: { day: "date; Gün ~ Day", skill: "select; Beceri ~ Skill; Dinleme ~ Listening:blue, Konuşma ~ Speaking:red, Okuma ~ Reading:green, Yazma ~ Writing:purple", min: "number; Dakika ~ Minutes", done: "check; Yaptım ~ Done" }, views: ["table sort:day sum:min=sum", "calendar by:day", "chart by:skill chart:ring measure:sum of:min"], rows: [["Bir şarkının sözleri ~ Lyrics of a song", { day: 0, skill: 0, min: 15 }], ["Beş dakika kendi kendine konuş ~ Talk to yourself for five minutes", { day: 1, skill: 1, min: 5 }]] }],
  ["talk", "megaphone", "red", "blue", "sunum konuşma prova slayt presentation talk slides", "Sunum hazırlığı ~ Presentation prep", "Ne söyleyeceksin, neyi göstereceksin ~ What to say and what to show", `
> Salondan çıkarken akılda kalacak tek şey: ~ The one thing they should leave with:
= Bölüm ~ Part | Söyleyeceğim ~ I say | Göstereceğim ~ I show | Süre ~ Time
= Açılış ~ Opening | | | 1
= Asıl konu ~ Main part | | | 6
= Kapanış ~ Closing | | | 1
# Sorabilecekleri ~ They might ask
+ Soru ve kısa yanıtım ~ A question and my short answer
# Prova ~ Rehearsal
[] Yüksek sesle bir kez ~ Once out loud
[] Süre tutarak bir kez ~ Once with a timer
[] Birinin önünde bir kez ~ Once in front of someone`],
  ["formulas", "calculator", "amber", "blue", "formül özet kâğıdı matematik fizik formula sheet cheat", "Formül kâğıdı ~ Formula sheet", "Formüller, ne zaman kullanılır ve sık yapılan hata ~ Formulas, when to use them and common mistakes", `
Kendi elinle yazdığın özet, hazır olandan çok daha iyi öğretir. ~ A sheet you write yourself teaches far more than a ready-made one.
@`,
    { name: "Formüller ~ Formulas", fields: { formula: "text; Formül ~ Formula", when: "text; Ne zaman ~ When to use", trap: "text; Tuzak ~ Common mistake", topic: "select; Konu ~ Topic; Alan ~ Area:green, Hız ~ Speed:blue, Oran ~ Ratio:orange" }, views: ["table group:topic", "gallery"], rows: [["Üçgenin alanı ~ Area of a triangle", { formula: "taban × yükseklik ÷ 2 ~ base × height ÷ 2", when: "Yükseklik biliniyorsa ~ When the height is known", trap: "İkiye bölmeyi unutmak ~ Forgetting to halve", topic: 0 }], ["Hız ~ Speed", { formula: "yol ÷ zaman ~ distance ÷ time", when: "Hız değişmiyorsa ~ When speed is constant", trap: "Birimleri karıştırmak ~ Mixing units", topic: 1 }]] }],
];

const CREATIVE: Sketch[] = [
  ["podcast", "mic", "purple", "red", "podcast bölüm kayıt konuk episode recording guest", "Podcast planı ~ Podcast planner", "Bölümler, konuklar ve kayıt listesi ~ Episodes, guests and a recording checklist", `
@
# Kayıttan önce ~ Before recording
[] Telefonlar sessizde ~ Phones on silent
[] Bir dakikalık deneme kaydı ~ One-minute test recording
[] Konuğa su ~ Water for the guest`,
    { name: "Bölümler ~ Episodes", fields: { no: "number; No", state: "status; Aşama ~ Stage; Fikir ~ Idea:gray, Kayıt ~ Recording:red, Kurgu ~ Editing:amber, Yayında ~ Published:green!", guest: "text; Konuk ~ Guest", rec: "date; Kayıt ~ Recording", out: "date; Yayın ~ Release" }, views: ["board by:state", "calendar by:out", "table sort:no desc:1"], rows: [["Neden başladık? ~ Why we started", { no: 1, state: 2, rec: -3, out: 4 }, "# Açılış cümlesi ~ Opening line\n\n# Sorular ~ Questions\n1. \n1. \n# Kesilecek yerler ~ Cuts\n- "], ["Örnek konukla sohbet ~ Talk with a guest", { no: 2, state: 0, guest: "Örnek konuk ~ Sample guest", rec: "9 14:00" }]] }],
  ["script", "camera", "red", "amber", "senaryo video çekim plan script shot list youtube", "Video senaryosu ~ Video script", "Solda söylenen, sağda görünen ~ What is said on the left, what is seen on the right", `
! 🎬 red İzleyen ilk on saniyede neden kalsın? ~ Why should they stay after ten seconds?
= Söylenen ~ Said | Görünen ~ Seen | Süre ~ Time
= Giriş ~ Hook | | 0:10
= Sorun ~ Problem | | 0:30
= Çözüm ~ Solution | | 2:00
= Kapanış ~ Ending | | 0:15
# Çekim listesi ~ Shot list
[] Geniş plan ~ Wide shot
[] Yakın plan eller ~ Close-up of hands
[] Beş saniye sessiz oda sesi ~ Five seconds of room tone
# Başlık denemeleri ~ Title ideas
- 
- `],
  ["newsletter", "mail", "blue", "pink", "bülten e-posta abone newsletter email subscriber", "Bülten sayısı ~ Newsletter issue", "Bir sayının iskeleti ve yayın listesi ~ The skeleton of an issue and past ones", `
# Konu satırı ~ Subject line
- 
- 
# Kısa selam ~ A short hello

# Ana yazı ~ Main story

# Üç güzel şey ~ Three good things
1. 
1. 
1. 
> Okurdan gelen bir söz ~ A line from a reader
# Göndermeden önce ~ Before sending
[] Bağlantılara tek tek bastım ~ I clicked every link
[] Kendime deneme gönderdim ~ I sent myself a test
# Sayılar ~ Issues
@`,
    { name: "Sayılar ~ Issues", fields: { out: "date; Gönderim ~ Sent on", state: "steps", open: "number; Açılma % ~ Open rate %", good: "text; Ne tuttu ~ What worked" }, views: ["table sort:out desc:1", "calendar by:out"], rows: [["Sayı 1 ~ Issue 1", { out: 7, state: 1 }]] }],
  ["shoot", "camera", "gray", "amber", "fotoğraf çekim mekân ışık photo shoot location light", "Fotoğraf çekimi ~ Photo shoot", "Yer, ışık, kareler ve çanta ~ Location, light, shots and the bag", `
= Gün ~ Date | Yer ~ Location | Güneşin batışı ~ Sunset | Hava ~ Weather
= | | |
# İstediğim kareler ~ Shots I want
[] Uzaktan, yerin havası ~ From afar, the feel of the place
[] Yüz, yumuşak ışık ~ Face in soft light
[] Küçük bir ayrıntı ~ A small detail
{
## Çanta ~ Bag
[] Dolu pil ~ Charged battery
[] Boş kart ~ Empty card
[] Bez ~ Cloth
;
## Sonra ~ After
[] İki yere yedekle ~ Back up in two places
[] En iyi onu seç ~ Pick the best ten
[] Kişilere gönder ~ Send to the people
}`],
  ["portfolio", "diamond", "teal", "purple", "portfolyo iş örneği çalışma portfolio work showcase", "İşlerim ~ Portfolio", "Her iş için sorun, payın ve sonuç ~ The problem, your part and the result of each work", `
# Ben kimim? ~ Who am I?
Ne yapıyorum, kimler için, neyi farklı yapıyorum: ~ What I do, for whom and what I do differently:
# Çalışmalar ~ Work
@
# Ulaşmak için ~ Get in touch
- `,
    { name: "Çalışmalar ~ Projects", fields: { year: "number; Yıl ~ Year", kind: "multi; Tür ~ Kind; Tasarım ~ Design:pink, Yazı ~ Writing:amber, Fotoğraf ~ Photo:teal", mine: "text; Benim payım ~ My part", link: "url; Adres ~ Link", show: "check; Göster ~ Show" }, views: ["gallery", "table sort:year desc:1"], rows: [["Örnek çalışma ~ Sample project", { year: 2026, kind: [0], mine: "Baştan sona ~ Start to finish", show: true }, "# Sorun ~ The problem\n\n# Ne yaptım? ~ What I did\n\n# Sonuç ~ The result\n"]] }],
  ["inspiration", "palette", "pink", "amber", "ilham defteri renk esin moodboard inspiration colour", "İlham defteri ~ Inspiration notebook", "Gördüğün, duyduğun, sakladığın her şey ~ Everything you saw, heard and kept", `
Neden durup baktığını yaz; resmin kendisi kadar değerlidir. ~ Write why you stopped to look. It is worth as much as the picture.
@`,
    { name: "Topladıklarım ~ Collection", fields: { kind: "select; Ne ~ What; Renk ~ Colour:pink, Biçim ~ Shape:blue, Söz ~ Words:amber, Ses ~ Sound:purple, Doku ~ Texture:green", why: "text; Neden ~ Why", from: "url; Nereden ~ Source", day: "date; Gün ~ Day" }, views: ["gallery", "board by:kind", "table sort:day desc:1"], rows: [["Yağmurdan sonra kaldırım ~ Pavement after rain", { kind: 4, why: "Işık ikiye bölünmüş ~ The light was split in two", day: -1 }], ["Eski bir tabela ~ An old sign", { kind: 0, why: "Solmuş yeşil ~ Faded green", day: -4 }]] }],
  ["song", "guitar", "orange", "red", "şarkı söz beste akor müzik song lyrics chords", "Şarkı defteri ~ Songwriting page", "Sözler, akorlar ve yarım kalan parçalar ~ Lyrics, chords and unfinished bits", `
= Ton ~ Key | Tempo | Duygu ~ Feeling
= | |
{
## Kıta ~ Verse

;
## Nakarat ~ Chorus

;
## Köprü ~ Bridge

}
# Akorlar ~ Chords
- 
# Aklıma gelen sözler ~ Stray lines
> 
# Yarım kalanlar ~ Leftovers
+ Başka şarkıya saklananlar ~ Saved for another song`],
  ["craft", "scissors", "amber", "teal", "el işi örgü dikiş ahşap craft knitting sewing wood", "El işi projeleri ~ Craft projects", "Malzeme, ölçü ve ne kadar sürdüğü ~ Materials, sizes and how long it took", `
@
# Elimdeki malzemeler ~ My stash
= Malzeme ~ Material | Ne kadar ~ How much | Nerede ~ Where
= | |`,
    { name: "Projeler ~ Projects", fields: { state: "status; Durum ~ Status; İstiyorum ~ Wish:gray, Elimde ~ On the table:amber, Bitti ~ Finished:green!", kind: "select; Tür ~ Kind; Örgü ~ Knitting:pink, Dikiş ~ Sewing:blue, Ahşap ~ Wood:orange, Kâğıt ~ Paper:green", whom: "text; Kime ~ For", hours: "number; Saat ~ Hours", link: "url; Tarif ~ Pattern" }, views: ["board by:state", "gallery", "table sum:hours=sum"], rows: [["Atkı ~ Scarf", { state: 1, kind: 0, hours: 6 }, "# Ölçü ~ Size\n\n# Bir dahaki sefere ~ Next time\n- "], ["Kuş evi ~ Birdhouse", { state: 0, kind: 2 }]] }],
  ["blogpost", "pencil", "green", "purple", "blog yazısı makale yayın blog post article draft", "Blog yazısı ~ Blog post", "Taslaktan yayına bir yazının yolu ~ From a rough draft to a published post", `
= Kime yazıyorum ~ Reader | Ne kazanacak ~ What they get
= |
# Başlık denemeleri ~ Title ideas
1. 
1. 
1. 
# Taslak ~ Draft
## Giriş ~ Intro

## Asıl anlatmak istediğim ~ The main point

## Ne yapsın? ~ What to do next

# Yayımlamadan önce ~ Before publishing
[] Her cümle gerekli mi? ~ Is every sentence needed?
[] Resimlerin açıklaması var ~ Images have descriptions
[] Adları ve sayıları denetledim ~ I checked names and numbers`],
  ["brief", "brush", "blue", "pink", "tasarım brief istek logo design request", "Tasarım isteği ~ Design brief", "Tasarımcıya vermeden önce doldurulacak sayfa ~ The page to fill in before calling a designer", `
# Ne gerekiyor? ~ What is needed?

# Kim görecek? ~ Who will see it?

# Bittiğinde ne değişecek? ~ What should change once it is done?

{
## Beğendiklerim ~ I like
- Örnek ve nedeni ~ Example and why
;
## Beğenmediklerim ~ I do not like
- Örnek ve nedeni ~ Example and why
}
# Teknik ~ Technical
= Ölçü ~ Size | Nerede kullanılacak ~ Where used | Dosya türü ~ File type
= | |
# Tarihler ~ Dates
[] İlk taslak ~ First draft
[] Geri bildirim ~ Feedback
[] Son teslim ~ Final delivery`],
];

const SOFTWARE: Sketch[] = [
  ["sprint", "bolt", "amber", "blue", "sprint iki hafta çevik kanban agile board", "Sprint panosu ~ Sprint board", "İki haftanın hedefi ve işleri ~ The goal and the work of two weeks", `
> Bu sprintin tek hedefi: ~ The one goal of this sprint:
@
{
## Riskler ~ Risks
- 
;
## Sonraya kalan ~ Not this time
- 
}`,
    { name: "İşler ~ Stories", fields: { state: "status; Durum ~ Status; Hazır ~ Ready:gray, Yapılıyor ~ In progress:blue, İncelemede ~ In review:purple, Bitti ~ Done:green!", points: "number; Puan ~ Points", kind: "select; Tür ~ Kind; Özellik ~ Feature:green, Hata ~ Bug:red, Bakım ~ Chore:gray", who: "person; Kim ~ Who" }, views: ["board by:state sum:points=sum", "table group:kind sum:points=sum"], rows: [["Arama sonuçlarını hızlandır ~ Speed up search results", { state: 1, points: 5, kind: 0 }], ["Boş ekran yazısı ~ Empty state text", { state: 0, points: 1, kind: 0 }], ["Eski kütüphaneyi yenile ~ Update an old library", { state: 0, points: 3, kind: 2 }]] }],
  ["changes", "flag", "green", "purple", "sürüm notu yenilik değişiklik release notes changelog", "Sürüm notları ~ Release notes", "Kullanıcının diliyle neyin değiştiği ~ What changed, in the user's words", `
! ✨ green Bu sürüm kullanıcı için neyi kolaylaştırıyor? ~ What does this version make easier for people?
# Yeni ~ New
- 
# Daha iyi ~ Improved
- 
# Düzeltildi ~ Fixed
- 
# Bilinen sorunlar ~ Known issues
- 
# Sürümler ~ Versions
@`,
    { name: "Sürümler ~ Versions", fields: { day: "date; Gün ~ Day", kind: "select; Tür ~ Kind; Büyük ~ Major:red, Küçük ~ Minor:blue, Düzeltme ~ Patch:gray", sum: "text; Özet ~ Summary" }, views: ["table sort:day desc:1", "calendar by:day"], rows: [["1.0", { day: 0, kind: 0, sum: "İlk sürüm ~ First release" }]] }],
  ["apidoc", "plug", "blue", "gray", "api belge uç nokta endpoint documentation", "API belgesi ~ API reference", "Uç noktalar, örnek istek ve hata kodları ~ Endpoints, sample requests and error codes", `
= Kök adres ~ Base URL | Kimlik doğrulama ~ Authentication | Sınır ~ Rate limit
= | |
# Uç noktalar ~ Endpoints
@
# Hata kodları ~ Error codes
= Kod ~ Code | Anlamı ~ Meaning | Ne yapmalı ~ What to do
= 400 | Eksik ya da yanlış alan ~ Missing or wrong field | İsteği düzelt ~ Fix the request
= 401 | Anahtar geçersiz ~ Invalid key | Anahtarı yenile ~ Renew the key
= 429 | Çok sık istek ~ Too many requests | Bekleyip yeniden dene ~ Wait and retry`,
    { name: "Uç noktalar ~ Endpoints", fields: { method: "select; Yöntem ~ Method; GET:green, POST:blue, PATCH:amber, DELETE:red", does: "text; Ne yapar ~ What it does", auth: "check; Anahtar ister ~ Needs a key", old: "check; Kaldırılacak ~ Deprecated" }, views: ["table group:method"], rows: [["/notes", { method: 0, does: "Notları listeler ~ Lists notes", auth: true }, "# İstek ~ Request\n\n# Yanıt ~ Response\n"], ["/notes/{id}", { method: 3, does: "Bir notu siler ~ Deletes a note", auth: true }]] }],
  ["incident", "alarm", "red", "gray", "arıza rehberi nöbet acil runbook on-call incident", "Arıza rehberi ~ Runbook", "Gece üçte bile okunabilecek kısa adımlar ~ Short steps you can follow at three in the morning", `
! 🚨 red Önce sakin ol: kullanıcı ne görüyor? ~ Stay calm first: what are users seeing?
# Belirti ~ Symptom

# İlk beş dakika ~ First five minutes
1. Ekibe haber ver ~ Tell the team
1. Son değişikliğe bak ~ Look at the latest change
1. Geri alınabiliyorsa geri al ~ Roll back if you can
# Nereye bakılır? ~ Where to look
= Ne ~ What | Adres ~ Address | Normali ~ Normal value
= | |
# Çözüm ~ Fix
1. 
# Kime haber verilir? ~ Who to call
= Kişi ~ Person | Telefon ~ Phone | Ne zaman ~ When
= | |`],
  ["postmortem", "search", "gray", "red", "arıza sonrası kök neden postmortem root cause", "Arıza sonrası değerlendirme ~ Postmortem", "Suçlu aramadan: ne oldu, neden, bir daha nasıl olmaz ~ No blame: what happened, why and how to prevent it", `
= Başladı ~ Started | Fark edildi ~ Noticed | Çözüldü ~ Resolved | Etkilenen ~ Affected
= | | |
# Ne oldu? ~ What happened?

# Dakika dakika ~ Timeline
= Saat ~ Time | Olay ~ Event
= |
# Neden? ~ Why?
1. Neden oldu? ~ Why did it happen?
1. Peki o neden? ~ And why was that?
1. Peki o neden? ~ And why was that?
{
## İyi giden ~ Went well
- 
;
## Şansımıza ~ We got lucky
- 
;
## Zorlayan ~ Was hard
- 
}
# Bir daha olmasın diye ~ So it does not happen again
[] İş, sahibi ve günü ~ Task, owner and date`],
  ["roadmap", "map", "purple", "green", "yol haritası ürün plan çeyrek roadmap product", "Ürün yol haritası ~ Product roadmap", "Şimdi, sırada, sonra ~ Now, next, later", `
> Bu yıl ürünün gideceği yer: ~ Where the product is heading this year:
@
# Yapmayacaklarımız ~ What we will not do
- `,
    { name: "Başlıklar ~ Themes", fields: { when: "status; Ne zaman ~ When; Şimdi ~ Now:green, Sırada ~ Next:blue, Sonra ~ Later:gray, Çıktı ~ Shipped:teal!", why: "text; Hangi derde ~ Solves", worth: "number; Etki ~ Impact; stars", days: "date; Aralık ~ Dates" }, views: ["board by:when", "timeline by:days scale:month", "table sort:worth desc:1"], rows: [["Çevrimdışı çalışma ~ Offline mode", { when: 0, why: "Yolda kullanamıyorlar ~ They cannot use it on the road", worth: 5, days: 10 }], ["Paylaşma ~ Sharing", { when: 1, worth: 4, days: 45 }], ["Eklentiler ~ Plugins", { when: 2, worth: 3 }]] }],
  ["stories", "person", "teal", "orange", "kullanıcı hikâyesi istek kabul user story acceptance", "Kullanıcı hikâyeleri ~ User stories", "Kim, ne istiyor, neden; bittiği nasıl anlaşılır ~ Who wants what and why, and when it is done", `
! 👤 teal ... olarak ... yapmak istiyorum, çünkü ... ~ As a ... I want to ... so that ...
@`,
    { name: "Hikâyeler ~ Stories", fields: { who: "text; Kim ~ Who", state: "steps", weight: "select; Önem ~ Priority; Olmalı ~ Must:red, Olsa iyi ~ Should:amber, Belki ~ Could:gray", size: "select; Boyut ~ Size; S:green, M:amber, L:red" }, views: ["board by:state", "table group:weight"], rows: [["Notumu yanlışlıkla silince geri almak istiyorum ~ I want to get back a note I deleted by mistake", { who: "Aceleci kullanıcı ~ A hurried user", state: 0, weight: 0, size: 1 }, "# Bitti sayılması için ~ Done when\n[] Silince geri alma düğmesi çıkıyor ~ An undo button appears after deleting\n[] Çöpten de geri gelebiliyor ~ It can come back from the trash"]] }],
  ["testplan", "check", "blue", "green", "test planı kalite senaryo qa test plan cases", "Test planı ~ Test plan", "Ne denendi, ne çıktı, ne kaldı ~ What was tried, what happened and what is left", `
= Sürüm ~ Version | Cihazlar ~ Devices | Bitiş ~ Deadline
= | |
@
# Unutulan yerler ~ Often forgotten
[] İnternet yokken ~ With no internet
[] Çok uzun bir adla ~ With a very long name
[] Hiç veri yokken ~ With no data at all
[] Yalnız klavyeyle ~ With only the keyboard`,
    { name: "Denemeler ~ Test cases", fields: { result: "status; Sonuç ~ Result; Denenmedi ~ Not run:gray, Kaldı ~ Failed:red, Geçti ~ Passed:green!", area: "select; Alan ~ Area; Giriş ~ Sign in:blue, Kayıt ~ Saving:purple, Arama ~ Search:amber", expect: "text; Beklenen ~ Expected", note: "text; Olan ~ Actual" }, views: ["table group:area", "board by:result", "chart by:result chart:ring"], rows: [["Yanlış parola ~ Wrong password", { result: 2, area: 0, expect: "Açık bir hata yazısı ~ A clear error message" }], ["Pencereyi kapatıp aç ~ Close and reopen the window", { result: 0, area: 1, expect: "Yazı yerinde ~ The text is still there" }]] }],
  ["snippets", "computer", "gray", "teal", "kod parçası komut kısayol snippet command terminal", "Kod parçaları ~ Code snippets", "Hep yeniden aradığın komutlar ~ The commands you keep looking up", `
@`,
    { name: "Parçalar ~ Snippets", fields: { lang: "select; Dil ~ Language; Shell:gray, SQL:blue, JavaScript:amber, Python:green", does: "text; Ne yapar ~ What it does", code: "text; Kod ~ Code", from: "url; Kaynak ~ Source" }, views: ["table group:lang", "gallery"], rows: [["Büyük dosyaları bul ~ Find large files", { lang: 0, does: "100 MB üstünü listeler ~ Lists files over 100 MB", code: "find . -size +100M" }], ["Son komutu geri al ~ Undo the last commit", { lang: 0, does: "Değişiklikler kalır ~ Keeps the changes", code: "git reset --soft HEAD~1" }]] }],
  ["launch", "rocket", "orange", "purple", "yayın listesi çıkış lansman launch checklist release", "Yayın günü listesi ~ Launch checklist", "Çıkmadan önce, çıkarken ve ertesi gün ~ Before, during and the day after", `
{
## Bir hafta önce ~ A week before
[] Yedek alındı ve geri yüklemesi denendi ~ Backup made and restore tested
[] Yardım sayfası hazır ~ Help page is ready
[] Gizlilik yazısı güncel ~ Privacy text is up to date
;
## O gün ~ On the day
[] Son deneme geçti ~ Final test passed
[] Geri dönüş adımı belli ~ Way back is known
[] Duyuru gönderildi ~ Announcement sent
;
## Ertesi gün ~ The day after
[] Hata kayıtlarına bak ~ Check the error logs
[] Gelen iletileri yanıtla ~ Answer the messages
[] Ekibe teşekkür et ~ Thank the team
}
# Vazgeçme koşulu ~ When we stop
Şu olursa yayını erteliyoruz: ~ We postpone if:`],
];

export const MAKING = [...sketches("school", SCHOOL), ...sketches("creative", CREATIVE), ...sketches("software", SOFTWARE)];
