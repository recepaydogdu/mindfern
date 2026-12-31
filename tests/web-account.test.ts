// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readable } from "../src/export/everything";
import { readZip } from "../src/import/zip";
import type { Everything } from "../src/store/backend";
import type { Op } from "../src/store/types";
import { Browser, cloud, type Cloud, SITE } from "./cloud";
import { type Disk, fakeIdb } from "./idb";
import { PEOPLE } from "./worker/google";

/* "Her şeyi indir" ve "Hesabımı sil"in tarayıcı tarafı, gerçek sunucuya karşı. Notlar uydurmadır. */

let world: Cloud;
let one: Browser;
let saved: { name: string; file: Blob }[];
let went: string[];
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = cloud();
  one = new Browser(world);
  saved = [];
  went = [];
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear() };
  };
  vi.stubGlobal("location", { origin: SITE, pathname: "/", search: "", replace: (to: string) => void went.push(to) });
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("indexedDB", { open: () => { throw new Error("yok"); } });
  vi.stubGlobal("navigator", { onLine: true, locks: { request: async (_: string, ...rest: unknown[]) => (rest.at(-1) as () => unknown)(), query: async () => ({}) } });
  vi.stubGlobal("WebSocket", class {});
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, createElement: () => ({ href: "", download: "", click() { saved.push({ name: this.download, file: files.get(this.href)! }); } }) });
  const files = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    files.set(`blob:${files.size}`, file as Blob);
    return `blob:${files.size - 1}`;
  });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const body = init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : (init.body as string | undefined);
    const size = body === undefined ? undefined : typeof body === "string" ? new TextEncoder().encode(body).length : body.length;
    return one.fetch(path, { ...init, body, headers: { ...(init.headers as object), ...(init.method === "POST" && { origin: SITE }), ...(size !== undefined && { "content-length": String(size) }) } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const page = (id: string, title: string): Op => ({ op: "put", table: "pages", id, set: { title, position: id, kind: "page", parent: null } });
const written = (id: string, text: string, file?: string): Op => ({ op: "content", id, content: { v: 1, blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }, ...(file ? [{ id: "b2", type: "file", props: { file, name: "ek.txt" }, children: [] }] : [])] }, text, links: [], tasks: [] });
const batch = (ops: Op[]) => ({ via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops }] });
const about: Everything = { name: "Mindfern deneme", nameOf: ({ name }) => name || "Notlarım", readable: readable({ untitled: "Adsız", files: "Ekler", name: "Ad", language: "tr" }), note: { path: "Önce beni oku.txt", text: "oku" } };
async function filled(spaces: string[]) {
  await one.enter("a");
  await one.post("open");
  for (const [i, space] of spaces.entries()) {
    if (space !== "ilk") await one.post("add", { id: space, name: "İş", icon: null });
    const bytes = new TextEncoder().encode(`ek ${space}`);
    const { id } = (await (await one.upload(bytes, "ek.txt", { space })).json()) as { id: string };
    expect((await one.post("apply", batch([page(`s${i}`, `Sayfa ${space}`), written(`s${i}`, `yazı ${space}`, id)]), { space })).status).toBe(200);
  }
  const web = await import("../src/store/backend.web");
  await web.backend.open();
  return web;
}
const inside = async (file: Blob) => new Map((await readZip(file)).map((source) => [source.path, source]));

it("tek alan: bildiğimiz yedeğin kendisi iner; yeni hesaba dosyasıyla geri yüklenir", async () => {
  const { account } = await filled(["ilk"]);
  expect(await account.download(about)).toEqual({ waiting: [], missing: [], deleted: [] });
  expect(saved.map(({ name }) => name)).toEqual(["Mindfern deneme.zip"]);
  const found = await inside(saved[0]!.file);
  expect([...found.keys()].some((path) => path.endsWith(".md"))).toBe(true);
  expect(found.has("mindfern.json")).toBe(true);

  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  expect(await other.backend.restoreFile(saved[0]!.file as File)).toMatchObject({ pages: 1, missing_files: 0 });
  const snapshot = await other.backend.open();
  expect(snapshot.pages.map(({ title }) => title)).toEqual(["Sayfa ilk"]);
  expect([...world.bucket.kept].filter(([key]) => key.startsWith(one.who!)).map(([, { bytes }]) => new TextDecoder().decode(bytes))).toEqual(["ek ilk"]);
});

it("çok alan: her birinin yedeği kendi zip'inde, aynı adlılar karışmaz, her biri geri yüklenir", async () => {
  const { account } = await filled(["ilk", "is-1", "is-2"]);
  await account.download(about);
  const found = await inside(saved[0]!.file);
  expect([...found.keys()]).toEqual(["Notlarım.zip", "İş.zip", "İş 2.zip", "Önce beni oku.txt"]);
  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  for (const name of ["Notlarım.zip", "İş.zip", "İş 2.zip"]) expect(await other.backend.restoreFile(new File([await found.get(name)!.read()], name)), name).toMatchObject({ pages: 1, missing_files: 0 });
  expect((await other.backend.open()).pages.map(({ title }) => title).sort()).toEqual(["Sayfa ilk", "Sayfa is-1", "Sayfa is-2"]);
});

it("hesap silinince her şey gider, giriş ekranına dönülür; silinemezse kalınır", async () => {
  const { account } = await filled(["ilk"]);
  const old = one.who!;
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", async () => { throw new TypeError("bağlantı yok"); });
  await expect(account.remove()).rejects.toBeDefined();
  expect([went, world.bucket.kept.size]).toEqual([[], 1]);
  vi.stubGlobal("fetch", fetch);
  await account.remove();
  expect([went, world.bucket.kept.size, one.cookies.size]).toEqual([["/?giris=silindi"], 0, 0]);
  expect(world.objects.get(`Notebook ${old}`)!.db.prepare("SELECT count(*) AS n FROM sqlite_schema").get()!.n).toBe(0);
});

/** Sunucunun günlük yazma hakkını elle ilerletir. */
const spent = (rows: number) => {
  const { db } = world.objects.get(`Account ${one.who}`)!;
  const now = JSON.parse(db.prepare("SELECT value FROM used").get()!.value as string) as { mine: { rows: number } };
  db.prepare("UPDATE used SET value = ?").run(JSON.stringify({ ...now, mine: { ...now.mine, rows } }));
};

it("büyük yedek parça parça iner, eksiksiz geri yüklenir; günlük hak yetmezse ertesi gün kaldığı yerden sürer", { timeout: 60_000 }, async () => {
  const { account } = await filled(["ilk"]);
  const { db } = world.objects.get(`Notebook ${one.who}`)!;
  const long = JSON.stringify({ v: 1, blocks: [{ id: "b", type: "text", content: [{ text: "uzun ".repeat(30_000) }] }] });
  for (let i = 0; i < 1200; i++) {
    // Her sayfa öncekinin altında ya da yanında; kimlik sırası ağacın sırası değildir.
    db.prepare("INSERT INTO pages (id, title, parent, position, edited_at) VALUES (?, ?, ?, ?, ?)").run(`n${1199 - i}`, `Not ${i}`, i % 3 ? `n${1200 - i}` : null, `a${String(i).padStart(4, "0")}`, 5);
    db.prepare("INSERT INTO contents (page, content, text) VALUES (?, ?, ?)").run(`n${1199 - i}`, i < 60 ? long : JSON.stringify({ v: 1, blocks: [{ id: "b", type: "text", content: [{ text: `yazı ${i}` }] }] }), `yazı ${i}`);
    for (let v = 0; v < (i === 7 ? 40 : 3); v++) db.prepare("INSERT INTO versions (id, page, title, content, created_at) VALUES (?, ?, 'eski', ?, ?)").run(`v${i}-${v}`, `n${1199 - i}`, i === 7 ? long.replace("uzun", `sürüm${v}`) : '{"v":1}', v);
  }
  const asked: string[] = [];
  const { fetch } = one;
  one.fetch = (path, init) => (asked.push(path), fetch.call(one, path, init));
  expect(await account.download(about)).toEqual({ waiting: [], missing: [], deleted: [] });
  expect(asked.filter((path) => path.startsWith("/api/backup")).length).toBeGreaterThan(3);
  const backup = JSON.parse(new TextDecoder().decode(await (await inside(saved[0]!.file)).get("mindfern.json")!.read())) as Record<string, { id: string; page: string; title: string; parent: string | null }[]>;
  expect([backup.pages!.length, backup.contents!.length, backup.versions!.length]).toEqual([1201, 1201, 1199 * 3 + 40]);
  expect(backup).not.toHaveProperty("next");

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  const counts = () => ["pages", "contents", "versions"].map((table) => Number(world.objects.get(`Notebook ${one.who}`)!.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n));
  spent(8000);
  const file = saved[0]!.file as File;
  let done = await other.backend.restoreFile(file);
  expect(done.left).toMatchObject({ why: "day", until: expect.any(Number) });
  expect(done.pages).toBeGreaterThan(100);
  expect(done.pages + done.left!.pages).toBe(1201);
  let days = 1;
  for (; done.left && days < 6; days++) {
    vi.setSystemTime(done.left.until! + 1000);
    vi.resetModules();
    const next = await import("../src/store/backend.web");
    await next.backend.open();
    done = await next.backend.restoreFile(file);
  }
  expect(done.left).toBeUndefined();
  expect(days).toBeLessThanOrEqual(3);
  expect(counts()).toEqual([1201, 1201, 1199 * 3 + 40]);
  const here = world.objects.get(`Notebook ${one.who}`)!.db;
  expect(new Map(here.prepare("SELECT id, parent FROM pages").all().map(({ id, parent }) => [id, parent]))).toEqual(new Map(backup.pages!.map(({ id, parent }) => [id, parent])));
  vi.useRealTimers();
});

it("indirilene girmeyenler adıyla söylenir: başka alanda bekleyen yazı, bulunamayan dosya, silinmiş alan", async () => {
  const { account } = await filled(["ilk", "is-1", "is-2"]);
  await one.post("delete", { id: "is-2", from: "ilk" });
  world.bucket.kept.delete([...world.bucket.kept.keys()].find((key) => key.includes("/ilk/"))!);
  const parcel = { id: "k", who: one.who, tab: "kapalı", space: "is-1", at: 1, v: 1, ops: [page("k", "Bekleyen")], pages: {} };
  const kept = new Map<string, Map<string, unknown>>([["parcels", new Map([["k", parcel]])]]);
  const asked = () => {
    const request: { result?: unknown; onsuccess?: () => void } = {};
    return request;
  };
  // Kapanmış bir sekmeden kalan yazının durduğu, bellekte küçük bir IndexedDB.
  vi.stubGlobal("indexedDB", {
    open: () => {
      const opening = asked();
      opening.result = { transaction: () => { const work = { oncomplete: () => {}, objectStore: (name: string) => ({ getAll: () => Object.assign(asked(), { result: [...(kept.get(name)?.values() ?? [])], transaction: work }), put: () => {}, delete: (id: string) => void kept.get(name)?.delete(id) }) }; setTimeout(() => work.oncomplete()); return work; }, close: () => {} };
      setTimeout(() => opening.onsuccess!());
      return opening;
    },
  });
  // Yazı gönderilemiyor: o alanın kapısı kapalı.
  const { fetch } = one;
  one.fetch = async (path, init) => (path.startsWith("/api/apply?space=is-1") ? (new Response('{"kind":"other"}', { status: 500 }) as Awaited<ReturnType<Browser["fetch"]>>) : fetch.call(one, path, init));
  expect(await account.download(about)).toEqual({ waiting: ["İş"], missing: ["ek.txt"], deleted: ["İş"] });
  expect(await account.waiting(({ name }) => name)).toEqual(["İş"]);
  one.fetch = fetch;
  // Kapı açılınca indirme önce onu gönderir; yazı dosyaya girer.
  expect((await account.download(about)).waiting).toEqual([]);
  const work = (await inside(saved.at(-1)!.file)).get("İş.zip")!;
  expect(JSON.stringify(JSON.parse(new TextDecoder().decode(await (await inside(new Blob([await work.read()]))).get("mindfern.json")!.read())))).toContain("Bekleyen");
});

it("indirirken hız sınırına takılan dosya ve yedek beklenip yeniden istenir; günlük hak beklenmez", async () => {
  const { account } = await filled(["ilk"]);
  const real = globalThis.fetch;
  const later = globalThis.setTimeout;
  const wait = vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) => (ms === 10_500 ? (queueMicrotask(run), 0) : later(run, ms))) as never);
  const tries: Record<string, number> = {};
  let after = "10";
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const work = path.split(/[/?]/)[2]!;
    tries[work] = (tries[work] ?? 0) + 1;
    return /^(file|backup)$/.test(work) && (after !== "10" || tries[work]! < 3) ? new Response("<html>", { status: 429, headers: { "retry-after": after } }) : real(path, init);
  });
  expect(await account.download(about)).toEqual({ waiting: [], missing: [], deleted: [] });
  expect([tries.backup, tries.file]).toEqual([3, 3]);
  expect(wait.mock.calls.filter(([, ms]) => ms === 10_500)).toHaveLength(4);
  [after, tries.backup] = ["40000", 0];
  await expect(account.download(about)).rejects.toBeDefined();
  expect(tries.backup).toBe(1);
});

it("kapatılmış ve hiç açılmamış hesapta indirme boş olduğunu söyler, dosya vermez", async () => {
  await one.enter("a");
  world.env.BLOCKED_EMAILS = "ayse@ornek.test";
  await one.fetch(await one.ask(PEOPLE.a));
  const { account, backend } = await import("../src/store/backend.web");
  await expect(backend.open()).rejects.toMatchObject({ kind: "accountClosed" });
  expect(await account.download(about)).toMatchObject({ empty: true });
  expect(saved).toEqual([]);
});

it("yanıt vermeyen ağda gönderme de okuma da süresiz beklemez", async () => {
  const { backend, account } = await filled(["ilk"]);
  const real = globalThis.fetch;
  const waits: number[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    waits.push(ms);
    const ending = new AbortController();
    setTimeout(() => ending.abort(), 5);
    return ending.signal;
  });
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) =>
    /\/(apply|list|content)\b/.test(path) ? new Promise((_, fail) => init?.signal?.addEventListener("abort", () => fail(new DOMException("", "TimeoutError")))) : real(path, init));
  await backend.apply([page("yeni", "Yeni") as Op]);
  expect(await account.signOut(false)).toBe(false);
  await expect(backend.spaces.list()).rejects.toMatchObject({ kind: "offline" });
  await expect(backend.content("s0")).rejects.toMatchObject({ kind: "offline" });
  expect(waits.length).toBeGreaterThanOrEqual(3);
  // Tarayıcıların bir kısmı kesirli süreyi kabul etmez.
  expect(waits.every((ms) => Number.isInteger(ms) && ms >= 12_000)).toBe(true);
});

it("oturum başka yerden kapanınca o hesabın bekleyen paylaşması silinir; süresi dolunca yeni paylaşılan durur", async () => {
  // Yalnız paylaşılan yazıların yeri taklit edilir; öbürleri saklama yeri yokmuş gibi sürer.
  const disk: Disk = new Map();
  const idb = fakeIdb(disk);
  vi.stubGlobal("indexedDB", { open: (name: string) => { if (name !== "mindfern-gonder") throw new Error("yok"); return idb.open(name); } });
  const web = await filled(["ilk"]);
  const texts = () => [...(disk.get("mindfern-gonder/shares")?.values() ?? [])].map((each) => (each as { text: string }).text);
  await web.shares.put({ text: "bekleyen" });
  await web.shares.waiting();
  (web.sync as unknown as { hear: (news: object) => void }).hear({ signedOut: true });
  await vi.waitFor(() => expect(texts()).toEqual([]));

  // Oturumun bittiği ancak bir istek reddedilince anlaşılırsa az önce paylaşılan yutulmaz.
  vi.resetModules();
  const again = await import("../src/store/backend.web");
  await again.backend.open();
  await again.shares.put({ text: "az önce" });
  await again.shares.waiting();
  one.cookies.clear();
  await expect(again.backend.open()).rejects.toMatchObject({ kind: "signedOut" });
  await new Promise((done) => setTimeout(done, 30));
  expect(texts()).toEqual(["az önce"]);
});

it("sınavın sayfaları tek tek değil 50'şer okunur; bağlantı yoksa okunamayan söylenir, ikinci kez sorulmaz", async () => {
  await one.enter("a");
  await one.post("open");
  const card = (id: string): Op => ({ op: "content", id, content: { v: 1, blocks: [{ id: "b1", type: "text", content: [{ text: `Terim ${id}: anlam` }] }] }, text: "", links: [], tasks: [] });
  const ids = Array.from({ length: 120 }, (_, i) => `s${String(i).padStart(3, "0")}`);
  for (let at = 0; at < ids.length; at += 40) expect((await one.post("apply", batch(ids.slice(at, at + 40).flatMap((id) => [page(id, id), ...(id === "s007" ? [] : [card(id)])])), { space: "ilk" })).status).toBe(200);
  const { backend } = await import("../src/store/backend.web");
  const { Workspace } = await import("../src/store/workspace");
  const { readCards } = await import("../src/study/exam");
  const space = new Workspace(await backend.open(), backend);
  const asked: string[] = [];
  const { fetch } = one;
  one.fetch = (path, init) => (asked.push(path.split("?")[0]!), fetch.call(one, path, init));
  const first = await readCards(space, ids.slice(0, 110), () => "");
  expect(asked.filter((path) => path.startsWith("/api/content"))).toEqual(["/api/contents", "/api/contents", "/api/contents"]);
  expect([Object.keys(first.cards).length, first.failed, first.cards.s007, first.cards.s109!.map(({ front }) => front)]).toEqual([110, [], [], ["Terim s109"]]);
  asked.length = 0;
  await readCards(space, ids.slice(0, 110), () => "");
  expect(asked.filter((path) => path.startsWith("/api/content"))).toEqual([]);
  one.fetch = async (path) => (asked.push(path.split("?")[0]!), Promise.reject(new TypeError("bağlantı yok")));
  const { failed, cards } = await readCards(space, ids, () => "");
  expect([failed, Object.keys(cards).length]).toEqual([ids.slice(110), 110]);
  expect(asked.filter((path) => path.startsWith("/api/content"))).toEqual(["/api/contents"]);
});

it("yanıt vermeyen ağda, bu cihazda kopyası olan sayfanın kartları uzun beklenmez; kopyası olmayan yavaş ağda da gelir", async () => {
  await one.enter("a");
  await one.post("open");
  const card = (id: string): Op => ({ op: "content", id, content: { v: 1, blocks: [{ id: "b1", type: "text", content: [{ text: `Terim ${id}: anlam` }] }] }, text: "", links: [], tasks: [] });
  const ids = ["s0", "s1", "s2"];
  expect((await one.post("apply", batch(ids.flatMap((id) => [page(id, id), card(id)])), { space: "ilk" })).status).toBe(200);
  const { backend } = await import("../src/store/backend.web");
  const { Workspace } = await import("../src/store/workspace");
  const { readCards } = await import("../src/study/exam");
  const read = async (pages: string[]) => readCards(new Workspace(await backend.open(), backend), pages, () => "");
  // Sahte veritabanı kopya tutmaz; ikisinin kopyası elle konur.
  const { Copy, contentKey } = await import("../src/store/copy");
  const kept = new Map(ids.slice(0, 2).map((id) => [contentKey("ilk", id), { content: (card(id) as { content: unknown }).content, rev: 1 }]));
  vi.spyOn(Copy.prototype, "get").mockImplementation(async (key) => kept.get(key) as never);
  // Beklenecek süreler yazılır, gerçekten beklenmez.
  const waits: Record<string, number> = {};
  const { fetch } = one;
  let last = 0;
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    last = ms;
    const stop = new AbortController();
    setTimeout(() => stop.abort(new DOMException("süre doldu", "TimeoutError")), 5);
    return stop.signal;
  });
  one.fetch = (path, init) => {
    if (!path.startsWith("/api/contents")) return fetch.call(one, path, init);
    waits[(JSON.parse(init!.body as string) as { ids: string[] }).ids.join(" ")] = last;
    return new Promise((_, fail) => (init as RequestInit).signal!.addEventListener("abort", () => fail(new DOMException("süre doldu", "TimeoutError"))));
  };
  const alone = await read(["s0"]);
  expect([Object.keys(alone.cards), alone.failed]).toEqual([["s0"], []]);
  const all = await read(ids);
  expect([Object.keys(all.cards), all.failed]).toEqual([["s0", "s1"], ["s2"]]);
  expect(waits).toEqual({ s0: 12_000, "s0 s1": 12_000, s2: 60_000 });
});

it("yedekten dönünce kartların yanıtı, sınavın planı ve silinmiş kartın işareti olduğu gibi gelir", async () => {
  const { account } = await filled(["ilk"]);
  const study = { s0: { k0: [2, "2027-01-08", "2027-01-05"], "plan k1": [0, "2027-01-06", "", 3683927824], k2: [1, "2027-01-07"], "gone k2": [0, "9999-12-31", "2027-01-05", 1, "2027-01-07"] } };
  expect((await one.post("apply", batch([{ op: "put", table: "settings", id: "study", set: { value: study } }, { op: "put", table: "pages", id: "s0", set: { props: { exam: ["2027-01-12", "2027-01-02"] } } }]), { space: "ilk" })).status).toBe(200);
  await account.download(about);
  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  await other.backend.restoreFile(saved[0]!.file as File);
  const { Workspace } = await import("../src/store/workspace");
  const { studyOf } = await import("../src/study/cards");
  const { duePages } = await import("../src/study/exam");
  const space = new Workspace(await other.backend.open(), other.backend);
  expect(space.setting("study")).toEqual(study);
  expect(Object.keys(studyOf(space).s0!).sort()).toEqual(["k0", "k1"]);
  expect(duePages(space, "2027-01-06")).toMatchObject([{ page: "s0", count: 1 }]);
});

it("yeni alan hazır sayfalarıyla tek istekte açılır", async () => {
  const { backend } = await filled(["ilk"]);
  const asked: string[] = [];
  const real = globalThis.fetch;
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => (asked.push(String(args[0])), real(...args)));
  const { filled: done, list } = await backend.spaces.add("yeni", "İş", null, [page("hazir", "Hazır")]);
  expect([done, list.map(({ id }) => id), asked.length]).toEqual([true, ["ilk", "yeni"], 1]);
  expect((await backend.spaces.look("yeni")).pages.map(({ title }) => title)).toEqual(["Hazır"]);
});
