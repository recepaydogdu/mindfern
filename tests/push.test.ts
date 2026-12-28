// @vitest-environment node
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decode64, encode64, isService, keysOf, seal, signed } from "../server/src/push";
import { MOST_DEVICES, PUSHES_A_DAY } from "../server/src/pushes";
import { momentOf, wallOf } from "../server/src/remind";
import { WORDS } from "../server/src/words";
import { minuteId } from "../src/editor/dates";
import en from "../src/i18n/en.json";
import tr from "../src/i18n/tr.json";
import type { Op } from "../src/store/types";
import { Browser, type Cloud, cloud } from "./cloud";
import { newKey, Phone, readVapid } from "./push";
import type { PEOPLE } from "./worker/google";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe("şifreleme ve imza", () => {
  it("RFC 8291'deki örnekle aynı iletiyi üretir", async () => {
    const bytes = (text: string) => decode64(text)!;
    const sealed = await seal(
      "When I grow up, I want to be a watermelon",
      { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
      { keys: { open: bytes("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"), secret: bytes("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw") }, salt: bytes("DGv6ra1nlYgDCS1FRnbzlw") },
    );
    expect(encode64(sealed)).toBe("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  });
  it("RFC 8292'deki örnek imza doğrulanır; bizimki de aynı yolla, yalnız o hizmet için geçerlidir", async () => {
    const example = "vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA, k=BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs";
    expect(readVapid(example)).toMatchObject({ aud: "https://push.example.net", exp: 1453523768, sub: "mailto:push@example.com" });
    const key = newKey();
    const now = Date.UTC(2027, 0, 5);
    expect(readVapid(await signed("https://fcm.googleapis.com/fcm/send/abc", keysOf(key.value)!, now))).toEqual({ aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "mailto:info@mindfern.app", key: key.open });
  });
  it("yalnız tarayıcıların bildirim hizmetlerine gider", () => {
    for (const good of ["https://fcm.googleapis.com/fcm/send/a:b", "https://web.push.apple.com/QaBc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-am3p.notify.windows.com/w/?token=x"]) expect(isService(good), good).toBe(true);
    for (const bad of [
      "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://kisi@fcm.googleapis.com/x", "https://fcm.googleapis.com.ornek.test/x", "https://ornekfcm.googleapis.com/x", "https://storage.googleapis.com/x",
      "https://ornekpush.apple.com/x", "https://apple.com/x", "https://127.0.0.1/x", "https://ornek.test/?https://fcm.googleapis.com/", "https://fcm.googleapis.com\\@ornek.test/", "fcm.googleapis.com", "", null, 5, `https://fcm.googleapis.com/${"x".repeat(1000)}`,
    ]) expect(isService(bad), String(bad)).toBe(false);
  });
  it("anahtar betiği sunucunun okuduğu biçimde yazar; bozuk anahtar özelliği kapatır", () => {
    const made = execFileSync("node", ["scripts/push-key.mjs"], { encoding: "utf8" });
    expect(keysOf(made)?.open.length).toBe(65);
    for (const bad of [undefined, "", " ", "abc", made.slice(4), "!".repeat(130)]) expect(keysOf(bad)).toBeUndefined();
  });
  it("sunucudaki yazılar uygulamadakiyle aynıdır", () => {
    for (const [words, all] of [[WORDS.tr, tr], [WORDS.en, en]] as const) for (const [key, text] of Object.entries(words)) expect(text, key).toBe((all as Record<string, string>)[key]);
  });
});

describe("kişinin saati", () => {
  it("duvar saatiyle anı iki yönde çevirir, saat değişen gecede de", () => {
    expect(momentOf("2027-01-05T14:30", "Europe/Istanbul")).toBe(Date.UTC(2027, 0, 5, 11, 30));
    expect(momentOf("2027-07-05T14:30", "America/New_York")).toBe(Date.UTC(2027, 6, 5, 18, 30));
    expect(momentOf("2027-01-05T14:30", "Asia/Kolkata")).toBe(Date.UTC(2027, 0, 5, 9, 0));
    expect(minuteId(wallOf(Date.UTC(2027, 0, 5, 22, 15), "Asia/Tokyo"))).toBe("2027-01-06T07:15");
    // New York'ta 14 Mart 2027'de 02.30 yoktur; 03.30'a düşer. 7 Kasım'da 01.30 iki kez yaşanır; biri seçilir.
    expect(momentOf("2027-03-14T02:30", "America/New_York")).toBe(Date.UTC(2027, 2, 14, 7, 30));
    expect([Date.UTC(2027, 10, 7, 5, 30), Date.UTC(2027, 10, 7, 6, 30)]).toContain(momentOf("2027-11-07T01:30", "America/New_York"));
  });
});

const TASKS: Op = { op: "put", table: "pages", id: "isler", set: { kind: "database", title: "İşler", fields: [{ id: "tarih", type: "date", name: "Tarih" }, { id: "bitti", type: "check", name: "Bitti" }] } };
const START = Date.UTC(2027, 0, 5, 9);
const wall = (time: number, zone = "Europe/Istanbul") => minuteId(wallOf(time, zone));
const job = (id: string, start: string, more: object = {}, title = `İş ${id}`): Op => ({ op: "put", table: "pages", id, set: { title, parent: "isler", edited_at: Date.now(), props: { tarih: { start, remind: 0, ...more } } } });

let world: Cloud;
let phones: Phone[];
/** İzin verilenler dışında bir adrese istek giderse sınama düşer. */
let asked: { url: string; init: RequestInit }[];
const key = newKey();
beforeEach(() => {
  world = cloud();
  world.env.PUSH_PRIVATE_KEY = key.value;
  phones = [];
  asked = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    asked.push({ url, init });
    const phone = phones.find(({ endpoint }) => endpoint === url);
    if (!phone) throw new TypeError("böyle bir adres yok");
    const headers = new Headers(init.headers);
    expect(readVapid(headers.get("authorization")!)).toMatchObject({ aud: new URL(url).origin, key: key.open });
    expect([headers.get("content-encoding"), init.redirect]).toEqual(["aes128gcm", "manual"]);
    if (phone.status === 201) phone.got.push({ ...(JSON.parse(phone.open(init.body as Uint8Array)) as Record<string, string>), topic: headers.get("topic")!, ttl: headers.get("ttl")! });
    return new Response(null, { status: phone.status });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let count = 0;
const phone = (host = "fcm.googleapis.com/fcm/send") => {
  const made = new Phone(`https://${host}/${++count}`);
  phones.push(made);
  return made;
};
async function enter(name: keyof typeof PEOPLE = "a") {
  const one = new Browser(world);
  await one.enter(name);
  expect((await one.post("open")).status).toBe(200);
  return one;
}
const turnOn = async (one: Browser, to: Phone, more: object = {}) => (await one.post("pushOn", { ...to.subscription, names: true, lang: "tr", zone: "Europe/Istanbul", ...more })).status;
const apply = async (one: Browser, ops: Op[], space = "ilk") => {
  const answer = (await (await one.post("apply", { via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops }] }, { space })).json()) as { results: { problem?: unknown }[] };
  expect(answer.results[0]!.problem).toBeUndefined();
};
/** Saati ileri alır; bu arada çalması gereken bütün saatleri sırayla çalar. */
async function until(time: number) {
  for (;;) {
    const next = [...world.objects.entries()].filter(([name, { alarm }]) => name.startsWith("Notebook") && alarm !== undefined && alarm <= time).sort(([, a], [, b]) => a.alarm! - b.alarm!)[0];
    if (!next) break;
    vi.setSystemTime(Math.max(Date.now(), next[1].alarm!));
    await next[1].ring();
  }
  vi.setSystemTime(time);
}
/** Hatırlatmaların beklediği anlar. Çalar saat yedekle ortaktır: daha erkene kurulu olabilir, geç kalamaz. */
const alarms = () =>
  [...world.objects].filter(([name]) => name.startsWith("Notebook")).flatMap(([, { db, alarm }]) => {
    const [row] = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'meta'").all().length ? db.prepare("SELECT value FROM meta WHERE key = 'push'").all() : [];
    if (!row) return [];
    const { next, left } = JSON.parse(row.value as string) as { next?: number; left: { at: number }[] };
    const times = [...(next === undefined ? [] : [next]), ...left.map(({ at }) => at)];
    if (!times.length) return [];
    expect(alarm).toBeLessThanOrEqual(Math.min(...times));
    return [Math.min(...times)];
  });
const object = (kind: string) => [...world.objects].find(([name]) => name.startsWith(kind))![1];
const titles = (to: Phone) => to.got.map(({ title }) => title);

describe("hatırlatma", () => {
  it("vaktinde, şifreli ve kişinin saatiyle bir kez gelir", async () => {
    const a = await enter();
    const mine = phone();
    await apply(a, [TASKS, job("berber", wall(START + 2 * HOUR), {}, "Berber")]);
    expect(await turnOn(a, mine)).toBe(200);
    expect(alarms()).toEqual([START + 2 * HOUR]);
    await until(START + 2 * HOUR - 1);
    expect(mine.got).toEqual([]);
    await until(START + 5 * HOUR);
    expect(mine.got).toHaveLength(1);
    expect(mine.got[0]).toMatchObject({ title: "Berber", body: "Bugün 14:00 · İşler", space: "ilk", page: "berber", ttl: "43200" });
    expect(mine.got[0]!.topic).toMatch(/^[\w-]{32}$/);
    // Hizmete giden istekte işin adı açık yazmaz.
    expect(Buffer.from(asked[0]!.init.body as Uint8Array).toString("latin1")).not.toContain("Berber");
    expect(alarms()).toEqual([]);
    // Saat ikinci kez çalsa da yeniden gitmez.
    for (const [name, each] of world.objects) if (name.startsWith("Notebook")) await each.ring();
    expect(mine.got).toHaveLength(1);
  });
  it("saat dilimi değişince gidilen yerin saatiyle gelir", async () => {
    const a = await enter();
    const mine = phone();
    await apply(a, [TASKS, job("x", "2027-01-05T18:00")]);
    await turnOn(a, mine);
    expect(alarms()).toEqual([Date.UTC(2027, 0, 5, 15)]);
    await turnOn(a, mine, { zone: "America/New_York", lang: "en" });
    expect(alarms()).toEqual([Date.UTC(2027, 0, 5, 23)]);
    await until(START + 24 * HOUR);
    expect(mine.got.map(({ body }) => body)).toEqual(["Today 06:00 PM · İşler"]);
  });
  it("sonradan eklenen, öne alınan, ertelenen, biten, çöpe atılan ve silinen iş", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, ...["one", "biten", "cop", "silinen", "sonra", "kaldirilan"].map((id) => job(id, wall(START + 3 * HOUR)))]);
    expect(alarms()).toEqual([START + 3 * HOUR]);
    await apply(a, [job("one", wall(START + HOUR)), job("sonra", wall(START + 4 * HOUR))]);
    expect(alarms()).toEqual([START + HOUR]);
    await apply(a, [
      { op: "put", table: "pages", id: "biten", set: { props: { tarih: { start: wall(START + 3 * HOUR), remind: 0 }, bitti: true } } },
      { op: "put", table: "pages", id: "cop", set: { trashed_at: START } },
      { op: "erase", table: "pages", ids: ["silinen"] },
      { op: "put", table: "pages", id: "kaldirilan", set: { props: { tarih: { start: wall(START + 3 * HOUR) } } } },
    ]);
    await until(START + 3 * HOUR + MINUTE);
    expect(titles(mine)).toEqual(["İş one"]);
    // Bildirim gelince "bir saat sonra" dendi.
    await apply(a, [{ op: "put", table: "settings", id: "snoozed", set: { value: { one: wall(START + 3.5 * HOUR) } } }]);
    await until(START + 3.5 * HOUR);
    expect(mine.got.at(-1)).toMatchObject({ title: "İş one", body: "Bir saat önce ertelediğin hatırlatma" });
    await until(START + 24 * HOUR);
    expect(titles(mine)).toEqual(["İş one", "İş one", "İş sonra"]);
    // Çöpten dönen işin vakti geçmişse söylenmez.
    await apply(a, [{ op: "put", table: "pages", id: "cop", set: { trashed_at: null, edited_at: Date.now() } }]);
    await until(START + 48 * HOUR);
    expect(mine.got).toHaveLength(3);
  });
  it("vakti geçmiş olarak yazılan iş haber vermez", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, job("yakin", wall(START + HOUR))]);
    vi.setSystemTime(START + 30 * MINUTE);
    await apply(a, [job("gecmis", wall(START + 10 * MINUTE))]);
    await until(START + 2 * HOUR);
    expect(titles(mine)).toEqual(["İş yakin"]);
  });
  it("tekrarlayan iş her gün, önceden kurulan dakikasıyla gelir", async () => {
    const a = await enter();
    const mine = phone();
    await apply(a, [TASKS, job("ilac", "2027-01-05T20:00", { remind: 30, repeat: { every: 1, unit: "day" } }, "İlaç")]);
    await turnOn(a, mine);
    await until(START + 20 * 24 * HOUR);
    expect(mine.got).toHaveLength(20);
    expect(new Set(mine.got.map(({ tag }) => tag)).size).toBe(20);
    expect(alarms()).toEqual([momentOf("2027-01-25T19:30", "Europe/Istanbul")]);
  });
  it("aynı anda çok iş varsa kalanı tek bildirimde sayar", async () => {
    const a = await enter();
    const mine = phone();
    await apply(a, [TASKS, ...Array.from({ length: 12 }, (_, i) => job(`i${i}`, "2027-01-06"))]);
    await turnOn(a, mine);
    await until(START + 48 * HOUR);
    expect(mine.got).toHaveLength(5);
    expect(mine.got.at(-1)).toMatchObject({ title: "8 işin daha vakti geldi", page: "" });
  });
  it("başka alandaki iş de gelir, alanının adıyla; silinen alanınki gelmez, geri gelenin gelir", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await a.post("add", { id: "is", name: "İş yeri", icon: null });
    await apply(a, [TASKS, job("rapor", wall(START + HOUR)), job("toplanti", wall(START + 5 * HOUR)), job("aksam", wall(START + 9 * HOUR))], "is");
    await until(START + 2 * HOUR);
    expect(mine.got).toMatchObject([{ space: "is", page: "rapor", body: "İş yeri · Bugün 13:00 · İşler" }]);
    expect((await a.post("delete", { id: "is", from: "ilk" })).status).toBe(200);
    expect(alarms()).toEqual([]);
    await until(START + 6 * HOUR);
    await a.post("restoreSpace", { id: "is" });
    await until(START + 10 * HOUR);
    expect(titles(mine)).toEqual(["İş rapor", "İş aksam"]);
  });
  it("okunamayan erteleme zamanı ve sürekli hata saati durmadan çaldırmaz", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, job("x", wall(START + HOUR)), { op: "put", table: "settings", id: "snoozed", set: { value: { x: "9/99" } } }]);
    const book = object("Notebook");
    await until(START + 2 * HOUR);
    expect(titles(mine)).toEqual(["İş x"]);
    // Plan bozulmuş olsun: her bakışta hata verir.
    const { value } = book.db.prepare("SELECT value FROM meta WHERE key = 'push'").get() as { value: string };
    book.db.prepare("UPDATE meta SET value = ? WHERE key = 'push'").run(JSON.stringify({ ...JSON.parse(value), zone: "Ay/Krater", next: Date.now() }));
    await book.ring();
    expect(book.alarm).toBe(Date.now() + 15 * MINUTE);
  });
  it("her dakikaya kurulan hatırlatma, cihaz almasa da günde en çok 200 kez çaldırır; ertesi gün sürer", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, ...Array.from({ length: 900 }, (_, i) => job(`d${i}`, wall(START + (i + 1) * MINUTE)))]);
    await apply(a, [job("yarin", wall(START + 30 * HOUR)), { op: "put", table: "settings", id: "notices", set: { value: { off: true } } }]);
    let rings = 0;
    for (const [name, each] of world.objects) {
      if (!name.startsWith("Notebook")) continue;
      const ring = each.ring;
      each.ring = () => (rings++, ring());
    }
    await until(START + 14 * HOUR);
    expect(rings).toBeLessThan(PUSHES_A_DAY + 10);
    await apply(a, [{ op: "put", table: "settings", id: "notices", set: { value: { off: false } } }]);
    await until(START + 31 * HOUR);
    expect(titles(mine)).toEqual(["İş yarin"]);
    // 900 hatırlatma tek tek çalar; yüklü bilgisayarda olağan 5 saniyeyi aşar.
  }, 30_000);
  it("sunucunun günlük hakkı bitmeye yaklaşınca bildirim, notlardan önce durur", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, job("x", wall(START + HOUR)), job("yarin", wall(START + 30 * HOUR))]);
    world.objects.get("Depot depo")!.db.prepare("INSERT INTO days (day, asks) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET asks = ?2").run(Math.floor(START / 86_400_000), 40_000);
    await until(START + 2 * HOUR);
    expect(mine.got).toEqual([]);
    expect((await a.post("open")).status).toBe(200);
    await until(START + 31 * HOUR);
    expect(titles(mine)).toEqual(["İş yarin"]);
  });
  it("bütün oturumların süresi dolunca cihaz adresleri silinir, defter saat kurmaz", async () => {
    const a = await enter();
    await apply(a, [TASKS, job("ilac", "2027-01-05T20:00", { repeat: { every: 1, unit: "day" } })]);
    await turnOn(a, phone());
    await until(START + 40 * 24 * HOUR);
    const account = object("Account");
    expect(account.db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'push'").all()).toEqual([]);
    expect(alarms()).toEqual([]);
  });
  it("ayarlardan bütün bildirimler kapatılmışsa gelmez", async () => {
    const a = await enter();
    const mine = phone();
    await turnOn(a, mine);
    await apply(a, [TASKS, job("x", wall(START + HOUR)), { op: "put", table: "settings", id: "notices", set: { value: { off: true } } }]);
    await until(START + 2 * HOUR);
    expect(mine.got).toEqual([]);
  });
});

describe("cihazlar", () => {
  it("her cihaza ayrı gider; adı kapatan cihaza ad hiç gönderilmez", async () => {
    const [bir, iki] = [await enter(), await enter()];
    const [one, two] = [phone(), phone("web.push.apple.com")];
    await apply(bir, [TASKS, job("x", wall(START + HOUR), {}, "Doktor")]);
    await turnOn(bir, one);
    await turnOn(iki, two, { names: false });
    await until(START + 2 * HOUR);
    expect(titles(one)).toEqual(["Doktor"]);
    expect(two.got).toMatchObject([{ title: "Vakti gelen bir işin var", body: "Görmek için dokun." }]);
    expect(JSON.stringify(two.got)).not.toMatch(/Doktor|İşler/);
  });
  it("hizmet alamazsa yalnız o cihaza yeniden denenir, dört denemeden sonra bırakılır", async () => {
    const [bir, iki] = [await enter(), await enter()];
    const [one, two] = [phone(), phone()];
    await apply(bir, [TASKS, job("x", wall(START + HOUR))]);
    await turnOn(bir, one);
    await turnOn(iki, two);
    two.status = 503;
    await until(START + HOUR);
    expect(alarms()).toEqual([START + HOUR + MINUTE]);
    two.status = 201;
    await until(START + 2 * HOUR);
    expect([one.got.length, two.got.length]).toEqual([1, 1]);
    await apply(bir, [job("y", wall(START + 3 * HOUR))]);
    two.status = 500;
    const before = asked.length;
    await until(START + 5 * HOUR);
    expect(asked.length - before).toBe(1 + 4);
    expect(alarms()).toEqual([]);
  });
  it("artık olmayan abonelik silinir; son cihaz gidince defter saat kurmaz", async () => {
    for (const status of [404, 410]) {
      const a = await enter("a");
      const mine = phone();
      await apply(a, [TASKS, job("x", wall(Date.now() + HOUR)), job("y", wall(Date.now() + 2 * HOUR))]);
      await turnOn(a, mine);
      mine.status = status;
      const before = asked.length;
      await until(Date.now() + 5 * HOUR);
      expect(asked.length - before).toBe(1);
      expect(alarms()).toEqual([]);
      expect(await (await a.post("pushState")).json()).toMatchObject({ on: false });
    }
  });
  it("çıkınca, her yerden çıkınca, süresi dolunca ve hesap silinince bildirim kesilir", async () => {
    const plan = async (work: (one: Browser) => Promise<unknown>) => {
      const one = await enter("b");
      const mine = phone();
      await apply(one, [TASKS, job("x", wall(Date.now() + 40 * 24 * HOUR))]);
      await turnOn(one, mine);
      const at = Date.now() + 40 * 24 * HOUR;
      await work(one);
      await until(at + HOUR);
      expect(mine.got).toEqual([]);
    };
    await plan((one) => one.post("signOut"));
    await plan(async () => (await enter("b")).post("signOut", { everywhere: true }));
    await plan(async () => {});
    await plan((one) => one.post("deleteAccount", { sure: true }));
    expect(JSON.stringify([...world.objects].map(([, { db }]) => db.prepare("SELECT name FROM sqlite_schema WHERE name = 'push'").all()))).not.toContain("push");
  });
  it("aynı tarayıcıda hesap değişince önceki oturumun aboneliği düşer, kimseye başkasının işi gitmez", async () => {
    const a = await enter("a");
    const b = await enter("b");
    const [hers, his] = [phone(), phone()];
    await apply(a, [TASKS, job("x", wall(START + HOUR), {}, "A'nın işi")]);
    await apply(b, [TASKS, job("x", wall(START + HOUR), {}, "B'nin işi")]);
    await turnOn(a, hers);
    await turnOn(b, his);
    await until(START + 2 * HOUR);
    expect([titles(hers), titles(his)]).toEqual([["A'nın işi"], ["B'nin işi"]]);
    // Aynı hesabın yeni oturumu aynı adresle gelirse eskisinin yerine geçer.
    const again = await enter("a");
    await turnOn(again, hers);
    await apply(again, [job("y", wall(START + 4 * HOUR))]);
    await until(START + 5 * HOUR);
    expect(hers.got).toHaveLength(2);
  });
  it("cihaz ve günlük bildirim sayısı sınırlıdır", async () => {
    const all: Phone[] = [];
    let last!: Browser;
    for (let i = 0; i < MOST_DEVICES + 3; i++) {
      vi.setSystemTime(Date.now() + 1000);
      last = await enter();
      all.push(phone());
      await turnOn(last, all.at(-1)!);
    }
    await apply(last, [TASKS, job("x", wall(START + HOUR))]);
    await until(START + 2 * HOUR);
    expect(all.map(({ got }) => got.length)).toEqual([0, 0, 0, ...Array.from({ length: MOST_DEVICES }, () => 1)]);
    const before = asked.length;
    for (let i = 0; i < PUSHES_A_DAY + 5; i++) await last.post("pushTest");
    expect(asked.length - before).toBe(PUSHES_A_DAY - MOST_DEVICES);
  });
});

describe("kapı", () => {
  it("anahtar yoksa özellik kapalıdır, gerisi çalışır", async () => {
    delete world.env.PUSH_PRIVATE_KEY;
    const a = await enter();
    expect(await (await a.post("pushState")).json()).toEqual({ key: null, on: false, names: true });
    expect(await turnOn(a, phone())).toBe(422);
    expect((await a.post("pushTest")).status).toBe(422);
    await apply(a, [TASKS, job("x", wall(START + HOUR))]);
    expect(alarms()).toEqual([]);
  });
  it("izinsiz adres, bozuk anahtar, bilinmeyen dil ve saat dilimi reddedilir; hiçbirine istek gitmez", async () => {
    const a = await enter();
    const good = phone().subscription;
    for (const bad of [{ endpoint: "https://ornek.test/x" }, { endpoint: "http://127.0.0.1/" }, { p256dh: good.p256dh.slice(4) }, { p256dh: encode64(new Uint8Array(65).fill(4)) }, { auth: "" }, { names: 1 }, { lang: "de" }, { zone: "Ay/Krater" }, { zone: null }]) expect((await a.post("pushOn", { ...good, names: true, lang: "tr", zone: "Europe/Istanbul", ...bad })).status, JSON.stringify(bad)).toBe(422);
    expect(await (await a.post("pushState")).json()).toMatchObject({ key: key.open, on: false });
    expect(asked).toEqual([]);
  });
  it("deneme bildirimi yalnız soran cihaza gider", async () => {
    const [bir, iki] = [await enter(), await enter()];
    const [one, two] = [phone(), phone()];
    await turnOn(bir, one);
    await turnOn(iki, two);
    expect(await (await bir.post("pushTest")).json()).toEqual({ sent: true });
    expect([titles(one), titles(two)]).toEqual([[tr["notice.test"]], []]);
    await bir.post("pushOff");
    expect(await (await bir.post("pushTest")).json()).toEqual({ sent: false });
  });
  it("kapatılmış hesaba bildirim gitmez", async () => {
    const a = await enter();
    const mine = phone();
    await apply(a, [TASKS, job("x", wall(START + HOUR))]);
    await turnOn(a, mine);
    world.env.BLOCKED_EMAILS = ((await (await a.post("me")).json()) as { email: string }).email;
    await until(START + 2 * HOUR);
    expect(mine.got).toEqual([]);
  });
});
