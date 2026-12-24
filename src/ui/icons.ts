import * as P from "@phosphor-icons/react";

/** Sayfa simgeleri: ad, bileşen ve iki dilde arama sözcükleri. */
export const PAGE_ICONS: Record<string, [P.Icon, string]> = {
  file: [P.FileText, "sayfa belge not page document note"],
  notebook: [P.Notebook, "defter notebook"],
  book: [P.BookOpen, "kitap okuma book reading"],
  books: [P.Books, "kitaplar kitaplık books library"],
  school: [P.GraduationCap, "okul ders eğitim mezuniyet school course education"],
  pencil: [P.PencilSimple, "kalem yazı pencil writing"],
  briefcase: [P.Briefcase, "iş çanta work briefcase"],
  building: [P.Buildings, "bina şirket ofis building company office"],
  calendar: [P.CalendarBlank, "takvim plan tarih calendar date"],
  check: [P.CheckSquare, "yapılacak onay görev todo check task"],
  list: [P.ListBullets, "liste madde list"],
  table: [P.Table, "tablo veritabanı table database"],
  chart: [P.ChartBar, "grafik rapor chart report"],
  wallet: [P.Wallet, "cüzdan bütçe para wallet budget money"],
  cart: [P.ShoppingCart, "alışveriş sepet market shopping cart"],
  gift: [P.Gift, "hediye doğum günü gift birthday"],
  heart: [P.Heart, "kalp sevgi sağlık heart love health"],
  star: [P.Star, "yıldız favori star favorite"],
  flag: [P.Flag, "bayrak hedef flag goal"],
  bookmark: [P.BookmarkSimple, "yer imi bookmark"],
  tag: [P.Tag, "etiket tag label"],
  idea: [P.Lightbulb, "fikir ampul idea light"],
  rocket: [P.Rocket, "roket proje başlangıç rocket project launch"],
  target: [P.Target, "hedef amaç target goal"],
  trophy: [P.Trophy, "kupa ödül başarı trophy award"],
  person: [P.User, "kişi kullanıcı person user"],
  people: [P.Users, "kişiler ekip toplantı people team meeting"],
  chat: [P.ChatCircle, "sohbet mesaj konuşma chat message"],
  mail: [P.Envelope, "posta mektup mail letter"],
  phone: [P.Phone, "telefon arama phone call"],
  film: [P.FilmSlate, "film video çekim movie"],
  camera: [P.Camera, "kamera fotoğraf camera photo"],
  image: [P.Image, "resim görsel image picture"],
  music: [P.MusicNote, "müzik şarkı music song"],
  mic: [P.Microphone, "mikrofon ses kayıt microphone voice"],
  game: [P.GameController, "oyun game"],
  code: [P.Code, "kod yazılım code software"],
  computer: [P.Laptop, "bilgisayar computer laptop"],
  globe: [P.Globe, "dünya web internet dil globe world language"],
  pin: [P.MapPin, "konum yer adres location place address"],
  map: [P.MapTrifold, "harita gezi map trip"],
  plane: [P.Airplane, "uçak seyahat tatil plane travel holiday"],
  car: [P.Car, "araba araç car vehicle"],
  bike: [P.Bicycle, "bisiklet bicycle"],
  home: [P.House, "ev home house"],
  bed: [P.Bed, "yatak uyku otel bed sleep hotel"],
  food: [P.ForkKnife, "yemek restoran food restaurant"],
  coffee: [P.Coffee, "kahve çay coffee tea"],
  recipe: [P.CookingPot, "tarif mutfak recipe kitchen"],
  sport: [P.Barbell, "spor antrenman sport workout gym"],
  medicine: [P.FirstAid, "sağlık ilaç doktor health medicine doctor"],
  plant: [P.Plant, "bitki fidan plant"],
  leaf: [P.Leaf, "yaprak doğa eğrelti leaf nature fern"],
  tree: [P.Tree, "ağaç orman tree forest"],
  flower: [P.Flower, "çiçek flower"],
  sun: [P.Sun, "güneş yaz sun summer"],
  moon: [P.Moon, "ay gece moon night"],
  cloud: [P.Cloud, "bulut hava cloud weather"],
  drop: [P.Drop, "damla su drop water"],
  fire: [P.Fire, "ateş fire"],
  bolt: [P.Lightning, "şimşek enerji hız lightning energy"],
  paw: [P.PawPrint, "pati hayvan kedi köpek paw pet cat dog"],
  smile: [P.Smiley, "gülümseme ruh hâli smile mood"],
  compass: [P.Compass, "pusula rehber compass guide"],
  key: [P.Key, "anahtar key"],
  lock: [P.Lock, "kilit gizli lock private"],
  tools: [P.Wrench, "tamir alet repair tool wrench"],
  gear: [P.Gear, "ayar çark settings gear"],
  brush: [P.PaintBrush, "boya resim tasarım paint design"],
  palette: [P.Palette, "palet renk sanat palette color art"],
  archive: [P.Archive, "arşiv kutu archive box"],
  folder: [P.Folder, "klasör folder"],
  clock: [P.Clock, "saat zaman clock time"],
  bell: [P.Bell, "zil hatırlatma bell reminder"],
  question: [P.Question, "soru question"],
  info: [P.Info, "bilgi info"],
};

export const TAG_COLORS = ["gray", "red", "orange", "amber", "green", "teal", "blue", "purple", "pink"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export interface PageIconValue {
  name: string;
  color: TagColor;
}

/** Tanınmayan simge düz sayfa olarak gösterilir. */
export function readIcon(value: unknown): PageIconValue {
  const icon = (typeof value === "object" && value ? value : {}) as Partial<PageIconValue>;
  return {
    name: icon.name && Object.hasOwn(PAGE_ICONS, icon.name) ? icon.name : "file",
    color: TAG_COLORS.find((color) => color === icon.color) ?? "gray",
  };
}
