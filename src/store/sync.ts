import type { ErrorKind, Json, Note, Op, Page } from "./types";

/* Web sürümünde tarayıcı ile sunucunun arasında gidip gelenler. */

/**
 * Bir sekmenin tek seferde yazılacak değişiklikleri. İşlemlerde, gönderenin üstüne yazdığı hâl de bulunur:
 * `was` alanların, `base` içeriğin, `live` silinen sayfaların gönderendeki hâlini söyler.
 */
export interface Batch {
  id: string;
  tab: string;
  ops: SentOp[];
}
export type SentOp = Op & { was?: Record<string, Json>; base?: number; live?: string[] };
export interface Sent {
  /** Sekmenin gördüğü son değişikliğin numarası. `null` ise yeni değişiklikler istenmez. */
  since: number | null;
  batches: Batch[];
}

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
}
export interface Received {
  rev: number;
  /** İlk yazılamayana kadar, sırasıyla. */
  results: { id: string; problem?: { kind: ErrorKind; message: string; page?: string } }[];
  /** Bu kayıtla yazılan içerikler ve numaraları. */
  written: [string, number][];
  conflicts: string[];
  news?: Changes;
}

/** Tarayıcıda bekleyen kayıt. */
export interface Parcel extends Batch {
  space: string;
  /** Hazırlanış sırası. */
  at: number;
  /** Her eklemede artar; saklanan kopyanın güncel olduğu bununla anlaşılır. */
  v: number;
  /** Yazılan sayfaların o günkü hâli; sayfa başka yerde kalıcı silinirse bununla geri gelir. */
  pages: Record<string, Page>;
}

/** Ekrana geçecek değişiklikler; sekmenin daha göndermediği yazıları üstünde durur. */
export interface News {
  pages: Page[];
  settings: Record<string, Json>;
  comments: Note[];
  erased: { pages: string[]; comments: string[]; settings: string[] };
  /** İçeriği başka yerde değişen, bu sekmenin okumuş olduğu sayfalar. */
  contents: string[];
}

/** Yazılanların sunucuya gidişi. Mac uygulamasında yoktur: orada kayıt doğrudan diske yazılır. */
export interface Sync {
  subscribe(listener: () => void): () => void;
  /** `waiting`: gönderilemeyen yazılar tarayıcıda bekliyor. `losing`: tarayıcı saklayamadı. `gone`: alan silindi. */
  readonly state: "ok" | "waiting" | "losing" | "gone" | "rejected";
  /** Şimdi gönderir ya da reddedilme uyarısını kapatır. */
  retry(): void;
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
