// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLD_UNTIL } from "../server/src/door";
import { hashOf } from "../server/src/google";
import { SESSION_AGE } from "../server/src/sessions";
import { ACCOUNT_WORKS, FILE_WORKS, NOTEBOOK_WORKS, SESSION_WORKS, type Work } from "../server/src/works";
import { Browser, type Cloud, cloud, idOf, SITE } from "./cloud";
import { fakeGoogle, PEOPLE } from "./worker/google";

const SECRET = "GIZLI";
const DAY = 24 * 60 * 60 * 1000;
const COOKIE = "__Host-mindfern";
const batch = (ops: object[]) => ({ since: 0, via: "sekme", batches: [{ id: crypto.randomUUID(), tab: "sekme", ops }] });
const page = (id: string, title: string) => ({ op: "put", table: "pages", id, set: { title } });
const written = (id: string, text: string) => ({ op: "content", id, content: { v: 1, blocks: [{ id: "b1", type: "text", content: [{ text }] }] }, text, links: ["b-hedef"], tasks: [{ block: "b1", text, done: false }] });

let world: Cloud;
let logs: string[];
beforeEach(() => {
  logs = [];
  vi.spyOn(console, "error").mockImplementation((...said) => void logs.push(said.join(" ")));
  world = cloud();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** B'nin her türden gizli yazısı: sayfa, içerik, bağlantı, iş, geçmiş, kenar notu, ayar, ikinci ve silinmiş alan. */
async function filled(): Promise<Browser> {
  const b = new Browser(world);
  await b.enter("b");
  await b.post("open");
  const fill = async (space: string, id: string) => {
    const answer = await b.post(
      "apply",
      batch([
        page(id, `${SECRET} başlık`),
        page("b-hedef", `${SECRET} hedef`),
        written(id, `${SECRET} yazı hedef`),
        { op: "keep", id },
        written(id, `${SECRET} yazı hedef iki`),
        { op: "put", table: "comments", id: `${id}-not`, set: { page: id, parent: null, anchor: null, text: `${SECRET} not`, created_at: 1, resolved_at: null } },
        { op: "put", table: "settings", id: "profile", set: { value: { name: `${SECRET} ad` } } },
      ]),
      { space },
    );
    expect(((await answer.json()) as { results: { problem?: unknown }[] }).results[0]!.problem).toBeUndefined();
  };
  await fill("ilk", "b-sayfa");
  for (const id of ["b-alan", "b-silinen"]) expect((await b.post("add", { id, name: `${SECRET} alan`, icon: null })).status).toBe(200);
  await b.post("open", {}, { space: "b-alan" });
  await fill("b-alan", "b-ikinci");
  expect((await b.post("delete", { id: "b-silinen", from: "b-alan" })).status).toBe(200);
  for (const space of ["ilk", "b-alan"]) expect((await b.upload(PICTURE, `${SECRET}.png`, { space })).status).toBe(200);
  return b;
}
const PICTURE = new Uint8Array([...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], ...new TextEncoder().encode(`${SECRET} resim`)]);
/** Bir kişinin bütün veritabanlarının dökümü. */
const dump = (who: string) =>
  JSON.stringify(
    [...world.objects]
      .filter(([name]) => name.includes(who))
      .map(([name, { db }]) => [name, (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'search%'").all() as { name: string }[]).map((table) => [table.name, db.prepare(`SELECT * FROM "${table.name}"`).all()])]),
  );

/** Her işin, B'nin kimlikleriyle istenişi. Listeye yeni iş eklenince burası derlenmez. */
const TRIES: Record<Exclude<Work, "live" | "file" | "addFile">, object[]> = {
  me: [{}],
  signOut: [{ everywhere: true }],
  // B'nin bağlı bilgisayarı `connect.test.ts`te de denenir.
  devices: [{}],
  leaveDevice: [{ id: "b-cihaz" }],
  // Dışarıya gitmeden reddedilir; siteyi okuması `files.test.ts`te denenir.
  outside: [{ url: "http://127.0.0.1/", kind: "page" }],
  // Onaysız istek reddedilir; silmenin kendisi `leave-account.test.ts`te denenir.
  deleteAccount: [{}],
  list: [{}],
  add: [{ id: "a-yeni", name: "A", icon: null }],
  change: [{ id: "b-alan", name: "ele geçti" }],
  enter: [{ id: "b-alan" }],
  delete: [{ id: "b-alan", from: "ilk" }],
  restoreSpace: [{ id: "b-silinen" }],
  erase: [{ id: "b-silinen" }, { id: null }],
  // Aboneliği kurmak ve göndermek `push.test.ts`te denenir; burada bildirim kapalıdır.
  pushState: [{}],
  pushOn: [{ endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "x", auth: "x", names: true, lang: "tr", zone: "Europe/Istanbul" }],
  pushOff: [{}],
  pushTest: [{}],
  open: [{}],
  look: [{}],
  apply: [batch([page("b-sayfa", "ele geçti")]), batch([written("b-sayfa", "ele geçti")]), batch([{ op: "keep", id: "b-sayfa" }]), batch([{ op: "erase", table: "pages", ids: ["b-sayfa"] }])],
  changes: [{ since: 0 }],
  content: [{ id: "b-sayfa" }, { id: "b-ikinci" }],
  contents: [{ ids: ["b-sayfa", "b-ikinci"] }],
  fill: [{ on: true }],
  room: [{}, { owner: "b" }],
  search: [{ query: SECRET }, { query: "yazı" }, { query: "", narrow: { since: 0 } }],
  held: [{}],
  pageStart: [{ id: "b-sayfa" }],
  linksTo: [{ id: "b-hedef" }],
  mentionsOf: [{ id: "b-hedef" }],
  graph: [{}],
  openTasks: [{}],
  recentNotes: [{}],
  notes: [{ id: "b-sayfa" }],
  versions: [{ id: "b-sayfa" }],
  clean: [{}],
  backup: [{}],
  // İçeriği `backups.test.ts`te denenir.
  backups: [{}],
  backupDay: [{ at: 1 }, {}],
  restore: [{ backup: { app: "mindfern", v: 1, pages: [{ id: "b-sayfa", title: "ele geçti", trashed_at: null }], contents: [] } }],
};
const WORKS = Object.keys(TRIES) as (keyof typeof TRIES)[];
const SPACES = [undefined, "ilk", "b-alan", "b-silinen"];

describe("her adres", () => {
  it("sunucunun tanıdığı bütün işler bu sınamadadır; tanımadığı 404 alır", async () => {
    expect([...WORKS, "live", "file", "addFile"].sort()).toEqual([...ACCOUNT_WORKS, ...NOTEBOOK_WORKS, ...FILE_WORKS, ...SESSION_WORKS].sort());
    const a = new Browser(world);
    await a.enter("a");
    for (const work of ["inside", "wipe", "share", "where", "session", "check", "create", "grant", "redeem", "enterApp", "checkApp", "leaveApp", "hangUp", "constructor", "file", "depo", "reserve", "release", ""]) expect((await a.post(work)).status, work).toBe(404);
    for (const path of ["/api/session/check", "/api/inside/wipe", "/inside/wipe", "/session/check"]) expect((await a.fetch(path, { method: "POST", headers: { origin: SITE } })).status, path).toBe(404);
  });

  it("girmeyen, uydurma ya da başkasının adını taşıyan çerezle hiçbir şey alınamaz", async () => {
    const b = await filled();
    // Geçiş süresinde uydurma çereze 503 de denebilir (tests/limits.test.ts).
    vi.useFakeTimers({ toFake: ["Date"], now: OLD_UNTIL });
    const a = new Browser(world);
    await a.enter("a");
    const token = a.cookies.get(COOKIE)!.split(".")[1]!;
    const before = dump(b.who!);
    const count = world.objects.size;
    for (const cookie of [undefined, "", "x", `${b.who}.`, `${b.who}.${"A".repeat(43)}`, `${b.who}.${token}`, `${b.who}.${await hashOf(token)}`, `yerel.${token}`, `${b.who}/../${a.who}.${token}`]) {
      const thief = new Browser(world);
      if (cookie !== undefined) thief.cookies.set(COOKIE, cookie);
      thief.who = b.who;
      for (const work of WORKS)
        for (const space of SPACES)
          for (const body of TRIES[work]) {
            const answer = await thief.post(work, body, { space, headers: { "x-owner": b.who!, "x-session": "yerel" } });
            expect(answer.status, `${work} ${space} ${cookie}`).toBe(401);
            expect(await answer.json()).toEqual({ kind: "signedOut", message: "giriş yapılmamış" });
          }
      const live = await thief.live("ilk", b.who);
      expect([live.status, live.webSocket]).toEqual([401, undefined]);
    }
    expect(dump(b.who!)).toBe(before);
    expect(world.objects.size).toBe(count);
  });

  it("uydurma hesap adı sunucuda hesap ya da defter kurmaz", async () => {
    const thief = new Browser(world);
    thief.cookies.set(COOKIE, `${"0".repeat(64)}.${"A".repeat(43)}`);
    await thief.post("open");
    for (const { db } of world.objects.values()) expect(db.prepare("SELECT count(*) AS n FROM sqlite_schema").get()!.n).toBe(0);
  });

  it("A hesabı B'nin hiçbir şeyini okuyamaz ve değiştiremez", async () => {
    const b = await filled();
    const a = new Browser(world);
    await a.enter("a");
    expect(a.who).not.toBe(b.who);
    const before = dump(b.who!);
    expect(before).toContain(SECRET);
    // Çıkış en sonda: ondan sonra A'nın da oturumu yoktur.
    for (const work of [...WORKS.filter((each) => each !== "signOut"), "signOut"] as const)
      for (const space of SPACES)
        for (const body of TRIES[work]) {
          const forged = { "x-owner": b.who!, "x-space": "b-alan", "x-session": "yerel" };
          // Başlıkların hepsinde B olduğunu söylese de çerezi A'nındır.
          expect((await a.post(work, body, { space, headers: { ...forged, "x-person": b.who! } })).status, work).toBe(401);
          const answer = await a.post(work, body, { space, headers: forged });
          const text = await answer.text();
          // Aranan sözcük yanıtta yankılanmaz; görünürse B'nin yazısıdır.
          expect(text, `${work} ${space}`).not.toContain(SECRET);
          expect(answer.status, `${work} ${space}`).toBeLessThan(500);
          expect(dump(b.who!) === before, `${work} ${space} B'ye dokunmamalı`).toBe(true);
        }
    // B'nin kendisi hâlâ her şeyi görür: sınama boş yere geçmiyor.
    const seen = await Promise.all((["open", "content", "search", "notes", "versions", "graph", "openTasks", "recentNotes", "backup", "changes", "pageStart"] as const).map(async (work) => [work, await (await b.post(work, TRIES[work][0]!, { space: "ilk" })).text()]));
    for (const [work, text] of seen.filter(([work]) => work !== "graph")) expect(text, work).toContain(SECRET);
    expect(await (await b.post("list")).text()).toContain("b-silinen");
  });

  it("B'nin dosyasına kimliği bilinse de ulaşılamaz", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: OLD_UNTIL });
    const b = await filled();
    const id = idOf(PICTURE);
    const a = new Browser(world);
    await a.enter("a");
    await a.post("open");
    const token = a.cookies.get(COOKIE)!.split(".")[1]!;
    const kept = JSON.stringify([...world.bucket.kept.keys()]);
    const before = dump(b.who!);
    const forged = { "x-owner": b.who!, "x-space": "b-alan", "x-session": "yerel", "x-person": b.who! };
    const paths = [id, id.toUpperCase(), `${b.who}/ilk/${id}`, encodeURIComponent(`../../${b.who}/ilk/${id}`), `..%2F..%2F${b.who}%2Filk%2F${id}`];
    for (const method of ["GET", "HEAD"])
      for (const space of ["ilk", "b-alan", "b-silinen", `../${b.who}/ilk`, encodeURIComponent(`../${b.who}/ilk`)])
        for (const path of paths) {
          for (const headers of [{}, forged, { ...forged, "if-none-match": "x", range: "bytes=0-3" }] as Record<string, string>[]) {
            // Kendi oturumuyla sorunca yok, B'nin adıyla sorunca giriş ister.
            const mine = await a.file(path, { space, method, headers });
            expect(mine.status, `${space} ${path}`).toBe(404);
            expect(await mine.text()).not.toContain(SECRET);
            // Biçimi bozuk adres girişe bakılmadan 404 alır.
            expect((await a.file(path, { space, method, headers, who: b.who })).status).toBe(path.includes("/") ? 404 : 401);
          }
          for (const cookie of [undefined, `${b.who}.`, `${b.who}.${token}`, `${b.who}/../${a.who}.${token}`]) {
            const thief = new Browser(world);
            if (cookie) thief.cookies.set(COOKIE, cookie);
            const answer = await thief.file(path, { space, method, who: b.who, headers: forged });
            // Biçimi bozuk adres girişe bakılmadan 404 alabilir; hiçbir durumda dosya gelmez.
            expect([401, 404], `${path} ${cookie}`).toContain(answer.status);
            if (path === id) expect(answer.status).toBe(401);
            expect(await answer.text()).not.toContain(SECRET);
            expect((await thief.upload(PICTURE, "x.png", { headers: forged })).status).toBe(401);
          }
        }
    // A aynı dosyayı kendisi eklerse kendi kopyası olur; "sunucuda zaten var" denip B'ninki açılmaz.
    expect((await a.upload(new Uint8Array([1]), "x.png", { id })).status).not.toBe(200);
    expect((await a.file(id)).status).toBe(404);
    expect((await a.upload(PICTURE, "x.png", { headers: { "x-owner": b.who! } })).status).toBe(200);
    expect([...world.bucket.kept.keys()].filter((key) => key.startsWith(a.who!))).toEqual([`${a.who}/ilk/${id}`]);
    expect(JSON.stringify([...world.bucket.kept.keys()].filter((key) => key.startsWith(b.who!)))).toBe(kept);
    expect(dump(b.who!)).toBe(before);
    for (const space of ["ilk", "b-alan"]) expect(await (await b.file(id, { space })).text(), "B kendisi görür").toContain(SECRET);
    // Çıkınca aynı adres artık vermez.
    await b.post("signOut");
    expect((await b.file(id, { headers: { "if-none-match": `"${id}"` } })).status).toBe(401);
  });

  it("B'nin canlı haberi yalnız B'ye gider", async () => {
    const b = await filled();
    const a = new Browser(world);
    await a.enter("a");
    await a.post("open");
    const [mine, theirs] = [(await a.live()).webSocket!, (await b.live()).webSocket!];
    expect((await a.live("b-alan")).status).not.toBe(101);
    expect((await a.live("ilk", b.who)).status).toBe(401);
    await b.post("apply", batch([page("b-sayfa", `${SECRET} yeni`)]), { space: "ilk" });
    expect(JSON.stringify(theirs.sent)).toContain(SECRET);
    expect(JSON.stringify(mine.sent)).not.toContain(SECRET);
    expect((await b.live("ilk", b.who, { origin: "https://baska.test" })).status).toBe(403);
  });

  it("sekme hangi hesapla açıldıysa yazısı yalnız ona gider", async () => {
    const tab = new Browser(world);
    await tab.enter("a");
    await tab.post("open");
    const old = tab.who;
    // Aynı tarayıcının başka sekmesinde hesap değişti; bu sekme hâlâ A'nın.
    await tab.enter("b");
    await tab.post("open");
    expect(tab.who).not.toBe(old);
    const answer = await tab.post("apply", batch([page("p", "A'nın yazısı")]), { space: "ilk", headers: { "x-person": old! } });
    expect([answer.status, ((await answer.json()) as { kind: string }).kind]).toEqual([401, "signedOut"]);
    expect(dump(tab.who!)).not.toContain("A'nın yazısı");
    tab.who = undefined;
    expect((await tab.post("apply", batch([page("p", "kimliksiz")]), { space: "ilk" })).status).toBe(401);
  });

  it("yabancı siteden gelen isteği almaz", async () => {
    const a = new Browser(world);
    await a.enter("a");
    for (const origin of ["https://mindfern.test", "null", "http://app.ornek.test"]) expect((await a.post("open", {}, { headers: { origin } })).status).toBe(403);
    expect((await a.post("open", {}, { headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect((await a.fetch("/api/open")).status).toBe(405);
  });
});

describe("Google ile giriş", () => {
  const came = async (browser: Browser, address: string) => {
    const answer = await browser.fetch(address);
    return { to: answer.headers.get("location"), in: browser.cookies.has(COOKIE) };
  };

  it("izinli hesap girer; istek yalnız kimliği sorar, çerez güvenlidir", async () => {
    const a = new Browser(world);
    const asked = await a.fetch("/auth/google?next=/s/sayfa-1");
    const { searchParams, origin } = new URL(asked.headers.get("location")!);
    expect(origin).toBe("https://google.test");
    expect(Object.fromEntries(searchParams)).toMatchObject({ scope: "openid email", response_type: "code", code_challenge_method: "S256", redirect_uri: `${SITE}/auth/callback` });
    expect(searchParams.toString()).not.toContain("sir");
    const answer = await a.fetch(world.google.choose(searchParams, PEOPLE.a));
    expect(answer.headers.get("location")).toBe("/s/sayfa-1");
    const line = answer.headers.getSetCookie().find((each) => each.startsWith(`${COOKIE}=`))!;
    for (const part of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"]) expect(line).toContain(part);
    expect(line).not.toContain("Domain");
    const me = (await (await a.post("me")).json()) as { who: string; email: string };
    expect(me).toEqual({ who: expect.stringMatching(/^[0-9a-f]{64}$/), email: "Ayse@ornek.test" });
    // Kimlik kişiden türemez: hesabını silip yeniden giren, eskisiyle ilgisi olmayan bir hesap açar.
    expect(me.who).not.toBe(await hashOf("google:1001"));
    // Sunucuda belirtecin kendisi durmaz.
    expect(dump(me.who)).not.toContain(a.cookies.get(COOKIE)!.split(".")[1]);
  });

  it("dönüşte depo ya da hesap yanıt vermezse giriş ekranına dönülür", async () => {
    for (const name of ["Depot depo", "Account"]) {
      const world = cloud();
      const one = new Browser(world);
      const to = await one.ask(PEOPLE.a);
      const { getByName } = name === "Account" ? world.env.ACCOUNT : world.env.DEPOT;
      const broken = { getByName: (id: string) => Object.assign(Object.create(getByName(id)), { fetch: async () => Response.json({ kind: "other" }, { status: 500 }) }) };
      Object.assign(world.env, name === "Account" ? { ACCOUNT: broken } : { DEPOT: broken });
      const answer = await one.fetch(to);
      expect([answer.status, answer.headers.get("location"), one.cookies.has("__Host-mindfern")], name).toEqual([302, "/?giris=olmadi", false]);
    }
  });

  it("izinsiz hesap giremez; liste boşsa kimse giremez", async () => {
    const x = new Browser(world);
    expect(await came(x, await x.ask(PEOPLE.yabanci))).toEqual({ to: "/?giris=izinsiz", in: false });
    world.env.ALLOWED_EMAILS = " , ";
    expect(await came(x, await x.ask(PEOPLE.a))).toEqual({ to: "/?giris=izinsiz", in: false });
    expect(world.objects.size).toBe(0);
  });

  it("izni kaldırılan, açık oturumuyla da giremez", async () => {
    const a = new Browser(world);
    await a.enter("a");
    expect((await a.post("open")).status).toBe(200);
    world.env.ALLOWED_EMAILS = "bora@ornek.test";
    expect((await a.post("open")).status).toBe(401);
  });

  it("tutmayan kimlik belirtecini kabul etmez", async () => {
    const past = Math.floor(Date.now() / 1000) - 10;
    const bad: [string, object][] = [
      ["başka alıcı", { aud: "baska" }],
      ["başka isteyen", { azp: "baska" }],
      ["başka veren", { iss: "https://kotu.test" }],
      ["süresi dolmuş", { exp: past }],
      ["gelecekten", { iat: past + 5000 }],
      ["başka nonce", { nonce: "x" }],
      ["nonce yok", { nonce: undefined }],
      ["doğrulanmamış e-posta", { email_verified: false }],
      ["yazıyla doğrulanmış", { email_verified: "true" }],
      ["hesap numarası yok", { sub: undefined }],
    ];
    for (const [what, change] of bad) {
      const a = new Browser(world);
      expect(await came(a, await a.ask(PEOPLE.a, change)), what).toEqual({ to: "/?giris=olmadi", in: false });
    }
    const other = await fakeGoogle().makeKey();
    const claims = (token: string) => JSON.parse(atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))) as Record<string, unknown>;
    const seals: [string, (token: string) => Promise<string> | string][] = [
      ["başka anahtar", (token) => world.google.sign(claims(token), other)],
      ["imzasız", async (token) => `${(await world.google.sign(claims(token), undefined, { alg: "none", kid: "k1" })).split(".").slice(0, 2).join(".")}.`],
      ["alg none", (token) => world.google.sign(claims(token), undefined, { alg: "none", kid: "k1" })],
      ["bilinmeyen anahtar", (token) => world.google.sign(claims(token), undefined, { alg: "RS256", kid: "k2" })],
      ["değiştirilmiş", (token) => token.replace(/\.(.)/, (_, first: string) => `.${first === "e" ? "f" : "e"}`)],
    ];
    for (const [what, sealed] of seals) {
      const a = new Browser(world);
      expect(await came(a, await a.ask(PEOPLE.a, {}, sealed)), what).toEqual({ to: "/?giris=olmadi", in: false });
    }
  });

  it("girişi başlatmayan tarayıcı başkasının koduyla giremez; kod bir kez geçer", async () => {
    const [a, victim] = [new Browser(world), new Browser(world)];
    const address = await a.ask(PEOPLE.a);
    expect(await came(victim, address)).toEqual({ to: "/?giris=olmadi", in: false });
    await victim.fetch("/auth/google");
    expect(await came(victim, address)).toEqual({ to: "/?giris=olmadi", in: false });
    expect(await came(a, address)).toEqual({ to: "/", in: true });
    const again = new Browser(world);
    expect((await came(again, address)).in).toBe(false);
  });

  it("girişten sonra başka siteye gönderilmez", async () => {
    for (const next of ["//kotu.test", "https://kotu.test", "/\\kotu.test", "/auth/google", "/s/a%0d%0aset-cookie:x", "javascript:alert(1)"]) {
      const a = new Browser(world);
      expect((await a.fetch(await a.ask(PEOPLE.a, {}, undefined, `?next=${encodeURIComponent(next)}`))).headers.get("location"), next).toBe("/");
    }
  });

  it("kayıtlara e-posta, kod ve not yazılmaz", async () => {
    const a = new Browser(world);
    await came(a, await a.ask(PEOPLE.a, { nonce: "x" }));
    await came(a, await a.ask(PEOPLE.yabanci));
    await a.enter("a");
    await a.post("open");
    await a.post("apply", { batches: SECRET }, { space: "ilk" });
    const { db } = [...world.objects].find(([name]) => name.startsWith("Notebook"))![1];
    db.exec("DROP TABLE contents");
    expect((await a.post("content", { id: SECRET }, { space: "ilk" })).status).toBe(500);
    expect(logs.length).toBeGreaterThan(1);
    expect(logs.join("\n")).not.toMatch(/ornek|@|1001|GIZLI|eyJ/i);
  });
});

describe("oturum", () => {
  it("çıkan cihazın oturumu ve canlı bağlantısı kapanır, öbür cihaz açık kalır", async () => {
    const [phone, desk] = [new Browser(world), new Browser(world)];
    for (const each of [phone, desk]) await each.enter("a");
    await desk.post("open");
    const [first, second] = [(await phone.live()).webSocket!, (await desk.live()).webSocket!];
    const kept = phone.cookies.get(COOKIE)!;
    expect((await phone.post("signOut")).status).toBe(200);
    expect(phone.cookies.has(COOKIE)).toBe(false);
    // Çerezi saklayan da artık giremez.
    phone.cookies.set(COOKIE, kept);
    expect((await phone.post("open")).status).toBe(401);
    expect([first.sent.at(-1), first.closed, second.closed]).toEqual([{ signedOut: true }, true, false]);
    expect((await desk.post("open")).status).toBe(200);
  });

  it("bütün cihazlardan çıkılır, başka hesaba dokunulmaz", async () => {
    const [phone, desk, other] = [new Browser(world), new Browser(world), new Browser(world)];
    await phone.enter("a");
    await desk.enter("a");
    await other.enter("b");
    await desk.post("open");
    await desk.post("add", { id: "is", name: "İş", icon: null });
    const sockets = [(await phone.live()).webSocket!, (await desk.live("is")).webSocket!];
    expect((await phone.post("signOut", { everywhere: true })).status).toBe(200);
    expect(sockets.map(({ closed }) => closed)).toEqual([true, true]);
    expect((await desk.post("open")).status).toBe(401);
    expect((await other.post("open")).status).toBe(200);
  });

  it("çıkış silinmiş alanın canlı bağlantısını da kapatır, alan silinince açık bağlantı kapanır", async () => {
    const a = new Browser(world);
    await a.enter("a");
    await a.post("open");
    await a.post("add", { id: "is", name: "İş", icon: null });
    const before = (await a.live("is")).webSocket!;
    expect((await a.post("delete", { id: "is", from: "ilk" })).status).toBe(200);
    expect([before.sent.at(-1), before.closed]).toEqual([{ gone: true }, true]);
    // Silinmiş alan geri getirilebilsin diye defteri durur; ona bağlanan sekme çıkışta açık kalmamalı.
    const late = (await a.live("is")).webSocket!;
    expect(late.closed).toBe(false);
    await a.post("signOut");
    expect([late.sent.at(-1), late.closed]).toEqual([{ signedOut: true }, true]);
  });

  it("süresi dolar; kullanılan oturum günde bir uzar", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = new Browser(world);
    await a.enter("a");
    const renewed = async () => (await a.post("me")).headers.getSetCookie().length;
    expect(await renewed()).toBe(0);
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect([await renewed(), await renewed()]).toEqual([1, 0]);
    vi.setSystemTime(Date.now() + SESSION_AGE - DAY);
    expect((await a.post("me")).status).toBe(200);
    vi.setSystemTime(Date.now() + SESSION_AGE + 1);
    expect((await a.post("me")).status).toBe(401);
  });

  it("ortadaki kayıt reddedilince istek 500 vermez, sekme neyin yazıldığını öğrenir", async () => {
    const a = new Browser(world);
    await a.enter("a");
    await a.post("open");
    const [good, bad, after] = [batch([page("p1", "sağlam")]), batch([{ op: "put", table: "pages", id: "p2", set: { yok: 1 } }]), batch([page("p3", "arkadaki")])];
    const answer = await a.post("apply", { ...good, batches: [good, bad, after].flatMap(({ batches }) => batches) }, { space: "ilk" });
    expect(answer.status).toBe(200);
    const { results } = (await answer.json()) as { results: { problem?: unknown }[] };
    expect(results.map(({ problem }) => Boolean(problem))).toEqual([false, true]);
  });

  it("canlı bağlantı bir günden uzun haber almaz", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = new Browser(world);
    await a.enter("a");
    await a.post("open");
    const socket = (await a.live()).webSocket!;
    vi.setSystemTime(Date.now() + DAY + 1);
    await a.post("apply", batch([page("p", "x")]), { space: "ilk" });
    expect([socket.sent.length, socket.closed]).toEqual([1, true]);
  });
});

describe("canlıya çıkan sunucu", () => {
  const find = (path: string) => (/\.\w+$/.test(path) ? path : ([`${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find((each) => existsSync(each)) ?? `${path}.ts`));
  /** Bir dosyanın içe aldığı bütün dosyalar. */
  const reach = (file: string, found = new Set<string>()): Set<string> => {
    if (found.has(file)) return found;
    found.add(file);
    for (const [, name] of readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?"(\.[^"]+)"/g)) reach(find(resolve(file, "..", name!)), found);
    return found;
  };
  const settings = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "")) as Record<string, unknown>;

  it("girişsiz deneme yolunu ve sahte Google'ı içermez", () => {
    const live = settings("server/wrangler.jsonc");
    const files = [...reach(resolve("server", live.main as string))];
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((file) => /server\/local|\/tests\//.test(file))).toEqual([]);
    for (const file of files) expect(readFileSync(file, "utf8"), file).not.toMatch(/owner: "|sahte-google|"yerel"/);
    expect(reach(resolve("server/local/index.ts")).size).toBeGreaterThan(files.length);
  });

  it("deneme sunucusunun ayarında internet adresi yoktur; yüklense de yanıt vermez", async () => {
    for (const file of ["server/local/wrangler.jsonc", "tests/worker/wrangler.jsonc"]) {
      const { routes, route, workers_dev, preview_urls, dev } = settings(file) as { routes?: unknown; route?: unknown; workers_dev: boolean; preview_urls: boolean; dev: { ip: string } };
      expect([routes, route, workers_dev, preview_urls, dev.ip]).toEqual([undefined, undefined, false, false, "127.0.0.1"]);
    }
    const { default: local } = await import("../server/local/index");
    const ask = (site: string) => local.fetch(new Request(`${site}/api/me`, { method: "POST", body: "{}", headers: { origin: site, "content-type": "application/json", "content-length": "2" } }), world.env);
    expect((await ask("https://app.mindfern.app")).status).toBe(401);
    expect((await ask("http://127.0.0.1:8788")).status).toBe(200);
  });

  it("deneme sunucusu canlıyla aynı adı taşımaz; yükleme komutlarının sürümü sabittir", () => {
    const names = ["server/wrangler.jsonc", "server/local/wrangler.jsonc", "tests/worker/wrangler.jsonc", "site/wrangler.jsonc"].map((file) => settings(file).name);
    expect(new Set(names).size).toBe(names.length);
    const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(scripts["web:deploy"]).toBe("npm run web:build && npx wrangler@4.177.0 deploy --config server/wrangler.jsonc");
    // Site örnek defter olmadan yüklenmez; canlıya gitmeden önce aynı ayarla bir kez denenir.
    expect(scripts["site:deploy"]).toBe("npm run site:sample && npx wrangler@4.177.0 deploy --dry-run --config site/wrangler.jsonc && npx wrangler@4.177.0 deploy --config site/wrangler.jsonc");
    for (const line of Object.values(scripts)) if (line.includes("wrangler")) expect(line).toMatch(/wrangler@\d+\.\d+\.\d+ /);
  });

  it("arama motorlarına kapalıdır, sırlar olmadan yüklenmez", () => {
    expect(readFileSync("server/public/_headers", "utf8")).toMatch(/X-Robots-Tag: noindex/);
    const { secrets, vars, workers_dev, preview_urls } = settings("server/wrangler.jsonc") as { secrets: { required: string[] }; vars?: unknown; workers_dev: boolean; preview_urls: boolean };
    expect(secrets.required.sort()).toEqual(["ALLOWED_EMAILS", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    // Web 27 Aralık 2026'da herkese açıldı. Fren "mevcut"tur; "kapali" insanları notlarından koparır, yanlışlıkla geri gelmesin.
    expect(["acik", "mevcut"]).toContain((vars as { OPEN_TO_ALL: string }).OPEN_TO_ALL);
    expect([workers_dev, preview_urls]).toEqual([false, false]);
  });
});
