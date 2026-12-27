// @vitest-environment node
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BACKUP_AGE, BACKUP_LIMIT, KEPT } from "../server/src/backups";
import { ACCOUNT_LIMIT, HELD_LIMIT, Ledger } from "../server/src/depot";
import type { Op } from "../src/store/types";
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
  expect(ledger.back("a", "ilk", "1", BACKUP_LIMIT.own, false)).toBe(true);
  expect(ledger.back("a", "ilk", "2", MB, false)).toBe(false);
  // Son kalan yedek, yenisi konana kadar durur.
  expect(ledger.back("a", "ilk", "2", MB, true)).toBe(true);
  expect(ledger.back("b", "ilk", "1", BACKUP_LIMIT.own + 1, true)).toBe(false);
  for (let i = 0; i < 100; i++) ledger.back(`k${i}`, "ilk", "1", BACKUP_LIMIT.own, false);
  const all = (depotRows: { size: number }[]) => depotRows.reduce((sum, { size }) => sum + size, 0);
  expect(all(ledger["sql"].run("SELECT size FROM backed") as { size: number }[])).toBeLessThanOrEqual(BACKUP_LIMIT.all);
  expect(ledger.hold("a", "ilk", "x", HELD_LIMIT.own)).toBe(true);
  expect(ledger.hold("a", "ilk", "y", 1)).toBe(false);
  expect(ledger.room("a")).toEqual({ used: 0, left: ACCOUNT_LIMIT });
  ledger.leave("a");
  expect([ledger.hold("a", "ilk", "z", 0), ledger.back("a", "ilk", "9", 1, true)]).toEqual([false, false]);
});
