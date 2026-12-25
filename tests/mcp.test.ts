// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Boards } from "../src/board/board";
import { Calendars } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import type { StoredContent } from "../src/editor/format";
import { translate } from "../src/i18n";
import { type Group, type Level, readAccess, writeAccess } from "../src/mcp/access";
import { type Answer, Gate } from "../src/mcp/gate";
import { check } from "../src/mcp/schema";
import type { Tools } from "../src/mcp/tool";
import { TOOLS } from "../src/mcp/tools";
import { iconFrom, replaceIn } from "../src/mcp/tools/pages";
import { Notes } from "../src/notes/notes";
import { Books } from "../src/sheet/book";
import type { Json, Op, Page } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

function build(levels: Partial<Record<Group, Level>> | "off" = {}) {
  const saved = new Map<string, Json>();
  const versions: { id: string; page: string; created_at: number; title: string; content: Json }[] = [];
  const space = new Workspace(
    { pages: [], settings: {} },
    {
      apply: async (ops: Op[]) => {
        for (const op of ops) {
          if (op.op === "content") saved.set(op.id, op.content);
          if (op.op === "keep") versions.push({ id: `v${versions.length}`, page: op.id, created_at: Date.now(), title: "", content: saved.get(op.id)! });
        }
      },
      content: async (id) => saved.get(id) ?? null,
    },
  );
  const commands = new Commands(space);
  const shell = { open: vi.fn(), present: vi.fn() };
  const tools: Tools = {
    space,
    commands,
    documents: new Documents(space, "tr"),
    boards: new Boards(space),
    books: new Books(space),
    notes: new Notes(space, async () => []),
    calendars: new Calendars(space, { fetchCalendar: vi.fn(), readCalendar: vi.fn(), forgetCalendar: vi.fn() }),
    backend: { search: vi.fn(async () => []), addImage: vi.fn(), addFile: vi.fn(), versions: vi.fn(async () => versions as never), openTasks: vi.fn(async () => []) },
    language: "tr",
    t: (key, values) => translate("tr", key, values),
    newLook: () => ({}),
    shell,
  };
  const free = { read: "always", create: "always", edit: "always", draw: "always", bulk: "always", trash: "always", erase: "off" } as const;
  writeAccess(space, { on: levels !== "off", all: { ...free, ...(levels === "off" ? {} : levels) }, apps: {} });
  const gate = new Gate(TOOLS, () => tools);
  let id = 0;
  const call = (name: string, args: unknown = {}, app = "claude-code") => gate.handle({ id: ++id, app, client: "Claude Code", name, args });
  const say = async (name: string, args?: unknown) => {
    const answer = await call(name, args);
    if (answer.isError) throw new Error(textOf(answer));
    return textOf(answer);
  };
  const blocks = async (page: string) => ((await space.content(page)) as unknown as StoredContent).blocks;
  return { space, commands, gate, call, say, tools, blocks, shell };
}
const textOf = ({ content }: Answer) => content.map((part) => ("text" in part ? part.text : "[image]")).join("\n");
const idIn = (text: string) => /\(id: ([^,)]+)/.exec(text)![1]!;

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("izinler", () => {
  it("ana anahtar kapalıyken hiçbir şey okunmaz", async () => {
    const { call } = build("off");
    expect(await call("list_pages")).toMatchObject({ isError: true });
  });
  it("kapalı izinle yazma reddedilir ve hiçbir şey değişmez", async () => {
    const { call, space, gate } = build({ create: "off" });
    const answer = await call("create_page", { title: "Olmasın" });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toContain("not allowed");
    expect(space.livePages()).toHaveLength(0);
    expect(gate.asked).toHaveLength(0);
  });
  it("izinler başta sorar, kalıcı silme kapalı ve ana anahtar kapalıdır", () => {
    const { space } = build();
    space.putSetting("access", { all: { edit: "bozuk" } });
    expect(readAccess(space)).toMatchObject({ on: false, all: { read: "always", edit: "ask", erase: "off" } });
  });
  it("uygulamanın kendi izni genel ayarın önüne geçer", async () => {
    const { space, call } = build();
    writeAccess(space, { ...readAccess(space), apps: { "claude-code": { name: "Claude Code", levels: { create: "off" } } } });
    expect((await call("create_page", { title: "a" })).isError).toBe(true);
    expect((await call("create_page", { title: "a" }, "codex")).isError).toBeUndefined();
  });
  it("bağlanan uygulama listeye yazılır", async () => {
    const { space, call } = build();
    await call("list_pages");
    expect(readAccess(space).apps["claude-code"]).toMatchObject({ name: "Claude Code", seen: expect.any(Number) });
  });
});

describe("onay", () => {
  it("onaydan önce yapılmaz, onaylanınca yapılır", async () => {
    const { call, gate, space } = build({ create: "ask" });
    const answer = call("create_page", { title: "Yeni", markdown: "Selam" });
    await Promise.resolve();
    expect(gate.asked).toMatchObject([{ client: "Claude Code", group: "create", about: { title: "Yeni sayfa: Yeni", detail: "Selam" } }]);
    expect(space.livePages()).toHaveLength(0);
    gate.decide(gate.asked[0]!.id, true);
    expect((await answer).isError).toBeUndefined();
    expect(space.livePages().map(({ title }) => title)).toEqual(["Yeni"]);
  });
  it("reddedilen iş yapılmaz", async () => {
    const { call, gate, space } = build({ create: "ask" });
    const answer = call("create_page", { title: "Yeni" });
    await Promise.resolve();
    gate.decide(gate.asked[0]!.id, false);
    expect(await answer).toMatchObject({ isError: true });
    expect(space.livePages()).toHaveLength(0);
    expect(gate.asked).toHaveLength(0);
  });
  it("45 saniyede bekliyor der; aynı istek ikinci kez sorulmaz, sonucu verir", async () => {
    vi.useFakeTimers();
    const { call, gate, space } = build({ create: "ask" });
    const args = { title: "Geç" };
    const first = call("create_page", args);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(textOf(await first)).toContain("NOT been done yet");
    gate.decide(gate.asked[0]!.id, true);
    await vi.advanceTimersByTimeAsync(10);
    expect(textOf(await call("create_page", args))).toContain('Created "Geç"');
    expect(space.livePages()).toHaveLength(1);
  });
  it("hep izin ver, sıradaki aynı tür işleri de onaylar", async () => {
    const { call, gate, space } = build({ create: "ask" });
    const all = ["a", "b"].map((title) => call("create_page", { title }));
    await Promise.resolve();
    gate.decide(gate.asked[0]!.id, true, true);
    await Promise.all(all);
    expect(space.livePages()).toHaveLength(2);
    await call("create_page", { title: "c" });
    expect(space.livePages()).toHaveLength(3);
    expect(readAccess(space).apps["claude-code"]!.levels).toEqual({ create: "always" });
  });
  it("olmayan ya da kilitli sayfa için kullanıcıya sorulmaz", async () => {
    const { call, gate, commands } = build({ edit: "ask" });
    const id = commands.createPage({ title: "Kilitli" });
    commands.change(id, { locked: true });
    expect(textOf(await call("append_to_page", { page_id: id, markdown: "x" }))).toContain("locked");
    expect(textOf(await call("append_to_page", { page_id: "yok", markdown: "x" }))).toContain("No page");
    expect(gate.asked).toHaveLength(0);
  });
});

describe("girdi denetimi", () => {
  it("eksik, fazla ve yanlış türdeki değer anlaşılır hata verir", async () => {
    const { call } = build();
    expect((await call("create_page", {})).isError).toBe(true);
    expect((await call("create_page", { title: 5 })).isError).toBe(true);
    expect((await call("create_page", { title: "a", renk: "mavi" })).isError).toBe(true);
    expect((await call("yok_boyle")).isError).toBe(true);
  });
  it("her aracın tanımı geçerli ve adı tektir", () => {
    expect(new Set(TOOLS.map(({ name }) => name)).size).toBe(TOOLS.length);
    for (const { name, input, group, about } of TOOLS) {
      expect(name).toMatch(/^[a-z_]{3,40}$/);
      for (const key of input.required ?? []) expect(input.properties).toHaveProperty(key);
      if (group !== "read") expect(about, name).toBeDefined();
      if (!input.required?.length) expect(() => check({}, input)).not.toThrow();
    }
  });
});

describe("sayfa araçları", () => {
  it("yazılan sayfa aynı metinle okunur", async () => {
    const { say, space } = build();
    const other = idIn(await say("create_page", { title: "Öbür" }));
    const text = `# Başlık\n\nBir **kalın** yazı ve [Öbür](mindfern://page/${other}).\n\n- [ ] iş\n- [x] biten\n\n| a | b |\n| --- | --- |\n| 1 | 2 |`;
    const id = idIn(await say("create_page", { title: "Yeni", markdown: text, icon: "🌿", parent_id: other }));
    expect(space.page(id)).toMatchObject({ parent: other, icon: { emoji: "🌿" } });
    const read = await say("read_page", { page_id: id });
    expect(read).toContain(text);
    expect(read).toContain("in Öbür");
  });
  it("uzun sayfa parça parça okunur", async () => {
    const { say } = build();
    const id = idIn(await say("create_page", { title: "Uzun", markdown: "a".repeat(70_000) }));
    const first = await say("read_page", { page_id: id });
    expect(first).toContain("offset: 60000");
    expect(await say("read_page", { page_id: id, offset: 60_000 })).not.toContain("more characters");
  });
  it.each([
    ["append_to_page", { markdown: "son" }],
    ["rewrite_page", { markdown: "yepyeni" }],
    ["replace_text", { find: "kalın yazı", replace: "ince" }],
  ])("%s geri alınınca sayfa eski hâline döner", async (name, args) => {
    const { say, gate, blocks } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "Bir **kalın** yazı\n\nikinci" }));
    const before = structuredClone(await blocks(id));
    await say(name, { page_id: id, ...args });
    expect(await blocks(id)).not.toEqual(before);
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(await blocks(id)).toEqual(before);
    expect(gate.work[0]!.state).toBe("undone");
  });
  it("sonradan değişen sayfaya geri alma dokunmaz", async () => {
    const { say, gate, blocks } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "bir" }));
    await say("append_to_page", { page_id: id, markdown: "iki" });
    const work = gate.work[0]!.id;
    await say("append_to_page", { page_id: id, markdown: "üç" });
    expect(await gate.undo(work)).toBe(false);
    expect(await blocks(id)).toHaveLength(3);
  });
  it("sonradan yeniden adlandırılan sayfanın adı geri alınmaz, başka değişiklik engel olmaz", async () => {
    const { say, gate, commands, space } = build();
    const id = commands.createPage({ title: "A" });
    await say("update_page", { page_id: id, title: "B" });
    commands.change(id, { pinned: true });
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(space.page(id)).toMatchObject({ title: "A", pinned: true });
    await say("update_page", { page_id: id, title: "C" });
    commands.renamePage(id, "Benim");
    expect(await gate.undo(gate.work[0]!.id)).toBe(false);
    expect(space.page(id)!.title).toBe("Benim");
  });
  it("200'den çok değişikliğin hepsi geri alınır", () => {
    const { commands, space } = build();
    const { revert } = commands.group(() => {
      for (let i = 0; i < 250; i++) commands.createPage({ title: String(i) });
    });
    expect(revert()).toBe(true);
    expect(space.livePages()).toHaveLength(0);
  });
  it("birden çok yerdeki metin sormadan değişmez", async () => {
    const { say, call } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "elma elma" }));
    expect(textOf(await call("replace_text", { page_id: id, find: "elma", replace: "armut" }))).toContain("2 times");
    expect(await say("replace_text", { page_id: id, find: "elma", replace: "armut", all: true })).toContain("Replaced 2 times");
    expect(await say("read_page", { page_id: id })).toContain("armut armut");
  });
  it("ad, simge ve yer tek adımda değişir ve geri alınır", async () => {
    const { say, gate, space, call } = build();
    const [a, b] = [idIn(await say("create_page", { title: "A" })), idIn(await say("create_page", { title: "B" }))];
    const before = { ...space.page(b)! } as Page;
    await say("update_page", { page_id: b, title: "B2", icon: "book:blue", parent_id: a, pinned: true });
    expect(space.page(b)).toMatchObject({ title: "B2", parent: a, icon: { name: "book", color: "blue" } });
    expect(textOf(await call("update_page", { page_id: a, parent_id: b }))).toContain("into itself");
    await gate.undo(gate.work[0]!.id);
    expect(space.page(b)).toMatchObject({ title: "B", parent: null, icon: before.icon, position: before.position });
  });
  it("çöpe atma ve geri getirme geri alınır; kalıcı silme kapalıysa silmez", async () => {
    const { say, gate, space, call } = build();
    const id = idIn(await say("create_page", { title: "S" }));
    await say("trash_page", { page_id: id });
    expect(space.isLive(id)).toBe(false);
    expect(await say("list_trash")).toContain(id);
    expect((await call("erase_page", { page_id: id })).isError).toBe(true);
    expect(space.page(id)).toBeDefined();
    await say("restore_page", { page_id: id });
    expect(space.isLive(id)).toBe(true);
    await gate.undo(gate.work[0]!.id);
    expect(space.isLive(id)).toBe(false);
  });
  it("hepsini geri al, sondan başa doğru ilk hâle döner", async () => {
    const { say, gate, space, commands, blocks } = build();
    const id = commands.createPage({ title: "Benim" });
    space.putContent(id, { v: 1, blocks: [{ id: "x", type: "text", content: [{ text: "asıl" }] }] });
    await say("append_to_page", { page_id: id, markdown: "iki" });
    await say("update_page", { page_id: id, title: "Onun" });
    await say("create_page", { title: "Fazla" });
    expect(await gate.undoAll()).toEqual({ done: 3, stuck: 0 });
    expect(space.livePages().map(({ title }) => title)).toEqual(["Benim"]);
    expect(await blocks(id)).toMatchObject([{ content: [{ text: "asıl" }] }]);
  });
});

describe("öbür araçlar", () => {
  it("yazıdaki iş işaretlenir ve geri alınır", async () => {
    const { say, gate, blocks } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "- [ ] süt al" }));
    const [todo] = await blocks(id);
    await say("set_task", { task_id: `${id}#${todo!.id}`, done: true });
    expect((await blocks(id))[0]!.props).toMatchObject({ done: true });
    await gate.undo(gate.work[0]!.id);
    expect((await blocks(id))[0]!.props?.done).toBeUndefined();
  });
  it("not eklenir, yanıtlanır ve geri alınır", async () => {
    const { say, gate } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "yazı" }));
    const note = /comment id: ([^)]+)/.exec(await say("add_comment", { page_id: id, text: "bir soru" }))![1]!;
    await say("add_comment", { page_id: id, text: "yanıt", reply_to: note });
    expect(await say("read_comments", { page_id: id })).toMatch(/bir soru[\s\S]*yanıt/);
    await gate.undoAll();
    expect(gate.work.every(({ state }) => state === "undone")).toBe(true);
  });
  it("şablondan sayfa açılır ve geri alınır", async () => {
    const { say, gate, space } = build();
    const list = await say("list_templates");
    const template = /template id: ([^)]+)/.exec(list)![1]!;
    const id = idIn(await say("use_template", { template_id: template, title: "Benim" }));
    expect(space.page(id)!.title).toBe("Benim");
    await gate.undo(gate.work[0]!.id);
    expect(space.livePages()).toHaveLength(0);
  });
  it("görünüm değişir ve geri alınır", async () => {
    const { say, gate, space } = build();
    await say("change_look", { mode: "dark", paper: "sage", accent: "wine" });
    expect(space.setting("mode")).toBe("dark");
    expect(space.setting("look")).toMatchObject({ paper: "sage", ink: "wine" });
    await gate.undo(gate.work[0]!.id);
    expect(space.setting("mode")).toBe("system");
  });
  it("eski hâle dönülür", async () => {
    const { say, blocks } = build();
    const id = idIn(await say("create_page", { title: "S", markdown: "ilk" }));
    await say("rewrite_page", { page_id: id, markdown: "son" });
    const version = /version id: ([^)]+)/.exec(await say("page_history", { page_id: id }))![1]!;
    await say("restore_version", { page_id: id, version_id: version });
    expect(await blocks(id)).toMatchObject([{ content: [{ text: "ilk" }] }]);
  });
  it("sayfa kullanıcıya açılır", async () => {
    const { say, shell } = build();
    const id = idIn(await say("create_page", { title: "S" }));
    await say("open_page", { page_id: `mindfern://page/${id}` });
    expect(shell.open).toHaveBeenCalledWith(id, undefined);
  });
});

describe("parçalar", () => {
  it("biçimli parçalara yayılan metin değişir, kalan biçim durur", () => {
    const blocks = [{ id: "a", type: "text", content: [{ text: "bir " }, { text: "iki", bold: true }, { text: " üç" }] }] as never as Parameters<typeof replaceIn>[0];
    expect(replaceIn(blocks, "bir iki", "X")).toBe(1);
    expect(blocks[0]!.content).toEqual([{ text: "X" }, { text: " üç" }]);
  });
  it("simge yazısı okunur", () => {
    expect(iconFrom("🇹🇷")).toEqual({ emoji: "🇹🇷" });
    expect(() => iconFrom("olmayan")).toThrow("Unknown icon");
  });
});
