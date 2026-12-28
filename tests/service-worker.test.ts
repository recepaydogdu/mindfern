// @vitest-environment node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { compose, decode, LONGEST } from "../src/share/text";
import { type Disk, fakeIdb } from "./idb";

/* `server/sw.js` tarayıcı olmadan: sahte ağ, sahte önbellek. Gerçek tarayıcıdaki hâli ayrıca denenir. */

const ORIGIN = "https://defter.test";
const html = (script: string, init?: ResponseInit) => new Response(`<script src="/assets/${script}"></script>`, { headers: { "content-type": "text/html; charset=utf-8" }, ...init });
const file = (text: string) => new Response(text, { headers: { "content-type": "text/javascript" } });

class Browser {
  readonly stored = new Map<string, Map<string, Response>>();
  net: (path: string) => Response | Promise<Response> = () => Promise.reject(new TypeError("ağ yok"));
  readonly asked: string[] = [];
  /** Arkada süren işler de beklensin mi? */
  settled = true;
  private pathOf = (what: string | { url: string }) => new URL(typeof what === "string" ? what : what.url, ORIGIN).pathname;
  private fetch = async (what: string | { url: string }) => (this.asked.push(this.pathOf(what)), this.net(this.pathOf(what)));
  private caches = {
    open: async (name: string) => {
      const box = this.stored.get(name) ?? this.stored.set(name, new Map()).get(name)!;
      return { match: async (what: string) => box.get(this.pathOf(what))?.clone(), put: async (what: string, answer: Response) => void box.set(this.pathOf(what), answer) };
    },
    match: async (what: string) => [...this.stored.values()].map((box) => box.get(this.pathOf(what))).find(Boolean)?.clone(),
    keys: async () => [...this.stored.keys()],
    delete: async (name: string) => this.stored.delete(name),
  };
  /** Çalışanı yükler; olay gönderen işlevi döner. */
  worker(source: string) {
    const heard = new Map<string, (event: object) => void>();
    const self = { addEventListener: (name: string, run: (event: object) => void) => heard.set(name, run), location: { origin: ORIGIN }, clients: { claim: async () => {} }, skipWaiting: vi.fn(), registration: { unregister: vi.fn(async () => true) } };
    new Function("self", "caches", "fetch", source)(self, this.caches, this.fetch);
    const run = async (name: string, more: object = {}) => {
      const waits: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      heard.get(name)!({ waitUntil: (work: Promise<unknown>) => waits.push(work), respondWith: (given: Promise<Response>) => (answer = given), ...more });
      const got = await answer;
      if (this.settled) await Promise.all(waits);
      return got;
    };
    const ask = (path: string, mode = "no-cors", method = "GET") => run("fetch", { request: { url: ORIGIN + path, mode, method } });
    return { self, run, ask, open: (path = "/") => ask(path, "navigate") };
  }
}
const sourceOf = (files: string[], version: string) => readFileSync("server/sw.js", "utf8").replace("[/* dosyalar */]", JSON.stringify(files)).replace("SÜRÜM", version);

let browser: Browser;
/** Sunucudaki sürüm: sayfa ile dosyası birlikte değişir. */
const serve = (version: string) => (browser.net = (path) => (path === `/assets/ana-${version}.js` ? file(version) : path === "/assets/ortak.js" ? file("ortak") : html(`ana-${version}.js`)));
const install = async (version: string) => {
  const worker = browser.worker(sourceOf([`/assets/ana-${version}.js`, "/assets/ortak.js"], version));
  await worker.run("install");
  return worker;
};
const offline = () => (browser.net = () => Promise.reject(new TypeError("ağ yok")));
beforeEach(() => void (browser = new Browser()));

describe("uygulamanın internetsiz açılması", () => {
  it("bir kez açılan uygulama internetsiz, her adreste açılır", async () => {
    serve("1");
    const worker = await install("1");
    offline();
    expect(await (await worker.open("/a/is/s/sayfa"))!.text()).toContain("ana-1.js");
    expect(await (await worker.ask("/assets/ana-1.js"))!.text()).toBe("1");
  });
  it("sunucuya giden hiçbir isteğe, girişe ve başka siteye karışmaz", async () => {
    serve("1");
    const worker = await install("1");
    browser.asked.length = 0;
    for (const path of ["/api/open", "/api/file/abc", "/auth/google", "/auth/callback"]) for (const mode of ["cors", "navigate"]) expect(await worker.ask(path, mode), path).toBeUndefined();
    expect(await worker.ask("/", "navigate", "POST")).toBeUndefined();
    expect(browser.asked).toEqual([]);
    expect([...browser.stored.values()].flatMap((box) => [...box.keys()]).filter((path) => !/^\/$|^\/assets\//.test(path))).toEqual([]);
  });
  it("yeni sürüm ilk açılışta gelir ve internetsiz de o açılır", async () => {
    serve("1");
    const old = await install("1");
    serve("2");
    expect(await (await old.open())!.text()).toContain("ana-2.js");
    offline();
    expect(await (await old.open())!.text()).toContain("ana-2.js");
    expect(await (await old.ask("/assets/ana-2.js"))!.text()).toBe("2");
    // Eski sürümle açık kalmış sekme kendi parçasını hâlâ bulur.
    expect(await (await old.ask("/assets/ana-1.js"))!.text()).toBe("1");
  });
  it("yenisi kurulunca eski saklananlar silinir, ortak dosya yeniden inmez", async () => {
    serve("1");
    await install("1");
    browser.asked.length = 0;
    serve("2");
    const next = await install("2");
    expect(browser.asked.sort()).toEqual(["/", "/assets/ana-2.js"]);
    await next.run("activate");
    expect([...browser.stored.keys()]).toEqual(["mindfern-kabuk-2"]);
  });
  it("sunucuda olmayan dosyanın yerine gelen sayfa ve hatalı yanıt saklanmaz", async () => {
    serve("1");
    const worker = await install("1");
    await worker.ask("/assets/silinmis.js");
    // Yeni sayfa gelmiş ama dosyası daha gelmemişse boş ekran yerine eskisi açılır.
    browser.net = (path) => (path.startsWith("/assets/") ? html("yok") : html("ana-9.js"));
    expect(await (await worker.open())!.text()).toContain("ana-1.js");
    browser.net = () => html("bozuk.js", { status: 503 });
    // Sunucu hata verirken de saklanan açılır; dosyası eksik kalan sayfa saklanmamıştır.
    expect(await (await worker.open())!.text()).toContain("ana-1.js");
    expect(await browser.stored.get("mindfern-kabuk-1")!.has("/assets/silinmis.js")).toBe(false);
  });
  it("ağ yanıt vermezse beş saniye sonra saklanan açılır", async () => {
    serve("1");
    const worker = await install("1");
    vi.useFakeTimers();
    browser.net = () => new Promise(() => {});
    browser.settled = false;
    const opening = worker.open();
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect(await (await opening)!.text()).toContain("ana-1.js");
  });
  it("kapatma yolu saklananları siler ve kendini kaldırır", async () => {
    serve("1");
    await install("1");
    const off = browser.worker(readFileSync("server/sw-off.js", "utf8"));
    await off.run("install");
    await off.run("activate");
    expect(off.self.skipWaiting).toHaveBeenCalled();
    expect(off.self.registration.unregister).toHaveBeenCalled();
    expect(browser.stored.size).toBe(0);
  });
});

describe("bildirimler", () => {
  const start = () => {
    const worker = browser.worker(sourceOf([], "1"));
    const showNotification = vi.fn(async (_title: string, _options: { data: object; tag?: string }) => {});
    Object.assign(worker.self.registration, { showNotification });
    const windows: { focused: boolean; visibilityState: string; focus: () => Promise<void>; postMessage: (said: object) => void }[] = [];
    const openWindow = vi.fn(async () => {});
    Object.assign(worker.self.clients, { matchAll: async () => windows, openWindow });
    const click = (data: object) => worker.run("notificationclick", { notification: { close: vi.fn(), data } });
    return { ...worker, showNotification, openWindow, windows, click };
  };
  it("geleni gösterir; okunamayan ileti de sessizce geçilmez", async () => {
    const { run, showNotification } = start();
    await run("push", { data: { json: () => ({ title: "Berber", body: "Bugün 14:00", tag: "ilk/x", space: "ilk", page: "x" }) } });
    expect(showNotification).toHaveBeenLastCalledWith("Berber", expect.objectContaining({ body: "Bugün 14:00", tag: "ilk/x", data: { space: "ilk", page: "x" } }));
    await run("push", { data: null });
    expect(showNotification).toHaveBeenLastCalledWith("Mindfern", expect.anything());
  });
  it("basınca açık sekmeye söyler, yoksa sayfanın adresini açar", async () => {
    const { click, windows, openWindow } = start();
    await click({ space: "ilk", page: "sayfa-1" });
    await click({ space: "is", page: "" });
    await click({ space: "//ornek.test", page: "x" });
    await click({ space: "ilk", page: "../../auth/google" });
    expect(openWindow.mock.calls.flat()).toEqual(["/a/ilk/s/sayfa-1", "/a/is", "/", "/a/ilk"]);
    const far = { focused: false, visibilityState: "hidden", focus: vi.fn(async () => {}), postMessage: vi.fn() };
    const near = { ...far, visibilityState: "visible", focus: vi.fn(async () => {}), postMessage: vi.fn() };
    windows.push(far, near);
    openWindow.mockClear();
    await click({ space: "ilk", page: "sayfa-1" });
    expect(near.postMessage).toHaveBeenCalledWith({ open: { space: "ilk", page: "sayfa-1" } });
    expect([near.focus.mock.calls.length, far.focus.mock.calls.length, openWindow.mock.calls.length]).toEqual([1, 0, 0]);
  });
});

describe("Android'de paylaşılan yazı", () => {
  const share = async (parts: Record<string, string>, idb: object | undefined, origin = ORIGIN) => {
    serve("1");
    const worker = await install("1");
    browser.asked.length = 0;
    vi.stubGlobal("indexedDB", idb);
    // Node göreli adresi tanımaz; tarayıcı çalışanın adresine göre çözer.
    vi.spyOn(Response, "redirect").mockImplementation((to, status) => new Response(null, { status, headers: { location: String(to) } }));
    const form = new FormData();
    for (const [name, value] of Object.entries(parts)) form.set(name, value);
    const answer = await worker.run("fetch", { request: { url: `${origin}/gonder/al`, mode: "navigate", method: "POST", formData: async () => form } });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    return answer;
  };
  it("cihazda bekler; ağa ve adrese yazı çıkmaz", async () => {
    const disk: Disk = new Map();
    const answer = await share({ title: "Başlık", text: "https://a.test", url: "" }, fakeIdb(disk));
    expect([answer!.status, answer!.headers.get("location"), browser.asked]).toEqual([303, "/gonder", []]);
    expect([...disk.get("mindfern-gonder/shares")!.values()]).toMatchObject([{ title: "Başlık", text: "https://a.test" }]);
  });
  it("cihaz saklayamazsa yazı adresin # sonrasıyla, yine ağa çıkmadan geçer", async () => {
    const answer = await share({ text: "şu & bu 🍲" }, undefined);
    expect(answer!.headers.get("location")).toBe(`/gonder#${encodeURIComponent("şu & bu 🍲")}`);
    expect(browser.asked).toEqual([]);
  });
  it("saklanamayan uzun yazının kesildiği anlaşılır, emoji bölünmez", async () => {
    for (const text of ["a".repeat(30_000), `${"a".repeat(LONGEST - 1)}🍲 son`, `\r\n${"a\r\n".repeat(LONGEST)}`]) {
      const to = (await share({ text }, undefined))!.headers.get("location")!;
      const got = compose({ text: decode(to.slice("/gonder#".length)) });
      expect([got.cut, !/[\ud800-\udbff](?![\udc00-\udfff])/.test(got.text)]).toEqual([true, true]);
    }
  });
  it("yer dolduysa yenisi alınmaz ve söylenir", async () => {
    const disk: Disk = new Map([["mindfern-gonder/shares", new Map(Array.from({ length: 40 }, (_, i) => [`k${i}`, { id: `k${i}`, at: i, text: `${i}` }]))]]);
    expect((await share({ text: "yeni" }, fakeIdb(disk)))!.headers.get("location")).toBe("/gonder/dolu");
    expect(disk.get("mindfern-gonder/shares")!.size).toBe(40);
  });
  it("boş paylaşma saklanmaz, başka sitenin isteğine karışılmaz", async () => {
    const disk: Disk = new Map();
    expect((await share({ text: " " }, fakeIdb(disk)))!.headers.get("location")).toBe("/gonder");
    expect(disk.size).toBe(0);
    expect(await share({ text: "x" }, fakeIdb(disk), "https://baska.test")).toBeUndefined();
  });
});
