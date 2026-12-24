import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { RETRY_DELAY, SAVE_DELAY, SAVE_LIMIT, Saver } from "../src/store/saver";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const put = (id: string, set: Record<string, unknown>): Op => ({ op: "put", table: "pages", id, set });
const content = (id: string, text: string): Op => ({ op: "content", id, content: text, text, links: [], tasks: [] });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("kayıt kuyruğu", () => {
  it("son tuştan 450 ms sonra, birleştirerek yazar", async () => {
    const write = vi.fn(async (_: Op[]) => {});
    const saver = new Saver(write);
    saver.push([put("a", { title: "M" })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
    saver.push([put("a", { title: "Me", pinned: true })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(write.mock.calls).toEqual([[[put("a", { title: "Me", pinned: true })]]]);
    expect(saver.status.state).toBe("saved");
  });

  it("hiç durmadan yazılsa da en geç 5 saniyede kaydeder", async () => {
    const write = vi.fn(async (_: Op[]) => {});
    const saver = new Saver(write);
    for (let time = 0; time < SAVE_LIMIT + 200; time += 100) {
      saver.push([content("a", String(time))]);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(write).toHaveBeenCalled();
  });

  it("yazılamayanı tutar, sırasını bozmadan yeniden dener", async () => {
    let broken = true;
    const written: Op[] = [];
    const saver = new Saver(async (ops) => {
      if (broken) throw { kind: "full", message: "" };
      written.push(...ops);
    });
    saver.push([put("a", { title: "A" }), content("a", "eski")]);
    expect(await saver.flush()).toBe(false);
    expect(saver.status).toEqual({ state: "failed", kind: "full" });
    saver.push([content("a", "yeni"), put("b", { title: "B" })]);
    expect(saver.status.state).toBe("failed");
    broken = false;
    await vi.advanceTimersByTimeAsync(RETRY_DELAY);
    expect(written).toEqual([put("a", { title: "A" }), content("a", "yeni"), put("b", { title: "B" })]);
    expect(saver.status.state).toBe("saved");
  });

  it("reddedilen tek değişiklik diğerlerini durdurmaz", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const written: Op[] = [];
    const saver = new Saver(async (ops) => {
      if (ops.some((o) => o.op === "put" && o.id === "kötü")) throw { kind: "invalid", message: "" };
      written.push(...ops);
    });
    saver.push([put("a", {}), put("kötü", {}), put("b", {})]);
    expect(await saver.flush()).toBe(true);
    expect(written).toEqual([put("a", {}), put("b", {})]);
    expect(saver.status).toEqual({ state: "failed", kind: "invalid" });
    saver.dismiss();
    expect(saver.status.state).toBe("saved");
  });

  it("yazma sürerken gelen değişikliği de yazar", async () => {
    const written: Op[][] = [];
    const saver = new Saver(async (ops) => {
      written.push(ops);
      await new Promise((done) => setTimeout(done, 50));
    });
    saver.push([put("a", {})]);
    const flushed = saver.flush();
    saver.push([put("b", {})]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await flushed).toBe(true);
    expect(written).toEqual([[put("a", {})], [put("b", {})]]);
  });

  it("silmeden sonraki içerik silmenin önüne geçmez", async () => {
    const write = vi.fn(async (_: Op[]) => {});
    const saver = new Saver(write);
    const erase: Op = { op: "erase", table: "pages", ids: ["a"] };
    saver.push([content("a", "1"), erase, content("a", "2")]);
    await saver.flush();
    expect(write.mock.calls[0]![0]).toEqual([content("a", "1"), erase, content("a", "2")]);
  });
});

describe("komutlar", () => {
  function setup(load: () => Promise<Json> = async () => null) {
    const written: Op[] = [];
    const space = new Workspace(
      { pages: [], settings: {} },
      { apply: async (ops) => void written.push(...ops), content: load },
    );
    const commands = new Commands(space);
    const titles = (parent: string | null = null) => space.children(parent).map((p) => p.title);
    return { space, commands, titles, written };
  }

  it("taşımada yalnız taşınan kayıt değişir", async () => {
    const { space, commands, titles, written } = setup();
    const [a, , c] = ["A", "B", "C"].map((title) => commands.createPage({ title }));
    await space.saver.flush();
    written.length = 0;
    commands.movePage(c!, null, 0);
    expect(titles()).toEqual(["C", "A", "B"]);
    commands.movePage(c!, null, 1);
    expect(titles()).toEqual(["A", "C", "B"]);
    commands.movePage(c!, a!, 0);
    expect([titles(), titles(a!)]).toEqual([["A", "B"], ["C"]]);
    await space.saver.flush();
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ id: c });
  });

  it("sayfa kendi içine taşınamaz", () => {
    const { commands } = setup();
    const a = commands.createPage();
    const b = commands.createPage({ parent: a });
    expect(() => commands.movePage(a, b, 0)).toThrow();
    expect(() => commands.movePage(a, a, 0)).toThrow();
  });

  it("aynı sıra değerli komşuların yanına da konur", () => {
    const { space, commands, titles } = setup();
    space.putPages(["x", "y", "z"].map((id) => ({ id, set: { title: id, position: "a0" } })));
    commands.createPage({ title: "yeni", index: 1 });
    expect(titles()).toContain("yeni");
    commands.createPage({ title: "ilk", index: 0 });
    expect(titles()[0]).toBe("ilk");
  });

  it("geri alır ve yineler", () => {
    const { commands, titles } = setup();
    const a = commands.createPage({ title: "A" });
    commands.createPage({ title: "B" });
    commands.movePage(a, null, 1);
    vi.advanceTimersByTime(2000);
    for (const title of ["Y", "Ye", "Yeni"]) commands.renamePage(a, title);
    expect(titles()).toEqual(["B", "Yeni"]);
    commands.undo();
    expect(titles()).toEqual(["B", "A"]);
    commands.undo();
    expect(titles()).toEqual(["A", "B"]);
    commands.undo();
    expect(titles()).toEqual(["A"]);
    while (commands.redo());
    expect(titles()).toEqual(["B", "Yeni"]);
    commands.undo();
    commands.createPage({ title: "C" });
    expect(commands.redo()).toBe(false);
  });

  it("okuma sürerken yazılan içerik ezilmez", async () => {
    let finish = (_: Json) => {};
    const { space, commands } = setup(() => new Promise((done) => (finish = done)));
    const a = commands.createPage();
    const reading = space.content(a);
    const fresh = { v: 1, blocks: [] };
    space.putContent(a, fresh);
    finish("eski");
    expect(await reading).toBe(fresh);
  });
});
