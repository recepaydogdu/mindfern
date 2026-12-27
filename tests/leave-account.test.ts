// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashOf } from "../server/src/google";
import { ACCOUNTS, nextDay } from "../server/src/limits";
import type { Op } from "../src/store/types";
import { Browser, cloud, type Cloud } from "./cloud";
import { PEOPLE } from "./worker/google";

/* "Hesabımı sil": her şey silinir, yarıda kesilirse sürer, başkasınınkine dokunulmaz. Notlar uydurmadır. */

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
const bytes = (text: string) => new TextEncoder().encode(text);
/** İki alanı, bir silinmiş alanı, notları ve dosyaları olan kişi. */
async function filled(name: "a" | "b") {
  const one = new Browser(world);
  await one.enter(name);
  await one.post("open");
  for (const id of ["ikinci", "silinen"]) expect((await one.post("add", { id: `${name}-${id}`, name: id, icon: null })).status).toBe(200);
  for (const space of ["ilk", `${name}-ikinci`, `${name}-silinen`]) {
    expect((await one.post("apply", batch([{ op: "put", table: "pages", id: `${name}-sayfa`, set: { title: `${name} gizli` } }]), { space })).status).toBe(200);
    expect((await one.upload(bytes(`${name} ${space}`), "a.txt", { space })).status).toBe(200);
  }
  expect((await one.post("delete", { id: `${name}-silinen`, from: "ilk" })).status).toBe(200);
  return one;
}
const mine = (who: string) => [...world.objects].filter(([name]) => name.includes(who));
const tables = (who: string) => mine(who).flatMap(([name, { db }]) => db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((table) => `${name} ${table.name}`));
const files = (who: string) => [...world.bucket.kept.keys()].filter((key) => key.startsWith(who));
const depot = (who: string) => {
  const { db } = world.objects.get("Depot depo")!;
  return ["files", "totals", "accounts", "uploads", "leaving"].flatMap((table) => db.prepare(`SELECT * FROM ${table} WHERE owner = ?`).all(who).map(() => table));
};
const everything = (who: string) => JSON.stringify([mine(who).map(([name, { db }]) => [name, (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'search%'").all() as { name: string }[]).filter(({ name }) => name !== "used").map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()])]), files(who)]);
const ring = async (who: string) => {
  const account = world.objects.get(`Account ${who}`)!;
  expect(account.alarm).toBeDefined();
  vi.setSystemTime(account.alarm!);
  account.alarm = undefined;
  await account.ring();
};
const remove = async (one: Browser) => {
  const answer = await one.post("deleteAccount", { sure: true });
  return { status: answer.status, ...((await answer.json()) as { done?: boolean }) };
};
const pages = async (one: Browser) => ((await (await one.post("open")).json()) as { pages: object[] }).pages.length;

it("onaysız istek hiçbir şeyi silmez; uygulamanın belirteciyle silinemez", async () => {
  const a = await filled("a");
  const before = everything(a.who!);
  for (const body of [{}, { sure: false }, { sure: "true" }, { sure: 1 }]) expect((await a.post("deleteAccount", body)).status).toBe(400);
  const { APP_WORKS } = await import("../server/src/works");
  expect(APP_WORKS).not.toContain("deleteAccount");
  expect(everything(a.who!)).toBe(before);
});

it("silinen sayfanın haberi, hesap silindi haberi sanılmaz; bağlantı açık kalır", async () => {
  const a = await filled("a");
  const live = await a.live("ilk");
  await a.post("apply", batch([{ op: "put", table: "pages", id: "a-sayfa", set: { trashed_at: 1 } }, { op: "erase", table: "pages", ids: ["a-sayfa"] }]), { space: "ilk" });
  expect(live.webSocket!.sent.at(-1)).toMatchObject({ erased: [["pages", "a-sayfa"]] });
  expect([live.webSocket!.closed, live.webSocket!.sent.some((news) => "accountGone" in news)]).toEqual([false, false]);
});

it("bütün alanlar, dosyalar ve oturumlar silinir; başka hesaba dokunulmaz; aynı kişi boş defterle döner", async () => {
  const [a, b] = [await filled("a"), await filled("b")];
  const other = new Browser(world);
  await other.enter("a");
  const old = a.who!;
  expect(other.who).toBe(old);
  const lives = [await a.live("ilk"), await other.live("a-ikinci")];
  const [theirs, stranger] = [everything(b.who!), await b.live("ilk")];
  const last = a.cookies.get("__Host-mindfern")!;

  expect(await remove(a)).toEqual({ status: 200, done: true });
  expect(a.cookies.has("__Host-mindfern")).toBe(false);
  expect(files(old)).toEqual([]);
  // Yalnız silmenin kendi kaydı durur; ikinci bakıştan sonra o da kalmaz.
  expect(tables(old)).toEqual([`Account ${old} leaving`]);
  expect(depot(old)).toEqual(["totals", "uploads", "leaving"]);
  for (const live of lives) expect([live.webSocket!.sent.some((news) => news.accountGone === true), live.webSocket!.closed]).toEqual([true, true]);
  a.cookies.set("__Host-mindfern", last);
  a.who = old;
  for (const one of [a, other]) for (const work of ["me", "open", "devices", "list"]) expect((await one.post(work)).status, work).toBe(401);
  await ring(old);
  expect(tables(old)).toEqual([]);
  expect(depot(old)).toEqual([]);
  expect(world.objects.get(`Account ${old}`)!.alarm).toBeUndefined();

  expect(everything(b.who!)).toBe(theirs);
  expect([stranger.webSocket!.closed, await pages(b)]).toEqual([false, 1]);

  const again = new Browser(world);
  await again.enter("a");
  expect(again.who).toMatch(/^[0-9a-f]{64}$/);
  expect(again.who).not.toBe(old);
  expect(await pages(again)).toBe(0);
});

describe("yarıda kesilirse", () => {
  it.each([1, 2, 3])("%s. dosya silinmesi tutmazsa çalar saat sürdürür", async (nth) => {
    const a = await filled("a");
    const old = a.who!;
    let count = 0;
    world.bucket.before = (work) => {
      if (work === "delete" && ++count === nth) throw new Error("R2 yok");
    };
    expect(await remove(a)).toEqual({ status: 200, done: false });
    expect(files(old).length).toBeGreaterThan(0);
    // Kalan bitmeden de kişi giremez, yeniden girince eskisini görmez.
    const again = new Browser(world);
    await again.enter("a");
    expect([again.who === old, await pages(again)]).toEqual([false, 0]);
    await ring(old);
    expect(files(old)).toEqual([]);
    await ring(old);
    expect([tables(old), depot(old)]).toEqual([[], []]);
    expect(await pages(again)).toBe(0);
  });

  it("çalar saat de tutmazsa yeniden kurulur; kaybolursa günün ilk kullanımı sürdürür", async () => {
    const [a, b] = [await filled("a"), await filled("b")];
    const old = a.who!;
    world.bucket.before = (work, keys) => {
      if (work === "delete" && keys[0]!.startsWith(old)) throw new Error("R2 yok");
    };
    expect((await remove(a)).done).toBe(false);
    await ring(old);
    expect(files(old)).toHaveLength(3);
    const account = world.objects.get(`Account ${old}`)!;
    expect(account.alarm).toBeGreaterThan(Date.now());
    account.alarm = undefined;
    world.bucket.before = () => {};
    vi.setSystemTime(nextDay(Date.now()));
    vi.spyOn(Math, "random").mockReturnValue(0);
    await b.post("open");
    expect(files(old)).toEqual([]);
    await ring(old);
    expect([tables(old), depot(old)]).toEqual([[], []]);
    expect(await pages(b)).toBe(1);
  });

  it("günün ilk kaydı silmenin ortasında yazılırsa hesap ile depo birbirini beklemez", async () => {
    const a = await filled("a");
    vi.setSystemTime(nextDay(Date.now()));
    const random = vi.spyOn(Math, "random").mockReturnValue(0.9999);
    const depot = world.objects.get("Depot depo")!;
    const { fetch } = depot;
    depot.fetch = (request) => {
      if (request.url.endsWith("/leave")) random.mockReturnValue(0);
      return fetch(request);
    };
    expect(await remove(a)).toEqual({ status: 200, done: true });
    expect(files(a.who!)).toEqual([]);
  });

  it("silinirken yolda olan yükleme sahipsiz dosya bırakmaz", async () => {
    const a = await filled("a");
    const old = a.who!;
    let removing: Promise<unknown> | undefined;
    world.bucket.before = async (work) => {
      if (work !== "put") return;
      removing ??= remove(a);
      await new Promise((done) => setTimeout(done, 50));
    };
    await a.upload(bytes("yolda"), "yolda.txt");
    await removing;
    await ring(old);
    expect([files(old), tables(old), depot(old)]).toEqual([[], [], []]);
  });

  it("silerken gelen yazı ve açma isteği defteri geri getirmez", async () => {
    const a = await filled("a");
    const old = a.who!;
    const tried: Promise<Response>[] = [];
    world.bucket.before = (work) => {
      if (work === "delete") tried.push(a.post("open"), a.post("apply", batch([{ op: "put", table: "pages", id: "yeni", set: { title: "yeni" } }]), { space: "ilk" }), a.post("add", { id: "yeni", name: "y", icon: null }));
    };
    await remove(a);
    expect(new Set((await Promise.all(tried)).map(({ status }) => status))).toEqual(new Set([401]));
    await ring(old);
    expect(tables(old)).toEqual([]);
  });
});

it("eski hesap kimliğiyle tanınır; silince o da yenisiyle değişir", async () => {
  // Hesaplar listesi gelmeden önce kimlik kişiden türüyordu.
  const old = await hashOf("google:1001");
  const { db } = (world.env.ACCOUNT.getByName(old), world.objects.get(`Account ${old}`)!);
  db.exec("CREATE TABLE sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
  const a = await filled("a");
  expect(a.who).toBe(old);
  await remove(a);
  await ring(old);
  await a.enter("a");
  expect(a.who).not.toBe(old);
  expect(await pages(a)).toBe(0);
});

it("silip yeniden açarak günlük hak yenilenemez", async () => {
  world.env.OPEN_TO_ALL = "acik";
  const one = new Browser(world);
  for (let i = 0; i < ACCOUNTS.again; i++) {
    await one.enter("yabanci");
    expect((await remove(one)).status).toBe(200);
  }
  expect((await one.fetch(await one.ask(PEOPLE.yabanci))).headers.get("location")).toBe("/?giris=dolu");
  vi.setSystemTime(nextDay(Date.now()));
  expect((await one.fetch(await one.ask(PEOPLE.yabanci))).headers.get("location")).toBe("/");
});
