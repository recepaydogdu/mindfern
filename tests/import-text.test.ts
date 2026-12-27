// @vitest-environment jsdom
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { StoredBlock } from "../src/editor/format";
import { NoteLinks, readEvernote } from "../src/import/evernote";
import { Haul, plain } from "../src/import/haul";
import { type Links, readHtml } from "../src/import/html";
import { readMarkdown, readText } from "../src/import/markdown";
import { md5 } from "../src/import/md5";

/** Kimliksiz, kısa yazılış: tür, yazı, özellikler, altındakiler. */
const short = (blocks: StoredBlock[]): unknown[] =>
  blocks.map(({ type, content, props, children, table }) => [
    type,
    table ? table.rows.map((row) => row.map((cell) => plain(cell.content))) : plain(content),
    ...(props ? [props] : []),
    ...(children ? [short(children)] : []),
  ]);
const lost: string[] = [];
const links: Links = {
  to: (href) => (href === "Diğer.md" ? { page: "p2", title: "Diğer" } : /^(resim|data)/.test(href) ? { file: "f1", name: "resim.png", size: 5 } : undefined),
  lost: (href) => void lost.push(href),
};
const md = (text: string, named = false) => readMarkdown(text, { ...links, ...(named && { named: (name: string) => (name === "Diğer" ? { page: "p2", title: "Diğer" } : name === "resim.png" ? { file: "f1", name, size: 5 } : undefined) }) }).blocks;
const html = (text: string) => readHtml(new DOMParser().parseFromString(text, "text/html").body, links);

describe("Markdown okuma", () => {
  it("başlık, liste, yapılacak ve iç içelik", () => {
    expect(short(md("# Bir\n\nAlt\n===\n\n- a\n  - b\n    1. c\n- [x] bitti\n- [ ] sürüyor\n\n3. üç\n4. dört"))).toEqual([
      ["heading", "Bir", { level: 1 }],
      ["heading", "Alt", { level: 1 }],
      ["bullet", "a", [["bullet", "b", [["number", "c"]]]]],
      ["todo", "bitti", { done: true }],
      ["todo", "sürüyor"],
      ["number", "üç", { start: 3 }],
      ["number", "dört"],
    ]);
  });
  it("maddenin devamı, dört boşluklu ve sekmeli iç liste, araya giren boş satır", () => {
    expect(short(md("- a\n\n  devam\n\n- b\n\t- c\n    - d\n\n  ```js\n  x  y\n  ```\nson\n"))).toEqual([
      ["bullet", "a", [["text", "devam"]]],
      ["bullet", "b", [["bullet", "c"], ["bullet", "d"], ["code", "x  y", { language: "javascript" }]]],
      ["text", "son"],
    ]);
  });
  it("satır içi biçimler", () => {
    const [one] = md("a **k*i*n** ~~s~~ `c*d` snake_case_ad 2*3*4 \\*yok\\* ==v== <u>alt</u> &amp; **Türkçe'yi**ler");
    expect(one!.content).toEqual([
      { text: "a " }, { text: "k", bold: true }, { text: "i", bold: true, italic: true }, { text: "n", bold: true }, { text: " " }, { text: "s", strike: true }, { text: " " },
      { text: "c*d", code: true }, { text: " snake_case_ad 2" }, { text: "3", italic: true }, { text: "4 *yok* " }, { text: "v", background: "amber" }, { text: " " }, { text: "alt", underline: true }, { text: " & " }, { text: "Türkçe'yi", bold: true }, { text: "ler" },
    ]);
  });
  it("bağlantılar: sayfa, site, adı ayrı verilen, çıplak ve tehlikeli", () => {
    const [one] = md("[Diğer](Diğer.md) [ora](Diğer.md) [s](https://a.b/x_(y) \"t\") [r][n] https://c.d/e. <x@y.zz> [j](javascript:alert(1))\n\n[n]: https://n.o");
    expect(one!.content).toEqual([
      { page: "p2" }, { text: " " }, { text: "ora", link: "mindfern://page/p2" }, { text: " " }, { text: "s", link: "https://a.b/x_(y)" }, { text: " " }, { text: "r", link: "https://n.o" }, { text: " " },
      { text: "https://c.d/e", link: "https://c.d/e" }, { text: ". " }, { text: "x@y.zz", link: "mailto:x@y.zz" }, { text: " j" },
    ]);
  });
  it("resim yazıyı böler; bulunamayan söylenir", () => {
    lost.length = 0;
    expect(short(md("önce ![Kedi](resim.png) sonra\n\n![](yok.png)\n\n![a](https://x.y/z.png)"))).toEqual([
      ["text", "önce"], ["image", "", { file: "f1", name: "resim.png", caption: "Kedi" }], ["text", "sonra"], ["bookmark", "", { url: "https://x.y/z.png", title: "a" }],
    ]);
    expect(lost).toEqual(["yok.png"]);
  });
  it("tablo, kod, formül, alıntı, ayraç", () => {
    const blocks = md("| A | B |\n|---|:-:|\n| 1 \\| 2 | **x** |\n| tek |\n\n~~~\n# değil\n~~~\n\n$$\nx^2\n$$\n\n> a\nb\n> - c\n\n***\n\n    girintili");
    expect(short(blocks)).toEqual([
      ["table", [["A", "B"], ["1 | 2", "x"], ["tek", ""]]], ["code", "# değil"], ["math", "", { tex: "x^2" }], ["quote", "a b", [["bullet", "c"]]], ["divider", ""], ["code", "girintili"],
    ]);
    expect(blocks[0]!.table!.headerRows).toBe(1);
  });
  it("kutu, açılır başlık, dipnot ve baştaki değerler", () => {
    const { front, blocks } = readMarkdown('---\ntitle: "Ad"\ntags: [a, b]\nliste:\n  - x\n  - y\n---\nYazı[^1]\n\n<aside>\n💡 İpucu **iyi**\n\n- m\n</aside>\n\n<details><summary>Aç</summary>\n\niç\n\n</details>\n\n[^1]: not', links);
    expect(front).toEqual([["title", "Ad"], ["tags", "a, b"], ["liste", "x, y"]]);
    expect(short(blocks)).toEqual([
      ["text", "Yazı[1]"], ["callout", "İpucu iyi", { background: "gray", icon: '{"emoji":"💡"}' }, [["bullet", "m"]]], ["toggle", "Aç", [["text", "iç"]]], ["divider", ""], ["text", "[1] not"],
    ]);
  });
  it("Obsidian: [[bağlantı]], ![[gömme]], kutu, satır sonu ve yorum", () => {
    const blocks = md("[[Diğer]] ve [[Diğer|şu]] %%gizli%%\nalt satır ^abc\n\n![[resim.png|200]]\n\n> [!warning] Dikkat\n> yazı\n\n> [!faq]- Soru\n> cevap\n\n[[Yok]]", true);
    expect(blocks[0]!.content).toEqual([{ page: "p2" }, { text: " ve " }, { text: "şu", link: "mindfern://page/p2" }, { text: " \nalt satır" }]);
    expect(short(blocks.slice(1))).toEqual([
      ["image", "", { file: "f1", name: "resim.png", width: 200 }],
      ["callout", "Dikkat", { background: "orange", icon: '{"emoji":"⚠️"}' }, [["text", "yazı"]]],
      ["toggle", "Soru", [["text", "cevap"]]],
      ["text", "Yok"],
    ]);
  });
  it("tuhaf girdide çakılmaz ve uzun yazıda takılmaz", () => {
    for (const text of ["", "\n", "[", "![", "[[", "**", "`", "$$", "```", "<", "<details>", "- ", "1.", "> ", "|", "|\n|-", "[a](", "\\", "&#0;", "&#x110000;", "%%"]) expect(() => md(text, true)).not.toThrow();
    const began = performance.now();
    md(`${"[a ".repeat(4000)}\n\n${"*a ".repeat(5000)}\n\n${"- x\n".repeat(20_000)}`);
    expect(performance.now() - began).toBeLessThan(4000);
  });
  it("düz yazıda işaretler olduğu gibi kalır", () => expect(short(readText("# a\nb\r\n\r\n\n*c*"))).toEqual([["text", "# a\nb"], ["text", "*c*"]]));
});

describe("HTML okuma", () => {
  it("yazı, liste, tablo ve resim", () => {
    expect(short(html('<h1>B</h1><p>a <b>k</b>\n  b<br> c</p><script>x</script><ul><li>1<ul><li>2</li></ul></li><li><input type="checkbox" checked>3</li></ul><table><tr><th>A</th><th>B</th></tr><tr><td colspan=2><p>x</p><p>y</p></td></tr></table><figure><img src="resim.png"><figcaption>alt</figcaption></figure>'))).toEqual([
      ["heading", "B", { level: 1 }], ["text", "a k b\nc"], ["bullet", "1", [["bullet", "2"]]], ["todo", "3", { done: true }], ["table", [["A", "B"], ["x\ny"]]], ["image", "", { file: "f1", name: "resim.png", caption: "alt" }],
    ]);
  });
  it("kod, alıntı, açılır başlık; tehlikeli adres yalnız yazı olur", () => {
    const blocks = html('<pre><code class="language-python">a\n  b</code></pre><blockquote>q<p>r</p></blockquote><details><summary>S</summary>i</details><a href="javascript:x()">j</a><span style="font-weight:700">k</span>');
    expect(short(blocks)).toEqual([["code", "a\n  b", { language: "python" }], ["quote", "q", [["text", "r"]]], ["toggle", "S", [["text", "i"]]], ["text", "jk"]]);
    expect(blocks[3]!.content).toEqual([{ text: "j" }, { text: "k", bold: true }]);
  });
});

describe("Evernote okuma", () => {
  it("MD5 doğru", () => {
    for (const size of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const bytes = new Uint8Array(size).map((_, i) => (i * 7) % 256);
      expect(md5(bytes)).toBe(createHash("md5").update(bytes).digest("hex"));
    }
  });
  it("notlar, ekler, etiketler, yapılacaklar ve bozuk not", async () => {
    const data = Buffer.from("resim verisi");
    const hash = createHash("md5").update(data).digest("hex");
    const enex = `<?xml version="1.0"?><!DOCTYPE en-export SYSTEM "x"><en-export><note><title>Gezi &amp; Işık</title><created>20260102T030405Z</created><tag>yol</tag><tag>deniz</tag><note-attributes><source-url>https://a.b</source-url></note-attributes><content><![CDATA[<?xml version="1.0"?><!DOCTYPE en-note SYSTEM "y"><en-note><div>Bir&nbsp;iki</div><div><en-todo checked="true"/>al</div><ul style="--en-todo:true;"><li style="--en-checked:false;"><div>ver</div></li></ul><en-media type="image/png" hash="${hash}"/></en-note>]]></content><resource><data encoding="base64">${data.toString("base64")}</data><mime>image/png</mime><resource-attributes><file-name>k.png</file-name></resource-attributes></resource></note><note><title>Bozuk</title><content>&yok;</content></note></en-export>`;
    const haul = new Haul();
    const bytes = new TextEncoder().encode(enex);
    await readEvernote({ path: "defter.enex", size: bytes.length, read: async () => bytes }, haul, { tags: "Etiketler", from: "Kaynak", more: "" }, new NoteLinks());
    const [holder, note] = haul.pages;
    expect([holder!.title, note!.title, note!.parent, note!.created_at]).toEqual(["defter", "Gezi & Işık", holder!.id, Date.UTC(2026, 0, 2, 3, 4, 5)]);
    const [file] = haul.files.values();
    expect(Buffer.from(await file!.read()).toString()).toBe("resim verisi");
    expect(short((note!.content as unknown as { blocks: StoredBlock[] }).blocks)).toEqual([
      ["text", "Etiketler: yol, deniz"], ["text", "Kaynak: https://a.b"], ["text", "Bir\u00a0iki"], ["todo", "al", { done: true }], ["todo", "ver"], ["image", "", { file: file!.id, name: "k.png" }],
    ]);
    expect(haul.skipped).toEqual([{ path: "defter.enex: Bozuk", reason: "broken", what: "note" }]);
  });
});
