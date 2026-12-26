/** Tarayıcıda çalışan sürüm mü? `npm run web:build` bu kipte derler. */
export const WEB = import.meta.env.MODE === "web";
const desktop = !WEB;

/**
 * Yazmaya ara verilince ne kadar beklenir, hiç durulmazsa en geç ne zaman kaydedilir.
 * Web'de her kayıt sunucunun günlük satır hakkından yer; bu yüzden daha seyrektir.
 */
export const SAVING = WEB ? { delay: 3000, limit: 20_000 } : { delay: 450, limit: 5000 };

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

  // Web'e sonra gelecekler; sunucudaki karşılığı yazılınca açılır:
  search: desktop,
  history: desktop,
  notes: desktop,
  /** Sayfaların arasındaki bağlantılar ve harita. */
  links: desktop,
  /** Bütün sayfaların içinden toplananlar: bekleyen yapılacaklar ve sayfa başları. */
  digest: desktop,
  spaces: desktop,
  /** Resim, video, ses ve başka dosyaları saklama. */
  files: desktop,
  voice: desktop,
  /** Yer imi: sitenin başlığını ve resmini okuma. */
  sites: desktop,
  /** Günlük yedek ve yedekten dönme. */
  backups: desktop,
  import: desktop,
} satisfies Record<string, boolean>;
