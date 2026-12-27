// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { StoredBlock } from "../src/editor/format";
import { prepareBear } from "../src/import/bear";
import { bring } from "../src/import/bring";
import { firstLine, type Haul, linked, plain } from "../src/import/haul";
import type { Source } from "../src/import/zip";
import { BEAR, bearBackup, enex, keepNote, LINKED, noteLink, png, takeout } from "./samples-import";
import { source, zip } from "./zips";

const read = (...sources: Source[]) => bring(sources, { language: "tr", words: { tags: "Etiketler", from: "Kaynak", untitled: "Adsız", archive: "Arşiv", more: "{count} not daha" } });
const pages = (haul: Haul, title: string) => haul.pages.filter((each) => each.title === title);
const page = (haul: Haul, title: string) => pages(haul, title)[0]!;
const blocksOf = (one: Haul["pages"][number]) => (one.content as unknown as { blocks: StoredBlock[] } | null)?.blocks ?? [];
const blocks = (haul: Haul, title: string) => blocksOf(page(haul, title));
const short = (list: StoredBlock[]) => list.map(({ type, content, props }) => [type, plain(content), ...(props ? [props] : [])]);
const left = (haul: Haul, kind: string) => haul.skipped.filter(({ what }) => what === kind).map(({ path, reason }) => `${path}: ${reason}`);
const written = (haul: Haul) => haul.pages.filter(({ id }) => !haul.frames.has(id)).length;

describe("Google Keep", () => {
  it.each(["Keep", "Google Keep", "Notlar"])("klasörün adı %s olsa da bütün notlar gelir, gelmeyen adıyla söylenir", async (folder) => {
    const { notes, media } = takeout(folder);
    const haul = await read(source("takeout-1.zip", zip({ ...notes, ...media })));
    expect(Object.keys(notes).filter((path) => path.endsWith(".json"))).toHaveLength(320);
    expect(written(haul)).toBe(318);
    expect(left(haul, "note")).toEqual([`takeout-1/Takeout/${folder}/Bozuk.json: broken`]);
    expect(left(haul, "trash")).toEqual(["Atılan: trashed"]);
    expect(left(haul, "file")).toEqual(["Eksik ek: yok.png: missing"]);
    expect(haul.skipped).toHaveLength(3);
    expect(haul.files.size).toBe(Object.keys(media).length);
    expect(haul.noReminders).toBe(true);
  });
  it("yazı, kutular, etiket, biçim, bağlantı kartı, ses, tarih, sabitleme ve arşiv", async () => {
    const { notes, media } = takeout("Keep");
    const haul = await read(source("t.zip", zip({ ...notes, ...media })));
    expect(short(blocks(haul, "Alışveriş 0"))).toEqual([["text", "Etiketler: Ev"], ["todo", "süt", { done: true }], ["todo", "ekmek"]]);
    expect(blocks(haul, "Biçim")).toMatchObject([{ content: [{ text: "kalın", bold: true }, { text: " söz ve " }, { text: "bağlantı", link: "https://example.com/x" }] }]);
    expect(JSON.stringify(haul.pages)).not.toMatch(/alert|javascript/);
    expect(short(blocks(haul, "Kart"))).toEqual([["text", "okunacak"], ["bookmark", "", { url: "https://example.com/yazi", title: "Örnek", description: "Örnek site" }]]);
    expect(blocks(haul, "Ses").map(({ type, props }) => [type, props?.name])).toEqual([["file", "ses.3gp"], ["image", "çizim.png"]]);
    // Yazılan uzantı .jpeg, dosyanınki .jpg.
    expect(blocks(haul, "Fikir 1").map(({ type, props }) => [type, props?.name])).toEqual([["text", undefined], ["image", "resim1.jpg"]]);
    const [first, second] = pages(haul, "Toplantı").map((one) => plain(blocksOf(one)[0]!.content));
    expect([first, second]).toEqual(["birinci", "ikinci"]);
    expect(page(haul, "Toplantı")).toMatchObject({ pinned: true, created_at: Date.UTC(2023, 0, 1, 9) + 400 * 86_400_000, edited_at: Date.UTC(2023, 0, 1, 10) + 400 * 86_400_000 });
    expect(page(haul, "Eski iş").parent).toBe(page(haul, "Arşiv").id);
    expect(page(haul, "Arşiv").parent).toBe(page(haul, "Google Keep").id);
    expect(page(haul, "Başlıksız not 2: çay demlendi mi?")).toBeDefined();
    expect(Object.fromEntries(haul.traits)).toEqual({ color: ["Toplantı"], shared: ["Toplantı"], reminders: ["Hatırlat"] });
  });
  it("bitmemiş kutusu olan notun işleri ana sayfada sayılmaz", async () => {
    const haul = await read(source("t.zip", zip({
      "Keep/a.json": keepNote({ title: "Liste", listContent: [{ text: "süt", isChecked: false }] }),
      "Keep/b.json": keepNote({ title: "Bitmiş", listContent: [{ text: "süt", isChecked: true }] }),
      "Keep/c.json": keepNote({ title: "Yazı", textContent: "x" }), "Keep/c.html": "<p>x</p>", "Keep/yetim.html": "<p>y</p>",
    })));
    expect(["Liste", "Bitmiş", "Yazı"].map((title) => page(haul, title).style)).toEqual([{ uncounted: true }, null, null]);
    expect(haul.uncounted).toBe(true);
    expect(left(haul, "note")).toEqual(["t/Keep/yetim.html: twin"]);
  });
  it("ekleri ayrı parçada gelen Takeout birlikte okunur; paketteki başka ürünler sayfa olmaz", async () => {
    const { notes, media } = takeout("Keep");
    const haul = await read(source("t-001.zip", zip({ ...notes, "Takeout/Drive/rapor.md": "# Rapor", "Takeout/Drive/b.md": "x" })), source("t-002.zip", zip(media)));
    expect(haul.files.size).toBe(Object.keys(media).length);
    expect(left(haul, "file")).toEqual(["Eksik ek: yok.png: missing"]);
    expect(left(haul, "other")).toEqual(["t-001/Takeout/Drive: product"]);
    expect(pages(haul, "Rapor")).toEqual([]);
  });
  it("çıkarılmış klasör ve tek tek seçilen JSON da okunur; Keep olmayan JSON söylenir", async () => {
    const folder = await read(source("Keep/a.json", keepNote({ title: "A", textContent: "bir" })), source("Keep/a.html", "<p>bir</p>"), source("Keep/b.json", keepNote({ title: "B", attachments: [{ filePath: "r.png" }] })), source("Keep/r.png", png()));
    expect(folder.pages.map(({ title }) => title).sort()).toEqual(["A", "B", "Google Keep"]);
    expect([folder.skipped, folder.files.size]).toEqual([[], 1]);
    const loose = await read(source("a.json", keepNote({ title: "A", textContent: "bir" })), source("ayar.json", "{}"), source("not.md", "# Not"));
    expect(loose.pages.map(({ title }) => title).sort()).toEqual(["A", "Not"]);
    expect(left(loose, "other")).toEqual(["ayar.json: type"]);
  });
  it("beklenmedik alanlar öbür notları durdurmaz; biçimli yazı eksikse düz yazı alınır", async () => {
    const haul = await read(source("t.zip", zip({
      "Keep/a.json": keepNote({ title: 5, textContent: ["x"], listContent: "y", labels: [null, { name: 3 }], attachments: [null, {}], createdTimestampUsec: "olmaz", userEditedTimestampUsec: 9e30 }),
      "Keep/b.json": keepNote({ title: "Eksik biçim", textContent: "bütün yazı https://example.com/a(b).", textContentHtml: "<p>bütün</p>" }),
      "Keep/c.json": "[1,2]", "Keep/d.json": "null",
      "Keep/e.json": keepNote({ title: "Kaçış", textContent: "x", attachments: [{ filePath: "../../etc/passwd" }] }),
    })));
    expect(written(haul)).toBe(3);
    expect(blocks(haul, "Eksik biçim")[0]!.content).toEqual([{ text: "bütün yazı " }, { text: "https://example.com/a(b)", link: "https://example.com/a(b)" }, { text: "." }]);
    expect(left(haul, "note")).toEqual(["t/Keep/c.json: broken", "t/Keep/d.json: broken"]);
    expect(left(haul, "file")).toEqual(["Kaçış: passwd: missing"]);
    expect(haul.files.size).toBe(0);
  });
  it("2.500 not makul sürede okunur", async () => {
    const { notes, media } = takeout("Keep", 2500);
    const from = performance.now();
    const haul = await read(source("t.zip", zip({ ...notes, ...media })));
    expect(written(haul)).toBe(2498);
    // Toplayan sayfa boş açılmaz, ama binlerce bağlantı da taşımaz.
    expect(blocks(haul, "Google Keep")).toHaveLength(201);
    expect(plain(blocks(haul, "Google Keep").at(-1)!.content)).toBe("2298 not daha");
    expect(performance.now() - from).toBeLessThan(20_000);
  }, 40_000);
});

describe("Bear", () => {
  it("yedek: etiket, bağlantı, vurgu, ekler, tarih, sabitleme, arşiv; çöp ve kilitli söylenir", async () => {
    const haul = await read(source("Bear Notes.bear2bk", bearBackup()));
    expect(written(haul)).toBe(6);
    const plan = page(haul, "Gezi planı");
    const bag = page(haul, "Bavul");
    expect(plan).toMatchObject({ pinned: true, created_at: Date.UTC(2024, 2, 1, 10), edited_at: Date.UTC(2024, 2, 2, 10) });
    const all = blocks(haul, "Gezi planı");
    expect(plain(all[0]!.content)).toBe("Etiketler: yolculuk, ev/yaz tatili, indirim");
    expect(all[1]!.content).toEqual([
      { text: "önemli", background: "amber" }, { text: " ve " }, { text: "altı çizili", underline: true }, { text: ", %50 #indirim günü\nBak: " },
      { page: bag.id }, { text: ", " }, { text: "giysiler", link: `mindfern://page/${bag.id}` }, { text: ", Yok böyle, İkiz\n" }, { text: "bavul", link: `mindfern://page/${bag.id}` },
    ]);
    expect(all.slice(2).map(({ type, content, props }) => [type, plain(content), props?.done ?? props?.width ?? props?.name])).toEqual([
      ["todo", "bilet", undefined], ["todo", "otel", true], ["image", "", 320], ["file", "", "plan.pdf"], ["code", "#kod [[kod]] ~x~", undefined], ["text", "#satır içi", undefined], ["image", "", "unutulan.png"],
    ]);
    expect(blocks(haul, "Bavul").at(-1)!.content).toEqual([{ page: plan.id }]);
    expect(page(haul, "Eski").parent).toBe(page(haul, "Arşiv").id);
    expect(plain(blocks(haul, "Yalnız bir satır")[0]!.content)).toBe("Yalnız bir satır\n#1234 dosyası");
    expect([left(haul, "trash"), left(haul, "note"), haul.traits.get("noteLinks")]).toEqual([["Çöp: trashed"], ["Kilitli: encrypted"], ["Gezi planı: Yok böyle", "Gezi planı: İkiz"]]);
  });
  it("seçilen .textbundle klasörü, .textpack ve bozuk info.json", async () => {
    const folder = await read(...Object.entries(BEAR).filter(([path]) => path.includes("/Bavul.")).map(([path, data]) => source(path.split("/").slice(1).join("/"), data)));
    expect(folder.pages.map(({ title }) => title)).toEqual(["Bavul"]);
    const pack = await read(source("not.textpack", zip({ "not.textbundle/info.json": "{bozuk", "not.textbundle/text.markdown": "# Ad\n#kalsın" })));
    expect(short(blocks(pack, "Ad"))).toEqual([["text", "#kalsın"]]);
    expect(left(pack, "part")).toEqual(["not: info.json: broken"]);
  });
  it("boyları 64 bit yazılmış yedek de açılır; yalan söyleyen boy sınıra takılır", async () => {
    for (const wide of [true, "end"] as const) {
      const haul = await read(source("b.bear2bk", zip(BEAR, 1 << 11, wide)));
      expect([written(haul), left(haul, "source")]).toEqual([6, []]);
    }
    const packed = zip({ "A.textbundle/text.md": "# A" }, 1 << 11, true);
    const at = Buffer.from(packed).lastIndexOf(Buffer.from([1, 0, 16, 0]));
    packed.set([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x1f, 0], at + 4);
    expect(left(await read(source("b.bear2bk", packed)), "source")).toEqual(["b.bear2bk: tooMuch"]);
    const short = zip({ "A.textbundle/text.md": "# A" }, 1 << 11, true);
    short.set([8, 0], Buffer.from(short).lastIndexOf(Buffer.from([1, 0, 16, 0])) + 2);
    expect(left(await read(source("b.bear2bk", short)), "source")).toEqual(["b.bear2bk: broken"]);
  });
  it("okunamayan ilk satır öbür notları durdurmaz; şifreli yazı bozuk hâliyle gelmez", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const haul = await read(source("b.bear2bk", zip({
      "Derin.textbundle/text.md": `${">".repeat(20_000)} x`, "Sağlam.textbundle/text.md": "# Sağlam",
      "Gizli.textbundle/text.md": "", "Gizli.textbundle/info.json": '{"net.shinyfrog.bear":{"title":"Gizli","encryptedData":"AAEB"}}',
    })));
    expect(haul.pages.map(({ title }) => title).sort()).toEqual(["Bear", "Derin", "Sağlam"]);
    expect(left(haul, "note")).toEqual(["Gizli: encrypted"]);
  });
  it("çok büyük ek bir kez söylenir; yarım yazılmış site adresi eksik ek sayılmaz", async () => {
    const haul = await read(source("b.bear2bk", zip({ "A.textbundle/text.md": "# A\n![](assets/b.png)\n![](assets/yok.png)\n[site](bear.app)", "A.textbundle/assets/b.png": new Uint8Array(26 * 1024 * 1024) })));
    expect(left(haul, "file")).toEqual(["b/A.textbundle/assets/b.png: tooBig", "A: yok.png: missing"]);
  });
  it("etiketler: kod, renk, sayı ve sözcük içi kare etiket sayılmaz", () => {
    expect(prepareBear("C# #ff0033 #12 #iş/2024, a#b\n#x y# #z\nyarı 100%% ve x ^2\n$$\na ^2\n$$", true)).toEqual({ text: "C# #ff0033 #12 #iş/2024, a#b\nyarı 100\\%\\% ve x \\^2\n$$\na ^2\n$$", tags: ["iş/2024", "x y", "z"] });
  });
});

describe("Evernote bağlantıları", () => {
  it("adı tek olan not bulunur, aynı kimlik onu izler; belirsiz ve kayıp olan sayılır", async () => {
    const haul = await read(source("defter.enex", LINKED));
    const target = page(haul, "Tarif").id;
    expect(blocks(haul, "İçindekiler").map(({ content }) => content)).toEqual([
      [{ page: target }], [{ text: "şu tarife bak", link: `mindfern://page/${target}` }], [{ text: "Aynı ad" }], [{ text: "Silinmiş not" }],
      [{ text: "dış", link: "https://example.com/a" }, { text: " " }, { text: "Tarif", link: "https://www.evernote.com/shard/s1/sh/00000004-1111-2222-3333-444444444444/abc" }],
    ]);
    expect(Object.fromEntries(haul.traits)).toEqual({ noteLinks: ["İçindekiler: Aynı ad", "İçindekiler: Silinmiş not"], reminders: ["Hatırlatmalı"] });
    expect(JSON.stringify(haul.pages)).not.toContain("evernote:///");
  });
  it("birlikte seçilen defterler arasında, tabloda ve biçimli yazıda; bir kimliğe iki ad çıkarsa seçilmez", async () => {
    const haul = await read(
      source("bir.enex", enex([["A", `<table><tr><td>${noteLink(1, "<b>Uzak</b> not")}</td></tr></table><div>${noteLink(2, "A")} ${noteLink(2, "Uzak not")}</div>`]])),
      source("iki.enex", enex([["Uzak not", "x"]])),
    );
    expect(blocks(haul, "A")[0]!.table!.rows[0]![0]!.content).toEqual([{ page: page(haul, "Uzak not").id }]);
    expect(plain(blocks(haul, "A")[1]!.content)).toBe("A Uzak not");
    expect(haul.traits.get("noteLinks")).toHaveLength(2);
  });
  it("bozuk ve eksik ekler tek tek, birer kez sayılır", async () => {
    const resource = '<resource><data encoding="base64">@@@</data><resource-attributes><file-name>bozuk.png</file-name></resource-attributes></resource>';
    const haul = await read(source("d.enex", enex([["N", '<en-media type="image/png" hash="00"/><en-media type="image/png" hash="11"/>', resource]])));
    expect(left(haul, "file")).toEqual(["d.enex: N · 1: bozuk.png: broken", "d.enex: N · 2: missing"]);
  });
  it("yarım inmiş dosyanın sağlam notları gelir, sonuncusu söylenir", async () => {
    const whole = enex([["Sağlam", "x"], ["Yarım", "y"]]);
    const haul = await read(source("d.enex", whole.slice(0, whole.lastIndexOf("</note>"))));
    expect(haul.pages.map(({ title }) => title)).toContain("Sağlam");
    expect(left(haul, "note")).toEqual(["d.enex: Yarım: broken"]);
  });
});

describe("ortak", () => {
  it("adsız notun adı ilk satırıdır, sözcük ortasından kesilmez", () => {
    expect(firstLine("\n  bir   iki \nüç")).toBe("bir iki");
    expect(firstLine(`${"uzun ".repeat(20)}`)).toBe(`${"uzun ".repeat(12).trim()}…`);
    expect(linked("bak https://a.b/c, sonra")).toEqual([{ text: "bak " }, { text: "https://a.b/c", link: "https://a.b/c" }, { text: ", sonra" }]);
  });
  it("aynı adı taşıyan gelmeyen notlar tek tek sayılır", async () => {
    const haul = await read(source("t.zip", zip({ "Keep/a.json": keepNote({ title: "Aynı", isTrashed: true }), "Keep/b.json": keepNote({ title: "Aynı", isTrashed: true }), "Keep/c.json": keepNote({ title: "Duran", textContent: "x" }) })));
    expect(left(haul, "trash")).toHaveLength(2);
    expect(haul.pages.map(({ title }) => title)).toEqual(["Duran"]);
  });
});
