// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLD_UNTIL } from "../server/src/door";
import { GRANT_AGE } from "../server/src/apps";
import { numberOf } from "../server/src/connect";
import { SESSION_AGE } from "../server/src/sessions";
import { ACCOUNT_WORKS, APP_WORKS, FILE_WORKS, NOTEBOOK_WORKS, SESSION_WORKS } from "../server/src/works";
import { Browser, type Cloud, cloud, idOf, SITE } from "./cloud";
import { PEOPLE } from "./worker/google";

/* Mac uygulamasının hesaba bağlanması: onay sayfası, tek kullanımlık kod ve uygulamanın kendi oturumu. */

const COOKIE = "__Host-mindfern";
const LINKING = "__Host-mindfern-bagla";
const PORT = "54321";
const DAY = 24 * 60 * 60 * 1000;
const word = () => randomBytes(32).toString("base64url");
const batch = (id: string, title: string) => ({ since: 0, via: "mac", batches: [{ id: crypto.randomUUID(), tab: "mac", ops: [{ op: "put", table: "pages", id, set: { title } }] }] });

let world: Cloud;
let logs: string[];
beforeEach(() => {
  logs = [];
  for (const each of ["error", "log", "warn", "info"] as const) vi.spyOn(console, each).mockImplementation((...said) => void logs.push(said.join(" ")));
  world = cloud();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Bilgisayardaki uygulama: çerezi yoktur, tarayıcı başlığı göndermez. */
class Mac {
  readonly state = word();
  readonly verifier = word();
  readonly challenge = createHash("sha256").update(this.verifier).digest("base64url");
  who = "";
  token = "";
  constructor(readonly cloud: Cloud) {}
  get address() {
    return `/auth/app?${new URLSearchParams({ port: PORT, challenge: this.challenge, state: this.state })}`;
  }
  raw(path: string, init: RequestInit) {
    return this.cloud.server.fetch(new Request(new URL(path, SITE), init), this.cloud.env);
  }
  exchange(code: string, { verifier = this.verifier, headers = {}, name = "Mac" }: { verifier?: string; headers?: Record<string, string>; name?: unknown } = {}) {
    const body = JSON.stringify({ code, verifier, name });
    return this.raw("/auth/token", { method: "POST", body, headers: { "content-type": "application/json", "content-length": String(body.length), "x-app": "1", ...headers } });
  }
  /** Onaylı tarayıcıyla baştan sona bağlanır. */
  async connect(browser: Browser) {
    const { code } = await approve(browser, this);
    const said = (await (await this.exchange(code!)).json()) as { who: string; token: string };
    [this.who, this.token] = [said.who, said.token];
    return this;
  }
  post(work: string, body: object = {}, { space, headers = {} }: { space?: string; headers?: Record<string, string> } = {}) {
    const text = JSON.stringify(body);
    return this.raw(`/api/${work}${space ? `?space=${space}` : ""}`, {
      method: "POST",
      body: text,
      headers: { authorization: `Bearer ${this.token}`, "x-app": "1", "x-person": this.who, "content-type": "application/json", "content-length": String(new TextEncoder().encode(text).length), ...headers },
    });
  }
  get(path: string, headers: Record<string, string> = {}) {
    return this.raw(path, { headers: { authorization: `Bearer ${this.token}`, "x-app": "1", "x-person": this.who, ...headers } });
  }
  live(space = "ilk", headers: Record<string, string> = {}) {
    return this.get(`/api/live?space=${space}&tab=${crypto.randomUUID()}`, { upgrade: "websocket", ...headers }) as Promise<Response & { webSocket?: { sent: unknown[]; closed: boolean } }>;
  }
}

const keyIn = (page: string) => /name="key" value="([\w-]{43})"/.exec(page)?.[1];
const press = (browser: Browser, key: string | undefined, answer = "yes", headers: Record<string, string> = {}) => {
  const body = new URLSearchParams({ key: key ?? "", answer }).toString();
  return browser.fetch("/auth/app", { method: "POST", body, headers: { origin: SITE, "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length), ...headers } });
};
/** Sayfayı açar, düğmeye basar; uygulamaya dönen adresi çözer. */
async function approve(browser: Browser, mac: Mac, answer = "yes") {
  expect((await browser.fetch(mac.address)).headers.get("location")).toBe("/auth/app");
  const page = await (await browser.fetch("/auth/app")).text();
  const to = new URL((await press(browser, keyIn(page), answer)).headers.get("location")!);
  return { page, to, code: to.searchParams.get("code"), error: to.searchParams.get("error"), state: to.searchParams.get("state") };
}
const signedIn = async (name: "a" | "b") => {
  const browser = new Browser(world);
  await browser.enter(name);
  await browser.post("open");
  return browser;
};
const dump = (who = "") => JSON.stringify([...world.objects].filter(([name]) => name.includes(who)).map(([name, { db }]) => [name, (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'search%'").all() as { name: string }[]).map((table) => db.prepare(`SELECT * FROM "${table.name}"`).all())]));

describe("onay sayfası", () => {
  it("hesabı ve sayıyı gösterir; kod yalnız 127.0.0.1'e, istenen kapıya döner", async () => {
    const a = await signedIn("a");
    const mac = new Mac(world);
    const { page, to, code, state } = await approve(a, mac);
    expect(page).toContain("Ayse@ornek.test");
    expect(page).toContain(numberOf(mac.challenge));
    expect(page).not.toMatch(/<script|javascript:/i);
    expect([to.origin, to.pathname, state]).toEqual([`http://127.0.0.1:${PORT}`, "/callback", mac.state]);
    expect(code).toMatch(new RegExp(`^${a.who}\\.[\\w-]{43}$`));
    expect(a.cookies.has(LINKING)).toBe(false);
  });

  it("sayı iki tarafta aynı kuralla çıkar", () => {
    // RFC 7636'daki örnek; Rust sınaması da bunu bekler.
    expect(numberOf("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe("3030");
    expect(numberOf("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe("0000");
  });

  it("çerçeveye alınamaz, betik çalıştırmaz, saklanmaz; tarayıcı dilini izler", async () => {
    const a = await signedIn("a");
    await a.fetch(new Mac(world).address);
    const answer = await a.fetch("/auth/app", { headers: { "accept-language": "tr-TR,tr;q=0.9" } });
    const { headers } = answer;
    const csp = headers.get("content-security-policy")!;
    for (const rule of ["default-src 'none'", "form-action 'self' http://127.0.0.1:*", "frame-ancestors 'none'", "base-uri 'none'"]) expect(csp).toContain(rule);
    expect(csp).not.toContain("script-src");
    expect([headers.get("x-frame-options"), headers.get("cache-control"), headers.get("referrer-policy")]).toEqual(["DENY", "no-store", "same-origin"]);
    expect(await answer.text()).toContain("Bu Mac'i bağla");
    expect(await (await a.fetch("/auth/app", { headers: { "accept-language": "de" } })).text()).toContain("Connect this Mac");
  });

  it("e-posta sayfaya yazı olarak konur", async () => {
    const evil = `"<img/src=x>&"@ornek.test`;
    world.env.ALLOWED_EMAILS = evil;
    const a = new Browser(world);
    await a.fetch(await a.ask({ sub: "9", email: evil, email_verified: true }));
    await a.fetch(new Mac(world).address);
    const page = await (await a.fetch("/auth/app")).text();
    expect(page).not.toContain("<img");
    expect(page).toContain("&quot;&lt;img/src=x&gt;&amp;&quot;@ornek.test");
  });

  it("bozuk isteği almaz: başka adrese ya da sistem kapısına dönülemez", async () => {
    const a = await signedIn("a");
    const good = { port: PORT, challenge: word(), state: word() };
    const bad: Record<string, string>[] = [{ port: "80" }, { port: "1023" }, { port: "65536" }, { port: "054321" }, { port: "1234@kotu.test" }, { port: "5432/.kotu" }, { port: "" }, { challenge: "kisa" }, { challenge: `${word()}A` }, { state: "a b" }, { state: `${word().slice(1)}.` }];
    for (const change of bad) {
      const answer = await a.fetch(`/auth/app?${new URLSearchParams({ ...good, ...change })}`);
      expect([answer.status, answer.headers.get("location"), a.cookies.has(LINKING)], JSON.stringify(change)).toEqual([400, null, false]);
    }
    expect((await a.fetch("/auth/app")).status).toBe(400);
    for (const kept of ["80.x.y", `1234@kotu.test.${word()}.${word()}`, `${PORT}.${word()}.${word()}.x`]) {
      a.cookies.set(LINKING, kept);
      expect((await a.fetch("/auth/app")).status).toBe(400);
    }
  });

  it("girmemiş kişi önce Google'a gider, dönünce onay sayfasını görür; kod kendiliğinden verilmez", async () => {
    const a = new Browser(world);
    await a.fetch(new Mac(world).address);
    const next = (await a.fetch("/auth/app")).headers.get("location")!;
    expect(next).toBe("/auth/google?next=/auth/app");
    const answer = await a.fetch(await a.ask(PEOPLE.a, {}, undefined, next.slice("/auth/google".length)));
    expect(answer.headers.get("location")).toBe("/auth/app");
    expect((await a.fetch("/auth/app")).status).toBe(200);
    expect(dump()).not.toContain("challenge");
    // Hesaplar listesi, eski kimliğiyle bakılan boş hesap ve yeni hesap.
    expect([...world.objects.keys()].map((name) => name.split(" ")[0]).sort()).toEqual(["Account", "Account", "Depot"]);
  });

  it("vazgeçince, izinsiz hesapta ve Google hatasında uygulamaya nedeni söylenir", async () => {
    const mac = new Mac(world);
    expect((await approve(await signedIn("a"), mac, "no")).error).toBe("access_denied");
    for (const [person, change, said] of [[PEOPLE.yabanci, {}, "not_allowed"], [PEOPLE.a, { nonce: "x" }, "failed"]] as const) {
      const x = new Browser(world);
      await x.fetch(mac.address);
      const answer = await x.fetch(await x.ask(person, change, undefined, "?next=/auth/app"));
      const to = new URL(answer.headers.get("location")!);
      expect([to.origin, to.searchParams.get("error"), to.searchParams.get("state"), to.searchParams.has("code")]).toEqual([`http://127.0.0.1:${PORT}`, said, mac.state, false]);
      expect([...x.cookies]).toEqual([]);
    }
  });

  it("mevcut: hesabı olan Mac'ini bağlar; hesabı olmayana bağlanırken de hesap açılmaz", async () => {
    world.env.OPEN_TO_ALL = "mevcut";
    const link = async () => {
      const x = new Browser(world);
      await x.fetch(new Mac(world).address);
      return (await x.fetch(await x.ask(PEOPLE.yabanci, {}, undefined, "?next=/auth/app"))).headers.get("location")!;
    };
    expect(new URL(await link()).searchParams.get("error")).toBe("not_allowed");
    expect(world.objects.get("Depot depo")!.db.prepare("SELECT count(*) AS n FROM accounts").get()!.n).toBe(0);
    world.env.OPEN_TO_ALL = "acik";
    expect(await link()).toBe("/auth/app");
    world.env.OPEN_TO_ALL = "mevcut";
    expect(await link()).toBe("/auth/app");
  });

  it("yabancı site onaylatamaz; düğme yalnız ekrandaki isteği ve oturumu onaylar", async () => {
    const a = await signedIn("a");
    const mac = new Mac(world);
    await a.fetch(mac.address);
    const key = keyIn(await (await a.fetch("/auth/app")).text());
    for (const origin of ["https://kotu.test", "null", ""]) expect((await press(a, key, "yes", { origin })).status).toBe(403);
    expect((await press(a, key, "yes", { "content-type": "text/plain" })).status).toBe(403);
    // Sayfa açıkken başka bir istek geldi: eski düğme yenisini onaylamaz, sayfa yeniden gösterilir.
    await a.fetch(new Mac(world).address);
    for (const wrong of [key, undefined, "", word()]) expect((await press(a, wrong)).headers.get("location")).toBe("/auth/app");
    // Başkasının oturumunda da geçmez.
    const b = await signedIn("b");
    await b.fetch(mac.address);
    expect((await press(b, key)).headers.get("location")).toBe("/auth/app");
    expect(dump()).not.toContain(mac.challenge);
    // Oturumu kapanmışsa kod verilmez; Google'a da geçilmez, çünkü sayfanın kuralı onu keser.
    await a.fetch(mac.address);
    await a.post("signOut");
    expect((await press(a, key)).status).toBe(400);
  });
});

describe("tek kullanımlık kod", () => {
  it("bir kez geçer; tutmayan deneme de kodu bitirir", async () => {
    const a = await signedIn("a");
    const mac = new Mac(world);
    const { code } = await approve(a, mac);
    const first = await mac.exchange(code!);
    expect([first.status, first.headers.get("cache-control"), first.headers.getSetCookie()]).toEqual([200, "no-store", []]);
    expect(await first.json()).toEqual({ who: a.who, email: "Ayse@ornek.test", token: expect.stringMatching(new RegExp(`^${a.who}\\.[\\w-]{43}$`)) });
    expect((await mac.exchange(code!)).status).toBe(401);
    const second = (await approve(a, mac)).code!;
    expect((await mac.exchange(second, { verifier: word() })).status).toBe(401);
    expect((await mac.exchange(second)).status).toBe(401);
  });

  it("iki dakikada biter", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = await signedIn("a");
    const mac = new Mac(world);
    const [late, soon] = [(await approve(a, mac)).code!, (await approve(a, mac)).code!];
    vi.setSystemTime(Date.now() + GRANT_AGE - 1000);
    expect((await mac.exchange(soon)).status).toBe(200);
    vi.setSystemTime(Date.now() + 2000);
    expect(GRANT_AGE).toBe(120_000);
    expect((await mac.exchange(late)).status).toBe(401);
  });

  it("başka hesapta, bozuk biçimde ve izni kaldırılmış hesapta geçmez", async () => {
    const [a, b] = [await signedIn("a"), await signedIn("b")];
    const mac = new Mac(world);
    const { code } = await approve(a, mac);
    const secret = code!.split(".")[1]!;
    const made = world.objects.size;
    expect((await mac.exchange(`${b.who}.${secret}`)).status).toBe(400);
    expect((await mac.exchange(`${"0".repeat(64)}.${secret}`)).status).toBe(400);
    // Mührü tutmayan kod hiçbir hesaba sorulmaz.
    expect(world.objects.size).toBe(made);
    for (const bad of ["", "x", secret, `${code}x`, null]) expect((await mac.exchange(bad as string)).status).toBe(400);
    world.env.ALLOWED_EMAILS = "bora@ornek.test";
    expect((await mac.exchange(code!)).status).toBe(401);
    world.env.ALLOWED_EMAILS = "ayse@ornek.test";
    expect((await mac.exchange(code!)).status).toBe(401);
    expect(dump()).not.toContain('"made"');
  });

  it("tarayıcıdan çağrılamaz; eski uygulamaya güncellemesi söylenir", async () => {
    const a = await signedIn("a");
    const mac = new Mac(world);
    const { code } = await approve(a, mac);
    for (const headers of [{ origin: SITE }, { cookie: "x=y" }, { "sec-fetch-site": "none" }, { "content-type": "text/plain" }] as Record<string, string>[]) expect((await mac.exchange(code!, { headers })).status).toBe(403);
    const old = await mac.exchange(code!, { headers: { "x-app": "0" } });
    expect([old.status, ((await old.json()) as { kind: string }).kind]).toEqual([400, "oldApp"]);
    expect((await mac.exchange(code!, { headers: { "content-length": "5000" } })).status).toBe(413);
    expect((await mac.raw("/auth/token", { method: "GET" })).status).toBe(405);
    // Bunların hiçbiri kodu harcamadı.
    expect((await mac.exchange(code!)).status).toBe(200);
  });

  it("en çok beş kod bekler", async () => {
    // Sunucu saati kurulurken alır; sahte saat ondan önce başlamazsa aynı milisaniyede verilen kodların sırası belirsiz kalır.
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = await signedIn("a");
    const mac = new Mac(world);
    const codes: string[] = [];
    for (let i = 0; i < 6; i++) {
      vi.setSystemTime(Date.now() + 10);
      codes.push((await approve(a, mac)).code!);
    }
    expect((await mac.exchange(codes[0]!)).status).toBe(401);
    expect((await mac.exchange(codes[1]!)).status).toBe(200);
  });
});

describe("bağlı uygulama", () => {
  it("tarayıcının ayarları uygulamaya sızmaz, uygulama da onları dolaylı yoldan yazamaz", async () => {
    const a = await signedIn("a");
    const mac = await new Mac(world).connect(a);
    const socket = (await mac.live()).webSocket!;
    const setting = (id: string, name: string, value: unknown) => ({ since: 0, via: "x", batches: [{ id, tab: "x", ops: [{ op: "put", table: "settings", id: name, set: { value } }] }] });
    await a.post("apply", setting("k1", "plugs", { komut: "GIZLI" }), { space: "ilk" });
    expect(socket.sent.length).toBeGreaterThan(1);
    expect(JSON.stringify(socket.sent)).not.toContain("GIZLI");
    // Tanınan kaydın kimliği başka içerikle yeniden gönderilir.
    await mac.post("apply", setting("k1", "assistant", { url: "KOTU" }), { space: "ilk" });
    await mac.post("apply", setting("k2", "assistant", { url: "KOTU" }), { space: "ilk" });
    expect(await (await a.post("open", {}, { space: "ilk" })).text()).not.toContain("KOTU");
  });

  it("yalnız kendi listesindeki işleri yapar; öbürleri kapalıdır", async () => {
    const mac = await new Mac(world).connect(await signedIn("a"));
    expect(await (await mac.post("me")).json()).toEqual({ who: mac.who, email: "Ayse@ornek.test" });
    expect((await mac.post("list")).status).toBe(200);
    expect((await mac.post("add", { id: "mac-alan", name: "İş", icon: null })).status).toBe(200);
    expect((await mac.post("apply", batch("p", "Mac'ten"), { space: "mac-alan" })).status).toBe(200);
    expect(await (await mac.post("changes", { since: 0 }, { space: "mac-alan" })).text()).toContain("Mac'ten");
    const bytes = new Uint8Array([1, 2, 3]);
    const upload = await mac.raw("/api/addFile?space=mac-alan", { method: "POST", body: bytes, headers: { authorization: `Bearer ${mac.token}`, "x-app": "1", "x-person": mac.who, "content-type": "application/octet-stream", "content-length": "3", "x-digest": idOf(bytes), "x-name": "a.bin" } });
    expect(upload.status).toBe(200);
    expect((await mac.get(`/api/file/${idOf(bytes)}?space=mac-alan`)).status).toBe(200);
    expect((await mac.live("mac-alan")).status).toBe(101);
    expect((await mac.post("delete", { id: "mac-alan", from: "ilk" })).status).toBe(200);
    const closed = [...ACCOUNT_WORKS, ...NOTEBOOK_WORKS, ...FILE_WORKS, ...SESSION_WORKS].filter((work) => !(APP_WORKS as readonly string[]).includes(work));
    for (const work of ["erase", "restore", "restoreSpace", "backup", "open", "enter", "outside", "devices", "leaveDevice"]) expect(closed).toContain(work);
    for (const work of closed) expect((await mac.post(work, {}, { space: "ilk" })).status, work).toBe(404);
  });

  it("A'nın uygulaması B'ye ulaşamaz", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: OLD_UNTIL });
    const [a, b] = [await signedIn("a"), await signedIn("b")];
    const [mac, theirs] = [await new Mac(world).connect(a), await new Mac(world).connect(b)];
    await b.post("add", { id: "b-alan", name: "GIZLI alan", icon: null });
    await b.post("apply", batch("b-sayfa", "GIZLI"), { space: "b-alan" });
    const bytes = new TextEncoder().encode("GIZLI dosya") as Uint8Array<ArrayBuffer>;
    await b.upload(bytes, "x.bin", { space: "b-alan" });
    const before = dump(b.who);
    expect(before).toContain("GIZLI");
    const forged = { "x-owner": b.who!, "x-space": "b-alan", "x-session": "yerel" };
    const tries: [string, object][] = [["me", {}], ["list", {}], ["add", { id: "b-alan", name: "x", icon: null }], ["delete", { id: "b-alan", from: "ilk" }], ["apply", batch("b-sayfa", "ele geçti")], ["changes", { since: 0 }], ["contents", { ids: ["b-sayfa"] }], ["fill", { on: true }], ["room", { owner: b.who }], ["signOut", {}]];
    // Uygulamanın POST ile gelen bütün işleri burada denenir.
    expect(tries.map(([work]) => work).sort()).toEqual(APP_WORKS.filter((work) => !["addFile", "file", "live"].includes(work)).sort());
    const secret = mac.token.split(".")[1]!;
    for (const [work, body] of tries.filter(([work]) => work !== "add")) {
      expect((await mac.post(work, body, { space: "b-alan", headers: { ...forged, "x-person": b.who! } })).status, work).toBe(401);
      expect((await mac.post(work, body, { space: "b-alan", headers: { ...forged, authorization: `Bearer ${b.who}.${secret}`, "x-person": b.who! } })).status, work).toBe(401);
      if (work === "signOut") continue;
      const answer = await mac.post(work, body, { space: "b-alan", headers: forged });
      expect(await answer.text(), work).not.toContain("GIZLI");
      expect(answer.status).toBeLessThan(500);
    }
    for (const who of [mac.who, b.who!]) {
      const answer = await mac.get(`/api/file/${idOf(bytes)}?space=b-alan&who=${b.who}`, { ...forged, "x-person": who });
      expect(answer.status).toBe(who === mac.who ? 404 : 401);
      expect((await mac.live("b-alan", { ...forged, "x-person": who })).status).not.toBe(101);
    }
    expect(dump(b.who)).toBe(before);
    expect((await theirs.post("me")).status).toBe(200);
  });

  it("çerezle başlık birlikte gelmez; belirteçler birbirinin yerine geçmez", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: OLD_UNTIL });
    const a = await signedIn("a");
    const mac = await new Mac(world).connect(a);
    const session = a.cookies.get(COOKIE)!;
    for (const headers of [{ cookie: `${COOKIE}=${session}` }, { origin: SITE }, { "sec-fetch-site": "same-origin" }, { "sec-fetch-mode": "cors" }] as Record<string, string>[]) {
      expect((await mac.post("me", {}, { headers })).status).toBe(403);
      expect((await mac.get(`/api/file/${"0".repeat(64)}?space=ilk`, headers)).status).toBe(403);
      expect((await mac.live("ilk", headers)).status).toBe(403);
    }
    // Tarayıcı `Authorization` ekleyince de çerezine bakılmaz.
    expect((await a.post("me", {}, { headers: { authorization: `Bearer ${mac.token}`, "x-app": "1" } })).status).toBe(403);
    // Çerezdeki belirteç başlıkta geçmez.
    expect((await mac.post("me", {}, { headers: { authorization: `Bearer ${session}` } })).status).toBe(401);
    // Uygulamanınki çerezde geçmez.
    const thief = new Browser(world);
    thief.cookies.set(COOKIE, mac.token);
    thief.who = mac.who;
    expect((await thief.post("me")).status).toBe(401);
    expect((await thief.post("list")).status).toBe(401);
    for (const authorization of ["", "Bearer", "Bearer x", mac.token, `Basic ${mac.token}`, `Bearer ${mac.token} x`, `Bearer ${mac.who}.${"A".repeat(43)}`]) expect((await mac.post("me", {}, { headers: { authorization } })).status, authorization).toBe(401);
    for (const headers of [{ "x-person": "" }, { "x-person": "baska" }] as Record<string, string>[]) expect((await mac.post("me", {}, { headers })).status).toBe(401);
    const old = await mac.post("me", {}, { headers: { "x-app": "2" } });
    expect([old.status, ((await old.json()) as { kind: string }).kind]).toEqual([400, "oldApp"]);
    // Yabancı site bu başlığı gönderemez: ön soruya izin çıkmaz.
    const asked = await mac.raw("/api/me", { method: "OPTIONS", headers: { origin: "https://kotu.test", "access-control-request-headers": "authorization" } });
    expect([asked.status, [...asked.headers.keys()].filter((name) => name.startsWith("access-control"))]).toEqual([405, []]);
    expect((await mac.post("me")).status).toBe(200);
  });

  it("kendi oturumunu kapatır; öbür cihazlara dokunamaz", async () => {
    const a = await signedIn("a");
    const [mac, other] = [await new Mac(world).connect(a), await new Mac(world).connect(a)];
    const [mine, theirs] = [(await mac.live()).webSocket!, (await other.live()).webSocket!];
    expect((await mac.post("signOut", { everywhere: true })).status).toBe(403);
    const done = await mac.post("signOut");
    expect([done.status, done.headers.getSetCookie()]).toEqual([200, []]);
    expect((await mac.post("me")).status).toBe(401);
    expect([mine.sent.at(-1), mine.closed, theirs.closed]).toEqual([{ signedOut: true }, true, false]);
    expect((await other.post("me")).status).toBe(200);
    expect((await a.post("me")).status).toBe(200);
  });

  it("web'de görünür ve oradan tek tek çıkarılır; başkasının cihazına dokunulmaz", async () => {
    const [a, b] = [await signedIn("a"), await signedIn("b")];
    const devices = async (browser: Browser) => (await (await browser.post("devices")).json()) as { id: string; name: string; made: number }[];
    expect(await devices(a)).toEqual([]);
    const [mac, other, theirs] = [await new Mac(world).connect(a), await new Mac(world).connect(a), await new Mac(world).connect(b)];
    const list = await devices(a);
    expect(list.map(({ name }) => name)).toEqual(["Mac", "Mac"]);
    expect(Object.keys(list[0]!).sort()).toEqual(["id", "made", "name"]);
    const socket = (await theirs.live()).webSocket!;
    for (const id of [(await devices(b))[0]!.id, "yok", null, { id: 1 }]) expect(((await (await a.post("leaveDevice", { id })).json()) as unknown[]).length).toBe(2);
    expect([(await theirs.post("me")).status, socket.closed]).toEqual([200, false]);
    const live = (await mac.live()).webSocket!;
    const left = (await (await a.post("leaveDevice", { id: list[1]!.id })).json()) as unknown[];
    expect(left).toHaveLength(1);
    const alive = [(await mac.post("me")).status, (await other.post("me")).status];
    expect(alive.sort()).toEqual([200, 401]);
    expect(live.closed).toBe((await mac.post("me")).status === 401);
    expect((await a.post("me")).status).toBe(200);
  });

  it("\"Bütün cihazlardan çık\" uygulamayı ve bekleyen kodu da bitirir; tek tarayıcıdan çıkmak bitirmez", async () => {
    const [a, phone, b] = [await signedIn("a"), await signedIn("a"), await signedIn("b")];
    const [mac, theirs, late] = [await new Mac(world).connect(a), await new Mac(world).connect(b), new Mac(world)];
    await phone.post("signOut");
    expect((await mac.post("me")).status).toBe(200);
    const { code } = await approve(a, late);
    const live = (await mac.live()).webSocket!;
    await a.post("signOut", { everywhere: true });
    expect([(await mac.post("me")).status, (await late.exchange(code!)).status, live.closed, (await theirs.post("me")).status]).toEqual([401, 401, true, 200]);
  });

  it("30 gün kullanılmazsa kapanır, kullanıldıkça uzar; izni kaldırılan giremez", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const mac = await new Mac(world).connect(await signedIn("a"));
    vi.setSystemTime(Date.now() + SESSION_AGE - DAY);
    expect((await mac.post("me")).status).toBe(200);
    vi.setSystemTime(Date.now() + SESSION_AGE - DAY);
    expect((await mac.post("me")).status).toBe(200);
    world.env.ALLOWED_EMAILS = "bora@ornek.test";
    expect((await mac.post("me")).status).toBe(401);
    world.env.ALLOWED_EMAILS = "ayse@ornek.test";
    vi.setSystemTime(Date.now() + SESSION_AGE + 1);
    expect((await mac.post("me")).status).toBe(401);
  });

  it("en çok on bilgisayar bağlı kalır; adı temizlenir", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = await signedIn("a");
    const macs: Mac[] = [];
    for (let i = 0; i < 11; i++) {
      vi.setSystemTime(Date.now() + 10);
      macs.push(await new Mac(world).connect(a));
    }
    expect([(await macs[0]!.post("me")).status, (await macs[1]!.post("me")).status]).toEqual([401, 200]);
    const mac = new Mac(world);
    const { code } = await approve(a, mac);
    vi.setSystemTime(Date.now() + 10);
    await mac.exchange(code!, { name: ` Ev\n\u202e Mac ${"x".repeat(100)}` });
    const [first] = (await (await a.post("devices")).json()) as { name: string }[];
    expect(first!.name).toMatch(/^Ev Mac x{53}$/);
  });

  it("sunucuda ve kayıtlarda kodun, belirtecin kendisi durmaz", async () => {
    const a = await signedIn("a");
    const mac = new Mac(world);
    const { code } = await approve(a, mac);
    expect(dump()).toContain(mac.challenge);
    expect(dump()).not.toContain(code!.split(".")[1]);
    await mac.exchange(code!).then(async (answer) => Object.assign(mac, (await answer.json()) as object));
    await mac.exchange(code!);
    expect(dump()).not.toContain(mac.token.split(".")[1]);
    expect(dump()).not.toContain(mac.challenge);
    expect(logs.join("\n")).not.toMatch(/ornek|@|[\w-]{43}/);
  });
});
