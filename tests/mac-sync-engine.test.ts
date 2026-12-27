// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Mac, put, type Setup, setup, write } from "./mac-sync";

/* Uygulamadaki motor: bağlama, ayırma, zamanlama, fren, dosyalar. `npm run test:sync` ile çalışır. */
const ready = process.env.MINDFERN_SYNC !== undefined;

let all: Setup | undefined;
afterEach(async () => {
  await all?.close();
  all = undefined;
});

/** Notları olan, hesaba girmiş ama hiçbir alanı bağlı olmayan Mac. */
async function start(...ops: object[]) {
  all = await setup("bir");
  const mac = all.macs[0]!;
  await mac.apply(put("a", { title: "Sayfa" }), write("a", ["ilk"]), ...ops);
  await mac.sign();
  all.road.asked = [];
  return { ...all, mac };
}
async function bound(...ops: object[]) {
  const all = await start(...ops);
  await all.mac.link();
  const said = await all.mac.rounds();
  expect([said.status?.state, said.status?.fault]).toEqual(["on", null]);
  const space = await spaceOf(all.mac);
  await all.web.open(space);
  return { ...all, space };
}
const spaceOf = async (mac: Mac) => ((await mac.sql<string[][]>("SELECT space FROM cloud"))[0]![0]!);
const listOf = async (web: Setup["web"]) => {
  const { list, deleted } = await web.post<{ list: { id: string; name: string }[]; deleted: { id: string }[] }>("list", {}, "");
  return { list: list.map(({ id }) => id), deleted: deleted.map(({ id }) => id), names: list.map(({ name }) => name) };
};
const backups = (mac: Mac, name: string) => {
  try {
    return readdirSync(join(mac.dir, "backups")).filter((each) => each.startsWith(name));
  } catch {
    return [];
  }
};
const until = async (done: () => Promise<boolean> | boolean, most = 15_000) => {
  for (const from = Date.now(); !(await done()); await new Promise((go) => setTimeout(go, 100))) if (Date.now() - from > most) throw new Error("beklenen olmadı");
};
/** Uydurma dosya; sayfada resim olarak geçer. */
async function file(mac: Mac, name: string, size: number) {
  const path = join(mac.program.dir, name);
  const bytes = randomBytes(size);
  writeFileSync(path, bytes);
  const id = await mac.file(path, name);
  expect(id).toBe(createHash("sha256").update(bytes).digest("hex"));
  return { id, bytes };
}
const picture = (page: string, ids: string[]) => ({ op: "content", id: page, content: { v: 1, blocks: ids.map((id, i) => ({ id: `r${i}`, type: "image", props: { file: id } })) }, text: "", links: [], tasks: [] });

describe.skipIf(!ready)("Mac'teki motor", () => {
  it("bağlı alan yokken uyur: istek çıkmaz, Anahtar Zinciri okunmaz, veritabanı değişmez", async () => {
    const { mac, road } = await start();
    const before = await mac.sql("SELECT name FROM sqlite_schema ORDER BY name");
    const said = await mac.rounds();
    expect([said.status, said.wait, said.reads]).toEqual([null, null, 0]);
    await mac.work();
    await mac.apply(write("a", ["yazıldı"]));
    await new Promise((go) => setTimeout(go, 4500));
    expect([road.asked, (await mac.rounds()).reads]).toEqual([[], 0]);
    expect(await mac.sql("SELECT name FROM sqlite_schema ORDER BY name")).toEqual(before);
  }, 15_000);

  it("Anahtar Zinciri okunamazsa eşitleme takılı kalmaz; pencere her turda çıkmaz", async () => {
    const { mac } = await bound();
    await mac.sign();
    await mac.lock(true);
    await mac.apply(write("a", ["bekleyen"]));
    const { reads: from } = await mac.rounds();
    const look = async () => {
      const { status, reads } = await mac.rounds();
      return [status!.fault, reads - from];
    };
    const back = async (times: number) => {
      for (let i = 0; i < times; i++) await mac.front(false), await mac.front(true);
      return look();
    };
    expect(await look()).toEqual(["locked", 0]);
    // Hesap denetimi ve odağın gelmesi (parola penceresi kapanınca) yeniden sormaz.
    await mac.account();
    await mac.front(true);
    expect(await look()).toEqual(["locked", 0]);
    // Kişi dönünce bir kez sorulur, sürüyorsa her dönüşte sorulmaz.
    expect(await back(1)).toEqual(["locked", 1]);
    expect(await back(5)).toEqual(["locked", 1]);
    await mac.retry();
    expect(await look()).toEqual(["locked", 2]);
    await expect(mac.preview()).rejects.toThrow("locked");
    await mac.lock(false);
    await mac.retry();
    expect(await look()).toEqual([null, 4]);
    // Açıldıktan sonra tek okuma yeter.
    expect(await back(3)).toEqual([null, 4]);
  });

  it("bir kez okunamayan zincir, kişi dönünce kendiliğinden düzelir", async () => {
    const { mac, web } = await bound();
    await mac.sign();
    await mac.lock(true);
    await mac.apply(write("a", ["bekleyen"]));
    expect((await mac.rounds()).status!.fault).toBe("locked");
    await mac.lock(false);
    await mac.front(false);
    await mac.front(true);
    expect((await mac.rounds()).status!.fault).toBeNull();
    expect(await web.words_("a")).toEqual(["bekleyen"]);
  });

  it("silinip geri getirilen alan kendiliğinden eşitlenmez; kişi sürdürünce eski kopyadan sürer", async () => {
    const { mac, web, road, space } = await bound();
    expect(await mac.preview()).toMatchObject({ again: false });
    await mac.hold();
    await mac.apply(write("a", ["ilk", "sonra"]));
    road.asked = [];
    await mac.front(false);
    await mac.front(true);
    expect((await mac.rounds()).status).toMatchObject({ state: "paused", why: "restored" });
    expect(road.asked).toEqual([]);
    expect(await mac.preview()).toMatchObject({ again: true });
    await mac.link();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", why: "" });
    expect([await spaceOf(mac), await web.words_("a")]).toEqual([space, ["ilk", "sonra"]]);
    // Web'deki kopya silinmişse yenisi açılır; önce öyle söylenir.
    await mac.cut(true);
    expect(await mac.preview()).toMatchObject({ again: false });
  });

  it("bağlamadan önce yedek alınır, web'de yeni bir alan açılır; öbür alanlar değişmez", async () => {
    const { mac, web, road } = await start(put("n", { page: "a", text: "not" }, "comments"));
    const before = await listOf(web);
    expect(await mac.preview()).toMatchObject({ pages: 1, files: 0, bytes: 0 });
    expect(await mac.sql("SELECT count(*) FROM sqlite_schema WHERE name = 'cloud'")).toEqual([[0]]);
    await mac.link();
    expect(backups(mac, "baglamadan-once")).toHaveLength(1);
    // Yedek hazır olana kadar hiçbir not çıkmadı.
    expect(road.asked).not.toContain("apply");
    const said = await mac.rounds();
    expect(said.status).toMatchObject({ state: "on", done: 1, all: 1, waiting: false, fault: null, stuck: [] });
    expect(said.reads).toBe(1);
    const after = await listOf(web);
    expect(after.list).toEqual([...before.list, await spaceOf(mac)]);
    expect(after.names.at(-1)).toBe("Kişisel");
    await web.open(await spaceOf(mac));
    expect(await web.words("a")).toEqual(["ilk"]);
    expect(await mac.state()).toEqual(await web.state());
  });

  it("yedek alınamazsa bağlanmaz", async () => {
    const { mac, road } = await start();
    writeFileSync(join(mac.dir, "backups"), "klasör değil");
    await expect(mac.link()).rejects.toThrow("backup");
    await mac.rounds();
    expect(road.asked).toEqual(["list"]);
  });

  it("gerçek süreleriyle: yazılan birkaç saniyede gider, yanıt beklenmeden yenisi yazılabilir", async () => {
    const { mac, web } = await bound();
    await mac.work();
    await mac.apply(write("a", ["ilk", "sonradan"]));
    await until(async () => (await web.words_("a")).length === 2);
    await until(async () => (await mac.sql("SELECT 1 FROM cloud, meta WHERE key = 'rev' AND CAST(value AS INTEGER) = seen")).length === 1);
    // Mindfern öndeyken web'de yazılan en geç 20 saniyede gelir.
    await web.sync();
    await web.write("a", ["web'den"]);
    await web.sync();
    await until(async () => (await mac.words("a"))[0] === "web'den", 22_000);
  }, 40_000);

  it("ilk yüklemede uygulama kapanırsa açılınca kaldığı yerden sürer, ikinci alan açılmaz", async () => {
    const { mac, web, road, program } = await start(...Array.from({ length: 900 }, (_, i) => [put(`p${i}`, { title: `P${i}` }), write(`p${i}`, [`yazı ${i}`])]).flat());
    const count = (await listOf(web)).list.length;
    await mac.link();
    let sent = 0;
    road.trouble = (work) => (work === "apply" && ++sent === 2 ? async () => void (await program.kill()) : undefined);
    await expect(mac.rounds()).rejects.toThrow("kapandı");
    road.trouble = () => undefined;
    program.start();
    await mac.open();
    await mac.sign();
    const [[done]] = (await mac.sql<number[][]>("SELECT count(*) FROM cloud_base")) as [[number]];
    expect(done).toBeLessThan(901);
    const said = await mac.rounds();
    expect(said.status).toMatchObject({ state: "on", done: 901, all: 901 });
    expect((await listOf(web)).list.length).toBe(count + 1);
    await web.open(await spaceOf(mac));
    expect(await mac.state()).toEqual(await web.state());
  }, 60_000);

  it("ayrılınca Mac'teki notlar kalır; web'deki kopya kalabilir ya da çöpe gider", async () => {
    const { mac, web, road, space } = await bound();
    expect(await mac.cut()).toBeNull();
    road.asked = [];
    await mac.apply(write("a", ["ayrıldıktan sonra"]));
    const said = await mac.rounds();
    expect([said.status, said.wait, road.asked]).toEqual([null, null, []]);
    expect([await web.words_("a"), await mac.words("a")]).toEqual([["ilk"], ["ayrıldıktan sonra"]]);
    // Yeniden açılınca aynı kopyadan sürer; ikinci kopya oluşmaz.
    await mac.link();
    await mac.rounds();
    expect([await spaceOf(mac), await web.words_("a")]).toEqual([space, ["ayrıldıktan sonra"]]);
    expect(await mac.cut(true)).toBeNull();
    const { list, deleted } = await listOf(web);
    expect([list.includes(space), deleted.includes(space)]).toEqual([false, true]);
    expect(await mac.words("a")).toEqual(["ayrıldıktan sonra"]);
    // Silinen kopyanın yerine yeni bir alan açılır.
    await mac.link();
    expect((await mac.rounds()).status?.state).toBe("on");
    expect(await spaceOf(mac)).not.toBe(space);
  });

  it("ayrılırken internet yoksa alan yine ayrılır, web'deki kopyanın silinemediği söylenir", async () => {
    const { mac, web, road, space } = await bound();
    road.trouble = () => "request";
    expect(await mac.cut(true)).toBe("offline");
    road.trouble = () => undefined;
    expect((await mac.rounds()).status).toBeNull();
    expect((await listOf(web)).list).toContain(space);
    expect(await mac.words("a")).toEqual(["ilk"]);
  });

  it("web'de silinen alanda durur, notlara dokunmaz; yeniden bağlanınca yeni alan açılır", async () => {
    const { mac, web, space } = await bound();
    await web.post("delete", { id: space, from: "ilk" }, "");
    await mac.retry();
    expect((await mac.rounds()).status).toMatchObject({ state: "paused", why: "gone" });
    expect(await mac.words("a")).toEqual(["ilk"]);
    // Orada geri getirilirse aynı alandan sürer.
    await web.post("restoreSpace", { id: space }, "");
    await mac.link();
    expect([(await mac.rounds()).status?.state, await spaceOf(mac)]).toEqual(["on", space]);
    await web.post("delete", { id: space, from: "ilk" }, "");
    await mac.retry();
    await mac.rounds();
    await mac.link();
    expect((await mac.rounds()).status).toMatchObject({ state: "on" });
    expect(await spaceOf(mac)).not.toBe(space);
  });

  it("çıkış yapınca durur, istek çıkmaz; aynı hesapla girince sürer", async () => {
    const { mac, web, road } = await bound();
    await mac.sign({ token: "" });
    await mac.apply(write("a", ["çıkmışken yazılan"]));
    road.asked = [];
    const out = await mac.rounds();
    expect([out.status?.fault, out.wait, road.asked]).toEqual(["signedOut", null, []]);
    await mac.sign();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", fault: null, waiting: false });
    expect(await web.words_("a")).toEqual(["çıkmışken yazılan"]);
  });

  it("oturum web'den kapatılınca bir kez öğrenir ve susar", async () => {
    const { mac, road } = await bound();
    road.trouble = () => ({ status: 401, body: '{"kind":"signedOut"}' });
    await mac.apply(write("a", ["bekleyen"]));
    await mac.retry();
    road.asked = [];
    const said = await mac.rounds();
    expect([said.status?.fault, said.wait, road.asked.length]).toEqual(["signedOut", null, 2]);
    expect(await mac.words("a")).toEqual(["bekleyen"]);
  });

  it("başka hesapla girilince o hesaba hiçbir şey gitmez", async () => {
    const { mac, road } = await bound();
    const other = await new (await import("./mac-sync")).Web(road).enter("b");
    const token = await other.connect();
    await mac.apply(write("a", ["ilk hesabın yazısı"]));
    road.asked = [];
    await mac.sign({ owner: other.who, token });
    const said = await mac.rounds();
    expect([said.status?.why, road.asked]).toEqual(["owner", []]);
    expect((await listOf(other)).list).toEqual(["ilk"]);
    await mac.sign();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", why: "", waiting: false });
  });

  it("gönderirken hesaptan çıkılınca, sunucu bunu duymasa da gönderme durur", { timeout: 60_000 }, async () => {
    const pages = Array.from({ length: 3000 }, (_, i) => put(`p${i}`, { title: `Sayfa ${i}` }));
    const { mac, road } = await start(...pages);
    await mac.link();
    let out = false;
    road.trouble = (work) =>
      work === "apply" && !out
        ? async () => {
            out = true;
            await mac.sign({ token: "" });
            road.asked = [];
          }
        : undefined;
    await mac.work();
    await until(() => out);
    await new Promise((go) => setTimeout(go, 3000));
    expect(road.asked).toEqual([]);
    road.trouble = () => undefined;
    await mac.sign();
    await until(async () => (await mac.sql<number[][]>("SELECT count(*) FROM cloud_base WHERE kind = 'pages'"))[0]![0] === 3001, 40_000);
  });
  it("yazısı daha inmemiş sayfa varken web'deki kopya silinmez, alan da ayrılmaz", async () => {
    const { mac, web, road, space } = await bound();
    web.notes.putPages([{ id: "w", set: { title: "Web sayfası" } }]);
    web.notes.putContent("w", { v: 1, blocks: [{ id: "b", type: "text", content: [{ text: "yalnız web'de" }] }] });
    await web.sync();
    road.trouble = (work) => (work === "contents" ? "request" : undefined);
    await mac.retry();
    await mac.rounds();
    await expect(mac.cut(true)).rejects.toThrow("unseen");
    expect((await listOf(web)).list).toContain(space);
    road.trouble = () => undefined;
    await mac.retry();
    expect((await mac.rounds()).status?.state).toBe("on");
    expect(await mac.words("w")).toEqual(["yalnız web'de"]);
    expect(await mac.cut(true)).toBeNull();
    expect((await listOf(web)).deleted).toContain(space);
  });
  it("çok sayfa birden silinirse sorar: evet denince yedek alınıp silinir, hayır denince geri gider", async () => {
    const many = Array.from({ length: 60 }, (_, i) => put(`p${i}`, { title: `P${i}` }));
    const { mac, web } = await bound(...many);
    const ids = many.map(({ id }) => id);
    web.notes.erasePages(ids);
    await web.sync();
    await mac.retry();
    const asked = await mac.rounds();
    expect(asked.status).toMatchObject({ state: "paused", why: "brake-in", count: 60 });
    expect(await mac.sql("SELECT count(*) FROM pages")).toEqual([[61]]);
    await mac.reply(false);
    expect((await mac.rounds()).status).toMatchObject({ state: "on", count: 0 });
    await web.sync();
    expect((await web.state()).pages).toHaveLength(61);
    expect(backups(mac, "silmeden-once")).toHaveLength(0);
    web.notes.erasePages(ids);
    await web.sync();
    await mac.retry();
    expect((await mac.rounds()).status?.why).toBe("brake-in");
    await mac.reply(true);
    expect((await mac.rounds()).status).toMatchObject({ state: "on" });
    expect(await mac.sql("SELECT count(*) FROM pages")).toEqual([[1]]);
    expect(backups(mac, "silmeden-once")).toHaveLength(1);
    // Yedekten hepsi geri gelir ve yeniden web'e gider.
    await mac.restore(join(mac.dir, "backups", backups(mac, "silmeden-once")[0]!));
    await mac.retry();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", waiting: false });
    await web.sync();
    expect(await mac.state()).toEqual(await web.state());
    expect((await web.state()).pages).toHaveLength(61);
  });

  it("bağlı alanda eski yedekten dönülünce sonradan yazılan iki yanda da durur", async () => {
    const { mac, web } = await bound();
    const path = join(mac.program.dir, "yedek.zip");
    await mac.backup(path);
    await mac.apply(write("a", ["ilk", "yedekten sonra"]), put("b", { title: "Yeni" }));
    await mac.retry();
    await mac.rounds();
    await mac.restore(path);
    await mac.retry();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", waiting: false });
    await web.sync();
    expect(await mac.state()).toEqual(await web.state());
    expect([await mac.words("a"), (await mac.state()).pages.length]).toEqual([["ilk", "yedekten sonra"], 2]);
  });
});

describe.skipIf(!ready)("dosyalar", () => {
  it("Mac'teki dosya web'e gider, web'deki Mac'e iner; ikinci turda hiçbir şey gidip gelmez", async () => {
    const { mac, web, road } = await start();
    const { id, bytes } = await file(mac, "Şemâ 1.pdf", 5000);
    await mac.apply(picture("a", [id]));
    expect(await mac.preview()).toMatchObject({ files: 1, bytes: 5000 });
    await mac.link();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", files: { waiting: 0, full: [] } });
    const space = await spaceOf(mac);
    await web.open(space);
    const there = await road.send("GET", `/api/file/${id}?space=${space}&who=${web.who}`, { cookie: await cookie(web) });
    expect([there.status, there.body.equals(bytes)]).toEqual([200, true]);
    // Web'de eklenen.
    const added = randomBytes(3000);
    const other = createHash("sha256").update(added).digest("hex");
    const up = await road.send("POST", `/api/addFile?space=${space}`, { origin: "http://127.0.0.1", "content-type": "application/octet-stream", "x-digest": other, "x-name": "web.bin", "x-person": web.who, cookie: await cookie(web) }, added);
    expect(up.status).toBe(200);
    web.notes.putPages([{ id: "w", set: { title: "Web", cover: { file: other } } }]);
    await web.sync();
    await mac.retry();
    const said = await mac.rounds();
    expect(said.arrived).toEqual([other]);
    expect(readFileSync(join(mac.dir, "files", other)).equals(added)).toBe(true);
    road.asked = [];
    await mac.apply(put("a", { title: "Yeni ad" }));
    await mac.retry();
    await mac.rounds();
    expect(road.asked.filter((work) => ["addFile", "file", "room"].includes(work))).toEqual([]);
  });

  it("sığmayan dosya Mac'te kalır ve söylenir; yazılar ve sığan dosyalar gitmeyi sürdürür", async () => {
    const { mac, web, road } = await start();
    const big = await Promise.all([1, 2].map((n) => file(mac, `büyük-${n}.bin`, 22 * 1024 * 1024)));
    const small = await file(mac, "küçük.bin", 100);
    await mac.apply(picture("a", [big[0]!.id, big[1]!.id, small.id]));
    await mac.link();
    const said = await mac.rounds();
    expect(said.status).toMatchObject({ state: "on", fault: null, files: { waiting: 0 } });
    expect(said.status!.files.full.map(({ size }) => size)).toEqual([22 * 1024 * 1024]);
    expect(road.asked.filter((work) => work === "addFile")).toHaveLength(2);
    for (const { id, bytes } of big) expect(readFileSync(join(mac.dir, "files", id)).length).toBe(bytes.length);
    // Yer açılmadan yeniden denense de yollanmaz; yazı gider.
    await mac.apply(put("a", { title: "Yazı sürüyor" }));
    await mac.retry();
    road.asked = [];
    expect((await mac.rounds()).status!.files.full).toHaveLength(1);
    expect(road.asked).not.toContain("addFile");
    web.space = await spaceOf(mac);
    expect((await web.state()).pages[0]!.title).toBe("Yazı sürüyor");
  }, 60_000);

  it("yolda bozulan dosya alınmaz, bağlantı kopunca kalanı sonra gider", async () => {
    const { mac, road } = await start();
    const [one, two] = [await file(mac, "bir.bin", 200), await file(mac, "iki.bin", 300)];
    await mac.apply(picture("a", [one.id, two.id]));
    let sent = 0;
    road.trouble = (work) => (work === "addFile" && ++sent === 2 ? "answer" : undefined);
    await mac.link();
    expect((await mac.rounds()).status).toMatchObject({ state: "on", fault: "offline", files: { waiting: 1 } });
    await mac.retry();
    expect((await mac.rounds()).status).toMatchObject({ fault: null, files: { waiting: 0 } });
  });
});

/** Girmiş tarayıcının çerezi; dosya istekleri ham bayt taşıdığı için elle yapılır. */
const cookie = async (web: Setup["web"]) => [...(web as unknown as { cookies: Map<string, string> }).cookies].map(([name, value]) => `${name}=${value}`).join("; ");
