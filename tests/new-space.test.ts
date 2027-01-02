// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Op, SpaceList } from "../src/store/types";
import { Browser, cloud, type Cloud } from "./cloud";

/* Yeni alan web'de hazır sayfalarıyla tek istekte açılır: ya bütünüyle görünür ya da hiç. */

let world: Cloud;
let a: Browser;
beforeEach(async () => {
  world = cloud();
  vi.spyOn(console, "error").mockImplementation(() => {});
  a = new Browser(world);
  await a.enter("a");
  await a.post("open");
});
afterEach(() => void vi.restoreAllMocks());

const page = (id: string, set: object = {}): Op => ({ op: "put", table: "pages", id, set: { title: id, created_at: 5, edited_at: 5, ...set } }) as Op;
const kind: Op = { op: "put", table: "settings", id: "spaceKind", set: { value: { v: 1, kind: "work" } } };
const made = (id: string, ops: unknown[] = [kind, page("bir"), page("iki")]) => ({ id, name: "İş", icon: null, batch: { id: crypto.randomUUID(), tab: "s", ops } });
type Answer = SpaceList & { filled?: boolean; kind?: string };
const add = async (body: object): Promise<Answer> => (await (await a.post("add", body)).json()) as Answer;
const ids = async () => ((await (await a.post("list")).json()) as SpaceList).list.map(({ id }) => id);
const opened = async (space: string) => (await (await a.post("open", {}, { space })).json()) as { space: string; pages: { id: string }[]; settings: Record<string, unknown> };
const book = (space: string) => world.objects.get(`Notebook ${a.who}/${space}`)?.db;
const tables = (space: string) => book(space)?.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name = 'pages'").get()!.n ?? 0;
const account = () => world.objects.get(`Account ${a.who}`)!.db;
const left = () => account().prepare("SELECT value FROM kept WHERE key = 'unfinished'").all();
/** Alanın defterine giden işin önüne geçer. */
function before(space: string, path: string, run: () => Promise<Response | void> | Response | void) {
  const name = `${a.who}/${space}`;
  world.env.NOTEBOOK.getByName(name);
  const book = world.objects.get(`Notebook ${name}`)!;
  const real = book.fetch;
  book.fetch = async (request) => (new URL(request.url).pathname === path && (await run())) || real(request);
}

describe("hazır sayfalarla yeni alan", () => {
  it("sayfaları ve türüyle birlikte görünür", async () => {
    let seen: string[] | undefined;
    before("is", "/api/apply", async () => void (seen = await ids()));
    expect(await add(made("is"))).toMatchObject({ filled: true, open: "ilk", list: [{ id: "ilk" }, { id: "is", name: "İş" }] });
    // Sayfaları yazılırken listede yoktu.
    expect(seen).toEqual(["ilk"]);
    const { space, pages, settings } = await opened("is");
    expect([space, pages.map(({ id }) => id).sort(), settings.spaceKind]).toEqual(["is", ["bir", "iki"], { v: 1, kind: "work" }]);
    expect(left()).toEqual([]);
  });

  it("0.6.0 sekmesi eskisi gibi boş alan açar, sonra yazar", async () => {
    const answer = await add({ id: "is", name: "İş", icon: null });
    expect(answer).not.toHaveProperty("filled");
    expect((await a.post("apply", { via: "s", since: null, batches: [made("is").batch] }, { space: "is" })).status).toBe(200);
    expect((await opened("is")).pages).toHaveLength(2);
  });

  it.each([
    ["sayfalar yazılamazsa", () => before("is", "/api/apply", () => Response.json({ kind: "other", message: "" }, { status: 500 })), undefined],
    ["işlem bozuksa", () => {}, [kind, page("bir"), { op: "put", table: "pages", id: "x", set: { olmayan: 1 } }]],
    ["bugünkü hak dolmuşsa", () => before("is", "/api/apply", () => Response.json({ kind: "dayLimit", message: "", until: Date.now() + 5000 }, { status: 429 })), undefined],
  ])("%s alan görünmez, defteri kalmaz; aynı kimlikle yeniden denenir", async (_, spoil, ops) => {
    spoil();
    expect((await a.post("add", made("is", ops))).ok).toBe(false);
    expect([await ids(), tables("is"), left()]).toEqual([["ilk"], 0, []]);
    world.objects.delete(`Notebook ${a.who}/is`);
    expect(await add(made("is"))).toMatchObject({ filled: true });
    expect((await opened("is")).pages).toHaveLength(2);
  });

  it("aynı istek iki kez birden gelirse bir alan açılır, sayfaları durur", async () => {
    const body = made("is");
    before("is", "/api/apply", () => new Promise((done) => setTimeout(done, 100)));
    const answers = await Promise.all([add(body), add(body)]);
    expect(answers.map(({ filled }) => filled)).toEqual([true, true]);
    expect(await ids()).toEqual(["ilk", "is"]);
    expect((await opened("is")).pages).toHaveLength(2);
    // Yanıtı kaybolup sonradan yeniden gelen de açılmış alana dokunmaz.
    expect(await add(body)).toMatchObject({ kind: "invalid" });
    expect((await opened("is")).pages).toHaveLength(2);
  });

  it("kötü ad ve kimlikte defter hiç kurulmaz", async () => {
    for (const body of [{ ...made("is"), name: " " }, { ...made("is"), id: "../x" }, { ...made("is"), batch: 5 }]) expect(await add(body)).toMatchObject({ kind: "invalid" });
    expect([tables("is"), await ids(), left()]).toEqual([0, ["ilk"], []]);
  });

  it("birlikte açılanlar da 20 alanı geçemez", async () => {
    for (let i = 1; i < 19; i++) await add({ id: `alan-${i}`, name: "A", icon: null });
    const answers = await Promise.all([add(made("x")), add(made("y"))]);
    // Hangisinin önce varacağı belli değildir; yalnız biri girer.
    expect(new Set(answers.map((each) => each.filled ?? each.kind))).toEqual(new Set([true, "full"]));
    expect(await ids()).toHaveLength(20);
  });

  it("sunucu işin ortasında kapanmışsa kalan defter sonraki açılışta silinir", async () => {
    await add(made("var"));
    account().prepare("INSERT INTO kept VALUES ('unfinished', ?)").run(JSON.stringify(["is", "var"]));
    await world.env.NOTEBOOK.getByName(`${a.who}/is`).fetch(new Request("https://defter/inside/create", { method: "POST", headers: { "x-owner": a.who!, "x-space": "is" }, body: "{}" }));
    expect(tables("is")).toBe(1);
    expect(await ids()).toEqual(["ilk", "var"]);
    expect([tables("is"), left()]).toEqual([0, []]);
    // Listeye girmiş alanın sayfalarına dokunulmaz.
    expect((await opened("var")).pages).toHaveLength(2);
  });

  it("kalan defter silinirken yeniden açılan alanın sayfaları durur", async () => {
    account().prepare("INSERT INTO kept VALUES ('unfinished', ?)").run(JSON.stringify(["is"]));
    await world.env.NOTEBOOK.getByName(`${a.who}/is`).fetch(new Request("https://defter/inside/create", { method: "POST", headers: { "x-owner": a.who!, "x-space": "is" }, body: "{}" }));
    // İki liste isteği birlikte gelir; silmeler farklı sürelerde biter.
    const waits = [20, 120];
    before("is", "/inside/wipe", () => new Promise<void>((done) => setTimeout(done, waits.shift() ?? 0)));
    const lists = [ids(), ids()];
    await new Promise((done) => setTimeout(done, 40));
    expect(await add(made("is"))).toMatchObject({ filled: true });
    await Promise.all(lists);
    expect(await ids()).toEqual(["ilk", "is"]);
    expect((await opened("is")).pages).toHaveLength(2);
  });

  it("hesap silinirken yarım alanın defteri de silinir", async () => {
    let gone: Promise<Response> | undefined;
    before("is", "/api/apply", async () => void (await (gone ??= a.post("deleteAccount", { sure: true }))));
    expect((await a.post("add", made("is"))).ok).toBe(false);
    expect((await gone!).status).toBe(200);
    expect(tables("is")).toBe(0);
  });
});
