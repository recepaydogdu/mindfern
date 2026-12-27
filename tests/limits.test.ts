// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLD_MISSES, OLD_UNTIL } from "../server/src/door";
import { ACCOUNTS, chance, type Counts, dayOf, LIMITS, MOST_SPACES, NOTES, nextDay, OUTSIDE_A_DAY, UPLOADS } from "../server/src/limits";
import { type Op } from "../src/store/types";
import { Browser, cloud, type Cloud, SITE } from "./cloud";
import { PEOPLE } from "./worker/google";

/* Kullanım sınırları: aşan durur, aşmayan sürer. Hesaplar ve notlar uydurmadır. */

let world: Cloud;
beforeEach(() => {
  world = cloud();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2027, 0, 5, 12) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const batch = (ops: Op[]) => ({ via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops }] });
const page = (id: string, title = id): Op => ({ op: "put", table: "pages", id, set: { title } });
const written = (id: string, text: string): Op => ({ op: "content", id, content: { blocks: [{ text }] }, text, links: [], tasks: [] });
const enter = async (name: keyof typeof PEOPLE) => {
  const one = new Browser(world);
  await one.enter(name);
  expect((await one.post("open")).status).toBe(200);
  return one;
};
const db = (kind: string, name: string) => world.objects.get(`${kind} ${name}`)!.db;
/** Hesabın sayacını elle ilerletir. */
const use = (who: string, mine: Partial<Counts & { outside: number }>, all: Partial<Counts> = {}, more: object = {}) => {
  const account = db("Account", who);
  account.exec("CREATE TABLE IF NOT EXISTS used (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)");
  const none = { rows: 0, reads: 0, asks: 0 };
  account.prepare("INSERT OR REPLACE INTO used VALUES (1, ?)").run(JSON.stringify({ day: dayOf(Date.now()), mine: { ...none, outside: 0, ...mine }, all: { ...none, ...all }, sizes: {}, allSize: 0, ...more }));
};
const used = (who: string) => JSON.parse(db("Account", who).prepare("SELECT value FROM used").get()!.value as string) as { mine: Counts & { outside: number }; all: Counts; sizes: Record<string, number> };
const refusal = async (answer: Response) => ({ status: answer.status, wait: Number(answer.headers.get("retry-after")), ...((await answer.json()) as { kind: string; until: number }) });
const tomorrow = () => ({ status: 429, until: nextDay(Date.now()), wait: 12 * 60 * 60 });

it("olasılıkla sayılan toplam doğru çıkar", () => {
  let sum = 0;
  for (let i = 0; i < 100; i++) sum += chance(4, 100, () => i / 100);
  expect(sum).toBe(400);
  expect([chance(250, 100, () => 0.49), chance(250, 100, () => 0.5), chance(0, 100, () => 0)]).toEqual([300, 200, 0]);
});

describe("günlük yazma hakkı", () => {
  it("dolunca yalnız yazmak durur; okumak, silinecek alan ve çıkış sürer, gün dönünce açılır", async () => {
    const a = await enter("a");
    use(a.who!, { rows: LIMITS.rows.own - 100 });
    expect((await a.post("apply", batch([page("bir")]), { space: "ilk" })).status).toBe(200);
    use(a.who!, { rows: LIMITS.rows.own });
    expect(await refusal(await a.post("apply", batch([page("iki")]), { space: "ilk" }))).toMatchObject({ kind: "dayLimit", ...tomorrow() });
    for (const work of ["restore", "add", "change"]) expect((await a.post(work, {}, { space: "ilk" })).status, work).toBe(429);
    expect((await a.upload(new TextEncoder().encode("dosya"))).status).toBe(429);
    const seen = (await (await a.post("open")).json()) as { pages: { id: string }[] };
    expect(seen.pages.map(({ id }) => id)).toEqual(["bir"]);
    expect([(await a.post("clean", {}, { space: "ilk" })).status, (await a.post("me")).status, (await a.live()).status]).toEqual([200, 200, 101]);
    vi.setSystemTime(nextDay(Date.now()));
    expect((await a.post("apply", batch([page("iki")]), { space: "ilk" })).status).toBe(200);
  });

  it("bir hesabın dolması öbürünü durdurmaz", async () => {
    const [a, b] = [await enter("a"), await enter("b")];
    use(a.who!, { rows: LIMITS.rows.own, asks: LIMITS.asks.own });
    expect((await a.post("open")).status).toBe(429);
    expect((await b.post("apply", batch([page("b")]), { space: "ilk" })).status).toBe(200);
  });

  it("sunucu yoğunken az kullanan yazmayı sürdürür, çok kullanan bekler; toplam dolunca herkes bekler", async () => {
    const a = await enter("a");
    const write = async () => refusal(await a.post("apply", batch([page("x")]), { space: "ilk" }));
    use(a.who!, { rows: LIMITS.rows.few - 200 }, { rows: LIMITS.rows.busy });
    expect((await write()).status).toBe(200);
    use(a.who!, { rows: LIMITS.rows.few }, { rows: LIMITS.rows.busy - 1000 });
    expect((await write()).status).toBe(200);
    use(a.who!, { rows: LIMITS.rows.few }, { rows: LIMITS.rows.busy });
    expect(await write()).toMatchObject({ kind: "dayFull", ...tomorrow() });
    use(a.who!, {}, { rows: LIMITS.rows.all });
    expect(await write()).toMatchObject({ kind: "dayFull", ...tomorrow() });
    expect((await a.post("open")).status).toBe(200);
  });

  it("aynı anda gelen büyük istekler sınırı birlikte aşamaz", async () => {
    const a = await enter("a");
    const big = (n: number) => batch(Array.from({ length: 900 }, (_, i) => page(`p${n}-${i}`)));
    const answers = await Promise.all(Array.from({ length: 12 }, (_, n) => a.post("apply", big(n), { space: "ilk" })));
    // 900 adım 4505 satır ayırır; ayrılıp kullanılmayan, arkadan gelene kalır.
    expect(answers.filter(({ status }) => status === 429).length).toBeGreaterThanOrEqual(4);
    expect(answers.filter(({ status }) => status === 200).length).toBeGreaterThanOrEqual(4);
    expect(used(a.who!).mine.rows).toBeLessThanOrEqual(LIMITS.rows.own);
  });

  it("aynı anda gelen küçük istekler de aşamaz", async () => {
    const a = await enter("a");
    use(a.who!, { rows: LIMITS.rows.own - 600 });
    const small = (n: number) => batch(Array.from({ length: 40 }, (_, i) => page(`p${n}-${i}`)));
    await Promise.all(Array.from({ length: 60 }, (_, n) => a.post("apply", small(n), { space: "ilk" })));
    const pages = Number(db("Notebook", a.who!).prepare("SELECT count(*) AS n FROM pages").get()!.n);
    expect(pages).toBeGreaterThan(0);
    expect(pages).toBeLessThan(500);
  });

  it("toplam, bütün hesapların yazdığını sayar", async () => {
    const [a, b] = [await enter("a"), await enter("b")];
    for (const [who, n] of [[a, 300], [b, 200]] as const) expect((await who.post("apply", batch(Array.from({ length: n }, (_, i) => page(`p${i}`))), { space: "ilk" })).status).toBe(200);
    const total = db("Depot", "depo").prepare("SELECT rows FROM days").get()!.rows as number;
    expect(total).toBeGreaterThanOrEqual(2500);
    expect(total).toBe(used(a.who!).mine.rows + used(b.who!).mine.rows);
  });
});

describe("günlük istek ve okuma hakkı", () => {
  it.each(["asks", "reads"] as const)("%s dolunca her şey durur; çıkmak ve hesabı silmek sürer", async (kind) => {
    const a = await enter("a");
    use(a.who!, { [kind]: LIMITS[kind].own - 1 });
    expect((await a.post("open")).status).toBe(200);
    use(a.who!, { [kind]: LIMITS[kind].own });
    expect(await refusal(await a.post("open"))).toMatchObject({ kind: "dayLimit", ...tomorrow() });
    // Sonraki istekler hesap nesnesine hiç sorulmaz.
    const asked = vi.spyOn(world.objects.get(`Account ${a.who}`)!, "fetch");
    for (const work of ["me", "open", "list"]) expect((await a.post(work)).status, work).toBe(429);
    expect((await a.live()).status).toBe(429);
    expect(asked).not.toHaveBeenCalled();
    expect((await a.post("signOut")).status).toBe(200);
  });

  it("istekler sayılır", async () => {
    const a = await enter("a");
    use(a.who!, {});
    vi.spyOn(Math, "random").mockReturnValue(0);
    await a.post("list");
    expect(used(a.who!).mine.asks).toBe(LIMITS.asks.step);
  });

  it("sekmenin gönderdiği uydurma ileti bağlantıyı kapatır", async () => {
    const a = await enter("a");
    const live = await a.live();
    const { Notebook } = await import("../server/src/notebook");
    Notebook.prototype.webSocketMessage(live.webSocket as unknown as WebSocket);
    expect(live.webSocket!.closed).toBe(true);
  });
});

/** Mühürden önceki sürümün verdiği belirteç: rastgele 43 harf, hesapta yalnız özeti vardır. */
async function olden(who: string, table: "sessions" | "apps", until = Date.now() + 20 * 24 * 60 * 60 * 1000) {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  const account = db("Account", who);
  if (table === "sessions") account.prepare("INSERT INTO sessions VALUES (?, 'ayse@ornek.test', ?)").run(hash, until);
  else {
    account.exec("CREATE TABLE IF NOT EXISTS apps (hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL, made INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
    account.prepare("INSERT INTO apps VALUES (?, ?, 'ayse@ornek.test', 'Mac', 1, ?)").run(hash, hash.slice(0, 20), until);
  }
  return `${who}.${token}`;
}
const asApp = (text: string, who: string) => world.server.fetch(new Request(`${SITE}/api/me`, { method: "POST", headers: { authorization: `Bearer ${text}`, "x-person": who, "x-app": "1", "content-type": "application/json", "content-length": "2" }, body: "{}" }), world.env);
const asCookie = (text: string) => {
  const browser = new Browser(world);
  browser.cookies.set("__Host-mindfern", text);
  return browser.post("me");
};

describe("mühürden önce verilmiş oturumlar", () => {
  // Kapının belleği sınamalar arasında kalır; her biri yeni bir süreyle başlar.
  let later = Date.now();
  beforeEach(() => void vi.setSystemTime((later += 2 * OLD_MISSES.within)));

  it("girmiş tarayıcı ve bağlı Mac düşmez; süresi geçmiş ve başka işin belirteci geçmez", async () => {
    const { who } = await enter("a");
    const [cookie, app] = [await olden(who!, "sessions"), await olden(who!, "apps")];
    expect([(await asCookie(cookie)).status, (await asApp(app, who!)).status]).toEqual([200, 200]);
    expect([(await asCookie(app)).status, (await asApp(cookie, who!)).status]).toEqual([401, 401]);
    expect((await asCookie(await olden(who!, "sessions", Date.now() - 1))).status).toBe(401);
    // Çıkınca biter.
    db("Account", who!).exec("DELETE FROM sessions");
    expect((await asCookie(cookie)).status).toBe(401);
  });

  it("son tarihten sonra hiçbiri geçmez; yeni verilen geçer", async () => {
    const a = await enter("a");
    const app = await olden(a.who!, "apps", OLD_UNTIL * 2);
    vi.setSystemTime(OLD_UNTIL - 1);
    expect((await asApp(app, a.who!)).status).toBe(200);
    vi.setSystemTime(OLD_UNTIL);
    expect((await asApp(app, a.who!)).status).toBe(401);
    expect((await (await enter("a")).post("me")).status).toBe(200);
  });

  it("uydurma belirteç selinde az sayıda sorulur; tanınan oturum çalışır, tanınmayana oturum kapandı denmez", async () => {
    const { who } = await enter("a");
    const [known, unknown] = [await olden(who!, "apps"), await olden(who!, "apps")];
    expect((await asApp(known, who!)).status).toBe(200);
    const before = world.objects.size;
    for (let i = 0; i < 40; i++) {
      const status = (await asCookie(`${i.toString(16).padStart(64, "0")}.${"A".repeat(43)}`)).status;
      expect(status).toBe(i < OLD_MISSES.most ? 401 : 503);
    }
    expect(world.objects.size - before).toBeLessThanOrEqual(OLD_MISSES.most);
    expect((await asApp(known, who!)).status).toBe(200);
    const held = await asApp(unknown, who!);
    expect([held.status, held.headers.get("retry-after")]).toEqual([503, "60"]);
    vi.setSystemTime(Date.now() + 2 * OLD_MISSES.within);
    expect((await asApp(unknown, who!)).status).toBe(200);
  });
});

it("geçiş süresi bitince uydurma çerez ve belirteç hiçbir nesneye sorulmaz", async () => {
  const a = await enter("a");
  vi.setSystemTime(OLD_UNTIL);
  const [owner, token] = [a.who!, a.cookies.get("__Host-mindfern")!.split(".")[1]!];
  const before = world.objects.size;
  const asked = [...world.objects.values()].map((each) => vi.spyOn(each, "fetch"));
  const x = new Browser(world);
  for (const cookie of [`${owner}.${"A".repeat(43)}`, `${"0".repeat(64)}.${token}`, `${owner}.${token.slice(0, -2)}AA`]) {
    x.cookies.set("__Host-mindfern", cookie);
    expect((await x.post("me")).status).toBe(401);
  }
  // Çerez, uygulama belirteci yerine geçmez.
  const app = await world.server.fetch(new Request(`${SITE}/api/me`, { method: "POST", headers: { authorization: `Bearer ${owner}.${token}`, "x-app": "1", "content-type": "application/json", "content-length": "2" }, body: "{}" }), world.env);
  expect(app.status).toBe(401);
  for (const each of asked) expect(each).not.toHaveBeenCalled();
  expect(world.objects.size).toBe(before);
});

it("yer imi: günlük hak dolunca durur, notlar etkilenmez", async () => {
  const a = await enter("a");
  const ask = () => a.post("outside", { url: "http://127.0.0.1/", kind: "page" });
  use(a.who!, { outside: OUTSIDE_A_DAY - 1 });
  expect((await ask()).status).toBe(422);
  expect(used(a.who!).mine.outside).toBe(OUTSIDE_A_DAY);
  expect(await refusal(await ask())).toMatchObject({ kind: "dayLimit", ...tomorrow() });
  expect((await a.post("apply", batch([page("x")]), { space: "ilk" })).status).toBe(200);
});

it("dosya yükleme: hesabın ve sunucunun günlük hakkı", async () => {
  const a = await enter("a");
  const add = (text: string) => a.upload(new TextEncoder().encode(text));
  expect((await add("bir")).status).toBe(200);
  const depot = db("Depot", "depo");
  depot.prepare("UPDATE uploads SET count = ?").run(UPLOADS.own - 1);
  expect((await add("iki")).status).toBe(200);
  expect(await refusal(await add("üç"))).toMatchObject({ kind: "dayLimit", ...tomorrow() });
  depot.exec("DELETE FROM uploads");
  depot.prepare("UPDATE days SET uploads = ?").run(UPLOADS.all);
  expect(await refusal(await add("üç"))).toMatchObject({ kind: "dayFull", ...tomorrow() });
  expect(world.bucket.kept.size).toBe(2);
  vi.setSystemTime(nextDay(Date.now()));
  expect((await add("üç")).status).toBe(200);
});

it("alan sayısı sınırlıdır", async () => {
  const a = await enter("a");
  for (let i = 1; i < MOST_SPACES; i++) expect((await a.post("add", { id: `alan-${i}`, name: "A", icon: null })).status).toBe(200);
  const more = await a.post("add", { id: "fazla", name: "A", icon: null });
  expect([more.status, ((await more.json()) as { kind: string }).kind]).toEqual([422, "full"]);
});

describe("notların yeri", () => {
  const long = "uzun yazı ".repeat(30_000);
  it("dolunca büyüten kayıt geri çevrilir, küçük düzeltme ve silme geçer; silince yer açılır", async () => {
    const a = await enter("a");
    expect((await a.post("apply", batch([page("x"), written("x", long)]), { space: "ilk" })).status).toBe(200);
    // Öbür alanlar hesabın yerini doldurmuş.
    use(a.who!, {}, {}, { sizes: { baska: NOTES.own } });
    const grow = (await (await a.post("apply", batch([page("y"), written("y", long)]), { space: "ilk" })).json()) as { results: { problem?: { kind: string } }[] };
    expect(grow.results[0]!.problem?.kind).toBe("notesFull");
    const apply = async (ops: Op[]) => ((await (await a.post("apply", batch(ops), { space: "ilk" })).json()) as { results: { problem?: object }[] }).results[0]!.problem;
    expect(await apply([written("x", "kısa düzeltme")])).toBeUndefined();
    expect(await apply([{ op: "put", table: "pages", id: "x", set: { trashed_at: 1 } }, { op: "erase", table: "pages", ids: ["x"] }])).toBeUndefined();
  });
  it("sunucunun yeri dolunca kimse büyüyemez; büyüklük hesaba bildirilir", async () => {
    const a = await enter("a");
    expect((await a.post("apply", batch([page("x"), written("x", "ş".repeat(700_000))]), { space: "ilk" })).status).toBe(200);
    expect(used(a.who!).sizes.ilk).toBeGreaterThan(1_000_000);
    expect(Number(db("Depot", "depo").prepare("SELECT sum(bytes) AS n FROM accounts").get()!.n)).toBe(used(a.who!).sizes.ilk);
    use(a.who!, {}, {}, { sizes: used(a.who!).sizes, allSize: NOTES.all });
    const grow = (await (await a.post("apply", batch([page("y"), written("y", long)]), { space: "ilk" })).json()) as { results: { problem?: { kind: string } }[] };
    expect(grow.results[0]!.problem?.kind).toBe("notesFull");
  });
});

it("yedek, bugünkü hakka sığmıyorsa hiç başlamaz", async () => {
  const a = await enter("a");
  const backup = { app: "mindfern", v: 1, pages: Array.from({ length: 200 }, (_, i) => ({ id: `y${i}`, title: "", trashed_at: null })), contents: [] };
  use(a.who!, { rows: LIMITS.rows.own - 1000 });
  expect(await refusal(await a.post("restore", { backup }, { space: "ilk" }))).toMatchObject({ kind: "dayLimit", ...tomorrow() });
  expect(db("Notebook", a.who!).prepare("SELECT count(*) AS n FROM pages").get()!.n).toBe(0);
  use(a.who!, {});
  expect((await a.post("restore", { backup }, { space: "ilk" })).status).toBe(200);
  const big = { ...backup, pages: Array.from({ length: LIMITS.rows.own / 5 }, (_, i) => ({ id: `z${i}`, title: "", trashed_at: null })) };
  const answer = await a.post("restore", { backup: big }, { space: "ilk" });
  expect([answer.status, ((await answer.json()) as { kind: string }).kind]).toEqual([422, "full"]);
});

describe("yeni hesaplar", () => {
  const join = async (sub: string) => {
    const one = new Browser(world);
    const to = (await one.fetch(await one.ask({ ...PEOPLE.yabanci, sub, email: `${sub}@ornek.test` }))).headers.get("location");
    return { to, in: one.cookies.has("__Host-mindfern") };
  };
  const [come, full] = [{ to: "/", in: true }, { to: "/?giris=dolu", in: false }];
  beforeEach(() => void (world.env.OPEN_TO_ALL = "acik"));

  it("günlük ve toplam sınır yeni geleni durdurur; hesabı olan ve listedeki girer", async () => {
    expect(await join("n1")).toEqual(come);
    const depot = db("Depot", "depo");
    depot.prepare("UPDATE days SET joined = ?").run(ACCOUNTS.aDay - 1);
    expect(await join("n2")).toEqual(come);
    expect(await join("n3")).toEqual(full);
    expect(await join("n1")).toEqual(come);
    await enter("a");
    vi.setSystemTime(nextDay(Date.now()));
    expect(await join("n3")).toEqual(come);
    const add = depot.prepare("INSERT INTO accounts (person, owner) VALUES (?, ?)");
    for (let i = Number(depot.prepare("SELECT count(*) AS n FROM accounts").get()!.n); i < ACCOUNTS.most; i++) add.run(`dolgu${i}`, `dolgu${i}`);
    expect(await join("n4")).toEqual(full);
    expect(await join("n3")).toEqual(come);
    await enter("b");
  });

  it("anahtar: yalnız tam sözle herkese açılır; kapalıyken ve liste boşken kimse giremez", async () => {
    const shut = { to: "/?giris=izinsiz", in: false };
    for (const value of [undefined, "", "kapali", "true", "1", "evet", "ACIK", " acik"]) {
      world.env.OPEN_TO_ALL = value;
      for (const list of [undefined, "", "ayse@ornek.test"]) {
        world.env.ALLOWED_EMAILS = list;
        expect(await join("n1"), `${value} ${list}`).toEqual(shut);
      }
    }
    world.env.OPEN_TO_ALL = "acik";
    world.env.ALLOWED_EMAILS = "";
    expect(await join("n1")).toEqual(come);
  });

  it("anahtar kapatılınca listede olmayanın açık oturumu da geçmez", async () => {
    const one = new Browser(world);
    await one.fetch(await one.ask(PEOPLE.yabanci));
    expect((await one.post("me")).status).toBe(200);
    world.env.OPEN_TO_ALL = "kapali";
    expect((await one.post("me")).status).toBe(401);
  });
});
