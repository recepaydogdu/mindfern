import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "../server/src/store";
import { Commands } from "../src/commands";
import type { Language } from "../src/i18n";
import { AREAS, type Area, areaFor, areaIn, areaList, kindOf, withArea } from "../src/sample/area";
import { plantBook } from "../src/sample/book";
import { bookOf } from "../src/sample/books";
import { sampleAddress } from "../src/sample/tryOut";
import { hasStarters } from "../src/samples/starter";
import { readKind, SPACE_KIND } from "../src/spaces/own";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { readExam } from "../src/study/exam";
import { sqlOf } from "./sqlite";

const now = new Date(2027, 2, 30, 9);
const BOTH = ["tr", "en"] as const;

describe("adresler", () => {
  it("uygulamadan açılan örnek kişinin alanına uyar", () => {
    expect(AREAS.map((area) => areaFor(kindOf(area)))).toEqual([...AREAS]);
    expect(areaFor(undefined)).toBeUndefined();
    expect(areaFor({ kind: "blank" })).toBeUndefined();
  });
  it("dört değer kendi alanını açar, tanınmayan ve olmayan İş'i", () => {
    expect(["?alan=is", "?alan=egitim", "?alan=egitim-ogretmen", "?alan=kisisel"].map((search) => areaIn(search, "tr"))).toEqual([...AREAS]);
    expect(["?space=work", "?space=study", "?space=teach", "?space=personal"].map((search) => areaIn(search, "en"))).toEqual([...AREAS]);
    for (const search of ["", "?alan=", "?alan=work", "?alan=KISISEL", "?alan=__proto__", "?space=personal", "?app"]) expect(areaIn(search, "tr"), search).toBe("work");
    for (const search of ["", "?space=kisisel", "?alan=kisisel"]) expect(areaIn(search, "en"), search).toBe("work");
  });
  it("alan değişince yalnız o değer değişir", () => {
    expect(withArea("https://mindfern.app/ornek/?utm=a&alan=is#b", "teach", "tr")).toBe("https://mindfern.app/ornek/?utm=a&alan=egitim-ogretmen#b");
    expect(sampleAddress("en", "personal")).toBe("https://mindfern.app/try/?space=personal");
    expect(sampleAddress("tr")).toBe("https://mindfern.app/ornek/");
    for (const language of BOTH) for (const area of AREAS) expect(areaIn(new URL(sampleAddress(language, area)).search, language)).toBe(area);
  });
  it("uygulamanın penceresi aynı sözcükleri ve aynı adresleri bilir", () => {
    const list = /const AREAS: [^=]+= \[([\s\S]*?)\n\];/.exec(readFileSync("src-tauri/src/sample.rs", "utf8"))![1]!;
    const rust = [...list.matchAll(/\("([\w-]+)", "([\w-]+)"\)/g)].map(([, word, turkish]) => [word, turkish]);
    expect(rust).toEqual(AREAS.map((area) => [area, new URL(sampleAddress("tr", area)).searchParams.get("alan")]));
  });
  it("adlar iki dilde de birbirinden ayrıdır", () => {
    for (const language of BOTH) expect(new Set(areaList(language).map(({ name }) => name)).size).toBe(AREAS.length);
  });
});

describe.each(BOTH.flatMap((language) => AREAS.map((area) => [area, language] as const)))("%s defteri (%s)", (area: Area, language: Language) => {
  it("yazılır, açılacak sayfası ve bütün bağlantıları yerindedir", async () => {
    const store = new Store(sqlOf(new DatabaseSync(":memory:")));
    const space = new Workspace(store.snapshot(), { apply: async (ops) => store.apply(ops), content: async (id) => store.content(id) });
    const book = (await bookOf(area))({ turkish: language === "tr", now });
    await plantBook(space, new Commands(space), area, book, now);
    expect(await space.saver.flush()).toBe(true);
    const { pages, settings } = store.snapshot();
    expect(pages).toHaveLength(book.pages.length);
    expect(readKind(settings[SPACE_KIND])).toEqual({ ...(area === "study" && { role: "learn" }), ...kindOf(area) });
    expect(space.isLive((settings.recent as string[])[0]!)).toBe(true);
    // Defterdeki geçici kimliklerden hiçbiri kalmaz.
    const all = JSON.stringify([pages, settings, pages.map(({ id }) => store.content(id))]);
    for (const { id } of book.pages) expect(all).not.toContain(id);
    expect(all).not.toContain('"remind":');
    expect(hasStarters(space)).toBe(false);
    if (language === "en") expect(all).not.toMatch(/[ğışĞŞ]/);
    // Sınavı olan sayfanın kartları günlere dağılmıştır.
    if (pages.some((page) => readExam(page))) expect(Object.keys(settings.study as object).length).toBeGreaterThan(0);
  });
});

it("çalışılmış kartlar, etkinlik ve başka ayarlar yeni kimliklerle yazılır", async () => {
  const ops: Op[] = [];
  const space = new Workspace({ pages: [], settings: {} }, { apply: async (more) => void ops.push(...more), content: async () => null });
  const page = { id: "sayfa", kind: "page", title: "Kartlar", icon: null, cover: null, parent: null, position: "a0", props: null, fields: null, views: null, style: null, template: false, content: { v: 1, blocks: [{ id: "k1", type: "bullet", content: [{ text: "Talep: istek" }] }] } as unknown as Json };
  await plantBook(space, new Commands(space), "study", { pages: [page], start: "sayfa", homes: { daily: "sayfa" }, busy: ["sayfa"], studied: { sayfa: { k1: [2, "2027-03-30"] } }, settings: { expanded: ["sayfa"] } }, now);
  const id = space.livePages()[0]!.id;
  expect(id).not.toBe("sayfa");
  expect(space.setting("study")).toEqual({ [id]: { k1: [2, "2027-03-30"] } });
  expect([space.setting("expanded"), space.setting("recent")]).toEqual([[id], [id]]);
  const activity = space.setting("activity") as Record<string, { pages: Record<string, number> }>;
  expect(Object.keys(activity).length).toBeGreaterThan(20);
  expect(Object.values(activity).every(({ pages }) => Object.keys(pages)[0] === id)).toBe(true);
  expect(Object.keys(activity).every((day) => day < "2027-03-30" && day >= "2027-03-01")).toBe(true);
});

describe("örneğin deposu", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("MODE", "ornek");
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.doMock("../src/sample/wasm", () => ({ wasm: Promise.resolve({}) }));
    vi.doMock("../src/sample/sql", () => ({ startSqlite: async () => ({}), openMemory: () => new DatabaseSync(":memory:"), sqlOf }));
    document.documentElement.lang = "tr";
    history.replaceState(null, "", "/ornek/?alan=egitim");
  });
  afterEach(() => {
    vi.doUnmock("../src/sample/wasm");
    vi.doUnmock("../src/sample/sql");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    history.replaceState(null, "", "/");
  });
  const put = (id: string, title: string): Op[] => [{ op: "put", table: "pages", id, set: { kind: "page", title, parent: null, position: "z0", created_at: 1, edited_at: 1 } }];
  const set = (id: string, value: Json): Op[] => [{ op: "put", table: "settings", id, set: { value } }];

  it("adresteki alanla açılır; geçişte adres değişir, her alanın notu kendinde kalır", async () => {
    const { backend, tied, wouldLose } = await import("../src/store/backend.sample");
    const first = await backend.open();
    const here = tied();
    expect((await backend.spaces.list()).open).toBe("study");
    expect((await backend.spaces.list()).list.map(({ name }) => name)).toEqual(["İş", "Eğitim", "Öğretmen", "Kişisel"]);
    expect(first.settings).toMatchObject({ welcomed: true, opening: "last", spaceKind: { kind: "study" } });
    expect(wouldLose()).toBe(false);
    await here.apply(put("benim", "Eğitim notum"));
    expect(wouldLose()).toBe(true);
    await backend.spaces.open("personal");
    expect(location.search).toBe("?alan=kisisel");
    const next = await backend.open();
    expect(next.settings.spaceKind).toMatchObject({ kind: "personal" });
    expect(next.pages.some(({ id }) => id === "benim")).toBe(false);
    // Geçişten sonra gelen son yazı da eski alana gider.
    await here.apply(put("gec", "Geç gelen"));
    expect((await backend.open()).pages.some(({ id }) => id === "gec")).toBe(false);
    expect((await backend.search("notum")).map(({ id }) => id)).toEqual([]);
    await backend.spaces.open("study");
    expect((await backend.open()).pages.filter(({ id }) => id === "benim" || id === "gec")).toHaveLength(2);
    expect(await backend.search("notum")).toHaveLength(1);
  });

  it("kişisel ayar bütün alanlarda, alanın rengi yalnız kendinde geçerlidir", async () => {
    const { backend } = await import("../src/store/backend.sample");
    await backend.open();
    await backend.apply([...set("mode", "dark"), ...set("spaceLook", { paper: "sage" })]);
    const { settings } = await backend.spaces.look("work");
    expect(settings.mode).toBe("dark");
    expect(settings.spaceLook).toBeUndefined();
    await backend.spaces.apply("teach", set("spaceLook", { paper: "sand" }));
    await backend.spaces.open("teach");
    expect((await backend.open()).settings.spaceLook).toEqual({ paper: "sand" });
  });

  it("alan eklenmez, silinmez, adı değişmez; tanınmayan alan açılmaz", async () => {
    const { backend } = await import("../src/store/backend.sample");
    await backend.open();
    await expect(backend.spaces.add("yeni", "Yeni", null, [])).rejects.toMatchObject({ kind: "other" });
    await expect(backend.spaces.change("work", { name: "x" })).rejects.toBeTruthy();
    await expect(backend.spaces.delete("work")).rejects.toBeTruthy();
    await expect(backend.spaces.open("__proto__")).rejects.toMatchObject({ kind: "invalid" });
    expect((await backend.spaces.list()).open).toBe("study");
    expect(location.search).toBe("?alan=egitim");
  });
});

it("alandan ayrılırken yalnız örnek sayfayı yenilemez; varılınca yapılacaklar yine taşınır", async () => {
  vi.resetModules();
  const spaces = await import("../src/spaces/spaces");
  const go = vi.fn();
  spaces.onLeave(go);
  spaces.leaveFor({ say: "Geldin" }, "personal");
  expect(go).toHaveBeenCalledTimes(1);
  expect([spaces.arrival, sessionStorage.length]).toEqual([{ say: "Geldin" }, 0]);
  // Asıl uygulamada kimse kaydolmaz: bilgi oturuma yazılır, sayfa yenilenir.
  spaces.onLeave(undefined);
  const complain = vi.spyOn(console, "error").mockImplementation(() => {});
  spaces.leaveFor({ say: "Yine" }, "personal");
  complain.mockRestore();
  expect(go).toHaveBeenCalledTimes(1);
  expect(sessionStorage.getItem("arrive")).toBe('{"say":"Yine"}');
  sessionStorage.clear();
});
