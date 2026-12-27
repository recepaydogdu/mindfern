import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) => readFileSync(`site/public/${path}`, "utf8");
const pages = { tr: ["tr/gizlilik/index.html", "tr/kosullar/index.html"], en: ["privacy/index.html", "terms/index.html"] };

// Ajanların sözleri başlığın adına bağlı: başlık değişirse söz sessizce kaybolmasın.
it("gizlilik ve koşullardaki ajan sözlerinin başlıkları sayfalarda var", () => {
  const [tr, en] = read("ajan.js").split("const LINES = tr ? {")[1]!.split("\n};")[0]!.split("} : {") as [string, string];
  for (const [block, files] of [[tr, pages.tr], [en, pages.en]] as const) {
    const headings = files.flatMap((f) => [...read(f).matchAll(/<h[123][^>]*>(.*?)<\/h[123]>/g)].map((m) => m[1]));
    const keys = [...block.matchAll(/"([^"]+)": \[[01],/g)].map((m) => m[1]);
    expect(keys).toHaveLength(7);
    for (const key of keys) expect(headings).toContain(key);
  }
});

it("dört hukuk sayfası da ajanları yükler", () => {
  for (const f of [...pages.tr, ...pages.en]) expect(read(f)).toContain('<script src="/ajan.js" type="module"></script>');
});
