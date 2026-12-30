import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { placeCaret } from "../src/editor/AddButton";
import { createEditor, Documents } from "../src/editor/documents";
import { EditorSurface } from "../src/editor/EditorSurface";
import { type EditorBlock, fromStored, type StoredContent, toStored } from "../src/editor/format";
import type { EditorHost } from "../src/editor/host";
import type { Editor } from "../src/editor/schema";
import { LanguageContext } from "../src/i18n";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const text = (id: string, value: string) => ({ id, type: "text", content: value ? [{ text: value }] : [] });
const page = (...blocks: StoredContent["blocks"]): StoredContent => ({ v: 1, blocks });

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollIntoView = () => {};
  // jsdom kutuları çizmez.
  const rect = { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getBoundingClientRect = Element.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  box = document.body.appendChild(document.createElement("div"));
  box.className = "paper-scroll";
  box.innerHTML = '<span class="add-place"></span><div></div>';
  root = createRoot(box.lastElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

async function show(content: StoredContent, { editable = true, inside = false, brief = false } = {}) {
  const editor = createEditor(fromStored(content as unknown as Json), "tr", () => {});
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const host = {
    language: "tr", subscribe: () => () => {}, page: () => undefined, linkable: () => [{ id: "kamp", title: "Kamp listesi", icon: null }],
    createPage: vi.fn(() => "yeni"), openNew: vi.fn(), openPage: vi.fn(), notify: vi.fn(), copy: vi.fn(), documents: new Documents(space, "tr"), notes: {}, spellcheck: true, brief,
  } as unknown as Omit<EditorHost, "edit" | "inside">;
  await act(async () => root.render(<LanguageContext value="tr"><EditorSurface editor={editor} pageId="p" editable={editable} inside={inside} host={host} /></LanguageContext>));
  return editor;
}
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
const kinds = (editor: Editor) => toStored(editor.document as EditorBlock[]).blocks.map(({ type, content }) => [type, (content as { text?: string; page?: string }[] | undefined)?.map((each) => each.text ?? each.page).join("") ?? ""]);
const press = (target: Element, key: string, more: KeyboardEventInit = {}) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    target.dispatchEvent(event);
  });
const button = () => box.querySelector<HTMLElement>(".add-button");
const input = () => document.querySelector<HTMLInputElement>("dialog[open] input")!;
const search = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
const type = (editor: Editor, value: string) =>
  act(async () => {
    for (const char of value) {
      const view = editor.prosemirrorView!;
      const { from, to } = view.state.selection;
      const make = () => view.state.tr.insertText(char, from, to);
      if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, char, make))) view.dispatch(make());
    }
  });

describe("öneri listesinde Tab", () => {
  const open = async (query: string) => {
    const editor = await show(page(text("a", "bir"), text("b", "")));
    editor.focus();
    editor.setTextCursorPosition("b", "end");
    await type(editor, query);
    await settle();
    return editor;
  };

  it("seçileni ekler, satırı içeri almaz", async () => {
    const editor = await open("/yapıl");
    expect(document.querySelectorAll(".suggest [role=option]").length).toBeGreaterThan(0);
    await press(editor.domElement!, "Tab");
    expect(kinds(editor)).toEqual([["text", "bir"], ["todo", ""]]);
  });

  it("[[ ve @ listelerinde de çalışır", async () => {
    const editor = await open("[[kamp");
    await press(editor.domElement!, "Tab");
    expect(kinds(editor)[1]![1]).toContain("kamp");
    expect(JSON.stringify(toStored(editor.document as EditorBlock[]))).toContain('"page":"kamp"');
    await type(editor, "@yar");
    await settle();
    await press(editor.domElement!, "Tab");
    expect(JSON.stringify(toStored(editor.document as EditorBlock[]))).toContain('"date":');
  });

  it("e-posta yazarken @ listesinden seçmez; Enter eskisi gibi seçer", async () => {
    const editor = await open("a@b");
    expect(document.querySelectorAll(".suggest [role=option]").length).toBeGreaterThan(0);
    await press(editor.domElement!, "Tab");
    expect(JSON.stringify(toStored(editor.document as EditorBlock[]))).toContain("a@b");
    const other = await open("a@b");
    await press(other.domElement!, "Enter");
    expect(JSON.stringify(toStored(other.document as EditorBlock[]))).toContain('"date":');
  });

  it("liste boşken, Shift ile ve harf birleştirilirken seçmez", async () => {
    const editor = await open("/yapıl");
    for (const more of [{ shiftKey: true }, { isComposing: true }, { keyCode: 229 }] as KeyboardEventInit[]) {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: false, cancelable: true, ...more });
      await act(async () => void editor.domElement!.dispatchEvent(event));
      expect(kinds(editor).some(([kind]) => kind === "todo")).toBe(false);
    }
    const empty = await open("/qzx");
    await press(empty.domElement!, "Tab");
    // Editörün kendi Tab'ı: satır, üstündekinin altına girer.
    expect(toStored(empty.document as EditorBlock[]).blocks[0]!.children?.[0]?.content).toEqual([{ text: "/qzx" }]);
  });
});

describe("Ekle düğmesi", () => {
  it("yalnız yazılabilen sayfada, bir kez durur", async () => {
    await show(page(text("a", "bir")), { editable: false });
    expect(button()).toBeNull();
    await show(page(text("a", "bir")), { inside: true });
    expect(button()).toBeNull();
    await show(page(text("a", "bir")));
    expect(box.querySelectorAll(".add-button")).toHaveLength(1);
  });

  it("vazgeçilince sayfa hiç değişmez", async () => {
    const editor = await show(page(text("a", "bir"), text("b", "")));
    const before = editor.document;
    const changed = vi.fn();
    editor.onChange(changed);
    await act(async () => button()!.click());
    await search("bağlantı");
    await press(input(), "Enter");
    // Sayfa bağlantısı da kutunun içinde seçilir.
    expect(document.querySelector("dialog[open]")?.getAttribute("aria-label")).toBe("Sayfaya bağlantı");
    await act(async () => void document.querySelector("dialog")!.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(changed).not.toHaveBeenCalled();
    expect(editor.document).toEqual(before);
  });

  it("imleç yoksa sona, varsa imlecin satırına ya da altına ekler", async () => {
    const editor = await show(page(text("a", "bir"), text("b", "iki")));
    const add = async (query: string) => {
      await act(async () => button()!.click());
      await search(query);
      await press(input(), "Enter");
      await settle();
    };
    await add("başlık 1");
    expect(kinds(editor)).toEqual([["text", "bir"], ["text", "iki"], ["heading", ""]]);
    await act(async () => editor.focus());
    editor.setTextCursorPosition("a", "end");
    await add("yapılacak");
    expect(kinds(editor).slice(0, 3)).toEqual([["text", "bir"], ["todo", ""], ["text", "iki"]]);
    // İmleç şimdi boş satırda; yeni satır açılmaz, o satır dönüşür.
    await add("alıntı");
    expect(kinds(editor).slice(0, 3)).toEqual([["text", "bir"], ["quote", ""], ["text", "iki"]]);
  });

  it.each([
    ["kod", "kod"],
    ["çizgi", "kod"],
    ["kod", "yazı"],
    ["kod", "tablo"],
  ])("bağlantı yeni satıra yazılır, alttaki blok bozulmaz: %s + %s", async (above, below) => {
    const code = (id: string, value: string) => ({ id, type: "code", props: { language: "rust" }, content: [{ text: value }] });
    const first = above === "kod" ? code("a", "ilk") : { id: "a", type: "divider" };
    const cell = (value: string) => ({ content: [{ text: value }] });
    const second = { kod: code("b", "ikinci"), yazı: text("b", "alttaki"), tablo: { id: "b", type: "table", table: { columns: [null, null], rows: [[cell("x"), cell("y")]] } } }[below]!;
    const editor = await show(page(first, second) as StoredContent);
    const now = () => toStored(editor.document as EditorBlock[]).blocks;
    const before = now();
    await act(async () => editor.focus());
    editor.setTextCursorPosition("a", "end");
    await act(async () => button()!.click());
    await search("sayfaya bağlantı");
    await press(input(), "Enter");
    await search("kamp");
    await press(input(), "Enter");
    await settle();
    expect(now()[0]).toEqual(before[0]);
    expect(now()[1]).toMatchObject({ type: "text", content: [{ page: "kamp" }, { text: " " }] });
    expect(now()[2]).toEqual(before[1]);
    await act(async () => void editor.undo());
    expect(now()).toEqual(before);
  });

  it("seçili yazıyı silmez, sonuna geçer; başka bir alandaysa onu taşıyan bloğun altına yazar", async () => {
    const editor = await show(page(text("a", "korunan"), { id: "d", type: "divider" }, text("b", "son")));
    editor.setSelection("a", "b");
    placeCaret(editor, "text");
    expect(editor.prosemirrorState.selection.empty).toBe(true);
    expect(editor.getTextCursorPosition().block.id).toBe("b");
    placeCaret(editor, { block: "d" });
    expect(editor.getTextCursorPosition().block.id).toBe("d");
    placeCaret(editor, { block: "silinmiş" });
    expect(editor.getTextCursorPosition().block.id).toBe("b");
    placeCaret(editor, undefined);
    expect(editor.getTextCursorPosition().block.id).toBe("b");
  });
});

it("işaretsiz yapılacakta görünmez bir üst çizgi bile bulunmaz", () => {
  const css = readFileSync("src/editor/editor.css", "utf8");
  // Chrome, yazım hatası saydığı sözcükte saydam çizgiyi de çiziyor.
  expect(css).not.toMatch(/line-through\s+transparent/);
});

describe("yalnız not isteyende", () => {
  const rows = (at = "") => [...document.querySelectorAll(`${at} [role=option]`)].map((each) => each.querySelector(".menu-label")!.textContent);
  it("Ekle kısa açılır, yazınca hepsinde arar, Hepsini göster kalanı getirir", async () => {
    await show(page(text("a", "Bir")), { brief: true });
    await act(async () => button()!.click());
    expect(rows()).toHaveLength(18);
    const left = Number(/\d+/.exec(rows().at(-1)!)![0]);
    await search("verit");
    expect(rows()).toHaveLength(3);
    await search("");
    await press(input(), "ArrowUp");
    await press(input(), "Enter");
    expect(rows()).toHaveLength(17 + left);
    expect(rows()).not.toContain("Hepsini göster");
  });
  it("/ kısa açılır; Hepsini göster yazıda iz bırakmaz", async () => {
    const editor = await show(page(text("a", "")), { brief: true });
    editor.setTextCursorPosition("a", "end");
    await type(editor, "/");
    await settle();
    expect(rows()).toHaveLength(18);
    await act(async () => [...document.querySelectorAll<HTMLElement>("[role=option]")].at(-1)!.click());
    await settle();
    expect(rows().length).toBeGreaterThan(30);
    await type(editor, "alıntı");
    await settle();
    expect(rows()).toEqual(["Alıntı"]);
    await act(async () => document.querySelector<HTMLElement>("[role=option]")!.click());
    expect(kinds(editor)[0]).toEqual(["quote", ""]);
  });
  it("öbürlerinde liste baştan uzundur", async () => {
    await show(page(text("a", "Bir")));
    await act(async () => button()!.click());
    expect(rows().length).toBeGreaterThan(30);
    expect(rows().some((each) => each!.startsWith("Hepsini göster"))).toBe(false);
  });
});
