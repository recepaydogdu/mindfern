import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import type { StoredBlock, StoredContent } from "../src/editor/format";
import { fileName, toMarkdown } from "../src/export/markdown";
import { compare, compareWords, restoreBlock } from "../src/history/compare";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const text = (id: string, line: string, more: Partial<StoredBlock> = {}): StoredBlock => ({
  id,
  type: "text",
  ...(line && { content: [{ text: line }] }),
  ...more,
});
const page = (...blocks: StoredBlock[]): StoredContent => ({ v: 1, blocks });
const title = (id: string) => `sayfa ${id}`;
const kinds = (old: StoredContent, now: StoredContent) =>
  compare(old, now, title).map((row) => (row.kind === "same" ? row.count : `${row.kind}:${row.id}`));
const ids = (blocks: StoredBlock[]): unknown[] => blocks.map(({ id, children }) => (children ? [id, ids(children)] : id));

describe("sürüm karşılaştırma", () => {
  const old = page(
    text("a", "bir"),
    text("b", "iki", { children: [text("b1", "iç bir"), text("b2", "iç iki")] }),
    text("c", "üç"),
    text("d", "dört", { children: [text("d1", "dördün içi")] }),
    text("e", "beş"),
  );

  it("yazının nasıl bölündüğü değişiklik sayılmaz, biçimi sayılır", () => {
    const line = (...content: StoredBlock["content"] & object[]) => ({ v: 1, blocks: [{ id: "a", type: "text", content }] }) as StoredContent;
    expect(compare(line({ text: "0:04" }, { text: " " }), line({ text: "0:04 " }), String)).toEqual([{ kind: "same", count: 1 }]);
    expect(compare(line({ text: "0:04" }, { text: " a", bold: true } as never), line({ text: "0:04 a" }), String)).toMatchObject([{ kind: "changed" }]);
  });
  it("değişen, silinen ve eklenen satırlar sayfadaki sırasıyla gelir", () => {
    const now = page(
      text("a", "bir"),
      text("b", "iki değişti", { children: [text("b2", "iç iki")] }),
      text("yeni", "eklendi"),
      text("boş", ""),
      text("e", "beş"),
    );
    expect(kinds(old, now)).toEqual([1, "changed:b", "removed:b1", 1, "removed:c", "removed:d", "added:yeni", 1]);
    expect(kinds(old, old)).toEqual([8]);
    expect(kinds(old, page())).toEqual(["removed:a", "removed:b", "removed:c", "removed:d", "removed:e"]);
    const [gone] = compare(page(text("d", "dört", { children: [text("d1", "dördün içi")] })), page(), title);
    expect(gone).toMatchObject({ before: "dört\ndördün içi" });
  });

  it("biçimi değişen satır da görünür; özellik sırası fark sayılmaz", () => {
    const one = page({ id: "a", type: "heading", props: { level: 1, color: "red" }, content: [{ text: "x", bold: true }] });
    const two = page({ id: "a", type: "heading", props: { color: "red", level: 1 }, content: [{ bold: true, text: "x" }] });
    expect(kinds(one, two)).toEqual([1]);
    expect(kinds(one, page(text("a", "x")))).toEqual(["changed:a"]);
  });

  it("değişen satır yerinde eski hâline döner, yanına ikinci satır eklenmez", () => {
    const now = page(text("a", "başka"), text("b", "iki değişti", { children: [text("yeni", "içeride")] }));
    const back = restoreBlock(old, now, "b");
    expect(back.blocks[1]).toEqual(text("b", "iki", { children: [text("yeni", "içeride")] }));
    expect(back.blocks[0]).toEqual(text("a", "başka"));
  });

  it("silinen satır eski komşusunun yanına döner", () => {
    const now = page(text("yeni", ""), text("b", "iki", { children: [text("b2", "iç iki")] }), text("d1", "taşındı"), text("e", "beş"));
    expect(ids(restoreBlock(old, now, "c").blocks)).toEqual(["yeni", ["b", ["b2"]], "c", "d1", "e"]);
    expect(ids(restoreBlock(old, now, "b1").blocks)).toEqual(["yeni", ["b", ["b1", "b2"]], "d1", "e"]);
    // Alt satırı bugün başka yerde duruyorsa kopyası oluşmaz.
    expect(ids(restoreBlock(old, now, "d").blocks)).toEqual(["yeni", ["b", ["b2"]], "d", "d1", "e"]);
    expect(ids(restoreBlock(old, now, "a").blocks)[0]).toBe("a");
    expect(restoreBlock(old, now, "yok")).toBe(now);
  });

  it("sözcük farkı bütün yazıyı korur", () => {
    const pieces = compareWords("Baslik bir burada", "Konu bir burada");
    expect(pieces).toEqual([
      { kind: "removed", text: "Baslik" },
      { kind: "added", text: "Konu" },
      { kind: "same", text: " bir burada" },
    ]);
    const long = "sözcük ".repeat(2000);
    expect(compareWords(long, `${long}x`).map(({ kind }) => kind)).toEqual(["removed", "added"]);
  });
});

function space(contents: Record<string, StoredContent>) {
  const all = new Workspace(
    { pages: [], settings: {} },
    { apply: async () => {}, content: async (id) => (contents[id] ?? null) as unknown as Json },
  );
  return { all, commands: new Commands(all) };
}
const names = { untitled: "Adsız", files: "dosyalar", name: "Ad", language: "tr" };

describe("Markdown", () => {
  const convert = async (blocks: StoredBlock[], others: Record<string, StoredContent> = {}) => {
    const contents = { ...others };
    const { all, commands } = space(contents);
    const id = commands.createPage({ title: "Ad" });
    contents[id] = page(...blocks);
    const { texts, attachments } = await toMarkdown(all, [all.page(id)!], names);
    return { text: texts[0]!.text.replace(/^# Ad\n\n?/, ""), attachments };
  };

  it("tahtanın yazıları ve okları okunur biçimde yazılır", async () => {
    const box = (id: string, text: string) => ({ id, type: "rect", x: 0, y: 0, w: 90, h: 40, text });
    const contents: Record<string, StoredContent> = {};
    const { all, commands } = space(contents);
    const id = commands.createPage({ title: "Ad", kind: "board" });
    const items = [box("a", "Elma\n*ekşi*"), box("b", "Armut"), { id: "k", type: "arrow", from: { item: "a" }, to: { item: "b" }, text: "sonra" }];
    contents[id] = { v: 1, items } as unknown as StoredContent;
    const { texts } = await toMarkdown(all, [all.page(id)!], names);
    expect(texts[0]!.text.trim()).toBe("# Ad\n\n- Elma \\*ekşi\\*\n- Armut\n\n- Elma \\*ekşi\\* → Armut: sonra");
  });

  it("her blok türü okunur biçimde yazılır", async () => {
    const { text: out, attachments } = await convert(
      [
        { id: "1", type: "heading", props: { level: 2 }, content: [{ text: "Konu" }] },
        text("2", "", {
          content: [{ text: "düz " }, { text: "kalın ", bold: true }, { text: "a`b", code: true }, { text: " site", link: "https://a.b/x (1)" }],
        }),
        { id: "3", type: "bullet", content: [{ text: "madde" }], children: [{ id: "4", type: "todo", props: { done: true }, content: [{ text: "iş" }] }] },
        { id: "5", type: "number", content: [{ text: "bir" }] },
        { id: "6", type: "number", content: [{ text: "iki" }], children: [text("7", "altı")] },
        { id: "8", type: "callout", content: [{ text: "Dikkat" }], children: [text("9", "ikinci")] },
        { id: "10", type: "code", props: { language: "rust" }, content: [{ text: "let a = 1;\n```" }] },
        {
          id: "11",
          type: "table",
          table: { columns: [null, null], headerRows: 1, rows: [[{ content: [{ text: "A" }] }, { content: [{ text: "x|y" }] }], [{ content: [{ text: "s1\ns2" }] }, { content: [] }]] },
        },
        { id: "12", type: "math", props: { tex: "x^2" } },
        { id: "13", type: "image", props: { file: "f1", name: "göl resmi.png", caption: "Göl" } },
        { id: "14", type: "file", props: { file: "f2", name: "Göl resmi.png" } },
        { id: "15", type: "synced", props: { page: "s" } },
        { id: "16", type: "synced", props: { page: "s" } },
        text("17", "1. liste değil\n# başlık değil *yıldız*"),
        { id: "18", type: "divider" },
        { id: "19", type: "bookmark", props: { url: "https://a.b/", title: "Site", description: "Hakkında" } },
      ],
      { s: page(text("s1", "ortak"), { id: "s2", type: "synced", props: { page: "s" } }) },
    );
    expect(out).toBe(
      [
        "### Konu",
        "düz **kalın** `` a`b `` [site](https://a.b/x%20%281%29)",
        "- madde\n  - [x] iş\n1. bir\n2. iki\n   altı",
        "> Dikkat\n>\n> ikinci",
        "````rust\nlet a = 1;\n```\n````",
        "| A | x\\|y |\n| --- | --- |\n| s1<br>s2 |   |",
        "$$\nx^2\n$$",
        "![Göl](dosyalar/g%C3%B6l%20resmi.png)",
        "[Göl resmi.png](dosyalar/G%C3%B6l%20resmi%202.png)",
        "ortak",
        "ortak",
        "1\\. liste değil  \n\\# başlık değil \\*yıldız\\*",
        "---",
        "[Site](https://a.b/)  \nHakkında\n",
      ].join("\n\n"),
    );
    expect(attachments).toEqual([
      { id: "f1", path: "dosyalar/göl resmi.png" },
      { id: "f2", path: "dosyalar/Göl resmi 2.png" },
    ]);
  });

  it("alt sayfalar klasöre konur, aynı adlar karışmaz, bağlantılar yerini bulur", async () => {
    const contents: Record<string, StoredContent> = {};
    const { all, commands } = space(contents);
    const a = commands.createPage({ title: "Işık/gölge" });
    const b = commands.createPage({ title: "Alt", parent: a });
    const c = commands.createPage({ title: "alt", parent: a });
    const d = commands.createPage({ title: "" });
    contents[b] = page(
      text("1", "", { content: [{ page: c }, { text: " ve " }, { page: d }] }),
      { id: "2", type: "image", props: { file: "f", name: "x.png" } },
    );
    contents[a] = page({ id: "3", type: "page", props: { page: b } });
    const { texts } = await toMarkdown(all, all.livePages(), names);
    expect(texts.map(({ path }) => path)).toEqual(["Işık gölge.md", "Işık gölge/Alt.md", "Işık gölge/alt 2.md", "Adsız.md"]);
    expect(texts[0]!.text).toContain("[Alt](I%C5%9F%C4%B1k%20g%C3%B6lge/Alt.md)");
    expect(texts[1]!.text).toContain("[alt](alt%202.md) ve [Adsız](../Ads%C4%B1z.md)");
    expect(texts[1]!.text).toContain("![x.png](../dosyalar/x.png)");
  });

  it("dosya adı hiçbir sistemde sorun çıkarmaz", () => {
    expect(fileName("..\u0000a/b:c?.  ", "x")).toBe("a b c");
    expect(fileName(" /// ", "Adsız")).toBe("Adsız");
    expect([...fileName("ğ".repeat(300), "x")]).toHaveLength(80);
  });
});
