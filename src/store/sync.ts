import type { ErrorKind, Json, Note, Op, Page, Task } from "./types";

/* Web sürümünde tarayıcı ile sunucunun arasında gidip gelenler. */

/**
 * Bir sekmenin tek seferde yazılacak değişiklikleri. İşlemlerde, gönderenin üstüne yazdığı hâl de bulunur:
 * `was` alanların, `base` içeriğin, `live` silinen sayfaların gönderendeki hâlini söyler.
 * `seen`, silinenin gönderence bilinen son numarasıdır: sonrasında başka sekmenin yazdığı silinmez.
 * `born`, `base`i veren defterdir; yalnız Mac'in kendi içinde geçer.
 * `fresh`'i yalnız Mac uygulaması gönderir: gönderenin sunucuda olduğunu bilmediği kayıttır.
 */
export interface Batch {
  id: string;
  tab: string;
  ops: SentOp[];
  /** Bu kaydın yerini aldığı, yazılamayıp bölünen ya da sayfasıyla yeniden hazırlanan kayıtlar. Onların geç ulaşan isteği yazılsa yenisinin üstüne binerdi. */
  instead?: string[];
}
export const MOST_INSTEAD = 10;
/** Sunucunun bir istekte aldığı en çok adım. Yazanlar en çok 1000 gönderir; tek bir sayfada bundan çok bağlantı ve iş olabilir. */
export const MOST_STEPS = 4000;
/** İşlemlerin kaç ayrı kayda dokunabileceği: silmede her kimlik, içerikte her bağlantı ve iş de sayılır. Boş kayıt da bir adımdır. */
export function stepsOf(ops: unknown): number {
  if (!Array.isArray(ops)) return 1;
  const size = (list: unknown) => (Array.isArray(list) ? list.length : 0);
  return ops.reduce<number>((sum, op) => sum + 1 + (op?.op === "erase" ? size(op.ids) : op?.op === "content" ? size(op.links) + size(op.tasks) : 0), 1);
}
export type SentOp = Op & { was?: Record<string, Json>; base?: number; live?: string[]; fresh?: true; seen?: number; born?: string };
export interface Sent {
  /** Sekmenin gördüğü son değişikliğin numarası. `null` ise yeni değişiklikler istenmez. */
  since: number | null;
  batches: Batch[];
  /** Üstüne yazılan hâller yanıtta da istenir; Mac kendi geçmişine de koyar. */
  keep?: boolean;
  /** Gönderenin tanıdığı defter. Verilmişse başka ya da geriye dönmüş bir deftere hiçbir şey yazılmaz. */
  born?: string;
}

/**
 * Mac ile web arasında gidip gelen ayarlar. Listede olmayan, yarın eklenen ayar da gitmez: komut, izin ve adres
 * taşıyanlar (`plugs`, `access`, `assistant`, `routines`, `calendars`…) hiçbir yönde geçmez. `src-tauri/src/cloud/tables.rs` ile aynı liste.
 */
export const SYNCED_SETTINGS: ReadonlySet<string> = new Set(["homes", "dailyParent", "pageTemplate", "dailyTemplate", "study", "trashDays", "spaceKind", "spaceLook"]);

/** Sekmenin görmediği değişiklikler. */
export interface Changes {
  from: number;
  rev: number;
  pages: Page[];
  settings: Record<string, Json>;
  comments: Note[];
  /** İçeriği değişen sayfa, numarası ve yazan sekme. */
  contents: [string, number, string][];
  /** Kalıcı silinenlerin tablosu ve kimliği. */
  erased: [string, string][];
  /** Eski hâli geçmişe konan sayfalar. */
  conflicts: string[];
  /** Yalnız Mac'e: arada üstüne yazılan hâller. Ezilen, Mac'in kendi yazısı olabilir; eski sürüm bunu okumaz. */
  kept?: Kept[];
  /** Defterin kendi kimliği: silinip aynı adla yeniden kurulan defter bununla ayırt edilir. */
  born?: string;
}
/** Çakışmada geçmişe giren hâl; içerik yazı olarak gider. */
export interface Kept {
  page: string;
  title: string;
  content: string;
  created_at: number;
}
/** Birkaç sayfanın içeriği ve ondan çıkarılmış olanlar. */
export interface Contents {
  /** İçerik yazı olarak gider: birinin okunamaması öbürlerini durdurmaz. */
  pages: { page: string; content: string; text: string; links: string[]; tasks: Task[]; rev: number }[];
  /** Bu yanıta sığmayanlar; yeniden istenir. */
  left: string[];
  /** İçeriği olmayanlar. */
  none: string[];
}
export interface Received {
  rev: number;
  /** İlk yazılamayana kadar, sırasıyla. */
  results: { id: string; problem?: { kind: ErrorKind; message: string; page?: string } }[];
  /** Bu kayıtla yazılan içerikler ve numaraları. */
  written: [string, number][];
  conflicts: string[];
  news?: Changes;
  /** Yazılanlarda geçen ama sunucuda olmayan dosyalar; tarayıcıda kopyası varsa yeniden gönderilir. */
  lacking?: string[];
  /** `keep` istenince: üstüne yazılan hâller, defterin kimliği ve yazılan satır sayısı. */
  kept?: Kept[];
  born?: string;
  rows?: number;
}

/** Tarayıcıda bekleyen kayıt. */
export interface Parcel extends Batch {
  /** Yazan hesap. Aynı tarayıcıda başka hesap açılırsa kayıt ona gönderilmez, sahibini bekler. */
  who?: string;
  space: string;
  /** Hazırlanış sırası. */
  at: number;
  /** Başka kaydın yerini aldıysa onun sırası içindeki yeri; arkasındakilerin önünde kalır. */
  part?: string;
  /** Her eklemede artar; saklanan kopyanın güncel olduğu bununla anlaşılır. */
  v: number;
  /** Aynı tarayıcıdaki başka bir sekmenin de yazdığı, eski hâli bu kayıtla geçmişe giren sayfalar. */
  clash?: string[];
  /** Yazılan sayfaların o günkü hâli; sayfa başka yerde kalıcı silinirse bununla geri gelir. */
  pages: Record<string, Page>;
}

/** Bekleyenlerin gönderilme sırası. */
export const inOrder = (a: Parcel, b: Parcel) => a.at - b.at || ((a.part ?? "") < (b.part ?? "") ? -1 : Number((a.part ?? "") > (b.part ?? "")));

/** Ekrana geçecek değişiklikler; sekmenin daha göndermediği yazıları üstünde durur. */
export interface News {
  pages: Page[];
  settings: Record<string, Json>;
  comments: Note[];
  erased: { pages: string[]; comments: string[]; settings: string[] };
  /** İçeriği başka yerde değişen, bu sekmenin okumuş olduğu sayfalar. */
  contents: string[];
  /** Kenar notlarının hepsi verilen sayfalar; burada olmayanı silinmiştir. */
  threads?: string[];
}

/** Günlük hak: `dayLimit` bu hesabın, `dayFull` bütün hesapların ortak hakkı. Bu ana kadar sunucuya gidilmez. */
export interface Limit {
  kind: "dayLimit" | "dayFull";
  until: number;
  /** Yalnız dosya yüklemenin hakkı dolmuş. */
  files?: boolean;
}
/** Hata günlük hakkın dolmasıysa ne zaman yenileneceği. */
export function limitOf(error: unknown): Limit | undefined {
  const { kind, until } = (error ?? {}) as Record<string, unknown>;
  return (kind === "dayLimit" || kind === "dayFull") && typeof until === "number" ? { kind, until } : undefined;
}
/** Bekleyenler hakkın yenilendiği anda hep birden yüklenmesin diye biraz dağıtılır. */
export const waitFor = ({ until }: Limit, now: number) => Math.max(0, until - now) + 1000 + Math.random() * 5 * 60_000;

/** Yazılanların sunucuya gidişi. Mac uygulamasında kayıt doğrudan diske yazılır, göndermeyi Rust yapar (`cloud.ts`). */
export interface Sync {
  subscribe(listener: () => void): () => void;
  /** `waiting`: gönderilemeyen yazılar tarayıcıda bekliyor. `losing`: tarayıcı saklayamadı. `gone`: alan silindi. `signedOut`: oturum kapandı ya da başka hesap açıldı. `files…`: eklenen dosya daha yüklenmedi ya da sunucu almadı. `limited`: günlük hak doldu (`limit`). `notesFull`: notlara ayrılan yer doldu. `offline`: bağlantı yok (`away`); yazılanlar tarayıcıda bekler. */
  readonly state: "ok" | "waiting" | "losing" | "gone" | "signedOut" | "rejected" | "uploading" | "filesWaiting" | "filesFull" | "filesRefused" | "limited" | "notesFull" | "offline";
  /** Hak dolduysa hangisi ve ne zaman yenileneceği. */
  readonly limit?: Limit;
  /** Bağlantı yoksa ekrandaki notların sunucuyla son aynı olduğu an. */
  readonly away?: number;
  /** Şimdi gönderir ya da reddedilme ve bağlantı uyarısını kapatır. */
  retry(): void;
  /** Web'de: bekleyenleri şimdi gönderir, görülmemiş değişiklikleri alıp ekrana işler. Sunucuya ulaşılamazsa hata verir. */
  round?(): Promise<void>;
  /** Mac'te: gelenler ekrana daha işleniyor. */
  readonly taking?: boolean;
  /** Başka yerden gelen değişiklikleri ekrandaki notlara bağlar. */
  follow(notes: Followed): () => void;
  /** Sunucudaki yeni içerik; bu sekmede yazılan varsa verilmez. */
  fresh(page: string): Promise<{ content: Json } | undefined>;
  /** Bellekten bırakılan içerik; bir daha haber istenmez. */
  forget(page: string): void;
}
export interface Followed {
  /** Yazılıp daha sıraya girmemişleri sıraya sokar. */
  drain(): Promise<unknown>;
  take(news: News): void;
  /** `clash`: üstüne yazılan hâli geçmişe girenler. `revived`: başka yerde silinip bu yazıyla geri gelenler. */
  tell(what: "clash" | "revived", pages: string[]): void;
}
