import { describe, expect, it } from "vitest";
import { compose, decode, LONGEST, toRow } from "../src/share/text";

const links = (text: string) => toRow("k", text).blocks.flatMap(({ content = [] }) => content.flatMap((each) => ("link" in each && each.link ? [each.link] : [])));

describe("paylaşılan yazı", () => {
  it("adrese konup geri okununca harfi harfine aynıdır", () => {
    for (const text of ["Iğdır'ın şöförü çok üşümüş İSTANBUL", "👩‍👩‍👧‍👦 aile 🇹🇷", "bir\niki\n\nüç", "# başlık & diğer %50 = ? + /", "%C5%9F yazısı", "  "]) expect(decode(encodeURIComponent(text))).toBe(text);
  });
  it("kodlanmadan gelen yazı da okunur", () => {
    expect(decode("indirim %100 & #kampanya")).toBe("indirim %100 & #kampanya");
    expect(decode("%C5%9Feker %5 indirim%")).toBe("şeker %5 indirim%");
    expect(decode("%FF%FE")).toBe("%FF%FE");
  });
  it("parçalar birleşir, aynı şey iki kez yazılmaz", () => {
    expect(compose({ title: "Yazı", text: "https://a.test/1" }).text).toBe("Yazı\nhttps://a.test/1");
    expect(compose({ title: "Yazı", text: "Yazı https://a.test/1", url: "https://a.test/1" }).text).toBe("Yazı https://a.test/1");
    expect(compose({ url: "https://a.test/1" }).text).toBe("https://a.test/1");
    expect(compose({ text: " \r\n " })).toEqual({ text: "", cut: false });
    expect(compose({}).text).toBe("");
    expect(compose({ text: "a\0b\x1b[31mc\r\nd" }).text).toBe("ab[31mc\nd");
  });
  it("çok uzun yazı söylenerek kesilir, emoji bölünmez", () => {
    expect(compose({ text: "a".repeat(LONGEST) })).toEqual({ text: "a".repeat(LONGEST), cut: false });
    const { text, cut } = compose({ text: `${"a".repeat(LONGEST - 1)}😀 son` });
    expect([text.length, cut]).toEqual([LONGEST - 1, true]);
    expect(() => encodeURIComponent(text)).not.toThrow();
  });
});

describe("yazıdan satıra", () => {
  it("ilk satır adı olur, kalanı içine yazılır; bağlantı gerçek bağlantıdır", () => {
    const row = toRow("k", "Tarif\n\nBuradan bak: https://yemek.test/a?b=1&c=2. Güzel");
    expect(row).toEqual({
      title: "Tarif",
      link: "https://yemek.test/a?b=1&c=2",
      blocks: [{ id: "k-0", type: "text", content: [{ text: "Buradan bak: " }, { text: "https://yemek.test/a?b=1&c=2", link: "https://yemek.test/a?b=1&c=2" }, { text: ". Güzel" }] }],
    });
  });
  it("yalnız bağlantının adı okunur hâlidir", () => {
    expect(toRow("k", "https://www.ornek.test/yazi/")).toMatchObject({ title: "ornek.test/yazi", link: "https://www.ornek.test/yazi/" });
    expect(links("https://www.ornek.test/yazi/")).toEqual(["https://www.ornek.test/yazi/"]);
  });
  it("tek satırlık yazı yalnız addır; uzun satırın bütünü içeride durur", () => {
    expect(toRow("k", "süt al")).toEqual({ title: "süt al", blocks: [] });
    const long = "çok ".repeat(100).trim();
    const row = toRow("k", long);
    expect(row.title.length).toBeLessThanOrEqual(121);
    expect(row.blocks[0]!.content).toEqual([{ text: long }]);
  });
  it("cümledeki noktalama ve ayraç bağlantıya girmez", () => {
    expect(links("(https://a.test/x) ve https://a.test/Ada_(roman), son https://a.test/y!")).toEqual(["https://a.test/x", "https://a.test/Ada_(roman)", "https://a.test/y"]);
  });
  it("güvenli olmayan adres bağlantı olmaz, düz yazı kalır", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert('https:')", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "intent://x#Intent;end", "vbscript:x", "https://", "http://?", "xhttps://a.test"]) {
      const row = toRow("k", `not\n${bad}`);
      expect(links(`not\n${bad}`), bad).toEqual([]);
      expect(row.link, bad).toBeUndefined();
      expect(row.blocks[0]!.content!.map((each) => ("text" in each ? each.text : "")).join("")).toBe(bad);
    }
  });
  it("HTML yalnız yazıdır", () => {
    const row = toRow("k", '<img src=x onerror=alert(1)>\n<a href="javascript:x">tıkla</a>');
    expect(row.title).toBe("<img src=x onerror=alert(1)>");
    expect(row.blocks).toEqual([{ id: "k-0", type: "text", content: [{ text: '<a href="javascript:x">tıkla</a>' }] }]);
  });
});
