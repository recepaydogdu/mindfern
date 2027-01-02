import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedOf } from "../server/src/spaces";
import { US_KEYMAP } from "../src/actions/keys";
import { ANNOUNCEMENTS } from "../src/announcements/list";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { hasStarters } from "../src/samples/starter";
import { abilities } from "../src/shell/abilities";
import { Shell } from "../src/shell/Shell";
import type { system } from "../src/shell/system";
import { readKind } from "../src/spaces/own";
import { Spaces, UNFILLED } from "../src/spaces/spaces";
import { Books } from "../src/sheet/book";
import { backend, links } from "../src/store/backend";
import { syncRound } from "../src/store/round";
import type { Json, Op, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { fakeMachine, fakeNotices } from "./notices";

vi.mock("../src/shell/abilities", async (real) => {
  const { abilities, ...rest } = await real<{ abilities: object }>();
  return { ...rest, abilities: { ...abilities } };
});
vi.mock("../src/store/round", async (real) => ({ syncRound: vi.fn((await real<typeof import("../src/store/round")>()).syncRound) }));

/* İlk açılıştaki tek ekran, "Yeni alan" penceresi, örnekleri temizleme ve bir kezlik bilgi; hepsi gerçek kabukta. */

let box: HTMLDivElement;
let root: Root;
let space: Workspace;
let spaces: Spaces | undefined;
let batches: Op[][];
let store: Map<string, Json>;
let refuse: boolean;
const menu: { run?: (id: string) => void } = {};
const fake = { ...fakeMachine(), keymap: async () => US_KEYMAP, setMenu: async () => {}, onMenu: async (run: (id: string) => void) => ((menu.run = run), () => {}), onCloseRequested: async () => () => {}, showWindow: async () => {}, setZoom: async () => {}, notices: fakeNotices(), quickKey: async () => {}, emit: async () => {}, listen: async () => () => {} };

const listed = (id: string, name = "", first = false) => ({ id, name, icon: null, first });
function fakeIo(list = [listed("ilk", "", true)]) {
  const now = { open: "ilk", list, deleted: [] as never[] };
  const io = {
    list: vi.fn(async () => ({ ...now, list: [...now.list] })),
    add: vi.fn(async (id: string, name: string, icon: Json) => {
      now.list = [...now.list, { ...listed(id, name), icon: icon as null }];
      return { ...now, list: [...now.list] };
    }),
    change: vi.fn(async (id: string, change: { name?: string }) => {
      now.list = now.list.map((each) => (each.id === id ? { ...each, ...change } : each));
      return { ...now, list: [...now.list] };
    }),
    look: vi.fn(async (id: string) => ({ space: id, pages: [], settings: {}, tasks: [] })),
    apply: vi.fn(async (_id: string, _ops: Op[]) => {}),
    open: vi.fn(async (id: string) => ({ ...now, open: id })),
    delete: vi.fn(),
    restore: vi.fn(),
    erase: vi.fn(),
  };
  return { io, state: () => ({ ...now, list: [...now.list] }) };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
  // Bağlantılar ve kenar notları Rust çekirdeğinden okunur; burada yoktur.
  vi.spyOn(backend, "graph").mockResolvedValue([]);
  vi.spyOn(backend, "notes").mockResolvedValue([]);
  vi.spyOn(links!, "watch").mockImplementation((run) => (queueMicrotask(() => run([])), () => {}));
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  localStorage.clear();
  sessionStorage.clear();
  spaces = undefined;
  refuse = false;
  Object.assign(abilities, { address: false, announcements: false });
  vi.mocked(syncRound).mockClear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function open(settings: Record<string, Json> = {}, pages: Page[] = []) {
  batches = [];
  store = new Map();
  space = new Workspace(
    { pages, settings },
    {
      apply: async (ops) => {
        if (refuse) throw { kind: "full", message: "disk dolu" };
        batches.push(structuredClone(ops));
        for (const op of ops) if (op.op === "content") store.set(op.id, op.content);
      },
      content: async (id) => store.get(id) ?? null,
    },
  );
  await act(async () => root.render(<Shell language="tr" space={space} commands={new Commands(space)} spaces={spaces} system={fake as unknown as typeof system} />));
  await settle();
}
const settle = (ms = 30) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const press = (each: Element | null | undefined) => act(async () => (each as HTMLElement).click());
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].findLast((each) => (each.getAttribute("aria-label") ?? each.textContent)!.trim() === text);
const key = (name: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
const start = async (kind: string, role?: string) => {
  await press(find(`.pick-tabs [data-choice=${kind}]`));
  if (role) await press(find(`.pick-roles [data-choice=${role}]`));
  await press(find(".pick-go"));
  await settle();
};
const old = (id: string) => ({ id, title: "Eski", kind: "page", parent: null, position: "a0", icon: null, trashed_at: null, created_at: 1, edited_at: 1 }) as unknown as Page;

describe("ilk ekran", () => {
  it.each([
    ["work", undefined, { kind: "work" }],
    ["study", "learn", { kind: "study", role: "learn" }],
    ["study", "teach", { kind: "study", role: "teach" }],
    ["personal", undefined, { kind: "personal" }],
    ["blank", undefined, { kind: "blank" }],
  ])("%s %s: tür, işaret ve sayfalar tek kayıtta yazılır", async (kind, role, expected) => {
    await open();
    await start(kind, role);
    expect(find(".pick")).toBeNull();
    expect(readKind(space.setting("spaceKind"))).toMatchObject(expected);
    const first = batches.find((ops) => ops.some((op) => op.op === "put" && op.id === "spaceKind"))!;
    const ids = first.flatMap((op) => (op.op === "put" ? [op.id] : []));
    expect(ids).toContain("welcomed");
    for (const page of space.livePages()) expect(ids).toContain(page.id);
    expect(space.livePages().length).toBeGreaterThan(0);
    expect(find("[data-space-button], .sidebar-brand")).not.toBeNull();
  });

  it("logo çizimi ilk ekranda oynamaz; kabuk arkada basılamaz", async () => {
    await open();
    expect(find(".intro")).toBeNull();
    expect(find(".shell")!.hasAttribute("inert")).toBe(true);
    await act(async () => menu.run?.("newPage"));
    expect(space.livePages()).toHaveLength(0);
    expect(find(".pick")).not.toBeNull();
  });

  it("yalnız klavye: ok sekmeyi değiştirir, Enter başlatmaz, sonra Öğreniyorum, sonra Başla gelir", async () => {
    await open();
    find(".pick-tabs [aria-checked=true]")!.focus();
    await key("ArrowRight");
    expect(document.activeElement!.getAttribute("data-choice")).toBe("study");
    await key("Enter");
    expect(find(".pick")).not.toBeNull();
    const stops = [...document.querySelectorAll<HTMLElement>(".pick button")].filter((each) => each.tabIndex >= 0);
    const at = stops.indexOf(document.activeElement as HTMLElement);
    expect(stops.slice(at + 1, at + 3).map((each) => each.getAttribute("data-choice") ?? each.className)).toEqual(["learn", "pick-go"]);
  });

  it("iki kez basmak bir takım kurar", async () => {
    await open();
    await act(async () => {
      find(".pick-go")!.click();
      find(".pick-go")!.click();
    });
    await settle();
    expect(space.children(null).filter(({ title }) => title === space.children(null)[0]!.title)).toHaveLength(1);
  });

  const mouse = (on: Element, detail: number, at: { x: number; y: number }) =>
    act(async () => {
      for (const type of ["mousedown", "mouseup", "click"]) on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, detail, clientX: at.x, clientY: at.y }));
    });
  it.each([
    ["fare ikinci basışı sayar", 2],
    ["parmakla basışta sayılmaz", 1],
  ])("çift basışın ikincisi alttaki sayfayı açmaz, sonraki ayrı basış açar (%s)", async (_, detail) => {
    await open();
    await press(find(".pick-tabs [data-choice=personal]"));
    await mouse(find(".pick-go")!, 1, { x: 60, y: 340 });
    await settle();
    expect(find(".pick")).toBeNull();
    const row = () => find(".sidebar [role=treeitem]")!;
    const shown = () => find(".paper .page-title");
    await mouse(row(), detail, { x: 62, y: 341 });
    expect(shown()).toBeNull();
    await mouse(row(), 1, { x: 62, y: 500 });
    await settle();
    expect(shown()).not.toBeNull();
  });
  it("klavyeyle başlayınca sonraki basış beklemeden çalışır", async () => {
    await open();
    await start("personal");
    await mouse(find(".sidebar [role=treeitem]")!, 1, { x: 0, y: 0 });
    await settle();
    expect(find(".paper .page-title")).not.toBeNull();
  });

  it("kaydedilemezse ekrandakiler durur, ikinci takım yazılmaz", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await open();
    refuse = true;
    await start("work");
    const made = space.livePages().length;
    expect(made).toBeGreaterThan(0);
    refuse = false;
    await act(async () => void (await space.saver.flush()));
    expect(space.livePages()).toHaveLength(made);
    expect(batches.flat().some((op) => op.op === "put" && op.id === "spaceKind")).toBe(true);
  });

  it("başka cihazda başlandıysa kapanır, bir şey yazmaz", async () => {
    await open();
    await act(async () => space.putSetting("welcomed", true));
    await settle();
    expect(find(".pick")).toBeNull();
    expect(space.livePages()).toHaveLength(0);
    expect(space.setting("spaceKind")).toBeUndefined();
  });

  it("notu ya da yedeği olan içe aktarmaya gider; vazgeçince ilk ekrana döner", async () => {
    await open();
    await press(button("Notlarımı getir"));
    expect(find("dialog[open]")!.textContent).toContain("Obsidian");
    expect(find(".pick")).not.toBeNull();
    await press(button("Kapat"));
    expect(find("dialog[open]")).toBeNull();
    expect(find(".pick")).not.toBeNull();
    await press(button("Yedeğimi geri yükle"));
    expect(find("dialog[open]")).not.toBeNull();
  });

  it("ilk alan seçime göre adlanır; ad verilmişse değişmez", async () => {
    const { io, state } = fakeIo();
    spaces = new Spaces(state(), io as never);
    await open();
    await start("study", "teach");
    expect(io.change).toHaveBeenCalledWith("ilk", { name: "Eğitim" });
    expect(find(".space-tip")).not.toBeNull();
    // Altındaki düğmeler ipucunun boyu kadar aşağı iner; kapanınca yerlerine döner.
    const room = () => document.documentElement.style.getPropertyValue("--tip-room");
    expect(room()).toBe("0px");
    await press(button("Tamam"));
    expect(find(".space-tip")).toBeNull();
    expect(room()).toBe("");
  });
  it("adı olan alanın adına dokunulmaz", async () => {
    const { io, state } = fakeIo([listed("ilk", "Defne", true)]);
    spaces = new Spaces(state(), io as never);
    await open();
    await start("work");
    expect(io.change).not.toHaveBeenCalled();
  });
});

describe("web'de ilk ekran", () => {
  const setup = async (list?: ReturnType<typeof listed>[]) => {
    Object.assign(abilities, { address: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fakes = fakeIo(list);
    spaces = new Spaces(fakes.state(), fakes.io as never);
    await open();
    return fakes.io;
  };
  const untouched = (io: Awaited<ReturnType<typeof setup>>) => {
    expect(find(".pick")).not.toBeNull();
    expect(space.livePages()).toHaveLength(0);
    expect([space.setting("spaceKind"), space.setting("welcomed")]).toEqual([undefined, undefined]);
    expect(io.change).not.toHaveBeenCalled();
    expect(find(".pick-go")!.hasAttribute("aria-disabled")).toBe(false);
    expect(find(".pick-tabs [aria-checked=true]")!.getAttribute("data-choice")).toBe("personal");
  };
  it("sunucudaki alan doluysa hiçbir şey yazmaz", async () => {
    const io = await setup();
    io.look.mockResolvedValue({ space: "ilk", pages: [old("a")] as never[], settings: {}, tasks: [] });
    await start("personal");
    expect(io.look).toHaveBeenCalledWith("ilk");
    expect(space.livePages()).toHaveLength(0);
    expect(space.setting("spaceKind")).toBeUndefined();
  });
  it.each([
    ["offline", "İnternet yok. Bağlanınca yeniden dene."],
    ["other", "Açılamadı, hiçbir şey yazılmadı. Yeniden dene."],
  ])("sunucuya bakılamazsa (%s) söyler, yazmaz; yeniden denenince kurulur", async (kind, text) => {
    const io = await setup();
    io.look.mockRejectedValueOnce({ kind, message: "yok" });
    await start("personal");
    untouched(io);
    expect(find(".pick-start [role=alert]")!.textContent).toBe(text);
    await press(find(".pick-go"));
    await settle();
    expect(find(".pick")).toBeNull();
    expect(readKind(space.setting("spaceKind"))).toMatchObject({ kind: "personal" });
  });
  it("yanıt 8 saniyede gelmezse beklemez; geç gelen yanıt bir şey yazmaz", async () => {
    const io = await setup();
    let answer = (_: never) => {};
    io.look.mockImplementationOnce(() => new Promise((done) => (answer = done)));
    vi.useFakeTimers();
    await press(find(".pick-tabs [data-choice=personal]"));
    await press(find(".pick-go"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(7900)));
    expect(find(".pick-go")!.hasAttribute("aria-disabled")).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(200)));
    expect(find(".pick-start [role=alert]")).not.toBeNull();
    await act(async () => {
      answer({ space: "ilk", pages: [], settings: {}, tasks: [] } as never);
      await vi.advanceTimersByTimeAsync(100);
    });
    untouched(io);
  });
  it("sunucuya bakılırken öbür cihazın sayfaları gelirse ikinci takım yazılmaz", async () => {
    const io = await setup();
    io.look.mockImplementationOnce(async () => {
      space.putSetting("welcomed", true);
      return { space: "ilk", pages: [], settings: {}, tasks: [] };
    });
    await start("work");
    expect(find(".pick")).toBeNull();
    expect(space.setting("spaceKind")).toBeUndefined();
    expect(space.livePages()).toHaveLength(0);
  });
  it("kurulan takım beklemeden gönderilir; masaüstünde sunucuya bakılmaz", async () => {
    await setup();
    await start("work");
    expect(syncRound).toHaveBeenCalledWith("ilk", expect.anything(), expect.anything());
    vi.mocked(syncRound).mockClear();
    await act(async () => root.unmount());
    root = createRoot(box);
    const io = await setup();
    Object.assign(abilities, { address: false });
    io.look.mockRejectedValue({ kind: "offline" });
    await start("work");
    expect(find(".pick")).toBeNull();
    expect(io.look).not.toHaveBeenCalled();
    expect(syncRound).not.toHaveBeenCalled();
  });
  it("öbür cihazın türü kazanırsa ad da onunki olur", async () => {
    const io = await setup();
    await start("personal");
    expect(io.change).toHaveBeenLastCalledWith("ilk", { name: "Kişisel" });
    await act(async () => space.putSetting("spaceKind", { v: 1, kind: "work" }));
    await settle();
    expect(io.change).toHaveBeenLastCalledWith("ilk", { name: "İş" });
    expect(io.change).toHaveBeenCalledTimes(2);
  });
  it("ad yazılırken tür değişirse ad son türe uyar", async () => {
    const io = await setup();
    const change = io.change.getMockImplementation()!;
    let go = () => {};
    io.change.mockImplementationOnce(async (...args) => {
      await new Promise<void>((done) => (go = done));
      return change(...args);
    });
    await start("personal");
    await act(async () => space.putSetting("spaceKind", { v: 1, kind: "work" }));
    await act(async () => go());
    await settle();
    expect(io.change).toHaveBeenLastCalledWith("ilk", { name: "İş" });
  });
  it("yedek gelirken türü adından önce görünse de yedekteki ad kalır", async () => {
    Object.assign(abilities, { keeps: true });
    vi.spyOn(backend, "backups").mockResolvedValue([{ day: "2026-12-20" }] as never);
    const io = await setup();
    const change = io.change.getMockImplementation()!;
    io.change.mockImplementation(async (...args) => (await new Promise((done) => setTimeout(done, 20)), change(...args)));
    vi.spyOn(backend, "restoreDay").mockImplementation(async () => {
      // Sunucunun haberi, geri yüklemenin yanıtından önce de gelir.
      space.take({ pages: [old("a")], settings: { spaceKind: { v: 1, kind: "personal" }, welcomed: true }, comments: [], erased: { pages: [], comments: [], settings: [] }, contents: [] });
      await new Promise((done) => setTimeout(done, 50));
      return { pages: 1, missing_files: 0, space: { name: "Bahçe günlüğü", icon: null } } as never;
    });
    await press(button("Yedeğimi geri yükle"));
    await settle();
    await press(button("Geri yükle"));
    await settle();
    await press(button("Geri yükle"));
    await settle(200);
    expect(io.change.mock.calls).toEqual([["ilk", { name: "Bahçe günlüğü" }]]);
    expect(spaces!.open.name).toBe("Bahçe günlüğü");
  });
  it("kişinin sonradan verdiği ada karışmaz", async () => {
    const io = await setup();
    await start("personal");
    await act(async () => void (await spaces!.change("ilk", { name: "Defne" })));
    await act(async () => space.putSetting("spaceKind", { v: 1, kind: "work" }));
    await settle();
    expect(io.change).toHaveBeenLastCalledWith("ilk", { name: "Defne" });
  });
  it("sunucuya bakılamazken öbür cihazın kurduğu alan gelirse ilk ekrandan çıkılır", async () => {
    const io = await setup();
    io.look.mockImplementationOnce(async () => {
      space.putSetting("spaceKind", { v: 1, kind: "work" });
      space.putSetting("welcomed", true);
      throw { kind: "offline", message: "yok" };
    });
    await start("personal");
    expect(find(".pick")).toBeNull();
    expect(readKind(space.setting("spaceKind"))).toMatchObject({ kind: "work" });
    expect(space.livePages()).toHaveLength(0);
  });
  it("bağlantı 5 saniyeden geç gelse de ad konur", async () => {
    const io = await setup();
    io.change.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    vi.useFakeTimers();
    await press(find(".pick-tabs [data-choice=work]"));
    await press(find(".pick-go"));
    await act(async () => void (await vi.advanceTimersByTimeAsync(9000)));
    expect(spaces!.open.name).toBe("");
    await act(async () => {
      dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(spaces!.open.name).toBe("İş");
    expect(io.change).toHaveBeenCalledTimes(2);
  });
  it("adı konamadan sayfa yenilenmişse açılınca konur", async () => {
    const io = await setup();
    io.change.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    await start("work");
    expect(spaces!.open.name).toBe("");
    const saved = { welcomed: true, spaceKind: space.setting("spaceKind")! };
    await act(async () => root.unmount());
    root = createRoot(box);
    await open(saved, [old("a")]);
    await settle();
    expect(spaces!.open.name).toBe("İş");
  });
  it("ad yazılırken bağlantı koparsa bağlantı gelince konur", async () => {
    const io = await setup();
    io.change.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    await start("work");
    expect(find(".pick")).toBeNull();
    expect(spaces!.open.name).toBe("");
    await act(async () => void dispatchEvent(new Event("online")));
    await settle();
    expect(spaces!.open.name).toBe("İş");
    expect(io.change).toHaveBeenCalledTimes(2);
  });
});

describe("yeni alan", () => {
  const setup = async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fakes = fakeIo();
    spaces = new Spaces(fakes.state(), fakes.io as never);
    await open({ welcomed: true, look: { intro: false }, }, [old("a")]);
    await press(find("[data-space-button]"));
    await press([...document.querySelectorAll("[role^=menuitem]")].find((each) => each.textContent!.includes("Yeni alan")));
    return fakes.io;
  };
  it("dört kart vardır, sonuncusu Kendim kurarım'dır; ad seçimle dolar", async () => {
    await setup();
    const cards = [...document.querySelectorAll(".new-space-kinds [role=radio]")];
    expect(cards.map((each) => each.getAttribute("data-choice"))).toEqual(["work", "study", "personal", "blank"]);
    expect(cards.at(-1)!.textContent).toContain("Kendim kurarım");
    await press(cards[0]);
    expect(find(".new-space input")).toHaveProperty("value", "İş");
  });
  it("sayfalar yazılamazsa aynı alanda aynı sayfalarla yeniden denenir", async () => {
    const io = await setup();
    await press(find(".new-space [data-choice=study]"));
    io.apply.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    await press(find(".new-space .button-main"));
    await settle();
    expect(find(".new-space .problem")!.textContent).toContain("Yeniden dene");
    expect(find(".new-space input")).toHaveProperty("value", "Eğitim");
    await press(find(".new-space .button-main"));
    await settle();
    expect(io.add).toHaveBeenCalledTimes(1);
    const fills = io.apply.mock.calls;
    expect(fills).toHaveLength(2);
    expect(fills[1]).toEqual(fills[0]);
    expect(io.open).toHaveBeenCalledWith(io.add.mock.calls[0]![0]);
  });
  const again = async (kind: string) => {
    await press(find("[data-space-button]"));
    await press([...document.querySelectorAll("[role^=menuitem]")].find((each) => each.textContent!.includes("Yeni alan")));
    await press(find(`.new-space [data-choice=${kind}]`));
    await press(find(".new-space .button-main"));
    await settle();
  };
  it.each(["study", "personal"])("yarım kalan pencere kapanınca unutulur; sonraki (%s) yeni alandır", async (kind) => {
    const io = await setup();
    await press(find(".new-space [data-choice=study]"));
    io.apply.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    await press(find(".new-space .button-main"));
    await settle();
    await press(button("Vazgeç"));
    await again(kind);
    const [first, second] = io.add.mock.calls.map(([id]) => id);
    expect(io.add).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
    expect(io.apply.mock.calls.at(-1)![0]).toBe(second);
    expect(io.change).not.toHaveBeenCalled();
  });
  it("aynı pencerede seçim değişince önceki denemenin kimliği kullanılmaz; aynı seçimde kullanılır", async () => {
    const io = await setup();
    io.add.mockRejectedValue({ kind: "offline", message: "yok" });
    const save = async (kind: string) => {
      await press(find(`.new-space [data-choice=${kind}]`));
      await press(find(".new-space .button-main"));
      await settle();
    };
    await save("work");
    await save("work");
    await save("personal");
    const ids = io.add.mock.calls.map(([id]) => id);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });
  it("web'de 20 alan sınırı kendi sözüyle söylenir", async () => {
    const io = await setup();
    Object.assign(abilities, { address: true });
    io.add.mockRejectedValue({ kind: "full", message: "en çok 20 alan olabilir" });
    await press(find(".new-space .button-main"));
    await settle();
    expect(find(".new-space .problem")!.textContent).toContain("20 alan doldu");
  });
  it("alan açılamazsa hiçbir sayfa yazılmaz, pencere açık kalır", async () => {
    const io = await setup();
    io.add.mockRejectedValue({ kind: "full", message: "en çok 20 alan olabilir" });
    await press(find(".new-space .button-main"));
    await settle();
    expect(io.apply).not.toHaveBeenCalled();
    expect(find(".new-space .problem")).not.toBeNull();
  });
  it.each([[true, 0], [undefined, 1]])("sayfalar eklemeyle birlikte gider (filled: %s); yazmayan eski sunucuya ayrıca yazılır", async (filled, writes) => {
    const { io, state } = fakeIo();
    const all = new Spaces(state(), io as never);
    const add = io.add.getMockImplementation()!;
    io.add.mockImplementationOnce(async (...args) => ({ ...(await add(...args)), ...(filled && { filled }) }));
    const page = { op: "put", table: "pages", id: "a", set: { title: "a" } } as Op;
    await all.addFilled({ id: "yeni", name: "İş", icon: null, seen: true, choice: { kind: "work" }, ops: [page] });
    const sent = (io.add.mock.calls as unknown[][])[0]![3] as Op[];
    expect(sent.map((op) => "id" in op && op.id)).toEqual(["spaceKind", "access", "a"]);
    expect(sent[1]).toMatchObject({ set: { value: { on: true } } });
    expect(io.apply.mock.calls).toEqual(Array(writes).fill(["yeni", sent]));
    expect(all.list.map(({ id }) => id)).toEqual(["ilk", "yeni"]);
  });
  it("yanıtı kaybolan ekleme ikinci alan açmaz", async () => {
    const { io, state } = fakeIo();
    const all = new Spaces(state(), io as never);
    const add = io.add.getMockImplementation()!;
    io.add.mockImplementationOnce(async (...args) => {
      await add(...args);
      throw { kind: "offline", message: "yanıt gelmedi" };
    });
    io.apply.mockRejectedValueOnce({ kind: "offline", message: "yok" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const made = { id: "yeni", name: "İş", icon: null, seen: false, choice: { kind: "work" } as const, ops: [] };
    await expect(all.addFilled(made)).rejects.toMatchObject({ kind: UNFILLED });
    await all.addFilled(made);
    expect(io.add).toHaveBeenCalledTimes(1);
    expect(all.list).toHaveLength(2);
  });
});

describe("örnekleri temizleme", () => {
  it("satır yalnız örnek varken durur; temizlenir, geri alınır", async () => {
    await open();
    await start("work");
    const before = space.livePages().length;
    await press(find(".home-starter button"));
    await settle(80);
    await press(find(".starter-box .button-main"));
    await settle(300);
    expect(hasStarters(space)).toBe(false);
    expect(find(".home-starter")).toBeNull();
    expect(space.livePages().length).toBeLessThan(before);
    expect(document.activeElement).toBe(find(".home h1"));
    button("Geri al")!.focus();
    await press(button("Geri al"));
    await settle(300);
    expect(document.activeElement).toBe(find(".home h1"));
    expect(space.livePages()).toHaveLength(before);
    expect(find(".home-starter")).not.toBeNull();
  });

  it("temizlerken ekrandaki editöre yazılan, kaydı beklenmeden de korunur", async () => {
    const opened = vi.spyOn(Documents.prototype, "open");
    await open();
    await start("work");
    const meeting = space.livePages().find(({ title }) => title === "Pazartesi toplantısı")!;
    await press([...document.querySelectorAll("[role=treeitem]")].find((each) => each.textContent!.includes("Pazartesi toplantısı")));
    await settle(200);
    // Kabuğun ekrana koyduğu editörün kendisi.
    const documents = opened.mock.contexts.at(-1) as Documents;
    const editor = await documents.open(meeting.id);
    expect(editor.domElement?.isConnected).toBe(true);
    await press([...document.querySelectorAll(".sidebar button")].find((each) => each.textContent!.startsWith("Ana sayfa")));
    await settle();
    await press(find(".home-starter button"));
    await settle(80);
    await act(async () => {
      editor.insertBlocks([{ type: "paragraph", content: "Benim sözüm" }], editor.document[0]!, "before");
      find(".starter-box .button-main")!.click();
    });
    await settle(500);
    expect(JSON.stringify(space.inMemory(meeting.id))).toContain("Benim sözüm");
    expect(hasStarters(space)).toBe(false);
  });

  it("hesap tablosunda, daha kaydedilmemiş hücreyi temizleme görür", async () => {
    const got = vi.spyOn(Books.prototype, "get");
    await open();
    await start("blank");
    const sheet = space.livePages().find(({ kind }) => kind === "sheet")!;
    await press(find("[role=treeitem] button[aria-expanded], [role=treeitem] .tree-caret"));
    await press([...document.querySelectorAll("[role=treeitem]")].find((each) => each.textContent!.trim().startsWith(sheet.title)));
    await settle(200);
    const books = (got.mock.contexts.at(-1) ?? undefined) as Books | undefined;
    expect(books).toBeDefined();
    const settled = vi.fn();
    (await books!.get(sheet.id)).settle = settled;
    await press([...document.querySelectorAll(".sidebar button")].find((each) => each.textContent!.startsWith("Ana sayfa")));
    await settle();
    await press(find(".home-starter button"));
    await settle(80);
    await press(find(".starter-box .button-main"));
    await settle(300);
    expect(settled).toHaveBeenCalled();
  });
});

describe("bir kezlik bilgi", () => {
  const setup = async (settings: Record<string, Json> = {}, pages = [old("a")]) => {
    const { io, state } = fakeIo();
    spaces = new Spaces(state(), io as never);
    await act(async () => void (await spaces!.readClosed?.()));
    await open(settings, pages);
  };
  const plain = { welcomed: true, look: { intro: false } };
  it("bugünkü kullanıcıya çıkar, kapanınca bir daha çıkmaz, başka ayar yazmaz", async () => {
    await setup(plain);
    expect(find(".areas-note")).not.toBeNull();
    await press(find(".areas-note .button"));
    expect(find(".areas-note")).toBeNull();
    await act(async () => void (await space.saver.flush()));
    const written = batches.flat().flatMap((op) => (op.op === "put" && op.table === "settings" ? [op.id] : []));
    expect(written.filter((id) => ["spaceKind", "spaceLook", "look", "sidebarHidden", "homeHidden"].includes(id))).toEqual([]);
    // Kişinin bütün alanlarında ortak olan ayar: öbür alanda ve öbür cihazda da çıkmaz.
    expect(written).toContain("welcomed");
    const shared = sharedOf({ welcomed: space.setting("welcomed")! });
    expect(Object.keys(shared)).toEqual(["welcomed"]);
    localStorage.clear();
    await act(async () => root.unmount());
    root = createRoot(box);
    await setup({ look: { intro: false }, ...shared }, [old("b")]);
    expect(find(".areas-note")).toBeNull();
    expect(find(".pick")).toBeNull();
  });
  it("aynı tarayıcıdaki başka hesabın gördüğü bilgi bu kişiden esirgenmez", async () => {
    await setup(plain);
    await press(find(".areas-note .button"));
    await act(async () => root.unmount());
    root = createRoot(box);
    await setup(plain);
    expect(find(".areas-note")).not.toBeNull();
  });
  it("kart sırası varken duyuru şeridi çıkmaz, kapanınca çıkar", async () => {
    Object.assign(abilities, { announcements: true });
    vi.useFakeTimers({ now: new Date(ANNOUNCEMENTS[0]!.from + "T12:00:00"), toFake: ["Date"] });
    await setup(plain);
    expect(find(".areas-note")).not.toBeNull();
    expect(find(".announcement")).toBeNull();
    await press(find(".areas-note .button"));
    expect(find(".announcement")).not.toBeNull();
  });
  it("yeni kurana ve türü olan alanda çıkmaz", async () => {
    await setup({}, []);
    expect(find(".areas-note")).toBeNull();
    await start("work");
    expect(find(".areas-note")).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(box);
    localStorage.clear();
    await setup({ ...plain, spaceKind: { kind: "work" } as Json });
    expect(find(".areas-note")).toBeNull();
  });
});

describe("eşitleme turu", () => {
  const link = (more: object) => ({ id: "ilk", state: "on", working: false, fault: null, last: 1, ...more }) as never;
  const links = (steps: object[]) => {
    let tell = (_: never[]) => {};
    const stop = vi.fn();
    return { stop, retry: vi.fn(async () => { for (const step of steps) tell([link(step)]); }), watch: (run: typeof tell) => ((tell = run), queueMicrotask(() => run([link({})])), stop) };
  };
  it("bağlı alanda tur bitince biter, dinlemeyi bırakır", async () => {
    const all = links([{ working: true }, { last: 2 }]);
    await syncRound("ilk", undefined, all as never);
    expect(all.retry).toHaveBeenCalledTimes(1);
    expect(all.stop).toHaveBeenCalled();
  });
  it("bağlı olmayan alanda hiçbir şey yapmadan biter", async () => {
    const all = links([]);
    await syncRound("baska", undefined, all as never);
    expect(all.retry).not.toHaveBeenCalled();
  });
  it("web'de deponun kendi turu istenir", async () => {
    const round = vi.fn(async () => {});
    await syncRound("ilk", { round } as never, undefined);
    expect(round).toHaveBeenCalled();
  });
});
