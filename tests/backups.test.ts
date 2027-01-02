// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BACKUP_AGE, BACKUP_LIMIT, KEPT } from "../server/src/backups";
import { ACCOUNT_LIMIT, HELD_LIMIT, Ledger } from "../server/src/depot";
import { LIMITS, UPLOADS } from "../server/src/limits";
import { restoreParts, wholeBackup } from "../src/store/backup-parts";
import type { Json, Op } from "../src/store/types";
import { Browser, cloud, type Cloud } from "./cloud";
import { sqlOf } from "./sqlite";

/* Kendiliğinden yedek: ne zaman alınır, ne kadar durur, geri yüklenince ne olur. Notlar uydurmadır. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2027, 0, 5, 12);
let world: Cloud;
let a: Browser;
beforeEach(async () => {
  world = cloud();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  a = new Browser(world);
  await a.enter("a");
  await a.post("open");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const id = (text: string) => createHash("sha256").update(text).digest("hex");
const doc = (words: string, file?: string) => ({ v: 1, blocks: [{ id: "b0", type: "paragraph", text: words }, ...(file ? [{ id: "b1", type: "image", props: { file, name: "r.png" } }] : [])] });
const page = (name: string, set: object = {}): Op => ({ op: "put", table: "pages", id: name, set: { title: name, ...set } }) as Op;
const text = (name: string, words: string, file?: string): Op => ({ op: "content", id: name, content: doc(words, file), text: words, links: [], tasks: [] }) as unknown as Op;
const json = async <T>(answer: Promise<Response>) => {
  const got = await answer;
  const said = (await got.json()) as T;
  expect(got.status, JSON.stringify(said)).toBe(200);
  return said;
};
async function write(ops: Op[], space = "ilk") {
  const { results } = await json<{ results: { problem?: unknown }[] }>(a.post("apply", { via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops }] }, { space }));
  for (const { problem } of results) expect(problem).toBeUndefined();
}
const book = (space = "ilk") => world.objects.get(`Notebook ${a.who}${space === "ilk" ? "" : `/${space}`}`)!;
/** Saat kaça kuruluysa oraya gidip çaldırır. */
async function ring(space = "ilk") {
  const { alarm } = book(space);
  expect(alarm).toBeDefined();
  vi.setSystemTime(Math.max(alarm!, Date.now()));
  await book(space).ring();
}
const list = (space = "ilk") => json<{ at: number; size: number }[]>(a.post("backups", {}, { space }));
const day = async (at: number, space = "ilk") => {
  const got = await a.post("backupDay", { at }, { space });
  expect(got.status).toBe(200);
  return (await got.text()).trimEnd().split("\n").map((line) => JSON.parse(line));
};
const stored = () => [...world.bucket.kept.keys()].map((key) => key.split("/").slice(1).join("/")).sort();
const depot = (table: string) => world.objects.get("Depot depo")!.db.prepare(`SELECT * FROM ${table}`).all();
const erase = async (name: string) => {
  await write([page(name, { trashed_at: Date.now() })]);
  await write([{ op: "erase", table: "pages", ids: [name] } as Op]);
};

it("değişiklikten bir saat sonra alınır, günde birden çok alınmaz; değişmeyen günde alınmaz", async () => {
  expect(book().alarm).toBeUndefined();
  await write([page("deniz"), text("deniz", "üç taş")]);
  expect(book().alarm).toBe(START + HOUR);
  await write([text("deniz", "dört taş")]);
  expect(book().alarm).toBe(START + HOUR);
  await ring();
  const [first] = await list();
  expect(first!.at).toBe(START + HOUR);
  expect(first!.size).toBeGreaterThan(50);
  // Yeni değişiklik yoksa saat yalnız eskiyenin silinmesi için kuruludur.
  expect(book().alarm).toBe(first!.at + BACKUP_AGE);
  await write([text("deniz", "beş taş")]);
  expect(book().alarm).toBe(first!.at + DAY);
  await ring();
  expect((await list()).map(({ at }) => at)).toEqual([first!.at + DAY, first!.at]);
  const [part] = await day(first!.at);
  expect(part).toMatchObject({ app: "mindfern", v: 1, pages: [{ id: "deniz" }], contents: [{ page: "deniz", text: "dört taş" }], versions: [] });
});

it("yalnız görünüm ayarı değişince alınmaz; kapatılınca alınmaz, açılınca yeniden alınır", async () => {
  await write([{ op: "put", table: "settings", id: "sidebarWidth", set: { value: 300 } } as Op]);
  expect(book().alarm).toBeUndefined();
  await write([page("a"), { op: "put", table: "settings", id: "backup", set: { value: false } } as Op]);
  await ring();
  expect([await list(), stored(), book().alarm]).toEqual([[], [], undefined]);
  await write([{ op: "put", table: "settings", id: "backup", set: { value: true } } as Op]);
  await write([page("b")]);
  await ring();
  expect(await list()).toHaveLength(1);
});

it("en çok yedi yedek durur; otuz günden eskisi değişiklik olmasa da silinir", async () => {
  for (let i = 0; i < KEPT + 3; i++) {
    await write([page(`p${i}`)]);
    await ring();
  }
  const found = await list();
  expect(found).toHaveLength(KEPT);
  expect(stored()).toHaveLength(KEPT);
  expect(depot("backed")).toHaveLength(KEPT);
  expect((await day(found[0]!.at))[0].pages).toHaveLength(KEPT + 3);
  for (let i = 0; i < KEPT; i++) await ring();
  await a.enter("a");
  expect([await list(), stored(), depot("backed"), book().alarm]).toEqual([[], [], [], undefined]);
});

it("geri yükleme silineni getirir, bugünkü yazıyı ezmez; değişenin eski hâli geçmişe girer", async () => {
  await write([page("silinen"), text("silinen", "eski yazı"), page("değişen"), text("değişen", "dünkü hâl")]);
  await ring();
  const { at } = (await list())[0]!;
  await erase("silinen");
  await write([text("değişen", "bugünkü hâl"), page("yeni"), text("yeni", "yeni yazı")]);
  const [backup] = await day(at);
  expect(await json(a.post("restore", { backup }, { space: "ilk" }))).toMatchObject({ pages: 1, kept: 1, missing_files: 0 });
  const words = async (name: string) => JSON.stringify(await json(a.post("content", { id: name }, { space: "ilk" })));
  expect(await words("silinen")).toContain("eski yazı");
  expect(await words("değişen")).toContain("bugünkü hâl");
  expect(await words("yeni")).toContain("yeni yazı");
  expect(JSON.stringify(await json(a.post("versions", { id: "değişen" }, { space: "ilk" })))).toContain("dünkü hâl");
});

it("yedekte geçen silinmiş dosya bekletilir, yedekle döner, son yedekle birlikte gider", async () => {
  expect((await a.upload(new TextEncoder().encode("resim"), "a.txt", { space: "ilk" })).status).toBe(200);
  const file = id("resim");
  await write([page("a"), text("a", "resimli", file)]);
  await ring();
  const { at } = (await list())[0]!;
  await erase("a");
  // Asıl yeri boştur: tarayıcı dosyayı hâlâ duruyor sanmaz, hesabın yerinden de sayılmaz.
  expect(stored()).toEqual([`ilk/yedek/${at}`, `ilk/yedek/dosya/${file}`]);
  expect((await a.fetch(`/api/file/${file}?space=ilk&who=${a.who}`)).status).toBe(404);
  expect((await a.fetch(`/api/file/${file}?space=ilk&who=${a.who}&old=1`)).status).toBe(200);
  expect(await json(a.post("room", {}))).toMatchObject({ used: 0 });
  const [backup] = await day(at);
  expect(await json(a.post("restore", { backup }, { space: "ilk" }))).toMatchObject({ pages: 1, missing_files: 0 });
  const back = await a.fetch(`/api/file/${file}?space=ilk&who=${a.who}`);
  expect([back.status, await back.text()]).toEqual([200, "resim"]);
  expect(await json(a.post("room", {}))).toMatchObject({ used: 5 });
  // Yeniden silinir; onu anan yedekler eskiyince kopyası da silinir.
  await erase("a");
  for (let i = 0; i < 20 && book().alarm !== undefined; i++) await ring();
  await a.enter("a");
  expect([await list(), stored(), depot("held"), depot("files")]).toEqual([[], [], [], []]);
});

it("yedeği olmayan alanda silinen dosya hemen gider", async () => {
  await a.upload(new TextEncoder().encode("x"), "a.txt", { space: "ilk" });
  await write([page("a"), text("a", "x", id("x"))]);
  await erase("a");
  expect(stored()).toEqual([]);
});

it("başkası yedeği göremez; alan ve hesap silinince yedek ve bekletilen dosya kalmaz", async () => {
  await a.post("add", { id: "ikinci", name: "ikinci", icon: null });
  for (const space of ["ilk", "ikinci"]) {
    await a.upload(new TextEncoder().encode(space), "a.txt", { space });
    await write([page("a"), text("a", "gizli", id(space))], space);
    await ring(space);
    await write([page("a", { trashed_at: 1 }), { op: "erase", table: "pages", ids: ["a"] } as Op], space);
  }
  const { at } = (await list())[0]!;
  const b = new Browser(world);
  await b.enter("b");
  await b.post("open");
  expect(await json(b.post("backups", {}, { space: "ilk" }))).toEqual([]);
  expect((await b.post("backupDay", { at }, { space: "ilk" })).status).toBe(422);
  expect((await b.fetch(`/api/file/${id("ilk")}?space=ilk&who=${b.who}&old=1`)).status).toBe(404);
  for (const wrong of [undefined, "1", "../x", 1, null]) expect((await a.post("backupDay", { at: wrong }, { space: "ilk" })).status).toBe(422);
  expect(stored().filter((key) => key.includes("yedek/dosya/"))).toHaveLength(2);
  expect(stored()).toHaveLength(4);
  await a.post("delete", { id: "ikinci", from: "ilk" });
  await a.post("erase", { id: "ikinci" });
  expect(stored()).toHaveLength(2);
  expect((await a.post("deleteAccount", { sure: true })).status).toBe(200);
  expect([stored(), depot("held"), depot("backed")]).toEqual([[], [], []]);
});

it("alan silinirken süren yedekten artan kalmaz", async () => {
  await a.post("add", { id: "ikinci", name: "ikinci", icon: null });
  await write([page("a"), text("a", "gizli")], "ikinci");
  await a.post("delete", { id: "ikinci", from: "ilk" });
  await a.post("enter", { id: "ilk" });
  await a.post("restoreSpace", { id: "ikinci" });
  let go = () => {};
  world.bucket.before = (work) => (work === "put" ? new Promise<void>((done) => (go = done)) : undefined);
  const { alarm } = book("ikinci");
  vi.setSystemTime(alarm!);
  const ringing = book("ikinci").ring();
  await vi.waitFor(() => expect(depot("backed")).toHaveLength(1));
  await new Promise((done) => setTimeout(done, 20));
  await a.post("delete", { id: "ikinci", from: "ilk" });
  const erased = a.post("erase", { id: "ikinci" });
  await new Promise((done) => setTimeout(done, 20));
  go();
  await Promise.all([ringing, erased]);
  expect([stored(), depot("backed"), book("ikinci").alarm]).toEqual([[], [], undefined]);
});

it("saklanamayan yedek notlara dokunmaz, sonra yeniden denenir; yarım kalanın yeri geri alınır", async () => {
  await write([page("a")]);
  world.bucket.before = (work) => {
    if (work === "put") throw new Error("R2 yok");
  };
  await ring();
  expect(await list()).toEqual([]);
  expect(depot("backed")).toHaveLength(1);
  expect(book().alarm).toBeGreaterThan(Date.now() + HOUR);
  world.bucket.before = () => {};
  await ring();
  expect(await list()).toHaveLength(1);
  expect(depot("backed")).toHaveLength(1);
});

it("yedek alınırken yazılan, ertesi günün yedeğine girer", async () => {
  await write([page("a")]);
  world.bucket.before = async (work) => {
    if (work !== "put") return;
    world.bucket.before = () => {};
    await write([page("b")]);
  };
  await ring();
  expect(book().alarm).toBe((await list())[0]!.at + DAY);
});

it("kopyası yarıda kalan dosya silinmeden önce yeniden kopyalanır", async () => {
  await a.upload(new TextEncoder().encode("resim"), "a.txt", { space: "ilk" });
  await write([page("a"), text("a", "resimli", id("resim"))]);
  await ring();
  world.bucket.before = (work) => {
    if (work === "put") throw new Error("R2 yok");
  };
  await erase("a");
  expect(stored()).toContain(`ilk/${id("resim")}`);
  world.bucket.before = () => {};
  await a.post("clean", {}, { space: "ilk" });
  expect(stored()).toContain(`ilk/yedek/dosya/${id("resim")}`);
  expect(stored()).not.toContain(`ilk/${id("resim")}`);
});

it("yer sınırları: hesabın yedekleri ve bekletilenler sınırı aşmaz, kişinin 40 MB'ına dokunmaz", () => {
  const ledger = new Ledger(sqlOf(new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:")));
  const MB = 1024 * 1024;
  const file = (owner: string, name: string, size: number) => ledger["sql"].run("INSERT INTO files VALUES (?, 'ilk', ?, ?)", owner, name, size);
  const sizes = (table: string, owner?: string) => (ledger["sql"].run(`SELECT owner, size FROM ${table}`) as { owner: string; size: number }[]).filter((row) => !owner || row.owner === owner).reduce((sum, { size }) => sum + size, 0);
  expect(ledger.back("a", "ilk", "1", BACKUP_LIMIT.own, 0)).toBe("ok");
  // Eskileri silmek yetecekse önce onlar gider; en yeni yedek, yenisi konana kadar durur.
  expect(ledger.back("a", "ilk", "2", MB, MB)).toBe("free");
  expect(ledger.back("a", "ilk", "2", MB, 0)).toBe("ok");
  expect(ledger.back("b", "ilk", "1", BACKUP_LIMIT.own + 1, 5 * MB)).toBe("no");
  for (let i = 0; i < 100; i++) ledger.back(`k${i}`, "ilk", "1", BACKUP_LIMIT.own, 0);
  expect(sizes("backed")).toBeLessThanOrEqual(BACKUP_LIMIT.all);
  // Sunucu doluysa, kendi eskilerini silmesi yetmeyecek olanın yedeklerine dokunulmaz.
  expect(ledger.back("yeni", "ilk", "2", BACKUP_LIMIT.own, 100)).toBe("no");
  file("a", "x", HELD_LIMIT.own);
  file("a", "y", 1);
  expect(ledger.hold("a", "ilk", ["x", "y", "yok"])).toEqual(["x"]);
  expect(ledger.room("a")).toEqual({ used: 0, left: ACCOUNT_LIMIT });
  // Toplam, satırların kendisiyle hep aynıdır.
  for (const table of ["held", "backed"] as const) expect(ledger["sum"](table, "a")).toBe(sizes(table, "a"));
  ledger.unhold("a", "ilk", ["x", "yok"]);
  ledger.unback("a", "ilk", ["1"]);
  for (const table of ["held", "backed"] as const) expect([ledger["sum"](table, "a"), ledger["sum"](table)]).toEqual([sizes(table, "a"), sizes(table)]);
  ledger.leave("a");
  expect([ledger.hold("a", "ilk", ["y"]), ledger.back("a", "ilk", "9", 1, 0)]).toEqual([[], "no"]);
  ledger.gone("a");
  expect([ledger["sum"]("held", "a"), ledger["sum"]("backed", "a")]).toEqual([0, 0]);
});

it("bütün hesapların bir günde aldığı yedek ve bekletilen dosya sınırlıdır: R2'de ücretli yazmaya geçilmez", () => {
  let now = START;
  const ledger = new Ledger(sqlOf(new (process.getBuiltinModule("node:sqlite").DatabaseSync)(":memory:")), () => now);
  let taken = 0;
  // Alanını silip yeniden açan hesap her seferinde yeni yedek alır.
  for (let i = 0; i < BACKUP_LIMIT.aDay + 50; i++) {
    taken += Number(ledger.back("a", "ilk", String(i), 1, 0) === "ok");
    ledger.unback("a", "ilk", [String(i)]);
  }
  expect(taken).toBe(BACKUP_LIMIT.aDay);
  for (let i = 0; i < HELD_LIMIT.aDay + 50; i++) ledger["sql"].run("INSERT INTO files VALUES ('a', 'ilk', ?, 1)", `d${i}`);
  expect(ledger.hold("a", "ilk", Array.from({ length: HELD_LIMIT.aDay + 50 }, (_, i) => `d${i}`))).toHaveLength(HELD_LIMIT.aDay);
  now += DAY;
  expect(ledger.back("a", "ilk", "x", 1, 0)).toBe("ok");
  expect(31 * (UPLOADS.all + BACKUP_LIMIT.aDay + HELD_LIMIT.aDay)).toBeLessThan(1_000_000);
});

it("sığmayacak yedek eldeki yedekleri silmez, günde bir denenir", async () => {
  for (let i = 0; i < 3; i++) {
    await write([page(`p${i}`)]);
    await ring();
  }
  world.objects.get("Depot depo")!.db.prepare("INSERT INTO sums VALUES ('backed', 'baskasi', ?)").run(BACKUP_LIMIT.all);
  await write([page("yeni")]);
  await ring();
  expect(await list()).toHaveLength(3);
  expect(stored()).toHaveLength(3);
  expect(book().alarm).toBe(Date.now() + DAY);
});

it("çok dosyalı yedek parça parça geri yüklenir; hiçbir istek iç çağrı sınırına yaklaşmaz", async () => {
  const count = 450;
  for (let i = 0; i < count; i++) expect((await a.upload(new TextEncoder().encode(`resim ${i}`), "a.txt")).status).toBe(200);
  const blocks = Array.from({ length: count }, (_, i) => ({ id: `b${i}`, type: "image", props: { file: id(`resim ${i}`), name: "r.png" } }));
  await write([page("a"), { op: "content", id: "a", content: { v: 1, blocks }, text: "", links: [], tasks: [] } as unknown as Op]);
  await ring();
  const parts = await day((await list())[0]!.at);
  await erase("a");
  await a.post("clean", {}, { space: "ilk" });
  vi.setSystemTime(Date.now() + DAY);
  let calls = 0;
  const depo = world.objects.get("Depot depo")!;
  const ask = depo.fetch;
  depo.fetch = (request) => (calls++, ask(request));
  const most: number[] = [];
  const backup = (await wholeBackup(async () => parts.shift())) as unknown as Json;
  const done = await restoreParts(backup, async (part) => {
    calls = 0;
    const one = await json<{ pages: number; kept: number; missing_files: number }>(a.post("restore", { backup: part }, { space: "ilk" }));
    most.push(calls);
    return one;
  });
  expect(done).toMatchObject({ pages: 1, missing_files: 0 });
  expect(depot("files")).toHaveLength(count);
  // Her dosya bir depo sorusu ve iki R2 işidir.
  expect(Math.max(...most) * 3).toBeLessThan(700);
});

it("sınırı aşan yedek hiç saklanmaz, eldekiler durur", async () => {
  await write([page("a")]);
  await ring();
  const { own } = BACKUP_LIMIT;
  BACKUP_LIMIT.own = 2000;
  try {
    for (const name of ["b", "c"]) await write([page(name), text(name, randomBytes(9000).toString("base64"))]);
    await ring();
  } finally {
    BACKUP_LIMIT.own = own;
  }
  expect([(await list()).length, stored().length, depot("backed").length]).toEqual([1, 1, 1]);
  expect(book().alarm).toBe(Date.now() + DAY);
});

it("günlük hak azalınca yedek beklemeye alınır, not yazmak sürer", async () => {
  await write([page("a")]);
  world.objects.get("Depot depo")!.db.prepare("INSERT INTO days (day, reads) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET reads = ?2").run(Math.floor(START / DAY), LIMITS.reads.busy + 1);
  await ring();
  expect(await list()).toEqual([]);
  const tomorrow = (Math.floor(START / DAY) + 1) * DAY;
  expect(book().alarm).toBeGreaterThanOrEqual(tomorrow);
  expect(book().alarm).toBeLessThan(tomorrow + 6 * HOUR);
  await write([page("b")]);
  await ring();
  expect(await list()).toHaveLength(1);
});

it("çok dosya birden silinince iç çağrı sınırı aşılmaz; kalanı günlük temizlik sürdürür", async () => {
  const count = 400;
  const files = Array.from({ length: count }, (_, i) => new TextEncoder().encode(`resim ${i}`));
  for (const each of files) expect((await a.upload(each, "a.txt")).status).toBe(200);
  const blocks = files.map((_, i) => ({ id: `b${i}`, type: "image", props: { file: id(`resim ${i}`), name: "r.png" } }));
  await write([page("a"), { op: "content", id: "a", content: { v: 1, blocks }, text: "", links: [], tasks: [] } as unknown as Op]);
  await ring();
  let calls = 0;
  for (const name of ["get", "head", "put", "delete"] as const) {
    const real = world.bucket[name].bind(world.bucket) as (...all: unknown[]) => Promise<unknown>;
    Object.assign(world.bucket, { [name]: (...all: unknown[]) => (calls++, real(...all)) });
  }
  const depo = world.objects.get("Depot depo")!;
  const ask = depo.fetch;
  depo.fetch = (request) => (calls++, ask(request));
  await erase("a");
  expect(calls).toBeLessThan(900);
  expect(depot("held")).toHaveLength(300);
  await a.post("clean", {}, { space: "ilk" });
  expect([depot("held").length, depot("files").length]).toEqual([count, 0]);
  expect(stored().filter((key) => key.includes("yedek/dosya/"))).toHaveLength(count);
});

it("Yalnız not seçiliyken geri yüklenen bütün sayfalar gelir, seçim değişmez", async () => {
  const kinds = ["page", "database", "board", "sheet"];
  const hidden = ["today", "assistant", "map", "templates", "create", "rest", "own:map"];
  await write(kinds.map((kind) => page(kind, { kind })));
  await ring();
  const [backup] = await day((await list())[0]!.at);
  for (const kind of kinds) await erase(kind);
  await write([{ op: "put", table: "settings", id: "sidebarHidden", set: { value: hidden } } as Op]);
  await json(a.post("restore", { backup }, { space: "ilk" }));
  const opened = JSON.stringify(await json(a.post("open", {}, { space: "ilk" })));
  const { pages, settings } = (JSON.parse(opened).workspace ?? JSON.parse(opened)) as { pages: { kind: string; trashed_at: number | null }[]; settings: Record<string, Json> };
  expect(pages.filter(({ trashed_at }) => !trashed_at).map(({ kind }) => kind).sort()).toEqual([...kinds].sort());
  expect(settings.sidebarHidden).toEqual(hidden);
});

const OWN = { spaceKind: { v: 1, kind: "work" }, spaceLook: { paper: "lake" }, spaceSidebar: ["map"] };
it("alanın türü ve görünümü yedekten yalnız boş alana gelir", async () => {
  const backup = { app: "mindfern", v: 1, pages: [{ id: "eski", title: "Eski" }], contents: [], settings: { ...OWN, homeHidden: ["week"] } } as unknown as Json;
  const settingsOf = async (space: string) => (await json<{ settings: Record<string, Json> }>(a.post("open", {}, { space }))).settings;
  await json(a.post("add", { id: "bos", name: "Boş", icon: null }));
  await json(a.post("restore", { backup }, { space: "bos" }));
  expect(await settingsOf("bos")).toMatchObject(OWN);
  await write([page("var")]);
  await json(a.post("restore", { backup }, { space: "ilk" }));
  const kept = await settingsOf("ilk");
  expect(kept.homeHidden).toEqual(["week"]);
  for (const id of Object.keys(OWN)) expect(kept).not.toHaveProperty(id);
});

it("0.6.0'dan kalan iki alan: açınca hiçbir ayar yazılmaz, eskimiş alan rengi ortaya çıkmaz", async () => {
  const look = (paper: string): Op => ({ op: "put", table: "settings", id: "look", set: { value: { paper } } }) as unknown as Op;
  await json(a.post("add", { id: "is", name: "İş", icon: null }));
  // Alandaki kopya ortak kayıttan farklıdır: önce "is"te moss, sonra "ilk"te berry seçilmiş.
  await write([page("a"), look("moss")], "is");
  await write([page("b"), look("berry")]);
  const rows = () => ["ilk", "is"].map((space) => book(space).db.prepare("SELECT * FROM settings ORDER BY id").all());
  const shared = () => world.objects.get(`Account ${a.who}`)?.db.prepare("SELECT * FROM kept WHERE key = 'shared'").all();
  const before = JSON.stringify([rows(), shared()]);
  expect(before).toContain("moss");
  expect(shared()).toHaveLength(1);
  for (const space of ["ilk", "is"])
    for (const work of ["open", "look"]) {
      const { settings } = await json<{ settings: Record<string, Json> }>(a.post(work, {}, { space }));
      expect(settings.look).toEqual({ paper: "berry" });
      expect(Object.keys(settings).filter((id) => id.startsWith("space"))).toEqual([]);
    }
  expect(JSON.stringify([rows(), shared()])).toBe(before);
});

/** Alanla gelen başlangıç örneği (`samples/starter.ts`) ve "+" örneği. */
const example = (name: string, starter = true) => page(name, { style: starter ? { starter: { v: 1, set: "work", id: name, keep: true, print: "", parts: {} } } : { sample: true } });
const SAVED = { ...OWN, homeHidden: ["week"] };
const saved = { app: "mindfern", v: 1, pages: [{ id: "eski", title: "Eski" }], contents: [], settings: SAVED } as unknown as Json;
const set = (name: string, value: Json): Op => ({ op: "put", table: "settings", id: name, set: { value } }) as unknown as Op;
const restored = async (...ops: Op[]) => {
  await write(ops);
  await json(a.post("restore", { backup: saved }, { space: "ilk" }));
  return (await json<{ settings: Record<string, Json> }>(a.post("open", {}, { space: "ilk" }))).settings;
};
it("yalnız örnek sayfası olan alan boş sayılır: yeni bilgisayarda seçilen tür yerine yedekteki gelir", async () => {
  expect(await restored(example("a"), example("b", false), set("spaceKind", { v: 1, kind: "blank" }), set("spaceLook", {}))).toMatchObject(SAVED);
});
it("örneğin yanında kendi sayfası varsa alan doludur; kopyalanmış işaret de örnek saymaz", async () => {
  const kind = { v: 1, kind: "blank" };
  const copied = page("kopya", { style: { starter: { v: 1, id: "a" } } });
  const kept = await restored(example("a"), copied, set("spaceKind", kind));
  expect(kept.spaceKind).toEqual(kind);
  // Türü olan dolu alanda türün ana sayfa düzeni de kalır.
  for (const id of ["spaceLook", "spaceSidebar", "homeHidden"]) expect(kept).not.toHaveProperty(id);
});

it("türlerden önceki yedeğin görünümü ve adı yalnız boş alana söylenir; kişinin seçtiği ezilmez", async () => {
  const look = { paper: "berry", font: "book" };
  const old = { look, sidebarHidden: ["map"] };
  const cases: [settings: object, space: Json, ops: Op[], wanted: object | undefined][] = [
    [old, null, [], old],
    [{}, { name: "Ev", icon: null }, [], { name: "Ev", icon: null }],
    [{}, null, [], undefined],
    [old, { name: "Ev", icon: null }, [page("var")], undefined],
    [old, null, [set("spaceLook", { paper: "lake" })], { sidebarHidden: ["map"] }],
    [old, null, [set("spaceSidebar", [])], { look }],
    [{ ...old, spaceKind: { v: 1, kind: "work" } }, null, [], undefined],
    [{ ...old, spaceKind: { v: 1, kind: "blank" } }, null, [], { look }],
  ];
  for (const [i, [settings, space, ops, wanted]] of cases.entries()) {
    await json(a.post("add", { id: `s${i}`, name: `Alan ${i}`, icon: null }));
    if (ops.length) await write(ops, `s${i}`);
    const backup = { app: "mindfern", v: 1, space, pages: [{ id: "eski", title: "Eski" }], contents: [], settings } as unknown as Json;
    expect((await json<{ space?: object }>(a.post("restore", { backup }, { space: `s${i}` }))).space, String(i)).toEqual(wanted);
    expect((await json<{ space?: object }>(a.post("restore", { backup }, { space: `s${i}` }))).space, String(i)).toBeUndefined();
  }
});

it("yedekte alanın adı, simgesi ve ekrandaki ortak renk vardır; kendiliğinden alınanda da", async () => {
  await json(a.post("add", { id: "is", name: "İş", icon: "leaf" }));
  await write([page("a"), set("look", { paper: "moss" })], "is");
  await write([set("look", { paper: "berry" })]);
  const wanted = { space: { name: "İş", icon: "leaf" }, settings: { look: { paper: "berry" } } };
  expect(await json(a.post("backup", {}, { space: "is" }))).toMatchObject(wanted);
  const whole = await wholeBackup((after) => json(a.post("backup", { parts: true, after }, { space: "is" })));
  expect(whole).toMatchObject(wanted);
  await ring("is");
  expect((await day((await list("is"))[0]!.at, "is"))[0]).toMatchObject(wanted);
  // Adı konmamış ilk alanda ad yoktur.
  expect(await json(a.post("backup", {}, { space: "ilk" }))).not.toHaveProperty("space");
  // Parça parça yüklenince de söylenen kaybolmaz.
  await json(a.post("add", { id: "yeni", name: "Yeni", icon: null }));
  expect((await restoreParts(whole as unknown as Json, (backup) => json(a.post("restore", { backup }, { space: "yeni" })))).space).toEqual({ name: "İş", icon: "leaf", look: { paper: "berry" } });
});
