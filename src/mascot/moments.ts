import type { Moment } from "./lines";
import type { Keep, Told } from "./memory";
import type { MascotSettings } from "./settings";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** İki söz arasındaki en kısa ara; her seferinde bu ikisinin arasından seçilir ki saat gibi gelmesin. */
export const GAPS = { seldom: [10 * MINUTE, 15 * MINUTE], often: [3 * MINUTE, 5 * MINUTE] } as const;
/** Uygulama açılır açılmaz konuşmazlar. */
export const FIRST = { seldom: 2 * MINUTE, often: 30 * SECOND } as const;

/** Yaklaşık seksen sözcük: birkaç paragraf. */
export const MUCH = 500;
/** Cümle ortasında düşünmek genelde bundan kısa sürer. */
export const PAUSE = 15 * SECOND;
/** Bir iki sözcük. Beşten azı yazı sayılmaz, bir düzeltmedir. */
export const LITTLE = [5, 60] as const;
export const LITTLE_PAUSE = 45 * SECOND;
/** Söz, yazı durduktan bu kadar sonra artık ona ait gibi gelmez. */
const STALE = 2 * MINUTE;
/** Bu kadar ara verilirse yeni bir yazma sayılır. */
export const FRESH_START = 5 * MINUTE;
export const IDLE = 4 * MINUTE;
/** Bu kadar süre ne fare ne tuş: kişi başında değildir. Uyuklarlar ve her şey durur. */
export const DOZE = 6 * MINUTE;
export const AWAY = 10 * MINUTE;
/** Geri dönen önce ekrana bir baksın. */
const SETTLE = 2 * SECOND;
/** Pencere kapandıktan ya da bir uyarıdan sonra bir süre susarlar. */
export const HUSH = 20 * SECOND;
/** Kıyafet giyince önce görünsünler, sonra konuşsunlar. Araya giren pencere ya da uyarı kalkınca da bu kadar beklenir. */
export const DRESS = SECOND;
/** Gece sözü bu saatler arasında, gecede bir kez söylenir. */
export const NIGHT = [0, 5] as const;

/**
 * Ne zaman konuşulacağına karar verir. Yalnız kaç harf yazıldığını ve araları bilir; yazılanı görmez.
 * Son sözün anı `keep` içinde durur: kenar çubuğu kapanıp açılınca, sayfa yenilenince ya da ikinci sekmede ara baştan başlamaz.
 * Saati dışarıdan alır, kendisi zamanlayıcı kurmaz.
 */
export class Moments {
  private count = 0;
  /** Bu yazmada çok yazıldı; ardından gelen birkaç harfe "bu kadar mı" denmez. */
  private wrote = false;
  private answered = false;
  private lastTyped: number;
  private lastStir: number;
  /** Çizerken, tablo ya da harita düzenlerken. */
  private lastWork = 0;
  /** Bilinen son an. */
  private seen: number;
  private idleTold = false;
  /** Yazmadan geçen süre buradan sayılır; başında olmadığı zaman sayılmaz. */
  private idleFrom: number;
  private leftAt: number | undefined;
  private cameAt: number | undefined;
  private hushed = 0;
  /** Yeni giydikleri kıyafet için söz söyleyecekleri an. */
  private dressAt: number | undefined;
  /** Kişinin son yazdığı ya da çalıştığı an; açılışta yoktur. */
  private busy = Number.NEGATIVE_INFINITY;
  /** Açılınca ya da sıklık değişince bundan önce konuşulmaz. */
  private free: number;

  constructor(
    private settings: Pick<MascotSettings, "talk" | "night">,
    now: number,
    private readonly keep: Keep,
    private readonly random: () => number = Math.random,
  ) {
    this.seen = this.lastTyped = this.lastStir = this.idleFrom = now;
    this.free = now + this.first();
  }

  private first = () => (this.settings.talk === "never" ? 0 : FIRST[this.settings.talk]);
  private last(now: number): Told | undefined {
    const told = this.keep.read();
    if (!told || told.at <= now) return told;
    // Saat geriye alınmış: gelecekte kalan an beklenirse günlerce susarlardı.
    const mended = { ...told, at: now };
    this.keep.write(mended);
    return mended;
  }
  /** Son sözün ardından yeniden konuşulabilecek an. */
  private freeAt(told: Told | undefined) {
    if (this.settings.talk === "never" || !told) return this.free;
    const [least, most] = GAPS[this.settings.talk];
    return Math.max(this.free, told.at + least + (most - least) * told.gap);
  }
  /** Saat geriye alınırsa bekleyen bütün anlar da onunla geri gelir. */
  private sync(now: number) {
    const back = this.seen - now;
    this.seen = now;
    if (back <= 0) return;
    this.lastTyped -= back;
    this.lastStir -= back;
    this.lastWork -= back;
    this.idleFrom -= back;
    this.hushed -= back;
    this.free -= back;
    this.busy -= back;
    if (this.dressAt !== undefined) this.dressAt -= back;
    if (this.leftAt !== undefined) this.leftAt -= back;
    if (this.cameAt !== undefined) this.cameAt -= back;
  }

  /** Ayar değişince bekleme yeni sıklığa göre başlar. */
  set(settings: Pick<MascotSettings, "talk" | "night">, now: number) {
    this.sync(now);
    const changed = settings.talk !== this.settings.talk;
    this.settings = settings;
    if (changed) this.free = now + this.first();
  }

  /** Bir harf yazıldı. Aramaya ya da başlığa yazılan sayılmaz ama o sırada da konuşulmaz. */
  typed(now: number, inPage: boolean) {
    this.sync(now);
    if (now - this.lastTyped >= FRESH_START) {
      this.count = 0;
      this.wrote = false;
    }
    if (inPage) this.count++;
    this.busy = now;
    this.answered = false;
    this.idleTold = false;
    this.lastTyped = this.lastStir = this.idleFrom = now;
  }
  /** Yazmadan çalışıyor: çiziyor, sürüklüyor, tabloda geziyor. O sırada konuşulmaz, dalıp gittiği de sanılmaz. */
  worked(now: number) {
    this.sync(now);
    this.busy = this.lastWork = this.lastStir = this.idleFrom = now;
    this.idleTold = false;
    // Birkaç sözcükten sonra çizmeye geçene "bu kadar mı" denmez.
    if (this.count <= LITTLE[1]) this.answered = true;
  }
  /** Fare oynadı ya da bir tuşa basıldı. */
  stirred(now: number) {
    this.sync(now);
    if (now - this.lastStir >= DOZE) this.idleFrom = now;
    if (now - this.lastStir >= AWAY) this.cameAt = now;
    this.lastStir = now;
  }
  /** Pencere arkaya geçti. */
  left(now: number) {
    this.sync(now);
    this.leftAt ??= now;
  }
  came(now: number) {
    this.sync(now);
    if (this.leftAt !== undefined && now - this.leftAt >= AWAY) this.cameAt = now;
    if (this.leftAt !== undefined) this.idleFrom = now;
    this.leftAt = undefined;
    this.lastStir = now;
  }
  /** Odak sayacı, sunum ya da üstteki pencere kapandı. O sırada ne yaptığı görülmedi; uzakta sayılmaz. */
  resumed(now: number) {
    this.sync(now);
    if (now - this.lastStir >= MINUTE) {
      // Belki hep yazdı: ardından gelen birkaç sözcüğe "bu kadar mı" denmez.
      this.count = 0;
      this.wrote = this.answered = true;
      this.lastTyped = now;
    }
    this.lastStir = this.idleFrom = now;
  }
  /** Şu an espri yeri değil: pencere, uyarı, silme. */
  hush(now: number) {
    this.sync(now);
    this.hushed = now + HUSH;
    if (this.dressAt !== undefined) this.dressAt = Math.max(this.dressAt, now + DRESS);
  }
  /** Alanın kıyafetini ilk kez giydiler; `false`: söylenecek bir şey yok. */
  dress(on: boolean, now: number) {
    this.sync(now);
    this.dressAt = on ? now + DRESS : undefined;
  }
  dozing = (now: number) => now - this.lastStir >= DOZE;

  /** Söylenecek bir şey varsa hangisi olduğu. */
  due(now: number): Moment | undefined {
    this.sync(now);
    if (this.settings.talk === "never" || this.leftAt !== undefined || this.dozing(now)) return undefined;
    // Bir kez söylenir; sıradaki sözün arasını beklemez ama yazanı bölmez.
    if (this.dressAt !== undefined && now >= this.dressAt && now - this.busy >= PAUSE) return "dress";
    if (now < this.free || now < this.hushed) return undefined;
    const quiet = now - this.lastTyped;
    if (quiet < PAUSE || now - this.lastWork < PAUSE) return undefined;
    const last = this.last(now);
    if (now < this.freeAt(last)) return undefined;
    if (this.cameAt !== undefined && now - this.cameAt >= SETTLE && now - this.cameAt < STALE) return "back";
    if (this.settings.night && quiet < STALE && this.count > 0 && isNight(now) && last?.night !== nightOf(now)) return "night";
    if (!this.answered && quiet < STALE) {
      if (this.count >= MUCH) return "much";
      if (!this.wrote && this.count >= LITTLE[0] && this.count <= LITTLE[1] && quiet >= LITTLE_PAUSE) return "little";
    }
    if (now - this.idleFrom >= IDLE && !this.idleTold) return "idle";
    return undefined;
  }

  told(moment: Moment, now: number) {
    this.sync(now);
    const night = moment === "night" ? nightOf(now) : this.last(now)?.night;
    this.keep.write({ at: now, gap: this.random(), ...(night && { night }) });
    this.cameAt = undefined;
    if (moment === "dress") this.dressAt = undefined;
    this.answered = true;
    if (moment === "much") {
      this.wrote = true;
      this.count = 0;
    }
    if (moment === "idle") this.idleTold = true;
  }

  /** Bir sonraki bakışa kadar beklenecek süre. Yazarken her harfte yeniden kurulmaz. */
  wait(now: number): number {
    this.sync(now);
    const next = [this.freeAt(this.last(now)), this.hushed, this.lastTyped + PAUSE, this.lastWork + PAUSE, this.lastTyped + LITTLE_PAUSE, this.idleFrom + IDLE, (this.cameAt ?? 0) + SETTLE, ...(this.dressAt === undefined ? [] : [this.dressAt, this.busy + PAUSE])].filter((at) => at > now);
    return next.length ? Math.max(SECOND, Math.min(...next) - now) : 10 * SECOND;
  }
}

const isNight = (now: number) => {
  const hour = new Date(now).getHours();
  return hour >= NIGHT[0] && hour < NIGHT[1];
};
const nightOf = (now: number) => new Date(now).toDateString();
