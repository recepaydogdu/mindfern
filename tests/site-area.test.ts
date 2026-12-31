// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const site = (path: string) => readFileSync(resolve(root, "site/public", path), "utf8");
const pages = [
  { path: "tr/index.html", links: ["/ornek/", "/ornek/?alan=is", "/ornek/?alan=egitim", "/ornek/?alan=kisisel"] },
  { path: "index.html", links: ["/try/", "/try/?space=work", "/try/?space=study", "/try/?space=personal"] },
];
const pick = (html: string) => {
  const from = html.indexOf("<!-- alan:");
  const to = html.indexOf("<!-- /alan -->");
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  return html.slice(from, to);
};

describe("sitenin alan seçimi", () => {
  it("üretilen parçalar uygulamanın sahneleriyle aynı", () => {
    execFileSync(process.execPath, ["scripts/site-scenes.mjs", "--check"], { cwd: root, stdio: "pipe" });
  }, 90_000);

  it.each(pages)("$path: örnek defter bağlantıları ve tek ana başlık", ({ path, links }) => {
    const html = site(path);
    for (const link of links) expect(pick(html)).toContain(`href="${link}"`);
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(pick(html)).toContain("<h1");
  });

  it("öğretmenin defteri iki dilde de ayrı açılır", () => {
    const all = pages.map(({ path }) => site(path)).join("") + site("alan.js");
    expect(all).toContain("egitim-ogretmen");
    expect(all).toContain("teach");
  });

  it("güvenlik kuralı: satır içi stil ve dış adres yok", () => {
    expect(site("_headers")).toMatch(/style-src 'self'(;|\s*$)/m);
    const made = readdirSync(resolve(root, "site/public/alan")).map((name) => site(`alan/${name}`));
    for (const text of [...pages.map(({ path }) => pick(site(path))), ...made]) {
      expect(text).not.toMatch(/\sstyle=\\?"/);
      expect(text).not.toMatch(/(?:src=\\?"|url\(["']?|@import\s+["'])https?:/);
    }
  });

  it("sahneler ilk sayfada değil, seçilince gelir", () => {
    for (const { path } of pages) expect(site(path)).not.toMatch(/(?:src|href)="\/alan\/[^"]+\.js"/);
    expect(site("alan.js")).toContain("import(");
  });

  it("metin: belli bir öğrenciyi anlatmaz, uzun tire yok", () => {
    for (const { path } of pages) expect(pick(site(path))).not.toMatch(/üniversite|university|—/i);
  });
});
