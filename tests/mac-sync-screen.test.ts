// @vitest-environment node
import "./dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { type EditorBlock, type StoredContent, summarize, toStored } from "../src/editor/format";
import type { Editor } from "../src/editor/schema";
import { Notes } from "../src/notes/notes";
import { arrive } from "../src/store/arrive";
import { type CloudIo, CloudSync, type Fresh } from "../src/store/cloud";
import { changeLook, changeSidebar, kindValue, lookOf, readKind } from "../src/spaces/own";
import type { Json, Snapshot } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { type Mac, put, type Setup, setup, write, written } from "./mac-sync";

/*
 * Mac'in ekranı, eşitlemenin gerçek koduyla: gerçek editör, gerçek `CloudSync`, Rust çekirdeği ve sunucu.
 * `npm run test:sync` ile çalışır.
 */
const ready = process.env.MINDFERN_SYNC !== undefined;
vi.stubGlobal("ClipboardEvent", class extends Event {});

const EMPTY = { pages: [], contents: [], comments: [], settings: [], erased: [], conflicts: [], revived: [], moved: [] };
let all: Setup | undefined;
afterEach(async () => {
  await all?.close();
  all = undefined;
});

/** Uygulamanın penceresi: `backend.ts` ile Shell'in bağladığı gibi. */
async function look(mac: Mac, before: Partial<CloudIo> = {}) {
  const ask = (what: string, more: object = {}) => mac.program.ask({ do: what, mac: mac.name, ...more });
  const sync = new CloudSync({
    fresh: async (space, wanted) => (await before.fresh?.(space, wanted), ask("fresh", wanted) as Promise<Fresh>),
    seen: async (id) => (await before.seen?.(id), mac.seen(id)),
  });
  const snapshot = { ...((await ask("snapshot")) as Snapshot), space: "yerel" };
  sync.start(snapshot);
  const space = new Workspace(snapshot, {
    apply: async (ops) => {
      const sent = sync.prepare(ops);
      await mac.apply(...sent.ops);
      sent.done();
    },
    content: (id) => sync.content(id),
  });
  const documents = new Documents(space, "tr");
  const notes = new Notes(space, async () => []);
  const told: [string, string[]][] = [];
  let coming: Promise<unknown> = Promise.resolve();
  sync.follow({
    drain: () => space.saver.flush(),
    take: (news) => void (coming = Promise.all([coming, arrive(news, { space, notes, opened: [documents], sync })])),
    tell: (what, pages) => void told.push([what, pages]),
  });
  /** Bir tur döner ve haberi ekrana verir. */
  const pass = async () => {
    const { news } = await mac.sync();
    sync.hear("yerel", news);
    await vi.waitFor(() => expect((sync as unknown as { pumping: boolean }).pumping).toBe(false), 8000);
    await coming;
    return news;
  };
  return { sync, space, documents, told, pass };
}
const open = async (documents: Documents, id: string) => {
  const editor = await documents.open(id);
  Element.prototype.scrollIntoView = () => {};
  editor.mount(document.body.appendChild(document.createElement("div")));
  return editor;
};
const lines = (editor: Editor) => summarize(toStored(editor.document as EditorBlock[]) as StoredContent).text.split("\n");
const type = (editor: Editor, words: string) => editor.insertBlocks([{ type: "paragraph", content: words }], editor.document.at(-1)!, "after");

async function start() {
  all = await setup("bir");
  const mac = all.macs[0]!;
  await mac.apply(put("a", { title: "Sayfa", position: "a0" }), write("a", ["bir", "iki"]), put("b", { title: "Öbür", position: "a1" }));
  const space = `d-${crypto.randomUUID()}`.slice(0, 40);
  await mac.bind(space);
  expect((await mac.sync()).end).toBe("done");
  await all.web.open(space);
  return { ...all, mac };
}

describe.skipIf(!ready)("Mac'in ekranı", () => {
  for (const erase of [true, false])
    it(`uygulama açıkken ayrılıp yeniden bağlanınca web'de yazılan kaybolmaz (${erase ? "yeni kopya" : "eski kopya"})`, async () => {
      const { mac, web } = await start();
      await mac.sign();
      const { documents, space, sync } = await look(mac);
      const heard = async () => {
        await mac.retry();
        for (const news of (await mac.rounds()).news) sync.hear("yerel", { ...EMPTY, ...news });
        await vi.waitFor(() => expect((sync as unknown as { pumping: boolean }).pumping).toBe(false), 8000);
        await new Promise((go) => setTimeout(go, 100));
      };
      // İlk kopyada numaralar büyür.
      const editor = await open(documents, "a");
      for (let i = 0; i < 6; i++) {
        await web.write("a", ["bir", `web ${i}`]);
        await web.sync();
      }
      await heard();
      expect(lines(editor)).toEqual(["bir", "web 5"]);
      await mac.cut(erase);
      await mac.link();
      await heard();
      const [[now]] = (await mac.sql("SELECT space FROM cloud")) as [[string]];
      expect(now === web.space).toBe(!erase);
      await web.open(now);
      await web.write("a", ["yalnız web'de yazılan"]);
      await web.sync();
      await heard();
      expect(lines(editor)).toEqual(["yalnız web'de yazılan"]);
      type(editor, "mac'te eklenen");
      await space.saver.flush();
      await heard();
      await web.sync();
      expect([await web.words_("a"), await mac.words("a")]).toEqual([["yalnız web'de yazılan", "mac'te eklenen"], ["yalnız web'de yazılan", "mac'te eklenen"]]);
    });

  it("diske inip ekranda görünmemiş web yazısı, ayırıp yeniden bağlanınca geçmişte kalır", async () => {
    const { mac, web } = await start();
    await mac.sign();
    const { documents, space, sync } = await look(mac);
    const editor = await open(documents, "a");
    // Geçmişte yeni bir sürüm vardır: olağan yazma bir süre yenisini eklemez.
    for (const word of ["web 0", "web 1", "ekranın görmediği"]) {
      await web.write("a", ["bir", word]);
      await web.sync();
      await mac.retry();
      const { news } = await mac.rounds();
      if (word !== "ekranın görmediği") for (const each of news) sync.hear("yerel", { ...EMPTY, ...each });
      await vi.waitFor(() => expect((sync as unknown as { pumping: boolean }).pumping).toBe(false), 8000);
      await new Promise((go) => setTimeout(go, 100));
    }
    expect([lines(editor), await mac.words("a")]).toEqual([["bir", "web 1"], ["bir", "ekranın görmediği"]]);
    await mac.cut(true);
    await mac.link();
    type(editor, "mac eki");
    await space.saver.flush();
    await mac.rounds();
    expect(await mac.words("a")).toEqual(["bir", "web 1", "mac eki"]);
    expect((await mac.history("a")).map(({ words }) => words)).toContainEqual(["bir", "ekranın görmediği"]);
  });

  it("editör yeni defterin hâlini görmeden yazarsa web'dekinin yazısı geçmişe girer", async () => {
    const { mac, web } = await start();
    await mac.sign();
    const { space, sync } = await look(mac);
    await sync.content("a");
    for (let i = 0; i < 6; i++) await web.write("a", [`web ${i}`]), await web.sync();
    await mac.retry();
    await mac.rounds();
    expect(await sync.fresh("a")).toBeDefined();
    await mac.cut(true);
    await mac.link();
    await mac.rounds();
    const [[now]] = (await mac.sql("SELECT space FROM cloud")) as [[string]];
    await web.open(now);
    await web.write("a", ["yalnız web'de yazılan"]);
    await web.sync();
    await mac.retry();
    await mac.rounds();
    space.putContent("a", written("eski hâlin üstüne"));
    await space.saver.flush();
    await mac.retry();
    await mac.rounds();
    for (const history of [await mac.history("a"), await web.history("a")]) expect(history.flatMap(({ words }) => words)).toContain("yalnız web'de yazılan");
  });

  it("bu oturumda açılıp sabitlenen sayfa silinince geri gelmez", async () => {
    const { mac, web } = await start();
    const { space, pass, told } = await look(mac);
    space.putPages([{ id: "y", set: { title: "yeni", position: "a5" } }]);
    await space.saver.flush();
    await pass();
    space.putPages([{ id: "y", set: { pinned: true } }]);
    await space.saver.flush();
    expect(await mac.sql("SELECT kind, id FROM cloud_unseen")).toEqual([]);
    space.putPages([{ id: "y", set: { trashed_at: 5 } }]);
    space.erasePages(["y"]);
    await space.saver.flush();
    await pass();
    await pass();
    await web.sync();
    expect([web.notes.page("y"), space.page("y"), told]).toEqual([undefined, undefined, []]);
  });

  it("web'de yazılan açık editörde görünür, sonra yazılan onun üstünedir", async () => {
    const { mac, web } = await start();
    const { documents, space, pass, told } = await look(mac);
    const editor = await open(documents, "a");
    await web.write("a", ["bir", "web'den"]);
    await web.sync();
    await pass();
    expect(lines(editor)).toEqual(["bir", "web'den"]);
    type(editor, "mac'ten");
    await space.saver.flush();
    await pass();
    await web.sync();
    expect(await web.words("a")).toEqual(["bir", "web'den", "mac'ten"]);
    expect(told).toEqual([]);
    expect((await mac.history("a")).map(({ words }) => words)).toEqual([["bir", "iki"]]);
  });

  for (const shown of [false, true])
    it(`bu oturumda kurulan sayfaya web'de eklenen Mac'te de görünür, üstüne yazılınca kalır (${shown ? "açıkken" : "açılmadan"})`, async () => {
      const { mac, web } = await start();
      const { documents, space, pass, told } = await look(mac);
      // Bağlı uygulama, şablon ve hazır örnek böyle kurar: yazı diskten okunmaz, bellekte durur.
      const id = new Commands(space).createPage({ title: "Yeni" });
      space.putContent(id, (write(id, ["ilk"]) as unknown as { content: Json }).content);
      await space.saver.flush();
      const early = shown ? await open(documents, id) : undefined;
      await pass();
      await web.sync();
      await web.write(id, ["ilk", "web'den"]);
      await web.sync();
      await pass();
      const editor = early ?? (await open(documents, id));
      expect(lines(editor)).toEqual(["ilk", "web'den"]);
      type(editor, "mac'ten");
      await space.saver.flush();
      await pass();
      await web.sync();
      expect(await web.words(id)).toEqual(["ilk", "web'den", "mac'ten"]);
      expect(told).toEqual([]);
    });

  it("açık editörde yazılırken web'den aynı sayfa gelirse iki yazı da durur", async () => {
    const { mac, web } = await start();
    const { documents, space, pass, told } = await look(mac);
    const editor = await open(documents, "a");
    await web.write("a", ["bir", "web'den"]);
    await web.sync();
    type(editor, "mac'ten");
    await pass();
    await space.saver.flush();
    await pass();
    await web.sync();
    await pass();
    const now = await mac.words("a");
    expect(await web.words("a")).toEqual(now);
    expect(lines(editor)).toEqual(now);
    const kept = [...(await mac.history("a")), ...(await web.history("a"))].flatMap(({ words }) => words);
    for (const words of ["web'den", "mac'ten"]) expect([...now, ...kept]).toContain(words);
    expect(told.length).toBeGreaterThan(0);
  });

  it("haber okunurken yazılan ezilmez", async () => {
    const { mac, web } = await start();
    let during = async () => {};
    const { documents, space, pass } = await look(mac, { fresh: async () => (await during(), undefined as never) });
    const editor = await open(documents, "a");
    await web.write("a", ["bir", "web'den"]);
    await web.sync();
    during = async () => {
      during = async () => {};
      type(editor, "tam o sırada");
    };
    await pass();
    await space.saver.flush();
    for (let i = 0; i < 3; i++) await pass().then(() => web.sync());
    const now = await mac.words("a");
    expect(await web.words("a")).toEqual(now);
    expect(lines(editor)).toEqual(now);
    const kept = [...(await mac.history("a")), ...(await web.history("a"))].flatMap(({ words }) => words);
    for (const words of ["web'den", "tam o sırada"]) expect([...now, ...kept]).toContain(words);
  });

  it("ekrana varmamış özelliğin yanındaki değişince ikisi de kalır", async () => {
    const { mac, web } = await start();
    const { space, pass, sync } = await look(mac);
    web.notes.putPages([{ id: "a", set: { props: { web: "web'den" } } }]);
    await web.sync();
    // Tur döndü ama haber ekrana daha varmadı.
    await mac.sync();
    space.putPages([{ id: "a", set: { props: { mac: "mac'ten" } } }]);
    await space.saver.flush();
    sync.hear("yerel", { pages: ["a"], contents: [], comments: [], settings: [], erased: [], conflicts: [], revived: [], moved: [] });
    await pass();
    await web.sync();
    for (const page of [space.page("a"), web.notes.page("a")]) expect(page?.props).toEqual({ web: "web'den", mac: "mac'ten" });
  });

  it("ekrana varmamış yazının üstüne yazılırsa o yazı geçmişte kalır", async () => {
    const { mac, web } = await start();
    const { space, pass } = await look(mac);
    await space.content("a");
    await web.write("a", ["yalnız web'de"]);
    await web.sync();
    await mac.sync();
    space.putContent("a", written("habersiz yazılan"));
    await space.saver.flush();
    expect((await mac.history("a")).map(({ words }) => words)).toContainEqual(["yalnız web'de"]);
    await pass();
    await web.sync();
    expect(await web.words("a")).toEqual(await mac.words("a"));
  });

  it("web'de kalıcı silinen sayfa ekrandan kalkar, yeni sayfa ve ayar gelir", async () => {
    const { mac, web } = await start();
    const { space, pass } = await look(mac);
    web.notes.putPages([{ id: "b", set: { trashed_at: 5 } }]);
    await web.sync();
    web.notes.erasePages(["b"]);
    web.notes.saver.push([put("c", { title: "Web'de açılan", position: "a2" }) as never, put("trashDays", { value: 7 }, "settings") as never]);
    await web.sync();
    await pass();
    expect(space.page("b")).toBeUndefined();
    expect(space.page("c")?.title).toBe("Web'de açılan");
    expect(space.setting("trashDays")).toBe(7);
  });

  it("alanın türü ve görünümü iki yönde gider, kenar çubuğu gitmez; bozuk değer ekrana çıkmaz", async () => {
    const { mac, web } = await start();
    const { space, pass } = await look(mac);
    space.putSetting("spaceKind", kindValue({ kind: "study", role: "teach" }));
    changeLook(space, { paper: "berry" });
    changeSidebar(space, ["map"]);
    await space.saver.flush();
    await pass();
    await web.sync();
    expect(readKind(web.notes.setting("spaceKind"))).toEqual({ kind: "study", role: "teach" });
    expect(lookOf(web.notes)).toEqual(lookOf(space));
    expect(web.notes.setting("spaceSidebar")).toBeUndefined();
    changeLook(web.notes, { style: "canopy", size: "huge" });
    await web.sync();
    await pass();
    // Yazı boyu kişiye aittir; web'in ortak ayarında kalır.
    expect(lookOf(space)).toMatchObject({ style: "canopy", paper: "berry", size: "normal" });
    const good = lookOf(space);
    web.notes.putSetting("spaceLook", { ...(web.notes.setting("spaceLook") as object), ink: "url(kötü)", lines: 7 } as never);
    await web.sync();
    await pass();
    expect(lookOf(space)).toEqual(good);
  });

  it("görünüm iki yerde birden değişince ayrı yerler birleşir, aynı yerde sonra ulaşan kalır; iki ekran aynıdır", async () => {
    const { mac, web } = await start();
    const { space, pass } = await look(mac);
    changeLook(space, { paper: "berry" });
    await space.saver.flush();
    await pass();
    await web.sync();
    changeLook(web.notes, { font: "book", paper: "moss" });
    changeLook(space, { lines: "grid", paper: "clay" });
    await space.saver.flush();
    await web.sync();
    await pass();
    await web.sync();
    await pass();
    expect(lookOf(space)).toMatchObject({ font: "book", lines: "grid", paper: "clay" });
    expect(lookOf(web.notes)).toEqual(lookOf(space));
    expect((await mac.state()).settings).toEqual((await web.state()).settings);
  });
});
