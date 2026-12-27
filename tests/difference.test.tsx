// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredBlock, StoredContent } from "../src/editor/format";
import { LanguageContext } from "../src/i18n";
import { ApprovalCard } from "../src/mcp/ApprovalCard";
import { align } from "../src/mcp/align";
import { canSplit, compareLines, leaveOut, rowsOf } from "../src/mcp/difference";
import type { Asked, Gate } from "../src/mcp/gate";
import type { Change } from "../src/mcp/tool";

const title = (page: string) => page;
const text = (id: string, words: string, more: Partial<StoredBlock> = {}): StoredBlock => ({ id, type: "text", content: [{ text: words }], ...more });
const page = (...blocks: StoredBlock[]): StoredContent => ({ v: 1, blocks });
const change = (before: StoredContent, after: StoredContent): Change => ({ page: "p", before, after, said: "" });
const kinds = (before: StoredContent, after: StoredContent) => rowsOf({ before, after }, title).map((row) => (row.kind === "same" ? row.blocks.length : `${row.kind} ${row.id}`));

describe("satırlar", () => {
  it("yalnız gerçekten taşınan satır taşınmış sayılır", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => text(id, id)) as [StoredBlock, StoredBlock, StoredBlock, StoredBlock];
    expect(kinds(page(a, b, c, d), page(b, c, d, a))).toEqual([3, "moved a"]);
    expect(kinds(page(a, b), page({ ...a, children: [b] }))).toEqual([1, "moved b"]);
    expect(kinds(page(a, b, c), page(a, c))).toEqual([1, "removed b", 1]);
  });
  it("silinen bloğun içindekiler onun satırında bir kez yazar, kurtulan yazmaz", () => {
    const before = page(text("a", "a", { children: [text("b", "b"), text("c", "c"), text("d", "d")] }), text("e", "e"));
    const [removed, ...rest] = rowsOf({ before, after: page(text("c", "c"), text("e", "e")) }, title);
    expect(removed).toMatchObject({ kind: "removed", id: "a", before: { children: [{ id: "b" }, { id: "d" }] } });
    expect(rest.map(({ kind }) => kind)).toEqual(["moved", "same"]);
  });
  it("taşıma ya da sütun varsa parça parça seçilmez", () => {
    const split = (before: StoredContent, after: StoredContent) => canSplit(rowsOf({ before, after }, title), { before, after });
    expect(split(page(text("a", "a"), text("b", "b")), page(text("a", "x"), text("b", "y")))).toBe(true);
    expect(split(page(text("a", "a")), page(text("a", "x")))).toBe(false);
    expect(split(page(text("a", "a"), text("b", "b"), text("c", "c")), page(text("b", "b"), text("a", "a"), text("c", "z"), text("d", "d")))).toBe(false);
    const columns = (words: string) => ({ id: "s", type: "columns", children: [{ id: "k", type: "column", children: [text("i", words)] }] });
    expect(split(page(text("a", "a"), columns("eski")), page(text("a", "x"), columns("yeni")))).toBe(false);
  });
});

describe("istenmeyenleri çıkarma", () => {
  // Aynı tohumla hep aynı sayfalar kurulur.
  const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const build = (next: () => number, depth = 0, prefix = "o"): StoredBlock[] =>
    Array.from({ length: 1 + Math.floor(next() * 5) }, (_, i) => {
      const id = `${prefix}${i}`;
      const children = depth < 2 && next() < 0.35 ? build(next, depth + 1, `${id}-`) : [];
      return text(id, `${id} yazısı`, children.length ? { children } : {});
    });
  const alter = (next: () => number, blocks: StoredBlock[]): StoredBlock[] =>
    blocks.flatMap((block) => {
      const added = next() < 0.2 ? [text(`yeni-${block.id}`, "yeni", next() < 0.5 ? { children: [text(`yeni-alt-${block.id}`, "yeni alt")] } : {})] : [];
      if (next() < 0.2) return added;
      const { children, ...rest } = next() < 0.3 ? text(block.id, "değişti", { children: block.children }) : block;
      const kept = children && alter(next, children);
      return [...added, { ...rest, ...(kept?.length && { children: kept }) }];
    });
  it("hiçbiri istenmezse eski hâl, hepsi istenirse yeni hâl çıkar; tek istenmeyen yalnız kendini geri alır", () => {
    let tried = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const next = random(seed);
      const before = page(...build(next));
      const after = page(...alter(next, before.blocks));
      const rows = rowsOf({ before, after }, title);
      if (!canSplit(rows, { before, after })) continue;
      tried++;
      const ids = rows.flatMap((row) => (row.kind === "same" ? [] : [row.id]));
      expect(leaveOut(change(before, after), ids, title).after, `tohum ${seed}`).toEqual(before);
      expect(leaveOut(change(before, after), [], title).after, `tohum ${seed}`).toEqual(after);
      const one = ids[Math.floor(next() * ids.length)]!;
      const partial = leaveOut(change(before, after), [one], title).after;
      const left = rowsOf({ before, after: partial }, title).flatMap((row) => (row.kind === "same" ? [] : [row.id]));
      const inside = rows.flatMap((row) => (row.kind === "added" && row.inside === one ? [row.id] : []));
      expect(left.toSorted(), `tohum ${seed}`).toEqual(ids.filter((id) => id !== one && !inside.includes(id)).toSorted());
    }
    expect(tried).toBeGreaterThan(200);
  });
});

describe("eşleme ve satır satır fark", () => {
  it("sayfa uzun olsa da hızlıdır ve yeni metni eksiksiz verir", () => {
    const old = Array.from({ length: 5000 }, (_, i) => text(`o${i}`, `satır ${i} burada duran bir yazı`));
    const fresh = old.flatMap((block, i) => (i % 50 === 7 ? [] : [text(`y${i}`, i % 40 === 3 ? `satır ${i} burada değişen bir yazı` : (block.content![0] as { text: string }).text)]));
    const start = performance.now();
    const result = align(old, fresh);
    expect(performance.now() - start).toBeLessThan(3000);
    expect(result.map(({ content }) => content)).toEqual(fresh.map(({ content }) => content));
    expect(new Set(result.map(({ id }) => id)).size).toBe(fresh.length);
    expect(rowsOf({ before: page(...old), after: page(...result) }, title).filter(({ kind }) => kind === "removed")).toHaveLength(100);
  });
  it("tablo satırı eklenince öbür satırlar aynı kalır", () => {
    expect(compareLines("Ad · Adet\nBiber · 4", "Ad · Adet\nBiber · 6\nNane · 1")).toEqual([
      { kind: "same", text: "Ad · Adet" },
      { kind: "changed", before: "Biber · 4", after: "Biber · 6" },
      { kind: "added", text: "Nane · 1" },
    ]);
  });
});

describe("onay kartı", () => {
  let root: Root;
  const decide = vi.fn();
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    decide.mockClear();
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.replaceChildren();
  });
  const show = (before: StoredContent, after: StoredContent, more: Partial<Asked> = {}) => {
    const asked: Asked = { id: "kart", app: "x", client: "Claude", group: "edit", about: { title: "Değiştirme", detail: "yalnız metin", change: change(before, after) }, ...more };
    act(() => root.render(<LanguageContext value="tr"><ApprovalCard gate={{ asked: [asked], decide, titleOf: title } as unknown as Gate} /></LanguageContext>));
    return document.querySelector<HTMLElement>(".approval")!;
  };
  const press = (card: HTMLElement, name: string) => {
    const button = [...card.querySelectorAll("button")].find((each) => (each.ariaLabel ?? each.textContent) === name || each.getAttribute("aria-label") === name);
    if (!button) throw new Error(`${name} düğmesi yok: ${card.textContent}`);
    act(() => button.click());
  };
  const still = Array.from({ length: 6 }, (_, i) => text(`s${i}`, `aynı ${i}`));

  it("özet, işaret ve ekran okuyucu metni birlikte vardır; aynı satırlar katlıdır", () => {
    const card = show(page(...still, text("a", "sarı biber"), text("b", "gidecek")), page(...still, text("a", "yeşil biber"), text("c", "gelecek")));
    expect(card.querySelector(".diff-sum")!.textContent).toBe("1 satır silinecek · 1 satır eklenecek · 1 satır değişecek · 6 satır aynı kalacak");
    expect(card.querySelector("details summary")!.textContent).toBe("6 satır aynı");
    expect(card.querySelector("details p")).toBeNull();
    expect([...card.querySelectorAll(".diff-mark")].map((mark) => [mark.textContent, mark.getAttribute("aria-hidden")])).toEqual([["±", "true"], ["−", "true"], ["+", "true"]]);
    expect([...card.querySelectorAll("del")].map((each) => each.textContent)).toEqual(["silinen: sarı", "silinen: gidecek"]);
    expect([...card.querySelectorAll("ins")].map((each) => each.textContent)).toEqual(["eklenen: yeşil", "eklenen: gelecek"]);
    expect(card.textContent).not.toContain("yalnız metin");
    press(card, "Onayla");
    expect(decide).toHaveBeenCalledWith("kart", true, false, []);
  });

  it("yazıda görünmeyen değişiklikler söylenir: bağlantı, işaret, tür, dosya, biçim", () => {
    const card = show(
      page({ id: "a", type: "text", content: [{ text: "buraya bak", link: "https://iyi.example" }] }, { id: "b", type: "todo", content: [{ text: "su" }] }, { id: "c", type: "text", content: [{ text: "kalın", bold: true }] }, { id: "d", type: "image", props: { file: "1", name: "a.png" } }),
      page({ id: "a", type: "text", content: [{ text: "buraya bak", link: "https://baska.example" }] }, { id: "b", type: "todo", props: { done: true }, content: [{ text: "su" }] }, { id: "c", type: "heading", props: { level: 2 }, content: [{ text: "kalın" }] }, { id: "d", type: "image", props: { file: "2", name: "b.png" } }),
    );
    expect([...card.querySelectorAll(".diff li")].map((row) => [...row.querySelectorAll("small")].map((note) => note.textContent))).toEqual([
      ["Bağlantı: https://baska.example", "Kalkacak bağlantı: https://iyi.example"],
      ["Yapıldı olarak işaretlenecek"],
      ["Metin → Başlık 2", "Biçimi değişecek"],
      ["Yeni dosya: b.png"],
    ]);
  });

  it("yazısı aynı kalan her değişikliğin bir nedeni yazar", () => {
    const cells = (color?: string) => ({ columns: [null], rows: [[{ content: [{ text: "Ad" }] }], [{ content: [{ text: "Biber" }], ...(color && { props: { background: color } }) }]] });
    const card = show(
      page({ id: "a", type: "text", content: [{ text: "bir ", bold: true }, { text: "iki" }] }, { id: "b", type: "table", table: cells() }, { id: "c", type: "text", content: [{ page: "Taşınma" }] }, { id: "d", type: "button", props: { label: "Aç", action: "page", page: "p1" } }, { id: "e", type: "image", props: { file: "1", name: "a.png", caption: "Balkon" } }),
      page({ id: "a", type: "text", content: [{ text: "bir " }, { text: "iki", bold: true }] }, { id: "b", type: "table", table: cells("red") }, { id: "c", type: "text", content: [{ text: "Taşınma" }] }, { id: "d", type: "button", props: { label: "Aç", action: "page", page: "p2" } }, { id: "e", type: "image", props: { file: "1", name: "b.png", caption: "Balkon" } }),
    );
    expect([...card.querySelectorAll(".diff li")].map((row) => row.querySelectorAll("small").length)).toEqual([1, 1, 1, 1, 1]);
  });

  it("silinen bloğun içindeki yazısız parçalar da söylenir", () => {
    const image = { id: "r", type: "image", props: { file: "1" } };
    const card = show(page(...still, text("a", "Ek", { children: [{ id: "t", type: "database", props: { page: "Taşınma" } }, { id: "z", type: "divider" }] })), page(...still));
    expect(card.querySelector(".diff-removed del")!.textContent).toBe("silinen: Ek\nTaşınma\nAyraç");
    // Boş satırın altındaki resim, boş satır sayılıp gizlenmez.
    const before = page(...still, { id: "b", type: "text", children: [image] });
    expect(kinds(before, page(...still))).toEqual([6, "removed b"]);
    expect(leaveOut(change(before, page(text("s0", "x"), ...still.slice(1))), ["b"], title).after.blocks.at(-1)).toEqual(before.blocks.at(-1));
  });

  it("hiçbir şey değişmeyecekse öyle yazar", () => {
    expect(show(page(...still), page(...still)).querySelector(".diff-sum")!.textContent).toBe("Sayfa zaten böyle, bir şey değişmeyecek.");
  });

  it("satır çıkarılınca düğme kaçının yapılacağını söyler, hep izin ver kalkar", () => {
    const card = show(page(text("a", "bir"), text("b", "iki")), page(text("a", "BİR"), text("b", "İKİ"), text("c", "üç", { children: [text("d", "dört")] })));
    expect(card.textContent).toContain("Hep izin ver");
    press(card, "Olmasın: üç");
    expect(card.textContent).not.toContain("Hep izin ver");
    // Yeni bloğun içindeki de gelmez ve tek başına geri alınamaz.
    expect([...card.querySelectorAll<HTMLButtonElement>(".diff li[data-left] button")].map(({ disabled }) => disabled)).toEqual([false, true]);
    press(card, "2 değişikliği onayla");
    expect(decide).toHaveBeenLastCalledWith("kart", true, false, ["c"]);
    press(card, "Olmasın: BİR");
    press(card, "Olmasın: İKİ");
    expect([...card.querySelectorAll<HTMLButtonElement>("button")].at(-1)!.disabled).toBe(true);
    press(card, "Olsun: üç");
    press(card, "2 değişikliği onayla");
    expect(decide).toHaveBeenLastCalledWith("kart", true, false, ["a", "b"]);
  });

  it("yeniden sorulduğu ve yalnız boş satırın değiştiği söylenir", () => {
    const card = show(page(text("a", "a")), page(text("a", "a"), { id: "b", type: "text" }), { again: true });
    expect(card.querySelector(".approval-again")!.getAttribute("role")).toBe("alert");
    expect(card.querySelector(".diff-sum")!.textContent).toBe("Yalnız boş satırlar değişecek.");
  });
});
