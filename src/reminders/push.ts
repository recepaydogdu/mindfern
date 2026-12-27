import { useEffect, useState, useSyncExternalStore } from "react";

/*
 * Bu cihaza bildirim (Web Push). Sunucu hatırlatmayı tarayıcının bildirim hizmetine şifreli bırakır; uygulama kapalıyken de
 * gelir ve `server/sw.js` gösterir. İzin yalnız kişi düğmeye basınca istenir.
 */

/**
 * `install`: iPhone ve iPad bildirime yalnız ana ekrana eklenmiş uygulamada izin verir. `denied`: kişi izni reddetmiş.
 * `closed`: sunucuda bildirim kapalı.
 */
export type PushState = "on" | "off" | "denied" | "install" | "unsupported" | "closed";
export interface PushInfo {
  state: PushState;
  /** Kilit ekranında işin adı görünsün mü? */
  names: boolean;
}
type Answer = { key: string | null; on: boolean; names: boolean };
type Ask = <T>(work: string, body?: object) => Promise<T>;

/** Bu tarayıcıda bildirimi kimin, neyle açtığı. Notlardan bir şey yoktur. */
interface Kept {
  who: string;
  names: boolean;
  /** Sunucuya son söylenen: adres, dil ve saat dilimi. */
  told: string;
  at: number;
}
const KEPT = "mindfern-push";
/** Sunucu, değişen bir şey olmasa da bu kadarda bir yeniden söylenir; orada düşmüş bir kayıt böyle yerine gelir. */
const TELL_EVERY = 24 * 60 * 60 * 1000;
/** Service worker bu sürede hazır olmazsa bu tarayıcıda yok sayılır. */
const PATIENCE = 5000;

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** Tarayıcının kendisine bakılarak anlaşılan durum; olabiliyorsa `undefined`. */
export function blockedBy(): PushState | undefined {
  const able = "serviceWorker" in navigator && "PushManager" in globalThis && "Notification" in globalThis;
  if (isApple() && !isInstalled()) return "install";
  if (!able) return "unsupported";
  return Notification.permission === "denied" ? "denied" : undefined;
}

const bytesOf = (key: string) => Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
const textOf = (bytes: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(bytes ?? new ArrayBuffer(0)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const placeNow = () => ({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: document.documentElement.lang === "tr" ? "tr" : "en" });

export class Push {
  private info: PushInfo | undefined;
  private key: string | null | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly ask: Ask,
    private readonly who: () => string | undefined,
  ) {}

  subscribe = (run: () => void) => {
    this.listeners.add(run);
    return () => void this.listeners.delete(run);
  };
  /** Bilinen son durum; daha bakılmadıysa `undefined`. */
  now = () => this.info;
  /** Bu tarayıcıda açılmış ve kapatılmamıştı; sunucuya sorulmadan bilinen budur. */
  wasOn = () => this.kept()?.who !== undefined && this.kept()!.who === this.who();
  private set(info: PushInfo): PushInfo {
    if (info.state !== this.info?.state || info.names !== this.info.names) {
      this.info = info;
      for (const run of this.listeners) run();
    }
    return this.info!;
  }
  private kept(): Kept | undefined {
    try {
      return (JSON.parse(localStorage.getItem(KEPT) ?? "null") as Kept | null) ?? undefined;
    } catch {
      return undefined;
    }
  }
  private keep(kept: Kept | undefined) {
    try {
      if (kept) localStorage.setItem(KEPT, JSON.stringify(kept));
      else localStorage.removeItem(KEPT);
    } catch {
      // Saklanamazsa abonelik yine sürer; yalnız sonraki açılışta yeniden söylenir.
    }
  }
  private async worker(): Promise<ServiceWorkerRegistration | undefined> {
    return Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((done) => setTimeout(done, PATIENCE))]);
  }

  /** Duruma bakar; kişiye bir şey sormaz. */
  async look(): Promise<PushInfo> {
    const names = this.info?.names ?? this.kept()?.names ?? true;
    const blocked = blockedBy();
    if (blocked === "unsupported") return this.set({ state: blocked, names });
    const said = await this.ask<Answer>("pushState");
    this.key = said.key;
    if (!said.key) return this.set({ state: "closed", names });
    if (blocked) return this.set({ state: blocked, names });
    const mine = Notification.permission === "granted" && said.on && (await (await this.worker())?.pushManager.getSubscription());
    return this.set({ state: mine ? "on" : "off", names: said.on ? said.names : names });
  }

  /** Kişi düğmeye bastı: izin istenir, abonelik kurulur ve sunucuya söylenir. */
  async on(names = this.info?.names ?? true): Promise<PushInfo> {
    // Safari izni yalnız dokunuşun hemen ardından sorar; ondan önce hiçbir şey beklenmez.
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return this.set({ state: permission === "denied" ? "denied" : "off", names });
    this.key ??= (await this.ask<Answer>("pushState")).key;
    if (!this.key) return this.set({ state: "closed", names });
    return this.tell(this.key, names);
  }
  private async tell(key: string, names: boolean): Promise<PushInfo> {
    const manager = (await this.worker())?.pushManager;
    if (!manager) throw { kind: "other", message: "service worker hazır değil" };
    let mine = await manager.getSubscription();
    // Sunucunun anahtarı değişmişse eski abonelik işe yaramaz.
    if (mine && textOf(mine.options.applicationServerKey) !== key) {
      await mine.unsubscribe();
      mine = null;
    }
    mine ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) });
    const place = placeNow();
    const said = await this.ask<Answer>("pushOn", { endpoint: mine.endpoint, p256dh: textOf(mine.getKey("p256dh")), auth: textOf(mine.getKey("auth")), names, ...place });
    this.keep({ who: this.who()!, names, told: this.told(mine.endpoint, key), at: Date.now() });
    return this.set({ state: "on", names: said.names });
  }
  private told(endpoint: string, key: string) {
    const { zone, lang } = placeNow();
    return [endpoint, key, zone, lang].join(" ");
  }

  async off(): Promise<PushInfo> {
    const said = await this.ask<Answer>("pushOff");
    await this.drop();
    return this.set({ state: "off", names: said.names });
  }
  /** Tarayıcıdaki aboneliği bırakır; hizmet bundan sonra o adrese gelen hiçbir şeyi iletmez. */
  private async drop() {
    this.keep(undefined);
    if (!("serviceWorker" in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration();
    await (await registration?.pushManager?.getSubscription())?.unsubscribe();
    for (const shown of (await registration?.getNotifications?.()) ?? []) shown.close();
  }
  /** Oturum kapandı ya da başka bir hesap girdi: bu cihaza öncekinin bildirimi gelmez. */
  async forget() {
    await this.drop().catch((error) => console.error("Bildirim aboneliği bırakılamadı", (error as Error).name));
    this.info = undefined;
  }
  test = () => this.ask<{ sent: boolean }>("pushTest").then(({ sent }) => sent);

  /** Uygulama açılınca: adres, dil ya da saat dilimi değişmişse sunucuya söyler. Başkasının açtığı abonelik bırakılır. */
  async refresh() {
    const kept = this.kept();
    if (!kept) return;
    if (kept.who !== this.who()) return this.forget();
    if (blockedBy()) return;
    const manager = (await this.worker())?.pushManager;
    const mine = await manager?.getSubscription();
    const key = mine ? textOf(mine.options.applicationServerKey) : "";
    if (mine && kept.told === this.told(mine.endpoint, key) && Date.now() - kept.at < TELL_EVERY) return;
    const { key: now } = await this.ask<Answer>("pushState");
    if (now && Notification.permission === "granted") await this.tell(now, kept.names);
  }
}

const NOTHING = () => () => {};
/** Bu cihazın bildirim durumu. İlk kez sorulunca sunucuya bir kez bakar. */
export function usePush(push: Push | undefined): PushInfo | undefined {
  const info = useSyncExternalStore(push?.subscribe ?? NOTHING, () => push?.now());
  const [, setFailed] = useState(false);
  useEffect(() => {
    if (push && !push.now()) push.look().catch(() => setFailed(true));
  }, [push]);
  return info;
}
