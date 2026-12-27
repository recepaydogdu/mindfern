import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Push } from "../src/reminders/push";

/* Tarayıcıdaki yarı: izin, abonelik ve hesap değişimi. Bildirim hizmeti ve sunucu sahtedir. */

const KEY = "BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs";
const bytes = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0)).buffer;

let mine: { endpoint: string; options: { applicationServerKey: ArrayBuffer }; getKey: () => ArrayBuffer; unsubscribe: () => Promise<boolean> } | null;
let count = 0;
const subscribe = vi.fn(async ({ applicationServerKey }: { applicationServerKey: Uint8Array<ArrayBuffer> }) => (mine = { endpoint: `https://fcm.googleapis.com/${++count}`, options: { applicationServerKey: applicationServerKey.buffer }, getKey: () => new Uint8Array([1, 2, 3]).buffer, unsubscribe: async () => ((mine = null), true) }));
const permission = { now: "default" as NotificationPermission, answer: "granted" as NotificationPermission };
let who = "bir";
let server: { key: string | null; on: boolean; names: boolean };
const asked = vi.fn();
const make = () =>
  new Push(async <T,>(work: string, body?: object) => {
    asked(work, body);
    if (work === "pushOn") server = { ...server, on: true, names: (body as { names: boolean }).names };
    if (work === "pushOff") server = { ...server, on: false };
    return (work === "pushTest" ? { sent: true } : server) as T;
  }, () => who);
const works = () => asked.mock.calls.map(([work]) => work as string);

beforeEach(() => {
  mine = null;
  who = "bir";
  server = { key: KEY, on: false, names: true };
  Object.assign(permission, { now: "default", answer: "granted" });
  localStorage.clear();
  vi.clearAllMocks();
  const registration = { pushManager: { getSubscription: async () => mine, subscribe }, getNotifications: async () => [] };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { get permission() { return permission.now; }, requestPermission: async () => (permission.now = permission.answer) });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { ready: Promise.resolve(registration), getRegistration: async () => registration } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("bu cihaza bildirim", () => {
  it("bakmak izin istemez; açınca ister, abone olur ve sunucuya söyler", async () => {
    const push = make();
    expect(await push.look()).toEqual({ state: "off", names: true });
    expect([permission.now, subscribe.mock.calls.length]).toEqual(["default", 0]);
    expect(await push.on()).toEqual({ state: "on", names: true });
    expect(asked).toHaveBeenLastCalledWith("pushOn", { endpoint: "https://fcm.googleapis.com/1", p256dh: "AQID", auth: "AQID", names: true, lang: "en", zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    expect(await push.on(false)).toEqual({ state: "on", names: false });
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(await make().look()).toEqual({ state: "on", names: false });
    expect((await push.off()).state).toBe("off");
    expect(mine).toBeNull();
  });
  it("izin verilmezse sunucuya bir şey gitmez", async () => {
    permission.answer = "denied";
    expect((await make().on()).state).toBe("denied");
    expect((await make().look()).state).toBe("denied");
    expect(works()).toEqual(["pushState"]);
  });
  it("iPhone'da önce ana ekrana eklemeyi, sunucuda kapalıysa kapalı olduğunu söyler", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    expect((await make().look()).state).toBe("install");
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    expect((await make().look()).state).toBe("off");
    server.key = null;
    expect((await make().look()).state).toBe("closed");
  });
  it("her açılışta sunucuya gitmez; günde bir, adres ya da anahtar değişince söyler", async () => {
    await make().on();
    asked.mockClear();
    await make().refresh();
    expect(works()).toEqual([]);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
    await make().refresh();
    expect(works()).toEqual(["pushState", "pushOn"]);
    // Sunucunun anahtarı değişmiş: eski abonelik bırakılır, yenisi kurulur.
    vi.mocked(Date.now).mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
    server.key = `BB${KEY.slice(2)}`;
    await make().refresh();
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(mine!.options.applicationServerKey).toEqual(bytes(server.key));
  });
  it("başka hesap girince ya da çıkınca abonelik bırakılır", async () => {
    await make().on();
    asked.mockClear();
    who = "iki";
    await make().refresh();
    expect([mine, works(), localStorage.length]).toEqual([null, [], 0]);
    await make().on();
    await make().forget();
    expect([mine, localStorage.length]).toEqual([null, 0]);
  });
  it("hiç açmamış kişide açılışta hiçbir şey sorulmaz", async () => {
    await make().refresh();
    expect(asked).not.toHaveBeenCalled();
  });
});
