/** Tarayıcıda çalışan sürüm mü? `npm run web:build` bu kipte derler. */
export const WEB = import.meta.env.MODE === "web";
const desktop = !WEB;
/** Windows'a kurulan uygulama mı? Yalnız yazılar ve tuşlar için sorulur. */
export const WINDOWS = desktop && /Windows NT/.test(globalThis.navigator?.userAgent ?? "");

/*
 * Bu sürümde neyin olduğunu söyleyen tek liste. Olmayan özelliğin düğmesi, menüsü ve ayarı gösterilmez.
 * Başka yerde `WEB` diye sorulmaz (yazıların ve tuşların farkı dışında); yeni bir fark çıkarsa buraya adı eklenir.
 */
export const abilities = {
  // Yalnız bilgisayara kurulan uygulamada:
  /** Yerel menü, pencereyi kapatma, uygulamadan çıkma. */
  window: desktop,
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
  address: WEB,
  /** Google ile giriş ve çıkış. */
  account: WEB,
  /** Uygulamanın içindeki duyuru şeridi (`src/announcements`). */
  announcements: WEB,
  /** Uygulama kapalıyken de bu cihaza gelen hatırlatma (Web Push). */
  push: WEB,
  /** Telefonda başka uygulamadan paylaşılan yazıyı alma (`src/share`). */
  share: WEB,
  /** Dar ekranda çekmece, parmakla kullanımda büyük hedefler (`device.ts`, `phone.css`). */
  phone: WEB,

  // Web'e sonra gelecekler; sunucudaki karşılığı yazılınca açılır:
  voice: desktop,
} satisfies Record<string, boolean>;
