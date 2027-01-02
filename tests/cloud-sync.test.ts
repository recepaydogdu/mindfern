import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CloudNews, CloudSync, type Fresh } from "../src/store/cloud";
import type { Followed, News } from "../src/store/sync";
import type { Json, Note, Op, Page, Snapshot } from "../src/store/types";

/* Mac'te ekranla eşitleme arasındaki katman; Rust yerine elle yanıtlanan bir arka uç. */
const page = (id: string, more: object = {}) => ({ id, title: "", props: null, ...more }) as unknown as Page;
const snapshot = (space: string, pages: Page[] = [], settings: Record<string, Json> = {}) => ({ space, pages, settings, templates: [] }) as unknown as Snapshot;
const news = (more: Partial<CloudNews>): CloudNews => ({ pages: [], contents: [], comments: [], settings: [], erased: [], conflicts: [], revived: [], moved: [], ...more });
const put = (table: string, id: string, set: object) => ({ op: "put", table, id, set }) as unknown as Op;

function setup() {
  const disk: Fresh = { pages: [], settings: {}, comments: [] };
  const seen = new Map<string, [Json, number, string]>();
  let during = async () => {};
  let drains = async (): Promise<boolean> => true;
  const fresh = vi.fn(async (_: string, ask: { pages: string[]; settings: string[]; comments: string[] }): Promise<Fresh> => {
    const found = { pages: disk.pages.filter(({ id }) => ask.pages.includes(id)), settings: Object.fromEntries(Object.entries(disk.settings).filter(([id]) => ask.settings.includes(id))), comments: disk.comments.filter(({ page }) => ask.comments.includes(page)) };
    await during();
    return found;
  });
  const sync = new CloudSync({ fresh, seen: async (id) => seen.get(id) ?? [null, 0, ""] });
  const got: News[] = [];
  const told: [string, string[]][] = [];
  const notes: Followed = { drain: () => drains(), take: (each) => void got.push(each), tell: (what, ids) => void told.push([what, ids]) };
  return { sync, disk, seen, fresh, got, told, notes, during: (run: typeof during) => (during = run), drains: (run: typeof drains) => (drains = run) };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("yazılana eklenenler", () => {
  it("sayfaya ve ayara bilinen hâl, yazıya okunan numara eklenir; aynı işteki sıra gözetilir", async () => {
    const { sync, seen } = setup();
    sync.start(snapshot("s", [page("a", { title: "eski" })], { trashDays: 30 }));
    seen.set("a", [null, 7, "b"]);
    await sync.content("a");
    const { ops, done } = sync.prepare([put("pages", "a", { title: "bir" }), put("pages", "a", { title: "iki" }), put("settings", "trashDays", { value: 7 }), put("settings", "study", { value: 1 }), put("pages", "yeni", { title: "x" }), { op: "content", id: "a" } as unknown as Op]);
    expect(ops.map((op) => ("was" in op ? op.was : "base" in op ? op.base : "yok"))).toEqual([{ title: "eski" }, { title: "bir" }, { value: 30 }, { value: null }, "yok", 7]);
    // Yazılamadıysa bilinen hâl değişmez.
    expect(sync.prepare([put("pages", "a", { title: "üç" })]).ops[0]).toMatchObject({ was: { title: "eski" } });
    done();
    expect(sync.prepare([put("pages", "a", { title: "üç" })]).ops[0]).toMatchObject({ was: { title: "iki" } });
  });

  it("bağlı olmayan alanda hiçbir şey eklenmez; bağlı alanlar notlardan önce söylense de bilinir", () => {
    const { sync } = setup();
    sync.setLinked(["s"]);
    sync.start(snapshot("s", [page("a")]));
    expect(sync.prepare([put("pages", "a", { title: "x" })]).ops[0]).toHaveProperty("was");
    sync.setLinked(["başka"]);
    expect(sync.prepare([put("pages", "a", { title: "x" }), { op: "content", id: "a" } as unknown as Op]).ops).toEqual([put("pages", "a", { title: "x" }), { op: "content", id: "a" }]);
  });

  it("yeni açılan sayfada bilinmeyen alana boştu denmez; ayarda denir", () => {
    const { sync } = setup();
    sync.start(snapshot("s"));
    sync.prepare([put("pages", "y", { title: "yeni" })]).done();
    expect(sync.prepare([put("pages", "y", { pinned: true })]).ops[0]).toEqual(put("pages", "y", { pinned: true }));
    expect(sync.prepare([put("pages", "y", { title: "x", pinned: true })]).ops[0]).toMatchObject({ was: { title: "yeni" } });
    expect(sync.prepare([put("settings", "study", { value: 1 })]).ops[0]).toMatchObject({ was: { value: null } });
  });

  it("okunan kenar notunun bilinen hâli eklenir; web'den gelen onun yerine geçer", async () => {
    const { sync, disk, notes } = setup();
    const was = () => (sync.prepare([put("comments", "n", { text: "yeni" })]).ops[0] as { was?: unknown }).was;
    sync.start(snapshot("s", [page("a")]));
    sync.follow(notes);
    expect(was()).toBeUndefined();
    sync.readNotes([{ id: "n", page: "a", text: "ilk" } as Note]);
    expect(was()).toEqual({ text: "ilk" });
    disk.comments = [{ id: "n", page: "a", text: "web" } as Note];
    sync.hear("s", news({ comments: ["a"] }));
    await settle();
    expect(was()).toEqual({ text: "web" });
    disk.comments = [];
    sync.hear("s", news({ comments: ["a"] }));
    await settle();
    expect(was()).toBeUndefined();
  });

  it("numara onu veren defterle gider; başka deftere geçilince eskisi sıfır sayılır", async () => {
    const { sync, seen, notes } = setup();
    sync.start(snapshot("s", [page("a")]));
    sync.follow(notes);
    seen.set("a", ["ilk", 14, "eski"]);
    await sync.content("a");
    expect(sync.prepare([{ op: "content", id: "a" } as unknown as Op]).ops[0]).toMatchObject({ base: 14, born: "eski" });
    seen.set("a", ["web", 4, "yeni"]);
    expect(await sync.fresh("a")).toEqual({ content: "web" });
    expect(sync.prepare([{ op: "content", id: "a" } as unknown as Op]).ops[0]).toMatchObject({ base: 4, born: "yeni" });
  });

  it("aynı yazı iki yerden istenirse bir kez okunur", async () => {
    const { sync, seen } = setup();
    sync.start(snapshot("s"));
    seen.set("a", ["ilk", 1, "b"]);
    const one = sync.content("a");
    seen.set("a", ["sonraki", 2, "b"]);
    expect(await Promise.all([one, sync.content("a")])).toEqual(["ilk", "ilk"]);
    expect(sync.prepare([{ op: "content", id: "a" } as unknown as Op]).ops[0]).toMatchObject({ base: 1 });
  });
});

describe("web'den gelenler", () => {
  it("okuma sürerken burada değişen kayıt alınmaz, sonra yeniden okunur", async () => {
    const { sync, disk, got, notes, during } = setup();
    sync.start(snapshot("s", [page("a", { title: "eski" }), page("b")], { study: 1 }));
    sync.follow(notes);
    disk.pages = [page("a", { title: "web" }), page("b", { title: "web" })];
    disk.settings = { study: 2 };
    disk.comments = [{ id: "n", page: "a" } as Note];
    during(async () => {
      during(async () => {});
      sync.prepare([put("pages", "a", { title: "burada" }), put("settings", "study", { value: 3 }), { op: "erase", table: "comments", ids: ["n"] } as unknown as Op]).done();
      disk.pages = [page("a", { title: "burada" }), page("b", { title: "web" })];
      disk.settings = { study: 3 };
      disk.comments = [];
    });
    sync.hear("s", news({ pages: ["a", "b"], settings: ["study"], comments: ["a"] }));
    await settle();
    expect(got[0]).toMatchObject({ pages: [{ id: "b", title: "web" }], settings: {}, comments: [], threads: [] });
    await vi.advanceTimersByTimeAsync(5000);
    expect(got.at(-1)).toMatchObject({ pages: [{ id: "a", title: "burada" }], comments: [], threads: ["a"] });
    expect(got.flatMap(({ pages }) => pages.map(({ title }) => title))).not.toContain("eski");
  });

  it("diske yazılamayan yazı varken ekrana dokunulmaz, haber beklemede kalır", async () => {
    const { sync, disk, got, notes, drains, fresh } = setup();
    sync.start(snapshot("s", [page("a")]));
    drains(async () => false);
    sync.follow(notes);
    disk.pages = [page("a", { title: "web" })];
    sync.hear("s", news({ pages: ["a"] }));
    await vi.advanceTimersByTimeAsync(3000);
    expect([got.length, fresh.mock.calls.length]).toEqual([0, 0]);
    drains(async () => true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(got[0]!.pages[0]!.title).toBe("web");
  });

  it("dönmeyen sayfa silinmiştir; bilinmeyen sayfa için bir şey söylenmez", async () => {
    const { sync, got, notes } = setup();
    sync.start(snapshot("s", [page("a")]));
    sync.follow(notes);
    sync.hear("s", news({ erased: ["a", "hiç görülmemiş"] }));
    await settle();
    expect(got[0]!.erased.pages).toEqual(["a"]);
  });

  it("notlardan önce gelen haber açılınca alınır; başka alanınki alınmaz", async () => {
    const { sync, disk, got, notes } = setup();
    disk.pages = [page("a", { title: "web" })];
    sync.hear("s", news({ pages: ["a"] }));
    sync.follow(notes);
    await settle();
    expect(got).toEqual([]);
    sync.start(snapshot("s", [page("a")]));
    await settle();
    expect(got.length).toBe(1);
    sync.hear("öbür", news({ pages: ["a"] }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(got.length).toBe(1);
  });

  it("okuma sürerken başka alana geçilirse gelen oraya karışmaz", async () => {
    const { sync, disk, got, notes, during } = setup();
    sync.start(snapshot("s", [page("a")]));
    sync.follow(notes);
    disk.pages = [page("a", { title: "web" })];
    during(async () => sync.start(snapshot("öbür", [page("z")])));
    sync.hear("s", news({ pages: ["a"] }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(got).toEqual([]);
  });

  it("açık yazı yalnız daha yenisi varsa yenilenir; o sırada yazılırsa yeniden bakılır", async () => {
    const { sync, seen, notes, drains } = setup();
    sync.start(snapshot("s", [page("a")]));
    sync.follow(notes);
    seen.set("a", ["ilk", 1, "b"]);
    await sync.content("a");
    expect(await sync.fresh("a")).toBeUndefined();
    seen.set("a", ["web", 2, "b"]);
    expect(await sync.fresh("a")).toEqual({ content: "web" });
    seen.set("a", ["web yine", 3, "b"]);
    let n = 0;
    drains(async () => (++n % 2 === 0 && void sync.prepare([{ op: "content", id: "a" } as unknown as Op]), true));
    expect(await sync.fresh("a")).toBeUndefined();
  });

  it("burada kurulup hiç okunmamış sayfa da web'den yenilenir; açılmamış eski sayfa için bir şey istenmez", async () => {
    const { sync, disk, seen, got, notes } = setup();
    sync.start(snapshot("s", [page("eski")]));
    sync.follow(notes);
    sync.prepare([put("pages", "yeni", { title: "x" }), { op: "content", id: "yeni" } as unknown as Op]);
    disk.pages = [page("yeni"), page("eski")];
    sync.hear("s", news({ contents: ["yeni", "eski"] }));
    await settle();
    expect(got.map(({ contents }) => contents)).toEqual([["yeni"]]);
    // Web'den bir şey gelmediyse ekrandaki kalır.
    seen.set("yeni", ["buradaki", 0, "b"]);
    expect(await sync.fresh("yeni")).toBeUndefined();
    seen.set("yeni", ["web", 2, "b"]);
    expect(await sync.fresh("yeni")).toEqual({ content: "web" });
    expect(sync.prepare([{ op: "content", id: "yeni" } as unknown as Op]).ops[0]).toMatchObject({ base: 2, born: "b" });
  });

  it("çakışma ve geri gelen sayfa söylenir", async () => {
    const { sync, told, notes } = setup();
    sync.start(snapshot("s"));
    sync.follow(notes);
    sync.hear("s", news({ conflicts: ["a"], revived: ["b"] }));
    await settle();
    expect(told).toEqual([["clash", ["a"]], ["revived", ["b"]]]);
  });
});
