// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Store } from "../server/src/store";
import { Notes } from "../src/notes/notes";
import { arrive } from "../src/store/arrive";
import { restoreParts, wholeBackup } from "../src/store/backup-parts";
import { Outbox, type Shelf } from "../src/store/outbox";
import { inOrder, limitOf, type Parcel, type Received } from "../src/store/sync";
import type { Json, Note, Op, Snapshot } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { Browser, cloud, type Cloud, type FakeSocket } from "./cloud";

/*
 * Yazılanların defteri: gerçek sunucunun bütününe (kapı, hesap, defter) üç tarayıcı ve dört sekme yazar. Her sözcük izlenir. Ağ
 * istekleri ve yanıtları geciktirir, yutar, 429 ve 503 verir; istek, tarayıcı ondan vazgeçtikten sonra da ulaşabilir. Tarayıcıda
 * saklamak da sürer: ansızın kapanan sekmenin yalnız saklanabilmiş yazısı sayılır. Bu, `web-random`dan ayrı yazılmış ikinci ölçüdür.
 *
 * `LEDGER=1-500 LEDGER_STEPS=200 vitest run tests/web-ledger` ile çoğaltılır; `LEDGER_SHOW=12` o tohumu anlatır.
 * `LEDGER_OLD=<klasör>`: üçüncü tarayıcı, oradaki eski sürümün gönderme sırasını kullanır.
 */
const [first, last] = (process.env.LEDGER ?? "1-12").split("-").map(Number) as [number, number];
const STEPS = Number(process.env.LEDGER_STEPS ?? 80);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const WAIT = 60 * SECOND;
const START = 1_800_000_000_000;

type Kit = { Outbox: typeof Outbox; Workspace: typeof Workspace; arrive: typeof arrive };
const here: Kit = { Outbox, Workspace, arrive };
async function kitOf(folder?: string): Promise<Kit> {
  if (!folder) return here;
  const from = (name: string) => import(/* @vite-ignore */ `${folder}/src/store/${name}.ts`);
  return { Outbox: (await from("outbox")).Outbox, Workspace: (await from("workspace")).Workspace, arrive: (await from("arrive")).arrive };
}

function dice(seed: number) {
  let state = (seed ^ 0x5bd1e995) >>> 0;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 2 ** 32;
  };
  for (let i = 0; i < 8; i++) next();
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(all: readonly T[]): T | undefined => all[Math.floor(next() * all.length)] };
}
type Dice = ReturnType<typeof dice>;
const WORD = /q\d+z/g;
const wordsIn = (value: unknown): string[] => JSON.stringify(value ?? null).match(WORD) ?? [];
const pageOf = (words: string[]): Json => ({ v: 1, blocks: words.map((word) => ({ id: `b${word.slice(1, -1)}`, type: "text", content: [{ text: word }] })) });

/** Gerçek işler (imza, özet) bitene kadar bekler; saat ilerlemez. */
const turn = () => new Promise<void>((done) => setImmediate(done));
let busy = 0;
async function calm() {
  for (let idle = 0; idle < 3; ) {
    await turn();
    idle = busy ? 0 : idle + 1;
  }
}
async function pass(ms: number) {
  const end = Date.now() + ms;
  for (;;) {
    await calm();
    const left = end - Date.now();
    if (left <= 0) return;
    await vi.advanceTimersByTimeAsync(Math.min(left, left > 10 * MINUTE ? 5 * MINUTE : left > MINUTE ? 10 * SECOND : 500));
  }
}
/** Sunucunun, tarayıcıların oturumuna verdiği adlar. */
const sessions = new Map<string, string>();
const tabNames = new Map<string, string>();
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

interface Net {
  online: boolean;
  /** Yanıtı yutar. */
  deaf: boolean;
  /** Her isteğin aksama olasılığı. */
  rough: number;
}
/** Bir tarayıcı: çerezi, saklama yeri ve cihazdaki kopyası sekmelerinde ortaktır. */
class Machine {
  readonly browser: Browser;
  readonly net: Net = { online: true, deaf: false, rough: 0 };
  readonly disk = new Map<string, Parcel>();
  readonly last = new Map<string, Parcel>();
  readonly gone = new Set<string>();
  copy: { base?: Snapshot & { rev: number }; contents: Map<string, { content: Json; rev: number }> } = { contents: new Map() };
  readonly tabs: Tab[] = [];
  constructor(
    readonly name: string,
    cloud: Cloud,
    readonly kit: Kit,
  ) {
    this.browser = new Browser(cloud);
  }
}
class Tab {
  alive = false;
  name = "";
  outbox!: Outbox;
  space!: Workspace;
  notes!: Notes;
  socket: FakeSocket | undefined;
  readonly open = new Set<string>();
  private count = 0;
  constructor(
    readonly machine: Machine,
    readonly label: string,
    readonly dice: Dice,
  ) {
    machine.tabs.push(this);
  }

  /** Ağ: her aksaklık isteğin ulaşıp ulaşmadığını da değiştirir. */
  private async ask<T>(name: string, work: string, body: object = {}): Promise<T> {
    const { net, browser } = this.machine;
    const { chance, below } = this.dice;
    if (this.name !== name) return new Promise(() => {});
    const offline = { kind: "offline", message: "ağ" };
    if (!net.online) throw offline;
    const rough = chance(net.rough) ? below(6) : -1;
    if (rough === 0) throw offline;
    if (rough === 1) throw offline; // 503: gövde okunamaz (`post`)
    if (rough === 2) throw { success: false }; // 429: bizim biçimimizde değil
    const text = JSON.stringify(body);
    const reach = async () => {
      busy++;
      try {
        const answer = await browser.post(work, JSON.parse(text) as object, { space: "ilk" });
        return { ok: answer.ok, said: (await answer.json()) as T };
      } finally {
        busy--;
      }
    };
    if (rough === 3) {
      // Tarayıcı vazgeçtikten sonra ulaşır.
      const late = WAIT + below(3) * 40 * SECOND;
      void sleep(late).then(reach);
      await sleep(WAIT);
      throw offline;
    }
    await sleep(20 + below(4) * 150);
    const { ok, said } = await reach();
    if (net.deaf || rough === 4) {
      if (rough === 4) await sleep(WAIT);
      throw offline;
    }
    await sleep(20 + below(4) * 150);
    if (this.name !== name) return new Promise(() => {});
    if (!ok) {
      const limit = limitOf(said);
      if (limit) this.outbox.rest(limit);
      throw said;
    }
    return said;
  }
  private shelf(name: string): Shelf {
    const { machine, dice } = this;
    const { disk, last, gone } = machine;
    const mine = () => this.name === name;
    return {
      put: async (parcels, old = []) => {
        const copies = structuredClone(parcels);
        await sleep(dice.below(3) * 10);
        // Sekme kapandıysa iş yarıda kalır.
        if (!mine()) return new Promise(() => {});
        for (const each of copies) disk.set(each.id, each);
        for (const id of old) disk.delete(id), last.delete(id), gone.delete(id);
      },
      putNow: (parcels, old = []) => {
        for (const each of structuredClone(parcels)) last.set(each.id, each);
        for (const id of old) gone.add(id);
        return true;
      },
      drop: (ids) => {
        for (const id of ids) last.delete(id);
        void sleep(5).then(() => ids.forEach((id) => disk.delete(id)));
      },
      left: async (all = false) => {
        await sleep(5);
        const found = new Map<string, Parcel>();
        for (const each of [...disk.values(), ...last.values()]) if (each.v >= (found.get(each.id)?.v ?? 0)) found.set(each.id, structuredClone(each));
        for (const id of gone) found.delete(id), disk.delete(id), last.delete(id);
        gone.clear();
        const alive = new Set(all ? [] : machine.tabs.map((each) => each.name));
        return [...found.values()].filter(({ tab }) => !alive.has(tab)).sort(inOrder);
      },
    };
  }
  async start(): Promise<boolean> {
    const { machine } = this;
    const { copy, kit } = machine;
    const name = (this.name = `${this.label}-${++this.count}-${this.dice.below(1e6)}`);
    tabNames.set(name, machine.name);
    const outbox = (this.outbox = new kit.Outbox(
      name,
      {
        send: (_, body) => this.ask<Received>(name, "apply", body),
        changes: (_, since) => this.ask(name, "changes", { since }),
        content: async (_, id) => {
          const found = await this.ask<{ content: Json; rev: number }>(name, "content", { id });
          this.keep(id, found);
          return found;
        },
      },
      this.shelf(name),
    ));
    outbox.onWritten = async (contents) => contents.forEach(({ id, content, rev }) => this.keep(id, { content, rev }));
    outbox.enter(machine.browser.who!);
    let found: (Snapshot & { rev: number }) | undefined;
    let away = false;
    try {
      await outbox.sweep().catch(() => {});
      found = await this.ask<Snapshot & { rev: number }>(name, "open");
    } catch {
      found = copy.base && { ...structuredClone(copy.base), space: "ilk" };
      away = true;
    }
    if (this.name !== name) return false;
    if (!found || (away && kit !== here)) return (this.name = ""), false;
    outbox.start(found);
    if (away) outbox.leaveLine?.(1);
    const snapshot = await outbox.adopt(found);
    if (this.name !== name) return false;
    outbox.onBase = () => {
      if (this.name !== name || kit !== here) return;
      const next = structuredClone(outbox.base());
      if ((copy.base?.rev ?? 0) <= next.rev) copy.base = next;
    };
    outbox.onBase();
    const space: Workspace = (this.space = new kit.Workspace(snapshot, {
      apply: async (ops: Op[]) => outbox.add(ops),
      content: async (id) => {
        const waiting = outbox.contentOf(id);
        if (waiting) return waiting.content;
        const kept = kit === here ? copy.contents.get(id) : undefined;
        const now = await this.ask<{ content: Json; rev: number }>(name, "content", { id }).then(
          (now) => (this.keep(id, now), now),
          (error) => kept ?? Promise.reject(error),
        );
        outbox.readContent(id, now.rev, now === kept);
        return structuredClone(now.content);
      },
    }));
    const notes = (this.notes = new Notes(space, async (page) => {
      await outbox.send();
      const found = await this.ask<Note[]>(name, "notes", { id: page });
      outbox.readNotes(found);
      return outbox.withWaiting(page, found);
    }));
    this.open.clear();
    outbox.follow({
      drain: () => space.saver.flush(),
      take: (news) => {
        if (this.name === name) void kit.arrive(news, { space, notes, opened: [{ isOpen: (id) => this.open.has(id), refresh: () => {} }], sync: outbox });
      },
      tell: () => {},
    });
    this.alive = true;
    return true;
  }
  private keep(id: string, { content, rev }: { content: Json; rev: number }) {
    const { contents } = this.machine.copy;
    if ((contents.get(id)?.rev ?? 0) <= rev) contents.set(id, structuredClone({ content, rev }));
  }
  /** Canlı bağlantıyı ağın hâline getirir. */
  async wire() {
    const { net, browser } = this.machine;
    if (!this.alive) return;
    if (!net.online) {
      this.socket?.close();
      this.socket = undefined;
      return this.outbox.leaveLine?.(Date.now());
    }
    if (this.socket) return;
    const { name, outbox } = this;
    busy++;
    const answer = await browser.fetch(`/api/live?space=ilk&tab=${name}&who=${browser.who}`, { headers: { origin: "https://app.ornek.test", upgrade: "websocket" } }).finally(() => busy--);
    const socket = answer.webSocket!;
    this.socket = socket;
    let begun = false;
    const hear = (news: Record<string, unknown>) =>
      void sleep(10 + this.dice.below(3) * 60).then(() => {
        if (this.name !== name || this.socket !== socket) return;
        if (!begun) (begun = true), outbox.wake(news.rev as number);
        else outbox.hear(news as never);
      });
    for (const news of socket.sent) hear(news);
    // Haberler sırayla gelir.
    let lane = Promise.resolve();
    socket.send = (text: string) => void (lane = lane.then(() => sleep(30)).then(() => hear(JSON.parse(text))));
  }
  /** Sekme kapanır. `sudden`: çöker; yalnız saklanabilmiş olan kalır. */
  async close(sudden: boolean) {
    if (!sudden) {
      await this.space.saver.flush();
      this.outbox.leave();
    }
    this.socket?.close();
    this.socket = undefined;
    this.alive = false;
    this.name = "";
  }
  shown = async (id: string) => wordsIn(await this.space.content(id));
}

async function play(seed: number) {
  const roll = dice(seed);
  const { chance, below, pick } = roll;
  const lines: string[] = [];
  const say = (line: string) => void lines.push(`${String((Date.now() - START) / 1000).padStart(7)} ${line}`);
  const erasedHere = new WeakMap<object, Set<string>>();
  const world = cloud();
  const old = await kitOf(process.env.LEDGER_OLD);
  const [phone, laptop, tablet] = [new Machine("telefon", world, here), new Machine("bilgisayar", world, here), new Machine("tablet", world, old)];
  const machines = [phone, laptop, tablet];
  for (const { browser } of machines) await browser.enter("a");
  const tabs = [new Tab(phone, "tel", roll), new Tab(laptop, "bir", roll), new Tab(laptop, "iki", roll), new Tab(tablet, "tab", roll)];
  const book = () => [...world.objects].find(([key]) => key.startsWith("Notebook"))![1].db;
  const problems: string[] = [];

  /** Yazılan her sözcük: yazan sekme ve kaybolmasının nedeni (görerek silen, üstüne yazan, saklanmadan çöken). */
  const words = new Map<string, { by: string; excused?: string }>();
  let count = 0;
  const word = (tab: Tab) => {
    const one = `q${++count}z`;
    words.set(one, { by: tab.name });
    return one;
  };
  const excuse = (list: Iterable<string>, why: string) => {
    for (const each of list) words.get(each)!.excused ??= why;
  };
  /** Yazısını tek sekmenin değiştirdiği sayfa: sonunda son yazdığı durmalı. */
  const single = new Map<string, { label: string; words: string[]; space?: object } | undefined>();
  const wrote = (tab: Tab, id: string, now: string[], upon: string[]) => {
    const before = single.has(id) ? single.get(id) : { label: tab.label, words: [] };
    // Yeniden açılan sekmenin önceki yazısını o sırada açık olan öbür sekme devralmış olabilir; ikisi ayrı ayrı yazar, ezilen geçmişe girer.
    const apart = before && before.space && before.space !== tab.space && String(before.words) !== String(upon);
    single.set(id, before?.label === tab.label && !apart ? { label: tab.label, words: now, space: tab.space } : undefined);
  };
  let restored = false;
  let backup: Json | undefined;

  for (const tab of tabs) {
    // Kurulurken saat ilerlemezse istek bitmez.
    const starting = tab.start();
    await pass(3 * SECOND);
    await starting;
    await tab.wire();
  }

  async function act(tab: Tab) {
    const { space, notes, machine } = tab;
    const live = space.livePages();
    const page = pick(live);
    const base = live.find(({ kind }) => kind === "database");
    const at = below(100);
    if (!page || at < 9) {
      const [id, title, text] = [`p${seed}-${++count}`, word(tab), word(tab)];
      say(`${tab.label} yeni ${id} ${title} ${text}`);
      space.putPages([{ id, set: { title, position: "a1", parent: chance(0.4) ? (page?.id ?? null) : null, kind: "page", created_at: Date.now() } }]);
      space.putContent(id, pageOf([text]));
      wrote(tab, id, [text], []);
    } else if (at < 13) {
      if (!base) space.putPages([{ id: `v${seed}-${++count}`, set: { title: word(tab), kind: "database", position: "a2", fields: [{ id: "f1", name: "Bir", type: "text" }, { id: "f2", name: "İki", type: "text" }] as unknown as Json } }]);
      else {
        const id = `s${seed}-${++count}`;
        const [title, one] = [word(tab), word(tab)];
        say(`${tab.label} satır ${id} ${title} ${one}`);
        space.putPages([{ id, set: { title, kind: "page", parent: base.id, position: "a1", props: { f1: one } } }]);
      }
    } else if (at < 28) {
      const row = pick(live.filter(({ parent }) => parent !== null && parent === base?.id));
      if (!row) return;
      const [field, one] = [chance(0.5) ? "f1" : "f2", word(tab)];
      const props = (row.props ?? {}) as Record<string, Json>;
      say(`${tab.label} değer ${row.id}.${field} ${props[field]} → ${one}`);
      excuse(wordsIn(props[field]), `üstüne yazdı ${one}`);
      space.putPages([{ id: row.id, set: { props: { ...props, [field]: one } } }]);
    } else if (at < 58) {
      const reading = tab.shown(page.id).catch(() => undefined);
      const before = await reading;
      if (!before || tab.space !== space || !tab.alive || !space.page(page.id)) return;
      // Yazmaya başlayınca sayfa ekrandadır; gelen yazılar ona işlenir.
      tab.open.add(page.id);
      await tab.shown(page.id);
      if (!space.page(page.id)) return;
      // Aynı anda okunan iki yazı birbirinin üstüne binmesin: insan ekrandakinin üstüne yazar.
      const now = wordsIn((space as unknown as { contents: Map<string, Json> }).contents.get(page.id));
      if (tab.space !== space || !tab.alive) return;
      const out = chance(0.2) ? pick(now) : undefined;
      const one = word(tab);
      say(`${tab.label} yazar ${page.id} ${one} üstüne ${now}${out ? ` silinen ${out}` : ""}`);
      if (out) excuse([out], `sildi ${tab.label}`);
      const next = [...now.filter((each) => each !== out), one];
      space.putContent(page.id, pageOf(next));
      wrote(tab, page.id, next, now);
    } else if (at < 64) {
      const title = word(tab);
      say(`${tab.label} ad ${page.id} ${page.title} → ${title}`);
      excuse(wordsIn(page.title), `üstüne yazdı ${title}`);
      space.putPages([{ id: page.id, set: { title } }]);
    } else if (at < 74) {
      if (!notes.isOpen(page.id)) return void notes.open(page.id).catch(() => {});
      const thread = pick(notes.threads(page.id));
      if (!thread || chance(0.6)) {
        const text = word(tab);
        const id = notes.add(page.id, text, { parent: thread && chance(0.4) ? thread.note.id : null });
        say(`${tab.label} not ${page.id} ${id.slice(0, 4)} ${text}`);
      } else if (chance(0.3)) notes.resolve(page.id, thread.note.id, thread.note.resolved_at === null);
      else {
        say(`${tab.label} not siler ${page.id} ${thread.note.text}`);
        const back = notes.remove(page.id, thread.note.id);
        const lost = [thread.note, ...thread.replies].flatMap(({ text }) => wordsIn(text));
        if (chance(0.4)) {
          await sleep(below(3) * 2000);
          if (tab.alive && tab.notes === notes) return say(`${tab.label} notu geri alır ${thread.note.text}`), back();
        }
        excuse(lost, `not silindi ${tab.label}`);
      }
    } else if (at < 79) {
      const parent = pick(live.filter(({ id }) => !space.isInside(id, page.id) && id !== base?.id))?.id ?? null;
      if (page.parent !== base?.id) space.putPages([{ id: page.id, set: { parent } }]);
    } else if (at < 85) {
      say(`${tab.label} çöpe ${page.id}`);
      space.putPages([{ id: page.id, set: { trashed_at: Date.now() } }]);
    } else if (at < 90) {
      const item = pick(space.trash());
      if (item) say(`${tab.label} çöpten ${item.page.id}`), space.putPages([{ id: item.page.id, set: { trashed_at: null } }]);
    } else if (at < 95) {
      const item = pick(space.trash());
      if (!item || tab.outbox.away) return;
      const { id } = item.page;
      const seen = await tab.shown(id).catch(() => undefined);
      if (!seen || tab.space !== space || !tab.alive || space.page(id)?.trashed_at == null) return;
      // Silen kişi ekrandakini gördü; geçmişteki sıradan sürümler de gider. Üstüne yazılıp ona hiç söylenmemiş hâl gitmemeli.
      const isTold = (device: string) => !device.startsWith("clash ") || (JSON.parse(device.slice(6)) as string[]).includes(sessions.get(machine.name) ?? "");
      const past = book().prepare("SELECT title, content, device FROM versions WHERE page = ?").all(id) as { title: string; content: string; device: string }[];
      // Aynı oturumun iki sekmesi aynı sayfayı ayrı ayrı kalıcı siliyorsa ezilen hâl birine söylenince oturuma söylenmiş sayılır.
      const twice = machine.tabs.some((each) => each !== tab && erasedHere.get(each.space ?? {})?.has(id));
      const told = past.filter(({ device }) => twice || isTold(device)).flatMap(({ title, content }) => wordsIn([title, content]));
      const threads = notes.threads(id).flatMap(({ note, replies }) => [note, ...replies]).flatMap(({ text }) => wordsIn(text));
      say(`${tab.label} kalıcı siler ${id} gördüğü ${seen} ${space.page(id)!.title}`);
      excuse([...wordsIn(space.page(id)), ...(await tab.shown(id)), ...told, ...threads], `kalıcı sildi ${tab.label}`);
      // Kenar notları açılmamışsa silen onları da siler; yalnız bildiği ana kadarkiler.
      excuse((book().prepare("SELECT text FROM comments WHERE page = ?").all(id) as { text: string }[]).flatMap(({ text }) => wordsIn(text)), "sayfasıyla");
      // Bu arada kendisinin aynı anda yazdığı da ekrandaydı.
      excuse(wordsIn((space as unknown as { contents: Map<string, Json> }).contents.get(id)), `kalıcı sildi ${tab.label}`);
      single.set(id, undefined);
      space.erasePages([id]);
      erasedHere.set(space, new Set([...(erasedHere.get(space) ?? []), id]));
    } else tab.open.delete(page.id);
  }

  /** İşi başlatır, saati ilerletir; iş sekme kapanınca hiç bitmeyebilir. */
  async function during(work: Promise<unknown>, ms: number) {
    let failed: unknown;
    void work.catch((error) => (failed = error));
    await pass(ms);
    if (failed && !(failed as { kind?: string }).kind && !("success" in (failed as object))) throw failed;
  }

  for (let step = 0; step < STEPS; step++) {
    const tab = pick(tabs)!;
    const { machine } = tab;
    const at = below(100);
    if (at < 62) await during(tab.alive ? act(tab) : tab.start().then(async (ok) => {
          if (!ok) return;
          say(`${tab.label} açıldı ${tab.outbox.away ? "internetsiz" : ""}`);
          await tab.wire();
        }), below(3) * 400);
    else if (at < 70) {
      machine.net.online = !machine.net.online;
      say(`${machine.name} ${machine.net.online ? "bağlandı" : "koptu"}`);
      if (chance(0.8)) for (const each of machine.tabs) await each.wire();
    } else if (at < 74) {
      machine.net.deaf = !machine.net.deaf;
      say(`${machine.name} yanıtlar ${machine.net.deaf ? "kaybolur" : "gelir"}`);
    } else if (at < 78) machine.net.rough = [0, 0.3, 0.7][below(3)]!;
    else if (at < 86 && tab.alive) {
      const sudden = chance(0.4);
      say(`${tab.label} ${sudden ? "çöker" : "kapanır"}`);
      const { name } = tab;
      const closing = tab.close(sudden);
      await calm();
      await vi.advanceTimersByTimeAsync(0);
      await closing;
      if (sudden) {
        // Yalnız bellekte kalmış olanın sorumlusu çökmedir.
        const safe = new Set([...wordsIn([...machine.disk.values()]), ...wordsIn([...machine.last.values()]), ...everywhere()]);
        for (const [each, { by }] of words) if (by === name && !safe.has(each)) excuse([each], "saklanmadan çöktü");
        for (const [id, one] of single) if (one?.label === tab.label) single.set(id, undefined);
      }
    } else if (at < 88) {
      const { browser } = pick(machines)!;
      if (!backup) backup = (await wholeBackup((after) => browser.post("backup", { parts: true, after }, { space: "ilk" }).then((answer) => answer.json() as never))) as unknown as Json;
      else if (chance(0.5)) {
        say("yedek geri yüklenir");
        restored = true;
        const done = await restoreParts(backup, async (part) => {
          const answer = await browser.post("restore", { backup: part }, { space: "ilk" });
          const said = await answer.json();
          if (!answer.ok) throw said;
          return said as never;
        });
        if (done.left) problems.push(`yedek yarım: ${JSON.stringify(done.left)}`);
      }
    } else await pass([100, 500, 2000, 5000, 20_000, MINUTE, 11 * MINUTE][below(7)]!);
    if (chance(0.05)) for (const [, object] of world.objects) if (object.alarm !== undefined && object.alarm <= Date.now()) await object.ring();
    await pass(below(3) * 200);
  }

  function everywhere() {
    const db = book();
    const rows = (sql: string) => db.prepare(sql).all();
    return new Set(wordsIn([rows("SELECT title, props FROM pages"), rows("SELECT content FROM contents"), rows("SELECT title, content FROM versions"), rows("SELECT text FROM comments")].map((each) => JSON.stringify(each))));
  }

  say("herkes bağlanır");
  for (const { net } of machines) Object.assign(net, { online: true, deaf: false, rough: 0 });
  for (let round = 0; round < 5; round++) {
    for (const tab of tabs) {
      if (!tab.alive) await during(tab.start(), 5 * SECOND);
      if (!round) tab.socket?.close(), (tab.socket = undefined);
      await tab.wire();
      await during(tab.space.saver.flush().then(() => tab.outbox.send()).then(() => tab.outbox.sweepLate()), 10 * SECOND);
    }
    await pass(2 * MINUTE);
  }

  const kept = everywhere();
  const lost = [...words].filter(([each, { excused }]) => !excused && !kept.has(each)).map(([each, { by }]) => `${each} (${by})`);
  if (lost.length) problems.push(`kaybolan: ${lost}`);
  const db = book();
  const pages = db.prepare("SELECT id, title, parent, props, trashed_at FROM pages").all() as { id: string; title: string; parent: string | null; props: string | null; trashed_at: number | null }[];
  const contentOf = (id: string) => wordsIn(JSON.parse((db.prepare("SELECT content FROM contents WHERE page = ?").get(id)?.content as string) ?? "null"));
  for (const { id } of pages) {
    const now = contentOf(id);
    if (new Set(now).size < now.length) problems.push(`${id}: aynı söz iki kez ${now}`);
    const one = single.get(id);
    if (one && !restored && String(one.words) !== String(now)) problems.push(`${id}: yalnız ${one.label} yazdı, son hâli ${one.words}, kayıtta ${now}`);
  }
  for (const tab of tabs) {
    const { machine, label, space, notes, outbox } = tab;
    if (machine.disk.size || machine.last.size) problems.push(`${label}: ${machine.disk.size}+${machine.last.size} kayıt bekliyor`);
    if (!["ok", "rejected"].includes(outbox.state)) problems.push(`${label}: durum ${outbox.state}`);
    const mine = new Map([...space.livePages(), ...space.trash().flatMap(({ page, inside }) => [page, ...inside])].map((page) => [page.id, page]));
    for (const page of pages) {
      const here = mine.get(page.id);
      mine.delete(page.id);
      if (!here || here.title !== page.title || here.parent !== page.parent || here.trashed_at !== page.trashed_at || String(wordsIn(here.props).sort()) !== String(wordsIn(JSON.parse(page.props ?? "null")).sort())) problems.push(`${label}: ${page.id} ekranda ${JSON.stringify([here?.title, here?.parent, here?.props, here?.trashed_at])}, kayıtta ${JSON.stringify([page.title, page.parent, page.props, page.trashed_at])}`);
      if (tab.open.has(page.id)) {
        let shown: string[] = [];
        await during(tab.shown(page.id).then((found) => (shown = found)), 2 * SECOND);
        if (contentOf(page.id).length && String(shown) !== String(contentOf(page.id))) problems.push(`${label}: ${page.id} ekranda ${shown}, kayıtta ${contentOf(page.id)}`);
      }
      // Sayfayı bu sekme kalıcı silip başkası geri getirdiyse eski kenar notu yeniden açana dek ekranda kalır; kayıt doğrudur.
      if (notes.isOpen(page.id) && !erasedHere.get(space)?.has(page.id)) {
        const shown = notes.threads(page.id).flatMap(({ note, replies }) => [note, ...replies]).map(({ text, resolved_at }) => `${text}${resolved_at === null ? "" : "+"}`).sort();
        const real = (db.prepare("SELECT c.text, c.resolved_at FROM comments c LEFT JOIN comments up ON up.id = c.parent WHERE c.page = ? AND (c.parent IS NULL OR up.id IS NOT NULL)").all(page.id) as { text: string; resolved_at: number | null }[]).map(({ text, resolved_at }) => `${text}${resolved_at === null ? "" : "+"}`).sort();
        if (String(shown) !== String(real)) problems.push(`${label}: ${page.id} notları ekranda ${shown}, kayıtta ${real}`);
      }
    }
    if (mine.size) problems.push(`${label}: fazladan ${[...mine.keys()]}`);
  }
  for (const tab of tabs) await tab.close(true);
  return { problems, lines, words: words.size };
}

/** Bir kayıt iki kez yazılırsa burada görünür. */
const times = new Map<string, number>();
const { writing, receive } = Store.prototype;
beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  Store.prototype.receive = function (this: Store, sent, tell, app, viewer) {
    const machine = tabNames.get(String((sent as { via?: string }).via ?? ""));
    if (machine && viewer) sessions.set(machine, viewer);
    return receive.call(this, sent, tell, app, viewer);
  };
  Store.prototype.writing = function (this: Store, work, batch, ...rest) {
    const done = writing.call(this, work, batch, ...rest);
    if (batch) times.set(batch.id, (times.get(batch.id) ?? 0) + 1);
    return done as never;
  };
});
afterEach(() => {
  Object.assign(Store.prototype, { writing, receive });
  vi.useRealTimers();
});
it("yazılan her söz bulunur, hiçbir kayıt iki kez yazılmaz, bütün sekmeler aynı hâle gelir", { timeout: 36_000_000 }, async () => {
  const bad: string[] = [];
  let all = 0;
  for (let seed = first; seed <= last; seed++) {
    vi.setSystemTime(START);
    for (const each of [times, sessions, tabNames]) each.clear();
    const { problems, lines, words } = await play(seed).catch((error) => ({ problems: [String((error as Error).stack ?? JSON.stringify(error))], lines: [], words: 0 }));
    all += words;
    const twice = [...times].filter(([, count]) => count > 1);
    if (twice.length) problems.push(`iki kez yazılan kayıt: ${twice.map(([id]) => id)}`);
    if (problems.length) bad.push(`${seed}: ${problems.slice(0, 5).join(" · ")}${process.env.LEDGER_SHOW === String(seed) ? `\n${lines.join("\n")}` : ""}`);
  }
  if (process.env.LEDGER) console.log(`${last - first + 1} tohum, ${all} söz, ${bad.length} sorun`);
  expect(bad.join("\n")).toBe("");
});
