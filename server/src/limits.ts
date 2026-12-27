import type { Sql } from "./sql";

/*
 * Kullanım sınırları. Ücretsiz Cloudflare hakkı bütün hesaplar için ortaktır ve her gün 00.00'da (UTC) yenilenir:
 * 100.000 Worker isteği, 100.000 Durable Object isteği, 100.000 yazılan ve 5 milyon okunan satır. Satır hakkı biterse
 * nesneler hiç açılmaz, yani kimse notunu okuyamaz; bu yüzden biraz altında, okuma daha sürerken durulur.
 * https://developers.cloudflare.com/durable-objects/platform/pricing/
 */

const DAY = 24 * 60 * 60 * 1000;
export const dayOf = (now: number) => Math.floor(now / DAY);
/** Hakkın yenileneceği an. */
export const nextDay = (now: number) => (dayOf(now) + 1) * DAY;

export const COUNTED = ["rows", "reads", "asks"] as const;
export type Counted = (typeof COUNTED)[number];
export type Counts = Record<Counted, number>;
interface Limit {
  /** Bir hesabın günlük hakkı. */
  own: number;
  /** Bütün hesapların toplamı bunu geçince hesap başına hak `few`e iner; az kullanan yazmayı sürdürür. */
  busy: number;
  few: number;
  /** Toplam bunu geçince herkes için durur. */
  all: number;
  /** Her kullanım tek tek yazılsaydı saymak hakkın kendisini yerdi. Büyük adımlarla, kullanım kadar olasılıkla yazılır. */
  step: number;
}
export const LIMITS: Record<Counted, Limit> = {
  // Bir kayıt yaklaşık 4 satır yazar: 20.000 satır, 8 saniyede bir kayıtla 11 saat aralıksız yazmaktır.
  rows: { own: 20_000, busy: 60_000, few: 3000, all: 90_000, step: 100 },
  reads: { own: 1_000_000, busy: 3_000_000, few: 250_000, all: 4_500_000, step: 5000 },
  // Her istek iki nesneye uğrar (hesap ve defter): 45.000 istek, 90.000 nesne isteğidir. Nesnelerin kendi aralarındaki istekler yarım sayılır.
  asks: { own: 8000, busy: 30_000, few: 2000, all: 45_000, step: 50 },
};
/**
 * Kimse beklemeden yapılan işler, not okuyup yazmaya kalan hakkı yemesin diye önce durur: yedek, toplam `busy`ye ya da
 * hesap kendi hakkının yarısına gelince; bildirim, toplam `busy` ile `all`ın ortasına gelince.
 */
export type Spare = "backup" | "push";
/** Bir hesabın günde okutabildiği dış site; yer imi iki istek yapabilir (sayfa ve resmi). */
export const OUTSIDE_A_DAY = 200;
/** R2'de ayda 1 milyon yazma ücretsizdir, sonrası ücretlidir: 31 günde en çok 620.000. */
export const UPLOADS = { own: 500, all: 20_000 };
/** Ücretsiz saklama yeri bütün defterler için 5 GB'tır. */
export const NOTES = { own: 50 * 1024 * 1024, all: 4.5 * 1024 * 1024 * 1024 };
/** `again`: hesabını silen kişinin aynı gün yeniden açabileceği; yoksa her silişte günlük hakkı yenilenirdi. */
export const ACCOUNTS = { most: 200, aDay: 25, again: 3 };
/** Yeri dolmuş alanda küçük düzeltmeler bir süre daha yazılır; silme de arama dizinini önce biraz büyütebilir. */
export const SLACK = { grow: 64 * 1024, most: 5 * 1024 * 1024 };
/** Silinmiş ve geri getirilebilir alanlar dahil. */
export const MOST_SPACES = 20;
/**
 * Defter büyümeden önce yerini hesaptan ayırır; aynı anda gelen kayıtlar sınırı birlikte aşamaz. `more`: her seferinde
 * sormasın diye fazladan ayrılan. `idle`: bundan çoğu boş kalırsa geri verilir.
 */
export const LEASE = { more: 256 * 1024, idle: 768 * 1024 };
/** Bir kaydın defteri en çok ne kadar büyüteceği: yazı içerikte, arama metninde ve arama dizininde de durur (ölçülen en çok 3,7 kat). */
export const GROWTH = { times: 4, edge: 64 * 1024 };

/** Olasılıkla yuvarlar: uzun vadede toplam doğru çıkar, sayaç uyuyan nesnenin belleğinde kaybolmaz. */
export const chance = (amount: number, step: number, random = Math.random) => (Math.floor(amount / step) + Number(random() < (amount % step) / step)) * step;

/**
 * İstek önce hesaba sorulur, yazdığı sonra sayılır; aynı anda gelen yüzlerce istek arada sınırı aşabilirdi. Bu yüzden bir
 * defter bundan fazlasını, hesaptan önceden ayırmadan yazmaz ve okumaz.
 */
export const BURST = { rows: 500, reads: 100_000 };
/** Bir adımın yaklaşık yazdığı satır; yer ayırırken kullanılır, sonra gerçek sayı geçer. */
export const ROWS_PER_STEP = 5;

/** Durdurulan ne: yalnız yazma mı, her şey mi? */
export interface Stop {
  what: "write" | "all" | "outside";
  /** `dayLimit`: hesabın hakkı bitti. `dayFull`: sunucunun bütün hakkı bitti ya da bitmek üzere. */
  kind: "dayLimit" | "dayFull";
  until: number;
}
/** Deftere söylenen yer: bu alanın bilinen büyüklüğü ve en çok ne olabileceği. */
export interface Room {
  here: number;
  most: number;
}

interface Used {
  day: number;
  mine: Counts & { outside: number };
  all: Counts;
  /** Alanların büyüklüğü; günle sıfırlanmaz. */
  sizes: Record<string, number>;
  allSize: number;
}
const none = (): Counts => ({ rows: 0, reads: 0, asks: 0 });

/** Hesabın sayacı. Hesap nesnesinde durur, çünkü her istek oturum için zaten oraya sorulur. */
export class Meter {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private read(): Used {
    const [row] = this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'used'").length ? this.sql.run("SELECT value FROM used") : [];
    const old = row && (JSON.parse(row.value as string) as Used);
    const day = dayOf(this.now());
    return old?.day === day ? old : { day, mine: { ...none(), outside: 0 }, all: none(), sizes: old?.sizes ?? {}, allSize: old?.allSize ?? 0 };
  }
  private write(used: Used) {
    this.sql.run("CREATE TABLE IF NOT EXISTS used (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)");
    this.sql.run("INSERT OR REPLACE INTO used VALUES (1, ?)", JSON.stringify(used));
  }

  /** `outside`: dışarıdaki bir site okunacak; onun sınırı, yazma hakkı bitmiş olsa da ayrıca işler. */
  stop(outside = false): Stop | undefined {
    const stop = this.used();
    if (!outside || stop?.what === "all") return stop;
    return this.read().mine.outside >= OUTSIDE_A_DAY ? { what: "outside", kind: "dayLimit", until: nextDay(this.now()) } : stop;
  }
  private used(): Stop | undefined {
    const { mine, all } = this.read();
    const until = nextDay(this.now());
    for (const each of ["asks", "reads", "rows"] as const) {
      const limit = LIMITS[each];
      const kind = mine[each] >= limit.own ? "dayLimit" : all[each] >= limit.all || (all[each] >= limit.busy && mine[each] >= limit.few) ? "dayFull" : undefined;
      if (kind) return { what: each === "rows" ? "write" : "all", kind, until };
    }
    return undefined;
  }
  /** Bugün bu iş için hak kaldı mı? */
  canSpare(what: Spare): boolean {
    const { mine, all } = this.read();
    return COUNTED.every((each) => {
      const { own, busy, all: most } = LIMITS[each];
      return what === "backup" ? all[each] < busy && mine[each] < own / 2 : all[each] < (busy + most) / 2 && mine[each] < own;
    });
  }
  /** Bu kadarı daha bugünkü hakka sığmıyorsa nedeni. */
  short(counts: Partial<Counts>): "dayLimit" | "dayFull" | undefined {
    const { mine, all } = this.read();
    for (const each of COUNTED) {
      const [more, limit] = [counts[each] ?? 0, LIMITS[each]];
      if (!more) continue;
      if (mine[each] + more > limit.own) return "dayLimit";
      if (all[each] + more > limit.all || (all[each] >= limit.busy && mine[each] + more > limit.few)) return "dayFull";
    }
    return undefined;
  }
  room(space: string): Room {
    const { sizes, allSize } = this.read();
    const total = this.total(sizes);
    const here = sizes[space] ?? 0;
    return { here, most: Math.min(Math.max(0, NOTES.own - (total - here)), allSize >= NOTES.all ? here : Number.POSITIVE_INFINITY) };
  }
  /** Alana en çok `want` büyüklüğe kadar yer ayırır; ayrılanı verir. Hemen yazılır: aynı anda soran öbür alan aynı yeri alamaz. */
  lease(space: string, want: number): number {
    const { here, most } = this.room(space);
    const given = Math.max(here, Math.min(want, most));
    if (given !== here) {
      const used = this.read();
      used.sizes[space] = given;
      this.write(used);
    }
    return given;
  }
  private total = (sizes: Record<string, number>) => Object.values(sizes).reduce((sum, size) => sum + size, 0);

  outside() {
    const used = this.read();
    used.mine.outside++;
    this.write(used);
  }
  /** Alan yeni büyüklüğüne ulaşınca hesabın toplamı. */
  sizeWith = (space: string, bytes: number) => this.total({ ...this.read().sizes, [space]: bytes });
  /** Kullanılanı ekler. `all`, bunlar da içinde olmak üzere bütün hesapların toplamıdır; sorulamadıysa bilinenin üstüne eklenir. */
  add(counts: Partial<Counts>, size?: { space: string; bytes: number }, all?: { counts: Counts; size: number }) {
    const used = this.read();
    for (const each of COUNTED) {
      used.mine[each] += counts[each] ?? 0;
      used.all[each] = all ? all.counts[each] : used.all[each] + (counts[each] ?? 0);
    }
    if (all) used.allSize = all.size;
    if (size?.bytes) used.sizes[size.space] = size.bytes;
    else if (size) delete used.sizes[size.space];
    this.write(used);
  }
  learn(all: Counts, allSize: number) {
    this.write({ ...this.read(), all, allSize });
  }
}
