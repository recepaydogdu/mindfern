// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import type { StoredBlock } from "../src/editor/format";
import { block, plain } from "../src/import/haul";
import { type Disk, Mirror, MirrorStopped } from "../src/mirror/mirror";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

const NAMES = { untitled: "Adsız", files: "dosyalar", name: "Ad", language: "tr", conflict: (title: string) => `${title} (klasördeki hâli)` };

function setup() {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  const commands = new Commands(space);
  const files = new Map<string, { text: string; changed: number }>();
  const trash: string[] = [];
  const attached = new Map<string, string>();
  let clock = 1;
  let saved: Json = null;
  const gone = { folder: false };
  const put = (path: string, text: string) => void files.set(path, { text, changed: clock++ });
  const entry = (path: string) => ({ path, changed: files.get(path)!.changed, size: files.get(path)!.text.length });
  const disk: Disk = {
    load: async () => structuredClone(saved),
    save: async (state) => void (saved = structuredClone(state)),
    list: async () => { if (gone.folder) throw new Error("yok"); return [...files.keys()].filter((path) => path.endsWith(".md")).map(entry); },
    read: async (_, path) => files.get(path)!.text,
    file: async () => new Uint8Array([1]),
    write: async (_, path, text) => (put(path, text), entry(path)),
    attach: async (_, path, id) => void attached.set(path, id),
    remove: async (_, path) => (trash.push(path), files.delete(path), true),
    addFile: async (file) => ({ id: `f-${file.name}`, name: file.name, mime: "", size: 1 }),
  };
  const make = () => new Mirror(space, commands, disk, async (id, content) => space.putContent(id, content), () => NAMES);
  const page = (title: string, parent: string | null = null, ...blocks: StoredBlock[]) => {
    const id = commands.createPage({ title, parent });
    if (blocks.length) space.putContent(id, { v: 1, blocks } as unknown as Json);
    return id;
  };
  const blocks = async (id: string) => ((await space.content(id)) as unknown as { blocks: StoredBlock[] } | null)?.blocks ?? [];
  const words = async (id: string) => (await blocks(id)).map(({ content }) => plain(content));
  /** `edited_at` milisaniyeliktir; art arda gelen değişiklikler aynı ana düşmesin. */
  const later = () => new Promise((done) => setTimeout(done, 3));
  const find = (title: string) => space.livePages().find((each) => each.title === title);
  return { space, commands, files, trash, attached, gone, put, make, page, blocks, words, later, find };
}
const quiet = { written: 0, taken: 0, added: 0, trashed: 0, conflicts: [] };

describe("klasör aynası", () => {
  it("sayfaları yazar; değişmeyince hiçbir şeye dokunmaz, yeniden açılınca da", async () => {
    const all = setup();
    const top = all.page("Işık/Bir", null, block("heading", "Alt", { level: 1 }), block("text", [{ text: "kalın", bold: true }]));
    all.page("Çocuk", top, block("image", undefined, { file: "r1", name: "kedi.png" }));
    all.page("");
    const mirror = all.make();
    await mirror.start("/k");
    expect((await mirror.sync()).written).toBe(3);
    expect([...all.files.keys()].sort()).toEqual(["Adsız.md", "Işık Bir.md", "Işık Bir/Çocuk.md"]);
    expect(all.files.get("Işık Bir.md")!.text).toBe("# Işık/Bir\n\n## Alt\n\n**kalın**\n");
    expect([...all.attached]).toEqual([["dosyalar/kedi.png", "r1"]]);
    expect(await mirror.sync()).toEqual(quiet);
    const again = all.make();
    expect(await again.open()).toBe("/k");
    expect(await again.sync()).toEqual(quiet);
  });

  it("dışarıdaki değişikliği alır; değişmeyen bloklar rengiyle ve kimliğiyle kalır", async () => {
    const all = setup();
    const id = all.page("Not", null, block("text", [{ text: "renkli", color: "red" }]), block("todo", "iş", { color: "blue" }), block("text"), block("synced", undefined, { page: "yok" }), block("text", "son"));
    const old = await all.blocks(id);
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    all.put("Not.md", all.files.get("Not.md")!.text.replace("[ ] iş", "[x] yeni iş").replace("# Not", "# Not 2") + "\nek satır\n");
    expect(await mirror.sync()).toEqual({ ...quiet, taken: 1, written: 1 });
    const now = await all.blocks(id);
    expect(now[0]).toEqual(old[0]);
    expect(now[1]).toEqual({ ...old[1]!, props: { color: "blue", done: true }, content: [{ text: "yeni iş" }] });
    expect(now.map(({ type }) => type)).toEqual(["text", "todo", "text", "synced", "text", "text"]);
    expect(plain(now[5]!.content)).toBe("ek satır");
    // Ad da değişti; dosya yeni adına taşındı.
    expect([all.space.page(id)!.title, ...all.files.keys()]).toEqual(["Not 2", "Not 2.md"]);
    expect(await mirror.sync()).toEqual(quiet);
  });

  it("iki tarafta birden değişen not kaybolmaz; klasördeki hâli ayrı sayfa olur", async () => {
    const all = setup();
    const id = all.page("Not", null, block("text", "ilk"));
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    await all.later();
    all.space.putContent(id, { v: 1, blocks: [block("text", "uygulama")] } as unknown as Json);
    all.put("Not.md", "# Not\n\nklasör\n");
    const report = await mirror.sync();
    expect(report.conflicts).toEqual(["Not (klasördeki hâli)"]);
    expect(await all.words(id)).toEqual(["uygulama"]);
    expect(await all.words(all.find("Not (klasördeki hâli)")!.id)).toEqual(["klasör"]);
    expect(all.files.get("Not.md")!.text).toContain("uygulama");
    expect(await mirror.sync()).toEqual(quiet);
  });

  it("yeni dosya ve klasör sayfa olur; bağlantıları çalışır, dosyanın biçimi bozulmaz", async () => {
    const all = setup();
    const mirror = all.make();
    await mirror.start("/k");
    all.put("Gezi/Plan.md", "Setext\n======\n\n* [Liste](Liste.md)\n* ![](yeni.png)\n");
    all.put("Gezi/Liste.md", "a");
    expect((await mirror.sync()).added).toBe(2);
    const plan = all.find("Plan")!;
    expect(all.space.page(plan.parent!)!.title).toBe("Gezi");
    const made = await all.blocks(plan.id);
    expect(made[1]!.content).toEqual([{ page: all.find("Liste")!.id }]);
    expect(JSON.stringify(made)).toContain("f-yeni.png");
    expect(all.files.get("Gezi/Plan.md")!.text).toContain("* [Liste]");
    expect(all.files.has("Gezi.md")).toBe(true);
    expect(await mirror.sync()).toEqual(quiet);
  });

  it("silmeler iki yöne de çöpe gider; adı değişen dosya aynı sayfa kalır", async () => {
    const all = setup();
    const [a, b, c, d] = ["A", "B", "C", "D"].map((title) => all.page(title, null, block("text", title.repeat(3))));
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    all.files.delete("A.md");
    all.commands.trashPage(b!);
    const text = all.files.get("C.md")!.text;
    all.files.delete("C.md");
    all.put("C yeni.md", text);
    await mirror.sync();
    expect(all.space.isLive(a!)).toBe(false);
    expect(all.trash).toEqual(["B.md"]);
    expect([all.space.page(c!)!.title, all.space.isLive(d!)]).toEqual(["C yeni", true]);
    expect([...all.files.keys()].sort()).toEqual(["C yeni.md", "D.md"]);
    expect(await mirror.sync()).toEqual(quiet);
  });

  it("uygulamada değişmiş sayfanın dosyası silinirse yeniden yazılır", async () => {
    const all = setup();
    const id = all.page("A", null, block("text", "1"));
    ["B", "C"].forEach((title) => all.page(title));
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    await all.later();
    all.space.putContent(id, { v: 1, blocks: [block("text", "2")] } as unknown as Json);
    all.files.delete("A.md");
    await mirror.sync();
    expect([all.space.isLive(id), all.files.get("A.md")!.text]).toEqual([true, "# A\n\n2\n"]);
  });

  it("klasör yoksa ya da dosyaların çoğu kaybolduysa durur, hiçbir sayfayı silmez", async () => {
    const all = setup();
    ["A", "B", "C"].forEach((title) => all.page(title));
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    all.gone.folder = true;
    await expect(mirror.sync()).rejects.toEqual(new MirrorStopped("folder"));
    all.gone.folder = false;
    all.files.clear();
    await expect(mirror.sync()).rejects.toEqual(new MirrorStopped("missing"));
    expect(all.space.livePages()).toHaveLength(3);
    expect((await mirror.rewrite()).written).toBe(3);
    expect(all.files.size).toBe(3);
  });

  it("ayna yeniden kurulunca aynı notlar ikinci kez alınmaz", async () => {
    const all = setup();
    const top = all.page("A", null, block("text", "x"));
    all.page("B", top);
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    await mirror.stop();
    await mirror.start("/k");
    expect(await mirror.sync()).toEqual(quiet);
    expect(all.space.livePages()).toHaveLength(2);
    expect(all.files.size).toBe(2);
  });

  it("adları eş sayfalar ve ad değişimi: bağlantı veren dosya da yenilenir", async () => {
    const all = setup();
    const target = all.page("Hedef");
    all.page("Hedef");
    const from = all.page("Kaynak", null, block("text", [{ page: target }]));
    const mirror = all.make();
    await mirror.start("/k");
    await mirror.sync();
    expect([...all.files.keys()].sort()).toEqual(["Hedef 2.md", "Hedef.md", "Kaynak.md"]);
    all.commands.renamePage(target, "Yeni");
    await mirror.sync();
    expect(all.files.get("Kaynak.md")!.text).toBe("# Kaynak\n\n[Yeni](Yeni.md)\n");
    expect([...all.files.keys()].sort()).toEqual(["Hedef 2.md", "Kaynak.md", "Yeni.md"]);
    expect(await all.blocks(from)).toHaveLength(1);
  });
});
