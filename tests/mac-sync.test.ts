// @vitest-environment node
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { erase, OLD, put, type Setup, setup, type State, write } from "./mac-sync";

/* `npm run test:sync` ile çalışır: Rust örneğinin derlenmiş olması gerekir. */
const ready = process.env.MINDFERN_SYNC !== undefined;

let all: Setup | undefined;
afterEach(async () => {
  vi.useRealTimers();
  await all?.close();
  all = undefined;
});
/** Yeni kimlikli alan; aynı `wrangler dev` üstünde denemeler birbirine karışmaz. */
const newSpace = () => `d-${crypto.randomUUID()}`.slice(0, 40);

/** Bağlanmış ve eşitlenmiş Mac ile aynı alanı açmış tarayıcı. */
async function linked(...ops: object[]) {
  all = await setup("bir");
  const [mac] = all.macs;
  const space = newSpace();
  await mac!.apply(put("a", { title: "Sayfa", position: "a0" }), write("a", ["ilk"]), ...ops);
  await mac!.bind(space);
  expect((await mac!.sync()).end).toBe("done");
  await all.web.open(space);
  return { ...all, mac: mac!, space };
}
const even = async ({ mac, web }: { mac: { state(): Promise<unknown> }; web: { state(): Promise<unknown> } }) => expect(await mac.state()).toEqual(await web.state());

/** Büyük hâllerde yalnız ayrı olan kayıtların adı yazılır. */
const same = (here: State, there: State) => {
  const ids = (key: "pages" | "contents") => [...new Set([...Object.keys(here[key]), ...Object.keys(there[key])])].filter((id) => !isDeepStrictEqual(here[key][id as never], there[key][id as never]));
  expect({ pages: ids("pages"), contents: ids("contents") }).toEqual({ pages: [], contents: [] });
};

describe.skipIf(!ready)("Mac ve web", () => {
  it("bağlı olmayan alandan tek istek çıkmaz, veritabanına tek satır eklenmez", async () => {
    all = await setup("bir");
    const [mac] = all.macs;
    await mac!.apply(put("a", { title: "Sayfa" }), write("a", ["ilk"]));
    const look = async () => ({ tables: await mac!.sql("SELECT name, sql FROM sqlite_schema ORDER BY name"), rev: await mac!.sql("SELECT * FROM meta"), changes: await mac!.sql("SELECT total_changes()"), version: await mac!.sql("PRAGMA user_version"), data: await mac!.sql("PRAGMA data_version") });
    const before = await look();
    all.road.asked = [];
    expect((await mac!.pass()).end).toBe("unlinked");
    await mac!.unlink();
    await mac!.resume();
    expect((await mac!.pass()).end).toBe("unlinked");
    expect(all.road.asked).toEqual([]);
    expect(await look()).toEqual(before);
    expect(JSON.stringify(before.tables)).not.toContain("cloud");
  });

  it("ilk yükleme: iki yan aynıdır, sonra hiçbir şey gidip gelmez", async () => {
    const all = await linked(put("b", { title: "Alt", parent: "a", props: { x: 1.5 } }), write("b", ["alt yazı"], ["a"]), put("n", { page: "a", text: "not", created_at: 5 }, "comments"), put("trashDays", { value: 30 }, "settings"), put("plugs", { value: { komut: "GIZLI" } }, "settings"), put("access", { value: { hepsi: true } }, "settings"));
    await even(all);
    expect((await all.web.post<{ settings: Record<string, unknown> }>("open")).settings).not.toHaveProperty("plugs");
    expect(JSON.stringify(all.road.bodies)).not.toContain("GIZLI");
    all.road.asked = [];
    expect((await all.mac.pass()).end).toBe("done");
    expect(all.road.asked).toEqual(["changes"]);
  });

  it("web'de yazılan Mac'e, Mac'te yazılan web'e gelir; geçmişe gereksiz kopya girmez", async () => {
    const all = await linked();
    const { mac, web } = all;
    await web.write("a", ["ilk", "web"]);
    web.notes.putPages([{ id: "a", set: { title: "Web adı" } }]);
    await web.sync();
    const { news } = await mac.sync();
    expect([news.pages, news.contents, news.conflicts]).toEqual([["a"], ["a"], []]);
    expect(await mac.words("a")).toEqual(["ilk", "web"]);
    await mac.apply(write("a", ["ilk", "web", "mac"]));
    await mac.sync();
    await web.sync();
    expect(await web.words("a")).toEqual(["ilk", "web", "mac"]);
    await even(all);
    expect(web.told).toEqual([]);
  });

  it("aynı sayfa iki yerde değişince kaybeden yazı iki geçmişe de girer", async () => {
    const all = await linked();
    const { mac, web } = all;
    await web.write("a", ["web'in yazısı"]);
    web.notes.putPages([{ id: "a", set: { title: "Web adı" } }]);
    await web.sync();
    await mac.apply(write("a", ["mac'in yazısı"]), put("a", { title: "Mac adı" }));
    expect((await mac.sync()).news.conflicts).toEqual(["a"]);
    await web.sync();
    await even(all);
    expect(await web.words_("a")).toEqual(["mac'in yazısı"]);
    for (const history of [await mac.history("a"), await web.history("a")]) {
      expect(history.flatMap(({ words }) => words)).toContain("web'in yazısı");
      expect(history.map(({ title }) => title)).toContain("Web adı");
    }
  });

  it.skipIf(OLD)("Mac'in yazısı web'de ezilince Mac'in geçmişine de girer; başlık, satır değeri ve not da", async () => {
    const all = await linked(put("s", { title: "Satır", parent: "a", props: { x: "ilk değer" } }), put("n", { page: "a", text: "ilk not", created_at: 5 }, "comments"));
    const { mac, web } = all;
    // İkisi de internetsizken yazar; önce Mac, sonra web bağlanır.
    await mac.apply(write("a", ["mac'in yazısı"]), put("a", { title: "Mac adı" }), put("s", { props: { x: "mac'in değeri" } }), put("n", { text: "mac'in notu" }, "comments"));
    await web.write("a", ["web'in yazısı"]);
    web.notes.putPages([{ id: "a", set: { title: "Web adı" } }, { id: "s", set: { props: { x: "web'in değeri" } } }]);
    web.outbox.add([{ ...put("n", { text: "web'in notu" }, "comments"), was: { text: "ilk not" } } as never]);
    await mac.sync();
    await web.sync();
    const { news } = await mac.sync();
    await even(all);
    expect(await mac.words("a")).toEqual(["web'in yazısı"]);
    expect(news.conflicts).toEqual(["a", "s"]);
    for (const side of [mac, web]) {
      const history = await side.history("a");
      expect(history.flatMap(({ words }) => words)).toEqual(expect.arrayContaining(["mac'in yazısı", "mac'in notu"]));
      expect(history.map(({ title }) => title)).toContain("Mac adı");
      expect(JSON.stringify(await side.history("s"))).toContain("mac'in değeri");
    }
    // Bir kez girer; sonraki turlar yinelemez.
    const count = (await mac.history("a")).length;
    await web.write("a", ["web'in yazısı", "sürüyor"]);
    await web.sync();
    expect((await mac.sync()).news.conflicts).toEqual([]);
    expect((await mac.history("a")).length).toBe(count);
  });

  it.skipIf(OLD)("ezilen büyük bir sayfa habere sığmasa da arkasındaki küçük sayfa söylenir", async () => {
    const big = ["b1", "b2", "b3"];
    const { mac, web } = await linked(...[...big, "z"].map((id) => put(id, { title: id })));
    const ids = [...big, "z"];
    await mac.apply(...ids.map((id) => write(id, [id === "z" ? "küçük" : id.repeat(1_600_000)])));
    await mac.sync();
    // Eski hâlin üstüne yazan sekme; kendi zamanlayıcısı olmadığı için sıra, bilgisayar yavaşken de değişmez.
    for (const id of ids) await web.post("apply", { via: "z", since: null, batches: [{ id: crypto.randomUUID(), tab: "z", ops: [{ ...write(id, ["web'in yazısı"]), base: 0 }] }] });
    const { news } = await mac.sync();
    expect(news.conflicts).toContain("z");
    expect(news.conflicts.length).toBeLessThan(ids.length);
    expect((await mac.history("z")).flatMap(({ words }) => words)).toContain("küçük");
    for (const id of ids) expect((await web.history(id)).length).toBeGreaterThan(0);
  }, 30_000);

  it("Mac başka bir şey gönderirken öğrense de ezilen yazısı geçmişine girer", async () => {
    const all = await linked(put("b", { title: "Öbür" }));
    const { mac, web } = all;
    await mac.apply(write("a", ["mac'in yazısı"]));
    await web.write("a", ["web'in yazısı"]);
    await mac.sync();
    await web.sync();
    await mac.apply(put("b", { title: "Öbürü de değişti" }));
    expect((await mac.sync()).news.conflicts).toEqual(["a"]);
    expect((await mac.history("a")).flatMap(({ words }) => words)).toContain("mac'in yazısı");
    await even(all);
  });

  it.skipIf(OLD)("ezilen yazı web'in geçmişinde önceden varsa da Mac'e söylenir", async () => {
    const { mac, web } = await linked();
    const send = (op: object) => web.post("apply", { via: "z", since: null, batches: [{ id: crypto.randomUUID(), tab: "z", ops: [op] }] });
    await mac.apply(write("a", ["mac'in yazısı"]));
    await mac.sync();
    await send({ op: "keep", id: "a" });
    await mac.apply(put("a", { title: "Mac adı" }));
    await mac.sync();
    await send({ ...write("a", ["web'in yazısı"]), base: 0 });
    await mac.sync();
    expect(await mac.words("a")).toEqual(["web'in yazısı"]);
    expect((await mac.history("a")).flatMap(({ words }) => words)).toContain("mac'in yazısı");
  });

  it("yazılandan vazgeçilince web'deki hâl alınır; iki yan ayrı kalmaz", async () => {
    const all = await linked(put("s", { title: "Satır", props: { x: "1" } }));
    const { mac, web, road } = all;
    await web.write("a", ["web"]);
    web.notes.putPages([{ id: "a", set: { title: "Web adı" } }, { id: "s", set: { props: { x: "web" } } }]);
    await web.sync();
    await mac.apply(write("a", ["mac"]), put("a", { title: "Mac adı" }), put("s", { props: { x: "mac" } }));
    // Web'dekiler öğrenilir ama kayıt daha gitmemiştir: ilk istekte kayıt boştur, o sırada burada yazılır.
    await mac.run("UPDATE cloud SET seen = (SELECT value FROM meta WHERE key = 'rev')");
    road.trouble = (work) => (work === "apply" ? "request" : undefined);
    await mac.pass();
    road.trouble = () => undefined;
    expect(await mac.sql("SELECT kind, id FROM cloud_unseen ORDER BY kind, id")).toEqual([["contents", "a"], ["pages", "a"], ["pages", "s"]]);
    await mac.apply(write("a", ["ilk"]), put("a", { title: "Sayfa" }), put("s", { props: { x: "1" } }));
    expect((await mac.sync()).end).toBe("done");
    await even(all);
    expect([await mac.words("a"), (await mac.page("a"))![0]]).toEqual([["web"], "Web adı"]);
  });

  it("web'de görülmemiş bir şey varken silinen sayfa ve not kaybolmaz", async () => {
    const all = await linked(put("n", { page: "a", text: "ilk not" }, "comments"));
    const { mac, web } = all;
    await web.write("a", ["ilk", "görülmedi"]);
    web.outbox.add([put("n", { text: "web'in notu" }, "comments") as never]);
    await web.sync();
    await mac.apply(write("a", ["mac"]), put("n", { text: "mac'in notu" }, "comments"));
    await mac.run("UPDATE cloud SET seen = (SELECT value FROM meta WHERE key = 'rev')");
    await mac.pass();
    await mac.apply(erase(["n"], "comments"));
    await mac.sync();
    expect(await mac.sql("SELECT text FROM comments")).toEqual([["web'in notu"]]);
    await mac.apply(erase(["a"]));
    await mac.sync();
    await even(all);
    expect(await web.words_("a")).toEqual(["ilk", "görülmedi"]);
  });

  it("aynı satırın ayrı alanları birleşir", async () => {
    const all = await linked(put("s", { title: "Satır", props: { x: "1", y: "1" } }));
    const { mac, web } = all;
    web.notes.putPages([{ id: "s", set: { props: { x: "web", y: "1" } } }]);
    await web.sync();
    await mac.apply(put("s", { props: { x: "1", y: "mac" }, pinned: true }));
    expect((await mac.sync()).news.conflicts).toEqual([]);
    await web.sync();
    await even(all);
    expect(JSON.parse((await mac.page("s"))![3]!)).toEqual({ x: "web", y: "mac" });
  });

  for (const lost of ["request", "answer"] as const)
    it(`her istek bir kez kesilir (${lost}): çift kayıt olmaz, sonuç değişmez`, async () => {
      const all = await linked();
      const { mac, web, road } = all;
      const cut = new Set<string>();
      road.trouble = (work, body) => {
        const key = `${work} ${JSON.stringify(body.batches ?? body)}`;
        return cut.has(key) ? undefined : (cut.add(key), lost);
      };
      await web.write("a", ["web"]);
      await web.sync();
      await mac.apply(write("a", ["mac"]), put("yeni", { title: "Yeni" }), write("yeni", ["yeni yazı"]), put("n", { page: "yeni", text: "not" }, "comments"));
      let tries = 0;
      const [conflicts] = [new Set<string>()];
      for (let end = ""; end !== "done"; tries++) {
        const done = await mac.sync();
        end = done.end;
        for (const page of done.news.conflicts) conflicts.add(page);
        expect(["done", "failed:offline"]).toContain(end);
      }
      expect(tries).toBeGreaterThan(1);
      await web.sync();
      await even(all);
      expect([...conflicts]).toEqual(["a"]);
      for (const history of [await mac.history("a"), await web.history("a")]) expect(history.filter(({ words }) => words[0] === "web")).toHaveLength(1);
      expect(new Set(road.bodies.filter(({ work }) => work === "apply").map(({ body }) => (body.batches as { id: string }[])[0]!.id)).size).toBeLessThan(6);
    });

  it("yanıt beklenirken yazılan gönderilmiş sayılmaz", async () => {
    const all = await linked();
    const { mac, web, road, program } = all;
    await mac.apply(write("a", ["birinci"]));
    // Bekleyen istek sürerken örnek program başka iş alamaz; aynı dosyaya ikinci bir program yazar.
    const { Mac, Program } = await import("./mac-sync");
    const other = new Program(road);
    const second = new Mac(other, "bir", web.who);
    let done = false;
    road.trouble = (work) =>
      work === "apply" && !done
        ? async () => {
            done = true;
            await other.ask({ do: "open", mac: "bir", dir: `${program.dir}/bir` });
            await second.apply(write("a", ["birinci", "ikinci"]), put("a", { title: "Arada" }));
          }
        : undefined;
    expect((await mac.sync()).end).toBe("done");
    await other.close();
    await web.sync();
    await even(all);
    expect([await web.words("a"), web.notes.page("a")!.title]).toEqual([["birinci", "ikinci"], "Arada"]);
  });

  it("burada silinen, orada değişmişse geri gelir; değişmemişse orada da silinir", async () => {
    const all = await linked(put("b", { title: "Öbürü" }), write("b", ["b yazısı"]), put("n", { page: "a", text: "eski not" }, "comments"));
    const { mac, web } = all;
    await web.write("a", ["ilk", "görülmedi"]);
    await web.sync();
    await mac.apply(erase(["a", "b"]));
    expect((await mac.sync()).news.revived).toEqual(["a"]);
    await web.sync();
    await even(all);
    expect(await mac.words("a")).toEqual(["ilk", "görülmedi"]);
    expect(await mac.sql("SELECT text FROM comments")).toEqual([["eski not"]]);
    expect([await mac.page("b"), web.notes.page("b")]).toEqual([undefined, undefined]);
  });

  it("burada silinen sayfaya orada yalnız not yazılmışsa sayfa yine geri gelir", async () => {
    const all = await linked();
    const { mac, web } = all;
    web.outbox.add([put("n", { page: "a", parent: null, anchor: null, text: "web notu", created_at: 1, resolved_at: null }, "comments") as never]);
    await web.sync();
    await mac.apply(erase(["a"]));
    await mac.sync();
    await even(all);
    expect([await mac.words("a"), await mac.sql("SELECT text FROM comments")]).toEqual([["ilk"], [["web notu"]]]);
  });

  it("orada silinen, burada değişmişse yeniden gönderilir; değişmemişse burada da silinir", async () => {
    const all = await linked(put("b", { title: "Öbürü" }), write("b", ["b yazısı"]), put("n", { page: "a", text: "not" }, "comments"), put("c", { title: "Notlu" }));
    const { mac, web } = all;
    web.notes.erasePages(["a", "b", "c"]);
    await web.sync();
    await mac.apply(write("a", ["ilk", "mac'te yazıldı"]), put("n2", { page: "c", text: "yeni not" }, "comments"));
    const { news } = await mac.sync();
    expect([news.revived, news.erased]).toEqual([["a", "c"], ["b"]]);
    await web.sync();
    await even(all);
    expect([await web.words("a"), await mac.page("b")]).toEqual([["ilk", "mac'te yazıldı"], undefined]);
    expect((await web.state()).comments.map(({ text }) => text)).toEqual(["not", "yeni not"]);
  });

  it("bağlantısız tarayıcı sayfayı kalıcı silerse Mac'in o arada yazdığı kaybolmaz", async () => {
    const all = await linked(put("b", { title: "B" }), write("b", ["b"]));
    const { mac, web } = all;
    // Tarayıcı bağlantısız: silme giden kutusunda bekler.
    web.notes.erasePages(["a", "b"]);
    await web.notes.saver.flush();
    await mac.apply(write("a", ["ilk", "mac'te yazıldı"]));
    await mac.sync();
    await web.sync();
    await mac.sync();
    await even(all);
    expect([await mac.words("a"), await web.words("a"), await mac.page("b")]).toEqual([["ilk", "mac'te yazıldı"], ["ilk", "mac'te yazıldı"], undefined]);
  });

  for (const lost of [false, true])
    it(`tarayıcının ezdiği yazıyı görmemiş Mac sayfayı kalıcı silemez; yazıyı alır, yeniden silerse silinir${lost ? " (yanıt kaybolsa da)" : ""}`, async () => {
      all = await setup("bir", "iki");
      const [one, two] = [all.macs[0]!, all.macs[1]!];
      const { web, road } = all;
      const space = newSpace();
      await one.apply(put("p", { title: "P" }), write("p", ["ilk"]));
      await one.bind(space);
      await one.sync();
      await web.open(space);
      await two.bind(space, true);
      await two.sync();
      // Tarayıcı, öbür Mac'in az önce yazdığını görmeden yazar: o yazı yalnız sunucunun geçmişine girer.
      await web.write("p", ["web"]);
      await two.apply({ ...write("p", ["ezilen"]), ...(await two.base("p")) });
      await two.sync();
      await web.outbox.send();
      await one.sync();
      expect(await one.words("p")).toEqual(["web"]);
      await one.apply(erase(["p"]));
      if (lost) {
        road.trouble = (work) => (work === "apply" ? "answer" : undefined);
        expect((await one.pass()).end).toBe("failed:offline");
        road.trouble = () => undefined;
      }
      const { news } = await one.sync();
      expect([news.revived, news.conflicts]).toEqual([["p"], ["p"]]);
      expect(await one.words("p")).toEqual(["web"]);
      expect((await one.history("p")).flatMap(({ words }) => words)).toContain("ezilen");
      await two.sync();
      same(await one.state(), await web.state());
      // Artık görmüştür.
      await one.apply(erase(["p"]));
      await one.sync();
      await two.sync();
      expect((await web.state()).pages).toEqual([]);
      expect([await one.page("p"), await two.page("p")]).toEqual([undefined, undefined]);
    });

  it("çöpten çıkarılan sayfa o sırada web'de kalıcı silinmişse kaybolmaz", async () => {
    const all = await linked(put("b", { title: "Çöpteki", trashed_at: 5 }), write("b", ["çöpteki yazı"]));
    const { mac, web } = all;
    web.notes.erasePages(["b"]);
    await web.sync();
    await mac.apply(put("b", { trashed_at: null }));
    await mac.sync();
    await even(all);
    expect(await web.words_("b")).toEqual(["çöpteki yazı"]);
  });

  it("birbirinin altına taşınan sayfalar eşitlemeyi durdurmaz", async () => {
    const all = await linked(put("b", { title: "B" }));
    const { mac, web } = all;
    web.notes.putPages([{ id: "b", set: { parent: "a" } }]);
    await web.sync();
    await mac.apply(put("a", { parent: "b" }), write("b", ["b'nin yazısı"]));
    expect((await mac.sync()).end).toBe("done");
    await web.sync();
    await even(all);
    expect([(await mac.page("a"))![1], (await mac.page("b"))![1], await web.words_("b")]).toEqual([null, "a", ["b'nin yazısı"]]);
  });

  it("gelen taşıma, daha gitmemiş taşımayla döngü yaparsa sayfalar ağaçtan kaybolmaz", async () => {
    const all = await linked(put("b", { title: "B" }), put("c", { title: "C" }));
    const { mac, web } = all;
    web.notes.putPages([{ id: "b", set: { parent: "a" } }]);
    await web.sync();
    await mac.apply(put("a", { parent: "c" }), put("c", { parent: "b" }));
    // Taşımalar gönderilmeden önce web'deki gelir.
    await mac.run("UPDATE cloud SET seen = (SELECT value FROM meta WHERE key = 'rev')");
    expect((await mac.pass()).news.moved.length).toBeGreaterThan(0);
    const up = new Map((await mac.sql<[string, string | null][]>("SELECT id, parent FROM pages")).map(([id, parent]) => [id, parent]));
    for (const id of up.keys()) {
      let depth = 0;
      for (let at: string | null | undefined = id; at; at = up.get(at)) expect(++depth).toBeLessThan(4);
    }
    await mac.apply(write("a", ["ilk", "sonra"]));
    expect((await mac.sync()).end).toBe("done");
    await web.sync();
    await even(all);
  });

  it("yalnız sırası değişen taşımalar döngü sanılmaz", async () => {
    const all = await linked(put("b", { title: "B", parent: "a" }), put("c", { title: "C", parent: "b" }));
    const { mac, web } = all;
    // a > b > c iken c > b > a olur.
    await mac.apply(put("c", { parent: null }), put("b", { parent: "c" }), put("a", { parent: "b" }));
    const { end, news } = await mac.sync();
    expect([end, news.moved]).toEqual(["done", []]);
    await web.sync();
    await even(all);
    web.notes.putPages([{ id: "a", set: { parent: null } }]);
    web.notes.putPages([{ id: "b", set: { parent: "a" } }]);
    web.notes.putPages([{ id: "c", set: { parent: "b" } }]);
    await web.sync();
    expect((await mac.sync()).news.moved).toEqual([]);
    await even(all);
  });

  it("sunucunun almadığı tek kayıt öbürlerini durdurmaz, değişince yeniden denenir", async () => {
    const all = await linked();
    const { mac, web } = all;
    let deep: unknown = "dip";
    for (let i = 0; i < 122; i++) deep = [deep];
    const many = Array.from({ length: 40 }, (_, i) => put(`s${i}`, { title: `S${i}` }));
    await mac.apply(...many.slice(0, 20), put("derin", { title: "Derin", props: { deep } }), write("derin", ["derin yazı"]), put("n", { page: "derin", text: "derin not" }, "comments"), ...many.slice(20));
    await mac.apply(put("koca", { title: "Koca" }), write("koca", ["x".repeat(7_600_000)]));
    expect((await mac.sync()).end).toBe("done");
    expect((await mac.stuck()).map(([kind, id]) => [kind, id])).toEqual([["contents", "koca"], ["pages", "derin"]]);
    expect((await web.state()).pages).toHaveLength(42);
    all.road.asked = [];
    await mac.pass();
    expect(all.road.asked).toEqual(["changes"]);
    await mac.apply(put("derin", { props: null }), write("koca", ["kısa"]));
    expect((await mac.sync()).end).toBe("done");
    expect(await mac.stuck()).toEqual([]);
    await even(all);
  }, 30_000);

  it("401, 409, 429 ve 5xx: hiçbir şey kaybolmaz, bağ kopmaz", async () => {
    const all = await linked();
    const { mac, web, road } = all;
    await mac.apply(write("a", ["ilk", "bekleyen"]));
    const say = async (status: number, body = "", headers = {}) => {
      road.trouble = () => ({ status, body, headers });
      const { end, wait } = await mac.pass();
      return [end, wait];
    };
    expect(await say(429, "", { "retry-after": "120" })).toEqual(["failed:busy", 120]);
    expect(await say(429, "", { "retry-after": "99999999" })).toEqual(["failed:busy", 3600]);
    expect(await say(409, "{}")).toEqual(["failed:busy", 2]);
    for (const status of [500, 502, 503, 520]) expect((await say(status, "<html>hata</html>"))[0]).toBe("failed:busy");
    expect((await say(401, '{"kind":"signedOut"}'))[0]).toBe("failed:signedOut");
    expect((await say(401, "<html>otel ağı</html>"))[0]).toBe("failed:offline");
    expect((await say(200, "<html>otel ağı</html>"))[0]).toBe("failed:offline");
    expect((await say(200, "{}"))[0]).toBe("failed:offline");
    expect((await say(200, "null"))[0]).toBe("failed:offline");
    road.trouble = () => undefined;
    expect(await mac.sql("SELECT state FROM cloud")).toEqual([["on"]]);
    expect((await mac.sync()).end).toBe("done");
    await web.sync();
    await even(all);
    // Oturum gerçekten kapatılınca da yazılanlar durur; yeniden bağlanınca gider.
    const [device] = await web.post<{ id: string }[]>("devices", {}, "");
    await web.post("leaveDevice", { id: device!.id }, "");
    await mac.apply(write("a", ["ilk", "bekleyen", "çıkışta yazıldı"]));
    expect((await mac.pass()).end).toBe("failed:signedOut");
    mac.token = await web.connect();
    expect((await mac.sync()).end).toBe("done");
    expect(await web.words_("a")).toEqual(["ilk", "bekleyen", "çıkışta yazıldı"]);
  });

  it("saatin yanlış olması kimin yazısının kalacağını değiştirmez", async () => {
    const all = await linked();
    const { mac, web } = all;
    const YEAR = 365 * 24 * 3600 * 1000;
    // Mac'in saati on yıl geri, web'inki doğru: kayıtların bütün zamanları kayar.
    for (const shift of [-10 * YEAR, 10 * YEAR]) {
      await web.write("a", [`web ${shift}`]);
      await web.sync();
      await mac.apply(write("a", [`mac ${shift}`]));
      await mac.run(`UPDATE pages SET changed_at = changed_at + ${shift}, edited_at = edited_at + ${shift}; UPDATE versions SET changed_at = changed_at + ${shift}; UPDATE cloud SET last = last + ${shift}, day = day + ${shift}`);
      expect((await mac.sync()).news.conflicts).toEqual(["a"]);
      await web.sync();
      await even(all);
      expect(await web.words_("a")).toEqual([`mac ${shift}`]);
      for (const history of [await mac.history("a"), await web.history("a")]) expect(history.flatMap(({ words }) => words)).toContain(`web ${shift}`);
    }
  });

  it("açık editör, az önce inen yazının üstüne eskisini yazarsa inen yazı iki geçmişe girer", async () => {
    const all = await linked();
    const { mac, web } = all;
    const base = await mac.base("a");
    // Web'in geçmişine az önce bir sürüm girmiştir: olağan yazma bir süre yenisini eklemez, yalnız çakışma ekler.
    await web.write("a", ["ilk", "ara"]);
    await web.sync();
    await web.write("a", ["ilk", "web'den inen"]);
    web.notes.putPages([{ id: "a", set: { title: "Web adı" } }]);
    await web.sync();
    await mac.sync();
    // Editör eski hâli görüyordu.
    await mac.apply({ ...write("a", ["ilk", "editörde yazılan"]), ...base }, { ...put("a", { title: "Editör adı" }), was: { title: "Sayfa" } });
    expect((await mac.history("a")).flatMap(({ words }) => words)).toContain("web'den inen");
    expect((await mac.sync()).news.conflicts).toEqual(["a"]);
    await web.sync();
    await even(all);
    expect(await web.words("a")).toEqual(["ilk", "editörde yazılan"]);
    for (const history of [await mac.history("a"), await web.history("a")]) {
      expect(history.flatMap(({ words }) => words)).toContain("web'den inen");
      expect(history.map(({ title }) => title)).toContain("Web adı");
    }
    // Yeni hâli görerek yazan çakışma değildir.
    const next = await mac.base("a");
    await web.write("a", ["ilk", "editörde yazılan", "web"]);
    await web.sync();
    await mac.sync();
    const seen = await mac.base("a");
    expect(seen.base).toBeGreaterThan(next.base);
    await mac.apply({ ...write("a", ["ilk", "editörde yazılan", "web", "mac"]), ...seen });
    expect((await mac.sync()).news.conflicts).toEqual([]);
  });

  it("kenar notunu eski hâlinden kapatmak web'de düzeltilen metni geri almaz", async () => {
    const all = await linked();
    const { mac, web } = all;
    const note = { page: "a", parent: null, anchor: null, text: "ilk", created_at: 1, resolved_at: null };
    await mac.apply(put("n", note, "comments"));
    await mac.sync();
    await web.sync();
    web.outbox.add([put("n", { ...note, text: "web'de düzeltildi" }, "comments") as never]);
    await web.sync();
    await mac.sync();
    // Ekran web'in düzelttiğini daha görmemişti; arayüz notu bütünüyle yazar.
    await mac.apply({ ...put("n", { ...note, resolved_at: 7 }, "comments"), was: note });
    expect(await mac.sql("SELECT text, resolved_at FROM comments")).toEqual([["web'de düzeltildi", 7]]);
    await mac.sync();
    await web.sync();
    await even(all);
  });

  for (const shape of ["aynı sütunlar", "tanınmayan sütunlar"])
    it(`eşitleme kayıtları daha yeni sürümdense notlar yine okunur ve yazılır (${shape})`, async () => {
      const { mac, web, road } = await linked();
      const base = await mac.base("a");
      for (const word of ["ara", "görülmeyen"]) {
        await web.write("a", ["ilk", word]);
        await web.sync();
        await mac.sync();
      }
      await mac.run("UPDATE cloud SET v = 99");
      if (shape !== "aynı sütunlar") for (const [table, from] of [["cloud", "born"], ["cloud_contents", "taken"], ["cloud_contents", "wanted"], ["cloud_base", "id"]]) await mac.run(`ALTER TABLE ${table} RENAME COLUMN ${from} TO yeni_${from}`);
      expect(await mac.words("a")).toEqual(["ilk", "görülmeyen"]);
      await mac.apply({ ...write("a", ["ilk", "mac"]), ...base }, { ...put("a", { title: "Mac adı" }), was: { title: "Sayfa" } }, put("yeni", { title: "Yeni" }), write("yeni", ["yeni yazı"]));
      expect([await mac.words("a"), (await mac.page("a"))![0], await mac.words("yeni")]).toEqual([["ilk", "mac"], "Mac adı", ["yeni yazı"]]);
      // Kayıtlar okunabiliyorsa görülmeyen yazı yine korunur.
      if (shape === "aynı sütunlar") expect((await mac.history("a")).flatMap(({ words }) => words)).toContain("görülmeyen");
      road.asked = [];
      await mac.pass().catch(() => undefined);
      expect(road.asked).toEqual([]);
    });

  it("yalnız yazı ezildiğinde de sunucu çakışmayı görür", async () => {
    const { mac, web } = await linked();
    const base = await mac.base("a");
    await web.write("a", ["ilk", "ara"]);
    await web.sync();
    await web.write("a", ["ilk", "web'den inen"]);
    await web.sync();
    await mac.sync();
    await mac.apply({ ...write("a", ["ilk", "editörde yazılan"]), ...base });
    expect((await mac.sync()).news.conflicts).toEqual(["a"]);
    for (const history of [await mac.history("a"), await web.history("a")]) expect(history.flatMap(({ words }) => words)).toContain("web'den inen");
  });

  it("izsiz eksilen kayıt silme değildir; yeni başlayan veritabanı web'i silmez", async () => {
    const all = await linked(put("b", { title: "B", parent: "a" }), write("b", ["b yazısı"]), put("n", { page: "a", text: "not" }, "comments"), put("trashDays", { value: 30 }, "settings"));
    const { mac, web } = all;
    const before = await web.state();
    await mac.run("PRAGMA foreign_keys = ON; DELETE FROM pages; DELETE FROM settings;");
    all.road.bodies = [];
    expect((await mac.sync()).end).toBe("done");
    expect(JSON.stringify(all.road.bodies)).not.toContain('"erase"');
    expect(await web.state()).toEqual(before);
    await even(all);
    await mac.run("DELETE FROM contents");
    await mac.sync();
    await even(all);
    await mac.close();
    await mac.open({ fresh: true });
    all.road.asked = [];
    expect((await mac.pass()).end).toBe("unlinked");
    expect([all.road.asked, await web.state()]).toEqual([[], before]);
  });

  it("toplu silme iki yönde de sorulmadan yayılmaz", async () => {
    const pages = Array.from({ length: 80 }, (_, i) => [put(`t${i}`, { title: `T${i}` }), write(`t${i}`, [`yazı ${i}`])]).flat();
    const ids = Array.from({ length: 60 }, (_, i) => `t${i}`);
    const all = await linked(...pages);
    const { mac, web } = all;
    web.notes.erasePages(ids);
    await web.sync();
    expect((await mac.sync()).end).toBe("asking:in:60");
    expect((await mac.pass()).end).toBe("stopped:brake-in");
    expect(await mac.sql("SELECT count(*) FROM pages")).toEqual([[81]]);
    await mac.resume();
    expect((await mac.sync({ brake: "keep" })).end).toBe("done");
    await web.sync();
    await even(all);
    expect((await web.state()).pages).toHaveLength(81);

    await mac.apply(erase(ids));
    expect((await mac.sync()).end).toBe("asking:out:60");
    expect((await web.state()).pages).toHaveLength(81);
    await mac.resume();
    expect((await mac.sync({ brake: "keep" })).end).toBe("done");
    await even(all);
    expect(await mac.words("t5")).toEqual(["yazı 5"]);
    await mac.apply(erase(ids));
    expect((await mac.sync()).end).toBe("asking:out:60");
    await mac.resume();
    expect((await mac.sync({ brake: "erase" })).end).toBe("done");
    await web.sync();
    await even(all);
    expect((await web.state()).pages).toHaveLength(21);
    // Çöptekiler sayılmaz, azı sorulmaz.
    await mac.apply(erase(["t70", "t71"]));
    expect((await mac.sync()).end).toBe("done");
  });

  it("silinen, başka hesaba ait ya da tanınmayan alana hiçbir şey gitmez, yereldeki silinmez", async () => {
    const all = await linked();
    const { mac, web, space, road } = all;
    await mac.apply(write("a", ["ilk", "sonra"]));
    road.asked = [];
    const { Mac } = await import("./mac-sync");
    const stranger = new Mac(all.program, "bir", "f".repeat(64));
    stranger.token = mac.token;
    expect([(await stranger.pass()).end, road.asked]).toEqual(["stopped:owner", []]);
    await mac.run("UPDATE cloud SET born = 'baska'");
    expect((await mac.pass()).end).toBe("stopped:other");
    // Gönderilecek bir şey yokken de anlaşılır: yoksa başka bir defterin boşluğu buradakileri sildirebilirdi.
    await mac.run("DELETE FROM cloud_sending; UPDATE cloud SET seen = (SELECT value FROM meta WHERE key = 'rev')");
    await mac.resume();
    expect((await mac.pass()).end).toBe("stopped:other");
    await mac.apply(write("a", ["ilk", "sonra"]));
    expect(await web.words_("a")).toEqual(["ilk"]);
    const born = (await web.post<{ born: string }>("changes", { since: 0 })).born;
    await mac.run(`UPDATE cloud SET born = '${born}', since = since + 1000`);
    await mac.resume();
    expect((await mac.pass()).end).toBe("stopped:behind");
    expect(await web.words_("a")).toEqual(["ilk"]);
    await mac.run("UPDATE cloud SET since = since - 1000");
    await mac.resume();
    expect((await mac.sync()).end).toBe("done");
    await web.post("delete", { id: space, from: "ilk" }, "");
    // Alan 30 gün silinenlerde bekler; defteri durduğu için yazma da kabul edilir, geri getirilince eşitlik sürer.
    await mac.unlink();
    expect((await mac.pass()).end).toBe("stopped:off");
    expect(await mac.words("a")).toEqual(["ilk", "sonra"]);
  });

  it("ikinci Mac alanı indirir; inmemiş sayfa boş görünmez ve üstüne yazılmaz", async () => {
    all = await setup("bir", "iki");
    const [one, two] = [all.macs[0]!, all.macs[1]!];
    const { web, road } = all;
    const space = newSpace();
    const count = 120;
    await one.apply(...Array.from({ length: count }, (_, i) => [put(`p${i}`, { title: `P${i}`, ...(i && { parent: `p${Math.floor((i - 1) / 3)}` }) }), write(`p${i}`, [`yazı ${i}`])]).flat());
    await one.bind(space);
    await one.sync();
    await web.open(space);
    await two.bind(space, true);
    let served = 0;
    road.trouble = (work) => (work === "contents" && ++served > 1 ? "request" : undefined);
    expect((await two.pass()).end).toBe("failed:offline");
    const [[waiting]] = (await two.sql<string[][]>("SELECT page FROM cloud_contents WHERE wanted > 0")) as [[string]];
    await expect(two.seen(waiting)).rejects.toThrow("inmedi");
    await expect(two.apply(write(waiting, ["boş sanıldı"]))).rejects.toThrow("inmedi");
    road.trouble = () => undefined;
    expect((await two.sync()).end).toBe("done");
    expect(await two.state()).toEqual(await web.state());
    // İki Mac birbirini sunucudan tanır.
    await one.apply(write("p1", ["bir"]));
    await two.apply(write("p1", ["iki"]));
    await one.sync();
    expect((await two.sync()).news.conflicts).toEqual(["p1"]);
    await one.sync();
    expect(await one.state()).toEqual(await two.state());
    expect((await two.history("p1")).flatMap(({ words }) => words)).toContain("bir");
  });

  it("veritabanı kopyalanmış iki Mac birbirini görmeden ezmez", async () => {
    const all = await linked();
    const { mac, web } = all;
    const { Mac } = await import("./mac-sync");
    const { cpSync } = await import("node:fs");
    await mac.close();
    const copy = new Mac(all.program, "kopya", web.who);
    cpSync(mac.dir, copy.dir, { recursive: true });
    await mac.open();
    await copy.open();
    copy.token = mac.token;
    await mac.apply(write("a", ["asıl"]));
    await copy.apply(write("a", ["kopya"]));
    await mac.sync();
    expect((await copy.sync()).news.conflicts).toEqual(["a"]);
    await mac.sync();
    expect(await mac.state()).toEqual(await copy.state());
    expect((await web.history("a")).flatMap(({ words }) => words)).toContain("asıl");
  });

  // Ayrı çalışan sunucunun saati ileri alınamaz.
  it.skipIf(process.env.MINDFERN_SERVER)("büyük defter parçalara bölünür, yarıda ölse de kaldığı yerden sürer", { timeout: 120_000 }, async () => {
    all = await setup("bir", "iki");
    const [one, two] = [all.macs[0]!, all.macs[1]!];
    const { web, road, program } = all;
    const space = newSpace();
    const small = Array.from({ length: 2400 }, (_, i) => [put(`k${i}`, { title: `K${i}`, ...(i && { parent: `k${Math.floor((i - 1) / 8)}` }) }), write(`k${i}`, [`yazı ${i}`], i ? [`k${i - 1}`] : [])]).flat();
    const big = Array.from({ length: 9 }, (_, i) => [put(`b${i}`, { title: `B${i}` }), write(`b${i}`, ["ş".repeat(350_000 * (1 + (i % 3)))])]).flat();
    await one.apply(...small, ...big);
    await one.bind(space);
    let sent = 0;
    road.trouble = (work) => (work === "apply" && ++sent === 3 ? () => program.kill() : work === "apply" && sent === 5 ? "answer" : undefined);
    await expect(one.pass()).rejects.toThrow("program kapandı");
    program.start();
    await one.open();
    await two.open();
    expect((await one.pass()).end).toBe("failed:offline");
    // Bu kadar sayfa bir günlük paya sığmaz; ertesi gün kaldığı yerden biter.
    expect((await one.sync()).end).toMatch(/^(tomorrow|held:dayLimit)$/);
    await one.run("UPDATE cloud SET day = day - 1");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 24 * 60 * 60 * 1000 });
    expect((await one.sync()).end).toBe("done");
    const parcels = road.bodies.filter(({ work }) => work === "apply");
    expect(parcels.length).toBeGreaterThan(6);
    for (const { body } of parcels) {
      expect(JSON.stringify(body).length).toBeLessThan(9_000_000);
      expect((body.batches as { ops: unknown[] }[])[0]!.ops.length).toBeLessThanOrEqual(1000);
    }
    await web.enter();
    web.space = space;
    const state = await web.state();
    expect(state.pages).toHaveLength(2409);
    same(await one.state(), state);
    expect(await one.sql("SELECT state FROM cloud")).toEqual([["on"]]);
    await two.bind(space, true);
    expect((await two.sync()).end).toBe("done");
    same(await two.state(), state);
    // Hiçbir şeyin geçmişine kopya girmemiştir.
    expect(await web.history("k5")).toEqual([]);
  });

  it("ilk yüklemenin ve ilk indirmenin her isteği iki türlü de kesilir: 500 sayfa eksiksiz varır", { timeout: 60_000 }, async () => {
    all = await setup("bir", "iki");
    const [one, two] = [all.macs[0]!, all.macs[1]!];
    const { web, road } = all;
    const space = newSpace();
    await one.apply(...Array.from({ length: 500 }, (_, i) => [put(`p${i}`, { title: `P${i}` }), write(`p${i}`, [`yazı ${i}`]), ...(i % 10 ? [] : [put(`n${i}`, { page: `p${i}`, text: `not ${i}` }, "comments")])]).flat());
    const cut = new Map<string, number>();
    road.trouble = (work, body) => {
      const key = `${work} ${JSON.stringify(body.batches ?? body)}`;
      const times = (cut.get(key) ?? 0) + 1;
      cut.set(key, times);
      return times === 1 ? "request" : times === 2 ? "answer" : undefined;
    };
    for (const [mac, down] of [[one, false], [two, true]] as const) {
      await mac.bind(space, down);
      let end = "";
      for (let tries = 0; end !== "done"; tries++) {
        expect(tries).toBeLessThan(80);
        end = (await mac.sync()).end;
      }
    }
    web.space = space;
    const state = await web.state();
    expect([state.pages.length, Object.keys(state.contents).length, state.comments.length]).toEqual([500, 500, 50]);
    same(await one.state(), state);
    expect(await two.state()).toEqual(await one.state());
    for (const mac of [one, two]) expect(await mac.sql("SELECT count(*) FROM versions")).toEqual([[0]]);
  });

  it("web'in temizliği, burada hâlâ gösterilen eşzamanlı içeriği sildiremez", async () => {
    const all = await linked(put("y", { title: "", kind: "synced" }), write("y", ["ortak yazı"]), write("a", ["ilk"], ["y"]));
    const { mac, web } = all;
    web.outbox.add([erase(["y"]) as never]);
    await web.sync();
    expect((await mac.sync()).news.revived).toEqual(["y"]);
    await even(all);
    expect(await web.words_("y")).toEqual(["ortak yazı"]);
  });

  it("ilk yükleme günlük payı bitince ertesi güne kalır; bağlı alanın olağan yazısı kalmaz", async () => {
    all = await setup("bir");
    const mac = all.macs[0]!;
    const space = newSpace();
    await mac.apply(put("a", { title: "A" }), write("a", ["ilk"]));
    await mac.bind(space);
    await mac.run("UPDATE cloud SET rows = 15000, day = unixepoch() / 86400");
    expect((await mac.sync()).end).toBe("tomorrow");
    expect(all.road.bodies.filter(({ work }) => work === "apply")).toEqual([]);
    await mac.run("UPDATE cloud SET day = day - 1");
    expect((await mac.sync()).end).toBe("done");
    const [[rows]] = (await mac.sql<number[][]>("SELECT rows FROM cloud")) as [[number]];
    // Yazılan satırı yalnız gerçek sunucu sayar.
    if (process.env.MINDFERN_SERVER) expect(rows).toBeGreaterThan(3);
    expect(rows).toBeLessThan(60);
    await mac.run("UPDATE cloud SET rows = 90000");
    await mac.apply(write("a", ["ikinci"]));
    expect((await mac.sync()).end).toBe("done");
    all.web.space = space;
    expect(await all.web.words_("a")).toEqual(["ikinci"]);
  });
});

/** 0.6.0 tanımadığı ayarı atıp geçer, eski web de tanımadığını geri çevirir: sonradan güncellenen yan geride kalmamalı. */
describe.skipIf(!ready)("alanın türü ve görünümü, bir yan eski sürümdeyken yazılmışsa", () => {
  const kind = { v: 1, kind: "work" };
  const there = async (all: { web: Setup["web"] }) => (await all.web.post<{ settings: Record<string, unknown> }>("open")).settings;
  const here = async ({ mac }: { mac: Setup["macs"][number] }) => Object.fromEntries((await mac.sql<[string, string][]>("SELECT id, value FROM settings WHERE id LIKE 'space%' ORDER BY id")).map(([id, value]) => [id, JSON.parse(value)]));
  /** 0.6.0'ın bıraktığı hâl: değişiklik duyulmuş sayılır, bu sürümün kaydı yoktur. */
  const wasOld = async ({ mac, web }: { mac: Setup["macs"][number]; web: Setup["web"] }) => {
    const { rev } = await web.post<{ rev: number }>("changes", { since: 0 });
    await mac.run(`UPDATE cloud SET since = ${rev}`);
    await mac.run("DROP TABLE IF EXISTS cloud_once");
  };

  it("önce web güncellenmişse Mac güncellenince bir kez sorar ve alır", async () => {
    const all = await linked();
    all.web.notes.putSetting("spaceKind", kind);
    all.web.notes.putSetting("spaceLook", { paper: "clay" });
    all.web.notes.putSetting("homeHidden", ["week"]);
    await all.web.sync();
    await wasOld(all);
    const { news } = await all.mac.sync();
    expect(await here(all)).toEqual({ spaceKind: kind, spaceLook: { paper: "clay" } });
    expect([news.settings.toSorted(), news.pages, news.contents]).toEqual([["spaceKind", "spaceLook"], [], []]);
    all.road.asked = [];
    for (let i = 0; i < 3; i++) expect((await all.mac.pass()).end).toBe("done");
    expect(all.road.asked).toEqual(["changes", "changes", "changes"]);
    await even(all);
  });

  it("Mac'te değiştirilmişse oradaki kalır; hiçbiri yoksa hiçbir ayar yazılmaz", async () => {
    const all = await linked();
    await wasOld(all);
    const before = await all.mac.sql("SELECT * FROM settings");
    expect((await all.mac.sync()).news.settings).toEqual([]);
    expect(await all.mac.sql("SELECT * FROM settings")).toEqual(before);
    all.web.notes.putSetting("spaceLook", { paper: "clay", font: "book" });
    await all.web.sync();
    await wasOld(all);
    await all.mac.apply(put("spaceLook", { value: { paper: "lake" } }, "settings"));
    await all.mac.sync();
    await all.mac.sync();
    expect((await here(all)).spaceLook).toMatchObject({ paper: "lake" });
    await even(all);
  });

  it("sunucu soruyu yanıtlayamazsa eşitleme durmaz, gün içinde yeniden sorulmaz, ertesi gün sorulur", async () => {
    const all = await linked();
    all.web.notes.putSetting("spaceKind", kind);
    await all.web.sync();
    await wasOld(all);
    all.road.trouble = (work, body) => (work === "changes" && body.since === 0 ? { status: 500 } : undefined);
    all.road.asked = [];
    expect((await all.mac.sync()).end).toBe("done");
    expect((await all.mac.sync()).end).toBe("done");
    expect(all.road.asked).toEqual(["changes", "changes", "changes"]);
    all.road.trouble = () => undefined;
    await all.mac.run("UPDATE cloud_once SET value = '1' WHERE name = 'tried'");
    await all.mac.sync();
    expect(await here(all)).toEqual({ spaceKind: kind });
  });

  it("önce Mac güncellenmişse eski web'in almadığı günde bir kez yeniden denenir, web yenilenince gider", async () => {
    const all = await linked();
    all.road.trouble = (work, body) => {
      const [batch] = (body.batches ?? []) as { id: string; ops: { id?: string }[] }[];
      if (work !== "apply" || !batch!.ops.some(({ id }) => id?.startsWith("space"))) return undefined;
      return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ rev: body.since, results: [{ id: batch!.id, problem: { kind: "invalid", message: "eski web" } }], written: [], conflicts: [] }) };
    };
    await all.mac.apply(put("spaceKind", { value: kind }, "settings"), put("spaceLook", { value: { paper: "clay" } }, "settings"), put("a", { title: "Yeni ad" }));
    expect((await all.mac.sync()).end).toBe("done");
    expect((await all.mac.stuck()).map(([, id]) => id)).toEqual(["spaceKind", "spaceLook"]);
    const applies = () => all.road.asked.filter((work) => work === "apply").length;
    all.road.asked = [];
    for (let i = 0; i < 3; i++) await all.mac.sync();
    expect(applies()).toBeLessThan(5);
    all.road.asked = [];
    await all.mac.sync();
    expect(applies()).toBe(0);
    all.road.trouble = () => undefined;
    await all.mac.sync();
    expect(await there(all)).not.toHaveProperty("spaceKind");
    await all.mac.run("UPDATE cloud_once SET value = '1' WHERE name = 'again'");
    await all.mac.sync();
    expect(await there(all)).toMatchObject({ spaceKind: kind, spaceLook: { paper: "clay" } });
    expect(await all.mac.stuck()).toEqual([]);
    await all.web.sync();
    await even(all);
  });
});
