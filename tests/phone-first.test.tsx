import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Parmakla kullanım modül yüklenirken okunur.
vi.hoisted(() => {
  globalThis.matchMedia = ((query: string) => Object.assign(new EventTarget(), { matches: query === "(pointer: coarse)" })) as unknown as typeof matchMedia;
});
vi.mock("../src/shell/abilities", async (real) => {
  const { abilities, ...rest } = await real<{ abilities: object }>();
  return { ...rest, abilities: { ...abilities, phone: true, notices: false } };
});
const { Commands } = await import("../src/commands");
const { starter } = await import("../src/database/DatabaseView");
const { ValuePopover } = await import("../src/database/cells");
const { DatabaseContext } = await import("../src/database/host");
const { readFields, readViews } = await import("../src/database/model");
const { TableView } = await import("../src/database/Table");
const { default: tr } = await import("../src/i18n/tr.json");
const { LanguageContext } = await import("../src/i18n");
const { buildSample } = await import("../src/samples/build");
const { ABOUT, Contact, CONTACT_LINK } = await import("../src/settings/Contact");
const { Workspace } = await import("../src/store/workspace");
const { buildStart } = await import("../src/welcome/startPage");

const t = ((key: keyof typeof tr) => tr[key]) as Parameters<typeof starter>[0];

describe("ilk sayfa", () => {
  const text = (turkish: boolean, touch: boolean) => JSON.stringify(buildStart(turkish, "⌘K", touch).pages);
  it("telefonda tuş ve tutamak anlatılmaz, alttaki çubuk anlatılır", () => {
    expect(text(true, true)).not.toMatch(/⌘K|tutamağı|tuşuna|üstünde çıkan/);
    expect(text(true, true)).toContain("altta çıkan çubukta");
    expect(text(false, true)).not.toMatch(/⌘K|handle|Press \*\*\/|above it/);
  });
  it("bilgisayarda eskisi gibidir", () => {
    expect(text(true, false)).toContain("⌘K");
    expect(text(true, false)).toContain("tutamağı");
  });
  it("örnek tahta telefonda klavye istemez", () => {
    const board = (touch: boolean) => JSON.stringify(buildSample("board", { turkish: true, t, sheetName: "Tablo", touch }));
    expect(board(true)).not.toContain("Tab'a bas");
    expect(board(false)).toContain("Tab'a bas");
  });
});

describe("ekranda", () => {
  let box: HTMLElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
    Element.prototype.scrollIntoView = vi.fn();
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    root = createRoot(document.body.appendChild((box = document.createElement("div"))));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    vi.unstubAllGlobals();
  });
  const setUp = () => {
    const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
    const commands = new Commands(space);
    const id = commands.createDatabase({ title: "İşler", ...starter(t) });
    const row = commands.addRow(id, { title: "Berber" });
    const host = { space, commands, language: "tr", peek: vi.fn(), toCalendar: vi.fn(), notify: vi.fn() };
    const date = readFields(space.page(id)!.fields).find(({ type }) => type === "date")!;
    const show = (element: ReactElement) =>
      act(async () => root.render(<LanguageContext value="tr"><DatabaseContext value={host as never}>{element}</DatabaseContext></LanguageContext>));
    return { space, commands, id, row, host, date, show };
  };
  const button = (label: string) => [...document.querySelectorAll("button")].find((each) => each.textContent!.trim() === label)!;

  it("parmakla dokunulan ad satırı açar, düzenlemeye girmez; klavyeyle ad yine düzenlenir", async () => {
    const { space, id, row, host, show } = setUp();
    const database = space.page(id)!;
    const fields = readFields(database.fields);
    await show(<TableView database={database} view={readViews(database.views)[0]!} fields={fields} shown={fields} rows={[space.page(row)!]} editable onAdd={() => ""} onFilter={() => {}} />);
    const cell = box.querySelector<HTMLElement>(".cell-title")!;
    await act(async () => cell.querySelector<HTMLElement>(".written")!.click());
    expect(host.peek).toHaveBeenCalledWith(row);
    expect(cell.querySelector("input")).toBeNull();
    await act(async () => void box.querySelector(".cell-title")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(box.querySelector(".cell-title input")).not.toBeNull();
  });

  it("tarih kutusu: hatırlatma seçilince kapalıyken haber gelmediği yazar, takvime ekleme satırı verir", async () => {
    const { space, commands, row, host, date, show } = setUp();
    const popover = () => <ValuePopover row={space.page(row)!} field={date} anchor={{ x: 0, y: 0 }} onClose={() => {}} />;
    await show(popover());
    expect(button("Takvime ekle")).toBeUndefined();
    commands.setValue(row, date.id, { start: "2026-12-28T20:00" });
    await show(popover());
    expect(document.body.textContent).not.toContain("Yalnız Mindfern açıkken");
    commands.setValue(row, date.id, { start: "2026-12-28T20:00", remind: 10 });
    await show(popover());
    expect(document.body.textContent).toContain("Yalnız Mindfern açıkken");
    await act(async () => button("Takvime ekle").click());
    expect(host.toCalendar).toHaveBeenCalledWith(row, date.id);
  });

  it("Bize yaz: iletiye yalnız sürüm ve platform girer ve bu ekranda yazar", async () => {
    const copied = vi.fn(async (_: string) => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: copied } });
    const write = vi.fn();
    const { show } = setUp();
    await show(<Contact onWrite={write} onClose={() => {}} />);
    expect(ABOUT).toMatch(/^Mindfern \d+\.\d+\.\d+ \((web|Mac|Windows)\)$/);
    expect(document.body.textContent).toContain(ABOUT);
    await act(async () => button("Adresi kopyala").click());
    expect(copied).toHaveBeenCalledWith("info@mindfern.app");
    expect(document.body.textContent).toContain("Adres kopyalandı.");
    await act(async () => button("E-posta yaz").click());
    expect(write).toHaveBeenCalledWith(CONTACT_LINK);
    const { pathname, searchParams } = new URL(CONTACT_LINK);
    expect([pathname, searchParams.get("subject"), searchParams.get("body")!.trim()]).toEqual(["info@mindfern.app", ABOUT, ABOUT]);
  });
});
