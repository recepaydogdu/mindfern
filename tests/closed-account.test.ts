// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashOf } from "../server/src/google";
import { LIMITS, nextDay } from "../server/src/limits";
import { CLOSED_AGE } from "../server/src/sessions";
import { ACCOUNT_WORKS, CLOSED_WORKS, FILE_WORKS, NOTEBOOK_WORKS, SESSION_WORKS } from "../server/src/works";
import { Browser, cloud, type Cloud, idOf } from "./cloud";
import { PEOPLE } from "./worker/google";

/* Sahibin kapattığı hesap: Google ile girince yalnız notlarını indirir ve hesabını siler. Notlar uydurmadır. */

const FULL = "__Host-mindfern";
const NARROW = "__Host-mindfern-kapali";
const EMAIL = "ayse@ornek.test";
const FILE = new TextEncoder().encode("dosya");
let world: Cloud;
beforeEach(() => {
  world = cloud();
  world.env.OPEN_TO_ALL = "acik";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 5, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const batch = (id: string, title = "not") => ({ via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops: [{ op: "put", table: "pages", id, set: { title } }] }] });
const location = async (one: Browser, person: object, next = "") => (await one.fetch(await one.ask(person, {}, undefined, next))).headers.get("location");
const status = async (answer: Promise<Response>) => (await answer).status;
/** Notları, ikinci ve silinmiş alanı, dosyası olan hesap. */
async function filled(person: keyof typeof PEOPLE = "a") {
  const one = new Browser(world);
  await one.enter(person);
  await one.post("open");
  for (const id of ["ikinci", "silinen"]) expect(await status(one.post("add", { id, name: id, icon: null }))).toBe(200);
  for (const space of ["ilk", "ikinci", "silinen"]) {
    expect(await status(one.post("apply", batch("sayfa", `gizli ${space}`), { space }))).toBe(200);
    expect(await status(one.upload(FILE, "a.txt", { space }))).toBe(200);
  }
  expect(await status(one.post("delete", { id: "silinen", from: "ilk" }))).toBe(200);
  return one;
}
/** Kapatılmış hesapla yeniden giren tarayıcı. */
async function narrow(who: string, person: object = PEOPLE.a) {
  const one = new Browser(world);
  expect(await location(one, person)).toBe("/");
  one.who = who;
  return one;
}
const accounts = () => world.objects.get("Depot depo")!.db.prepare("SELECT person, owner FROM accounts").all();
const dump = (who: string) =>
  JSON.stringify([...world.objects].filter(([name]) => name.startsWith("Notebook") && name.includes(who)).map(([, { db }]) => ["pages", "contents", "settings", "comments", "versions", "files"].map((table) => db.prepare(`SELECT * FROM ${table}`).all())));

describe("dar oturum", () => {
  it("izin listesi budur; genişletmek bilerek yapılır", () => {
    expect([...CLOSED_WORKS].sort()).toEqual(["backup", "deleteAccount", "file", "list", "me", "signOut"]);
  });

  it("listede olmayan her iş, her alanda reddedilir ve hiçbir şey değişmez", async () => {
    const a = await filled();
    const who = a.who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(who);
    expect([one.cookies.has(FULL), one.cookies.has(NARROW)]).toEqual([false, true]);
    expect(await (await one.post("me")).json()).toEqual({ who, email: PEOPLE.a.email, closed: true });
    const before = dump(who);
    expect(before).toContain("gizli");
    const asked = vi.spyOn(world.objects.get(`Notebook ${who}`)!, "fetch");
    const all = [...ACCOUNT_WORKS, ...NOTEBOOK_WORKS, ...FILE_WORKS, ...SESSION_WORKS];
    const shut = all.filter((work) => !(CLOSED_WORKS as readonly string[]).includes(work));
    expect(shut).toEqual(expect.arrayContaining(["open", "look", "apply", "changes", "content", "contents", "search", "versions", "restore", "live", "addFile", "add", "change", "enter", "delete", "restoreSpace", "erase", "outside", "devices", "leaveDevice", "fill", "clean", "room"]));
    for (const work of shut)
      for (const space of [undefined, "ilk", "ikinci", "silinen"])
        for (const headers of [{}, { "x-owner": who, "x-session": "yerel", "x-room": "1" }] as Record<string, string>[]) {
          const answer = work === "live" ? one.live(space, who, headers) : work === "addFile" ? one.upload(new TextEncoder().encode("yeni"), "b.txt", { space, headers }) : one.post(work, { ...batch("sayfa", "ele geçti"), id: "ikinci", ids: ["sayfa"], query: "gizli", name: "x", backup: { app: "mindfern", v: 1, pages: [], contents: [] } }, { space, headers });
          expect(await status(answer), `${work} ${space}`).toBe(401);
        }
    expect(asked).not.toHaveBeenCalled();
    expect(dump(who)).toBe(before);
    expect(world.bucket.kept.size).toBe(3);
  });

  it("bütün alanlar, silinmiş olan da, dosyalarıyla indirilir", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(who);
    const { list, deleted } = (await (await one.post("list")).json()) as Record<"list" | "deleted", { id: string }[]>;
    expect([...list, ...deleted].map(({ id }) => id)).toEqual(["ilk", "ikinci", "silinen"]);
    for (const space of ["ilk", "ikinci", "silinen"]) {
      expect(await (await one.post("backup", { parts: true }, { space })).text()).toContain(`gizli ${space}`);
      expect(await (await one.file(idOf(FILE), { space })).text()).toBe("dosya");
      expect(await status(one.file(idOf(FILE), { space, method: "HEAD" }))).toBe(200);
    }
  });

  it("başka hesabın notuna ve dosyasına ulaşamaz", async () => {
    const [a, b] = [await filled(), await filled("b")];
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(a.who!);
    for (const work of CLOSED_WORKS) if (work !== "file") expect(await status(one.post(work, { sure: true }, { space: "ilk", headers: { "x-person": b.who!, "x-owner": b.who! } })), work).toBe(401);
    expect(await status(one.file(idOf(FILE), { who: b.who }))).toBe(401);
    one.cookies.set(NARROW, `${b.who}.${one.cookies.get(NARROW)!.split(".")[1]}`);
    one.who = b.who;
    expect(await status(one.post("list"))).toBe(401);
    expect(await status(b.post("open"))).toBe(200);
  });

  it("günlük sınır burada da geçer; hesap yine silinebilir", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(who);
    const { db } = world.objects.get(`Account ${who}`)!;
    const used = JSON.parse(db.prepare("SELECT value FROM used").get()!.value as string) as { mine: { asks: number } };
    used.mine.asks = LIMITS.asks.own;
    db.prepare("UPDATE used SET value = ?").run(JSON.stringify(used));
    for (const work of ["list", "backup"]) expect(await status(one.post(work, {}, { space: "ilk" }))).toBe(429);
    expect(await (await one.post("deleteAccount", { sure: true })).json()).toEqual({ done: true });
  });

  it("bir saat sonra biter ve uzamaz; çıkınca hemen biter; bütün cihazlardan çıkaramaz", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const [one, other] = [await narrow(who), await narrow(who)];
    const kept = one.cookies.get(NARROW)!;
    expect(await status(one.post("signOut", { everywhere: true }))).toBe(403);
    expect(await status(one.post("signOut"))).toBe(200);
    expect(one.cookies.has(NARROW)).toBe(false);
    one.cookies.set(NARROW, kept);
    expect(await status(one.post("list"))).toBe(401);
    vi.setSystemTime(Date.now() + CLOSED_AGE - 1000);
    expect(await status(other.post("list"))).toBe(200);
    vi.setSystemTime(Date.now() + 1000);
    expect(await status(other.post("list"))).toBe(401);
  });
});

describe("tam oturumla karışmaz", () => {
  it("eski tam oturum dar oturuma dönüşmez, hiçbir uca giremez; canlı bağlantısı kesilir", async () => {
    const a = await filled();
    const live = (await a.live()).webSocket!;
    world.env.BLOCKED_EMAILS = EMAIL;
    await narrow(a.who!);
    expect(live.closed).toBe(true);
    for (const work of [...CLOSED_WORKS.filter((each) => each !== "file"), "open"]) expect(await status(a.post(work, { sure: true }, { space: "ilk" })), work).toBe(401);
    expect(await status(a.file(idOf(FILE)))).toBe(401);
    // Belirteç öbür çerezin adıyla da geçmez.
    a.cookies.set(NARROW, a.cookies.get(FULL)!);
    expect(await status(a.post("list"))).toBe(401);
  });

  it("dar oturum tam oturum çerezinde ve uygulama başlığında geçmez, kapatma kalkınca da yükselmez", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    // Yanlış yerde denenen belirteç bir daha sorulmaz; `one` bu yüzden ayrı bir oturumdur.
    const [one, tried] = [await narrow(who), await narrow(who)];
    const token = tried.cookies.get(NARROW)!;
    const tries = async () => {
      const full = new Browser(world);
      full.cookies.set(FULL, token);
      full.who = who;
      for (const work of ["me", "open", "list"]) expect([401, 503]).toContain(await status(full.post(work)));
      const text = "{}";
      const app = new Request("https://app.ornek.test/api/list", { method: "POST", body: text, headers: { authorization: `Bearer ${token}`, "x-app": "1", "x-person": who, "content-type": "application/json", "content-length": "2" } });
      expect([401, 503]).toContain((await world.server.fetch(app, world.env)).status);
    };
    await tries();
    world.env.BLOCKED_EMAILS = "";
    await tries();
    for (const work of ["me", "list", "backup", "open"]) expect(await status(one.post(work, {}, { space: "ilk" })), work).toBe(401);
    // Yeniden kapatılırsa eski dar oturum geri gelmez.
    world.env.BLOCKED_EMAILS = EMAIL;
    expect(await status(one.post("list"))).toBe(401);
    // Kapatma kalkınca olağan giriş notlarını geri verir ve dar çerezi siler.
    world.env.BLOCKED_EMAILS = "";
    await one.enter("a");
    expect([one.who, one.cookies.has(NARROW), await status(one.post("open"))]).toEqual([who, false, 200]);
  });

  it("Mac uygulaması bağlanamaz: ne dar oturumla onay verilir ne girişte", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(who);
    const asked = await one.fetch("/auth/app");
    expect(asked.status).not.toBe(302);
    one.cookies.delete(NARROW);
    expect(await location(one, PEOPLE.a, "?next=/auth/app")).toBe("/?giris=izinsiz");
    expect(one.cookies.has(NARROW)).toBe(false);
  });
});

describe("kim girer", () => {
  it("hesabı olmayan kapatılmış adrese hesap açılmaz", async () => {
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = new Browser(world);
    expect(await location(one, PEOPLE.a)).toBe("/?giris=izinsiz");
    expect(one.cookies.has(NARROW)).toBe(false);
    expect(accounts()).toEqual([]);
    expect(Object.keys(Object.fromEntries(world.objects)).filter((name) => name.startsWith("Notebook"))).toEqual([]);
  });

  it("herkese kapalıyken izinsiz yabancı için hiçbir şey değişmez", async () => {
    world.env.OPEN_TO_ALL = "kapali";
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = new Browser(world);
    expect(await location(one, PEOPLE.yabanci)).toBe("/?giris=izinsiz");
    expect(one.cookies.size).toBe(0);
    expect(world.objects.size).toBe(0);
  });

  it("herkese kapalıyken de kapatılmış hesap verisine ulaşır; adresini değiştiren, eski adresiyle kapatılmışsa yine dar girer", async () => {
    const who = (await filled()).who!;
    const moved = { ...PEOPLE.a, email: "baska@ornek.test" };
    world.env.BLOCKED_EMAILS = EMAIL;
    const other = await narrow(who, moved);
    expect(await status(other.post("list"))).toBe(200);
    expect(await status(other.post("open"))).toBe(401);
    world.env.BLOCKED_EMAILS = createHash("sha256").update(`google:${PEOPLE.a.sub}`).digest("hex");
    world.env.OPEN_TO_ALL = "kapali";
    expect(await status((await narrow(who, moved)).post("list"))).toBe(200);
  });
});

describe("ucuz ve anlaşılır yanıtlar", () => {
  const block = (email: string = PEOPLE.a.email) => void (world.env.BLOCKED_EMAILS = email);

  it("hakkı dolmuş kapatılmış hesapta kim olduğu yine söylenir; hesaba en çok dakikada bir sorulur", async () => {
    const who = (await filled()).who!;
    block();
    const one = await narrow(who);
    const { db } = world.objects.get(`Account ${who}`)!;
    const used = JSON.parse(db.prepare("SELECT value FROM used").get()!.value as string) as { all: object };
    db.prepare("UPDATE used SET value = ?").run(JSON.stringify({ ...used, all: { ...used.all, asks: 1e9 } }));
    expect(await status(one.post("me"))).toBe(200);
    const asked = vi.spyOn(world.objects.get(`Account ${who}`)!, "fetch");
    for (let i = 0; i < 20; i++) expect(await (await one.post("me")).json()).toMatchObject({ who, closed: true });
    expect(await status(one.post("backup", { parts: true }, { space: "ilk" }))).toBe(429);
    expect(asked.mock.calls.length).toBeLessThanOrEqual(1);
    expect(await status(one.post("deleteAccount", { sure: true }))).toBe(200);
    expect(await status(one.post("me"))).toBe(401);
  });

  it("hiç açılmamış hesapta indirilecek not yoktur; bunu sormak defteri kurmaz", async () => {
    const old = new Browser(world);
    await old.enter("a");
    block();
    const one = await narrow(old.who!);
    const answer = await one.post("backup", { parts: true }, { space: "ilk" });
    expect([answer.status, await answer.json()]).toEqual([200, null]);
    expect(await status(one.post("backup", { parts: true }, { space: "olmayan" }))).toBe(422);
    expect(world.objects.get(`Notebook ${old.who}`)!.db.prepare("SELECT count(*) AS n FROM sqlite_schema").get()!.n).toBe(0);
  });

  it("kapatılmış hesabın eski oturumu dakikada bir sorulur; kapatma kalkınca geçer", async () => {
    const one = await filled();
    block();
    const asked = vi.spyOn(world.objects.get(`Account ${one.who}`)!, "fetch");
    for (let i = 0; i < 50; i++) expect(await status(one.post("list"))).toBe(401);
    expect(asked).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await status(one.post("list"))).toBe(401);
    expect(asked).toHaveBeenCalledTimes(2);
    // Başka biri kapalı kalsa da süre dolunca yeniden sorulur.
    block("baskasi@ornek.test");
    vi.setSystemTime(Date.now() + 61_000);
    expect(await status(one.post("list"))).toBe(200);
  });
});

describe("hesabını silince", () => {
  const erase = async (one: Browser) => {
    expect(await status(one.post("deleteAccount", {}))).toBe(400);
    const answer = await one.post("deleteAccount", { sure: true });
    expect([answer.status, await answer.json(), one.cookies.has(NARROW)]).toEqual([200, { done: true }, false]);
  };
  it("her şey silinir; aynı kişi, adresini değiştirse de yeni hesap açamaz", async () => {
    const [a, b] = [await filled(), await filled("b")];
    const theirs = dump(b.who!);
    world.env.BLOCKED_EMAILS = EMAIL;
    await erase(await narrow(a.who!));
    expect([...world.bucket.kept.keys()].filter((key) => key.startsWith(a.who!))).toEqual([]);
    expect(dump(b.who!)).toBe(theirs);
    const account = world.objects.get(`Account ${a.who}`)!;
    vi.setSystemTime(account.alarm!);
    await account.ring();
    for (const person of [PEOPLE.a, { ...PEOPLE.a, email: "baska@ornek.test" }]) {
      const one = new Browser(world);
      expect(await location(one, person)).toBe("/?giris=izinsiz");
      expect(one.cookies.size).toBe(0);
    }
    expect(accounts()).toHaveLength(1);
    // Kapatma kalkınca boş bir hesapla döner; kayıt da günün ilk kullanımında düşer.
    world.env.BLOCKED_EMAILS = "";
    vi.setSystemTime(nextDay(Date.now()));
    vi.spyOn(Math, "random").mockReturnValue(0);
    await b.post("open");
    expect(world.objects.get("Depot depo")!.db.prepare("SELECT * FROM barred").all()).toEqual([]);
    const again = new Browser(world);
    await again.enter("a");
    expect([again.who === a.who, await status(again.post("open"))]).toEqual([false, 200]);
  });

  it("listeye takılma yazılamazsa silme hiç başlamaz", async () => {
    const who = (await filled()).who!;
    world.env.BLOCKED_EMAILS = EMAIL;
    const one = await narrow(who);
    const depot = world.objects.get("Depot depo")!;
    const { fetch } = depot;
    depot.fetch = async (request) => (request.url.endsWith("/bar") ? new Response('{"kind":"other"}', { status: 500 }) : fetch(request));
    await one.post("deleteAccount", { sure: true }).catch(() => {});
    depot.fetch = fetch;
    expect(await status(one.post("list"))).toBe(200);
    expect(world.bucket.kept.size).toBe(3);
  });

  it("kimliği kişiden türeyen ilk hesap da listeye takılı kalır", async () => {
    const old = await hashOf(`google:${PEOPLE.a.sub}`);
    const { db } = (world.env.ACCOUNT.getByName(old), world.objects.get(`Account ${old}`)!);
    db.exec(`CREATE TABLE sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID; INSERT INTO sessions VALUES ('x', '${EMAIL}', 1)`);
    world.env.BLOCKED_EMAILS = EMAIL;
    await erase(await narrow(old));
    expect(await location(new Browser(world), { ...PEOPLE.a, email: "baska@ornek.test" })).toBe("/?giris=izinsiz");
  });
});
