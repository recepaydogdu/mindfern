// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import type { Json, Page } from "../src/store/types";
import { erase, type Mac, OLD, Program, put, setup, type Setup, type Trouble, wordsOf, written } from "./mac-sync";
import { Mac as Machine } from "./mac-sync";

/*
 * Rastgele yakınsama: iki Mac ve bir tarayıcı aynı alana rastgele yazar, siler, taşır; istekler kesilir, sunucu
 * hata verir, program aniden ölür. Sonunda üçü de aynı olmalı ve yazılan hiçbir şey sessizce yok olmamalıdır.
 *
 * Yazılan her sözcük tektir. Bir sözcük ya son hâldedir, ya bir geçmişte görülmüştür, ya da onu gören biri
 * bilerek silmiştir. Başka bir yolla eksilen sözcük nottan kaybolmuş demektir.
 *
 * `SEEDS=100-200 STEPS=400 npm run test:sync` ile çoğaltılır.
 */
const ready = process.env.MINDFERN_SYNC !== undefined;
const [first, last] = (process.env.SEEDS ?? "1-12").split("-").map(Number) as [number, number];
const STEPS = Number(process.env.STEPS ?? 120);

function dice(seed: number) {
  let state = (seed * 0x9e3779b1) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(all: T[]): T | undefined => all[Math.floor(next() * all.length)] };
}

/** Yazılan sözcüklerin hesabı. */
class Ledger {
  private count = 0;
  readonly made = new Map<string, string>();
  /** Göreni tarafından silinen ya da geçmişte görülen sözcükler. */
  readonly settled = new Set<string>();
  make(what: string) {
    const word = `${what}${++this.count}`;
    this.made.set(word, what);
    return word;
  }
  settle(words: Iterable<string>) {
    for (const word of words) this.settled.add(word);
  }
  /** Bir yazının içindeki bütün sözcükler. */
  settleIn(text: string) {
    this.settle(text.match(/[a-z]+\d+/g) ?? []);
  }
  missing(state: string) {
    const here = new Set(state.match(/[a-z]+\d+/g) ?? []);
    return [...this.made.keys()].filter((word) => !here.has(word) && !this.settled.has(word));
  }
}

let all: Setup | undefined;
let helper: Program | undefined;
afterEach(async () => {
  await helper?.close();
  await all?.close();
  all = helper = undefined;
});

interface View {
  content: Json;
  base: number;
  born: string;
  title: string;
}

async function play(seed: number) {
  const { chance, below, pick } = dice(seed);
  const ledger = new Ledger();
  all = await setup("bir", "iki");
  helper = new Program(all.road);
  const { web, road, program } = all;
  const macs = all.macs as [Mac, Mac];
  let space = `r-${crypto.randomUUID()}`.slice(0, 40);
  const log: string[] = [];
  const note = (line: string) => void log.push(line);
  // `TRACE=deger32`: kaybolan sözcüğün her adımda nerede durduğunu kayda yazar.
  const trace = async () => {
    const word = process.env.TRACE;
    if (!word) return;
    const has = (value: unknown) => (new RegExp(`${word}\\b`).test(JSON.stringify(value)) ? "+" : "-");
    note(`    ${word}: sunucu ${has(await web.state())} ekran ${has(shown())} ${(await Promise.all(macs.map(async (mac) => `${mac.name} ${has(await mac.state())}`))).join(" ")}`);
  };
  // Ağ beklenirken yazmak için aynı dosyaları açan ikinci program.
  const twins = new Map<Mac, Mac>();
  for (const mac of macs) {
    const twin = new Machine(helper, mac.name, mac.owner);
    twins.set(mac, twin);
  }
  const wake = async () => {
    for (const mac of macs) {
      await mac.open();
      await helper!.ask({ do: "open", mac: mac.name, dir: mac.dir });
    }
  };
  await helper.ask({ do: "open", mac: "bir", dir: macs[0].dir });

  await macs[0].apply(put("p0", { title: ledger.make("baslik"), position: "a0" }), { op: "content", id: "p0", content: written(ledger.make("yazi")), text: "yazi1", links: [], tasks: [] });
  await macs[0].bind(space);
  expect((await macs[0].sync()).end).toBe("done");
  await web.open(space);
  await macs[1].bind(space, true);
  expect((await macs[1].sync()).end).toBe("done");
  await wake();
  const views = new Map<Mac, Map<string, View>>(macs.map((mac) => [mac, new Map()]));

  const rewind = new Map<string, { was: string; now: string }>();
  /** Bütün geçmişlere bakar: oraya giren yazı kaybolmuş sayılmaz. */
  const look = async () => {
    for (const mac of macs) ledger.settleIn(JSON.stringify(await mac.sql("SELECT title, content FROM versions")));
    for (const { id } of await web.post<{ id: string }[]>("open").then((open) => (open as unknown as { pages: { id: string }[] }).pages)) ledger.settleIn(JSON.stringify(await web.post("versions", { id })));
  };

  /** Editör, gördüğü hâlin üstüne yazar. */
  async function type(owner: Mac, through: Mac, id: string, view: View) {
    // Sayfa silinip geri gelmişse yazısı inmeden üstüne yazılamaz; editör de yazdığını elinde tutar.
    if (await through.seen(id).then(() => false, () => true)) return void views.get(owner)!.delete(id);
    const old = wordsOf(view.content);
    const words = old.filter(() => !chance(0.2));
    ledger.settle(old.filter((word) => !words.includes(word)));
    const word = ledger.make("yazi");
    words.splice(below(words.length + 1), 0, word);
    note(`${owner.name}: yazar ${id} ${word} (gördüğü ${view.base}: ${old})`);
    const content = written(...words);
    await through.apply({ op: "content", id, content, text: words.join("\n"), links: chance(0.3) ? ["p0"] : [], tasks: chance(0.3) ? [{ block: "b0", text: word, done: chance(0.5) }] : [], base: view.base, born: view.born });
    const { base, born } = await through.base(id);
    views.get(owner)!.set(id, { ...view, content, ...(base ? { base, born } : {}) });
  }

  /** Mac'in arayüzünde ya da bir araçta bir iş. */
  async function act(owner: Mac, through: Mac = owner) {
    const held = views.get(owner)!;
    const pages = await through.sql<[string, string, string | null, number | null, string | null][]>("SELECT id, title, parent, trashed_at, props FROM pages");
    const page = pick(pages);
    const roll = below(100);
    const say = (what: string) => note(`${owner.name}: ${what}`);
    if (!page || roll < 14) {
      const id = `p${ledger.make("sayfa").slice(5)}`;
      ledger.settle([`sayfa${id.slice(1)}`]);
      const [title, word] = [ledger.make("baslik"), ledger.make("yazi")];
      say(`yeni ${id} ${title} ${word}`);
      return through.apply(put(id, { title, position: "a1", parent: chance(0.5) ? (page?.[0] ?? null) : null }), { op: "content", id, content: written(word), text: word, links: [], tasks: [] });
    }
    const [id, title, , trashed, props] = page;
    const read = async (): Promise<View | undefined> => through.seen(id).then(([content, base, born]) => ({ content, base, born, title }), () => undefined);
    if (roll < 24) {
      // Editör sayfayı açar; yazması sonraya kalabilir.
      const view = await read();
      if (view) held.set(id, view);
      return;
    }
    if (roll < 50) {
      const view = (chance(0.6) && held.get(id)) || (await read());
      if (!view) return;
      return type(owner, through, id, view);
    }
    if (roll < 58) {
      const back = chance(0.3) ? rewind.get(`${owner.name} ${id}`) : undefined;
      if (back && back.now === title) {
        // Kişi vazgeçip eski adı geri yazar; o ad başka yerde çoktan değişmiş olabilir.
        ledger.settleIn(title);
        say(`addan vazgeçer ${id} ${title} > ${back.was}`);
        return through.apply({ ...put(id, { title: back.was }), was: { title } });
      }
      const word = ledger.make("baslik");
      rewind.set(`${owner.name} ${id}`, { was: title, now: word });
      const seen = held.get(id)?.title ?? title;
      ledger.settleIn(seen);
      say(`ad ${id} ${seen} > ${word}`);
      await through.apply({ ...put(id, { title: word }), was: { title: seen } });
      if (held.has(id)) held.get(id)!.title = word;
      return;
    }
    if (roll < 66) {
      const old = JSON.parse(props ?? "{}") as Record<string, string>;
      const name = pick(["x", "y", "z"])!;
      const word = ledger.make("deger");
      if (old[name]) ledger.settleIn(old[name]);
      say(`değer ${id} ${name} ${old[name]} > ${word}`);
      return through.apply({ ...put(id, { props: { ...old, [name]: word } }), was: { props: props === null ? null : old } });
    }
    if (roll < 74) {
      const up = new Map(pages.map(([id, , parent]) => [id, parent]));
      const to = pick(pages)![0];
      const seen = new Set<string>();
      for (let at: string | null | undefined = to; at && !seen.has(at); at = up.get(at)) seen.add(at);
      if (seen.has(id)) return;
      say(`taşır ${id} > ${to}`);
      return through.apply(put(id, { parent: chance(0.2) ? null : to, position: `a${below(9)}` }));
    }
    if (roll < 80) {
      say(`${trashed === null ? "çöpe" : "çöpten"} ${id}`);
      return through.apply(put(id, { trashed_at: trashed === null ? 5 : null }));
    }
    if (roll < 86) {
      const [[content] = [], notes] = [await through.sql<string[][]>(`SELECT content FROM contents WHERE page = '${id}'`).then((rows) => rows[0] ?? []), await through.sql(`SELECT text FROM comments WHERE page = '${id}'`)] as [string[], unknown];
      ledger.settleIn(`${title} ${props} ${content} ${JSON.stringify(notes)} ${JSON.stringify(await through.sql(`SELECT title, content FROM versions WHERE page = '${id}'`))}`);
      held.delete(id);
      say(`siler ${id}`);
      return through.apply(erase([id]));
    }
    const notes = await through.sql<string[][]>("SELECT id, page, text FROM comments");
    const old = pick(notes);
    if (roll < 92 || !old) {
      const word = ledger.make("not");
      say(`not ${id} ${word}`);
      return through.apply(put(word, { page: id, text: word, created_at: below(1000) }, "comments"));
    }
    ledger.settleIn(old[2]!);
    if (roll < 97) {
      const word = ledger.make("not");
      say(`not düzeltir ${old[0]} ${old[2]} > ${word}`);
      return through.apply(put(old[0]!, { text: word }, "comments"));
    }
    say(`not siler ${old[0]} ${old[2]}`);
    return through.apply(erase([old[0]!], "comments"));
  }

  /** Tarayıcının bellekteki bütün sayfaları; çöptekiler ve şablonlar da. */
  const shown = () => [...(web.notes as unknown as { pages: Map<string, Page> }).pages.values()];
  /** Tarayıcıda bir iş. */
  async function browse() {
    const notes = web.notes;
    const page = pick(shown());
    const roll = below(100);
    if (!page || roll < 15) {
      const word = ledger.make("yazi");
      const id = `w${word.slice(4)}`;
      const title = ledger.make("baslik");
      note(`web: yeni ${id} ${title} ${word}`);
      notes.putPages([{ id, set: { title, parent: page?.id ?? null } }]);
      notes.putContent(id, written(word));
      return web.sync();
    }
    const { id } = page;
    if (roll < 55) {
      const old = await web.words(id).catch(() => undefined);
      if (!old) return;
      const words = old.filter(() => !chance(0.2));
      ledger.settle(old.filter((word) => !words.includes(word)));
      const word = ledger.make("yazi");
      words.push(word);
      note(`web: yazar ${id} ${word} (gördüğü ${old})`);
      return web.write(id, words);
    }
    if (roll < 65) {
      const word = ledger.make("baslik");
      ledger.settleIn(page.title);
      note(`web: ad ${id} ${page.title} > ${word}`);
      return void notes.putPages([{ id, set: { title: word } }]);
    }
    if (roll < 75) {
      const old = (page.props ?? {}) as Record<string, string>;
      const name = pick(["x", "y", "z"])!;
      const word = ledger.make("deger");
      if (old[name]) ledger.settleIn(old[name]);
      note(`web: değer ${id} ${name} ${old[name]} > ${word}`);
      return void notes.putPages([{ id, set: { props: { ...old, [name]: word } } }]);
    }
    if (roll < 82) {
      note(`web: çöp ${id}`);
      return void notes.putPages([{ id, set: { trashed_at: page.trashed_at === null ? 6 : null } }]);
    }
    if (roll < 88) {
      const up = new Map(shown().map((page) => [page.id, page.parent]));
      const to = pick(shown())!.id;
      const seen = new Set<string>();
      for (let at: string | null | undefined = to; at && !seen.has(at); at = up.get(at)) seen.add(at);
      if (seen.has(id)) return;
      note(`web: taşır ${id} > ${to}`);
      return void notes.putPages([{ id, set: { parent: to } }]);
    }
    if (roll < 94) {
      const word = ledger.make("not");
      note(`web: not ${id} ${word}`);
      return web.outbox.add([put(word, { page: id, parent: null, anchor: null, text: word, created_at: 1, resolved_at: null }, "comments") as never]);
    }
    // Tarayıcı silerken gördüğünü söylemez; bu yüzden burada hep güncel hâli görerek siler.
    await web.sync();
    if (!web.notes.page(id)) return;
    const state = await web.state();
    ledger.settleIn(JSON.stringify([state.pages.find((page) => page.id === id), state.contents[id], state.comments.filter((note) => note.page === id), await web.post("versions", { id })]));
    note(`web: siler ${id}`);
    notes.erasePages([id]);
    await web.sync();
  }

  const ends: Record<string, number> = {};
  let deaths = 0;
  const reached = new Set<string>();
  async function pass(mac: Mac, calm = false) {
    let died: Promise<void> | undefined;
    // Bazı turlarda günlük hak ya da not yeri doludur: web'den gelen alınır, buradakiler gidemez.
    const [stop, mood] = OLD || calm ? [100, 100] : [below(100), below(100)];
    road.trouble = (work, body) => {
      const said = trouble(work, body);
      if (work === "apply" && (said === undefined || said === "answer" || typeof said === "function")) reached.add((body.batches as { id: string }[])[0]!.id);
      return said;
    };
    const trouble = (work: string, body: Record<string, unknown>): Trouble => {
      note(`  istek ${mac.name} ${work}`);
      if (calm) return undefined;
      if (work === "apply" && stop < 12) return note("  günlük hak dolu"), { status: 429, body: '{"kind":"dayLimit"}', headers: { "retry-after": "1" } };
      if (work === "apply" && stop < 24) {
        const [{ id, ops }] = body.batches as [{ id: string; ops: { op: string }[] }];
        // Sunucu, yazdığı kaydı yeniden gelince tanır; ona "sığmadı" demez.
        if (!reached.has(id) && ops.some(({ op }) => op !== "erase")) return note("  yer dolu"), { status: 200, body: JSON.stringify({ rev: body.since, results: [{ id, problem: { kind: "notesFull", message: "" } }] }) };
      }
      const roll = below(100);
      if (roll < 8) return note("  gitmedi"), "request";
      if (roll < 18) return note("  yanıt kayboldu"), "answer";
      if (roll < 22) return { status: pick([500, 503, 429, 409])!, body: "{}" };
      if (roll < 26) return async () => {
        note("  program öldü");
        await (died = program.kill());
      };
      if (roll < 46) return async () => void (await act(mac, twins.get(mac)));
      if (roll < 56) return async () => {
        await browse();
        await web.sync();
      };
      return undefined;
    };
    const done = await mac.pass({ mood: mood < 10 ? "careful" : mood < 20 ? "erasing" : "free" }).catch((error: unknown) => {
      if (!died) throw error;
      return undefined;
    });
    road.trouble = () => undefined;
    if (died) {
      await died;
      deaths++;
      program.start();
      for (const mac of macs) await mac.open();
      return;
    }
    note(`  bitti ${mac.name} ${done!.end} ${JSON.stringify(done!.news)}`);
    const end = done!.end.split(":").slice(0, 2).join(":");
    ends[end] = (ends[end] ?? 0) + 1;
    expect(["done", "more", "failed:offline", "failed:busy", "failed:dayLimit", "held:dayLimit", "held:notesFull"]).toContain(done!.end);
    return done!.end;
  }

  /** Herkes susar; birkaç turda eşitlenmelidir. */
  async function calm(rounds: number) {
    for (let round = 0; round < rounds; round++) {
      await web.sync();
      for (const mac of macs) {
        let end: string | undefined;
        for (let tries = 0; end !== "done"; tries++) {
          expect(tries).toBeLessThan(10);
          end = await pass(mac, true);
        }
      }
      await look();
    }
    await web.sync();
  }
  /** Uygulama açıkken bütün Mac'ler ayrılır ve yeni bir deftere bağlanır; numaralar baştan başlar. */
  async function rebind() {
    await calm(2);
    // Web'de yazılmış bir sayfa iki Mac'te açıktır.
    const open = pick(shown())!.id;
    const add = async () => {
      const words = [...(await web.words(open)), ledger.make("yazi")];
      note(`web: yazar ${open} ${words}`);
      await web.write(open, words);
      await calm(1);
    };
    await add();
    for (const mac of macs) {
      const [content, base, born] = await mac.seen(open);
      views.get(mac)!.set(open, { content, base, born, title: web.notes.page(open)!.title });
    }
    space = `r-${crypto.randomUUID()}`.slice(0, 40);
    note(`yeni defter ${space}`);
    for (const mac of macs) {
      await mac.unlink();
      // Açık editörler güncel yazıyı görür ama numaraları eski defterdendir.
      for (const [id, view] of views.get(mac)!) {
        const content = await mac.seen(id).then(([content]) => content, () => undefined);
        if (content === undefined) views.get(mac)!.delete(id);
        else view.content = content;
      }
    }
    await macs[0].bind(space);
    await pass(macs[0], true);
    await web.open(space);
    await macs[1].bind(space, true);
    await pass(macs[1], true);
    // Yeni defterde yazılan, daha yenilenmemiş editörün yazdığının altında kaybolmamalıdır.
    // Tek yazmada önceki hâl geçmişe zaten girer; ikincisi yalnız çakışma korumasıyla girer.
    await add();
    await add();
    const mac = pick(macs)!;
    await type(mac, mac, open, views.get(mac)!.get(open)!);
  }
  /** Tarayıcı kendi yazdığını siler: yanıtı kaybolmuş ve o arada Mac başka bir yere yazmış olabilir. */
  async function regret() {
    await web.sync();
    const [word, title, text] = [ledger.make("yazi"), ledger.make("baslik"), ledger.make("not")];
    ledger.settle([word, title, text]);
    const id = `k${word.slice(4)}`;
    const old = pick(shown())?.id;
    const own = chance(0.5) || !old;
    note(`web: pişman ${id} ${own ? "sayfa" : `not ${old}`}`);
    if (own) {
      web.notes.putPages([{ id, set: { title } }]);
      web.notes.putContent(id, written(word));
    }
    web.outbox.add([put(text, { page: own ? id : old, parent: null, anchor: null, text, created_at: 1, resolved_at: null }, "comments") as never]);
    await web.notes.saver.flush();
    web.deaf = chance(0.7);
    await web.outbox.send();
    web.deaf = false;
    if (chance(0.5)) await pass(pick(macs)!, true);
    if (own) {
      web.notes.putPages([{ id, set: { trashed_at: 5 } }]);
      web.notes.erasePages([id]);
    } else web.outbox.add([erase([text], "comments") as never]);
    await web.sync();
    const state = await web.state();
    expect([state.pages.some((page) => page.id === id), state.comments.some((note) => note.id === text)], `pişman ${id}`).toEqual([false, false]);
  }

  try {
    const fresh = [Math.floor(STEPS * 0.3), Math.floor(STEPS * 0.7)];
    for (let step = 0; step < STEPS; step++) {
      if (fresh.includes(step)) await rebind();
      const roll = below(108);
      if (roll >= 104) await regret();
      else if (roll >= 100) {
        // Ayırıp aynı deftere dönmek; arada yazılan da gider.
        const mac = pick(macs)!;
        note(`${mac.name} ayrılır ve sürdürür`);
        await mac.unlink();
        await act(mac);
        await mac.resume();
      } else if (roll < 40) await act(pick(macs)!);
      else if (roll < 60) await browse();
      else if (roll < 72) await web.sync();
      else {
        await pass(pick(macs)!);
        await look();
      }
      await trace();
    }
    await calm(4);
    const state = await web.state();
    for (const mac of macs) {
      expect(await mac.state(), mac.name).toEqual(state);
      expect(await mac.stuck(), "takılan").toEqual([]);
      expect(await mac.sql("SELECT count(*) FROM cloud_contents WHERE wanted > 0")).toEqual([[0]]);
      expect(await mac.sql("SELECT p.id FROM pages p LEFT JOIN search s ON s.rowid = p.n WHERE s.rowid IS NULL"), "arama").toEqual([]);
    }
    // Tarayıcının bellekteki hâli de aynıdır.
    // Sunucunun almadığı bir taşıma ekranda yenilenene dek eski yerinde görünür; tarayıcı bunu "kaydedilemedi" diye söyler.
    const placed = web.outbox.state !== "rejected";
    const plain = (pages: Page[]) => pages.map(({ id, title, parent }) => [id, title, placed && parent]).toSorted();
    expect(plain(shown())).toEqual(plain(state.pages));
    // Ağaçta döngü yoktur.
    const up = new Map(state.pages.map(({ id, parent }) => [id, parent]));
    for (const id of up.keys()) {
      let depth = 0;
      for (let at: string | null | undefined = id; at; at = up.get(at)) expect(++depth, `döngü ${id}`).toBeLessThan(up.size + 2);
    }
    expect(ledger.missing(JSON.stringify(state)), "kaybolan sözcükler").toEqual([]);
    // Susunca hiçbir şey gidip gelmez.
    road.asked = [];
    for (const mac of macs) await mac.pass();
    expect(road.asked).toEqual(["changes", "changes"]);
    return { pages: state.pages.length, words: ledger.made.size, requests: road.bodies.length, deaths, ends };
  } catch (error) {
    if (process.env.LOG) (await import("node:fs")).writeFileSync(`${process.env.LOG}/${seed}.txt`, `${log.join("\n")}\n\n${String(error)}`);
    throw error;
  }
}

describe.skipIf(!ready)("rastgele işlemlerle yakınsama", () => {
  for (let seed = first; seed <= last; seed++)
    it(`tohum ${seed}`, { timeout: 120_000 }, async () => {
      const done = await play(seed);
      if (process.env.LOG) (await import("node:fs")).appendFileSync(`${process.env.LOG}/sayilar.txt`, `${seed} ${JSON.stringify(done)}\n`);
    });
});
