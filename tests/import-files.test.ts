// @vitest-environment jsdom
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { StoredBlock } from "../src/editor/format";
import { bring, dates } from "../src/import/bring";
import { type Haul, plain } from "../src/import/haul";
import { BadZip, Budget, decodeText, readZip, type Source, TooMuch } from "../src/import/zip";

const bytes = (text: string | Uint8Array) => (typeof text === "string" ? new TextEncoder().encode(text) : new Uint8Array(text));
const source = (path: string, content: string | Uint8Array = ""): Source => ({ path, size: bytes(content).length, read: async () => bytes(content) });
/** Gerçek düzende küçük bir zip. */
function zip(files: Record<string, string | Uint8Array>, flags = 1 << 11): Uint8Array {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const [name, raw] = [Buffer.from(path), Buffer.from(bytes(content))];
    const packed = deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    parts.push(head, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    list.push(entry, name);
    at += 30 + name.length + packed.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, names, end]));
}
const read = (...sources: Source[]) => bring(sources, { language: "tr", words: { tags: "Etiketler", from: "Kaynak", untitled: "Adsız" } });
/** Sayfaların ağacı: ad ve altındakiler. */
const tree = (haul: Haul, parent: string | null = null): unknown[] =>
  haul.pages.filter((page) => page.parent === parent).sort((a, b) => (a.position < b.position ? -1 : 1)).map((page) => {
    const under = tree(haul, page.id);
    return under.length ? [page.title, under] : page.title;
  });
const page = (haul: Haul, title: string) => haul.pages.find((each) => each.title === title)!;
const blocks = (haul: Haul, title: string) => ((page(haul, title).content as unknown as { blocks: StoredBlock[] } | null)?.blocks ?? []);
const skipped = (haul: Haul) => haul.skipped.map(({ path, reason }) => `${path}: ${reason}`).sort();

describe("açılınca büyüyen dosya", () => {
  const MB = 1024 * 1024;
  /** Listesinde yazan boy değiştirilmiş zip; içi hiç açılmadan reddedilmeli. */
  const claiming = (count: number, size: number, name = (i: number) => `${i}.md`) => {
    const made = zip(Object.fromEntries(Array.from({ length: count }, (_, i) => [name(i), "x"])));
    const view = new DataView(made.buffer);
    for (let at = 0; at < made.length - 46; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, size, true);
    return made;
  };

  it("parçaların toplamı sınırı aşan zip hiç açılmaz, küçükleri birlikte sayılır", async () => {
    // Tek tek hepsi izinli boyda.
    const haul = await read(source("bomba.zip", claiming(30, 200 * MB)), source("not.md", "# Sağlam"));
    expect(skipped(haul)).toEqual(["bomba.zip: tooMuch"]);
    expect(haul.pages.map(({ title }) => title)).toEqual(["Sağlam"]);
    const budget = new Budget(100, 10);
    const small = new Blob([zip({ "a.md": "x".repeat(60) }) as never]);
    await readZip(small, budget);
    await expect(readZip(small, budget)).rejects.toBeInstanceOf(TooMuch);
  });

  it("iç içe zip'ler ve ofis belgeleri aynı hakkı kullanır", async () => {
    const inner = claiming(9, 250 * MB);
    const nested = await read(source("dis.zip", zip({ "bir.zip": inner, "iki.zip": inner, "not.md": "# Sağlam" })));
    expect(skipped(nested)).toEqual(["dis.zip/iki.zip: tooMuch"].concat(skipped(nested).filter((line) => !line.includes("iki.zip"))).sort());
    const office = await read(source("rapor.docx", claiming(30, 200 * MB, (i) => `word/${i}.xml`)));
    expect(skipped(office)).toEqual(["rapor.docx: tooMuch"]);
  });

  it("listesinde yazandan büyük açılan parça reddedilir", async () => {
    const lying = zip({ "a.md": "x".repeat(5000) });
    const view = new DataView(lying.buffer);
    for (let at = 0; at < lying.length - 46; at++) if (view.getUint32(at, true) === 0x02014b50) view.setUint32(at + 24, 10, true);
    const [part] = await readZip(new Blob([lying as never]));
    await expect(part!.read()).rejects.toBeInstanceOf(BadZip);
  });
});

describe("zip", () => {
  it("açar; yukarı çıkan yolu temizler, kilitliyi ve bozuğu reddeder", async () => {
    const found = await readZip(new Blob([zip({ "../Şu/a.md": "merhaba", "boş/": "" }) as never]));
    expect(found.map(({ path }) => path)).toEqual(["Şu/a.md"]);
    expect(decodeText(await found[0]!.read())).toBe("merhaba");
    const [locked] = await readZip(new Blob([zip({ a: "x" }, 1) as never]));
    await expect(locked!.read()).rejects.toBeInstanceOf(BadZip);
    await expect(readZip(new Blob(["zip değil"]))).rejects.toBeInstanceOf(BadZip);
  });
  it("Windows Türkçesiyle ve UTF-16 ile yazılmış dosyayı okur", () => {
    expect(decodeText(new Uint8Array([0xfe, 0x69, 0xfd]))).toBe("şiı");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x5f, 0x01]))).toBe("ş");
  });
});

describe("tek tek seçilen dosyalar", () => {
  it("her tür kendi sayfasını açar; alınamayan her dosya nedeniyle söylenir", async () => {
    const haul = await read(
      source("Not.md", "# Başlık\n\n## Alt\n\nyazı"), source("düz.txt", "bir\n\niki"), source("sayfa.html", "<title>Web</title><body><h1>Web</h1><p>yazı</p>"),
      source("tablo.csv", "Ad;Fiyat\nElma;12,5\nArmut;8"), source("rapor.pdf", "x"), source("eski.doc", "x"), source("film.mov", "x"), source("boş.md", " "), source("bozuk.zip", "x"), source("bozuk.docx", "x"), source(".DS_Store"),
    );
    expect(tree(haul)).toEqual(["düz", "Başlık", "Web", ["tablo", ["Elma", "Armut"]]]);
    expect(blocks(haul, "Başlık").map(({ type, props, content }) => [type, props?.level, plain(content)])).toEqual([["heading", 1, "Alt"], ["text", undefined, "yazı"]]);
    expect(page(haul, "tablo").kind).toBe("database");
    expect(skipped(haul)).toEqual(["bozuk.docx: broken", "bozuk.zip: broken", "boş.md: empty", "eski.doc: old", "film.mov: type", "rapor.pdf: pdf"]);
  });
  it("Mindfern yedeği içe aktarılmaz, yedekten dönme yeri söylenir", async () => {
    expect(skipped(await read(source("yedek.zip", zip({ "mindfern.json": "{}", "a.md": "x" }))))).toEqual(["yedek.zip: backup"]);
  });
});

describe("klasör ve zip", () => {
  it("ağaç korunur, bağlantı ve ekler bulunur, kullanılmayan ve eksik dosya söylenir", async () => {
    const haul = await read(
      source("Gezi/Plan.md", "[Liste](alt/Liste%20A.md)\n\n![](alt/r.png) [yok](yok.pdf)"), source("Gezi/alt/Liste A.md", "[geri](../Plan.md)"), source("Gezi/alt/r.png", "resim"), source("Gezi/fazla.png", "x"), source("Gezi/.git/config", "x"), source("Gezi/.git/HEAD", "x"),
    );
    expect(tree(haul)).toEqual([["Gezi", [["alt", ["Liste A"]], "Plan"]]]);
    expect(JSON.stringify(blocks(haul, "Plan"))).toContain(page(haul, "Liste A").id);
    expect(blocks(haul, "Liste A")[0]!.content).toEqual([{ text: "geri", link: `mindfern://page/${page(haul, "Plan").id}` }]);
    expect([...haul.files.values()].map(({ name }) => name)).toEqual(["r.png"]);
    expect(blocks(haul, "Gezi").map(({ type }) => type)).toEqual(["page", "page"]);
    expect(skipped(haul)).toEqual(["Gezi/.git: hidden", "Gezi/Plan.md: yok.pdf: missing", "Gezi/fazla.png: unused"]);
  });
  it("tek sayfalık zip için üst sayfa açılmaz", async () => {
    expect(tree(await read(source("paket.zip", zip({ "Tek.md": "yazı" }))))).toEqual(["Tek"]);
  });
});

describe("Notion", () => {
  const id = (n: number) => String(n).repeat(32);
  it("kimlikler adlardan çıkar; satırların yazısı satıra, alt sayfa üstüne konur; iç zip açılır", async () => {
    const inner = zip({
      [`Ev ${id(1)}.md`]: `# Ev\n\nmerhaba\n\n[İşler](Ev%20${id(1)}/I%CC%87s%CC%A7ler%20${id(2)}.csv)\n\n[Alt](https://www.notion.so/Alt-${id(4)}?pvs=4)`,
      [`Ev ${id(1)}/İşler ${id(2)}.csv`]: "Name,Tarih\nBoya,\"December 25, 2026\"",
      [`Ev ${id(1)}/İşler ${id(2)}_all.csv`]: "Name,Tarih\nBoya,\"December 25, 2026\"\nSıva,\"January 2, 2027 3:30 PM\"",
      [`Ev ${id(1)}/İşler ${id(2)}/Boya ${id(3)}.md`]: "# Boya\n\nTarih: December 25, 2026\n\nbeyaz olacak",
      [`Ev ${id(1)}/Alt ${id(4)}.md`]: "# Alt\n\niç",
    });
    const haul = await read(source(`Export-${"a".repeat(8)}.zip`, zip({ "Export-Part-1.zip": inner })));
    expect(tree(haul)).toEqual([["Ev", ["Alt", ["İşler", ["Boya", "Sıva"]]]]]);
    expect(blocks(haul, "Boya").map(({ content }) => plain(content))).toEqual(["beyaz olacak"]);
    expect(blocks(haul, "Ev").map(({ type }) => type)).toEqual(["text", "database", "page"]);
    expect(JSON.stringify(page(haul, "Sıva").props)).toContain("2027-01-02T15:30");
    expect(haul.skipped).toEqual([]);
  });
  it("tarihleri tanır, başka yazıya dokunmaz", () => {
    expect(["December 25, 2026", "25 Aralık 2026 14:05", "December 25, 2026 → December 27, 2026", "May 5 kişi", "12 elma 2026", "Dec 1, 2026 12:00 AM"].map(dates)).toEqual(["2026-12-25", "2026-12-25 14:05", "2026-12-25 → 2026-12-27", "May 5 kişi", "12 elma 2026", "2026-12-01 00:00"]);
  });
});

describe("Obsidian", () => {
  it("[[ad]] nerede olursa olsun notu bulur; gömülü resim ek olur, eksik söylenir", async () => {
    const haul = await read(source("Kasa/.obsidian/app.json", "{}"), source("Kasa/A.md", "[[B|öbürü]] ve [[Derin/C]] ![[r.png]] [[Olmayan]]"), source("Kasa/x/B.md", "b"), source("Kasa/y/Derin/C.md", "c"), source("Kasa/ekler/r.png", "r"));
    const text = JSON.stringify(blocks(haul, "A"));
    expect([page(haul, "B").id, page(haul, "C").id].every((each) => text.includes(each))).toBe(true);
    expect(haul.files.size).toBe(1);
    expect(text).toContain("Olmayan");
    expect(skipped(haul)).toContain("Kasa/.obsidian: hidden");
  });
});
