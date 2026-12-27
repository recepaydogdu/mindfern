// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ErrorKind } from "../src/store/types";
import { type FileShelf, type Held, Uploads } from "../src/store/uploads";

/* Tarayıcıda eklenen dosya: bağlantı kopsa, yer dolsa ya da sekme kapansa da ya ulaşır ya da ulaşmadığı söylenir. */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const idOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const ID = idOf(PNG);

class World {
  readonly server = new Map<string, Uint8Array>();
  readonly shelf = new Map<string, Held>();
  readonly alive = new Set<string>();
  readonly cache = new Map<string, Blob>();
  online = true;
  refuse: ErrorKind | undefined;
  until: number | undefined;
  /** Tarayıcı saklayamıyor (gizli pencere, dolu disk). */
  broken = false;
  sent = 0;
  now = 1_000_000;

  async tab(name: string, who = "a", space = "ilk") {
    const reach = () => {
      if (!this.online) throw new TypeError("bağlantı yok");
    };
    const shelf: FileShelf = {
      put: async (file) => {
        if (this.broken) throw new Error("dolu");
        this.shelf.set(file.key, file);
      },
      all: async () => [...this.shelf.values()],
      drop: async (keys) => keys.forEach((key) => this.shelf.delete(key)),
      tabs: async () => this.alive,
    };
    const uploads = new Uploads(
      name,
      {
        upload: async (to, id, _, blob) => {
          reach();
          this.sent++;
          if (this.refuse) throw { kind: this.refuse, message: "", until: this.until };
          const bytes = new Uint8Array(await blob.arrayBuffer());
          expect(idOf(bytes)).toBe(id);
          this.server.set(`${to}/${id}`, bytes);
        },
        exists: async (to, id) => (reach(), this.server.has(`${to}/${id}`)),
        cached: async (_, id) => this.cache.get(id),
      },
      shelf,
      () => this.now,
    );
    this.alive.add(name);
    await uploads.enter(who);
    uploads.start(space);
    return uploads;
  }
}
let world: World;
beforeEach(() => void (world = new World()));
const file = () => new Blob([PNG]);
const settled = () => new Promise((done) => setTimeout(done, 5));

describe("eklenen dosya", () => {
  it("başkası yüklenirken sırasına yeniden giren dosya beklemede unutulmaz", async () => {
    world.online = false;
    const tab = await world.tab("1");
    const other = new Uint8Array([...PNG, 2]);
    await tab.add(file(), "bir.png");
    await tab.add(new Blob([other]), "iki.png");
    world.online = true;
    const keep = world.server.set.bind(world.server);
    vi.spyOn(world.server, "set").mockImplementation((key, bytes) => {
      // İlk dosyanın yazısı, dosya daha varmadan yazılmıştı; sunucu onu eksik sayar.
      if (world.server.size === 1) tab.delivered("ilk", [ID, idOf(other)], [ID]);
      return keep(key, bytes);
    });
    await tab.push();
    await settled();
    expect([world.server.size, world.shelf.size, tab.unsent()]).toEqual([2, 0, []]);
  });
  it("bağlantı varken yüklenir; yazısı da ulaşınca tarayıcıdaki kopyası silinir", async () => {
    const tab = await world.tab("1");
    expect(await tab.add(file(), "r.png")).toEqual({ id: ID, name: "r.png", mime: "image/png", size: PNG.length });
    expect([world.server.has(`ilk/${ID}`), tab.address(ID), world.shelf.size, tab.state]).toEqual([true, undefined, 1, undefined]);
    tab.delivered("ilk", [ID]);
    expect(world.shelf.size).toBe(0);
  });

  it("bağlantı yokken bekler, gösterilir; bağlantı gelince yüklenir", async () => {
    const tab = await world.tab("1");
    world.online = false;
    expect((await tab.add(file(), "r.png")).id).toBe(ID);
    expect([tab.address(ID)?.startsWith("blob:"), tab.state, tab.unsent().map(({ id }) => id)]).toEqual([true, "filesWaiting", [ID]]);
    expect(await tab.settle(), "yüklenmeden çıkılmaz").toBe(false);
    world.online = true;
    tab.delivered("ilk", [ID], [ID]);
    await settled();
    expect([world.server.size, world.shelf.size, tab.state]).toEqual([1, 0, undefined]);
    // Ekrandaki resim yerinde kalır.
    expect(tab.address(ID)).toMatch(/^blob:/);
  });

  it("bağlantı yokken kapanan sekmenin dosyası sonraki açılışta yüklenir, başka hesaba gitmez", async () => {
    const first = await world.tab("1");
    world.online = false;
    await first.add(file(), "r.png");
    world.alive.delete("1");
    const other = await world.tab("2", "b");
    world.online = true;
    await other.push();
    expect([world.server.size, other.address(ID)]).toEqual([0, undefined]);
    const again = await world.tab("3");
    expect(again.address(ID)).toMatch(/^blob:/);
    await again.push();
    expect(world.server.size).toBe(1);
  });

  it("yer doluysa eklenmez; bağlantısız eklenip sonra reddedilen dosya söylenir ve durur", async () => {
    const tab = await world.tab("1");
    world.refuse = "accountFull";
    await expect(tab.add(file(), "r.png")).rejects.toMatchObject({ kind: "accountFull" });
    expect([world.shelf.size, tab.state]).toEqual([0, undefined]);
    world.online = false;
    await tab.add(file(), "r.png");
    world.online = true;
    await tab.push();
    expect([world.shelf.size, tab.state, tab.address(ID)?.startsWith("blob:")]).toEqual([1, "filesFull", true]);
    tab.delivered("ilk", [ID], [ID]);
    expect(world.shelf.size, "yazısı ulaşsa da kopya durur").toBe(1);
    tab.retry();
    expect(tab.state).toBeUndefined();
    // Yer açılınca sonraki açılışta gider.
    world.refuse = undefined;
    world.alive.delete("1");
    await (await world.tab("2")).push();
    expect(world.server.size).toBe(1);
  });

  it("günlük yükleme hakkı dolunca dosya bekler; yenilenene kadar yeniden denenmez", async () => {
    const tab = await world.tab("1");
    [world.refuse, world.until] = ["dayLimit", world.now + 60_000];
    expect((await tab.add(file(), "r.png")).id).toBe(ID);
    expect([tab.limit, tab.address(ID)?.startsWith("blob:"), world.shelf.size]).toEqual([{ kind: "dayLimit", until: world.until, files: true }, true, 1]);
    await tab.push();
    expect(world.sent).toBe(1);
    // Aktarmadaki öbür dosyalar da boşuna denenmez, hepsi bekler.
    const other = new Uint8Array([...PNG, 2]);
    expect((await tab.add(new Blob([other]), "s.png")).id).toBe(idOf(other));
    expect([world.sent, world.shelf.size, tab.limit?.until]).toEqual([1, 2, world.until]);
    world.refuse = undefined;
    world.now += 61_000;
    expect(tab.limit).toBeUndefined();
    await tab.push();
    expect([world.server.size, tab.state]).toEqual([2, undefined]);
  });

  it("tarayıcı saklayamıyorsa ve bağlantı yoksa eklenmiş sayılmaz", async () => {
    const tab = await world.tab("1");
    world.broken = true;
    world.online = false;
    await expect(tab.add(file(), "r.png")).rejects.toBeDefined();
    world.online = true;
    expect((await tab.add(file(), "r.png")).id).toBe(ID);
  });

  it("sunucuda eksik kalan dosya tarayıcının sakladığından bir kez yeniden gönderilir", async () => {
    const tab = await world.tab("1");
    world.cache.set(ID, file());
    tab.delivered("ilk", [ID], [ID]);
    await settled();
    expect(world.server.has(`ilk/${ID}`)).toBe(true);
    tab.delivered("ilk", [ID], [ID]);
    await settled();
    expect(world.sent).toBe(1);
    // Özeti tutmayan kopya gönderilmez.
    const wrong = "b".repeat(64);
    world.cache.set(wrong, file());
    tab.delivered("ilk", [wrong], [wrong]);
    await settled();
    expect(world.sent).toBe(1);
  });

  it("yazılmadan bırakılan kopya birikmez; başka sekmeninki silinmez", async () => {
    await (await world.tab("1")).add(file(), "r.png");
    const second = await world.tab("2");
    world.now += 2 * 24 * 60 * 60 * 1000;
    await second.push();
    expect(world.shelf.size, "ilk sekme hâlâ açık").toBe(1);
    world.alive.clear();
    await (await world.tab("3")).push();
    expect(world.shelf.size).toBe(0);
  });

  it("çıkışta ulaşmış kopyalar silinir; kalan dosya girişte söylenir ve istenirse silinir", async () => {
    const tab = await world.tab("1");
    await tab.add(file(), "r.png");
    expect(await tab.settle()).toBe(true);
    await tab.leave();
    expect(world.shelf.size).toBe(0);
    world.online = false;
    await tab.add(file(), "r.png");
    expect(await tab.leftovers()).toBe(true);
    expect([await tab.discard(), world.shelf.size]).toEqual([true, 0]);
  });

  it("uzun süren yükleme söylenir", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let finish = () => {};
      let started = () => {};
      const start = new Promise<void>((done) => (started = done));
      const shelf: FileShelf = { put: async () => {}, all: async () => [], drop: async () => {}, tabs: async () => new Set() };
      const tab = new Uploads("1", { upload: () => new Promise<void>((done) => ((finish = done), started())), exists: async () => false, cached: async () => undefined }, shelf);
      const adding = tab.add(file(), "r.png");
      await start;
      expect(tab.state).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1500);
      expect(tab.state).toBe("uploading");
      finish();
      await adding;
      expect(tab.state).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
