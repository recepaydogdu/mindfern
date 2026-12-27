// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { forApp, Store } from "../server/src/store";
import { merge } from "../src/store/merge";
import type { Received, Sent, SentOp } from "../src/store/sync";
import type { Json } from "../src/store/types";
import { Browser, cloud } from "./cloud";
import merges from "./fixtures/shared/merge.json";
import { sqlOf } from "./sqlite";

/* Sunucunun Mac eşitlemesi için söyledikleri. Uçtan uca denemeler `mac-sync.test.ts` içindedir. */

const written = (text: string): Json => ({ v: 1, blocks: [{ id: "b1", type: "text", content: [{ text }] }] });
const wordsAt = (content: Json) => (content as unknown as { blocks: { content: { text: string }[] }[] }).blocks.map(({ content }) => content[0]!.text).join("|");
const page = (id: string, set: object) => ({ op: "put", table: "pages", id, set }) as unknown as SentOp;
const write = (id: string, text: string, base = 0) => ({ op: "content", id, content: written(text), text, links: [], tasks: [], base }) as unknown as SentOp;

let store: Store;
let sql: ReturnType<typeof sqlOf>;
let now: number;
let count: number;
beforeEach(() => {
  now = 1_000_000_000_000;
  count = 0;
  sql = sqlOf(new DatabaseSync(":memory:"));
  store = new Store(sql, () => now);
});
const send = (tab: string, since: number, ops: SentOp[], more: Partial<Sent> = {}, id = `k${++count}`) => store.receive({ since, batches: [{ id, tab, ops }], keep: true, ...more }, false, true).answer;

describe("ortak birleştirme örnekleri", () => {
  for (const { name, was, now, mine, merged, lost } of merges as { name: string; was: unknown; now: unknown; mine: unknown; merged: unknown; lost: unknown[] }[])
    it(name, () => {
      const found: unknown[] = [];
      expect(merge(was, now, mine, (path, old) => found.push([path, old]))).toEqual(merged);
      expect(found).toEqual(lost);
    });
});

describe("Mac'in gönderdiği kayıt", () => {
  it("ezilen yazıyı görmeyen oturumun kalıcı silmesi bir kez geri çevrilir; sekmenin adı değişse de yeniden sorulmaz", () => {
    const by = (viewer: string, tab: string, since: number, op: SentOp) => store.receive({ since, batches: [{ id: `k${++count}`, tab, ops: [op] }], keep: true }, false, true, viewer).answer;
    const erase = (viewer: string, tab: string) => by(viewer, tab, store.rev(), { op: "erase", table: "pages", ids: ["a"], seen: store.rev() } as never);
    const words = ({ kept }: Received) => kept!.map(({ content }) => String(content).includes("ezilen"));
    send("bir", 0, [page("a", { title: "A" }), write("a", "ilk")]);
    send("iki", store.rev(), [write("a", "ezilen", store.rev())]);
    expect(words(by("üç", "sekme", 0, write("a", "üstteki")))).toEqual([true]);
    const refused = erase("bir", "mac-1");
    expect(words(refused)).toEqual([true]);
    expect(refused.news).toMatchObject({ pages: [{ id: "a" }], contents: [["a", expect.anything(), "sekme"]], erased: [] });
    // Başka bir cihaz da görmeden silemez; gören, uygulaması yeniden açılınca da silebilir.
    expect(words(erase("iki", "mac-2"))).toEqual([true]);
    expect(erase("bir", "mac-9").kept).toEqual([]);
    expect(store.changes(0).pages).toEqual([]);
  });
  it("ezen oturum kendi ezdiğini görmüş sayılır", () => {
    send("bir", 0, [page("a", { title: "A" }), write("a", "ezilen")]);
    store.receive({ since: 0, batches: [{ id: "x", tab: "sekme", ops: [write("a", "üstteki")] }], keep: true }, false, true, "üç");
    store.receive({ since: null, batches: [{ id: "y", tab: "sonraki", ops: [{ op: "erase", table: "pages", ids: ["a"], seen: store.rev() } as never] }] }, false, true, "üç");
    expect(store.changes(0).pages).toEqual([]);
  });

  it("tanınan alan değilse ya da sunucu geride kalmışsa hiçbir şey yazılmaz", () => {
    const { born, rev } = store.changes(0);
    expect(() => send("mac", 0, [page("a", { title: "A" })], { born: "baska" })).toThrow("tanınan alan değil");
    expect(() => send("mac", rev + 1, [page("a", { title: "A" })], { born: born! })).toThrow("tanınan alan değil");
    expect(store.changes(0).pages).toEqual([]);
    expect(send("mac", rev, [page("a", { title: "A" })], { born: born! })).toMatchObject({ born, results: [{ id: "k3" }], kept: [] });
  });

  it("uygulamadan yalnız sayfa, yazı, kenar notu ve izinli ayar yazılır", () => {
    const refused: unknown[] = [
      { op: "put", table: "settings", id: "plugs", set: { value: {} } },
      { op: "put", table: "settings", id: "access", set: { value: {} } },
      { op: "put", table: "settings", id: "__proto__", set: { value: {} } },
      { op: "erase", table: "settings", ids: ["trashDays", "plugs"] },
      { op: "put", table: "versions", id: "v", set: { page: "a", content: null } },
      { op: "put", table: "chats", id: "c", set: {} },
      { op: "erase", table: "versions", ids: ["v"] },
      { op: "keep", id: "a" },
      { op: "başka" },
      null,
    ];
    for (const op of refused) {
      // Yanındaki sağlam işlem de yazılmaz: kayıt bölünmez.
      expect(send("mac", 0, [page("a", { title: "A" }), op as SentOp]).results[0]!.problem?.kind, JSON.stringify(op)).toBe("invalid");
      expect(store.changes(0).pages).toEqual([]);
    }
    const all = send("mac", 0, [page("a", { title: "A" }), write("a", "yazı"), { op: "put", table: "comments", id: "n", set: { page: "a", text: "not" } } as never, { op: "put", table: "settings", id: "trashDays", set: { value: 30 } } as never]);
    expect(all.results[0]!.problem).toBeUndefined();
    // Tarayıcının kaydı bu süzgeçten geçmez.
    expect(store.receive({ since: null, batches: [{ id: "web", tab: "web", ops: [{ op: "put", table: "settings", id: "plugs", set: { value: 1 } }] }] } as never, false).answer.results[0]!.problem).toBeUndefined();
    expect(Object.keys(store.changes(0).settings).toSorted()).toEqual(["plugs", "trashDays"]);
    expect(Object.keys(forApp(store.changes(0)).settings)).toEqual(["trashDays"]);
  });

  it("yeni sandığı kayıt burada varsa ezilmez, birleşir", () => {
    send("web", 0, [page("a", { title: "Web", props: { x: "1" } })]);
    const { news, kept } = send("mac", 0, [{ ...page("a", { title: "Mac", props: { y: "2" }, icon: null }), fresh: true } as SentOp]);
    expect(news!.pages[0]).toMatchObject({ title: "Mac", props: { x: "1", y: "2" } });
    expect(kept!.map(({ page, title }) => [page, title])).toEqual([["a", "Web"]]);
  });

  it("görmediği bir şey olan sayfayı silemez; sayfa yazısı ve notlarıyla geri gider", () => {
    const seen = send("mac", 0, [page("a", { title: "A" }), write("a", "yazı")]).rev;
    store.apply([{ op: "put", table: "comments", id: "n", set: { page: "a", text: "görülmeyen not" } }]);
    const gone = { op: "erase", table: "pages", ids: ["a"], seen } as SentOp;
    const { news } = send("mac", seen, [gone], {}, "sil");
    expect([news!.pages.map(({ id }) => id), news!.comments.map(({ id }) => id), news!.erased]).toEqual([["a"], ["n"], []]);
    // Yanıt kaybolup aynı kayıt yeniden gelince de aynısı söylenir.
    expect(send("mac", seen, [gone], {}, "sil").news!.pages.map(({ id }) => id)).toEqual(["a"]);
    const { rev } = store.changes(0);
    expect(send("mac", rev, [{ ...gone, seen: rev } as SentOp]).results[0]!.problem).toBeUndefined();
    expect(store.changes(0).pages).toEqual([]);
  });

  it("silenin kendi yazdığı görülmemiş sayılmaz; üstünü örttüğü başka yazı sayılır", () => {
    const note = (text: string) => ({ op: "put", table: "comments", id: "n", set: { page: "a", text } }) as unknown as SentOp;
    const gone = (table: string, id: string, seen: number) => ({ op: "erase", table, ids: [id], seen }) as SentOp;
    const left = () => [store.changes(0).pages.length, store.changes(0).comments.length];
    const { rev } = send("mac", 0, [page("a", { title: "A" }), write("a", "yazı"), note("mac")]);
    // Yanıtı yolda kaldı: gönderen yeni numarayı bilmez.
    send("web", rev, [page("a", { title: "B" }), write("a", "web", rev), note("web")]);
    send("web", rev, [gone("comments", "n", rev)]);
    expect(left()).toEqual([1, 0]);
    send("web", rev, [gone("pages", "a", rev)]);
    expect(left()).toEqual([0, 0]);
    // Mac yazdı, silen görmeden üstüne yazdı.
    const { rev: seen } = send("web", rev, [page("a", { title: "A" }), note("ilk")]);
    send("mac", seen, [write("a", "mac'in yazısı"), note("mac")]);
    send("web", seen, [page("a", { title: "C" }), note("web")]);
    send("web", seen, [gone("comments", "n", seen), gone("pages", "a", seen)]);
    expect(left()).toEqual([1, 1]);
    // Başka sekmenin yazdığı da başkasınındır.
    expect((send("öbür", seen, [gone("pages", "a", seen)]), left())).toEqual([1, 1]);
  });

  it("ara sunucunun yazdığı satırda yazan boştur ve başkasınınmış gibi korunur", () => {
    const { rev } = send("web", 0, [page("a", { title: "A" }), write("a", "web")]);
    // Ara sunucu aynı sekmenin satırına Mac'in yazdığını ekler; `tab`ı boşaltır.
    sql.run("UPDATE pages SET rev = ?, title = 'Mac', tab = '' WHERE id = 'a'", rev + 1);
    sql.run("UPDATE meta SET value = ? WHERE key = 'rev'", String(rev + 1));
    const gone = { op: "erase", table: "pages", ids: ["a"], seen: rev } as SentOp;
    send("web", rev, [gone]);
    expect(store.changes(0).pages).toHaveLength(1);
    send("web", rev, [page("a", { pinned: true })]);
    send("web", rev, [gone]);
    expect(store.changes(0).pages).toHaveLength(1);
  });

  it("canlıdaki eski defter notlarıyla açılır; eski kayıtta temkinli davranılır, kayıt başına satır artmaz", () => {
    const db = new DatabaseSync(":memory:");
    // Üçüncü sürümün defteri: yeni sütunlar yok.
    const fresh = new Store(sqlOf(db), () => now);
    fresh.receive({ since: 0, batches: [{ id: "x", tab: "web", ops: [page("a", { title: "Eski" }), write("a", "eski yazı"), { op: "put", table: "comments", id: "n", set: { page: "a", text: "not" } } as never] }] }, false);
    for (const table of ["pages", "comments"]) for (const column of ["tab", "other"]) db.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    db.exec("UPDATE meta SET value = '3' WHERE key = 'schema'");
    const old = new Store(sqlOf(db), () => now);
    const { pages, comments, rev } = old.changes(0);
    expect([pages[0]!.title, comments[0]!.text, wordsAt(old.content("a"))]).toEqual(["Eski", "not", "eski yazı"]);
    expect(db.prepare("SELECT value FROM meta WHERE key = 'schema'").get()).toEqual({ value: "4" });
    expect(new Store(sqlOf(db)).changes(0).rev).toBe(rev);
    const say = (id: string, ops: SentOp[]) => old.receive({ since: 0, batches: [{ id, tab: "web", ops }] }, false);
    const changed = () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    say("1", [{ op: "erase", table: "pages", ids: ["a"], seen: 0 } as SentOp]);
    expect(old.changes(0).pages).toHaveLength(1);
    // Yazan yazılırken başka satır yazılmaz: sayfa ve numara.
    const before = changed();
    say("2", [page("a", { pinned: true })]);
    expect(changed() - before).toBe(2);
    say("3", [{ op: "erase", table: "pages", ids: ["a"], seen: old.changes(0).rev } as SentOp]);
    expect(old.changes(0).pages).toEqual([]);
  });

  it("silinen sayfanın notları ve yazısı da silinmiş sayılır; yeniden yazılınca sayılmaz", () => {
    send("mac", 0, [page("a", { title: "A" }), write("a", "yazı"), { op: "put", table: "comments", id: "n", set: { page: "a", text: "not" } } as never]);
    const { rev } = store.changes(0);
    store.apply([{ op: "erase", table: "pages", ids: ["a"] }]);
    expect(store.changes(rev).erased.toSorted()).toEqual([["comments", "n"], ["contents", "a"], ["pages", "a"]]);
    send("web", rev, [page("a", { title: "A" }), write("a", "yeni")]);
    expect(store.changes(rev).erased).toEqual([["comments", "n"]]);
  });

  it("ezilen yazı yanıtta döner; yanıtı kaybolan kayıtta yeniden söylenir", () => {
    const first = send("web", 0, [page("a", { title: "A" }), write("a", "web")]).rev;
    const { rev } = store.changes(0);
    const { kept, conflicts } = send("mac", rev, [write("a", "mac", first - 1)], {}, "aynı");
    expect([kept!.map(({ content }) => JSON.parse(content)), conflicts]).toEqual([[written("web")], ["a"]]);
    const again = send("mac", rev, [write("a", "mac", first - 1)], {}, "aynı");
    expect(again.kept!.map(({ content }) => JSON.parse(content))).toEqual([written("web")]);
    expect(sql.run("SELECT page FROM versions")).toEqual([{ page: "a" }]);
  });

  it("aynı kenar notu iki yerde değişince ezilen, sayfanın geçmişine girer", () => {
    const note = (set: object, was?: object) => ({ op: "put", table: "comments", id: "n", set, ...(was && { was }) }) as unknown as SentOp;
    send("mac", 0, [page("a", { title: "A" }), note({ page: "a", text: "ilk" })]);
    send("web", 0, [note({ text: "web'in notu" })]);
    const { kept } = send("mac", 0, [note({ page: "a", text: "mac'in notu" }, { page: "a", text: "ilk" })]);
    expect(kept![0]!.content).toContain("web'in notu");
    expect(store.changes(0).comments[0]!.text).toBe("mac'in notu");
  });
});

describe("içerikleri toplu alma", () => {
  it("yazısı olmayanı söyler, büyük olanları sonraya bırakır, ilkini her durumda verir", () => {
    const big = "x".repeat(3_000_000);
    store.apply([page("a", { title: "A" }), page("b", { title: "B" }), page("c", { title: "C" }), page("d", { title: "D" }), write("a", big), write("b", big), write("c", "az")]);
    const first = store.contents(["a", "b", "c", "d", "yok"]);
    expect([first.pages.map(({ page }) => page), first.left, first.none]).toEqual([["a"], ["b", "c"].filter((id) => first.left.includes(id)), ["d", "yok"]]);
    expect(first.left).toContain("b");
    expect(store.contents(["b"]).pages[0]!.text).toBe(big);
    expect(() => store.contents(Array.from({ length: 51 }, (_, i) => `p${i}`))).toThrow();
    expect(() => store.contents("a")).toThrow();
  });

  it("alan yüklenirken temizlik yapılmaz; yarım kalan yükleme temizliği 30 günden çok durdurmaz", () => {
    store.fill(true);
    expect(store.clean()).toBe(false);
    now += 31 * 24 * 60 * 60 * 1000;
    expect(store.clean()).toBe(true);
    now += 2 * 24 * 60 * 60 * 1000;
    store.fill(true);
    expect(store.clean()).toBe(false);
    store.fill(false);
    expect(store.clean()).toBe(true);
  });
});

describe("birkaç kayıt bir arada", () => {
  it("ortadaki yazılamayınca istek çökmez; öncekinin yazıldığı söylenir", async () => {
    const world = cloud();
    const browser = new Browser(world);
    await browser.enter("a");
    await browser.post("open");
    const ops = (id: string, set: object) => ({ id, tab: "t", ops: [page(id, set)] });
    const answer = await browser.post("apply", { since: null, via: "t", batches: [ops("bir", { title: "Bir" }), ops("iki", { title: 5 }), ops("uc", { title: "Üç" })] }, { space: "ilk" });
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as { results: { id: string; problem?: { kind: string } }[] }).results.map(({ id, problem }) => [id, problem?.kind])).toEqual([["bir", undefined], ["iki", "invalid"]]);
  });
});

describe("yinelenen ve geç ulaşan web isteği", () => {
  const web = (tab: string, batches: { id: string; ops: SentOp[]; instead?: string[] }[], since = store.rev()) => store.receive({ since, batches: batches.map((each) => ({ tab, ...each })) }, true).answer;
  const note = (id: string, text: string) => ({ op: "put", table: "comments", id, set: { page: "a", text } }) as unknown as SentOp;

  it("tanınan kayıttaki kenar notu bir kez söylenir", () => {
    web("1", [{ id: "sayfa", ops: [page("a", { title: "A" })] }]);
    const since = store.rev();
    web("1", [{ id: "not", ops: [note("n", "bir")] }], since);
    const { news } = web("1", [{ id: "not", ops: [note("n", "bir")] }, { id: "ad", ops: [page("a", { title: "B" })] }], since);
    expect([news!.comments.map(({ text }) => text), news!.pages.map(({ title }) => title)]).toEqual([["bir"], ["B"]]);
  });

  it("tanınan kaydın sildiği, aynı istekte geri geldiyse silinmiş denmez", () => {
    web("1", [{ id: "sayfa", ops: [page("a", { title: "A" }), note("n", "bir")] }]);
    const since = store.rev();
    const gone = { op: "erase", table: "comments", ids: ["n"] } as unknown as SentOp;
    web("1", [{ id: "sil", ops: [gone] }], since);
    const { news } = web("1", [{ id: "sil", ops: [gone] }, { id: "geri", ops: [note("n", "bir")] }], since);
    expect([news!.erased.filter(([table]) => table === "comments"), news!.comments.length]).toEqual([[], 1]);
  });

  it("geride kalmış sekmenin silip geri aldığı kenar notu silinmiş denmez", () => {
    web("1", [{ id: "sayfa", ops: [page("a", { title: "A" }), note("n", "bir")] }]);
    const since = store.rev();
    web("2", [{ id: "ad", ops: [page("a", { title: "B" })] }]);
    const { others } = store.receive({ since, batches: [{ id: "geri", tab: "1", ops: [{ op: "erase", table: "comments", ids: ["n"] } as unknown as SentOp, note("n", "bir")] }] }, true);
    expect([others!.erased, others!.comments.length]).toEqual([[], 1]);
  });

  it("tanınan kayıtla aynı istekte yazılan sayfanın yazanı söylenmez; sekme ekrandakini kayıttaki sanmasın", () => {
    web("1", [{ id: "sayfa", ops: [page("a", { title: "A" })] }]);
    const since = store.rev();
    web("1", [{ id: "yeni", ops: [write("a", "yeni")] }], since);
    const { news, written: now } = web("2", [{ id: "eski", ops: [write("a", "eski")] }, { id: "yeni", ops: [write("a", "yeni")] }], since);
    expect([news!.contents.map(([id, , tab]) => [id, tab]), now]).toEqual([[["a", ""]], []]);
  });

  it("yerine başkası geçmiş kaydın geç ulaşan isteği yazılmaz", () => {
    web("1", [{ id: "sayfa", ops: [page("a", { title: "A" })] }]);
    web("1", [{ id: "yeni", instead: ["eski"], ops: [write("a", "yeni")] }]);
    const rev = store.rev();
    web("1", [{ id: "eski", ops: [write("a", "eski")] }]);
    expect([store.rev(), wordsAt(store.content("a")!)]).toEqual([rev, "yeni"]);
  });

  it("ilk kaydı geç ulaşan sayfa, sonradan yazılan adı sessizce ezmez", () => {
    web("1", [{ id: "bir", ops: [page("a", { title: "İlk", created_at: 5 })] }]);
    web("2", [{ id: "iki", ops: [{ op: "put", table: "pages", id: "a", set: { title: "Sonraki" }, was: { title: "İlk" } } as unknown as SentOp] }]);
    web("3", [{ id: "uc", ops: [page("a", { title: "İlk", created_at: 5 })] }]);
    expect([store.snapshot().pages[0]!.title, ...store.ofPage("versions", "a").map(({ title }) => title)]).toContain("Sonraki");
  });
});
