import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { type Field, readFields, readViews } from "../src/database/model";
import { Documents } from "../src/editor/documents";
import type { StoredContent } from "../src/editor/format";
import { Capture, homesOf } from "../src/home/capture";
import { translate } from "../src/i18n";
import { AGE, FRESH, MOST, Shares } from "../src/share/shares";
import { Store } from "../server/src/store";
import { sqlOf } from "./sqlite";
import type { Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { type Disk, fakeIdb } from "./idb";

let disk: Disk;
let clock: number;
beforeEach(() => {
  disk = new Map();
  clock = 1_800_000_000_000;
  vi.stubGlobal("indexedDB", fakeIdb(disk));
  history.replaceState(null, "", "/");
});
afterEach(() => void vi.unstubAllGlobals());
const tab = (who?: string) => new Shares(() => who, () => clock);
const texts = async (shares: Shares) => (await shares.waiting()).map(({ text }) => text);
const open = (hash: string, who?: string) => {
  history.replaceState(null, "", `/gonder#${hash}`);
  const shares = tab(who);
  shares.arrive();
  return shares;
};

describe("adresten gelen yazı", () => {
  it("alınır alınmaz adresten silinir ve kaydedilene kadar bekler", async () => {
    const shares = open(encodeURIComponent("Şu #tarif & %50\nhttps://a.test 🍲"), "bir");
    expect([location.href.includes("tarif"), location.pathname, location.hash, shares.news]).toEqual([false, "/", "", undefined]);
    expect(await texts(shares)).toEqual(["Şu #tarif & %50\nhttps://a.test 🍲"]);
    // Sayfa yenilendi: yazı durur, yine tektir.
    const again = tab("bir");
    again.arrive();
    expect([again.news, await texts(again)]).toEqual([undefined, ["Şu #tarif & %50\nhttps://a.test 🍲"]]);
    await again.drop((await again.waiting())[0]!.id);
    expect(await texts(shares)).toEqual([]);
  });
  it("başka adresteki # yazısına bakılmaz; boş paylaşma bir şey bekletmez", async () => {
    history.replaceState(null, "", "/s/abc#yazı");
    const other = tab("bir");
    other.arrive();
    expect([other.news, location.hash !== "", await texts(other)]).toEqual([undefined, true, []]);
    const blank = open("%20%0A", "bir");
    expect([blank.news, await texts(blank)]).toEqual(["empty", []]);
  });
  it("aynı yazı iki kez paylaşılınca bir kez sorulur, iki sekmede de aynı kimlikledir", async () => {
    const one = open("s%C3%BCt", "bir");
    const [first] = await one.waiting();
    clock += 1000;
    const two = open("s%C3%BCt", "bir");
    expect(await two.waiting()).toEqual([first]);
    expect(await one.waiting()).toEqual([first]);
  });
});

describe("yazı kimindir", () => {
  it("girişten önce gelen yazı girişten sonra sorulur; sonra başka hesaba geçmez", async () => {
    const before = open("not");
    expect(await before.waiting()).toEqual([]);
    expect(await before.any()).toBe(true);
    expect(await texts(tab("bir"))).toEqual(["not"]);
    expect(await texts(tab("iki"))).toEqual([]);
    expect(await texts(tab("bir"))).toEqual(["not"]);
  });
  it("oturumu kapanmış hesap için gelen yazı başkası girince ona sorulmaz", async () => {
    const shares = open("not");
    await shares.claim("bir");
    expect(await texts(tab("iki"))).toEqual([]);
    expect(await texts(tab("bir"))).toEqual(["not"]);
  });
  it("süresi geçen silinir: sahipsiz bir saat, sahipli bir gün", async () => {
    open("a");
    await tab().any();
    clock += AGE.nobody + 1;
    expect(await texts(tab("bir"))).toEqual([]);
    expect([...disk.values()][0]!.size).toBe(0);
    expect(await texts(open("b", "bir"))).toEqual(["b"]);
    clock += AGE.known - 1;
    expect(await texts(tab("bir"))).toEqual(["b"]);
    clock += 2;
    expect(await texts(tab("bir"))).toEqual([]);
  });
  it("çıkışta hepsi silinir; birikenlerin sayısı sınırlıdır", async () => {
    const shares = tab("bir");
    for (let i = 0; i < MOST + 5; i++) await shares.put({ text: `yazı ${i}` }), clock++;
    const list = await texts(shares);
    // Bekleyenler korunur; sığmayan yenisi alınmaz ve bu söylenir.
    expect([list.length, list[0], list.at(-1), shares.news]).toEqual([MOST, "yazı 0", `yazı ${MOST - 1}`, "full"]);
    // Başka hesabın bekleyenleri bu hesabın yerini doldurmaz.
    expect(await texts(open("ikincinin", "iki"))).toEqual(["ikincinin"]);
    await shares.erase();
    expect(await shares.any()).toBe(false);
  });
  it("başka yerden çıkış o hesabın bekleyenlerini siler, sahipsizine ve öbür hesabınkine dokunmaz", async () => {
    await open("birin", "bir").waiting();
    await open("ikinin", "iki").waiting();
    await open("sahipsiz").any();
    await tab().leave("bir", true);
    expect([...disk.values()].flatMap((each) => [...each.values()]).map((each) => (each as { text: string }).text).sort()).toEqual(["ikinin", "sahipsiz"]);
  });
  it("süresi dolan oturum yeni paylaşılanı bir saat bekletir, eskisini siler", async () => {
    await open("eski", "bir").waiting();
    clock += FRESH + 1;
    await open("yeni", "bir").waiting();
    await tab().leave("bir", false);
    expect([await tab().kept(), await texts(tab("iki"))]).toEqual([{ known: clock + AGE.nobody }, []]);
    expect(await texts(tab("bir"))).toEqual(["yeni"]);
    clock += AGE.nobody + 1;
    expect(await texts(tab("bir"))).toEqual([]);
  });
  it("giriş ekranı sahibini ve süreyi bilir", async () => {
    await open("a", "bir").waiting();
    const at = clock;
    clock += 1000;
    await open("b").any();
    expect(await tab().kept()).toEqual({ known: at + AGE.known, nobody: clock + AGE.nobody });
  });
  it("düzeltilen yazı taslak hâliyle bekler; aynısı yeniden paylaşılırsa taslak kalır; silinen geri gelmez", async () => {
    const shares = open("süt", "bir");
    const { id } = (await shares.waiting())[0]!;
    await shares.draft(id, "süt ve ekmek");
    clock += 1000;
    expect(await open("s%C3%BCt", "bir").waiting()).toEqual([{ id, text: "süt ve ekmek", cut: false }]);
    await shares.drop(id);
    expect(await shares.draft(id, "x")).toBe(false);
    expect(await texts(shares)).toEqual([]);
  });
  it("sunucunun ve çalışanın söyledikleri adresten okunur", () => {
    for (const [path, news] of [["/gonder/uzun", "long"], ["/gonder/yogun", "busy"], ["/gonder/dolu", "full"], ["/gonder", "empty"], ["/gonder/baska", undefined]] as const) {
      history.replaceState(null, "", path);
      const shares = tab("bir");
      shares.arrive();
      expect([shares.news, location.pathname]).toEqual([news, news ? "/" : path]);
    }
  });
  it("tarayıcı saklama yeri vermezse yazı bu sekmede yine sorulur", async () => {
    vi.stubGlobal("indexedDB", { open: () => { throw new Error("yok"); } });
    const shares = open("not", "bir");
    expect(await texts(shares)).toEqual(["not"]);
    await shares.drop((await shares.waiting())[0]!.id);
    expect(await texts(shares)).toEqual([]);
  });
});

describe("Gelenler", () => {
  const setup = (contents: Record<string, unknown> = {}) => {
    const sent: Op[] = [];
    const space = new Workspace({ pages: [], settings: {} }, { apply: async (ops) => void sent.push(...ops), content: async (id) => (contents[id] ?? null) as never });
    const commands = new Commands(space);
    const capture = new Capture(space, commands, new Documents(space, "tr"), (key, values) => translate("tr", key, values), "tr");
    return { space, commands, capture, sent, inbox: () => homesOf(space).inbox! };
  };
  it("yoksa oluşur, adı değişse de aynı yere gider; yenisi üsttedir ve tarihi görünür", async () => {
    const { space, capture, inbox } = setup();
    expect(capture.receive("k1", "Tarif\nhttps://a.test/x")).toEqual({ page: "k1", place: "Gelenler" });
    const home = inbox();
    space.putPages([{ id: home, set: { title: "Kutum" } }]);
    expect(capture.receive("k2", "ikinci").place).toBe("Kutum");
    expect(space.children(home).map(({ id }) => id)).toEqual(["k2", "k1"]);
    const fields = readFields(space.page(home)!.fields) as Field[];
    expect(fields.map(({ type }) => type)).toEqual(["url", "created"]);
    expect(readViews(space.page(home)!.views)[0]).toMatchObject({ type: "list", sorts: [{ field: fields[1]!.id, desc: true }] });
    expect(space.page("k1")!.props).toEqual({ [fields[0]!.id]: "https://a.test/x" });
    expect((await space.content("k1") as unknown as StoredContent).blocks[0]!.content).toEqual([{ text: "https://a.test/x", link: "https://a.test/x" }]);
  });
  it("çöpteyse ya da kilitliyse eskisine dokunulmaz, yenisi açılır", () => {
    for (const set of [{ trashed_at: 1 }, { locked: true }]) {
      const { space, capture, inbox } = setup();
      capture.receive("k1", "bir");
      const old = inbox();
      space.putPages([{ id: old, set }]);
      capture.receive("k2", "iki");
      expect(inbox()).not.toBe(old);
      expect(space.page("k2")!.parent).toBe(inbox());
    }
  });
  it("aynı kimlik iki kez yazılmaz; çöpe atılmış olsa da geri gelmez", async () => {
    const { space, capture, sent, inbox } = setup();
    capture.receive("k1", "bir\niki");
    await space.saver.flush();
    const count = sent.length;
    capture.receive("k1", "bir\niki");
    await space.saver.flush();
    expect(sent.length).toBe(count);
    space.putPages([{ id: "k1", set: { trashed_at: 5 } }]);
    capture.receive("k1", "bir\niki");
    expect(space.children(inbox())).toEqual([]);
  });
  it("iki sekmenin aynı anda yazdığı yazı aynı içeriktir", async () => {
    const [a, b] = [setup(), setup()];
    a.capture.receive("k1", "bir\niki https://a.test");
    b.capture.receive("k1", "bir\niki https://a.test");
    expect(await a.space.content("k1")).toEqual(await b.space.content("k1"));
    // İkisi de Gelenler'i ilk kez açtı; yine tek yerdir.
    const shape = ({ space, inbox }: typeof a) => [inbox(), space.page(inbox())!.fields, space.page(inbox())!.views];
    expect(shape(a)).toEqual(shape(b));
  });
  it("Gelenler kalıcı silindikten sonra gelen yazı sunucuda da durur", async () => {
    const { space, commands, capture, sent, inbox } = setup();
    capture.receive("k1", "bir");
    commands.trashPage(inbox());
    commands.eraseTrash();
    capture.receive("k2", "iki");
    await space.saver.flush();
    const store = new Store(sqlOf(new DatabaseSync(":memory:")));
    store.apply(JSON.parse(JSON.stringify(sent)));
    expect(store.snapshot().pages.map(({ id, parent, trashed_at }) => [id, parent, trashed_at]).sort()).toEqual([[inbox(), null, null], ["k2", inbox(), null]].sort());
  });
  it("aynı yazı önceden kaydedilmişse bulunur; içindeki farklıysa ya da silinmişse bulunmaz", async () => {
    const { space, capture } = setup();
    capture.receive("k1", "Tarif\nhttps://a.test/1");
    capture.receive("k2", "süt");
    expect(await capture.received("Tarif\nhttps://a.test/1")).toBe("k1");
    expect(await capture.received("süt")).toBe("k2");
    expect(await capture.received("Tarif\nhttps://a.test/2")).toBeUndefined();
    expect(await capture.received("Tarif")).toBeUndefined();
    space.putPages([{ id: "k2", set: { trashed_at: 1 } }]);
    expect(await capture.received("süt")).toBeUndefined();
  });
});
