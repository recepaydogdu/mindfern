// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Assistant, fit, type Reaction } from "../src/assistant/chat";
import { bodyOf, type Message, readerFor } from "../src/assistant/llm";
import { clean, isPlain, replaced, sliceInline, tidyCards } from "../src/assistant/rewrite";
import { bestModel, serviceOf } from "../src/assistant/services";
import { readAllowance, readSettings, writeSettings } from "../src/assistant/settings";
import { Routines } from "../src/assistant/routines";
import { addRoutine, isDue, readBrain, readRoutines, writeBrain } from "../src/assistant/schedule";
import { Boards } from "../src/board/board";
import { Calendars } from "../src/calendar/calendars";
import { Commands } from "../src/commands";
import { answerTo, canFill, Filler, tidy } from "../src/database/fill";
import { Documents } from "../src/editor/documents";
import type { StoredBlock, StoredContent } from "../src/editor/format";
import { translate } from "../src/i18n";
import { ASSISTANT, levelsOf, PRESETS, readAccess, writeAccess } from "../src/mcp/access";
import { Gate } from "../src/mcp/gate";
import { blocksFrom, blocksText } from "../src/mcp/text";
import type { Tools } from "../src/mcp/tool";
import { TOOLS } from "../src/mcp/tools";
import { Notes } from "../src/notes/notes";
import { plantStarter, prepareStarter } from "../src/samples/plant";
import { buildStarter } from "../src/starters";
import { Books } from "../src/sheet/book";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { cardsOf } from "../src/study/cards";
import { pressNotice } from "../src/ui/Toast";

type Turn = { first?: string; text?: string; calls?: [string, object | string][]; fail?: unknown; hang?: true };

function build(...turns: Turn[]) {
  const ops: Op[] = [];
  const saved = new Map<string, Json>();
  const space = new Workspace({ pages: [], settings: {} }, { apply: async (list: Op[]) => { ops.push(...list); for (const op of list) if (op.op === "content") saved.set(op.id, op.content); }, content: async (id: string) => saved.get(id) ?? null } as never);
  const commands = new Commands(space);
  const tools = {
    space, commands,
    documents: new Documents(space, "tr"),
    boards: new Boards(space),
    books: new Books(space),
    notes: new Notes(space, async () => []),
    calendars: new Calendars(space, { fetchCalendar: vi.fn(), readCalendar: vi.fn(), forgetCalendar: vi.fn() }),
    backend: { search: vi.fn(async () => []), versions: vi.fn(async () => []), openTasks: vi.fn(async () => []) },
    language: "tr",
    t: (key: never, values: never) => translate("tr", key, values),
    newLook: () => ({}),
    shell: {},
  } as unknown as Tools;
  const gate = new Gate(TOOLS, () => tools);
  const bodies: { messages: { role: string; content: string }[]; tools?: { function: { name: string } }[] }[] = [];
  const stopped: string[] = [];
  const assistant = new Assistant(
    {
      chats: async () => [],
      stop: async (id) => void stopped.push(id),
      ask: async (_id, _target, body, onLine) => {
        bodies.push(JSON.parse(body));
        const { first, text = "", calls = [], fail, hang } = turns.shift()!;
        if (first) onLine(first);
        for (const part of text.match(/.{1,4}/gs) ?? []) onLine(JSON.stringify({ choices: [{ delta: { content: part } }] }));
        if (hang) return new Promise(() => {});
        if (fail) throw fail;
        calls.forEach(([name, args], index) => {
          const whole = typeof args === "string" ? args : JSON.stringify(args);
          onLine(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, id: `c${index}`, function: { name, arguments: whole.slice(0, 5) } }] } }] }));
          onLine(JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, function: { arguments: whole.slice(5) } }] } }] }));
        });
        onLine(JSON.stringify({ choices: [{ delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }] }));
      },
    },
    gate,
    () => tools,
  );
  writeSettings(space, { kind: "local", size: "medium" });
  const last = () => assistant.chat!.entries.at(-1) as Reaction;
  const text = async (id: string) => ((await space.content(id)) as unknown as StoredContent).blocks.map(({ content }) => content?.map((item) => ("text" in item ? item.text : "")).join("")).join("|");
  /** Sayfa açar; kimliği belli olunca modelin adımları yazılır. */
  const page = (title: string, words: string) => {
    const id = commands.createPage({ title });
    space.putContent(id, { v: 1, blocks: [{ id: `${title}-1`, type: "text", content: [{ text: words }] }] });
    return id;
  };
  return { turns, page, space, commands, gate, assistant, bodies, last, text, tools, stopped, ops };
}

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("sohbet", () => {
  it("yanıt akar, saklanır ve sonraki soruda geçmişle gider", async () => {
    const { assistant, bodies, last, ops, space } = build({ text: "Merhaba, buyur." }, { text: "Evet." });
    await assistant.send("Merhaba");
    expect(last()).toMatchObject({ text: "Merhaba, buyur.", steps: [] });
    await assistant.send("Emin misin?");
    expect(bodies[1]!.messages.slice(1).map(({ role, content }) => `${role}: ${content}`)).toEqual(["user: Merhaba", "assistant: Merhaba, buyur.", "user: Emin misin?"]);
    await space.saver.flush();
    const saved = ops.findLast((op) => op.op === "put" && op.table === "chats") as Extract<Op, { op: "put" }>;
    expect(saved.set).toMatchObject({ title: "Merhaba" });
    expect(saved.set.messages).toHaveLength(4);
  });

  it("yazmadan önce sorar; onaylanınca yapar ve geri alınabilir", async () => {
    const { assistant, gate, page, turns, last, text } = build();
    const id = page("Liste", "ekmek");
    turns.push({ calls: [["append_to_page", { page_id: id, markdown: "süt" }]] }, { text: "Ekledim." });
    const sending = assistant.send("süt ekle", { page: id });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
    expect(gate.asked[0]).toMatchObject({ app: ASSISTANT, client: "Asistan" });
    expect(await text(id)).toBe("ekmek");
    gate.decide(gate.asked[0]!.id, true);
    await sending;
    expect(await text(id)).toBe("ekmek|süt");
    expect(last()).toMatchObject({ text: "Ekledim.", pages: [id] });
    const { work } = last().steps[0]!;
    expect(await gate.undo(work!)).toBe(true);
    expect(await text(id)).toBe("ekmek");
  });

  it("reddedilen iş yapılmaz ve modele söylenir", async () => {
    const { assistant, gate, page, turns, last, text, bodies } = build();
    const id = page("Liste", "ekmek");
    turns.push({ calls: [["append_to_page", { page_id: id, markdown: "süt" }]] }, { text: "Peki." });
    const sending = assistant.send("süt ekle", { page: id });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
    gate.decide(gate.asked[0]!.id, false);
    await sending;
    expect(await text(id)).toBe("ekmek");
    expect(last().steps[0]!.state).toBe("failed");
    expect(bodies[1]!.messages.at(-1)!.content).toContain("declined");
  });

  it("onay beklerken durdurulunca kart kapanır, iş yapılmaz", async () => {
    const { assistant, gate, page, turns, last, text } = build();
    const id = page("Liste", "ekmek");
    turns.push({ calls: [["append_to_page", { page_id: id, markdown: "süt" }]] });
    const sending = assistant.send("süt ekle", { page: id });
    await vi.waitFor(() => expect(gate.asked).toHaveLength(1));
    assistant.stop();
    await sending;
    await vi.waitFor(() => expect(gate.asked).toHaveLength(0));
    expect(last()).toMatchObject({ stopped: true });
    expect(assistant.isBusy()).toBe(false);
    expect(await text(id)).toBe("ekmek");
  });

  it("yazarken durdurulunca o ana kadarki yazı kalır; yeniden denenir", async () => {
    const { assistant, last, stopped } = build({ text: "Yarım", hang: true }, { text: "Tam yanıt" });
    const sending = assistant.send("anlat");
    await vi.waitFor(() => expect(last().text).toBe("Yarım"));
    assistant.stop();
    await sending;
    expect(last()).toMatchObject({ text: "Yarım", stopped: true });
    expect(stopped).toHaveLength(1);
    await assistant.retry();
    expect(last().text).toBe("Tam yanıt");
    expect(assistant.chat!.entries).toHaveLength(2);
  });

  it("dışarıya kapalı olsa da çalışır; dışarıdan bu adla girilemez", async () => {
    const { assistant, gate, page, turns, last, space } = build();
    const id = page("Liste", "ekmek");
    writeAccess(space, { ...readAccess(space), on: false });
    turns.push({ calls: [["read_page", { page_id: id }]] }, { text: "Ekmek var." });
    await assistant.send("ne var?");
    expect(last()).toMatchObject({ text: "Ekmek var.", steps: [{ title: "Okundu: Liste", state: "done" }] });
    writeAccess(space, { ...readAccess(space), on: true, all: PRESETS.free });
    expect(await gate.handle({ id: 1, app: ASSISTANT, client: "x", name: "read_page", args: { page_id: id } })).toMatchObject({ isError: true });
    // Dışarıya verilen geniş izin asistana geçmez.
    expect(levelsOf(readAccess(space), ASSISTANT).edit).toBe("ask");
  });

  it("notlar kapalıyken ne araç ne sayfa verilir; uydurulan araç çalışmaz", async () => {
    const { assistant, page, bodies, space, turns, last } = build();
    const id = page("Gizli", "sır");
    writeSettings(space, { notes: false });
    turns.push({ calls: [["read_page", { page_id: id }]] }, { text: "Bakamam." });
    await assistant.send("oku", { page: id });
    expect(bodies[0]!.tools).toBeUndefined();
    expect(JSON.stringify(bodies)).not.toContain("sır");
    expect(last().steps[0]!.state).toBe("failed");
  });

  it("bozuk girdi ve kısır döngü modele söylenir", async () => {
    const { assistant, bodies, turns, last } = build();
    turns.push({ calls: [["list_pages", "{bozuk"]] }, ...Array.from({ length: 3 }, () => ({ calls: [["list_pages", {}]] as [string, object][] })), { text: "Tamam" });
    await assistant.send("say");
    expect(bodies[1]!.messages.at(-1)!.content).toContain("not valid JSON");
    expect(bodies[4]!.messages.at(-1)!.content).toContain("already called");
    expect(last().text).toBe("Tamam");
  });

  it("sorunun nedeni yazar", async () => {
    const { assistant, last } = build({ text: "Yar", fail: { kind: "memory", message: "3" } });
    await assistant.send("x");
    expect(last()).toMatchObject({ text: "Yar", problem: "memory" });
  });

  it("silinen sohbet geri getirilir", async () => {
    const { assistant } = build({ text: "a" });
    await assistant.send("x");
    const { id } = assistant.chat!;
    const undo = assistant.remove(id);
    expect(assistant.chats).toHaveLength(0);
    undo();
    expect(assistant.chats.map((chat) => chat.id)).toEqual([id]);
  });
});

describe("hizmet biçimleri", () => {
  const messages: Message[] = [
    { role: "user", text: "sor" },
    { role: "assistant", text: "", calls: [{ id: "t1", name: "a", args: "{}" }, { id: "t2", name: "b", args: '{"x":1}' }], raw: [{ type: "thinking", thinking: "", signature: "imza" }, { type: "tool_use", id: "t1", name: "a", input: {} }, { type: "tool_use", id: "t2", name: "b", input: { x: 1 } }] },
    { role: "tool", id: "t1", name: "a", text: "bir", failed: false, images: [] },
    { role: "tool", id: "t2", name: "b", text: "iki", failed: true, images: [{ data: "AA", mimeType: "image/png" }] },
  ];

  it("Anthropic: sonuçlar tek iletide, düşünme olduğu gibi, sıcaklık yok", () => {
    const body = JSON.parse(bodyOf({ kind: "anthropic", model: "m", system: "s", messages, tools: [{ name: "a", description: "d", input: { type: "object" } }] }));
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual(["user", "assistant", "user"]);
    expect(body.messages[1].content[0]).toEqual({ type: "thinking", thinking: "", signature: "imza" });
    expect(body.messages[2].content).toMatchObject([{ type: "tool_result", tool_use_id: "t1" }, { tool_use_id: "t2", is_error: true, content: [{ type: "text" }, { type: "image" }] }]);
    expect(body).toMatchObject({ system: "s", stream: true, tools: [{ name: "a", input_schema: { type: "object" } }] });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("thinking");
  });

  it("Anthropic akışı: yazı, imzalı düşünme ve parçalı araç girdisi", () => {
    const reader = readerFor("anthropic");
    for (const event of [
      { type: "message_start", message: {} },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "im" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "za" } },
      { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Bak" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "ıyorum" } },
      { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "t", name: "read_page", input: {} } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"page_' } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: 'id":"p"}' } },
      { type: "message_delta", delta: { stop_reason: "tool_use" } },
    ]) reader.take(JSON.stringify(event));
    expect(reader.end()).toEqual({
      text: "Bakıyorum",
      ending: "tools",
      calls: [{ id: "t", name: "read_page", args: '{"page_id":"p"}' }],
      raw: [{ type: "thinking", thinking: "", signature: "imza" }, { type: "text", text: "Bakıyorum" }, { type: "tool_use", id: "t", name: "read_page", input: { page_id: "p" } }],
    });
  });

  it("yarım kalan araç çağrısı çalıştırılmaz; ret ve hata ayrılır", () => {
    const cut = readerFor("anthropic");
    cut.take(JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t", name: "erase", input: {} } }));
    cut.take(JSON.stringify({ type: "message_delta", delta: { stop_reason: "max_tokens" } }));
    expect(cut.end()).toMatchObject({ ending: "cut", calls: [] });
    const refused = readerFor("anthropic");
    refused.take(JSON.stringify({ type: "message_delta", delta: { stop_reason: "refusal" } }));
    expect(refused.end().ending).toBe("refused");
    expect(readerFor("openai").end().ending).toBe("broken");
    expect(() => readerFor("openai").take('{"error":{"message":"overloaded"}}')).toThrow("overloaded");
  });

  it("yerel modelin düşüncesi görünmez; Google imzası geri gider", () => {
    const reader = readerFor("google");
    expect(reader.take('{"choices":[{"delta":{"content":"<think>hım"}}]}')).toBe("");
    expect(reader.take('{"choices":[{"delta":{"content":"</think>\\nSelam"}}]}')).toBe("Selam");
    reader.take('{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"g","function":{"name":"a","arguments":"{}"},"extra_content":{"google":{"thought_signature":"i"}}}]},"finish_reason":"tool_calls"}]}');
    const { calls, raw } = reader.end();
    const body = JSON.parse(bodyOf({ kind: "google", model: "m", system: "", tools: [], messages: [{ role: "assistant", text: "", calls, raw }] }));
    expect(body.messages[1].tool_calls[0]).toMatchObject({ id: "g", extra_content: { google: { thought_signature: "i" } } });
  });

  it("uzayan konuşma sığdırılır, son soru kalır", () => {
    const long = "x".repeat(5000);
    const all: Message[] = [{ role: "user", text: long }, { role: "assistant", text: long, calls: [] }, { role: "user", text: "son" }, { role: "assistant", text: "", calls: [{ id: "1", name: "a", args: "{}" }] }, { role: "tool", id: "1", name: "a", text: long, failed: false, images: [] }, { role: "assistant", text: "", calls: [{ id: "2", name: "a", args: "{}" }] }, { role: "tool", id: "2", name: "a", text: long, failed: false, images: [] }];
    const short = fit(all, 6000);
    expect(short[0]).toMatchObject({ role: "user", text: "son" });
    expect(short.at(-1)).toEqual(all.at(-1));
    expect(fit(all, 100_000)).toEqual(all);
  });
});

describe("yeniden yazma", () => {
  const block = (content: StoredBlock["content"], more: Partial<StoredBlock> = {}): StoredBlock => ({ id: "b", type: "text", content, ...more });

  it("yalnız seçili bölüm değişir, bloğun türü ve öbür yazı kalır", () => {
    const heading = block([{ text: "Ali " }, { page: "p" }, { text: " okula gidyor bugün", bold: true }], { type: "heading", props: { level: 2 } });
    const result = replaced([heading], [block([{ text: "okula gidiyor" }], { id: "yeni" })], { from: 6, to: 18 });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: "b", type: "heading" });
    expect(result[0]!.content!.map((item) => ("text" in item ? item.text : "[p]")).join("")).toBe("Ali [p] okula gidiyor bugün");
  });

  it("bir satırın parçası listeye dönünce kalan yazı kaybolmaz", () => {
    const result = replaced([block([{ text: "önce süt ekmek sonra" }])], [block([{ text: "süt" }], { type: "todo" }), block([{ text: "ekmek" }], { type: "todo" })], { from: 5, to: 14 });
    expect(result.map(({ type, content }) => `${type}:${content!.map((item) => ("text" in item ? item.text : "")).join("")}`)).toEqual(["text:önce ", "todo:süt", "todo:ekmek", "text: sonra"]);
  });

  it("satır içi yazı bölünür", () => {
    expect(sliceInline([{ text: "abc" }, { date: "2026-01-01" }, { text: "def", bold: true }], 2, 6)).toEqual([{ text: "c" }, { date: "2026-01-01" }, { text: "de", bold: true }]);
  });

  it("alt sayfa ya da resim içeren seçimin yerine yazılmaz", () => {
    expect(isPlain([block([])])).toBe(true);
    expect(isPlain([block([], { children: [block([], { type: "image" })] })])).toBe(false);
    expect(isPlain([block([], { type: "page" })])).toBe(false);
  });

  it("çit içindeki yanıt açılır", () => {
    expect(clean("```markdown\n- [ ] süt\n```")).toBe("- [ ] süt");
    expect(clean("```js\nx\n```")).toContain("```js");
  });

  it("değiştirilebilen bloklar Markdown'dan eksiksiz döner", async () => {
    const { tools } = build();
    const blocks: StoredBlock[] = [
      block([{ text: "Başlık" }], { id: "1", type: "heading", props: { level: 2 } }),
      block([{ text: "kalın", bold: true }, { text: " ve " }, { text: "bağ", link: "https://a.example" }], { id: "2" }),
      block([{ text: "iş" }], { id: "3", type: "todo", props: { done: true } }),
      block([{ text: "alıntı" }], { id: "4", type: "quote" }),
      block([{ text: "madde" }], { id: "5", type: "bullet", children: [block([{ text: "iç" }], { id: "6", type: "bullet" })] }),
    ];
    const bare = (list: StoredBlock[]): unknown => list.map(({ id: _, children, ...rest }) => ({ ...rest, ...(children?.length && { children: bare(children) }) }));
    expect(bare(blocksFrom(tools, await blocksText(tools, blocks)))).toEqual(bare(blocks));
  });
});

describe("ayarlar", () => {
  it("bozuk kayıt sorun çıkarmaz, anahtar hiç yazılmaz", () => {
    const { space } = build();
    space.putSetting("assistant", { kind: "yok", commands: [1, { id: "a", name: "A", prompt: "p" }], models: [] } as never);
    expect(readSettings(space)).toMatchObject({ kind: undefined, notes: true, commands: [{ id: "a", name: "A", prompt: "p" }], models: {} });
    expect(Object.keys(readSettings(space))).not.toContain("key");
  });
});

describe("zamanlı görevler", () => {
  const at = (day: number, clock: string) => new Date(`2026-12-${day}T${clock}:00`);
  // 25 Aralık 2026 cumadır.
  const daily = { days: [0, 1, 2, 3, 4, 5, 6], times: ["08:00"], since: at(24, "12:00").getTime() };

  it("saati gelince bir kez, o gün kaçırıldıysa gün bitmeden çalışır", () => {
    expect(isDue(daily, at(25, "07:59"))).toBe(false);
    expect(isDue(daily, at(25, "08:00"))).toBe(true);
    expect(isDue(daily, at(25, "23:30"))).toBe(true);
    expect(isDue({ ...daily, last: at(25, "08:00").getTime() + 1 }, at(25, "09:00"))).toBe(false);
    expect(isDue({ ...daily, last: at(25, "08:01").getTime() }, at(26, "08:00"))).toBe(true);
    // Saatinden sonra kurulan iş aynı gün hemen çalışmaz.
    expect(isDue({ ...daily, since: at(25, "10:00").getTime() }, at(25, "11:00"))).toBe(false);
    expect(isDue({ ...daily, days: [3] }, at(25, "09:00"))).toBe(false);
    expect(isDue({ ...daily, times: ["08:00", "21:00"], last: at(25, "08:01").getTime() }, at(25, "21:00"))).toBe(true);
  });

  function routinesOf(kit: ReturnType<typeof build>) {
    const done = vi.fn();
    const failed = vi.fn();
    return { done, failed, routines: new Routines(() => ({ ...kit.tools, assistant: kit.assistant, done, failed, today: async () => kit.space.livePages().find(({ title }) => title === "Bugün")?.id ?? kit.page("Bugün", "sabah notu") })) };
  }

  it("yalnız okur; sonucu kendi sayfasının altına yazar", async () => {
    const kit = build({ calls: [["append_to_page", { page_id: "x", markdown: "a" }]] }, { text: "- Fidan al" }, { text: "- İkinci" });
    const { routines, done } = routinesOf(kit);
    const { id } = addRoutine(kit.space, { name: "Sabah", prompt: "planla", days: [1], time: "08:00" });
    await routines.run(id);
    const names = kit.bodies[0]!.tools!.map((tool) => tool.function.name);
    expect(names).toContain("read_page");
    expect(names).not.toContain("append_to_page");
    expect(names).not.toContain("set_routine");
    expect(kit.gate.asked).toHaveLength(0);
    const home = kit.space.page(readRoutines(kit.space)[0]!.page!)!;
    expect(home.title).toBe("Sabah");
    const [result] = kit.space.children(home.id);
    expect(await kit.text(result!.id)).toBe("Fidan al");
    expect(done).toHaveBeenCalledWith("Sabah", result!.id);
    await routines.run(id);
    expect(kit.space.children(home.id)).toHaveLength(2);
  });

  it("yapılamayan iş haber verir ve her dakika yeniden denenmez", async () => {
    const kit = build({ fail: { kind: "memory" } });
    const { routines, failed } = routinesOf(kit);
    const { id } = addRoutine(kit.space, { name: "Sabah", prompt: "planla", days: [0, 1, 2, 3, 4, 5, 6], time: "00:00" });
    await routines.run(id);
    expect(failed).toHaveBeenCalledWith("Sabah", "memory");
    routines.tick();
    expect(routines.running).toBeUndefined();
    expect(kit.bodies).toHaveLength(1);
  });

  it("ikinci beyin yalnız değişen notlarla yenilenir, kilitliyse dokunulmaz", async () => {
    const kit = build({ text: "## Projeler\n- Bahçe" }, { text: "---\n- Yeni" }, { text: "Merhaba" });
    const own = kit.tools.t("brain.own");
    const { routines } = routinesOf(kit);
    kit.page("Bahçe", "fidan dikilecek");
    await routines.setUpBrain();
    const { page, on } = readBrain(kit.space);
    expect(on).toBe(true);
    expect((await kit.text(page!)).split("|").filter(Boolean)).toEqual([own, "Projeler", "Bahçe"]);
    expect(JSON.stringify(kit.bodies[0])).toContain("fidan dikilecek");
    await routines.updateBrain();
    expect(kit.bodies).toHaveLength(1);
    kit.commands.setLocked(page!, true);
    writeBrain(kit.space, { last: 1 });
    await routines.updateBrain();
    expect(await kit.text(page!)).toContain("Bahçe");
    kit.commands.setLocked(page!, false);
    writeBrain(kit.space, { last: 1 });
    kit.turns.unshift({ text: "---\n- Yeni" });
    await routines.updateBrain();
    expect((await kit.text(page!)).split("|").filter(Boolean)).toEqual([own, "Yeni"]);
    // Sayfa her soruda modele verilir; okuma izni kapalıysa verilmez.
    expect(await kit.assistant.system()).toContain("Yeni");
    writeAccess(kit.space, { ...readAccess(kit.space), apps: { [ASSISTANT]: { name: "", levels: { read: "ask" } } } });
    expect(await kit.assistant.system()).not.toContain("Yeni");
  });

  it("sayfasına eklenen karar yenilemede durur ve ikinci beyne verilir; ikinci beynin altına eklenen gider", async () => {
    const kit = build({ text: "- Atölye: yer aranıyor" }, { text: "- Atölye: Moda" });
    const { routines } = routinesOf(kit);
    const project = kit.page("Atölye", "yer aranıyor");
    await routines.setUpBrain();
    const { page } = readBrain(kit.space);
    await new Promise((done) => setTimeout(done, 5));
    const append = (page_id: string, markdown: string) => kit.gate.assist({ client: "", name: "append_to_page", args: { page_id, markdown } });
    writeAccess(kit.space, { ...readAccess(kit.space), apps: { [ASSISTANT]: { name: "", levels: { edit: "always" } } } });
    await append(project, "Karar: Moda tutuldu");
    await append(page!, "Yanlış yere yazılan karar");
    await routines.updateBrain();
    expect(JSON.stringify(kit.bodies[1])).toContain("Karar: Moda tutuldu");
    expect(await kit.text(project)).toContain("Karar: Moda tutuldu");
    expect(await kit.text(page!)).toContain("Atölye: Moda");
    expect(await kit.text(page!)).not.toContain("Yanlış yere");
  });

  it("ikinci beyin alanla gelen örnekleri okumaz; kişinin yazdığını okur", async () => {
    const kit = build({ text: "- Bir" });
    const { routines } = routinesOf(kit);
    plantStarter(kit.space, await prepareStarter(buildStarter({ kind: "work" }, { turkish: true })));
    await kit.space.saver.flush();
    const meeting = kit.space.livePages().find(({ title }) => title === "Pazartesi toplantısı")!;
    const row = kit.space.livePages().find(({ title }) => title === "Haftalık raporu gönder")!;
    const add = async (id: string, words: string) => {
      const { blocks } = (await kit.space.content(id)) as unknown as StoredContent;
      kit.space.putContent(id, { v: 1, blocks: [...blocks, { id: crypto.randomUUID(), type: "text", content: [{ text: words }] }] } as unknown as Json);
    };
    await new Promise((done) => setTimeout(done, 5));
    await add(meeting.id, "Depoyu Ela sayacak");
    await add(row.id, "Ek tabloyu unutma");
    kit.page("Bahçe", "fidan dikilecek");
    await routines.setUpBrain();
    const sent = JSON.stringify(kit.bodies[0]);
    expect(sent).toContain("Depoyu Ela sayacak");
    expect(sent).toContain("Ek tabloyu unutma");
    expect(sent).toContain("fidan dikilecek");
    // Sayfadaki örnek satırlar ve hiç dokunulmamış örnek kartlar okunmaz.
    expect(sent).not.toContain("Katalog 24 sayfa olacak");
    expect(sent).not.toContain("Sunumun ilk hâlini yaz");
  });

  it("bağlı uygulamalara örnek iş ve etkinlik örnek diye söylenir", async () => {
    const kit = build();
    plantStarter(kit.space, await prepareStarter(buildStarter({ kind: "work" }, { turkish: true })));
    await kit.space.saver.flush();
    const meeting = kit.space.livePages().find(({ title }) => title === "Pazartesi toplantısı")!;
    const { blocks } = (await kit.space.content(meeting.id)) as unknown as StoredContent;
    const todo = blocks.find(({ type }) => type === "todo")!;
    const task = { host: meeting.id, page: meeting.id, block: todo.id, text: (todo.content![0] as { text: string }).text };
    (kit.tools.backend.openTasks as unknown as { mockResolvedValue: (list: object[]) => void }).mockResolvedValue([task, { ...task, block: "benim", text: "Fidan al" }]);
    const run = async (name: string, input: object) => ((await TOOLS.find((tool) => tool.name === name)!.run(input as never, kit.tools)) as { text: string }).text.split("\n");
    const row = kit.space.livePages().find(({ title }) => title === "Matbaadan fiyat iste")!;
    kit.commands.renamePage(row.id, "Matbaayı ara");
    const tasks = await run("list_tasks", {});
    expect(tasks.find((line) => line.includes("Haftalık raporu gönder"))).toContain("(sample, task id: ");
    expect(tasks.find((line) => line.includes("Matbaayı ara"))).toContain("(task id: ");
    expect(tasks.find((line) => line.includes(task.text))).toContain("(sample, task id: ");
    expect(tasks.find((line) => line.includes("Fidan al"))).toContain("(task id: ");
    const days = await run("list_schedule", {});
    expect(days.find((line) => line.includes("Müşteri görüşmesi"))).toContain("(sample, id: ");
    expect(days.find((line) => line.includes("Matbaayı ara"))).toContain("(id: ");
  });

  it("sonuç günün sayfasının ya da seçilen sayfanın sonuna yazılabilir", async () => {
    const kit = build({ text: "- Fidan al" }, { text: "- Sula" }, { text: "- Kilitli" });
    const { routines, done } = routinesOf(kit);
    const day = addRoutine(kit.space, { name: "Sabah", prompt: "planla", days: [1], time: "08:00", page: "today" });
    await routines.run(day.id);
    const today = kit.space.livePages().find(({ title }) => title === "Bugün")!;
    expect(await kit.text(today.id)).toBe("sabah notu|Sabah|Fidan al");
    expect(done).toHaveBeenCalledWith("Sabah", today.id);
    const page = kit.page("Bahçe", "eski");
    const { id } = addRoutine(kit.space, { name: "Akşam", prompt: "yaz", days: [1], time: "20:00", page, end: true });
    await routines.run(id);
    expect(await kit.text(page)).toMatch(/^eski\|Akşam, .*\|Sula$/);
    expect(kit.space.children(page)).toHaveLength(0);
    kit.commands.setLocked(page, true);
    await routines.run(id);
    expect(await kit.text(page)).not.toContain("Kilitli");
  });

  it("bütün sohbetler birden silinir", async () => {
    const kit = build({ text: "a" });
    await kit.assistant.send("bir");
    expect(kit.assistant.chats).toHaveLength(1);
    kit.assistant.removeAll();
    expect(kit.assistant.chats).toHaveLength(0);
    expect(kit.assistant.chat).toBeUndefined();
  });

  it("araçla kurulan görev izinler açık olsa da sorulur", async () => {
    const kit = build();
    writeAccess(kit.space, { ...readAccess(kit.space), on: true, apps: { [ASSISTANT]: { name: "", levels: PRESETS.free } } });
    kit.turns.push({ calls: [["set_routine", { name: "Sulama", prompt: "hatırlat", days: ["mon"], time: "09:00" }]] }, { text: "Kurdum." });
    const sending = kit.assistant.send("kur");
    await vi.waitFor(() => expect(kit.gate.asked).toHaveLength(1));
    expect(kit.gate.asked[0]).toMatchObject({ once: true, about: { title: "Zamanlı görev: Sulama" } });
    kit.gate.decide(kit.gate.asked[0]!.id, true);
    await sending;
    expect(readRoutines(kit.space)).toMatchObject([{ name: "Sulama", days: [1], time: "09:00", on: true }]);
  });
});

describe("asistanın yazdığı sütun", () => {
  function table(kit: ReturnType<typeof build>) {
    const { commands, space } = kit;
    const database = commands.createDatabase({ title: "Meyve", fields: [{ id: "en", name: "İngilizce", type: "text", ai: "çevir" }], views: [] });
    const rows = ["Elma", "Armut"].map((title) => {
      const id = commands.addRow(database);
      commands.renamePage(id, title);
      return id;
    });
    const done = vi.fn();
    const failed = vi.fn();
    const filler = new Filler(() => ({ space, commands, language: "tr", assistant: { write: (...args) => kit.assistant.write(...args), text: (blocks) => blocksText(kit.tools, blocks) }, ready: () => true, done, failed }));
    const value = (row: string) => (space.page(row)!.props as Record<string, Json> | null)?.en;
    return { database, rows, done, failed, filler, value };
  }

  it("boşları doldurur, geri alma sonradan değişene dokunmaz", async () => {
    const kit = build({ text: '"Apple"' }, { text: "Pear\n" });
    const { database, rows, done, filler, value } = table(kit);
    await filler.fill(database, "en", filler.blanks(database, "en"));
    expect(rows.map(value)).toEqual(["Apple", "Pear"]);
    expect(kit.bodies[0]!.messages[1]!.content).toContain("Item: Elma");
    expect(done).toHaveBeenCalledWith(2, expect.any(Function));
    kit.commands.setValue(rows[1]!, "en", "Benimki");
    done.mock.calls[0]![1]();
    expect(rows.map(value)).toEqual([undefined, "Benimki"]);
  });

  it("beklerken kullanıcının yazdığı ezilmez; durdurulur", async () => {
    const kit = build({ text: "App", hang: true });
    const { database, rows, done, filler, value } = table(kit);
    const filling = filler.fill(database, "en", rows);
    await vi.waitFor(() => expect(kit.bodies).toHaveLength(1));
    expect(filler.progress("en")).toEqual({ filled: 0, total: 2 });
    filler.stop("en");
    await filling;
    expect(filler.progress("en")).toBeUndefined();
    expect(rows.map(value)).toEqual([undefined, undefined]);
    expect(done).not.toHaveBeenCalled();
  });

  it("yanıt alanın türüne çevrilir, uymayan yazılmaz", () => {
    const options = [{ id: "a", name: "Acil", color: "red" }, { id: "b", name: "Bekliyor", color: "blue" }] as never;
    const of = (type: string, reply: string, old?: never) => answerTo({ id: "x", name: "X", type, ...(["select", "multi", "status"].includes(type) && { options }) }, reply, old);
    expect([of("number", "1250.5"), of("number", "1,250"), of("number", "-3."), of("number", "çok")]).toEqual([1250.5, 1250, -3, undefined]);
    expect([of("select", "acil."), of("status", "“Bekliyor”"), of("select", "Belki")]).toEqual(["a", "b", undefined]);
    expect([of("multi", "Bekliyor, acil, yok"), of("multi", "yok")]).toEqual([["b", "a"], undefined]);
    expect([of("check", "Yes."), of("check", "Hayır"), of("check", "Notlarda yok"), of("check", "-")]).toEqual([true, false, undefined, undefined]);
    expect([of("date", "2026-12-28"), of("date", "2026-02-31"), of("date", "yarın")]).toEqual([{ start: "2026-12-28" }, undefined, undefined]);
    expect(of("date", "2026-12-28", { start: "2026-12-01T10:00", repeat: { every: 1, unit: "week" }, remind: 10 } as never)).toEqual({ start: "2026-12-28", repeat: { every: 1, unit: "week" }, remind: 0 });
    expect([of("url", "Adres: https://example.com/a."), of("url", "javascript:alert(1)")]).toEqual(["https://example.com/a", undefined]);
    expect([canFill({ type: "files" }), canFill({ type: "select", options: [] }), canFill({ type: "select", options })]).toEqual([false, false, true]);
  });

  it("seçenekli sütun doldurulur ve geri alınır", async () => {
    const kit = build({ text: "Acil" }, { text: "Bilmem" });
    const { database, rows, done, filler, value } = table(kit);
    kit.commands.setFields(database, () => [{ id: "en", name: "Önem", type: "select", ai: "önemini seç", options: [{ id: "a", name: "Acil", color: "red" }] }]);
    await filler.fill(database, "en", filler.blanks(database, "en"));
    expect(kit.bodies[0]!.messages[0]!.content).toContain("spelled the same: Acil");
    // Küçük model kuralı en sonda da görmezse kendi sözünü yazıyor.
    expect(kit.bodies[0]!.messages.at(-1)!.content).toMatch(/spelled the same: Acil\. If none of them fits the item, reply with a single hyphen\. Do not make one up\.$/);
    expect(rows.map(value)).toEqual(["a", undefined]);
    done.mock.calls[0]![1]();
    expect(rows.map(value)).toEqual([undefined, undefined]);
  });

  it("bilinmeyen boş kalır", () => {
    expect(tidy(" - ")).toBe("");
    expect(tidy("“Kırmızı\n elma”")).toBe("Kırmızı elma");
  });
});

it("pencere açıkken bildirimin düğmesine basılabilir", () => {
  document.body.innerHTML = '<div class="toast-place"><div class="notice"><button>Aç</button></div></div>';
  const [notice, button] = [document.querySelector(".notice")!, document.querySelector("button")!];
  notice.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);
  button.getBoundingClientRect = () => new DOMRect(60, 5, 30, 30);
  const press = vi.fn();
  button.addEventListener("click", press);
  expect(pressNotice(200, 10)).toBe(false);
  expect(pressNotice(10, 10)).toBe(true);
  expect(press).not.toHaveBeenCalled();
  expect(pressNotice(70, 10)).toBe(true);
  expect(press).toHaveBeenCalledOnce();
});

it("sorular nasıl yazılırsa yazılsın kart olur", () => {
  const { tools } = build();
  const cards = (text: string) => cardsOf(blocksFrom(tools, tidyCards(text)), () => "").length;
  expect(cards("Spor nedir?\nTohum gibidir.\n\nNerede yaşar?\nGölgede.")).toBe(2);
  expect(cards("1. **Spor nedir?**\n- Tohum gibidir.\n2. Nerede yaşar?\n   - Gölgede.")).toBe(2);
  expect(tidyCards("# Sorular\nİşte sorular:\n\nSpor nedir?\n- Tohum")).toBe("Spor nedir?\n\n- Tohum");
});

it("eklentiler sorudan önce hazırlanır, durdurunca onların işi de kesilir", async () => {
  const { assistant, bodies } = build({ text: "Bekle", hang: true });
  const order: string[] = [];
  assistant.prepare = async () => void order.push(`hazır ${bodies.length}`);
  assistant.onStop = () => void order.push("dur");
  const sending = assistant.send("merhaba");
  await vi.waitFor(() => expect(bodies).toHaveLength(1));
  assistant.stop();
  await sending;
  expect(order).toEqual(["hazır 0", "dur"]);
});

describe("dakikalık ve günlük sınır", () => {
  const groq = (kit: ReturnType<typeof build>) => writeSettings(kit.space, { kind: "groq", size: "medium", models: { groq: "openai/gpt-oss-120b" } });

  it("Groq'a bir istek dakikalık sınırın altında kalır", async () => {
    const kit = build({ text: "Tamam." });
    groq(kit);
    const id = kit.page("Uzun", "kelime ".repeat(9000));
    await kit.assistant.send("Bu sayfayı özetle", { page: id });
    const sent = JSON.stringify(kit.bodies[0]);
    // Türkçede bir parça yaklaşık üç harf tutar; 8.000 parçadan yanıta da yer kalmalı.
    expect(sent.length).toBeLessThan(17_000);
    expect(sent).toContain('"reasoning_effort":"low"');
    expect(kit.bodies[0]!.tools!.map((tool) => tool.function.name)).not.toContain("draw_outline");
  });

  it("çizim ve tablo araçları sorudan ya da açık sayfadan anlaşılınca verilir", () => {
    const kit = build();
    groq(kit);
    const names = (asked: string, page?: string) => kit.assistant.toolsFor(kit.assistant.settings, asked, page).map(({ name }) => name);
    expect(names("Zihin haritası çiz")).toContain("draw_outline");
    expect(names("Merhaba")).not.toContain("read_database");
    const board = kit.commands.createPage({ kind: "board", title: "T" });
    expect(names("Merhaba", board)).toContain("draw_outline");
  });

  it("kısa beklemede kendiliğinden sürer, günlük hak saklanır", async () => {
    vi.useFakeTimers();
    try {
      const kit = build({ first: '{"allowance":{"limit":100,"left":40,"reset":3600}}', fail: { kind: "busy", wait: 12 } }, { text: "Buyur." });
      groq(kit);
      const sending = kit.assistant.send("Merhaba");
      await vi.advanceTimersByTimeAsync(5000);
      expect(kit.assistant.waiting).toBeGreaterThan(Date.now());
      await vi.advanceTimersByTimeAsync(9000);
      await sending;
      expect(kit.last().text).toBe("Buyur.");
      expect(kit.assistant.waiting).toBeUndefined();
      expect(kit.assistant.allowance).toMatchObject({ limit: 100, left: 40 });
      expect(readAllowance(kit.space, "groq", Date.now() + 3_700_000)!.left).toBe(100);
      expect(readAllowance(kit.space, "openai")).toBeUndefined();
      // Anahtar silinince o hizmetin halkası da gider.
      writeSettings(kit.space, { models: {} });
      expect(kit.assistant.allowance).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("beklerken durdurulabilir; uzun bekleme sorun olarak gösterilir", async () => {
    const kit = build({ fail: { kind: "busy", wait: 30 } }, { fail: { kind: "busy", wait: 600 } });
    groq(kit);
    const sending = kit.assistant.send("Merhaba");
    await vi.waitFor(() => expect(kit.assistant.waiting).toBeDefined());
    kit.assistant.stop();
    await sending;
    expect(kit.last().stopped).toBe(true);
    await kit.assistant.retry();
    expect(kit.last().problem).toBe("busy");
  });

  it("hak bitince soru bu bilgisayardaki modelle sürer", async () => {
    const kit = build({ fail: { kind: "used" } }, { text: "Buradayım." });
    groq(kit);
    await kit.assistant.send("Merhaba");
    expect(kit.last().problem).toBe("used");
    await kit.assistant.moveTo("local", true);
    expect(kit.last()).toMatchObject({ text: "Buradayım." });
    expect(kit.assistant.settings).toMatchObject({ kind: "local", models: { groq: "openai/gpt-oss-120b" } });
  });
});

it("yeni bağlanan hizmete uygun ve en yeni model seçilir", () => {
  const best = (kind: Parameters<typeof serviceOf>[0], ...names: string[]) => bestModel(serviceOf(kind)!, names);
  expect(best("groq", "whisper-large-v3", "openai/gpt-oss-20b", "openai/gpt-oss-120b")).toBe("openai/gpt-oss-120b");
  expect(best("google", "gemini-2.5-flash", "gemini-3.8-flash", "gemini-3.1-flash-lite", "gemini-3.8-flash-image")).toBe("gemini-3.8-flash");
  expect(best("anthropic", "claude-opus-5-6", "claude-sonnet-4-20250514", "claude-sonnet-5-6")).toBe("claude-sonnet-5-6");
  expect(best("xai", "grok-4.20-0309-reasoning", "grok-4.7", "grok-4.5")).toBe("grok-4.7");
  expect(best("groq", "whisper-large-v3")).toBeUndefined();
});
