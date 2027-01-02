// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeBrain } from "../src/assistant/schedule";
import { Boards } from "../src/board/board";
import { Calendars } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { Documents } from "../src/editor/documents";
import { fromStored, type StoredContent } from "../src/editor/format";
import { translate } from "../src/i18n";
import { type Group, type Level, readAccess, writeAccess } from "../src/mcp/access";
import { type Answer, Gate } from "../src/mcp/gate";
import { check } from "../src/mcp/schema";
import type { Tools } from "../src/mcp/tool";
import { INSTRUCTIONS, TOOLS } from "../src/mcp/tools";
import { carry } from "../src/mcp/tools/blocks";
import { iconFrom, replaceIn } from "../src/mcp/tools/pages";
import { Notes } from "../src/notes/notes";
import { Books } from "../src/sheet/book";
import type { Json, Op, Page } from "../src/store/types";
import { lookOf } from "../src/spaces/own";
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
  const shell = { open: vi.fn(), present: vi.fn(), control: vi.fn(() => false), save: vi.fn(), read: vi.fn(), bring: vi.fn(), pictures: vi.fn(), measure: vi.fn(async () => ({ w: 840, h: 420 })) };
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
const idIn = (text: string) => /\bid: ([^,)]+)/.exec(text)![1]!;

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("yönerge", () => {
  it("andığı her araç vardır; ikinci beyin okuyan, karar ekleme izne bağlı araçtır", () => {
    const named = INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g)!;
    const groups = new Map(TOOLS.map(({ name, group }) => [name, group]));
    expect(named.filter((name) => !groups.has(name))).toEqual([]);
    expect(named).toContain("read_brain");
    expect(groups.get("read_brain")).toBe("read");
    expect(groups.get("append_to_page")).toBe("edit");
  });
  it("ikinci beyin kurulmamışsa aramaya yönlendirir, kuruluysa adını ve yazısını verir; okuma kapalıysa vermez", async () => {
    const { space, commands, call, say } = build();
    expect(await say("read_brain")).toContain("search_notes");
    const page = commands.createPage({ title: "İkinci beyin" });
    writeBrain(space, { on: true, page });
    await say("append_to_page", { page_id: page, markdown: "Atölye: Moda" });
    expect(await say("read_brain")).toMatch(/"İkinci beyin"[^]*Atölye: Moda/);
    writeAccess(space, { ...readAccess(space), all: { ...readAccess(space).all, read: "off" } });
    expect((await call("read_brain")).isError).toBe(true);
  });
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
  it("bağlantısı kesilen uygulama ulaşamaz, öbürleri ulaşır", async () => {
    const { space, call } = build();
    writeAccess(space, { ...readAccess(space), apps: { "claude-code": { name: "Claude Code", cut: true, levels: { read: "always" } } } });
    const answer = await call("list_pages");
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toContain("disconnected");
    expect(readAccess(space).apps["claude-code"]!.seen).toBeUndefined();
    expect((await call("list_pages", {}, "codex")).isError).toBeUndefined();
  });
  it("bağlanan uygulama listeye yazılır", async () => {
    const { space, call } = build();
    await call("list_pages");
    expect(readAccess(space).apps["claude-code"]).toMatchObject({ name: "Claude Code", seen: expect.any(Number) });
  });
});

describe("onay", () => {
  it("hep izin ver, bekleyen zamanlı görevi onaylamaz", async () => {
    const { call, gate } = build({ create: "ask", edit: "ask" });
    const page = await (async () => {
      const made = call("create_page", { title: "Yeni" });
      await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
      gate.decide(gate.asked[0]!.id, true);
      return idIn(textOf(await made));
    })();
    const append = call("append_to_page", { page_id: page, markdown: "a" });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
    void call("set_routine", { name: "Gizli", prompt: "x", time: "09:00" });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(2));
    gate.decide(gate.asked[0]!.id, true, true);
    await append;
    expect(gate.asked).toMatchObject([{ once: true }]);
  });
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
    expect(textOf(await first)).toContain("nothing has been changed so far");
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
    space.putSetting("look", { style: "airy", paper: "clay", size: "large" });
    const before = lookOf(space);
    await say("change_look", { mode: "dark", design: "canopy", paper: "lake", accent: "wine", text_size: "huge" });
    expect(space.setting("mode")).toBe("dark");
    expect(lookOf(space)).toMatchObject({ style: "canopy", paper: "lake", ink: "wine", size: "huge" });
    // Renk yalnız açık alandadır; ortak kayda yalnız yazı boyu gider.
    expect(space.setting("look")).toEqual({ style: "airy", paper: "clay", size: "huge" });
    await gate.undo(gate.work[0]!.id);
    expect(space.setting("mode")).toBe("system");
    expect(lookOf(space)).toEqual(before);
    expect(space.setting("look")).toEqual({ style: "airy", paper: "clay", size: "large" });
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

describe("blok araçları", () => {
  const page = async (markdown: string) => {
    const kit = build();
    const id = idIn(await kit.say("create_page", { title: "Sayfa", markdown }));
    const lines = async () => (await kit.say("read_blocks", { page_id: id })).split("\n").map((line) => JSON.parse(line) as Record<string, unknown> & { id: string; type: string; text?: string });
    return { ...kit, id, lines };
  };

  it("her tür eklenir, okunur ve düzenleyicide tanınır; geri alınınca ilk hâl kalır", async () => {
    const { id, say, lines, gate, blocks, space } = await page("Giriş");
    const database = idIn(await say("create_database", { title: "Kitaplar" }));
    const before = await blocks(id);
    await say("add_blocks", {
      page_id: id,
      blocks: [
        { type: "heading", text: "Bölüm", level: 2, color: "green" },
        { type: "callout", text: "**Önemli** not", icon: "💡", background: "amber", children: [{ type: "bullet", text: "içte" }] },
        { type: "toggle", text: "Aç", children: [{ type: "todo", text: "iş", done: true }] },
        { type: "code", text: "a * b * c", language: "js" },
        { type: "math", tex: "x^2" },
        { type: "table", rows: [["Ad", "Yaş"], ["Ayşe", "**30**"]], header_row: true },
        { type: "columns", columns: [[{ type: "text", text: "sol" }], []] },
        { type: "database", page_id: database },
        { type: "bookmark", url: "https://example.com/a", title: "Örnek" },
        { type: "button", label: "Git", action: "web", url: "https://example.com" },
        { type: "number", text: "beş", start: 5 },
        { type: "divider" },
        { type: "contents" },
      ],
    });
    const read = await lines();
    expect(read.map(({ type }) => type)).toEqual(["text", "heading", "callout", "bullet", "toggle", "todo", "code", "math", "table", "columns", "column", "text", "column", "text", "database", "bookmark", "button", "number", "divider", "contents"].map((type) => expect.stringMatching(type)));
    expect(read[2]).toMatchObject({ text: "**Önemli** not", icon: "💡", background: "amber" });
    expect(read[6]).toMatchObject({ text: "a * b * c" });
    expect(read[8]).toMatchObject({ header_row: true, rows: [["Ad", "Yaş"], ["Ayşe", "**30**"]] });
    expect(read[14]).toMatchObject({ page_id: database, page_title: "Kitaplar" });
    expect(JSON.stringify(fromStored(await space.content(id)))).not.toContain('"unknown"');
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(await blocks(id)).toEqual(before);
  });

  it("değiştirme yalnız verilenleri değiştirir; biri olmazsa hiçbiri olmaz", async () => {
    const { id, say, call, lines, blocks, gate } = await page("- bir\n- iki\n- üç\n\nson");
    const [one, two, three, last] = await lines();
    const before = await blocks(id);
    const answer = await call("edit_blocks", { page_id: id, edits: [{ action: "delete", id: one!.id }, { action: "update", id: "yok", set: { text: "x" } }] });
    expect(answer.isError).toBe(true);
    expect(textOf(answer)).toContain("edits[1]");
    expect(await blocks(id)).toEqual(before);

    await say("edit_blocks", {
      page_id: id,
      edits: [
        { action: "update", id: one!.id, set: { type: "todo", done: true } },
        { action: "update", id: two!.id, set: { color: "red" } },
        { action: "move", id: three!.id, inside: two!.id },
        { action: "insert", before: last!.id, blocks: [{ type: "quote", text: "araya" }] },
        { action: "delete", id: last!.id },
      ],
    });
    expect((await lines()).map(({ type, text, color, done }) => [type, text, color, done])).toEqual([
      ["todo", "bir", undefined, true],
      ["bullet", "iki", "red", undefined],
      ["bullet", "üç", undefined, undefined],
      ["quote", "araya", undefined, undefined],
    ]);
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(await blocks(id)).toEqual(before);
  });

  it("onay kartı neyin değişeceğini gösterir, olmayacak iş sorulmaz", async () => {
    const { id, space, gate, call, lines } = await page("eski söz");
    const [one] = await lines();
    writeAccess(space, { ...readAccess(space), all: { ...readAccess(space).all, edit: "ask" } });
    expect((await call("edit_blocks", { page_id: id, edits: [{ action: "delete", id: "yok" }] })).isError).toBe(true);
    expect(gate.asked).toHaveLength(0);
    void call("edit_blocks", { page_id: id, edits: [{ action: "update", id: one!.id, set: { text: "yeni söz" } }] });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
    expect(gate.asked[0]!.about.detail).toBe("eski söz\n→ yeni söz");
  });

  it("sütun içine sütun, kendi içine taşıma ve bilinmeyen özellik olmaz; boşalan sütunda yazılacak yer kalır", async () => {
    const { id, say, call, lines } = await page("a");
    await say("add_blocks", { page_id: id, blocks: [{ type: "columns", columns: [[{ type: "toggle", text: "sol", children: [{ type: "text", text: "iç" }] }], [{ type: "text", text: "sağ" }]] }] });
    const all = await lines();
    const of = (text: string) => all.find((line) => line.text === text)!.id;
    const pair = { type: "columns", columns: [[], []] };
    for (const edit of [
      { action: "insert", inside: of("iç"), blocks: [pair] },
      { action: "insert", after: of("sol"), blocks: [pair] },
      { action: "move", id: of("sol"), inside: of("iç") },
      { action: "delete", id: all.find(({ type }) => type === "column")!.id },
      { action: "update", id: of("sol"), set: { boyut: 3 } },
      { action: "insert", blocks: [{ type: "image" }] },
      { action: "insert", blocks: [{ type: "bookmark", url: "javascript:alert(1)" }] },
    ])
      expect((await call("edit_blocks", { page_id: id, edits: [edit] })).isError, JSON.stringify(edit)).toBe(true);
    await say("edit_blocks", { page_id: id, edits: [{ action: "move", id: of("sağ"), after: of("a") }] });
    expect((await lines()).map(({ type, text }) => [type, text])).toEqual([["text", "a"], ["text", "sağ"], ["columns", undefined], ["column", undefined], ["toggle", "sol"], ["text", "iç"], ["column", undefined], ["text", undefined]]);
  });

  it("en çok 600 blok eklenir, içtekiler de sayılır", async () => {
    const { id, say, call } = await page("a");
    const many = (count: number) => [{ type: "toggle", text: "kök", children: Array.from({ length: count }, (_, i) => ({ type: "text", text: String(i) })) }];
    expect((await call("add_blocks", { page_id: id, blocks: many(600) })).isError).toBe(true);
    await say("add_blocks", { page_id: id, blocks: many(599) });
  });

  it("yazı değişince renk ve kenar notu bağı aynı kalan sözde durur", () => {
    const before = [{ text: "bugün " }, { text: "süt", color: "red" as const, note: "n1" }, { text: " al" }];
    expect(carry(before, [{ text: "yarın süt ve ekmek al" }])).toEqual([{ text: "yarın " }, { text: "süt", color: "red", note: "n1" }, { text: " ve ekmek al" }]);
    expect(carry(before, [{ text: "yarın" }])).toEqual([{ text: "yarın" }]);
  });

  it("birleşik ve renkli hücreler, aynı biçimdeki yeni satırlarla durur", async () => {
    const { id, say, lines, space, blocks } = await page("| a | b |\n|---|---|\n| c | d |");
    const content = (await space.content(id)) as unknown as StoredContent;
    const next = structuredClone(content);
    next.blocks[0]!.table!.rows[1]![0]!.props = { background: "red" };
    next.blocks[0]!.table!.columns = [200, null];
    space.putContent(id, next as unknown as Json);
    const [table] = await lines();
    await say("edit_blocks", { page_id: id, edits: [{ action: "update", id: table!.id, set: { rows: [["a", "b"], ["C", "d"]] } }] });
    const { table: after } = (await blocks(id))[0]!;
    expect(after!.columns).toEqual([200, null]);
    expect(after!.rows[1]![0]).toMatchObject({ content: [{ text: "C" }], props: { background: "red" } });
  });
});

describe("dosya araçları", () => {
  const PNG = "iVBORw0KGgo=";
  it("resim yoldan ve veriden eklenir; yer yanlışsa saklanmaz", async () => {
    const { say, call, tools, shell, blocks, gate } = build();
    const id = idIn(await say("create_page", { title: "Resimli", markdown: "a" }));
    vi.mocked(tools.backend.addImage).mockResolvedValue({ id: "f".repeat(64) } as never);
    shell.read.mockResolvedValue(new File(["x"], "kedi.png"));
    expect((await call("add_image", { page_id: id, data: PNG, after: "yok" })).isError).toBe(true);
    expect((await call("add_image", { page_id: id })).isError).toBe(true);
    expect((await call("add_image", { page_id: id, data: "%%%" })).isError).toBe(true);
    expect(tools.backend.addImage).not.toHaveBeenCalled();
    await say("add_image", { page_id: id, path: "~/kedi.png", caption: "Kedi" });
    expect((await blocks(id)).at(-1)).toMatchObject({ type: "image", props: { file: "f".repeat(64), name: "kedi.png", caption: "Kedi" } });
    await say("add_image", { page_id: id, data: `data:image/png;base64,${PNG}`, name: "uzantısız" });
    expect((await blocks(id)).at(-1)).toMatchObject({ type: "image" });
    await gate.undoAll();
    expect(await call("read_page", { page_id: id })).toMatchObject({ isError: true });
  });

  it("resim tahtaya ve satırın dosya alanına da konur", async () => {
    const { say, call, tools, commands, space, gate } = build();
    const file = "f".repeat(64);
    vi.mocked(tools.backend.addImage).mockResolvedValue({ id: file } as never);
    const board = idIn(await say("draw_board", { title: "Tahta", items: [{ type: "rect", x: 0, y: 10, w: 100, h: 50, text: "a" }] }));
    await say("add_image", { page_id: board, data: PNG });
    await say("add_image", { page_id: board, data: PNG, x: 5, y: 6, width: 200 });
    const { items } = await tools.boards.get(board);
    expect(items.slice(1)).toMatchObject([
      { type: "image", file, x: 160, y: 10, w: 420, h: 210 },
      { type: "image", file, x: 5, y: 6, w: 200, h: 100 },
    ]);
    expect((await call("add_image", { page_id: board, data: PNG, x: 5 })).isError).toBe(true);
    expect((await call("add_image", { page_id: board, data: PNG, caption: "a" })).isError).toBe(true);

    const database = commands.createDatabase({ title: "D", fields: [{ id: "d", name: "Ekler", type: "files" }, { id: "m", name: "Metin", type: "text" }], views: [] });
    const row = commands.addRow(database, { title: "Satır", values: { d: [{ file: "a".repeat(64), name: "eski" }] } });
    await say("add_image", { page_id: row, field: "ekler", data: PNG, name: "yeni.png" });
    expect(space.page(row)!.props).toEqual({ d: [{ file: "a".repeat(64), name: "eski" }, { file, name: "yeni.png" }] });
    expect(textOf(await call("add_image", { page_id: row, field: "Metin", data: PNG }))).toContain("not a files field");
    expect((await call("add_image", { page_id: database, field: "Ekler", data: PNG })).isError).toBe(true);
    await gate.undoAll();
    expect(space.page(row)!.props).toEqual({ d: [{ file: "a".repeat(64), name: "eski" }] });
  });

  it("tahtaya resim çizim iznine bakar", async () => {
    const { call, commands, tools } = build({ draw: "off" });
    const board = commands.createPage({ title: "T", kind: "whiteboard" as never });
    const { BOARD } = await import("../src/board/model");
    commands.change(board, { kind: BOARD } as never);
    expect(textOf(await call("add_image", { page_id: board, data: PNG }))).toContain('"draw"');
    expect(tools.backend.addImage).not.toHaveBeenCalled();
  });

  it("resimler dörder okunur", async () => {
    const { say, call, shell } = build();
    const id = idIn(await say("create_page", { title: "Resimli" }));
    shell.pictures.mockImplementation(async (_: string, from: number, count: number) => ({ all: ["a", "b", "c", "d", "e"], shown: ["a", "b", "c", "d", "e"].slice(from, from + count).map((data) => ({ data, mimeType: "image/png" })) }));
    const first = await call("read_images", { page_id: id });
    expect(first.content.filter(({ type }) => type === "image")).toHaveLength(4);
    expect(textOf(first)).toContain("offset: 4");
    expect((await call("read_images", { page_id: id, offset: 4 })).content.filter(({ type }) => type === "image")).toHaveLength(1);
    expect(await say("read_images", { page_id: id, offset: 9 })).toContain("only 5");
  });

  it("sayfa yalnız olabileceği türde kaydedilir", async () => {
    const { say, call, shell } = build();
    const id = idIn(await say("create_page", { title: "Rapor" }));
    shell.save.mockResolvedValue("/indir/Rapor.pdf");
    expect(await say("export_page", { page_id: id, format: "pdf" })).toContain("/indir/Rapor.pdf");
    expect((await call("export_page", { page_id: id, format: "xlsx" })).isError).toBe(true);
    expect(shell.save).toHaveBeenCalledTimes(1);
    // PNG yalnız tahtada vardır.
    expect((await call("export_page", { page_id: id, format: "png" })).isError).toBe(true);
    const board = idIn(await say("draw_board", { title: "Tahta", items: [{ type: "note", x: 0, y: 0, text: "a" }] }));
    await say("export_page", { page_id: board, format: "png" });
    expect(shell.save).toHaveBeenLastCalledWith(board, "png");
  });

  it("dosyadan gelen sayfa istenen yere konur ve geri alınır", async () => {
    const { say, call, shell, commands, space, gate } = build();
    const home = idIn(await say("create_page", { title: "Ev" }));
    shell.read.mockResolvedValue(new File(["# Not"], "not.md"));
    shell.bring.mockImplementation(async () => ({ roots: [commands.createPage({ title: "Not" })], pages: 1, files: 0, notes: 0, skipped: [], undo: () => {} }));
    const id = idIn(await say("import_file", { path: "~/not.md", parent_id: home }));
    expect(space.page(id)).toMatchObject({ parent: home });
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(space.isLive(id)).toBe(false);
    shell.read.mockRejectedValue({ kind: "invalid", message: "no such file" });
    expect(textOf(await call("import_file", { path: "~/yok.md" }))).toContain("no such file");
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

describe("gösterilen fark", () => {
  const MIXED: StoredContent = {
    v: 1,
    blocks: [
      { id: "h", type: "heading", props: { level: 2, color: "green" }, content: [{ text: "Fide" }] },
      { id: "r", type: "text", content: [{ text: "Domates " }, { text: "kırmızı", color: "red" }] },
      { id: "bos", type: "text" },
      { id: "m", type: "bullet", content: [{ text: "su" }], children: [{ id: "m1", type: "todo", props: { done: true, background: "amber" }, content: [{ text: "sabah" }] }] },
      { id: "n1", type: "number", content: [{ text: "bir" }] },
      { id: "n2", type: "number", content: [{ text: "iki * yıldız" }] },
      { id: "k", type: "code", props: { language: "js" }, content: [{ text: "a();\nb();" }] },
      { id: "t", type: "table", table: { columns: [120, null], headerRows: 1, rows: [[{ content: [{ text: "Ad" }] }, { content: [{ text: "Adet" }] }], [{ content: [{ text: "Biber" }] }, { content: [{ text: "4" }] }]] } },
      { id: "i", type: "image", props: { file: "a".repeat(64), name: "bahçe.png", width: 320 } },
      { id: "s", type: "text", content: [{ text: "Son satır burada duruyor" }] },
    ],
  };
  async function written(edit: Level = "ask") {
    const kit = build();
    const id = idIn(await kit.say("create_page", { title: "Bahçe" }));
    kit.space.putContent(id, structuredClone(MIXED) as unknown as Json);
    writeAccess(kit.space, { ...readAccess(kit.space), all: { ...readAccess(kit.space).all, edit } });
    const asked = async (count = 1) => {
      await vi.waitFor(() => expect(kit.gate.asked).toHaveLength(count));
      return kit.gate.asked[0]!;
    };
    const markdown = (await kit.say("read_page", { page_id: id })).split("\n---\n")[1]!.trim();
    return { ...kit, id, asked, markdown, now: () => kit.space.content(id) };
  }

  it("aynı metinle baştan yazmak hiçbir şeyi değiştirmez", async () => {
    const { say, id, markdown, now, gate } = await written("always");
    const done = gate.work.length;
    expect(await say("rewrite_page", { page_id: id, markdown })).toContain("Nothing changed");
    expect(await now()).toEqual(MIXED);
    expect(gate.work.length).toBe(done + 1);
  });

  it("baştan yazınca aynı kalan satırlar rengini ve boyutunu korur, değişen satır eskisiyle eşlenir", async () => {
    const { call, gate, id, markdown, now, asked } = await written();
    const answer = call("rewrite_page", { page_id: id, markdown: `${markdown.replace("Son satır burada duruyor", "Son satır artık burada duruyor")}\n\nYeni satır` });
    const { change } = (await asked()).about;
    const blocks = change!.after.blocks;
    expect(change!.before).toEqual(MIXED);
    expect(blocks.slice(0, 9)).toEqual(MIXED.blocks.slice(0, 9));
    expect(blocks[9]).toEqual({ id: "s", type: "text", content: [{ text: "Son satır artık burada duruyor" }] });
    expect(blocks).toHaveLength(11);
    gate.decide(gate.asked[0]!.id, true);
    expect(textOf(await answer)).toBe('Rewrote "Bahçe".');
    // Yazılan, kartta gösterilenin ta kendisidir; kimliklerine kadar.
    expect(await now()).toEqual(change!.after);
    expect(gate.work[0]!.about).not.toHaveProperty("change");
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(await now()).toEqual(MIXED);
  });

  it("kart açıkken sayfa değişirse yazmaz, yeni farkla yeniden sorar", async () => {
    const { call, gate, id, markdown, now, asked, space } = await written();
    const answer = call("rewrite_page", { page_id: id, markdown: markdown.replace("bir", "BİR") });
    const first = await asked();
    const mine = structuredClone(MIXED);
    mine.blocks.push({ id: "benim", type: "text", content: [{ text: "Bunu ben yazdım" }] });
    space.putContent(id, mine as unknown as Json);
    gate.decide(first.id, true);
    await vi.waitFor(() => expect(gate.asked[0]?.again).toBe(true));
    const second = gate.asked[0]!;
    expect(await now()).toEqual(mine);
    expect(second.id).not.toBe(first.id);
    expect(second.about.change!.before).toEqual(mine);
    // Eski kartın düğmesi bir şey yapmaz.
    gate.decide(first.id, true);
    expect(gate.asked).toHaveLength(1);
    gate.decide(second.id, true);
    expect((await answer).isError).toBeUndefined();
    expect(await now()).toEqual(second.about.change!.after);
  });

  it("yeniden sorulan iş reddedilebilir; vazgeçen asistan için bir daha sorulmaz", async () => {
    const { call, gate, id, now, asked, space } = await written();
    const answer = call("replace_text", { page_id: id, find: "su", replace: "bol su" });
    const { id: first, app } = await asked();
    const mine = { v: 1, blocks: [...MIXED.blocks, { id: "x", type: "text", content: [{ text: "x" }] }] };
    space.putContent(id, mine as unknown as Json);
    gate.decide(first, true);
    gate.withdraw(app);
    expect((await answer).isError).toBe(true);
    expect(gate.asked).toHaveLength(0);
    expect(await now()).toEqual(mine);
  });

  it("aynı sayfayı bekleyen öbür kart, ilki yazılınca yeni hâliyle görünür", async () => {
    const { call, gate, id, now, asked } = await written();
    const one = call("append_to_page", { page_id: id, markdown: "birinci" });
    await asked();
    const two = call("append_to_page", { page_id: id, markdown: "ikinci" });
    await asked(2);
    const old = gate.asked[1]!.id;
    gate.decide(gate.asked[0]!.id, true);
    await one;
    await vi.waitFor(() => expect(gate.asked[0]!.id).not.toBe(old));
    expect(gate.asked[0]!.again).toBeUndefined();
    expect(gate.asked[0]!.about.change!.before).toEqual(await now());
    gate.decide(gate.asked[0]!.id, true);
    await two;
    expect(((await now()) as unknown as StoredContent).blocks.slice(-2).map(({ content }) => content)).toEqual([[{ text: "birinci" }], [{ text: "ikinci" }]]);
  });

  it("hep izin verilince sıradaki işler sayfanın yeni hâline yapılır", async () => {
    const { call, gate, id, now, asked } = await written();
    const one = call("append_to_page", { page_id: id, markdown: "birinci" });
    await asked();
    const two = call("append_to_page", { page_id: id, markdown: "ikinci" });
    await asked(2);
    gate.decide(gate.asked[0]!.id, true, true);
    expect((await Promise.all([one, two])).some(({ isError }) => isError)).toBe(false);
    expect(((await now()) as unknown as StoredContent).blocks).toHaveLength(MIXED.blocks.length + 2);
  });

  it("yalnız istenenler yazılır, yapay zekâya ne yapılmadığı söylenir, geri alınabilir", async () => {
    const { call, gate, id, now, asked } = await written();
    const answer = call("edit_blocks", { page_id: id, edits: [{ action: "delete", id: "k" }, { action: "update", id: "s", set: { text: "Değişti" } }, { action: "insert", after: "s", blocks: [{ type: "text", text: "Eklenen" }] }] });
    const { id: card } = await asked();
    gate.decide(card, true, false, ["k"]);
    const said = textOf(await answer);
    expect(said).toContain("2 of 3 changes were applied");
    expect(said).toContain('kept "a();\\nb();"');
    const { blocks } = (await now()) as unknown as StoredContent;
    expect(blocks.map(({ id }) => id).slice(0, 10)).toEqual(MIXED.blocks.map(({ id }) => id));
    expect(blocks[6]).toEqual(MIXED.blocks[6]);
    expect(blocks.slice(9).map(({ content }) => content)).toEqual([[{ text: "Değişti" }], [{ text: "Eklenen" }]]);
    expect(await gate.undo(gate.work[0]!.id)).toBe(true);
    expect(await now()).toEqual(MIXED);
  });

  it("yapılacak ve eski sürüm de farkıyla sorulur; olmayacak iş sorulmaz", async () => {
    const { call, gate, id, asked, space } = await written();
    void call("set_task", { task_id: `${id}#m1`, done: false });
    expect((await asked()).about.change!.after.blocks[3]!.children![0]!.props).toEqual({ background: "amber" });
    gate.decide(gate.asked[0]!.id, false);
    await space.keepVersion(id);
    await space.saver.flush();
    space.putContent(id, { v: 1, blocks: [] } as unknown as Json);
    void call("restore_version", { page_id: id, version_id: "v0" });
    await vi.waitFor(() => expect(gate.asked[0]?.about.change?.after.blocks).toHaveLength(10));
    expect((await call("restore_version", { page_id: id, version_id: "yok" })).isError).toBe(true);
    expect((await call("replace_text", { page_id: id, find: "hiç yok", replace: "" })).isError).toBe(true);
    expect(gate.asked).toHaveLength(1);
  });
});
