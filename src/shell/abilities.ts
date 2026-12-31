import { inApp } from "../sample/tryOut";

/** Girişsiz örnek defter mi? Web sürümünün aynısıdır, yazılanlar yalnız sekmenin belleğinde durur (`src/sample`). */
const SAMPLE = import.meta.env.MODE === "ornek";
/** Tarayıcıda çalışan sürüm mü? `npm run web:build` bu kipte derler. */
export const WEB = import.meta.env.MODE === "web" || SAMPLE;
/** Tarayıcıdaki asıl defter: hesabı ve sunucusu vardır. */
const online = WEB && !SAMPLE;
const desktop = !WEB;
const onWindows = () => /Windows NT/.test(globalThis.navigator?.userAgent ?? "");
/** Windows'a kurulan uygulama mı? Yalnız yazılar ve tuşlar için sorulur. */
export const WINDOWS = desktop && onWindows();
/** Windows'un kalın kaydırma çubuğu yerine incesi mi çizilsin? Uygulamanın pencerelerinde; tarayıcıda karışılmaz. */
export const THIN_SCROLL = (desktop || inApp()) && onWindows();

/*
 * Bu sürümde neyin olduğunu söyleyen tek liste. Olmayan özelliğin düğmesi, menüsü ve ayarı gösterilmez.
 * Başka yerde `WEB` diye sorulmaz (yazıların ve tuşların farkı dışında); yeni bir fark çıkarsa buraya adı eklenir.
 */
export const abilities = {
  // Yalnız bilgisayara kurulan uygulamada:
  /** Yerel menü, pencereyi kapatma, uygulamadan çıkma. */
  window: desktop,
  /** Kendi penceresi: tuşlarını tarayıcı almaz, oradan kapatılabilir. Uygulamanın içindeki örnekte de böyledir. */
  ownWindow: desktop || (SAMPLE && inApp()),
  /** Tarayıcı kendi yakınlaştırır. */
  zoom: desktop,
  quickNote: desktop,
  login: desktop,
  notices: desktop,
  updates: desktop,
  /** Notların klasörü ve klasör aynası. */
  place: desktop,
  /** Bilgisayardaki Claude, ChatGPT gibi uygulamaları bağlama. */
  apps: desktop,
  assistant: desktop,
  /** Anlamına göre arama. */
  meaning: desktop,
  /** .ics takvimlere abonelik. */
  calendars: desktop,
  /** Doğrudan PDF'e yazma; tarayıcıda yazdırma penceresinden yapılır. */
  pdf: desktop,
  /** Kaydedilen dosyayı klasöründe gösterme. */
  reveal: desktop,
  /** Web'deki hesaba Google ile bağlanma. */
  connect: desktop,
  /** Ekli dosyayı kendi uygulamasında açma; tarayıcıda yalnız indirilir. */
  openFiles: desktop,

  // Yalnız web'de:
  /** Her sayfanın tarayıcıda kendi adresi vardır; açık sekmeler tarayıcının sekmesinde saklanır. */
  address: online,
  /** Google ile giriş ve çıkış. */
  account: online,
  /** Uygulamanın içindeki duyuru şeridi (`src/announcements`). */
  announcements: online,
  /** Uygulama kapalıyken de bu cihaza gelen hatırlatma (Web Push). */
  push: online,
  /** Telefonda başka uygulamadan paylaşılan yazıyı alma (`src/share`). */
  share: online,
  /** Birden çok çalışma alanı: menüsü ve aralarında geçiş. */
  spaces: true,
  /** Dar ekranda çekmece, parmakla kullanımda büyük hedefler (`device.ts`, `phone.css`). */
  phone: WEB,

  // Örnek defterde olmayanlar:
  /** Alan ekleme, silme ve adını değiştirme. */
  spacesEdit: !SAMPLE,
  /** Yazılanlar kapatınca da kalır: yedekler, yedekten dönme, açılışta ne geleceği ve çöpün süresi. */
  keeps: !SAMPLE,
  /** Başka sitelerden okuma: gömülü sayfa, yer imi, adresten resim. */
  outside: !SAMPLE,
  /** Yazdırma; uygulamanın içindeki örnek pencerede sistemin yazdırma penceresi açılamaz. */
  print: !(SAMPLE && inApp()),
  /** Sayfanın ve bloğun `mindfern://` bağlantısını kopyalama; örnek kapanınca o adres hiçbir yerde açılmaz. */
  copyLinks: !SAMPLE,
  /** Ayarlar'da örnek deftere giden satır. */
  tryOut: !SAMPLE,

  // Yalnız örnek defterde:
  /** Yazılanların silineceğini söyleyen şerit. */
  sample: SAMPLE,

  // Web'e sonra gelecekler; sunucudaki karşılığı yazılınca açılır:
  voice: desktop,
} satisfies Record<string, boolean>;
