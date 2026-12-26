import { BlockNoteViewRaw } from "@blocknote/react";
import { mockConvertFileSrc, mockIPC } from "@tauri-apps/api/mocks";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { selectedFragmentToHTML } from "@blocknote/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeSite, readEmbed, readSiteCard } from "../src/editor/embeds";
import { addFiles, addTimeNote, followTimeLink } from "../src/editor/media";
import { backend } from "../src/store/backend";
import { Commands } from "../src/commands";
import { convertBlocks, duplicateBlocks, putBlock, TEXT_KINDS } from "../src/editor/blocks";
import { dayId, dayLabel } from "../src/editor/dates";
import { createEditor, Documents, isSafeLink } from "../src/editor/documents";
import { FindExtension, findInText } from "../src/editor/find";
import {
  countText,
  type EditorBlock,
  fromStored,
  readPageLink,
  type StoredContent,
  summarize,
  toStored,
  UnreadableContent,
} from "../src/editor/format";
import type { Editor } from "../src/editor/schema";
import { filterSuggestions } from "../src/editor/suggest";
import { readAddress } from "../src/editor/toolbar";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const open = (content: StoredContent) =>
  createEditor(fromStored(content as unknown as Json), "tr", () => {});
const save = (editor: Editor) => toStored(editor.document as EditorBlock[]);
const text = (id: string, value: string) => ({ id, type: "text", content: [{ text: value }] });
const page = (...blocks: StoredContent["blocks"]): StoredContent => ({ v: 1, blocks });
// jsdom'da pano olayı yok.
vi.stubGlobal("ClipboardEvent", class extends Event {});
const paste = (editor: Editor, data: Record<string, string>) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  const clipboardData = { types: Object.keys(data), files: [], items: [], getData: (type: string) => data[type] ?? "" };
  editor.prosemirrorView.dom.dispatchEvent(Object.assign(event, { clipboardData }));
};
const mount = (editor: Editor) => {
  Element.prototype.scrollIntoView = () => {};
  editor.mount(document.body.appendChild(document.createElement("div")));
};
const lines = (editor: Editor) => summarize(save(editor)).text.split("\n");

const EVERYTHING = page(
  {
    id: "a",
    type: "text",
    props: { color: "red", background: "blue", align: "center" },
    content: [
      { text: "düz " },
      { text: "biçimli", bold: true, italic: true, underline: true, strike: true, color: "teal", background: "pink" },
      { text: " " },
      { text: "kod", code: true },
      { text: "site", link: "https://example.com/" },
      { page: "p1" },
      { text: " " },
      { date: "2026-12-25" },
      { text: " son" },
    ],
  },
  { id: "b", type: "heading", props: { level: 2 }, content: [{ text: "Başlık" }] },
  { id: "c", type: "bullet", content: [{ text: "bir" }], children: [{ id: "c1", type: "bullet", content: [{ text: "iki" }] }] },
  { id: "d", type: "number", content: [{ text: "sıra" }] },
  { id: "e", type: "todo", props: { done: true }, content: [{ text: "biten" }] },
  { id: "f", type: "todo", content: [{ text: "bitmeyen" }] },
  { id: "g", type: "toggle", content: [{ text: "açılır" }], children: [text("g1", "içi")] },
  { id: "h", type: "quote", content: [{ text: "söz" }] },
  { id: "i", type: "divider" },
  { id: "j", type: "code", props: { language: "rust" }, content: [{ text: "let a = 1;\nlet b;" }] },
  {
    id: "k",
    type: "table",
    table: {
      columns: [120, null],
      headerRows: 1,
      rows: [
        [{ content: [{ text: "x", bold: true }] }, { content: [] }],
        [{ content: [{ text: "1" }], props: { background: "green" } }, { content: [{ text: "2" }] }],
      ],
    },
  },
  { id: "l", type: "page", props: { page: "p2" } },
  {
    id: "n",
    type: "callout",
    props: { icon: '{"emoji":"🌿"}', background: "green" },
    content: [{ text: "dikkat" }],
    children: [text("n1", "kutunun içi")],
  },
  {
    id: "o",
    type: "columns",
    children: [
      { id: "o1", type: "column", children: [text("o2", "sol")] },
      { id: "o3", type: "column", children: [text("o4", "sağ")] },
    ],
  },
  { id: "p", type: "math", props: { tex: "\\frac{a}{b}" } },
  { id: "q", type: "contents" },
  { id: "r", type: "synced", props: { page: "s1" } },
  { id: "s", type: "image", props: { file: "f1", name: "göl.png", width: 300, caption: "Göl kıyısı" } },
  { id: "u", type: "video", props: { file: "f2", name: "kısa.mp4" } },
  { id: "v", type: "audio", props: { file: "f3", name: "kuş.m4a" } },
  { id: "w", type: "file", props: { file: "f4", name: "rapor.pdf", size: 1200 } },
  { id: "y", type: "embed", props: { url: "https://youtu.be/dQw4w9WgXcQ" } },
  { id: "z", type: "bookmark", props: { url: "https://example.com/", title: "Örnek", description: "Açıklama", file: "f5" } },
  text("m", "son"),
);

describe("saklama biçimi", () => {
  it("editöre girip çıkınca hiçbir şey değişmez", () => {
    expect(save(open(EVERYTHING))).toEqual(EVERYTHING);
  });

  it("tanınmayan blok altındakilerle birlikte korunur", () => {
    const content = page(
      { id: "x", type: "hologram", props: { depth: 3 }, content: [{ text: "gelecek" }], children: [text("y", "alt")] },
      { id: "z", type: "text", content: [{ sound: "abc" } as never] },
      text("s", "son"),
    );
    expect(save(open(content))).toEqual(content);
  });

  it("yeni sürümün veya bozuk içeriğin üstüne yazılmaz", () => {
    expect(() => fromStored({ v: 2, blocks: [] })).toThrow(UnreadableContent);
    expect(() => fromStored({ v: 1 })).toThrow(UnreadableContent);
    expect(fromStored(null)).toEqual([]);
  });

  it("arama, bağlantı ve görev özetini çıkarır", () => {
    const { text: all, links, tasks } = summarize(EVERYTHING);
    expect(links).toEqual(["p1", "p2", "s1"]);
    expect(tasks).toEqual([
      { block: "e", text: "biten", done: true },
      { block: "f", text: "bitmeyen", done: false },
    ]);
    expect(all).toContain("içi");
    expect(all).toContain("let b;");
    const linked = page({ id: "a", type: "text", content: [{ text: "o", link: "mindfern://page/p9#b1" }] });
    expect(summarize(linked).links).toEqual(["p9"]);
    expect(readPageLink("mindfern://page/p9#b1")).toEqual({ page: "p9", block: "b1" });
    expect(readPageLink("https://example.com")).toBeUndefined();
  });

  it("sözcük ve karakter sayar", () => {
    expect(countText("İyi günler, dünya!\nÇay 👩‍🌾")).toMatchObject({ words: 4 });
    expect(countText("ab\ncd").characters).toBe(4);
    expect(countText("")).toEqual({ words: 0, characters: 0 });
  });
});

describe("blok işlemleri", () => {
  it("boş satırı çevirir, dolu satırın altına ekler", () => {
    const editor = open(page(text("a", "dolu")));
    editor.setTextCursorPosition("a");
    putBlock(editor, { type: "heading", props: { level: 1 } });
    putBlock(editor, { type: "quote" });
    expect(save(editor).blocks.map((block) => block.type)).toEqual(["text", "quote"]);
    putBlock(editor, { type: "divider" });
    expect(save(editor).blocks.map((block) => block.type)).toEqual(["text", "divider", "text"]);
  });

  it("birden çok bloğu tek adımda dönüştürür ve geri alır", () => {
    const editor = open(page(text("a", "1"), text("b", "2")));
    mount(editor);
    convertBlocks(editor, editor.document, TEXT_KINDS.find(({ id }) => id === "todo")!);
    expect(save(editor).blocks.map((block) => block.type)).toEqual(["todo", "todo"]);
    editor.undo();
    expect(save(editor).blocks.map((block) => block.type)).toEqual(["text", "text"]);
  });

  it("yazılan ayraçtan sonra imleç alt satıra geçer", () => {
    for (const start of ["--", "—"]) {
      const editor = open(page(text("a", start)));
      mount(editor);
      editor.setTextCursorPosition("a", "end");
      const { view } = editor._tiptapEditor;
      const { from } = view.state.selection;
      view.someProp("handleTextInput", (handle) => handle(view, from, from, "-", () => view.state.tr.insertText("-")));
      expect(save(editor).blocks.map((block) => block.type)).toEqual(["divider", "text"]);
      expect(editor.getTextCursorPosition().block.type).toBe("paragraph");
    }
  });

  it("çoğaltılan blok yeni kimlik alır", () => {
    const editor = open(page({ ...text("a", "1"), children: [text("b", "2")] }, text("c", "3")));
    duplicateBlocks(editor, [editor.document[0]!]);
    expect(lines(editor)).toEqual(["1", "2", "1", "2", "3"]);
    const [first, second] = save(editor).blocks;
    expect(second!.id).not.toBe(first!.id);
    expect(second!.children![0]!.id).not.toBe("b");
  });
});

describe("yapıştırma", () => {
  it("Markdown bloklara dönüşür", () => {
    const editor = open(page());
    mount(editor);
    paste(editor, { "text/plain": "# Başlık\n\n- [x] iş\n\n> söz\n\n**kalın** yazı" });
    expect(save(editor).blocks.map((block) => block.type)).toEqual(["heading", "todo", "quote", "text"]);
    expect(save(editor).blocks.at(-1)!.content).toEqual([{ text: "kalın", bold: true }, { text: " yazı" }]);
  });

  it("web sayfasının kendi renkleri alınmaz, bizimkiler kalır", () => {
    const editor = open(page());
    mount(editor);
    const html = '<p><span style="color: rgb(255, 0, 0)">kızıl</span> düz</p>';
    paste(editor, { "text/html": html, "text/plain": "kızıl düz" });
    expect(lines(editor)).toEqual(["kızıl düz"]);
    expect(JSON.stringify(editor.document)).not.toContain("rgb");
    const own = open(page({ id: "a", type: "text", content: [{ text: "deniz", color: "teal", background: "pink" }] }));
    const target = open(page());
    mount(target);
    paste(target, { "blocknote/html": own.blocksToFullHTML(own.document), "text/plain": "deniz" });
    expect(save(target).blocks[0]!.content).toEqual([{ text: "deniz", color: "teal", background: "pink" }]);
  });
});

describe("sayfada bul", () => {
  it("Türkçe harflerde doğru yeri bulur", () => {
    expect(findInText("Işık ve IŞIK", "isik")).toEqual([
      { from: 0, to: 4 },
      { from: 8, to: 12 },
    ]);
    expect(findInText("s\u0327ey", "s")).toEqual([{ from: 0, to: 2 }]);
    expect(findInText("aaa", "aa")).toHaveLength(1);
    expect(findInText("abc", "")).toEqual([]);
  });

  it("ilerler, değiştirir ve hepsini tek adımda geri alır", () => {
    const editor = open(page(text("a", "elma armut elma"), text("b", "Elma")));
    mount(editor);
    const find = editor.getExtension(FindExtension)!;
    find.search("elma");
    expect(find.store.state).toMatchObject({ count: 3, at: 0 });
    find.step(-1);
    expect(find.store.state.at).toBe(2);
    find.step(1);
    find.replace("kiraz");
    expect(lines(editor)).toEqual(["kiraz armut elma", "Elma"]);
    expect(find.store.state).toMatchObject({ count: 2, at: 0 });
    expect(find.replaceAll("elmalı")).toBe(2);
    expect(lines(editor)).toEqual(["kiraz armut elmalı", "elmalı"]);
    editor.undo();
    expect(lines(editor)).toEqual(["kiraz armut elma", "Elma"]);
  });
});

describe("öneriler ve adresler", () => {
  it("öneriyi Türkçe harf ayırmadan ve harf atlayarak bulur", () => {
    const items = [{ label: "Yapılacak", words: "görev" }, { label: "Alıntı" }, { label: "Açılır liste" }];
    const find = (query: string) => filterSuggestions(items, query).map(({ label }) => label);
    expect(find("alin")).toEqual(["Alıntı"]);
    expect(find("gorev")).toEqual(["Yapılacak"]);
    expect(find("liste")).toEqual(["Açılır liste"]);
    expect(find("ypl")).toEqual(["Yapılacak"]);
    expect(find("zzz")).toEqual([]);
  });

  it("adresi tamamlar, tehlikeli adresi almaz", () => {
    expect(readAddress(" example.com/a ")).toBe("https://example.com/a");
    expect(readAddress("localhost:3000")).toBe("https://localhost:3000");
    expect(readAddress("ben@example.com")).toBe("mailto:ben@example.com");
    expect(readAddress("mindfern://page/a")).toBe("mindfern://page/a");
    for (const bad of ["", "iki söz", "javascript:alert(1)", "file:///etc/passwd"]) {
      expect(readAddress(bad)).toBeUndefined();
    }
  });

  it("yakın günleri adıyla yazar", () => {
    const now = new Date(2026, 11, 31, 23, 30);
    expect(dayId(now)).toBe("2026-12-31");
    expect(dayLabel("2026-12-31", "tr", now)).toBe("Bugün");
    expect(dayLabel("2027-01-01", "tr", now)).toBe("Yarın");
    expect(dayLabel("2027-01-07", "tr", now)).toBe("7 Ocak 2027");
    expect(dayLabel("bozuk", "tr", now)).toBe("bozuk");
  });
});

/** Çerçeveli bloklar ancak React ile çizilen editörde görünür. */
async function show(editor: Editor) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mockConvertFileSrc("macos");
  mockIPC(() => true);
  const place = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(place).render(createElement(BlockNoteViewRaw, { editor: editor as never })));
}

it("bütün bloklar kopyalayıp yapıştırınca ve geri alınca aynı kalır", async () => {
  const source = open(EVERYTHING);
  await show(source);
  source.setTextCursorPosition("b");
  const selectAll = () => {
    const keys = { key: "a", ctrlKey: true, bubbles: true, cancelable: true };
    source.domElement!.dispatchEvent(new KeyboardEvent("keydown", keys));
  };
  // İlk basış bloğun yazısını, ikincisi bütün sayfayı seçer.
  await act(async () => selectAll());
  await act(async () => selectAll());
  expect(source.domElement!.querySelectorAll(".picked")).toHaveLength(EVERYTHING.blocks.length);
  const { clipboardHTML } = selectedFragmentToHTML(source.prosemirrorView, source as never);
  const target = open(page(text("t", "")));
  await show(target);
  const before = save(target);
  await act(async () => paste(target, { "blocknote/html": clipboardHTML }));
  const plain = (blocks: unknown) =>
    JSON.parse(JSON.stringify(blocks, (name, value) => (name === "id" ? undefined : (value as unknown)))) as unknown[];
  expect(plain(save(target).blocks).slice(0, EVERYTHING.blocks.length)).toEqual(plain(EVERYTHING.blocks));
  await act(async () => void target.undo());
  expect(save(target)).toEqual(before);
  await act(async () => void target.redo());
  expect(plain(save(target).blocks).slice(0, EVERYTHING.blocks.length)).toEqual(plain(EVERYTHING.blocks));
});

it("Esc, seçili formülün yerine karakter yazmaz", () => {
  const editor = open(page({ id: "m", type: "math", props: { tex: "x" } }));
  mount(editor);
  editor.setTextCursorPosition("m");
  const press = (code: number) =>
    editor.domElement!.dispatchEvent(new KeyboardEvent("keypress", { charCode: code, bubbles: true, cancelable: true }));
  press(27);
  expect(editor.document[0]!.type).toBe("math");
});

describe("dosyalar ve web", () => {
  it("çalıştırılabilen adresler bağlantı olamaz", () => {
    for (const good of ["https://a.b", "mailto:a@b.c", "mindfern://page/x", "a.b/c"]) expect(isSafeLink(good)).toBe(true);
    for (const bad of ["javascript:alert(1)", " java\tscript:x", "\u0001javascript:x", "data:text/html,x", "file:///etc"]) {
      expect(isSafeLink(bad)).toBe(false);
    }
  });

  it("tanınan siteler gömülür, başkası gömülmez", () => {
    const src = (url: string) => readEmbed(url)?.src;
    const video = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1";
    expect(src("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m5s")).toBe(`${video}&start=65`);
    expect(src("https://youtu.be/dQw4w9WgXcQ?t=42")).toBe(`${video}&start=42`);
    expect(src("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe(video);
    expect(src("https://vimeo.com/123456/abcdef0123")).toBe("https://player.vimeo.com/video/123456?dnt=1&h=abcdef0123");
    expect(src("https://open.spotify.com/intl-tr/track/4uLU6hMCjMI75M1A2tKUQC?si=x")).toBe(
      "https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC",
    );
    expect(src("https://docs.google.com/document/d/abc/edit#heading")).toBe("https://docs.google.com/document/d/abc/preview");
    expect(src("https://www.google.com/maps/place/Galata+Kulesi/@41.02,28.97,17z/data=x")).toBe(
      "https://www.google.com/maps?q=Galata%20Kulesi&ll=41.02,28.97&z=17&output=embed",
    );
    expect(src("https://www.figma.com/design/abc/Ad")).toContain("figma.com/embed?embed_host=mindfern&url=https%3A%2F%2F");
    for (const other of [
      "https://example.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.kotu.net/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=<script>",
      "javascript:alert(1)",
      "https://www.google.com/search?q=x",
    ]) {
      expect(readEmbed(other)).toBeUndefined();
    }
  });

  it("yer imi kartı sitenin başlığından, eski Türkçe kodlamadan da okunur", () => {
    const html = `<title>Yedek</title><meta property="og:title" content="Işıklı  bahçe"><meta name="description" content="${"a".repeat(400)}">
      <meta property="og:image" content="/kapak.png"><script>window.kotu = 1</script>`;
    const card = readSiteCard(html, "https://ornek.com/yazi/1");
    expect(card).toMatchObject({ title: "Işıklı bahçe", image: "https://ornek.com/kapak.png" });
    expect(card.description).toHaveLength(300);
    expect(readSiteCard("<title> Yalnız başlık </title>", "https://a.b/")).toEqual({ title: "Yalnız başlık", description: "" });
    expect("kotu" in window).toBe(false);
    const old = new Uint8Array([...new TextEncoder().encode('<meta charset="windows-1254">'), 0xfe, 0xf0, 0xdd]);
    expect(decodeSite(old, "text/html")).toContain("şğİ");
  });

  it("zaman notları videonun altına sırayla eklenir", () => {
    const editor = open(page({ id: "v", type: "embed", props: { url: "https://youtu.be/dQw4w9WgXcQ" } }, text("a", "sonra")));
    mount(editor);
    addTimeNote(editor, "v", 83.7);
    addTimeNote(editor, "v", 3700);
    expect(save(editor).blocks.slice(1).map(({ content }) => (content![0] as { text: string }).text)).toEqual([
      "1:23",
      "1:01:40",
      "sonra",
    ]);
    // Kitaplık tanımadığı adresleri boş yazar; kendi adresimiz ekranda da durmalı.
    expect(document.querySelectorAll('a[href="mindfern://time/v/83"]')).toHaveLength(1);
    expect(followTimeLink("mindfern://time/v/83")).toBe(true);
    expect(followTimeLink("mindfern://page/v")).toBe(false);
  });

  it("dosyalar sırayla eklenir, eklenemeyen ötekileri durdurmaz", async () => {
    const add = vi.spyOn(backend, "addFile").mockImplementation(async (file) => {
      if (file.name === "büyük.zip") throw { kind: "invalid" };
      return { id: `f-${file.name}`, name: file.name, mime: file.name === "a.png" ? "image/png" : "application/octet-stream", size: 4 };
    });
    const editor = open(page(text("a", ""), text("b", "altta")));
    mount(editor);
    const problem = vi.fn();
    const files = ["a.png", "büyük.zip", "c.pdf"].map((name) => new File(["x"], name));
    await addFiles(editor, files, problem, "a");
    expect(save(editor).blocks.map(({ type, props }) => [type, props?.name])).toEqual([
      ["image", "a.png"],
      ["file", "c.pdf"],
      ["text", undefined],
    ]);
    expect(problem).toHaveBeenCalledExactlyOnceWith(files[1], { kind: "invalid" });
    add.mockRestore();
  });

  it("yapılacak kutusunun adı yanındaki yazıdır ve işaretlenince kaybolmaz", () => {
    const editor = open(page({ id: "a", type: "todo", content: [{ text: "süt al" }] }, { id: "b", type: "todo", content: [{ text: "ekmek al" }] }));
    mount(editor);
    const names = () =>
      [...editor.domElement!.querySelectorAll("input")].map((box) =>
        box.getAttribute("aria-labelledby")!.split(" ").map((id) => {
          const part = document.getElementById(id)!;
          return part.getAttribute("aria-label") ?? part.textContent;
        }),
      );
    expect(names()).toEqual([["Yapılacak iş", "süt al"], ["Yapılacak iş", "ekmek al"]]);
    editor.updateBlock("a", { props: { checked: true } });
    expect(names()).toEqual([["Yapılacak iş", "süt al"], ["Yapılacak iş", "ekmek al"]]);
  });

  it("bırakılan dosyalar üstüne geldikleri bloğun altına eklenir", () => {
    const onFiles = vi.fn();
    const editor = createEditor(fromStored(page(text("a", "bir"), text("b", "iki")) as unknown as Json), "tr", () => {}, onFiles);
    mount(editor);
    const first = document.querySelector('[data-node-type=blockOuter][data-id="a"]')!;
    const files = [new File(["x"], "a.png")];
    const drop = (at: Element | null) => {
      document.elementFromPoint = () => at;
      const event = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { files }, clientX: 0, clientY: 0 });
      editor.prosemirrorView!.someProp("handleDrop", (handle) => handle.call(undefined as never, editor.prosemirrorView!, event as never, null as never, false));
      return event.defaultPrevented;
    };
    expect(drop(first)).toBe(true);
    expect(onFiles).toHaveBeenLastCalledWith(expect.anything(), files, "a");
    drop(null);
    expect(onFiles).toHaveBeenLastCalledWith(expect.anything(), files, "b");
  });

  it("internet yokken gömme, yüklemek yerine bunu söyler", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const editor = open(page({ id: "v", type: "embed", props: { url: "https://youtu.be/dQw4w9WgXcQ" } }));
    const close = await show(editor);
    const card = [...document.querySelectorAll(".embed")].at(-1)!;
    expect(card.textContent).toContain("No internet connection");
    expect(card.querySelector(".embed-load, iframe")).toBeNull();
    online.mockReturnValue(true);
    await act(async () => void dispatchEvent(new Event("online")));
    expect(card.querySelector(".embed-load")).not.toBeNull();
    if (typeof close === "function") (close as () => void)();
    online.mockRestore();
  });
});

describe("eşzamanlı blok ve çoğaltma", () => {
  const setup = () => {
    const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
    return { space, commands: new Commands(space), documents: new Documents(space, "tr") };
  };

  it("başka sekmede yazılan açık sayfaya kaydedilmeden gelir; imleç ve aynı kalan bloklar yerinde durur", async () => {
    const { space, commands, documents } = setup();
    const id = commands.createPage();
    space.putContent(id, page(text("a", "bir"), text("b", "iki"), text("c", "üç")) as unknown as Json);
    const editor = await documents.open(id);
    mount(editor);
    await space.saver.flush();
    editor.setTextCursorPosition("c", "end");
    const kept = editor.prosemirrorState.doc.firstChild!.child(0);
    for (const next of [
      [text("a", "bir"), text("b", "yeni"), text("c", "üç")],
      [text("a", "bir"), text("x", "araya"), text("b", "yeni"), text("c", "üç")],
      [text("a", "bir"), text("c", "üç"), text("d", "sona")],
    ]) {
      await documents.refresh(id, page(...next) as unknown as Json);
      expect(lines(editor)).toEqual(next.map(({ content }) => (content as { text: string }[])[0]!.text));
      expect(editor.getTextCursorPosition().block.id).toBe("c");
      expect(editor.prosemirrorState.doc.firstChild!.child(0)).toBe(kept);
    }
    expect(space.saver.status.state).not.toBe("pending");
    editor.undo();
    expect(lines(editor)).toEqual(["bir", "üç", "sona"]);
    await documents.refresh(id, null);
    expect(lines(editor).join("")).toBe("");
    editor.insertBlocks([{ type: "paragraph", content: "yine yazılıyor" }], editor.document[0]!, "before");
    expect(space.saver.status.state).toBe("pending");
  });

  it("sayfa değiştirilirken yalnız farklı bloklar yenilenir", async () => {
    const { space, commands, documents } = setup();
    const id = commands.createPage();
    space.putContent(id, page(text("a", "bir"), text("b", "iki"), text("c", "üç")) as unknown as Json);
    const editor = await documents.open(id);
    mount(editor);
    const kept = editor.prosemirrorState.doc.firstChild!.child(0);
    await documents.replace(id, page(text("a", "bir"), text("b", "yeni"), text("c", "üç")) as unknown as Json);
    expect(lines(editor)).toEqual(["bir", "yeni", "üç"]);
    expect(editor.prosemirrorState.doc.firstChild!.child(0)).toBe(kept);
    await documents.replace(id, page(text("c", "üç"), text("a", "bir")) as unknown as Json);
    expect(lines(editor)).toEqual(["üç", "bir"]);
  });

  it("bir kopyada yazılan öbürüne geçer, geri alma yazılan yerde kalır", async () => {
    const { space, commands, documents } = setup();
    const id = commands.createSynced(page(text("a", "ortak")));
    expect(space.children(null)).toEqual([]);
    const one = (await documents.openCopy(id)).editor;
    const two = await documents.openCopy(id);
    mount(one);
    mount(two.editor);
    one.updateBlock("a", { content: "değişti" });
    expect(lines(two.editor)).toEqual(["değişti"]);
    two.editor.undo();
    expect(lines(one)).toEqual(["değişti"]);
    one.undo();
    expect(lines(two.editor)).toEqual(["ortak"]);
    two.close();
    one.updateBlock("a", { content: "yalnız" });
    expect(lines(two.editor)).toEqual(["ortak"]);
    expect(summarize((await space.content(id)) as unknown as StoredContent).text).toBe("yalnız");
  });

  it("çoğaltılan sayfa alt sayfalarıyla gelir ve bağlantıları kopyayı gösterir", async () => {
    const { space, commands } = setup();
    const top = commands.createPage({ title: "Üst" });
    const child = commands.createPage({ title: "Alt", parent: top });
    const other = commands.createPage({ title: "Başka" });
    const link = (id: string) => ({ id: "x", type: "text", content: [{ page: id }] });
    space.putContent(top, page({ id: "p", type: "page", props: { page: child } }, link(other)) as unknown as Json);
    space.putContent(
      child,
      page({ id: "y", type: "text", content: [{ text: "üst", link: `mindfern://page/${top}#p` }] }) as unknown as Json,
    );
    const copy = await commands.duplicatePage(top, (title) => `${title} (kopya)`);
    expect(space.children(null).map((p) => p.title)).toEqual(["Üst", "Üst (kopya)", "Başka"]);
    const [inside] = space.children(copy);
    expect(inside!.title).toBe("Alt");
    const links = async (id: string) => summarize((await space.content(id)) as unknown as StoredContent).links;
    expect(await links(copy)).toEqual([inside!.id, other]);
    expect(await links(inside!.id)).toEqual([copy]);
    expect(await links(child)).toEqual([top]);
    commands.undo();
    expect(space.children(null).map((p) => p.title)).toEqual(["Üst", "Başka"]);
  });
});

describe("kayıt", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("yazılanı bekledikten sonra bir kez çevirip kaydeder", async () => {
    const written: Op[] = [];
    const space = new Workspace(
      { pages: [], settings: {} },
      { apply: async (ops) => void written.push(...ops), content: async () => null },
    );
    space.putPages([{ id: "p", set: { title: "Sayfa" } }]);
    await space.saver.flush();
    written.length = 0;
    const documents = new Documents(space, "tr");
    const editor = await documents.open("p");
    editor.insertBlocks([{ type: "paragraph", content: "bir" }], editor.document[0]!, "before");
    editor.insertBlocks([{ type: "paragraph", content: "iki" }], editor.document[0]!, "after");
    expect(written).toEqual([]);
    expect(space.saver.status.state).toBe("pending");
    await vi.advanceTimersByTimeAsync(500);
    expect(written).toMatchObject([{ op: "content", id: "p", text: "bir\niki" }, { op: "put", table: "settings", id: "activity" }]);
    expect(space.saver.status.state).toBe("saved");
    expect(await documents.open("p")).toBe(editor);
  });

  it("silinen sayfanın bekleyen yazısı kaydedilmez", async () => {
    const written: Op[] = [];
    const space = new Workspace(
      { pages: [], settings: {} },
      { apply: async (ops) => void written.push(...ops), content: async () => null },
    );
    space.putPages([{ id: "p", set: {} }]);
    space.touchContent("p", () => ({ v: 1, blocks: [] }));
    space.erasePages(["p"]);
    space.touchContent("p", () => ({ v: 1, blocks: [] }));
    await space.saver.flush();
    expect(written.some((op) => op.op === "content")).toBe(false);
  });
});
