<p align="center"><img src="logo/mindfern-ikon.png" width="112" alt="Mindfern simgesi"></p>

# Mindfern

Notların kendi bilgisayarında durduğu bir not uygulaması. Hesap ve internet gerekmez.

**Durum:** yapım aşamasında. İç içe sayfalar, simgeler, kapaklar, çöp kutusu, iki ayrı görünüm (Herbaryum ve Gölgelik), açığı ve koyusu olan altı renk takımı, her sayfaya ayrı kâğıt, ağaç ya da liste olan kenar çubuğu, değiştirilebilir kısayollar ve metin editörü (başlık, liste, yapılacak, açılır liste, alıntı, tablo, sütun, vurgu kutusu, formül, renkli kod, eşzamanlı blok, resim, video, ses, dosya, gömme, yer imi, sayfa bağlantıları, sayfada bul), veritabanı (tablo, pano, takvim, liste, galeri, zaman çizelgesi, grafik, form; süzgeç, sıralama, gruplama, ilişki, özet, formül, alt görev, tekrar eden iş, satır şablonu, CSV ve Excel), düğme bloğu, beyaz tahta (not, kutu, ok, kalem, resim, sayfa kartı, hizalama, kendiliğinden dizme, PNG), hesap tablosu (62 işlev, Türkçe ve İngilizce adlar, doldurma, biçimler, sıralama, sekmeler), el yazısı (dört kalem, silgi, kement, cetvel, dört kâğıt), şablonlar (100 hazır, kendi şablonların, dosyayla paylaşma), sunum ve okuma ekranı, çalışma kartları ve sınav, odak sayacı, sekmeler, iki sayfayı yan yana açma, odak kipi, kenar notları, geri bağlantılar, sayfa haritası, ana sayfa (bekleyen işler, yaklaşanlar, günü planlama, haftalık özet), günlük sayfa, hatırlatmalar (uygulama kapalıyken de gelir), günlük özetler, .ics takvimlerine abone olma, sesli not (kayıt, dalga, hız, saniyeye bağlı not) ve internetsiz yazıya çevirme, Claude, Claude Code, ChatGPT/Codex ve başka uygulamalara yerel bağlantı (MCP; izinler, onay kartı, geri alma), bilgisayarda çalışan yapay zekâ asistanı (sohbet, yeniden yazma, asistanla dolan sütun, soru kartları, zamanlı görevler, eklentiler; istenirse Groq ve benzeri dokuz hizmetten biri kendi API anahtarınla), anlamca arama, her yerden açılan ve "yarın 15:00" gibi yazıları anlayan hızlı not, bütün sayfalarda arama, sayfa geçmişi, günlük yedek, Markdown, Notion, Obsidian, Evernote, Word, Excel, PowerPoint, HTML ve CSV dosyalarından not getirme, PDF, Word, PowerPoint, Excel, Markdown, web sayfası ve web sitesi olarak dışa aktarma, yazdırma, iki yönlü Markdown klasörü, ilk açılış ve kısa tanıtım, Türkçe ve İngilizce arayüz (yeniden açmadan değişir), saat ve hafta seçimi, ayarlarda arama, notları başka klasöre taşıma ve uygulama içinden güncelleme çalışıyor.

## Hedeflenenler

- Bloklarla yazılan, iç içe sayfalar
- Veritabanı, beyaz tahta, hesap tablosu ve el yazısı
- Türkçe harfleri tanıyan arama

## Kurma

[Yayın sayfasından](https://github.com/recepaydogdu/mindfern/releases/latest) `.dmg` dosyasını indir, Mindfern'i Uygulamalar klasörüne sürükle. Uygulama Apple'ın ücretli geliştirici üyeliğiyle onaylanmadığı için macOS ilk açılışta durdurur: Sistem Ayarları > Gizlilik ve Güvenlik bölümünde "Yine de Aç"a bas.

## Kaynaktan çalıştırma

macOS 14 veya üstü, Apple Silicon. Node 24, [Rust](https://rustup.rs) ve CMake gerekir.

```sh
npm install
sh scripts/llama.sh  # bir kez: yerel yapay zekâ modelini çalıştıran llama.cpp'yi derler
npm run app        # geliştirme penceresi
npm test           # bütün testler
npm run app:build  # Mindfern.app
```

## Güncellemeler

Mindfern açılışta ve günde bir kez bu deponun yayın sayfasından yalnız son sürümü sorar; Ayarlar > Güncellemeler'den kapatılabilir. İndirme ve kurma ayrı ayrı onay ister, imzası tutmayan dosya kurulmaz. Yeni sürüm hazırlamak için sürüm adı `package.json` ve `src-tauri/Cargo.toml` içinde, yenilikler `src/updates/news.json` içinde yazılır; `npm run release` dosyaları hazırlar ama yayımlamaz. İmza anahtarları repoda durmaz, yerleri `scripts/release.mjs` başında yazar.

## Yapı

| Klasör | İçinde |
|---|---|
| `src/` | Arayüz (React, TypeScript) |
| `src/shell/` | Pencere düzeni, kenar çubuğu, sayfa ağacı |
| `src/editor/` | Metin editörü, menüleri ve notların saklama biçimi |
| `src/actions/` | Menüler ve klavyeye göre uyarlanan kısayollar |
| `src/sheet/` | Hesap tablosu ve formül motoru |
| `src/ink/` | El yazısı: kalemler, silgi, kement, kâğıt |
| `src/templates/` | Hazır şablonlar, galeri, şablon dosyası |
| `src/present/` | Slaytlar ve okuma ekranı |
| `src/study/` | Kart çıkarma, aralıklı tekrar, sınav, odak sayacı |
| `src/home/` | Ana sayfa, hızlı not penceresi, yazıdan tarih anlama |
| `src/reminders/` | Hatırlatmalar, özet bildirimleri, kaçanlar |
| `src/calendar/` | Takvim aboneliği ve .ics okuyucu |
| `src/voice/` | Ses kaydı, oynatıcı, yazıya çevirme |
| `src/assistant/` | Uygulama içi asistan: sohbet, yeniden yazma, modeller, zamanlı görevler |
| `src/plugs/` | Asistanın bağlandığı başka MCP sunucuları |
| `src/mcp/` | Bağlı uygulamalar: izinler, onay kartı, araçlar |
| `src/settings/` | Ayarlar penceresi |
| `src/updates/` | Yeni sürümü sorma, indirme, kurma; sürüm yenilikleri |
| `src/welcome/` | İlk açılış, tanıtım turu, açılış çizimi, filiz |
| `src/ui/` | Ortak parçalar: menü, onay, bildirim, simge seçici |
| `src/commands/` | Bütün değişikliklerin geçtiği komutlar ve geri alma |
| `src/store/` | Bellekteki sayfalar ve kayıt kuyruğu |
| `src/theme/` | İki görünüm, renk takımları, su damlası; bütün renk ve ölçüler `theme.css` içinde, Gölgelik'in farkları `canopy.css` içinde |
| `src/i18n/` | Türkçe ve İngilizce metinler |
| `src-tauri/` | Uygulama çekirdeği (Rust, Tauri 2) |
| `src-tauri/src/store/` | SQLite dosyası, ekler, arama dizini |
| `src-tauri/examples/archive.rs` | Hız ölçümü için uydurma büyük arşiv |
| `tests/` | Testler |
| `licenses/` | Kullanılan parçaların lisansları |

## Lisans

MIT, metni `LICENSE` dosyasında. Kullanılan parçaların lisansları `licenses/` klasöründe ve uygulamanın ayarlarındadır.
