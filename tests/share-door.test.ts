// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { serve } from "../server/src/index";
import { decode } from "../src/share/text";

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
  it("boş, bozuk ve çok büyük istek uygulamayı yazısız açar", async () => {
    for (const answer of [await ask({}), await ask("bozuk"), await ask({ text: "a" }, { headers: { "content-length": "9999999", "content-type": "multipart/form-data" } })]) expect([answer.status, answer.headers.get("location")]).toEqual([303, "/gonder"]);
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
