// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collect, restore } from "../server/src/backup";
import { ACCOUNT_LIMIT, TOTAL_LIMIT } from "../server/src/depot";
import { MAX_FILE, rangeOf } from "../server/src/files";
import { isPublic, readOutside, readTarget } from "../server/src/outside";
import { Store } from "../server/src/store";
import type { SentOp } from "../src/store/sync";
import { Browser, type Cloud, cloud, idOf } from "./cloud";
import { sqlOf } from "./sqlite";

const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
const text = (words: string) => new TextEncoder().encode(words);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
/** Birbirinden farklı, verilen boyda dosya. */
const big = (size: number, mark: number) => {
  const bytes = new Uint8Array(size);
  bytes[0] = mark;
  return bytes;
};
const batch = (ops: object[], id: string = crypto.randomUUID()) => ({ since: 0, via: "sekme", batches: [{ id, tab: "sekme", ops }] });
const holding = (file: string) => ({ v: 1, blocks: [{ id: "b1", type: "image", props: { file, name: "r.png" } }] });
const written = (id: string, content: unknown) => ({ op: "content", id, content, text: "yazı", links: [], tasks: [] });
const page = (id: string, set: object = {}) => ({ op: "put", table: "pages", id, set: { title: id, ...set } });
const erase = (...ids: string[]) => ({ op: "erase", table: "pages", ids });

let world: Cloud;
let a: Browser;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Defter saatini kurulurken alır; önce saat ayarlanır.
  vi.useFakeTimers({ toFake: ["Date"] });
  world = cloud();
  a = new Browser(world);
  await a.enter("a");
  await a.post("open");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const apply = async (ops: object[], space = "ilk") => {
  const answer = (await (await a.post("apply", batch(ops), { space })).json()) as { results: { problem?: unknown }[]; lacking?: string[] };
  expect(answer.results.map(({ problem }) => problem)).toEqual([undefined]);
  return answer;
};
const depot = () => [...world.objects].find(([name]) => name.startsWith("Depot"))![1].db;
const used = () => Number((depot().prepare("SELECT coalesce(sum(bytes), 0) AS n FROM totals").get() as { n: number }).n);
const keys = () => [...world.bucket.kept.keys()].map((key) => key.split("/").slice(1).join("/")).sort();
const kindOf = async (answer: Response) => ((await answer.json()) as { kind: string }).kind;
/** Bir gün ilerletip açılıştaki temizliği çalıştırır. */
const nextDay = async () => {
  vi.setSystemTime(Date.now() + DAY + 60_000);
  expect((await a.post("clean", {}, { space: "ilk" })).status).toBe(200);
};

describe("dosyanın verilişi", () => {
  it("resim gösterilir; HTML, SVG ve tanınmayan her şey düz dosyadır ve hiçbiri sayfa olarak açılmaz", async () => {
    const page = "<!doctype html><script>alert(1)</script>";
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    const cases: [string, Uint8Array<ArrayBuffer>, string][] = [
      ["resim.html", PNG, "image/png"],
      ["sayfa.html", text(page), "application/octet-stream"],
      ["sayfa.png", text(`${page} `), "application/octet-stream"],
      ["çizim.svg", text(svg), "application/octet-stream"],
      ["çizim.png", text(`${svg} `), "application/octet-stream"],
      ["belge.pdf", text("%PDF-1.7"), "application/octet-stream"],
      ["ses.MP3", text("ID3"), "audio/mpeg"],
      ["boş", new Uint8Array(0), "application/octet-stream"],
    ];
    for (const [name, bytes, mime] of cases) {
      const added = await a.upload(bytes, name);
      expect(await added.json(), name).toEqual({ id: idOf(bytes), name, mime, size: bytes.length });
      for (const method of ["GET", "HEAD"]) {
        const answer = await a.file(idOf(bytes), { method });
        const head = (key: string) => answer.headers.get(key);
        expect([answer.status, head("content-type"), head("content-length")], name).toEqual([200, mime, String(bytes.length)]);
        expect([head("content-disposition"), head("x-content-type-options"), head("content-security-policy"), head("cache-control")]).toEqual(["attachment", "nosniff", "sandbox; default-src 'none'", "private, no-cache"]);
        if (method === "GET") expect(new Uint8Array(await answer.arrayBuffer())).toEqual(bytes);
      }
    }
  });

  it("adres çubuğundan, çerçeveden ve başka siteden istenince verilmez", async () => {
    await a.upload(PNG);
    const status = async (headers: Record<string, string>) => (await a.file(idOf(PNG), { headers })).status;
    for (const dest of ["document", "iframe", "frame", "object", "embed", "script", "style"]) expect(await status({ "sec-fetch-site": "same-origin", "sec-fetch-dest": dest }), dest).toBe(403);
    for (const site of ["cross-site", "same-site", "none"]) expect(await status({ "sec-fetch-site": site, "sec-fetch-dest": "image" }), site).toBe(403);
    expect(await status({ origin: "https://kotu.test" })).toBe(403);
    for (const dest of ["image", "video", "audio", "empty"]) expect(await status({ "sec-fetch-site": "same-origin", "sec-fetch-dest": dest }), dest).toBe(200);
  });

  it("ses ve video parça parça okunur", async () => {
    const id = idOf(PNG);
    await a.upload(PNG);
    const part = async (range: string) => {
      const answer = await a.file(id, { headers: { range } });
      return [answer.status, answer.headers.get("content-range"), [...new Uint8Array(await answer.arrayBuffer())]];
    };
    expect(await part("bytes=8-10")).toEqual([206, "bytes 8-10/18", [1, 2, 3]]);
    expect(await part("bytes=16-")).toEqual([206, "bytes 16-17/18", [9, 10]]);
    expect(await part("bytes=-1")).toEqual([206, "bytes 17-17/18", [10]]);
    expect(await part("bytes=18-")).toEqual([416, "bytes */18", []]);
    expect([rangeOf("bytes=5-2", 10), rangeOf("bytes=-", 10), rangeOf("bytes=0-1,4-5", 10), rangeOf("bytes=0-", 0), rangeOf("bytes=-0", 10)]).toEqual(Array(5).fill(undefined));
    expect((await a.file(id, { headers: { "if-none-match": `W/"${id}"` } })).status).toBe(304);
  });
});

describe("yer", () => {
  it("25 MB'tan büyük, özeti tutmayan ve boyu söylenmeyen dosya saklanmaz", async () => {
    expect((await a.upload(big(MAX_FILE + 1, 1))).status).toBe(413);
    expect((await a.upload(PNG, "x", { headers: { "content-length": "" } })).status).not.toBe(200);
    // Olduğundan küçük ya da büyük söylenen boy.
    for (const size of ["3", "900"]) expect((await a.upload(PNG, "x", { headers: { "content-length": size } })).status, size).not.toBe(200);
    expect((await a.upload(PNG, "x", { id: idOf(text("başka")) })).status).not.toBe(200);
    for (const id of ["", "x", "../b", idOf(PNG).toUpperCase()]) expect(await kindOf(await a.upload(PNG, "x", { id })), id).toBe("invalid");
    expect((await a.upload(PNG, "x", { headers: { "content-type": "text/plain" } })).status).toBe(403);
    expect([keys(), used()]).toEqual([[], 0]);
    expect((await a.upload(big(MAX_FILE, 1))).status).toBe(200);
  });

  it("aynı anda gelen yüklemeler hesabın 40 MB'ını aşamaz", async () => {
    // Alanlar ayrı nesnelerdir; sınır hepsinin toplamıdır.
    await a.post("add", { id: "is", name: "İş", icon: null });
    await a.post("open", {}, { space: "is" });
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => a.upload(big(9 * MB, i + 1), `${i}`, { space: i % 2 ? "is" : "ilk" })));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(4);
    for (const answer of answers.filter(({ ok }) => !ok)) expect(await kindOf(answer)).toBe("accountFull");
    expect([world.bucket.kept.size, used()]).toEqual([4, 36 * MB]);
    // Kalan yer tam dolabilir, bir bayt fazlası sığmaz.
    expect(await kindOf(await a.upload(big(4 * MB + 1, 50)))).toBe("accountFull");
    expect((await a.upload(big(4 * MB, 51))).status).toBe(200);
    expect(used()).toBe(ACCOUNT_LIMIT);
    // Zaten olan dosya yeniden eklenebilir; yer almaz.
    const again = big(4 * MB, 51);
    expect((await a.upload(again)).status).toBe(200);
    // Başka hesabın yeri ayrıdır.
    const b = new Browser(world);
    await b.enter("b");
    await b.post("open");
    expect((await b.upload(again)).status).toBe(200);
  });

  it("aynı anda gelen yüklemeler bütün hesapların 8 GB'ını aşamaz", async () => {
    await a.upload(PNG);
    depot().prepare("INSERT INTO totals VALUES ('baskalari', ?)").run(TOTAL_LIMIT - PNG.length - 25 * MB);
    const b = new Browser(world);
    await b.enter("b");
    await b.post("open");
    const answers = await Promise.all([a, b, a, b].map((each, i) => each.upload(big(10 * MB, i + 1))));
    expect(answers.filter(({ ok }) => ok)).toHaveLength(2);
    for (const answer of answers.filter(({ ok }) => !ok)) expect(await kindOf(answer)).toBe("serverFull");
    expect(used()).toBeLessThanOrEqual(TOTAL_LIMIT);
  });

  it("aynı dosya aynı anda iki kez gelirse bir kez yer alır", async () => {
    const answers = await Promise.all([a.upload(PNG, "bir"), a.upload(PNG, "iki"), a.upload(PNG, "üç")]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect([keys(), used()]).toEqual([[`ilk/${idOf(PNG)}`], PNG.length]);
  });

  it("saklanamayan dosyanın yeri geri verilir; geri verilemezse ertesi gün açılır", async () => {
    world.bucket.before = () => Promise.reject(new Error("depo yanıt vermedi"));
    expect((await a.upload(PNG)).status).toBe(500);
    expect(used()).toBe(PNG.length);
    world.bucket.before = () => {};
    await nextDay();
    expect([keys(), used()]).toEqual([[], 0]);
    expect((await a.upload(PNG)).status).toBe(200);
  });

  it("özeti tutmayan dosya geçersiz sayılır, saklanmaz ve yeri açılır", async () => {
    const answer = await a.upload(PNG, "x", { id: idOf(text("başka")) });
    expect([answer.status, await kindOf(answer)]).toEqual([422, "invalid"]);
    expect([keys(), used()]).toEqual([[], 0]);
  });

  it("deponun başka hatası geçersiz sayılmaz; aynı dosya yeniden denenince yüklenir", async () => {
    for (const message of ["put: We encountered an internal error. Please try again. (10001)", "Network connection lost."]) {
      world.bucket.before = (work) => (work === "put" ? Promise.reject(new Error(message)) : undefined);
      const answer = await a.upload(PNG);
      expect([answer.status, await kindOf(answer)], message).toEqual([500, "other"]);
      expect([keys(), used()]).toEqual([[], 0]);
    }
    world.bucket.before = () => {};
    expect((await a.upload(PNG)).status).toBe(200);
  });
});

describe("kullanılmayan dosya", () => {
  const id = idOf(PNG);

  it("hiçbir yere yazılmamış dosya bir gün bekler, sonra silinir ve yeri açılır", async () => {
    await a.upload(PNG);
    await a.post("clean", {}, { space: "ilk" });
    expect(keys()).toHaveLength(1);
    await nextDay();
    expect([keys(), used()]).toEqual([[], 0]);
    expect((await a.file(id)).status).toBe(404);
  });

  /** Dosyanın geçebileceği her yer; hiçbirinde silinmemeli. */
  const places: [string, object[]][] = [
    ["yazıda", [page("s"), written("s", holding(id))]],
    ["büyük harfle yazılmış kimlikte", [page("s"), written("s", holding(id.toUpperCase()))]],
    ["simgede", [page("s", { icon: { image: id } })]],
    ["kapakta", [page("s", { cover: { image: id } })]],
    ["satırın dosya sütununda", [page("s", { props: { f: [{ file: id, name: "r" }] } })]],
    ["görünümde", [page("s", { style: { image: id } })]],
    ["çöpteki sayfada", [page("s", { trashed_at: 1 }), written("s", holding(id))]],
    ["yalnız geçmişte", [page("s"), written("s", holding(id)), { op: "keep", id: "s" }, written("s", { v: 1, blocks: [] })]],
    ["kenar notunda", [page("s"), { op: "put", table: "comments", id: "n", set: { page: "s", parent: null, anchor: null, text: `bak ${id}`, created_at: 1, resolved_at: null } }]],
    ["ayarda", [{ op: "put", table: "settings", id: "templates", set: { value: { image: id } } }]],
  ];
  it.each(places)("%s geçen dosya hiç silinmez", async (_, ops) => {
    await a.upload(PNG);
    await apply(ops);
    for (let i = 0; i < 4; i++) await nextDay();
    expect(keys()).toEqual([`ilk/${id}`]);
    expect((await a.file(id)).status).toBe(200);
  });

  it("sayfası kalıcı silinince hemen silinir; geçmişi, kopyası ya da başka sayfası varken kalır", async () => {
    await a.upload(PNG);
    await apply([page("s"), written("s", holding(id)), page("k"), written("k", holding(id))]);
    await apply([erase("s")]);
    expect(keys()).toHaveLength(1);
    // Öbür sayfanın yazısından çıkarıldı ama geçmişinde duruyor.
    await apply([{ op: "keep", id: "k" }, written("k", { v: 1, blocks: [] }), page("o"), erase("o")]);
    expect(keys()).toHaveLength(1);
    await apply([erase("k")]);
    expect([keys(), used()]).toEqual([[], 0]);
  });

  it("silinen sayfanın dosyası aynı istekte başka sayfaya konduysa kalır", async () => {
    await a.upload(PNG);
    await apply([page("s"), written("s", holding(id))]);
    const answer = await a.post("apply", { since: 0, via: "sekme", batches: [batch([erase("s")]).batches[0], batch([page("y"), written("y", holding(id))]).batches[0]] }, { space: "ilk" });
    expect(answer.status).toBe(200);
    expect(keys()).toHaveLength(1);
  });

  it("silinirken yeniden eklenen dosya kaybolmaz", async () => {
    await a.upload(PNG);
    await apply([page("s"), written("s", holding(id)), page("y")]);
    let again: Promise<Response> | undefined;
    world.bucket.before = async (work) => {
      if (work !== "delete" || again) return;
      again = a.upload(PNG);
      await new Promise((done) => setTimeout(done, 20));
    };
    await apply([erase("s")]);
    expect((await again!).status).toBe(200);
    expect((await apply([written("y", holding(id))])).lacking).toBeUndefined();
    expect([keys(), used()]).toEqual([[`ilk/${id}`], PNG.length]);
    expect((await a.file(id)).status).toBe(200);
  });

  it("sunucuda olmayan dosyayı anan yazı eksik olduğunu söyler; yanıtı kaybolan kayıtta yeniden söyler", async () => {
    const body = batch([page("s"), written("s", holding(id))]);
    for (let i = 0; i < 2; i++) expect(((await (await a.post("apply", body, { space: "ilk" })).json()) as { lacking: string[] }).lacking).toEqual([id]);
    await a.upload(PNG);
    for (let i = 0; i < 3; i++) await nextDay();
    expect(keys()).toHaveLength(1);
  });

  it("alan kalıcı silinince dosyaları da silinir, öbür alanınki kalır", async () => {
    await a.post("add", { id: "is", name: "İş", icon: null });
    await a.post("open", {}, { space: "is" });
    await a.upload(PNG);
    await a.upload(PNG, "x", { space: "is" });
    await a.post("delete", { id: "is", from: "ilk" });
    expect(keys()).toEqual([`ilk/${id}`, `is/${id}`]);
    expect((await a.post("erase", { id: "is" })).status).toBe(200);
    expect([keys(), used()]).toEqual([[`ilk/${id}`], PNG.length]);
    expect((await a.file(id, { space: "is" })).status).toBe(404);
  });
});

it("yedekte dosyaların listesi vardır; geri yüklenince bulunmayanlar sayılır", () => {
  const make = () => new Store(sqlOf(new DatabaseSync(":memory:")));
  const [from, to] = [make(), make()];
  const file = { id: idOf(PNG), name: "r.png", mime: "image/png", size: PNG.length };
  from.addFile(file);
  from.apply([page("s"), written("s", holding(file.id))] as unknown as SentOp[]);
  const backup = JSON.parse(JSON.stringify(collect(from, Date.now()))) as { files: unknown };
  expect(backup.files).toEqual([file]);
  expect(restore(to, structuredClone(backup))).toMatchObject({ pages: 1, missing_files: 1 });
  const other = make();
  other.addFile(file);
  expect(restore(other, backup)).toMatchObject({ pages: 1, missing_files: 0 });
});

describe("dışarıdaki siteyi okuma", () => {
  const OWN = "app.ornek.test";
  type Site = (url: URL) => Response | undefined;
  /** Adları verilen adreslere çözen, siteleri verilen yanıtları veren sahte internet. */
  const net = (names: Record<string, string[]>, site: Site = () => new Response("<title>Site</title>", { headers: { "content-type": "text/html" } })) => {
    const visited: string[] = [];
    const get = (async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.hostname === "cloudflare-dns.com") {
        const name = url.searchParams.get("name")!;
        const six = url.searchParams.get("type") === "AAAA";
        const found = (names[name] ?? []).filter((ip) => ip.includes(":") === six);
        return Response.json({ Status: names[name] ? 0 : 3, Answer: [{ type: 5, data: "baska.ad." }, ...found.map((data) => ({ type: six ? 28 : 1, data }))] });
      }
      expect(init.redirect).toBe("manual");
      visited.push(url.href);
      return site(url) ?? new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    return { get, visited };
  };
  const to = (location: string) => new Response(null, { status: 302, headers: { location } });

  it("yalnız herkese açık adresler geçer", () => {
    for (const ip of ["1.1.1.1", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "2606:4700::1111", "2a00:1450:4017:80f::200e"]) expect(isPublic(ip), ip).toBe(true);
    for (const ip of [
      "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "127.255.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "192.0.0.1", "192.0.2.1", "198.18.0.1", "198.19.1.1", "198.51.100.1", "203.0.113.9", "224.0.0.1", "240.0.0.1", "255.255.255.255", "256.1.1.1",
      "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "::127.0.0.1", "64:ff9b::7f00:1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "2002:7f00:1::", "2001::1", "2001:db8::1", "100::1", "", "x", "1.2.3",
    ]) expect(isPublic(ip), ip).toBe(false);
  });

  it("iç adresin hiçbir yazılışı kabul edilmez", () => {
    for (const url of [
      "http://127.0.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f000001/", "http://0177.0.0.1/", "http://0/", "http://１２７.0.0.1/", "http://127.0.0.1./", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://8.8.8.8/",
      "http://localhost/", "http://LOCALHOST./", "http://a.localhost/", "http://yazici/", "http://nas.local/", "http://x.internal/", "http://metadata.google.internal/", "http://router.lan/", "http://x.home.arpa/",
      `https://${OWN}/api/me`, `https://${OWN}./`, "http://ornek.com:8080/", "http://a:b@ornek.com/", "http://a@ornek.com/", "ftp://ornek.com/", "file:///etc/passwd", "data:text/html,x", "javascript:alert(1)", "", "x",
    ]) expect(() => readTarget(url, OWN), url).toThrow();
    expect(readTarget("https://ornek.com/a?b#c", OWN).href).toBe("https://ornek.com/a?b");
  });

  it("iç adresi gösteren ada ve oraya yönlendirmeye gitmez", async () => {
    const names = { "iyi.com": ["93.184.216.34"], "kotu.com": ["127.0.0.1"], "karisik.com": ["93.184.216.34", "10.0.0.1"], "alti.com": ["93.184.216.34", "fd00::1"], "bos.com": [] };
    for (const url of ["http://kotu.com/", "http://karisik.com/", "http://alti.com/", "http://bos.com/", "http://yok.com/"]) {
      const { get, visited } = net(names);
      await expect(readOutside(url, "page", OWN, get), url).rejects.toThrow();
      expect(visited, url).toEqual([]);
    }
    for (const target of ["http://kotu.com/", "http://127.0.0.1/", "http://169.254.169.254/latest/meta-data", "//localhost/", `https://${OWN}/api/me`, "file:///etc/passwd", "http://["]) {
      // Ad sunucusu bunları herkese açık gösterse de adın kendisi yeter.
      const open = ["93.184.216.34"];
      const { get, visited } = net({ ...names, "127.0.0.1": open, "169.254.169.254": open, localhost: open, [OWN]: open, "": open }, () => to(target));
      await expect(readOutside("http://iyi.com/", "page", OWN, get), target).rejects.toThrow();
      expect(visited, target).toEqual(["http://iyi.com/"]);
    }
    const loop = net(names, () => to("/yine"));
    await expect(readOutside("http://iyi.com/", "page", OWN, loop.get)).rejects.toThrow();
    expect(loop.visited).toHaveLength(6);
  });

  it("sayfayı yönlendirmenin sonundaki adresiyle verir; uzununu keser, büyük resmi reddeder", async () => {
    const names = { "iyi.com": ["93.184.216.34"], "www.iyi.com": ["2606:4700::1111"] };
    const said = async (answer: Response) => {
      const bytes = new Uint8Array(await answer.arrayBuffer());
      const line = bytes.indexOf(10);
      return { ...(JSON.parse(new TextDecoder().decode(bytes.subarray(0, line))) as object), size: bytes.length - line - 1 };
    };
    const site: Site = ({ hostname, pathname }) =>
      hostname === "iyi.com" ? to("https://www.iyi.com/son") : new Response(new Uint8Array(pathname === "/buyuk" ? 26 * MB : 3 * MB), { headers: { "content-type": pathname === "/pdf" ? "application/pdf" : "text/html" } });
    const answer = await readOutside("http://iyi.com/", "page", OWN, net(names, site).get);
    expect([answer.headers.get("content-type"), answer.headers.get("x-content-type-options")]).toEqual(["application/octet-stream", "nosniff"]);
    expect(await said(answer)).toEqual({ address: "https://www.iyi.com/son", kind: "text/html", size: MB });
    expect(await said(await readOutside("https://www.iyi.com/pdf", "page", OWN, net(names, site).get))).toMatchObject({ kind: "application/pdf", size: 0 });
    expect(await said(await readOutside("https://www.iyi.com/r", "image", OWN, net(names, site).get))).toMatchObject({ size: 3 * MB });
    const huge = await readOutside("https://www.iyi.com/buyuk", "image", OWN, net(names, site).get);
    await expect(huge.arrayBuffer()).rejects.toThrow();
  });

  it("yanıt vermeyen siteyi beklemekten vazgeçer", async () => {
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      expect(ms).toBe(10_000);
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 30);
      return stop.signal;
    });
    const { get } = net({ "iyi.com": ["93.184.216.34"] });
    const slow = ((input: string, init: RequestInit) => (input.includes("dns-query") ? get(input, init) : new Promise((_, fail) => init.signal!.addEventListener("abort", () => fail(new Error("süre doldu")))))) as typeof fetch;
    await expect(readOutside("http://iyi.com/", "page", OWN, slow)).rejects.toMatchObject({ kind: "other" });
    // Başlığını verip gövdesini hiç bitirmeyen site de.
    const drip = ((input: string, init: RequestInit) => (input.includes("dns-query") ? get(input, init) : Promise.resolve(new Response(new ReadableStream({ pull: () => new Promise(() => {}) }), { headers: { "content-type": "text/html" } })))) as typeof fetch;
    const answer = await readOutside("http://iyi.com/", "page", OWN, drip);
    await expect(answer.text()).rejects.toThrow();
  });
});
