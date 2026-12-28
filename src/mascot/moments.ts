import type { Moment } from "./lines";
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
/** Gece sözü bu saatler arasında, gecede bir kez söylenir. */
export const NIGHT = [0, 5] as const;

/**
 * Ne zaman konuşulacağına karar verir. Yalnız kaç harf yazıldığını ve araları bilir; yazılanı görmez, hiçbir şey saklamaz.
 * Saati dışarıdan alır, kendisi zamanlayıcı kurmaz.
 */
export class Moments {
  private count = 0;
  /** Bu yazmada çok yazıldı; ardından gelen birkaç harfe "bu kadar mı" denmez. */
  private wrote = false;
  private answered = false;
  private lastTyped: number;
  private lastStir: number;
  private idleTold = false;
  /** Yazmadan geçen süre buradan sayılır; başında olmadığı zaman sayılmaz. */
  private idleFrom: number;
  private leftAt: number | undefined;
  private cameAt: number | undefined;
  private nightTold: string | undefined;
  private hushed = 0;
  private free: number;

  constructor(
    private settings: Pick<MascotSettings, "talk" | "night">,
    now: number,
    private readonly random: () => number = Math.random,
  ) {
    this.lastTyped = this.lastStir = this.idleFrom = now;
    this.free = now + this.first();
  }

  private first = () => (this.settings.talk === "never" ? 0 : FIRST[this.settings.talk]);
  private gap() {
    if (this.settings.talk === "never") return 0;
    const [least, most] = GAPS[this.settings.talk];
    return least + (most - least) * this.random();
  }

  /** Ayar değişince bekleme yeni sıklığa göre başlar. */
  set(settings: Pick<MascotSettings, "talk" | "night">, now: number) {
    const changed = settings.talk !== this.settings.talk;
    this.settings = settings;
    if (changed) this.free = now + this.first();
  }

  /** Bir harf yazıldı. Aramaya ya da başlığa yazılan sayılmaz ama o sırada da konuşulmaz. */
  typed(now: number, inPage: boolean) {
    if (now - this.lastTyped >= FRESH_START) {
      this.count = 0;
      this.wrote = false;
    }
    if (inPage) this.count++;
    this.answered = false;
    this.idleTold = false;
    this.lastTyped = this.lastStir = this.idleFrom = now;
  }
  /** Fare oynadı ya da bir tuşa basıldı. */
  stirred(now: number) {
    if (now - this.lastStir >= DOZE) this.idleFrom = now;
    if (now - this.lastStir >= AWAY) this.cameAt = now;
    this.lastStir = now;
  }
  /** Pencere arkaya geçti. */
  left(now: number) {
    this.leftAt ??= now;
  }
  came(now: number) {
    if (this.leftAt !== undefined && now - this.leftAt >= AWAY) this.cameAt = now;
    if (this.leftAt !== undefined) this.idleFrom = now;
    this.leftAt = undefined;
    this.lastStir = now;
  }
  /** Şu an espri yeri değil: pencere, uyarı, silme. */
  hush(now: number) {
    this.hushed = now + HUSH;
  }
  dozing = (now: number) => now - this.lastStir >= DOZE;

  /** Söylenecek bir şey varsa hangisi olduğu. */
  due(now: number): Moment | undefined {
    if (this.settings.talk === "never" || this.leftAt !== undefined || now < this.free || now < this.hushed || this.dozing(now)) return undefined;
    const quiet = now - this.lastTyped;
    if (quiet < PAUSE) return undefined;
    if (this.cameAt !== undefined && now - this.cameAt >= SETTLE && now - this.cameAt < STALE) return "back";
    if (this.settings.night && quiet < STALE && this.count > 0 && isNight(now) && this.nightTold !== nightOf(now)) return "night";
    if (!this.answered && quiet < STALE) {
      if (this.count >= MUCH) return "much";
      if (!this.wrote && this.count >= LITTLE[0] && this.count <= LITTLE[1] && quiet >= LITTLE_PAUSE) return "little";
    }
    if (now - this.idleFrom >= IDLE && !this.idleTold) return "idle";
    return undefined;
  }

  told(moment: Moment, now: number) {
    this.free = now + this.gap();
    this.cameAt = undefined;
    this.answered = true;
    if (moment === "much") {
      this.wrote = true;
      this.count = 0;
    }
    if (moment === "idle") this.idleTold = true;
    if (moment === "night") this.nightTold = nightOf(now);
  }

  /** Bir sonraki bakışa kadar beklenecek süre. Yazarken her harfte yeniden kurulmaz. */
  wait(now: number): number {
    const next = [this.free, this.hushed, this.lastTyped + PAUSE, this.lastTyped + LITTLE_PAUSE, this.idleFrom + IDLE, (this.cameAt ?? 0) + SETTLE].filter((at) => at > now);
    return next.length ? Math.max(SECOND, Math.min(...next) - now) : 10 * SECOND;
  }
}

const isNight = (now: number) => {
  const hour = new Date(now).getHours();
  return hour >= NIGHT[0] && hour < NIGHT[1];
};
const nightOf = (now: number) => new Date(now).toDateString();
