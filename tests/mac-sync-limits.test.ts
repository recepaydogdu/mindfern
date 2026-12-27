// @vitest-environment node
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Counts, dayOf, LIMITS, NOTES, nextDay, UPLOADS } from "../server/src/limits";
import { erase, type Mac, OLD, put, type Setup, setup, write } from "./mac-sync";

/*
 * Günlük hak ve not yeri dolunca Mac ne yapar? `npm run test:sync` ile çalışır. `MINDFERN_SYNC_BINARY` verilirse aynı
 * sınamalar daha eski bir sürümle koşulur: o sürüm nedeni bilmez ama hiçbir yazıyı kaybetmemelidir.
 */
const ready = process.env.MINDFERN_SYNC !== undefined && !process.env.MINDFERN_SERVER;

let all: Setup;
afterEach(async () => {
  vi.useRealTimers();
  await all.close();
});

const pause = (time: number) => new Promise((done) => setTimeout(done, time));
const until = async (done: () => Promise<boolean> | boolean, most = 15_000) => {
  for (const from = Date.now(); !(await done()); await pause(100)) if (Date.now() - from > most) throw new Error("beklenen olmadı");
};
const account = () => all.road.world!.objects.get(`Account ${all.web.who}`)!.db;
/** Hesabın sayacı ve kapladığı yer. */
const use = (mine: Partial<Counts>, sizes: Record<string, number> = {}) => {
  const none = { rows: 0, reads: 0, asks: 0 };
  account().exec("CREATE TABLE IF NOT EXISTS used (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)");
  account().prepare("INSERT OR REPLACE INTO used VALUES (1, ?)").run(JSON.stringify({ day: dayOf(Date.now()), mine: { ...none, outside: 0, ...mine }, all: none, sizes, allSize: 0 }));
};
const full = () => use({}, { baska: NOTES.own - 1000 });
const long = (letter: string, size = 200_000) => `${letter} `.repeat(size / 2);
const sent = () => all.road.asked.filter((work) => work === "apply").length;

/** Bağlı ve eşit bir Mac; web'de de açık. */
async function start(...ops: object[]) {
  all = await setup("bir");
  const mac = all.macs[0]!;
  await mac.apply(put("a", { title: "Sayfa" }), write("a", ["ilk"]), ...ops);
  await mac.sign();
  await mac.link();
  const said = await mac.rounds();
  expect([said.status?.state, said.status?.fault]).toEqual(["on", null]);
  const [[space]] = (await mac.sql<string[][]>("SELECT space FROM cloud")) as [[string]];
  await all.web.open(space);
  all.road.asked = [];
  return mac;
}
/** Yeni sürüm bekletileni kendisi bilir; eskisi her seferinde yeniden dener. */
const again = async (mac: Mac) => {
  await mac.retry();
  return (await mac.rounds()).status!;
};
const even = async (mac: Mac) => {
  await all.web.sync();
  const [here, there] = [await mac.state(), await all.web.state()];
  expect(here).toEqual(there);
};

describe.skipIf(!ready)("sınıra gelen Mac", () => {
  it.skipIf(OLD)("yazma hakkı dolunca buradaki bekler, web'deki yine gelir, boşuna istek çıkmaz; hak yenilenince kendiliğinden sürer", { timeout: 40_000 }, async () => {
    const mac = await start();
    vi.useFakeTimers({ toFake: ["Date"], now: nextDay(Date.now()) - 3000 });
    use({ rows: LIMITS.rows.own });
    await mac.apply(write("a", ["bekleyen"]), put("b", { title: "Bekleyen" }));
    const from = performance.now();
    await mac.work();
    await until(async () => (await mac.rounds()).status?.fault === "dayLimit");
    const { status } = await mac.rounds();
    // Ekranda söylenen an hakkın yenilendiği andır.
    expect(Math.abs(status!.until! - (performance.timeOrigin + from + 3000))).toBeLessThan(6000);
    expect(status!.waiting).toBe(true);
    // Yazmayı sürdürmek ve Mindfern'e dönmek yeni gönderim denemesi doğurmaz.
    const before = sent();
    await mac.apply(write("a", ["bekleyen", "sonra yazılan"]));
    await mac.front(false);
    await mac.front(true);
    vi.setSystemTime(Date.now() + 4000);
    await until(async () => (await all.web.words_("a")).length === 2);
    expect(sent() - before).toBeLessThanOrEqual(3);
    await until(async () => (await mac.rounds()).status!.fault === null);
    await even(mac);
    // Çakışma sayılmamıştır.
    expect((await all.web.history("a")).flatMap(({ words }) => words)).not.toContain("bekleyen");
  });

  it.skipIf(OLD)("beklerken web'de yazılan iner; aynı yerde iki yan da yazdıysa hiçbiri kaybolmaz", async () => {
    const mac = await start(put("b", { title: "B" }), write("b", ["b"]), put("c", { title: "C" }), write("c", ["c"]));
    await all.web.sync();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    use({ rows: LIMITS.rows.own });
    await mac.apply(write("a", ["Mac'te"]), put("a", { title: "Mac adı" }), erase(["c"]));
    expect((await again(mac)).fault).toBe("dayLimit");
    // Web'e yazabilen başka bir cihaz: sayaç o sırada boş olsun.
    use({});
    await all.web.write("b", ["web'de"]);
    await all.web.write("a", ["web'de de"]);
    await all.web.write("c", ["silinirken yazıldı"]);
    await all.web.sync();
    use({ rows: LIMITS.rows.own });
    const before = sent();
    // Kişi istemeden de dinler.
    await mac.front(false);
    await mac.front(true);
    expect((await mac.rounds()).status!.fault).toBe("dayLimit");
    expect(sent()).toBe(before);
    expect(await mac.words("b")).toEqual(["web'de"]);
    expect(await mac.words("a")).toEqual(["Mac'te"]);
    vi.setSystemTime(nextDay(Date.now()));
    expect((await again(mac)).fault).toBeNull();
    await mac.rounds();
    await even(mac);
    const everywhere = [...(await all.web.words_("a")), ...(await all.web.history("a")).flatMap(({ words }) => words)];
    expect(everywhere).toEqual(expect.arrayContaining(["Mac'te", "web'de de"]));
    expect(await mac.words("c")).toEqual(["silinirken yazıldı"]);
  });

  it("okuma hakkı da dolunca bütün istekler durur; hiçbir yazı kaybolmaz, bağ kopmaz", async () => {
    const mac = await start();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    use({ asks: LIMITS.asks.own });
    await mac.apply(write("a", ["bekleyen"]));
    expect((await again(mac)).fault).toBe(OLD ? "busy" : "dayLimit");
    all.road.asked = [];
    if (!OLD) {
      for (let i = 0; i < 3; i++) await mac.front(false), await mac.front(true), await mac.rounds();
      expect(all.road.asked).toEqual([]);
    }
    expect(await mac.words("a")).toEqual(["bekleyen"]);
    vi.setSystemTime(nextDay(Date.now()));
    expect(await again(mac)).toMatchObject({ fault: null, state: "on" });
    await even(mac);
    expect(await all.web.words_("a")).toEqual(["bekleyen"]);
  });

  it("yazma hakkı dolu bir günün ardından, eski sürüm de olsa, her şey gider", async () => {
    const mac = await start(put("b", { title: "B" }), write("b", ["b"]));
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    use({ rows: LIMITS.rows.own });
    await mac.apply(write("a", ["bir"]), erase(["b"]));
    for (let i = 0; i < 4; i++) {
      expect((await again(mac)).fault).toBe(OLD ? "busy" : "dayLimit");
      await mac.apply(write("a", ["bir", `${i}`]), put(`y${i}`, { title: `Y${i}` }));
    }
    vi.setSystemTime(nextDay(Date.now()));
    expect((await again(mac)).fault).toBeNull();
    await mac.rounds();
    await even(mac);
    expect(await all.web.words_("a")).toEqual(["bir", "3"]);
    expect((await mac.state()).pages.map(({ id }) => id).filter((id) => !/^\w+$/.test(id) || id === "b")).toEqual([]);
  });

  it("not yeri dolunca sığmayan bekler, hak boşa yenmez; yer açılınca gider", async () => {
    const mac = await start();
    full();
    await mac.apply(put("b", { title: "Büyük" }), write("b", [long("b")]), write("a", ["küçük düzeltme"]));
    const rows = () => (JSON.parse(account().prepare("SELECT value FROM used").get()!.value as string) as { mine: Counts }).mine.rows;
    expect((await again(mac)).fault).toBe(OLD ? "busy" : "notesFull");
    if (!OLD) {
      expect(await all.web.words_("a")).toEqual(["küçük düzeltme"]);
      // Yalnız dinlenir; yazmayı sürdürmek yeniden denetmez.
      const before = sent();
      await mac.apply(write("a", ["küçük düzeltme", "daha"]));
      await mac.front(false);
      await mac.front(true);
      expect((await mac.rounds()).status!.fault).toBe("notesFull");
      expect(sent()).toBe(before);
    }
    const before = rows();
    for (let i = 0; i < 10; i++) expect((await again(mac)).fault).toBe(OLD ? "busy" : "notesFull");
    expect(rows() - before).toBeLessThan(500);
    expect(await mac.words("b")).toEqual([long("b")]);
    use({});
    expect(await again(mac)).toMatchObject({ fault: null, stuck: [] });
    await even(mac);
  });

  it.skipIf(OLD)("not yeri doluyken silmek geçer, açılan yerle kalanı kendiliğinden gider", async () => {
    const mac = await start(put("çöp", { title: "Eski" }), write("çöp", [long("e", 400_000)]));
    full();
    await mac.apply(put("b", { title: "Büyük" }), write("b", [long("b", 100_000)]));
    expect((await again(mac)).fault).toBe("notesFull");
    use({}, { baska: NOTES.own - 900_000 });
    await mac.apply(erase(["çöp"]));
    await mac.work();
    await until(async () => (await mac.rounds()).status!.fault === null);
    await even(mac);
    expect(await all.web.words_("b")).toEqual([long("b", 100_000)]);
  }, 30_000);

  it.skipIf(OLD)("bugünkü dosya hakkı dolunca yazılar sürer, dosya bekler ve hak yenilenince gider", async () => {
    const mac = await start();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const depot = all.road.world!.objects.get("Depot depo")!.db;
    depot.prepare("INSERT OR REPLACE INTO uploads (owner, day, count) VALUES (?, ?, ?)").run(all.web.who, dayOf(Date.now()), UPLOADS.own);
    const path = join(mac.program.dir, "resim");
    writeFileSync(path, randomBytes(1000));
    const id = await mac.file(path, "resim.bin");
    await mac.apply({ op: "content", id: "a", content: { v: 1, blocks: [{ id: "r", type: "image", props: { file: id } }] }, text: "", links: [], tasks: [] });
    expect(await again(mac)).toMatchObject({ fault: "filesLimit", waiting: false, files: { waiting: 1 } });
    const files = () => all.road.asked.filter((work) => work === "addFile").length;
    const before = files();
    await mac.apply(put("a", { title: "Yeni ad" }));
    await mac.front(false);
    await mac.front(true);
    expect((await mac.rounds()).status).toMatchObject({ fault: "filesLimit", waiting: false });
    expect(files()).toBe(before);
    expect((await all.web.state()).pages.find(({ id }) => id === "a")?.title).toBe("Yeni ad");
    vi.setSystemTime(nextDay(Date.now()));
    expect(await again(mac)).toMatchObject({ fault: null, files: { waiting: 0 } });
  });

  it.skipIf(OLD)("bağlamadan önce kaç gün süreceği ve yazıların sığmayacağı söylenir", async () => {
    all = await setup("bir");
    const mac = all.macs[0]!;
    await mac.sign();
    expect(await mac.preview()).toMatchObject({ days: 0, tight: false });
    await mac.apply(...Array.from({ length: 4000 }, (_, i) => put(`s${i}`, { title: `${i}` })));
    expect(await mac.preview()).toMatchObject({ days: 2, tight: false });
    full();
    await mac.apply(write("s0", [long("s")]));
    expect(await mac.preview()).toMatchObject({ tight: true });
  });

  it.runIf(OLD)("mühürsüz belirteçle bağlı eski Mac, yeni sunucuda oturumunu kaybetmez", async () => {
    const mac = await start();
    const [token, hash] = await (async () => {
      const { createHash } = await import("node:crypto");
      const plain = randomBytes(32).toString("base64url");
      return [plain, createHash("sha256").update(plain).digest("hex")];
    })();
    account().prepare("UPDATE apps SET hash = ?").run(hash);
    mac.token = `${all.web.who}.${token}`;
    await mac.sign();
    await mac.apply(write("a", ["eski belirteçle"]));
    expect((await again(mac)).fault).toBeNull();
    expect(await all.web.words_("a")).toEqual(["eski belirteçle"]);
  });
});
