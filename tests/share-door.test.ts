// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { serve } from "../server/src/index";
import { hold } from "../server/src/body";
import { compose, decode, LONGEST } from "../src/share/text";

/* Cihazda service worker yokken yazı sunucuya düşer: saklanmadan, aynı yanıtta geri verilir. */

const never = () => { throw new Error("hesaba sorulmamalı"); };
const door = { who: vi.fn(never), app: vi.fn(never), closed: vi.fn(never), answer: vi.fn(never) } as never;
const env = new Proxy({}, { get: never }) as never;
const ask = async (parts: Record<string, string> | string, init: RequestInit = {}) => {
  const form = new FormData();
  if (typeof parts === "object") for (const [name, value] of Object.entries(parts)) form.set(name, value);
  const made = new Response(typeof parts === "string" ? parts : form);
  const body = await made.arrayBuffer();
  return serve(door).fetch(new Request("https://defter.test/gonder/al", { method: "POST", body, headers: { "content-type": made.headers.get("content-type")!, "content-length": String(body.byteLength) }, ...init }), env);
};

describe("sunucuya düşen paylaşma", () => {
  it("yazı hiçbir yere sorulmadan ve yazılmadan geri verilir", async () => {
    const log = vi.spyOn(console, "error");
    const text = "\"><script>alert(1)</script>\nşöyle & #böyle %50 '🍲'";
    const answer = await ask({ title: "Başlık", text });
    const page = await answer.text();
    expect([answer.status, answer.headers.get("cache-control"), answer.headers.get("content-security-policy")]).toEqual([200, "no-store", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"]);
    const [, to] = /content="0;url=\/gonder#([^"]*)"/.exec(page)!;
    expect(decode(to!)).toBe(`Başlık\n${text}`);
    expect(page).not.toMatch(/<script|alert\(1\)<|böyle/);
    expect(log).not.toHaveBeenCalled();
  });
  it("boş ve bozuk istek uygulamayı yazısız açar", async () => {
    for (const answer of [await ask({}), await ask("bozuk")]) expect([answer.status, answer.headers.get("location")]).toEqual([303, "/gonder"]);
  });
  it("çok büyük ya da boyunu söylemeyen istekte çok uzun olduğu söylenir", async () => {
    const type = { "content-type": "multipart/form-data; boundary=x" };
    for (const headers of [{ ...type, "content-length": "300001" }, type]) {
      const answer = await ask({ text: "a" }, { headers });
      expect([answer.status, answer.headers.get("location")]).toEqual([303, "/gonder/uzun"]);
    }
  });
  it("sınırdaki yazı en geniş kodlamayla da sığar; uzunu kesildiği anlaşılacak biçimde geçer", async () => {
    const passed = async (text: string, init?: RequestInit) => {
      const [, to] = /content="0;url=\/gonder#([^"]*)"/.exec(await (await ask({ text }, init)).text())!;
      return compose({ text: decode(to!) });
    };
    expect(await passed("漢".repeat(LONGEST))).toEqual({ text: "漢".repeat(LONGEST), cut: false });
    const body = new URLSearchParams({ title: "漢".repeat(200), text: "漢".repeat(LONGEST), url: "https://a.test" }).toString();
    const wide = await ask({}, { body, headers: { "content-type": "application/x-www-form-urlencoded", "content-length": String(body.length) } });
    expect(wide.status).toBe(200);
    for (const text of ["a".repeat(LONGEST + 1), `${"a".repeat(LONGEST - 1)}🍲`, `${"a".repeat(LONGEST)}   b`]) {
      const got = await passed(text);
      expect([got.cut, got.text.length <= LONGEST, !/[\ud800-\udbff](?![\udc00-\udfff])/.test(got.text)]).toEqual([true, true, true]);
    }
  });
  it("bitmeyen istekler sınırlı yer tutar, süresi dolunca biter; başkasının kaydını ve paylaşmasını durdurmaz", async () => {
    vi.useFakeTimers();
    try {
      const pulled = { count: 0 };
      const never = (ip: string) => {
        const body = new ReadableStream({ start: (to) => to.enqueue(new Uint8Array(10)) });
        const request = new Request("https://defter.test/gonder/al", { method: "POST", body, duplex: "half", headers: { "content-type": "multipart/form-data; boundary=x", "content-length": "1000", "cf-connecting-ip": ip } } as RequestInit);
        const read = request.arrayBuffer.bind(request);
        request.arrayBuffer = () => (pulled.count++, read());
        return serve(door).fetch(request, env);
      };
      let done = 0;
      const all = Array.from({ length: 100 }, () => never("1.1.1.1").then((answer) => (done++, answer.headers.get("location"))));
      await vi.advanceTimersByTimeAsync(10);
      expect(pulled.count).toBeLessThanOrEqual(4);
      hold("baskasi", 1_000_000)();
      const other = never("2.2.2.2");
      expect(pulled.count).toBeLessThanOrEqual(5);
      await vi.advanceTimersByTimeAsync(16_000);
      expect(done).toBe(100);
      expect(new Set(await Promise.all([...all, other.then((answer) => answer.headers.get("location"))]))).toEqual(new Set(["/gonder/yogun"]));
      // Yer geri verildi.
      for (const ip of ["1.1.1.1", "1.1.1.1", "1.1.1.1", "1.1.1.1"]) void never(ip);
      expect(pulled.count).toBe(9);
      await vi.advanceTimersByTimeAsync(16_000);
      // Çok sayıda adresten gelse de hepsinin toplamı sınırlıdır.
      pulled.count = 0;
      const many = Array.from({ length: 200 }, (_, i) => never(`3.3.3.${i}`));
      await vi.advanceTimersByTimeAsync(10);
      expect(pulled.count).toBeLessThanOrEqual(40);
      await vi.advanceTimersByTimeAsync(16_000);
      await Promise.all(many);
    } finally {
      vi.useRealTimers();
    }
  });
  it("adres elle açılırsa uygulamaya gidilir; başka yöntem alınmaz", async () => {
    const get = await ask("", { method: "GET", body: undefined, headers: {} });
    expect([get.status, get.headers.get("location")]).toEqual([303, "/"]);
    expect((await ask("x", { method: "PUT" })).status).toBe(405);
  });
  it("bildirim dosyası yazıyı adrese koymaz ve kurulu uygulamanın kimliğini değiştirmez", () => {
    const { share_target: share, id, scope, start_url, lang } = JSON.parse(readFileSync("server/public/manifest.webmanifest", "utf8"));
    expect([share.action, share.method, share.enctype]).toEqual(["/gonder/al", "POST", "multipart/form-data"]);
    expect([id, scope, start_url, lang]).toEqual(["/", "/", "/", "tr"]);
    for (const file of ["server/wrangler.jsonc", "server/local/wrangler.jsonc"]) expect(readFileSync(file, "utf8")).toMatch(/"run_worker_first": \[[^\]]*"\/gonder\/al"/);
  });
});
