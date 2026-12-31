// @vitest-environment node
import "./dom";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/board/model";
import { clearStarters, type StarterClear } from "../src/samples/clear";
import { plantStarter, prepareStarter } from "../src/samples/plant";
import { hasStarters } from "../src/samples/starter";
import { putCells } from "../src/sheet/model";
import type { Page } from "../src/store/types";
import { readExam } from "../src/study/exam";
import { dice } from "./devices";
import { type Setup, setup } from "./mac-sync";
import { act, linked, macSide, type Side, type Tools, wordsIn } from "./starter-pair";
import { contentOf, line } from "./starter-space";
import { trySet } from "./starter-set";

/*
 * Başlangıç örneklerinin temizlenmesi ve geri alınması, bağlı alanda. `npm run test:sync` ile çalışır; `SEEDS=1-200` rastgele
 * denemeyi çoğaltır. `MINDFERN_SYNC_BINARY` ile 0.6.0'ın deposuna karşı da çalışır.
 */
const ready = process.env.MINDFERN_SYNC !== undefined;
const [first, last] = (process.env.SEEDS ?? "1-8").split("-").map(Number) as [number, number];
vi.stubGlobal("ClipboardEvent", class extends Event {});

let all: Setup | undefined;
afterEach(async () => {
  await all?.close();
  all = undefined;
});
const pair = async () => {
  const opened = await linked();
  all = opened.all;
  return opened;
};
const examOf = ({ space }: Side, page: string) => readExam(space.page(page))?.day;

describe.runIf(ready)("temizlerken öbür cihaz değiştirmiş", () => {
  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("sınav gününü: başka alan %s, önce eşitlenmiş %s", async (other, synced) => {
    const { one, two, id, settle, mac, web } = await pair();
    const lesson = id("lesson");
    if (other) {
      one.space.putPages([{ id: lesson, set: { props: { ...(one.space.page(lesson)!.props as object), x: 1 } } }]);
      await settle();
    }
    two.tools.commands.setExam(lesson, "2026-12-31", "2099-01-02");
    await two.pass();
    if (synced) await one.pass();
    await clearStarters(one.tools);
    await settle();
    expect([examOf(one, lesson), examOf(two, lesson)]).toEqual(["2099-01-02", "2099-01-02"]);
    expect(await mac.state()).toEqual(await web.state());
  });

  it("sayfanın görünümünü", async () => {
    const { one, two, id, settle, mac, web } = await pair();
    two.tools.commands.setStyle(id("lesson"), { wide: true, paper: "night" });
    await two.pass();
    await clearStarters(one.tools);
    await settle();
    for (const { space } of [one, two]) expect(space.page(id("lesson"))!.style).toMatchObject({ wide: true, paper: "night" });
    expect(await mac.state()).toEqual(await web.state());
  });

  it("hiçbir şeyi: boş kalan alan iki yanda da `{}` olur, yeni açılan sekme de öyle okur", async () => {
    const { one, two, tab, id, settle, mac, web } = await pair();
    await clearStarters(one.tools);
    await settle();
    const three = await tab();
    for (const { space } of [one, two, three]) expect(space.page(id("lesson"))).toMatchObject({ props: {}, style: {} });
    expect(await mac.state()).toEqual(await web.state());
    // Sonradan konan sınav ve görünüm `{}`nin üstüne yazılır, öbür yana geçer.
    two.tools.commands.setExam(id("lesson"), "2026-12-31", "2099-03-04");
    two.tools.commands.setStyle(id("lesson"), { small: true });
    await settle();
    expect(examOf(one, id("lesson"))).toBe("2099-03-04");
    expect(one.space.page(id("lesson"))!.style).toMatchObject({ small: true });
  });

  it.each([
    ["mac", false],
    ["mac", true],
    ["web", false],
    ["web", true],
  ] as const)("yazıyı, tabloyu, tahtayı, adı, notu: %s temizler, geri alma %s", { timeout: 60_000 }, async (who, undo) => {
    const { one, two, id, settle, history, mac, web } = await pair();
    const [clearer, writer] = who === "mac" ? [one, two] : [two, one];
    const { tools } = writer;
    for (const [name, word] of [["lesson", "soz1x"], ["talk", "soz2x"]] as const) {
      const editor = await tools.documents.open(id(name));
      editor.insertBlocks([{ type: "paragraph", content: word }], editor.document[0]!, "after");
    }
    (await tools.books.get(id("sheet"))).edit((sheet) => putCells(sheet, [[{ row: 1, col: 2 }, { v: "soz3x" }]]));
    const board = await tools.boards.get(id("board"));
    board.change([...board.items, { id: "ok", type: "arrow", from: { item: "one" }, to: { x: 5, y: 5 }, text: "soz4x" } as Item]);
    tools.commands.renamePage(id("book"), "soz5x");
    tools.notes.add(id("meeting"), "soz6x");
    await writer.space.saver.flush();
    if (who === "mac") await two.pass();
    const done = await clearStarters(clearer.tools);
    await settle();
    if (undo) await done.undo();
    await settle();
    const state = await web.state();
    const kept = async (name: string) => JSON.stringify([state.pages.find((page) => page.id === id(name)), state.contents[id(name)], state.comments]) + (await history(id(name)));
    for (const [name, word] of [["lesson", "soz1x"], ["talk", "soz2x"], ["sheet", "soz3x"], ["board", "soz4x"], ["book", "soz5x"], ["meeting", "soz6x"]] as const) expect(await kept(name)).toContain(word);
    expect(await mac.state()).toEqual(state);
  });
});

describe.runIf(ready)("dokunulmamış örnek", () => {
  /** Kişinin dokunduğu örnekler: düzenlenme anı oluşturulduğu an değildir. */
  const TOUCHED = "SELECT id FROM pages WHERE json_extract(style, '$.starter.id') = id AND edited_at <> created_at ORDER BY id";
  const touchedOn = async (web: Setup["web"]) => (await web.post<{ pages: Page[] }>("open")).pages.filter(({ created_at, edited_at }) => created_at !== edited_at).map((page) => page.id).sort();
  it("eşitlenince iki yanda da öyle kalır; yazılan örnek iki yanda da yazılmış olur", async () => {
    const { one, two, id, settle, mac, web } = await pair();
    const touched = async () => [(await mac.sql<string[][]>(TOUCHED)).flat(), await touchedOn(web)];
    await settle();
    expect(await touched()).toEqual([[], []]);
    const editor = await one.tools.documents.open(id("lesson"));
    editor.insertBlocks([{ type: "paragraph", content: "soz1x" }], editor.document[0]!, "after");
    await settle();
    two.tools.commands.renamePage(id("book"), "soz2x");
    await settle();
    const both = [id("lesson"), id("book")].sort();
    expect(await touched()).toEqual([both, both]);
  });
  it("yazısı web'e gitmeden yazılırsa da yazılmış olur", async () => {
    const all_ = await setup("bir");
    all = all_;
    const mac = all_.macs[0]!;
    const one = await macSide(mac);
    const set = trySet();
    const prepared = await prepareStarter(set);
    plantStarter(one.space, prepared);
    await one.space.saver.flush();
    const lesson = prepared.ids.get(set.at.lesson!)!;
    const editor = await one.tools.documents.open(lesson);
    editor.insertBlocks([{ type: "paragraph", content: "soz1x" }], editor.document[0]!, "after");
    await one.space.saver.flush();
    const space = `d-${crypto.randomUUID()}`.slice(0, 40);
    await mac.bind(space);
    await one.pass();
    await all_.web.open(space);
    expect(await touchedOn(all_.web)).toEqual([lesson]);
  });
});

describe.runIf(ready)("Mac'in deposu", () => {
  it("her yazmanın öncesinde ve sonrasında program ölür: yeniden açınca her söz durur", { timeout: 600_000 }, async () => {
    const bad: string[] = [];
    let deaths = 0;
    for (const undo of [false, true])
      for (const when of ["önce", "sonra"])
        for (let nth = 1; nth <= 6; nth++) {
          all = await setup("bir");
          const mac = all.macs[0]!;
          const one = await macSide(mac);
          const set = trySet();
          const prepared = await prepareStarter(set);
          plantStarter(one.space, prepared);
          const id = (name: string) => prepared.ids.get(set.at[name]!)!;
          const append = async (page: string, word: string) =>
            one.space.putContent(page, contentOf(...((await one.space.content(page)) as { blocks?: [] } | null)?.blocks ?? [], line(`y-${word}`, word)));
          await append(id("lesson"), "soz1x");
          await append(id("talk"), "soz2x");
          one.tools.notes.add(id("book"), "soz3x");
          (await one.tools.books.get(id("sheet"))).edit((sheet) => putCells(sheet, [[{ row: 1, col: 2 }, { v: "soz4x" }]]));
          await one.space.saver.flush();
          const want = ["soz1x", "soz2x", "soz3x", "soz4x"];
          let done: StarterClear | undefined;
          if (undo) {
            done = await clearStarters(one.tools);
            await append(id("lesson"), "soz5x");
            await one.space.saver.flush();
            want.push("soz5x");
          }
          const base = one.count();
          let died = false;
          one.hook.apply = async (count, now) => {
            if (count !== base + nth || now !== when) return;
            died = true;
            await mac.program.kill();
            throw { kind: "other", message: "öldü" };
          };
          const work = (done ? done.undo() : clearStarters(one.tools)).then(() => one.space.saver.flush());
          await Promise.race([work.catch(() => {}), new Promise((end) => setTimeout(end, 1500))]);
          one.hook.apply = () => new Promise(() => {});
          if (died) {
            deaths++;
            mac.program.start();
            await mac.open();
            const two = await macSide(mac);
            for (const step of ["açınca", "yeniden temizleyince"]) {
              const now = new Set(await shown(two.tools));
              if (want.some((word) => !now.has(word))) bad.push(`${undo} ${when} ${nth} ${step}`);
              await clearStarters(two.tools);
            }
            if (hasStarters(two.space)) bad.push(`${undo} ${when} ${nth}: örnek kaldı`);
          }
          await all.close();
          all = undefined;
        }
    expect(bad).toEqual([]);
    expect(deaths).toBeGreaterThan(3);
  });
});
async function shown({ space, notes }: Tools) {
  const live = space.livePages();
  const contents = await space.contentsOf(live.map(({ id }) => id));
  await Promise.all(live.map(({ id }) => notes.open(id)));
  return [...live.flatMap((page: Page) => [...wordsIn(page), ...wordsIn(notes.threads(page.id))]), ...[...contents.values()].flatMap(wordsIn)];
}

it.runIf(ready)("rastgele: Mac ve iki sekme yazar, temizler, geri alır; istekler kesilir, hiçbir sözcük kaybolmaz", { timeout: 1_200_000 }, async () => {
  const bad: string[] = [];
  const seen = { cleared: 0, undone: 0, whole: 0, failed: 0, words: 0, inHistory: 0 };
  for (let seed = first; seed <= last; seed++) {
    const { one, two, tab, mac, web } = await pair();
    const sides = [one, two, await tab()];
    const roll = dice(seed + 500);
    let count = 0;
    const word = () => `soz${++count}x`;
    const gone = new Set<string>();
    const undo = new Map<Side, StarterClear>();
    const log: string[] = [];
    all!.road.trouble = () => (roll.chance(0.08) ? (roll.chance(0.5) ? "request" : "answer") : undefined);
    for (let step = 0; step < 40; step++) {
      const side = roll.pick(sides)!;
      const what = roll.below(20);
      try {
        if (what < 11) {
          await act(side.tools, roll, word, gone);
          log.push(`${sides.indexOf(side)} yazar ${count}`);
          if (roll.chance(0.5)) await side.space.saver.flush();
        } else if (what < 16) {
          log.push(`${sides.indexOf(side)} eşitler`);
          await side.pass();
        } else if (what < 18) {
          const work = clearStarters(roll.chance(0.5) ? side.tools : { ...side.tools, settle: side.pass });
          work.catch(() => {});
          if (roll.chance(0.4)) await act(roll.pick(sides)!.tools, roll, word, gone);
          undo.set(side, await work);
          seen.cleared++;
          log.push(`${sides.indexOf(side)} temizler`);
        } else if (undo.has(side)) {
          if (await undo.get(side)!.undo()) seen.whole++;
          undo.delete(side);
          seen.undone++;
          log.push(`${sides.indexOf(side)} geri alır`);
        }
      } catch (error) {
        seen.failed++;
        log.push(`${sides.indexOf(side)} hata ${(error as Error).message}`);
      }
    }
    all!.road.trouble = () => undefined;
    for (let i = 0; i < 5; i++) for (const side of sides) await side.space.saver.flush(), await side.pass();
    const state = await web.state();
    const here = new Set(wordsIn(state));
    const old = new Set(wordsIn([await mac.sql("SELECT title, content FROM versions"), await Promise.all(state.pages.map(({ id }) => web.post("versions", { id })))]));
    for (let i = 1; i <= count; i++) {
      const each = `soz${i}x`;
      if (gone.has(each)) continue;
      seen.words++;
      if (here.has(each)) continue;
      if (old.has(each)) seen.inHistory++;
      else bad.push(`${seed}: ${each}${process.env.SHOW === String(seed) ? `\n${log.join("\n")}` : ""}`);
    }
    if (!isDeepStrictEqual(await mac.state(), state)) bad.push(`${seed}: Mac ile web ayrı`);
    await all!.close();
    all = undefined;
  }
  if (process.env.SHOW) console.log(seen);
  expect(bad.join("\n")).toBe("");
  expect(Math.min(seen.cleared, seen.undone)).toBeGreaterThan(0);
});
