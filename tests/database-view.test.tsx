import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeMachine, fakeNotices } from "./notices";
import { Commands } from "../src/commands";
import { moveTo } from "../src/database/Calendar";
import { everyMonth, measureOf, ticks } from "../src/database/ChartView";
import { starter } from "../src/database/DatabaseView";
import { readFields, readViews } from "../src/database/model";
import { stretch } from "../src/database/Timeline";
import { toMarkdown } from "../src/export/markdown";
import tr from "../src/i18n/tr.json";
import { Shell } from "../src/shell/Shell";
import { listedPages } from "../src/shell/NoteList";
import type { system } from "../src/shell/system";
import { dropTarget, pageTrail, shownInTree, visibleNodes } from "../src/shell/tree";
import { Workspace } from "../src/store/workspace";

const t = ((key: keyof typeof tr) => tr[key]) as Parameters<typeof starter>[0];

function setUp() {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const id = commands.createDatabase({ title: "İşler", ...starter(t) });
  const [status, date, tags] = readFields(space.page(id)!.fields);
  const [todo, , done] = status!.options!;
  return { space, commands, id, status: status!, date: date!, tags: tags!, todo: todo!, done: done! };
}

describe("ağaç ve dışa aktarma", () => {
  it("satırlar ağaçta görünmez, sayfa veritabanının içine bırakılmaz", () => {
    const { space, commands, id } = setUp();
    const row = commands.addRow(id, { title: "Satır" });
    const under = commands.createPage({ parent: row, title: "Alt" });
    const page = commands.createPage({ title: "Sayfa" });
    const nodes = visibleNodes(space, new Set([id, row]));
    expect(nodes.map(({ page }) => page.title)).toEqual(["İşler", "Sayfa"]);
    expect(dropTarget(space, page, nodes[0]!, "inside")).toEqual({ parent: null, index: 1 });
    expect([shownInTree(space, under), shownInTree(space, page)]).toEqual([id, page]);
  });

  it("düz listede satırlar yoktur, son düzenlenen üsttedir, ayrı duran sabitlenenler yinelenmez", () => {
    const { space, commands, id } = setUp();
    commands.addRow(id, { title: "Satır" });
    const page = commands.createPage({ title: "Sayfa" });
    const under = commands.createPage({ parent: page, title: "Alt" });
    const when = { [id]: 1, [page]: 3, [under]: 2 };
    for (const [each, edited_at] of Object.entries(when)) Object.assign(space.page(each)!, { edited_at });
    expect(listedPages(space, true).map(({ title }) => title)).toEqual(["Sayfa", "Alt", "İşler"]);
    Object.assign(space.page(page)!, { pinned: true });
    expect(listedPages(space, true).map(({ title }) => title)).toEqual(["Alt", "İşler"]);
    expect(listedPages(space, false)).toHaveLength(3);
  });

  it("üst çubuk en yakın iki üst sayfayı uzaktan yakına gösterir", () => {
    const { space, commands } = setUp();
    let parent: string | null = null;
    for (const title of ["Bir", "İki", "Üç", "Dört"]) parent = commands.createPage({ title, parent });
    expect(pageTrail(space, space.page(parent!)!).map(({ title }) => title)).toEqual(["İki", "Üç"]);
    expect(pageTrail(space, space.livePages().find(({ title }) => title === "Bir")!)).toEqual([]);
  });

  it("veritabanı Markdown tablosu olur, satır sayfası alanlarını taşır", async () => {
    const { space, commands, id, status, date, done } = setUp();
    commands.addRow(id, { title: "A|B", values: { [status.id]: done.id, [date.id]: { start: "2026-12-25" } } });
    const { texts } = await toMarkdown(space, space.livePages(), { untitled: "Adsız", files: "Ekler", name: "Ad", language: "tr" });
    expect(texts[0]!.text).toContain("| Ad | Durum | Tarih | Etiketler |\n| --- | --- | --- | --- |\n| [A\\|B](");
    expect(texts[0]!.text).toContain("| Bitti | 2026-12-25 |   |");
    expect(texts[1]!.text).toContain("- **Durum:** Bitti\n- **Tarih:** 2026-12-25");
  });

  it("takvimde taşınan işin saati ve süresi değişmez", () => {
    expect(moveTo({ start: "2026-12-30T09:00", end: "2027-01-02T10:00" }, "2026-12-28")).toEqual({
      start: "2026-12-28T09:00",
      end: "2026-12-31T10:00",
    });
  });
});

describe("zaman çizelgesi ve grafik", () => {
  it("iş kayar, uçlarından uzar; uçlar birbirini geçmez", () => {
    const work = { start: "2026-12-30T09:00", end: "2027-01-02T10:00" };
    expect(stretch(work, "move", 2)).toEqual({ start: "2027-01-01T09:00", end: "2027-01-04T10:00" });
    expect(stretch(work, "end", -1)).toEqual({ start: "2026-12-30T09:00", end: "2027-01-01T10:00" });
    expect(stretch({ start: "2026-12-30" }, "end", 2)).toEqual({ start: "2026-12-30", end: "2027-01-01" });
    expect(stretch({ start: "2026-12-30" }, "start", -1)).toEqual({ start: "2026-12-29", end: "2026-12-30" });
    expect(stretch({ start: "2026-12-30", end: "2027-01-02" }, "end", -9).start).toBe("2026-12-30");
    expect(stretch({ start: "2026-12-30", end: "2027-01-02" }, "start", 9).start).toBe("2027-01-02");
  });

  it("eksen sayıları yuvarlaktır ve değerleri kapsar", () => {
    expect(ticks(0, 38)).toEqual([0, 10, 20, 30, 40]);
    expect(ticks(-3, 7)).toEqual([-5, 0, 5, 10]);
    expect(ticks(0, 0)).toEqual([0, 1]);
    expect(measureOf([], "average", { id: "n", name: "", type: "number" })).toBe(0);
  });
});

it("zaman çizgisinde boş aylar sıfırdır, tarihsizler çizilmez", () => {
  const part = (key: string, value: number) => ({ key, name: key, value });
  const parts = [part("2026-11", 2), part("2027-01", 3), part("", 9)];
  expect(everyMonth(parts, true, "tr").map(({ key, value }) => [key, value])).toEqual([["2026-11", 2], ["2026-12", 0], ["2027-01", 3]]);
  expect(everyMonth(parts, false, "tr")).toHaveLength(2);
});

describe("ekranda", () => {
  let root: Root;
  let box: HTMLElement;
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.open = false;
    };
    Element.prototype.scrollIntoView ??= () => {};
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });
  const fake = {
    keymap: async () => ({}),
    onMenu: async () => () => {},
    onCloseRequested: async () => () => {},
    setMenu: async () => {},
    ...fakeMachine(),
    setZoom: async () => {},
    notices: fakeNotices(),
    quickKey: async () => {},
    emit: async () => {},
    listen: async () => () => {},
  } as unknown as typeof system;
  const $ = <T extends HTMLElement>(selector: string) => document.body.querySelector<T>(selector);
  const $$ = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
  const click = (element: Element | null | undefined) => {
    if (!element) throw new Error("Öğe yok");
    return act(async () => void element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  };
  const key = (name: string, init: KeyboardEventInit = {}) =>
    act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })));
  const write = (text: string) =>
    act(async () => {
      const field = document.activeElement as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const byText = (selector: string, text: string) => $$(selector).find((element) => element.textContent === text);
  const cell = (row: string, col: string) => $(`[data-row="${row}"] [data-col="${col}"]`);

  async function open(titles: string[] = []) {
    const all = setUp();
    const rows = titles.map((title) => all.commands.addRow(all.id, { title }));
    await act(async () => root.render(<Shell language="tr" space={all.space} commands={all.commands} system={fake} />));
    await click($(`[role=treeitem][data-id="${all.id}"]`));
    return { ...all, rows, title: (at: number) => all.space.children(all.id)[at]?.title };
  }

  it("Yeni ile satır eklenir, adı yerinde yazılır, Enter alta geçer", async () => {
    const { title } = await open(["Bir"]);
    await click(byText(".database-tools button", "Yeni"));
    expect(document.activeElement?.className).toBe("cell-input");
    await write("İki");
    await key("Enter");
    expect([title(0), title(1)]).toEqual(["Bir", "İki"]);
    await key("ArrowUp");
    await key("X");
    expect((document.activeElement as HTMLInputElement).value).toBe("X");
    await key("Escape");
    expect(title(0)).toBe("Bir");
  });

  it("seçenek kutusu odaklı açılır; Enter ilkini seçer, yoksa oluşturur", async () => {
    const { rows, status, tags, space, id, done } = await open(["Bir"]);
    await click(cell(rows[0]!, status.id));
    expect(document.activeElement?.getAttribute("role")).toBe("combobox");
    await write("bit");
    await key("Enter");
    expect(space.page(rows[0]!)!.props).toEqual({ [status.id]: done.id });
    expect($("dialog")).toBeNull();
    await click(cell(rows[0]!, tags.id));
    await write("ev");
    await key("Enter");
    await write("iş");
    await key("Enter");
    const options = readFields(space.page(id)!.fields).find((field) => field.id === tags.id)!.options!;
    expect(options.map(({ name }) => name)).toEqual(["ev", "iş"]);
    expect(options[0]!.color).not.toBe(options[1]!.color);
    expect(space.page(rows[0]!)!.props).toMatchObject({ [tags.id]: options.map((option) => option.id) });
    expect(space.children(id)).toHaveLength(1);
  });

  it("istenirse yandaki ayrıntı seçilen satırı izler", async () => {
    const { space } = await open(["Bir", "İki"]);
    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 200))));
    await act(async () => $('[data-row] [data-col="title"]')!.focus());
    await key("ArrowDown");
    await settle();
    expect($(".peek")).toBeNull();
    await act(async () => space.putSetting("rowsOpen", "follow"));
    await settle();
    expect($<HTMLTextAreaElement>(".peek textarea")!.value).toBe("İki");
    await key("ArrowUp");
    await settle();
    expect($<HTMLTextAreaElement>(".peek textarea")!.value).toBe("Bir");
    expect(document.activeElement!.closest(".table-row")).not.toBeNull();
    await key("Escape");
    expect($(".peek")).toBeNull();
  });

  it("satır yanda açılır, Esc kapatır, büyütünce veritabanına dönülebilir", async () => {
    const { rows } = await open(["Bir"]);
    await click($(".row-open"));
    expect($<HTMLTextAreaElement>(".peek textarea")!.value).toBe("Bir");
    await key("Escape");
    expect($(".peek")).toBeNull();
    await click($(".row-open"));
    await click($(".peek [aria-label='Tam sayfa aç']"));
    expect($(".peek")).toBeNull();
    expect($<HTMLTextAreaElement>(".page-title")!.value).toBe("Bir");
    expect($$(".row-field")).toHaveLength(3);
    await click($(".trail button"));
    expect($(`[data-row="${rows[0]}"]`)).not.toBeNull();
  });

  it("görünümler: sekmeler, boş durumlar, ekleme ve silme", async () => {
    const { space, id, commands, status } = await open(["Bir", "İki"]);
    const views = () => readViews(space.page(id)!.views);
    await click(byText("[role=tab]", "Pano"));
    expect($$(".board-column")).toHaveLength(4);
    await act(async () => void commands.setFields(id, (all) => all.filter((field) => field.id !== status.id && field.type !== "multi")));
    expect($(".database-empty")!.textContent).toContain("Pano için");
    await click(byText(".database-empty button", "Durum alanı ekle"));
    expect($$(".card")).toHaveLength(2);
    await click(byText("[role=tab]", "Takvim"));
    expect($$(".calendar-days section").length % 7).toBe(0);
    await click($("[aria-label='Görünüm ekle']"));
    await click(byText("[role=menuitem]", "Galeri"));
    expect($$(".gallery .card")).toHaveLength(3);
    await click(byText("[role=tab]", "Galeri"));
    await click(byText("[role=menuitem]", "Görünümü sil"));
    expect(views().map(({ type }) => type)).toEqual(["table", "board", "calendar"]);
    expect($("[role=tab][aria-selected=true]")!.textContent).toBe("Tablo");
  });

  it("arama ve süzgeçte sonuç yoksa yazı çıkar, temizlenir", async () => {
    await open(["Bir", "İki"]);
    await click($("[aria-label='Bu görünümde ara']"));
    await write("zzz");
    expect($(".database-empty")!.textContent).toContain("uyan satır yok");
    await click(byText("button", "Süzgeci ve aramayı temizle"));
    expect($$(".table-row")).toHaveLength(2);
    await click($("[data-tool=filter]"));
    await click(byText("dialog button", "Süzgeç ekle"));
    await act(async () => $("dialog .field")!.focus());
    await write("iki");
    expect($$(".table-row")).toHaveLength(1);
    expect($(".filter-tags")!.textContent).toBe("Ad içerir “iki”");
  });

  it("kilitli veritabanında düzenleme yok", async () => {
    const { rows, commands, id, status } = await open(["Bir"]);
    await act(async () => commands.setLocked(id, true));
    expect($(".add-row")).toBeNull();
    await click(cell(rows[0]!, status.id));
    expect($("dialog")).toBeNull();
    await click(cell(rows[0]!, "title"));
    expect($(".peek")).not.toBeNull();
    expect($(".peek .row-field-value[role]")).toBeNull();
  });

  it("form doldurulup gönderilince satır eklenir", async () => {
    const { space, commands, id } = await open();
    await act(async () => {
      commands.addField(id, { id: "n", name: "Saat", type: "number" });
      commands.setFields(id, (all) => all);
    });
    await click($("[aria-label='Görünüm ekle']"));
    await click(byText("[role=menuitem]", "Form"));
    const [title, hours] = $$(".form-card input") as HTMLInputElement[];
    await act(async () => title!.focus());
    await write("Formdan");
    await act(async () => hours!.focus());
    await write("2,5");
    await click(byText(".form-card button", "Gönder"));
    expect($(".form-sent")).not.toBeNull();
    const row = space.children(id)[0]!;
    expect([row.title, (row.props as Record<string, unknown>).n]).toEqual(["Formdan", 2.5]);
  });

  it("formül alanı eklenir; yanlış formül kaydedilmez, doğrusu hesaplanır", async () => {
    const { space, id } = await open(["Bir"]);
    await click($("[aria-label='Alan ekle']"));
    await click(byText("[role=menuitem]", "Formül"));
    const area = $("dialog textarea") as HTMLTextAreaElement;
    const type = (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, text);
        area.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("2 * (");
    expect((byText("dialog button", "Kaydet") as HTMLButtonElement).disabled).toBe(true);
    await type("2 * 21");
    expect($("dialog [role=status]")!.textContent).toContain("42");
    await click(byText("dialog button", "Kaydet"));
    expect(readFields(space.page(id)!.fields).at(-1)).toMatchObject({ type: "formula", formula: "2 * 21" });
    expect($$(".table-row")[0]!.textContent).toContain("42");
  });
});
