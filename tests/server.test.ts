// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { type Cell, fold, type Sql, Store } from "../server/src/store";

/** Node'un SQLite'ı; Durable Object'inkinin yerine geçer. */
function sqlOf(db: DatabaseSync): Sql {
  return {
    run(sql: string, ...values: Cell[]) {
      if (!values.length && sql.includes(";")) return db.exec(sql), [];
      return db.prepare(sql).all(...values) as Record<string, Cell>[];
    },
    whole(work) {
      db.exec("BEGIN");
      try {
        const answer = work();
        db.exec("COMMIT");
        return answer;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
function open(db = new DatabaseSync(":memory:")) {
  const clock = { now: 1_000_000 };
  return { db, clock, store: new Store(sqlOf(db), () => clock.now) };
}
const page = (id: string, set: object = {}) => ({ op: "put", table: "pages", id, set: { title: id, ...set } });
const content = (id: string, text: string, more: object = {}) => ({ op: "content", id, content: { v: 1, blocks: [{ text }] }, text, links: [], tasks: [], ...more });
const problem = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return (error as { kind: string }).kind;
  }
};

describe("web sunucusunun deposu", () => {
  it("yazılanı yeniden açılınca verir", () => {
    const { db, store } = open();
    store.apply([page("a", { title: "Ağaçlar", icon: { emoji: "🌳" }, pinned: true }), content("a", "ışık"), { op: "put", table: "settings", id: "mode", set: { value: "dark" } }]);
    const again = new Store(sqlOf(db));
    expect(again.snapshot()).toMatchObject({ pages: [{ id: "a", title: "Ağaçlar", icon: { emoji: "🌳" }, pinned: true, trashed_at: null }], settings: { mode: "dark" } });
    expect(again.content("a")).toEqual({ v: 1, blocks: [{ text: "ışık" }] });
    expect(again.content("yok")).toBeNull();
  });

  it("işlemlerden biri olmazsa hiçbirini yazmaz", () => {
    const { store } = open();
    expect(problem(() => store.apply([page("a"), page("b", { olmayan: 1 })]))).toBe("invalid");
    expect(problem(() => store.apply([page("a"), content("yok", "x")]))).toBe("missing");
    expect(store.snapshot().pages).toEqual([]);
  });

  it("tanımadığı tabloyu, sütunu ve değeri reddeder", () => {
    const { store } = open();
    for (const op of [
      { op: "put", table: "meta", id: "rev", set: { value: "0" } },
      { op: "put", table: "constructor", id: "a", set: {} },
      page("a", { "title = 'x' --": "x" }),
      page("a", { content: "x" }),
      page("a", { title: 3 }),
      page("a", { pinned: 1 }),
      page("a", { edited_at: 1.5 }),
      { op: "put", table: "pages", id: "", set: {} },
      { op: "drop" },
      null,
    ])
      expect(problem(() => store.apply([op])), JSON.stringify(op)).toBe("invalid");
    expect(problem(() => store.apply("x"))).toBe("invalid");
  });

  it("sayfayı kendi altına taşımaz", () => {
    const { store } = open();
    store.apply([page("a"), page("b", { parent: "a" })]);
    expect(problem(() => store.apply([page("a", { parent: "b" })]))).toBe("invalid");
  });

  it("işlerin ve bağlantıların yalnız değişenini yazar", () => {
    const { db, store } = open();
    const task = (block: string, done = false) => ({ block, text: block, done });
    store.apply([page("a"), content("a", "x", { links: ["b", "c", "b"], tasks: [task("1"), task("2")] })]);
    store.apply([content("a", "y", { links: ["c", "d"], tasks: [task("2", true), task("3")] })]);
    expect(db.prepare("SELECT target FROM links ORDER BY target").all().map(({ target }) => target)).toEqual(["c", "d"]);
    expect(db.prepare("SELECT block, done FROM tasks ORDER BY block").all().map(({ block, done }) => [block, done])).toEqual([["2", 1], ["3", 0]]);
    expect(problem(() => store.apply([content("a", "z", { tasks: [task("1"), task("1")] })]))).toBe("invalid");
  });

  it("eski hâli en az on dakika arayla saklar, silinen sayfadan iz bırakmaz", () => {
    const { db, clock, store } = open();
    const versions = () => db.prepare("SELECT count(*) AS n FROM versions").get()!.n;
    store.apply([page("a"), content("a", "bir")]);
    store.apply([content("a", "iki")]);
    expect(versions()).toBe(1);
    clock.now += 60_000;
    store.apply([content("a", "üç")]);
    expect(versions()).toBe(1);
    clock.now += 10 * 60_000;
    store.apply([content("a", "dört")]);
    expect(versions()).toBe(2);
    store.apply([{ op: "erase", table: "pages", ids: ["a"] }]);
    for (const table of ["pages", "contents", "versions", "search"]) expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n, table).toBe(0);
  });

  it("aramada Türkçe harfler eşitlenir ve yalnız son yazılan bulunur", () => {
    const { db, store } = open();
    store.apply([page("a", { title: "IĞDIR gezisi" }), content("a", "Ağrı'nın ışığı")]);
    const find = (word: string) => db.prepare("SELECT count(*) AS n FROM search WHERE search MATCH ?").get(`"${fold(word)}"`)!.n;
    for (const word of ["ığdır", "igdir", "IŞIĞI", "agri"]) expect(find(word), word).toBe(1);
    store.apply([content("a", "başka")]);
    expect([find("ışığı"), find("başka"), find("ığdır")]).toEqual([0, 1, 1]);
  });

  it("daha yeni bir sürümün verisini açmaz", () => {
    const { db } = open();
    db.exec("UPDATE meta SET value = '99' WHERE key = 'schema'");
    expect(problem(() => new Store(sqlOf(db)))).toBe("tooNew");
  });
});
