// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "../server/src/store";
import { orphans, overflow } from "../src/store/copy";
import { merge } from "../src/store/merge";
import { Outbox, SENDING, type Shelf } from "../src/store/outbox";
import { type Changes, inOrder, type Limit, MOST_STEPS, type Parcel, stepsOf } from "../src/store/sync";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { sqlOf } from "./sqlite";

/* İki sekme, gerçek sunucu deposuna karşı: yazılan hiçbir şey kaybolmamalı. */

const written = (text: string): Json => ({ v: 1, blocks: [{ id: "b1", type: "text", content: [{ text }] }] });
const wordsOf = (content: Json) => (content as { blocks: { content: { text: string }[] }[] } | null)?.blocks.map(({ content }) => content[0]!.text).join("|");

/** Sunucu ve tarayıcının saklama yeri; sekmeler bunları paylaşır. */
class World {
  readonly store = new Store(sqlOf(new DatabaseSync(":memory:")));
  readonly shelf = new Map<string, Parcel>();
  readonly alive = new Set<string>();
  readonly tabs = new Map<string, Outbox>();
  /** Cihazdaki içerik kopyaları. */
  readonly copies = new Map<string, { content: Json; rev: number }>();
  online = true;
  /** Yazar ama yanıtı yolda kaybolur. */
  deaf = false;
  requests = 0;
  /** Sunucunun günlük hakkı dolu. */
  limit: Limit | undefined;
  /** Yer dolu: bundan uzun yazı sığmaz. */
  most = Number.POSITIVE_INFINITY;

  /** `kept`: internetsiz, cihazdaki kopyayla açılır. */
  async tab(name: string, who = "yerel", kept?: ReturnType<Outbox["base"]>) {
    const { store, shelf, alive, tabs } = this;
    const reach = () => {
      this.requests++;
      if (!this.online) throw new TypeError("bağlantı yok");
    };
    const { copies } = this;
    const said: [string, string[]][] = [];
    const seen: Record<string, Json> = {};
    const shelfOf: Shelf = {
      put: async (parcels, gone = []) => {
        parcels.forEach((parcel) => shelf.set(parcel.id, structuredClone(parcel)));
        gone.forEach((id) => shelf.delete(id));
      },
      putNow: (parcels) => (parcels.forEach((parcel) => shelf.set(parcel.id, structuredClone(parcel))), true),
      drop: (ids) => ids.forEach((id) => shelf.delete(id)),
      left: async () => [...shelf.values()].filter(({ tab }) => !alive.has(tab)).sort(inOrder),
    };
    const outbox: Outbox = new Outbox(
      name,
      {
        send: async (_, body) => {
          reach();
          if (this.limit) throw { ...this.limit, message: "" };
          const at = body.batches.findIndex(({ ops }) => ops.some((op) => op.op === "content" && op.text.length > this.most));
          const fits = at < 0 ? body : { ...body, batches: body.batches.slice(0, at) };
          const { answer, others } = structuredClone(store.receive(structuredClone(fits), true));
          if (at >= 0) answer.results.push({ id: body.batches[at]!.id, problem: { kind: "notesFull", message: "" } });
          if (others) for (const [other, box] of tabs) if (other !== name) box.hear(others as Changes);
          if (this.deaf) throw new TypeError("yanıt gelmedi");
          return answer;
        },
        changes: async (_, since) => (reach(), structuredClone(store.changes(since))),
        content: async (_, id) => (reach(), structuredClone(store.contentAt(id))),
      },
      shelfOf,
    );
    alive.add(name);
    outbox.enter(who);
    await outbox.sweep().catch(() => {});
    const found = structuredClone(kept ?? store.snapshot());
    outbox.start({ ...found, space: "ilk" });
    if (kept) outbox.leaveLine(1);
    const snapshot = await outbox.adopt(found);
    tabs.set(name, outbox);
    const space = new Workspace(snapshot, {
      apply: async (ops: Op[]) => outbox.add(ops),
      content: async (id) => {
        const waiting = outbox.contentOf(id);
        if (waiting) return waiting.content;
        const { content, rev } = structuredClone((kept && copies.get(id)) || store.contentAt(id));
        outbox.readContent(id, rev, !!kept && copies.has(id));
        return content;
      },
    });
    outbox.follow({
      drain: () => space.saver.flush(),
      take: (news) => {
        space.take(news);
        for (const id of news.contents)
          void outbox.fresh(id).then(
            (found) => {
              if (!found) return;
              space.adopt(id, found.content);
              seen[id] = found.content;
            },
            () => {},
          );
      },
      tell: (what, pages) => void said.push([what, pages]),
    });
    return {
      shelf: shelfOf,
      outbox,
      space,
      said,
      seen,
      /** Editörde yazılmış gibi. */
      write: async (id: string, text: string) => {
        await space.content(id);
        space.putContent(id, written(text));
        await space.saver.flush();
      },
      send: async () => (await space.saver.flush(), outbox.send()),
      /** Sekme bir anda kapanır; tarayıcıda saklananlar kalır. */
      kill: () => {
        alive.delete(name);
        tabs.delete(name);
      },
    };
  }
  text = (id: string) => wordsOf(this.store.content(id));
  history = (id: string) => this.store.ofPage("versions", id).map(({ content }) => wordsOf(content!));
}
const settle = () => vi.advanceTimersByTimeAsync(0);

let world: World;
beforeEach(() => {
  vi.useFakeTimers();
  world = new World();
  world.store.apply([
    { op: "put", table: "pages", id: "a", set: { title: "Sayfa", position: "a0" } },
    { op: "content", id: "a", content: written("ilk"), text: "ilk", links: [], tasks: [] },
  ]);
});
afterEach(() => vi.useRealTimers());

describe("internetsiz açılan uygulama", () => {
  /** Bir cihaz notları okur, kapanır; internet gider ve başka cihaz yazmayı sürdürür. */
  const leave = async () => {
    const one = await world.tab("1");
    world.copies.set("a", structuredClone(world.store.contentAt("a")) as { content: Json; rev: number });
    one.kill();
    world.online = false;
    return structuredClone(one.outbox.base());
  };
  const others = (...ops: object[]) => world.store.receive({ since: null, batches: [{ id: crypto.randomUUID(), tab: "öbür", ops }] } as never, false);
  const back = async (tab: Awaited<ReturnType<World["tab"]>>) => {
    world.online = true;
    tab.outbox.wake(world.store.snapshot().rev);
    await tab.send();
    await settle();
  };

  it("kopya sunucunun bildiğidir; bekleyenler ona karışmaz", async () => {
    const one = await world.tab("1");
    world.online = false;
    one.space.putPages([{ id: "a", set: { title: "Yeni ad" } }]);
    await one.space.saver.flush();
    const { pages, rev } = one.outbox.base();
    expect([pages.map(({ title }) => title), rev]).toEqual([["Sayfa"], world.store.snapshot().rev]);
    expect(one.outbox.base()).toEqual({ pages: world.store.snapshot().pages, settings: {}, rev });
  });

  it("yazılan, uygulama internetsiz kapanıp açılsa da durur ve bağlantı gelince gider", async () => {
    const kept = await leave();
    const two = await world.tab("2", "yerel", kept);
    expect(two.outbox.state).toBe("offline");
    await two.write("a", "yolda yazdım");
    two.space.putPages([{ id: "b", set: { title: "Yolda açılan", position: "a1" } }]);
    await two.write("b", "yeni sayfa");
    await two.send();
    two.outbox.retry();
    // Bir kez söylendi; tarayıcı saklayabildiği sürece her yazıda yeniden söylenmez.
    expect(two.outbox.state).toBe("ok");
    two.kill();
    const three = await world.tab("3", "yerel", kept);
    expect(wordsOf(await three.space.content("a"))).toBe("yolda yazdım");
    expect(three.space.page("b")?.title).toBe("Yolda açılan");
    expect(wordsOf(await three.space.content("b"))).toBe("yeni sayfa");
    await back(three);
    expect([world.text("a"), world.text("b"), three.outbox.state, three.outbox.away]).toEqual(["yolda yazdım", "yeni sayfa", "ok", undefined]);
    expect(world.shelf.size).toBe(0);
  });

  it("aynı sayfa bu arada başka yerde de yazıldıysa ikisi de kurtarılabilir", async () => {
    const kept = await leave();
    others({ op: "content", id: "a", content: written("başka cihaz"), text: "başka cihaz", links: [], tasks: [], base: world.copies.get("a")!.rev });
    const two = await world.tab("2", "yerel", kept);
    await two.write("a", "internetsiz");
    await back(two);
    expect(world.text("a")).toBe("internetsiz");
    expect(world.history("a")).toContain("başka cihaz");
    expect(two.said).toContainEqual(["clash", ["a"]]);
  });

  it("yazılmadıysa başka cihazdaki yeni hâl ekrana gelir", async () => {
    const kept = await leave();
    others({ op: "content", id: "a", content: written("başka cihaz"), text: "başka cihaz", links: [], tasks: [], base: world.copies.get("a")!.rev }, { op: "put", table: "pages", id: "a", set: { title: "Yeni ad" } });
    const two = await world.tab("2", "yerel", kept);
    expect(wordsOf(await two.space.content("a"))).toBe("ilk");
    await back(two);
    expect([two.space.page("a")?.title, wordsOf(two.seen.a!)]).toEqual(["Yeni ad", "başka cihaz"]);
  });

  it("tabloya iki yerde ayrı sütun eklenirse ikisi de kalır", async () => {
    const field = (id: string) => ({ id, name: id, type: "text" });
    others({ op: "put", table: "pages", id: "a", set: { fields: [field("ad")] } });
    const kept = await leave();
    others({ op: "put", table: "pages", id: "a", set: { fields: [field("ad"), field("tutar")] }, was: { fields: [field("ad")] } });
    const two = await world.tab("2", "yerel", kept);
    two.space.putPages([{ id: "a", set: { fields: [field("ad"), field("gün")] as never } }]);
    await back(two);
    expect((world.store.snapshot().pages[0]!.fields as unknown as { id: string }[]).map(({ id }) => id).sort()).toEqual(["ad", "gün", "tutar"]);
  });

  it("çöpe atılan sayfaya başka yerde yazıldıysa yazısı durur; başka yerde kalıcı silinen, yazılanla geri gelir", async () => {
    const kept = await leave();
    others({ op: "content", id: "a", content: written("sonradan"), text: "sonradan", links: [], tasks: [], base: world.copies.get("a")!.rev });
    const two = await world.tab("2", "yerel", kept);
    two.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    await back(two);
    expect([world.store.snapshot().pages.map(({ trashed_at }) => trashed_at), world.text("a")]).toEqual([[5], "sonradan"]);
    two.kill();
    others({ op: "put", table: "pages", id: "a", set: { trashed_at: null } });
    world.copies.set("a", structuredClone(world.store.contentAt("a")) as never);
    const three = await world.tab("3", "yerel", await leave());
    others({ op: "erase", table: "pages", ids: ["a"], seen: world.store.snapshot().rev, live: ["a"] });
    expect(world.store.snapshot().pages).toHaveLength(0);
    await three.write("a", "kaybolmasın");
    await back(three);
    expect([world.text("a"), three.said.at(-1)]).toEqual(["kaybolmasın", ["revived", ["a"]]]);
  });

  it("uyarı kapatılır; bağlantı gelip yeniden gidince yine söylenir", async () => {
    const two = await world.tab("2", "yerel", await leave());
    two.outbox.retry();
    expect([two.outbox.state, two.outbox.away]).toEqual(["ok", 1]);
    await back(two);
    two.outbox.leaveLine(9);
    expect([two.outbox.state, two.outbox.away]).toEqual(["offline", 9]);
    two.outbox.signOut();
    expect(two.outbox.state).toBe("signedOut");
  });
});

describe("cihazdaki kopyanın yeri", () => {
  const each = (key: string, at: number, size = 10) => ({ key, at, size });
  it("dolunca en eski bakılan yazılar düşer; sayfa listesi ve sahibi düşmez", () => {
    const all = [each("owner", 0), each("snapshot ilk", 0, 1000), each("content ilk c", 3), each("content ilk a", 1), each("notes ilk b", 2)];
    expect(overflow(all, { count: 2, size: 1000 })).toEqual(["content ilk a"]);
    expect(overflow(all, { count: 9, size: 10 })).toEqual(["content ilk a", "notes ilk b"]);
    expect(overflow(all, { count: 9, size: 30 })).toEqual([]);
  });
  it("silinen alanın ve kalıcı silinen sayfanın kopyası durmaz", () => {
    const keys = ["owner", "spaces", "snapshot ilk", "snapshot eski", "content ilk a", "content ilk b", "content eski a", "openTasks ilk"];
    expect(orphans(keys, new Set(["ilk"]))).toEqual(["snapshot eski", "content eski a"]);
    expect(orphans(keys, new Set(["ilk", "eski"]), { space: "ilk", pages: new Set(["a"]) })).toEqual(["content ilk b"]);
  });
});

describe("kendi yazdığını silmek", () => {
  const left = () => world.store.snapshot().pages.length;
  const trash = (one: Awaited<ReturnType<World["tab"]>>) => one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
  /** Başka bir yerden gelen kayıt. */
  const other = (id: string, set: object) => world.store.receive({ since: null, batches: [{ id: crypto.randomUUID(), tab: "mac", ops: [{ op: "put", table: "pages", id, set }] }] } as never, false);

  it("yazının yanıtı yolda kaybolduysa da sayfa silinir", async () => {
    const one = await world.tab("1");
    await one.write("a", "benim yazım");
    trash(one);
    world.deaf = true;
    await one.send();
    world.deaf = false;
    one.space.erasePages(["a"]);
    await one.send();
    await settle();
    expect([left(), one.said]).toEqual([0, []]);
  });

  it("yazı yoldayken başkası başka sayfayı değiştirdiyse de silinir; aynı sayfaya yazdıysa silinmez", async () => {
    for (const [id, stays] of [["z", 1], ["a", 2]] as const) {
      const one = await world.tab(`sekme ${id}`);
      if (!one.space.page("a")) one.space.putPages([{ id: "a", set: { title: "Yine" } }]), await one.send();
      await one.write("a", `benim yazım ${id}`);
      trash(one);
      await one.space.saver.flush();
      other(id, { title: "başka" });
      const sending = one.outbox.send();
      await Promise.resolve();
      one.space.erasePages(["a"]);
      void one.space.saver.flush();
      await sending;
      await one.send();
      await settle();
      // İlk turda yalnız "z" kalır; ikincide "a" da korunur.
      expect(left(), id).toBe(stays);
    }
  });

  it("bağlantısız yazılıp silinen sayfa ve kenar notu, yeni sekme gönderince de silinir", async () => {
    const one = await world.tab("1");
    const note = (op: object) => one.space.saver.push([op as Op]);
    note({ op: "put", table: "comments", id: "k", set: { page: "a", text: "kalan" } });
    await one.send();
    world.online = false;
    note({ op: "put", table: "comments", id: "n", set: { page: "a", text: "not" } });
    await one.send();
    note({ op: "erase", table: "comments", ids: ["n"] });
    await one.space.saver.flush();
    await settle();
    one.kill();
    world.online = true;
    const two = await world.tab("2");
    await settle();
    expect(world.store.ofPage("comments", "a").map(({ id }) => id)).toEqual(["k"]);
    world.online = false;
    await two.write("a", "bağlantısız");
    trash(two);
    await two.send();
    two.space.erasePages(["a"]);
    await two.space.saver.flush();
    await settle();
    two.kill();
    world.online = true;
    const three = await world.tab("3");
    await settle();
    expect([left(), three.space.page("a"), world.shelf.size]).toEqual([0, undefined, 0]);
  });
});

it("kenar notunu eski hâlinden kapatmak başka sekmede düzeltilen metni geri almaz", async () => {
  const note = { page: "a", parent: null, anchor: null, text: "ilk", created_at: 1, resolved_at: null };
  const write = (set: object) => ({ op: "put", table: "comments", id: "n", set }) as unknown as Op;
  world.store.apply([write(note)]);
  const [one, two] = [await world.tab("1"), await world.tab("2")];
  for (const each of [one, two]) each.outbox.readNotes(world.store.ofPage("comments", "a") as never);
  one.outbox.add([write({ ...note, text: "düzeltildi" })]);
  two.outbox.add([write({ ...note, resolved_at: 7 })]);
  await one.outbox.send();
  await two.outbox.send();
  expect(world.store.ofPage("comments", "a")).toMatchObject([{ text: "düzeltildi", resolved_at: 7 }]);
});

it("okunan kenar notlarına bekleyenler eklenir: silinen geri gelmez, gönderilmeyen kaybolmaz, üstüne yazılan sunucudakini bilir", async () => {
  const note = (id: string, text: string, created_at: number) => ({ id, page: "a", parent: null, anchor: null, text, created_at, resolved_at: null });
  const write = (id: string, set: object) => ({ op: "put", table: "comments", id, set }) as unknown as Op;
  const { id: _, ...first } = note("silinen", "silinecek", 1);
  const { id: __, ...second } = note("duran", "ilk", 2);
  world.store.apply([write("silinen", first), write("duran", second)]);
  const [one, two] = [await world.tab("1"), await world.tab("2")];
  /** `notes`un yaptığı: önce sunucudakiler akla alınır, sonra bekleyenler üstüne konur. */
  const read = (tab: typeof one) => {
    const found = world.store.ofPage("comments", "a") as never;
    tab.outbox.readNotes(found);
    return tab.outbox.withWaiting("a", found);
  };
  read(one);
  world.online = false;
  one.outbox.add([{ op: "erase", table: "comments", ids: ["silinen"] }]);
  one.outbox.add([write("duran", { ...second, resolved_at: 7 })]);
  one.outbox.add([write("yeni", { ...second, text: "bekleyen", created_at: 3 }), write("başka", { ...second, page: "b", text: "başka sayfada" })]);
  await one.outbox.send();
  const shown = [{ id: "duran", text: "ilk", resolved_at: 7 }, { id: "yeni", text: "bekleyen" }];
  // Yeniden okumak bekleyeni ezmez; iki kez okumak da.
  for (let i = 0; i < 2; i++) expect(read(one)).toMatchObject(shown);
  expect(read(one)).toHaveLength(2);
  // O sırada başka sekme metni düzeltti: bekleyen "kapat" eski metni geri yazmaz.
  world.online = true;
  read(two);
  two.outbox.add([write("duran", { ...second, text: "düzeltildi" })]);
  await two.outbox.send();
  await one.outbox.send();
  expect(read(one)).toMatchObject([{ id: "duran", text: "düzeltildi", resolved_at: 7 }, { id: "yeni", text: "bekleyen" }]);
  expect(world.store.ofPage("comments", "a")).toHaveLength(2);
});

describe("aynı sayfa iki sekmede", () => {
  it("birinde yazılan öbüründe kendiliğinden görünür, geçmişe gereksiz kopya girmez", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    await two.space.content("a");
    await one.write("a", "ilk ve sonrası");
    one.space.putPages([{ id: "a", set: { title: "Yeni ad" } }]);
    await one.send();
    await settle();
    expect([wordsOf(await two.space.content("a")), wordsOf(two.seen.a!), two.space.page("a")!.title]).toEqual(["ilk ve sonrası", "ilk ve sonrası", "Yeni ad"]);
    // Öbür sekme görüp üstüne yazınca çakışma değildir.
    await two.write("a", "ilk ve sonrası, devamı");
    await two.send();
    await settle();
    expect([one.said, two.said, world.text("a"), wordsOf(await one.space.content("a"))]).toEqual([[], [], "ilk ve sonrası, devamı", "ilk ve sonrası, devamı"]);
  });

  it("ikisi birden yazarsa son yazan kalır, öbürünün yazısı geçmişe girer ve ikisine de söylenir", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    await one.write("a", "birinin yazısı");
    await two.write("a", "ikincinin yazısı");
    await one.send();
    await settle();
    // Bekleyen yazısı olan sekmenin ekranı ezilmez.
    expect(wordsOf(await two.space.content("a"))).toBe("ikincinin yazısı");
    await two.send();
    await settle();
    expect(world.text("a")).toBe("ikincinin yazısı");
    expect(world.history("a")).toContain("birinin yazısı");
    expect([one.said, two.said]).toEqual([[["clash", ["a"]]], [["clash", ["a"]]]]);
    expect(wordsOf(await one.space.content("a"))).toBe("ikincinin yazısı");
  });

  it("üstüne yazılan yalnız resimse de geçmişe girer ve söylenir; boş sayfa için bir şey söylenmez", async () => {
    const page = (block: Record<string, Json>): Json => ({ v: 1, blocks: [{ id: "b1", ...block }] });
    const send = (tab: string, content: Json) =>
      world.store.receive({ since: null, batches: [{ id: `${tab}-${world.store.snapshot().rev}`, tab, ops: [{ op: "content", id: "a", content, text: "", links: [], tasks: [], base: 0 }] }] }, true).answer.conflicts;
    const picture = page({ type: "image", props: { file: "ab".repeat(32) } });
    const versions = () => world.store.ofPage("versions", "a").map(({ content }) => content);
    send("1", page({ type: "text" }));
    const before = versions().length;
    expect(send("2", picture)).toEqual([]);
    expect(versions()).toHaveLength(before);
    // Az önce başka bir hâl saklanmış olsa da on dakikalık aralık çakışanı yutmaz.
    expect(send("1", page({ type: "text" }))).toEqual(["a"]);
    expect(versions()).toContainEqual(picture);
    send("2", page({ type: "divider" }));
    expect(send("1", picture)).toEqual(["a"]);
    expect(versions()).toContainEqual(page({ type: "divider" }));
  });

  it("sürekli aynı anda yazarken üstüne yazılan her hâl geçmişe girer", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    for (let i = 0; i < 6; i++) {
      await one.write("a", `bir ${i}`);
      await two.write("a", `iki ${i}`);
      await one.send();
      await two.send();
      await settle();
    }
    expect(world.history("a")).toEqual(expect.arrayContaining(Array.from({ length: 6 }, (_, i) => `bir ${i}`)));
    expect([one.said.length, two.said.length]).toEqual([6, 6]);
  });

  it("satırın ayrı alanları birleşir; aynı alana yazılanın eskisi geçmişte durur", async () => {
    world.store.apply([
      { op: "put", table: "pages", id: "db", set: { kind: "database", fields: [{ id: "f1", name: "Yer" }] } },
      { op: "put", table: "pages", id: "row", set: { parent: "db", title: "Satır", props: { f1: "Ankara", f2: 1 } } },
    ]);
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    one.space.putPages([{ id: "row", set: { props: { f1: "Ankara", f2: 2 } } }]);
    two.space.putPages([{ id: "row", set: { props: { f1: "İzmir", f2: 1 } } }]);
    await one.send();
    await two.send();
    await settle();
    expect(world.store.snapshot().pages.find(({ id }) => id === "row")!.props).toEqual({ f1: "İzmir", f2: 2 });
    expect([one.space.page("row")!.props, two.space.page("row")!.props]).toEqual([{ f1: "İzmir", f2: 2 }, { f1: "İzmir", f2: 2 }]);
    expect(one.said).toEqual([]);

    one.space.putPages([{ id: "row", set: { props: { f1: "Bursa", f2: 2 }, title: "Birinin adı" } }]);
    two.space.putPages([{ id: "row", set: { props: { f1: "Van", f2: 2 }, title: "İkincinin adı" } }]);
    await one.send();
    await two.send();
    expect(world.store.ofPage("versions", "row")).toMatchObject([{ title: "Birinin adı", content: { blocks: [{ content: [{ text: "Yer: Bursa" }] }] } }]);
    expect(two.said).toEqual([["clash", ["row"]]]);
  });

  it("bir ayarın ayrı yerleri birleşir", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    one.space.putSetting("look", { style: "airy" });
    two.space.putSetting("look", { warm: true });
    await one.send();
    await two.send();
    await settle();
    expect(world.store.snapshot().settings.look).toEqual({ style: "airy", warm: true });
    expect(one.space.setting("look")).toEqual({ style: "airy", warm: true });
  });

  it("başka yerde kalıcı silinen sayfaya yazılan, sayfayı geri getirir", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    await two.write("a", "silinirken yazılan");
    one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    one.space.erasePages(["a"]);
    await one.send();
    expect(world.store.snapshot().pages).toEqual([]);
    await two.send();
    expect([world.text("a"), world.store.snapshot().pages[0]!.title, two.said]).toEqual(["silinirken yazılan", "Sayfa", [["revived", ["a"]]]]);
  });

  it("çöpten geri getirilen sayfayı, öbür sekmenin geç gelen kalıcı silmesi silmez", async () => {
    world.store.apply([{ op: "put", table: "pages", id: "a", set: { trashed_at: 5 } }]);
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    one.space.erasePages(["a"]);
    await one.space.saver.flush();
    two.space.putPages([{ id: "a", set: { trashed_at: null } }]);
    await two.send();
    await one.send();
    await settle();
    expect([world.text("a"), one.space.page("a")?.trashed_at]).toEqual(["ilk", null]);
  });

  it("sunucunun almadığı taşıma, aynı anda yazılan adı ve değeri düşürmez", async () => {
    world.store.apply([{ op: "put", table: "pages", id: "b", set: { title: "B" } }]);
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    two.space.putPages([{ id: "a", set: { parent: "b" } }]);
    two.space.putPages([{ id: "a", set: { title: "Yeni ad", props: { x: "1" } } }]);
    await two.space.saver.flush();
    world.store.apply([{ op: "put", table: "pages", id: "b", set: { parent: "a" } }]);
    await two.send();
    expect(world.store.snapshot().pages.find(({ id }) => id === "a")).toMatchObject({ title: "Yeni ad", props: { x: "1" }, parent: null });
    expect(two.outbox.state).toBe("rejected");
    one.kill();
  });

  it("silinen sayfaya yazılan not, sayfayı adıyla geri getirir", async () => {
    const two = await world.tab("2");
    two.outbox.add([{ op: "put", table: "comments", id: "n", set: { page: "a", text: "not" } } as never]);
    world.store.apply([{ op: "erase", table: "pages", ids: ["a"] }]);
    await two.send();
    expect(world.store.snapshot().pages.map(({ title }) => title)).toEqual(["Sayfa"]);
  });

  it("silinen sayfa ve not öbür sekmeden de kalkar", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    one.space.erasePages(["a"]);
    await one.send();
    await settle();
    expect(two.space.page("a")).toBeUndefined();
  });
});

describe("bağlantı yokken", () => {
  it("kalıcı silinen sayfaya arada başka yerde yazılmışsa yazı silinmez, sayfa çöpte geri gelir", async () => {
    const one = await world.tab("1");
    world.online = false;
    // Silen sekme de önce kendisi yazmış olabilir; onunki öbürünün yazısını örtmemeli.
    await one.write("a", "silenin yazdığı");
    one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    expect(await one.send()).toBe(false);
    one.space.erasePages(["a"]);
    await one.space.saver.flush();
    world.store.receive({ since: null, batches: [{ id: "m", tab: "mac", ops: [{ op: "content", id: "a", content: written("mac'te yazılan"), text: "mac'te yazılan", links: [], tasks: [], base: 2 }] }] }, false);
    world.online = true;
    expect(await one.send()).toBe(true);
    await settle();
    expect([world.text("a"), ...world.history("a")]).toEqual(expect.arrayContaining(["silenin yazdığı", "mac'te yazılan"]));
    expect([world.store.snapshot().pages[0]?.trashed_at, one.space.page("a")?.trashed_at]).toEqual([5, 5]);
    // Kişi görüp yeniden silerse silinir.
    one.space.erasePages(["a"]);
    await one.send();
    expect(world.store.snapshot().pages).toEqual([]);
  });

  it("kendi yazdığı sayfayı silen sekme engellenmez", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "bağlantısız");
    expect(await one.send()).toBe(false);
    one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    one.space.erasePages(["a"]);
    await one.space.saver.flush();
    world.online = true;
    await one.send();
    expect(world.store.snapshot().pages).toEqual([]);
  });

  it("yazı yoldayken silinen sayfa silinir", async () => {
    const one = await world.tab("1");
    await one.write("a", "yoldaki yazı");
    const sending = one.outbox.send();
    one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    one.space.erasePages(["a"]);
    await one.space.saver.flush();
    await sending;
    await one.send();
    expect(world.store.snapshot().pages).toEqual([]);
  });

  it("yazılanlar saklanır, sekme kapansa da sonraki açılışta gönderilir", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "bağlantısız");
    one.space.putPages([{ id: "yeni", set: { title: "Yeni sayfa" } }]);
    expect(await one.send()).toBe(false);
    expect([one.outbox.state, world.text("a")]).toEqual(["waiting", "ilk"]);
    await one.write("a", "bağlantısız, devamı");
    await settle();
    one.kill();
    world.online = true;
    const two = await world.tab("2");
    expect([world.text("a"), two.space.page("yeni")?.title, wordsOf(await two.space.content("a")), world.shelf.size]).toEqual(["bağlantısız, devamı", "Yeni sayfa", "bağlantısız, devamı", 0]);
  });

  it("arada başka yerde yazılan, kapalı sekmede bekleyen yazının altında kaybolmaz", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "eski sekmenin yazısı");
    await one.send();
    one.kill();
    world.online = true;
    world.store.receive({ since: null, batches: [{ id: "x", tab: "telefon", ops: [{ op: "content", id: "a", content: written("telefonda yazılan"), text: "telefonda yazılan", links: [], tasks: [], base: 99 }] }] }, false);
    await world.tab("2");
    expect([world.text("a"), world.history("a")]).toEqual(["eski sekmenin yazısı", expect.arrayContaining(["telefonda yazılan"])]);
  });

  it("artan aralıkla yeniden dener, bağlantı gelince kendiliğinden gönderir", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "bekleyen");
    await vi.advanceTimersByTimeAsync(SENDING.delay + 100_000);
    expect(world.requests).toBeLessThan(12);
    world.online = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect([world.text("a"), one.outbox.state, world.shelf.size]).toEqual(["bekleyen", "ok", 0]);
  });

  it("yanıtı yolda kaybolan kayıt ikinci kez yazılmaz", async () => {
    const one = await world.tab("1");
    world.deaf = true;
    await one.write("a", "bir");
    await one.send();
    const rev = world.store.rev();
    world.deaf = false;
    await one.send();
    expect([world.store.rev(), world.text("a"), one.said]).toEqual([rev, "bir", []]);
    await one.write("a", "iki");
    await one.send();
    expect([world.text("a"), one.said]).toEqual(["iki", []]);
  });

  it("kapanırken gönderilen kayda sonradan yazılan da ulaşır", async () => {
    const one = await world.tab("1");
    await one.write("a", "kapanırken");
    one.outbox.leave();
    await one.write("a", "kapanmadı, sürüyor");
    await one.send();
    expect(world.text("a")).toBe("kapanmadı, sürüyor");
  });

  it("tarayıcı saklayamıyorsa kaybolabilir der", async () => {
    const one = await world.tab("1");
    const box = new Outbox("3", { send: () => Promise.reject(new TypeError()), changes: () => Promise.reject(), content: () => Promise.reject() }, { put: () => Promise.reject(new Error("dolu")), putNow: () => false, drop: () => {}, left: async () => [] });
    box.start({ pages: [], settings: {}, rev: 0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    box.add([{ op: "put", table: "settings", id: "x", set: { value: 1 } }]);
    await box.send();
    expect([box.wouldLose(), box.state, one.outbox.wouldLose()]).toEqual([true, "losing", false]);
  });
});

describe("sınıra takılınca", () => {
  const until = () => Date.now() + 5 * 60 * 60_000;
  it("günlük hak dolunca yazılan bekler, yenilenene kadar sunucuya gidilmez, yenilenince kendiliğinden gider", async () => {
    const one = await world.tab("1");
    world.limit = { kind: "dayLimit", until: until() };
    await one.write("a", "bekleyen");
    expect(await one.send()).toBe(false);
    expect([one.outbox.state, one.outbox.limit, world.text("a")]).toEqual(["limited", world.limit, "ilk"]);
    const { requests } = world;
    await one.write("a", "bekleyen, sürüyor");
    one.outbox.leave();
    await vi.advanceTimersByTimeAsync(4 * 60 * 60_000);
    expect([world.requests, one.outbox.state, one.outbox.wouldLose()]).toEqual([requests, "limited", false]);
    expect(JSON.stringify([...world.shelf.values()])).toContain("bekleyen, sürüyor");
    world.limit = undefined;
    await vi.advanceTimersByTimeAsync(70 * 60_000);
    expect([world.text("a"), one.outbox.state, one.outbox.limit, world.shelf.size]).toEqual(["bekleyen, sürüyor", "ok", undefined, 0]);
  });

  it("sekme kapanırsa bekleyen, sonraki açılışta gider; hak hâlâ doluysa durur", async () => {
    const one = await world.tab("1");
    world.limit = { kind: "dayFull", until: until() };
    await one.write("a", "kapanan sekmenin yazısı");
    await one.send();
    one.kill();
    const two = await world.tab("2");
    expect([world.text("a"), world.shelf.size, two.outbox.state]).toEqual(["ilk", 1, "limited"]);
    // Yenileyen kişi yazdığını görür, üstüne yazmayı sürdürür.
    expect(wordsOf(await two.space.content("a"))).toBe("kapanan sekmenin yazısı");
    two.outbox.add([{ op: "put", table: "pages", id: "yeni", set: { title: "yeni sayfa" } }]);
    await two.send();
    two.kill();
    const three = await world.tab("3");
    expect(three.space.page("yeni")?.title).toBe("yeni sayfa");
    three.kill();
    world.limit = undefined;
    await world.tab("4");
    expect([world.text("a"), world.shelf.size]).toEqual(["kapanan sekmenin yazısı", 0]);
  });

  it("“Yeniden dene” beklemeden sorar", async () => {
    const one = await world.tab("1");
    world.limit = { kind: "dayLimit", until: until() };
    await one.write("a", "x");
    await one.send();
    one.outbox.retry();
    await settle();
    expect(one.outbox.state).toBe("limited");
    world.limit = undefined;
    one.outbox.retry();
    await settle();
    expect([one.outbox.state, world.text("a")]).toEqual(["ok", "x"]);
  });

  it("yer doluyken sığmayan yazı bekler, öbürleri gider; kısaltınca ya da yer açılınca o da gider", async () => {
    const one = await world.tab("1");
    world.store.apply([{ op: "put", table: "pages", id: "b", set: { title: "b" } }]);
    one.outbox.wake(world.store.rev());
    await settle();
    world.most = 20;
    const long = "çok uzun bir yazı, sığmaz";
    await one.write("a", long);
    one.outbox.add([{ op: "put", table: "pages", id: "a", set: { title: "yeni ad" } }]);
    await one.send();
    await one.write("b", "kısa");
    await one.send();
    expect([world.text("a"), world.text("b"), one.outbox.state]).toEqual(["ilk", "kısa", "notesFull"]);
    expect(world.shelf.size).toBeGreaterThan(0);
    await one.write("a", "kısaldı");
    await one.send();
    expect([world.text("a"), one.outbox.state, world.shelf.size]).toEqual(["kısaldı", "ok", 0]);
    await one.write("a", long);
    await one.send();
    world.most = Number.POSITIVE_INFINITY;
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect([world.text("a"), one.outbox.state, world.shelf.size]).toEqual([long, "ok", 0]);
  });

  it("yer doluyken kalıcı silme bekleyen yazının arkasında kalmaz; silinen sayfanın bekleyeni de düşer", async () => {
    const one = await world.tab("1");
    world.store.apply([{ op: "put", table: "pages", id: "b", set: { title: "b" } }]);
    one.outbox.wake(world.store.rev());
    await settle();
    world.most = 5;
    await one.write("a", "sığmayan bir");
    await one.write("b", "sığmayan iki");
    await one.send();
    expect(one.outbox.state).toBe("notesFull");
    one.outbox.add([{ op: "put", table: "pages", id: "b", set: { trashed_at: 1 } }]);
    await one.send();
    one.outbox.add([{ op: "erase", table: "pages", ids: ["b"] }]);
    world.most = 12;
    await one.send();
    expect([world.store.snapshot().pages.map(({ id }) => id), world.text("a"), one.outbox.state, world.shelf.size]).toEqual([["a"], "sığmayan bir", "ok", 0]);
  });

  it("kapanmış sekmenin sığmayan yazısı atılmaz", async () => {
    const one = await world.tab("1");
    world.most = 5;
    await one.write("a", "sığmayan");
    await one.send();
    one.kill();
    const two = await world.tab("2");
    expect([world.shelf.size > 0, wordsOf(await two.space.content("a"))]).toEqual([true, "sığmayan"]);
    await two.send();
    expect(two.outbox.state).toBe("notesFull");
    two.kill();
    world.most = 100;
    await world.tab("3");
    expect([world.text("a"), world.shelf.size]).toEqual(["sığmayan", 0]);
  });

  it("hesap silinince bekleyenler gönderilmez, sonra yazılan saklanmaz", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "bekleyen");
    await one.send();
    world.shelf.clear();
    let told = 0;
    one.outbox.onErased = () => void told++;
    one.outbox.hear({ accountGone: true });
    one.outbox.abandon();
    world.online = true;
    await one.write("a", "sonradan");
    one.outbox.leave();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect([told, world.text("a"), world.shelf.size]).toEqual([1, "ilk", 0]);
  });
});

describe("gönderme", () => {
  it("yazmaya ara verilince 3 saniyede, durulmazsa 20 saniyede gider", async () => {
    const one = await world.tab("1");
    await one.write("a", "x");
    await vi.advanceTimersByTimeAsync(2900);
    expect(world.text("a")).toBe("ilk");
    await vi.advanceTimersByTimeAsync(200);
    expect(world.text("a")).toBe("x");
    const before = world.requests;
    for (let i = 0; i < 38; i++) {
      await one.write("a", `x${i}`);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(world.requests - before).toBe(1);
  });

  it("gezinirken değişen ayar tek başına gönderim başlatmaz, değişmeyen değer hiç yazılmaz", async () => {
    const one = await world.tab("1");
    const before = world.requests;
    one.space.putSetting("recent", ["a"]);
    await one.space.saver.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(world.requests).toBe(before);
    expect(world.shelf.size).toBe(1);
    await one.send();
    one.space.putSetting("recent", ["a"]);
    one.space.putPages([{ id: "a", set: { title: "Sayfa" } }]);
    await one.send();
    expect(world.requests).toBe(before + 1);
  });

  it("kurala uymayan tek işlem öbürlerini durdurmaz, reddedildiği söylenir", async () => {
    const one = await world.tab("1");
    one.outbox.add([
      { op: "put", table: "pages", id: "b", set: { title: "sağlam" } },
      { op: "put", table: "pages", id: "a", set: { parent: "a" } },
      { op: "put", table: "pages", id: "c", set: { title: "bu da" } },
    ]);
    await one.outbox.send();
    expect([world.store.snapshot().pages.map(({ title }) => title).sort(), one.outbox.state, world.shelf.size]).toEqual([["Sayfa", "bu da", "sağlam"], "rejected", 0]);
    one.outbox.retry();
    expect(one.outbox.state).toBe("ok");
  });

  it("çok büyük kayıt parçalara bölünür, sırası bozulmaz", async () => {
    const one = await world.tab("1");
    const long = "ş".repeat(1_500_000);
    one.outbox.add([..."bcde"].flatMap((id): Op[] => [{ op: "put", table: "pages", id, set: { title: id } }, { op: "content", id, content: written(long), text: "", links: [], tasks: [] }]));
    await one.outbox.send();
    expect([world.store.snapshot().pages.length, world.text("e")!.length, world.shelf.size]).toEqual([5, long.length, 0]);
  });

  it("büyük içe aktarma ve çöpü boşaltma sunucunun adım sınırına takılmaz", async () => {
    const receive = vi.spyOn(world.store, "receive");
    const largest = () => Math.max(...receive.mock.calls.map(([{ batches }]) => batches.reduce((sum, { ops }) => sum + stepsOf(ops), 0)));
    const one = await world.tab("1");
    const ids = Array.from({ length: MOST_STEPS + 500 }, (_, i) => `satir${i}`);
    one.outbox.add(ids.map((id): Op => ({ op: "put", table: "pages", id, set: { title: id, trashed_at: 1 } })));
    await one.outbox.send();
    expect([world.store.snapshot().pages.length, one.outbox.state, world.shelf.size]).toEqual([ids.length + 1, "ok", 0]);
    // Biri arada başka yerde geri getirildi; çöpü boşaltırken o yerinde kalır.
    world.store.apply([{ op: "put", table: "pages", id: ids.at(-1), set: { trashed_at: null } }]);
    one.outbox.add([{ op: "erase", table: "pages", ids }]);
    await one.outbox.send();
    expect([world.store.snapshot().pages.map(({ id }) => id).sort(), one.outbox.state, world.shelf.size]).toEqual([["a", ids.at(-1)], "ok", 0]);
    expect(largest()).toBeLessThan(MOST_STEPS / 3);
  });

  it("bölünmeden kapanan sekmenin büyük aktarması parça parça gider; hak yarıda dolarsa kalanı bekler, sonra yazılan ezilmez", async () => {
    world.online = false;
    const one = await world.tab("1");
    const ids = Array.from({ length: 2500 }, (_, i) => `not${i}`);
    one.outbox.add(ids.flatMap((id): Op[] => [{ op: "put", table: "pages", id, set: { title: id } }, { op: "content", id, content: written(id), text: id, links: [], tasks: [] }]));
    await settle();
    expect(world.shelf.size).toBe(1);
    one.kill();
    const [whole] = world.shelf.values();
    // Arkasından yazılmış bir düzeltme.
    world.shelf.set("sonra", { ...whole!, id: "sonra", at: whole!.at + 1, ops: [{ op: "content", id: "not0", content: written("düzeltildi"), text: "düzeltildi", links: [], tasks: [], base: 0 }] });
    world.online = true;
    // Sunucu, günün hakkına sığmayan isteği hiç başlatmadan geri çevirir.
    let room = 3000;
    const receive = world.store.receive.bind(world.store);
    vi.spyOn(world.store, "receive").mockImplementation((body, ...more) => {
      const steps = body.batches.reduce((sum, { ops }) => sum + stepsOf(ops), 0);
      if (steps > room) throw { kind: "dayLimit", message: "", until: Date.now() + 60_000 };
      room -= steps;
      return receive(body, ...more);
    });
    const two = await world.tab("2");
    const half = world.store.snapshot().pages.length;
    expect(half).toBeGreaterThan(1000);
    expect(half).toBeLessThan(2000);
    expect([two.outbox.state, two.space.livePages().length]).toEqual(["limited", 2501]);
    room = 10_000;
    await vi.advanceTimersByTimeAsync(40 * 60_000);
    expect([world.store.snapshot().pages.length, two.outbox.state, world.shelf.size, world.text("not0"), world.text("not2499")]).toEqual([2501, "ok", 0, "düzeltildi", "not2499"]);
  });

  it("sınırdan önce saklanmış çok büyük silme de sonraki açılışta gider", async () => {
    const ids = Array.from({ length: MOST_STEPS + 500 }, (_, i) => `eski${i}`);
    world.store.apply(ids.map((id) => ({ op: "put", table: "pages", id, set: { trashed_at: 1 } })));
    world.shelf.set("eski", { id: "eski", tab: "kapalı", space: "ilk", at: 1, v: 1, pages: {}, ops: [{ op: "erase", table: "pages", ids, live: [] }] });
    const one = await world.tab("1");
    expect([world.store.snapshot().pages.map(({ id }) => id), one.outbox.state, world.shelf.size]).toEqual([["a"], "ok", 0]);
  });
});

it("birleştirme: ayrı yerler birleşir, silinen döner mi diye bakar", () => {
  const lost: string[] = [];
  const mix = (was: Json, now: Json, mine: Json) => merge(was, now, mine, (_, old) => void lost.push(old));
  expect(mix({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1 })).toEqual({ a: 2 });
  expect(mix({ a: 1 }, {}, { a: 2 })).toEqual({ a: 2 });
  expect(mix({ a: 1 }, {}, { a: 1, b: 1 })).toEqual({ b: 1 });
  const field = (id: string, name: string) => ({ id, name });
  expect(mix([field("1", "a"), field("2", "b")], [field("1", "A"), field("2", "b"), field("3", "c")], [field("2", "b"), field("1", "a")])).toEqual([field("2", "b"), field("1", "A"), field("3", "c")]);
  expect(mix("x", "y", "z")).toBe("z");
  expect(lost).toEqual(["y"]);
});

describe("aynı tarayıcıda başka hesap", () => {
  it("bekleyen yazı başka hesaba gitmez, sahibi girince gider", async () => {
    const ayse = await world.tab("bir", "ayse");
    world.online = false;
    await ayse.write("a", "Ayşe'nin yazısı");
    await ayse.send();
    ayse.kill();
    world.online = true;
    const bora = await world.tab("iki", "bora");
    await bora.send();
    expect(world.text("a")).not.toBe("Ayşe'nin yazısı");
    expect([...world.shelf.values()].map(({ who }) => who)).toEqual(["ayse"]);
    bora.kill();
    await world.tab("üç", "ayse");
    expect([world.text("a"), world.shelf.size]).toEqual(["Ayşe'nin yazısı", 0]);
  });

  it("oturum kapanınca gönderme durur, yazılan tarayıcıda saklanmaya devam eder", async () => {
    const tab = await world.tab("bir", "ayse");
    tab.outbox.hear({ signedOut: true });
    const { requests } = world;
    await tab.write("a", "çıktıktan sonra");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([tab.outbox.state, world.shelf.size > 0]).toEqual(["signedOut", true]);
    // Yalnız sayfanın okunması; gönderme yok.
    expect(world.requests - requests).toBeLessThanOrEqual(1);
    expect(world.text("a")).not.toBe("çıktıktan sonra");
    tab.kill();
    await world.tab("iki", "ayse");
    expect(world.text("a")).toBe("çıktıktan sonra");
  });

  it("kalan yazı giriş ekranında söylenir, yalnız istenince silinir, açık sekmeninkine dokunulmaz", async () => {
    const [closed, open] = [await world.tab("bir", "ayse"), await world.tab("iki", "ayse")];
    world.online = false;
    await closed.write("a", "kapanan");
    await closed.send();
    const screen = new Outbox("üç", {} as never, open.shelf);
    expect(await screen.leftovers()).toBe(false);
    closed.kill();
    expect([await screen.leftovers(), await screen.leftovers(), world.shelf.size > 0]).toEqual([true, true, true]);
    await open.write("a", "açık sekme");
    await open.send();
    expect([await screen.discard(), await screen.leftovers()]).toEqual([true, false]);
    expect([...world.shelf.values()].map(({ tab }) => tab)).toEqual(["iki"]);
  });

  it("girişten önceki kimliksiz kayıt hiçbir hesaba gitmez", async () => {
    const old = await world.tab("bir");
    world.online = false;
    await old.write("a", "deneme defteri");
    await old.send();
    old.kill();
    for (const parcel of world.shelf.values()) delete parcel.who;
    world.online = true;
    await world.tab("iki", "ayse");
    expect(world.shelf.size).toBe(1);
    await world.tab("üç");
    expect([world.text("a"), world.shelf.size]).toEqual(["deneme defteri", 0]);
  });
});

describe("yanıtı kaybolan, geciken ve üst üste binen kayıtlar", () => {
  const others = (tab: string, ...ops: object[]) => world.store.receive({ since: null, batches: [{ id: crypto.randomUUID(), tab, ops }] } as never, false);
  const content = (text: string) => ({ op: "content", id: "a", content: written(text), text, links: [], tasks: [], base: world.store.contentAt("a")!.rev });
  const catchUp = async (tab: Awaited<ReturnType<World["tab"]>>) => {
    tab.outbox.hear({ rev: world.store.rev() });
    await vi.advanceTimersByTimeAsync(20_000);
  };

  it("yanıtı kaybolan kayıt, arada yüzlerce başka kayıt yazılsa da ikinci kez uygulanmaz", async () => {
    const one = await world.tab("telefon");
    world.deaf = true;
    await one.write("a", "telefondan");
    await one.send();
    one.kill();
    world.deaf = false;
    others("mac", content("sonra mac'ten"));
    for (let i = 0; i < 300; i++) others("mac", { op: "put", table: "pages", id: "a", set: { title: `Ad ${i}` } });
    const rev = world.store.rev();
    await world.tab("telefon 2");
    expect([world.text("a"), world.store.rev(), world.shelf.size]).toEqual(["sonra mac'ten", rev, 0]);
  });

  it("yanıtı kaybolan kayıt tanınınca arada başka yerde yazılan ekrana gelir", async () => {
    const one = await world.tab("1");
    world.deaf = true;
    await one.write("a", "bir");
    await one.send();
    world.deaf = false;
    others("mac", content("mac"), { op: "put", table: "pages", id: "a", set: { title: "Mac adı" } });
    // Haberi yazısı beklerken duyar; o yüzden ekrana almaz.
    one.outbox.hear(structuredClone(world.store.changes(one.outbox.base().rev)) as Changes);
    await one.send();
    await settle();
    expect([wordsOf(one.seen.a!), one.space.page("a")?.title]).toEqual(["mac", "Mac adı"]);
  });

  it("eski kopyadan okunan sayfa, haberi olmasa da bağlantı gelince yenilenir", async () => {
    const one = await world.tab("1");
    world.copies.set("a", structuredClone(world.store.contentAt("a")) as { content: Json; rev: number });
    others("mac", content("yeni hâli"));
    await catchUp(one);
    // Liste yeni, sayfanın yazısı eski kopyalanmış.
    const kept = structuredClone(one.outbox.base());
    one.kill();
    const two = await world.tab("2", "yerel", kept);
    expect(wordsOf(await two.space.content("a"))).toBe("ilk");
    two.outbox.wake(world.store.rev());
    await settle();
    expect(wordsOf(two.seen.a!)).toBe("yeni hâli");
  });

  it("bekleyen yazının altında kalan, görülmemiş yazı kalıcı silmeyle yok olmaz", async () => {
    const one = await world.tab("1");
    one.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    await one.send();
    world.online = false;
    await one.write("a", "benim");
    await one.space.saver.flush();
    others("mac", content("görülmeyen"));
    one.outbox.hear(structuredClone(world.store.changes(one.outbox.base().rev)) as Changes);
    await settle();
    one.space.erasePages(["a"]);
    world.online = true;
    await one.send();
    await settle();
    expect([world.text("a"), ...world.history("a")]).toContain("görülmeyen");
  });

  it("sunucunun almadığı taşıma ekranda da geri döner", async () => {
    const one = await world.tab("1");
    one.space.putPages([{ id: "b", set: { title: "B", position: "a1" } }]);
    await one.send();
    world.online = false;
    one.space.putPages([{ id: "a", set: { parent: "b" } }]);
    await one.space.saver.flush();
    others("mac", { op: "put", table: "pages", id: "b", set: { parent: "a" } });
    world.online = true;
    await one.send();
    await catchUp(one);
    expect([one.space.page("a")?.parent ?? null, one.space.page("b")?.parent, one.outbox.state]).toEqual([null, "a", "rejected"]);
  });

  it("aynı tarayıcıda iki sekmenin bağlantısız yazdıklarının ikisi de kurtarılabilir", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    world.online = false;
    await one.write("a", "birinci sekme");
    await one.space.saver.flush();
    await vi.advanceTimersByTimeAsync(1000);
    await two.write("a", "ikinci sekme");
    await two.space.saver.flush();
    const kept = structuredClone(two.outbox.base());
    one.kill();
    two.kill();
    const three = await world.tab("3", "yerel", kept);
    world.online = true;
    await three.send();
    expect(world.text("a")).toBe("ikinci sekme");
    expect(world.history("a")).toContain("birinci sekme");
    expect(three.said).toContainEqual(["clash", ["a"]]);
  });

  it("aynı tarayıcıda bir sekmenin yazdığı, onu görmeyen öbür sekmenin kalıcı silmesiyle gitmez", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    world.online = false;
    await one.write("a", "birinci sekme");
    await one.space.saver.flush();
    await vi.advanceTimersByTimeAsync(1000);
    two.space.putPages([{ id: "a", set: { trashed_at: 5 } }]);
    two.space.erasePages(["a"]);
    await two.space.saver.flush();
    const kept = structuredClone(two.outbox.base());
    one.kill();
    two.kill();
    const three = await world.tab("3", "yerel", kept);
    world.online = true;
    await three.send();
    expect([world.text("a"), three.space.page("a")?.trashed_at]).toEqual(["birinci sekme", 5]);
  });

  it("çöpe atılıp geri alınan sayfa, o sırada başka yerde de çöpe atıldıysa ekranda sunucudaki gibidir", async () => {
    const one = await world.tab("1");
    world.online = false;
    for (const trashed_at of [5, null]) {
      one.space.putPages([{ id: "a", set: { trashed_at } }]);
      await one.send();
    }
    others("mac", { op: "put", table: "pages", id: "a", set: { trashed_at: 9 } });
    one.outbox.hear(structuredClone(world.store.changes(one.outbox.base().rev)) as Changes);
    await settle();
    world.online = true;
    await one.send();
    await settle();
    expect(one.space.page("a")?.trashed_at).toBe(world.store.snapshot().pages[0]!.trashed_at);
  });

  it("cihazın saati geri alınsa da sonra yazılan önce yazılanın arkasından gider", async () => {
    vi.setSystemTime(2_000_000_000_000);
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "önce");
    await one.send();
    const kept = structuredClone(one.outbox.base());
    one.kill();
    vi.setSystemTime(1_900_000_000_000);
    const two = await world.tab("2", "yerel", kept);
    await two.write("a", "sonra");
    await two.send();
    two.kill();
    world.online = true;
    await world.tab("3");
    expect([world.text("a"), world.shelf.size]).toEqual(["sonra", 0]);
  });

  it("değişiklik isteği bir kez boşa gidince yeniden sorulur", async () => {
    const one = await world.tab("1");
    others("mac", { op: "put", table: "pages", id: "a", set: { title: "Yeni ad" } });
    world.online = false;
    one.outbox.hear({ rev: world.store.rev() });
    await settle();
    world.online = true;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(one.space.page("a")?.title).toBe("Yeni ad");
  });

  it("eski kopyanın üstüne yazıp sayfayı kalıcı silen, görmediği yazıyı silmez", async () => {
    const one = await world.tab("1");
    world.copies.set("a", structuredClone(world.store.contentAt("a")) as { content: Json; rev: number });
    others("mac", content("görülmeyen"));
    await catchUp(one);
    const kept = structuredClone(one.outbox.base());
    one.kill();
    const two = await world.tab("2", "yerel", kept);
    await two.write("a", "eskinin üstüne");
    world.deaf = true;
    await two.send();
    two.outbox.wake(world.store.rev());
    await settle();
    two.space.erasePages(["a"]);
    world.deaf = false;
    await two.send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([world.text("a"), ...world.history("a")]).toContain("görülmeyen");
  });

  it("değiştiği duyulup yenisi okunmadan kalıcı silinen sayfa, görülmeyen yazısıyla kalır", async () => {
    const one = await world.tab("1");
    await one.space.content("a");
    others("mac", content("görülmeyen"));
    // Haber gelir, yenisi daha okunmamıştır.
    one.outbox.follow({ drain: () => one.space.saver.flush(), take: () => {}, tell: () => {} });
    one.outbox.hear(structuredClone(world.store.changes(one.outbox.base().rev)) as Changes);
    await settle();
    one.space.erasePages(["a"]);
    await one.send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([world.text("a"), ...world.history("a")]).toContain("görülmeyen");
  });

  it("devralınan iki yazıdan biri sunucuda çoktan varsa, sonra yazılan öbürünü geçmişe koyar", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    world.online = false;
    await one.write("a", "birinci");
    await one.space.saver.flush();
    await vi.advanceTimersByTimeAsync(1000);
    await two.write("a", "ikinci");
    await two.space.saver.flush();
    const kept = structuredClone(two.outbox.base());
    const [later] = [...world.shelf.values()].filter(({ tab }) => tab === "2");
    one.kill();
    two.kill();
    // İkincinin isteği yazılmış, yanıtı kaybolmuştu.
    world.store.receive({ since: null, batches: [{ id: later!.id, tab: "2", ops: later!.ops }] }, false);
    const three = await world.tab("3", "yerel", kept);
    await three.space.content("a");
    world.online = true;
    const sending = three.send();
    // Yanıt gelmeden, ekrandaki “ikinci”nin üstüne yazılır.
    three.space.putContent("a", written("üçüncü"));
    await sending;
    await three.send();
    await vi.advanceTimersByTimeAsync(30_000);
    const all = [world.text("a"), ...world.history("a")];
    for (const each of ["birinci", "ikinci", "üçüncü"]) expect(all).toContain(each);
  });

  it("bölünen kaydın parçaları, tarayıcıdan geri okununca da kendi sırasında durur", () => {
    const parcel = (id: string, at: number, part?: string) => ({ id, at, ...(part && { part }) }) as Parcel;
    const mixed = [parcel("sonraki", 2), parcel("c", 1, "00001.00000."), parcel("b", 1, "00000."), parcel("d", 1, "00001.00001.")];
    expect(mixed.sort(inOrder).map(({ id }) => id)).toEqual(["b", "c", "d", "sonraki"]);
  });

  it("aynı anda iki kez okunan sayfada, arada değişen yazı sonradan gelen eski okumaya yenilmez", async () => {
    const answers: ((content: Json) => void)[] = [];
    const space = new Workspace(structuredClone(world.store.snapshot()), { apply: async () => {}, content: () => new Promise<Json>((done) => answers.push(done)) } as never);
    const first = space.content("a");
    space.drop("a");
    const second = space.content("a");
    answers[1]!(written("yeni"));
    answers[0]!(written("eski"));
    expect([wordsOf(await first), wordsOf(await second), wordsOf(await space.content("a"))]).toEqual(["yeni", "yeni", "yeni"]);
  });

  it("yedek geri yüklenirken başka sekmede internetsiz bekleyen yazı da, yedekten gelen de kurtarılabilir", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    await one.write("a", "yedekteki");
    await one.send();
    const backup = structuredClone(world.store.content("a")!);
    await catchUp(two);
    await one.write("a", "yedekten sonraki");
    await one.send();
    world.online = false;
    await two.write("a", "internetsiz yazılan");
    two.space.putPages([{ id: "a", set: { title: "İnternetsiz ad" } }]);
    await two.send();
    two.kill();
    world.online = true;
    // Geri yükleme yazıyı yerine koyar, şimdikini geçmişe ekler.
    one.outbox.add([{ op: "keep", id: "a" }]);
    one.space.putContent("a", backup);
    await one.send();
    await world.tab("3");
    await vi.advanceTimersByTimeAsync(30_000);
    const all = [world.text("a"), ...world.history("a")];
    for (const each of ["yedekteki", "internetsiz yazılan"]) expect(all).toContain(each);
    expect([world.store.snapshot().pages[0]!.title, world.shelf.size]).toEqual(["İnternetsiz ad", 0]);
  });

  it("büyük aktarma sürerken başka sekmede yazılan da aktarılan da eksiksiz gider", async () => {
    const [one, two] = [await world.tab("1"), await world.tab("2")];
    const ops: Op[] = Array.from({ length: 6000 }, (_, i) => `y${i}`).flatMap((id, i): Op[] => [
      { op: "put", table: "pages", id, set: { title: id, position: `b${String(i).padStart(5, "0")}` } },
      { op: "content", id, content: written(id), text: id, links: [], tasks: [] },
    ]);
    one.outbox.add(ops);
    const going = one.send();
    for (let i = 0; i < 20; i++) {
      await two.write("a", `iki ${i}`);
      if (i === 7) world.deaf = true;
      if (i === 9) world.deaf = false;
      await two.send();
      await vi.advanceTimersByTimeAsync(4000);
    }
    await going;
    await vi.advanceTimersByTimeAsync(120_000);
    expect([world.text("a"), world.store.snapshot().pages.length, world.shelf.size]).toEqual(["iki 19", 6001, 0]);
    expect([world.text("y0"), world.text("y5999")]).toEqual(["y0", "y5999"]);
    expect(two.space.livePages().length).toBe(6001);
  });

  it("bölünüp son parçası alınmayan kaydın geç ulaşan ilk isteği, sonra yazılanı ezmez", async () => {
    const one = await world.tab("1");
    world.online = false;
    await one.write("a", "önce");
    one.space.putPages([{ id: "a", set: { parent: "a" } }]);
    await one.send();
    const [first] = structuredClone([...world.shelf.values()]);
    world.online = true;
    await one.send();
    await vi.advanceTimersByTimeAsync(10_000);
    await one.write("a", "sonra");
    await one.send();
    // Ağda takılmış ilk istek şimdi ulaşır; bu kez kurala uyar.
    const ops = first!.ops.filter((op) => op.op === "content");
    world.store.receive({ since: null, batches: [{ id: first!.id, tab: "1", ops }] }, false);
    expect([one.outbox.state, world.text("a")]).toEqual(["rejected", "sonra"]);
  });

  it("haberi okunmasından önce gelmiş eski kopyanın üstüne yazınca, kendi eski yazısı da geçmişe girer", async () => {
    const one = await world.tab("1");
    world.copies.set("a", structuredClone(world.store.contentAt("a")) as { content: Json; rev: number });
    const kept = structuredClone(one.outbox.base());
    world.online = false;
    const two = await world.tab("2", "yerel", kept);
    // Önceki açılışta yazılmış, yanıtı kaybolmuş yazı bu sekmenindir.
    others("2", content("önceki yazım"));
    two.outbox.hear(structuredClone(world.store.changes(two.outbox.base().rev)) as Changes);
    await settle();
    await two.write("a", "eski kopyanın üstüne");
    world.online = true;
    await two.send();
    await vi.advanceTimersByTimeAsync(60_000);
    const all = [world.text("a"), ...world.history("a")];
    for (const each of ["önceki yazım", "eski kopyanın üstüne"]) expect(all).toContain(each);
  });
});
