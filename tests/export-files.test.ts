// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { block } from "../src/import/haul";
import { gather } from "../src/export/gather";
import { toHtml, toPlainText } from "../src/export/html";
import { kindsFor, mailFor, siteOf } from "../src/export/save";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const NAMES = { untitled: "Adsız", files: "dosyalar", name: "Ad", language: "tr", date: (value: string) => `<${value}>` };
const setup = () => {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  return { space, commands: new Commands(space), put: (id: string, ...blocks: object[]) => space.putContent(id, { v: 1, blocks } as unknown as Json) };
};

describe("kâğıda hazırlama", () => {
  it("sayfa bağlantısı, tarih, eşzamanlı blok ve gömülü veritabanı sade hâle gelir", async () => {
    const { space, commands, put } = setup();
    const id = commands.createPage({ title: "Not" });
    const other = commands.createPage({ title: "Öbür" });
    const shared = commands.createPage({ kind: "synced" });
    const table = commands.createDatabase({ parent: id, title: "Liste", fields: [{ id: "f", name: "Adet", type: "number" }] as never, views: [] });
    commands.addRow(table, { title: "Elma", values: { f: 3 } as never });
    put(shared, block("text", "ortak"), block("synced", undefined, { page: shared }));
    put(id, block("text", [{ page: other }, { text: " " }, { date: "2026-12-25" }, { text: "gizli", note: "n1" } as never]), block("synced", undefined, { page: shared }), block("database", undefined, { page: table }));
    const paper = await gather(space, space.page(id)!, NAMES);
    expect(toPlainText(paper)).toContain("Öbür <2026-12-25>gizli");
    expect(toPlainText(paper).split("ortak")).toHaveLength(2);
    expect(JSON.stringify(paper.blocks)).not.toContain('"note"');
    expect(paper.blocks.at(-1)!.table!.rows.map((row) => row.map(({ content }) => (content?.[0] as { text: string } | undefined)?.text))).toEqual([["Ad", "Adet"], ["Elma", "3"]]);
  });
});

describe("web sayfası", () => {
  it("içe alınmış ya da elle değiştirilmiş renk adı sayfaya kod sokamaz", () => {
    const bad = '"><img src=x onerror=alert(1)>';
    const blocks = [block("text", [{ text: "a", color: bad }, { text: "b", background: bad }, { text: "c", color: "red" }] as never)];
    const html = toHtml({ title: "x", drawings: new Map(), blocks }, { language: "tr", pictures: new Map(), math: () => "" });
    expect(html).not.toContain("<img");
    expect(html).toContain('<span class="c-red">c</span>');
  });

  it("yazıdaki HTML çalışmaz, tehlikeli adres bağlantı olmaz, betik yoktur", () => {
    const html = toHtml({ title: "<img src=x onerror=1>", drawings: new Map(), blocks: [block("text", "<script>alert(1)</script>"), block("text", [{ text: "a", link: "javascript:alert(1)" }, { text: "b", link: "https://ornek.test/?a=1&b=2" }])] }, { language: "tr", pictures: new Map(), math: () => "" });
    const page = new DOMParser().parseFromString(html, "text/html");
    expect(page.querySelectorAll("script, img")).toHaveLength(0);
    expect([...page.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://ornek.test/?a=1&b=2"]);
    expect(page.title).toBe("<img src=x onerror=1>");
    expect(page.documentElement.lang).toBe("tr");
  });
  it("site: her sayfa ayrı dosya, bağlantılar çalışır, adı geçmeyen alt sayfa da bulunur", async () => {
    vi.stubGlobal("Image", class { set src(_: string) { queueMicrotask(() => (this as unknown as { onerror: () => void }).onerror()); } });
    const { space, commands, put } = setup();
    const top = commands.createPage({ title: "Üst" });
    const [a, b] = ["Alt Bir", "index"].map((title) => commands.createPage({ title, parent: top }));
    put(top, block("text", [{ page: a! }]));
    put(a!, block("text", "yazı"));
    const files = await siteOf(space, space.page(top)!, NAMES);
    expect(files.map(({ path }) => path)).toEqual(["index.html", "Alt Bir.html", "index 2.html"]);
    const links = (i: number) => [...new DOMParser().parseFromString(files[i]!.text, "text/html").querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(links(0).sort()).toEqual(["Alt%20Bir.html", "index%202.html"]);
    expect(links(1)).toEqual(["index.html"]);
    expect(b).toBeDefined();
    vi.unstubAllGlobals();
  });
});

describe("e-posta ve biçimler", () => {
  it("uzun yazı sınırda, sözcük ortasından bölünmeden kesilir", () => {
    expect(mailFor("Ş & b", "kısa", 100)).toEqual({ href: "mailto:?subject=%C5%9E%20%26%20b&body=k%C4%B1sa", cut: false });
    const { href, cut } = mailFor("a", "şeker 🍬 ".repeat(500), 900);
    expect([cut, href.length < 960, decodeURIComponent(href).endsWith("…")]).toEqual([true, true, true]);
  });
  it("tabloda PowerPoint, çizimde Excel önerilmez", () => {
    const kinds = (kind: string) => kindsFor({ kind } as never);
    expect([kinds("page").includes("pptx"), kinds("database").includes("pptx"), kinds("database").includes("xlsx"), kinds("ink").includes("xlsx")]).toEqual([true, false, true, false]);
  });
});
