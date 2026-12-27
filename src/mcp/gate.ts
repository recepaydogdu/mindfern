import { type Access, ASSISTANT, type Group, type Level, levelsOf, readAccess, writeAccess } from "./access";
import { check, ToolError } from "./schema";
import { leaveOut } from "./difference";
import { type About, type Change, nameOf, type Outcome, Stale, type Tool, type Tools } from "./tool";

/** Bağlı uygulamadan gelen istek. */
export interface Call {
  id: number;
  app: string;
  client: string;
  name: string;
  args: unknown;
}
export interface Answer {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}

/** Kullanıcının onayını bekleyen iş. */
export interface Asked {
  id: string;
  app: string;
  client: string;
  group: Group;
  about: About;
  /** Sürekli izin verilemez. */
  once?: true;
  /** Onaylanmıştı ama sayfa bu arada değiştiği için yeni farkla bir daha soruluyor. */
  again?: true;
}

/** Yapılmış iş. */
export interface Work {
  id: string;
  app: string;
  client: string;
  about: Omit<About, "change">;
  time: number;
  page?: string;
  undo?: Outcome["undo"];
  /** Geri alındı ya da arada başka değişiklik olduğu için alınamadı. */
  state?: "undone" | "stuck";
}

/** Bu kadar sonra "onay bekleniyor" denir; iş, onay verilince yine yapılır. */
const PATIENCE = 45_000;
/** Onaydan sonra sonucu sorulmayan iş bu kadar saklanır. */
const KEEP = 10 * 60_000;
const MOST_ASKED = 20;
const MOST_WORK = 200;

/** Karttaki yanıt. */
interface Decision {
  yes: boolean;
  /** Yalnız kartta gösterilen yazılır. Kartı görülmeden onaylanan işte yoktur; o, sayfanın şu anki hâliyle yapılır. */
  shown?: true;
  /** Kullanıcının istemediği satırlar. */
  without?: readonly string[];
}

interface Pending {
  asked: Asked;
  outcome: Promise<Answer>;
  decide: (decision: Decision) => void;
  /** Kartta gösterileni sayfanın şu anki hâliyle yeniden hazırlar. */
  look: () => Promise<About>;
  /** Sahibi vazgeçti; bir daha sorulmaz. */
  gone?: true;
}

const say = (text: string, isError = false): Answer => ({ content: [{ type: "text", text }], ...(isError && { isError }) });
const DECLINED = "The user declined this in Mindfern. Do not try it again unless they ask.";
const BUSY = "The page kept changing while this was being written, so nothing was changed. Read the page again and retry.";
const WAITING = "On hold: Mindfern is showing the user an approval card for this change, and nothing has been changed so far. Let them know the card is waiting in the Mindfern window. To learn what they decided, repeat this call later and leave every argument as it was; a changed argument counts as a new request.";

/** Bağlı uygulamaların isteklerini izinlere göre yapar, sorar ya da geri çevirir. */
/** İzinsiz alanın adı söylenmez. */
const CLOSED =
  "The workspace that is open in Mindfern right now does not allow connected apps, so you cannot see anything in it. Tell the user plainly: either open a workspace that allows access, or allow it for this one in Mindfern under Settings > Connected apps. You can only ever see the workspace that is open.";

export class Gate {
  version = 0;
  asked: readonly Asked[] = [];
  work: readonly Work[] = [];
  /** Yeni bir onay istendi. */
  onAsk: (asked: Asked) => void = () => {};
  /** Bir iş yapıldı. */
  onWork: (work: Work) => void = () => {};
  private readonly pending = new Map<string, Pending>();
  private readonly tools: ReadonlyMap<string, Tool>;
  private readonly listeners = new Set<() => void>();
  private readonly done = new WeakMap<Answer, Work>();
  /** Değiştiren işler sırayla yapılır; aynı sayfaya iki yazma birbirini ezmez. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(
    list: readonly Tool[],
    private readonly given: () => Tools,
  ) {
    this.tools = new Map(list.map((each) => [each.name, each]));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** Yanıtın arkasındaki iş; okuyan araçta yoktur. */
  workOf = (answer: Answer): Work | undefined => this.done.get(answer);

  /** Karttaki sayfa bağlantılarının adı. */
  titleOf = (page: string) => nameOf(this.given(), this.given().space.page(page));

  private access(): Access {
    return readAccess(this.given().space);
  }

  /** Uygulamayı listeye ekler ve en son ne zaman geldiğini yazar. */
  private meet({ app, client }: Call, access: Access) {
    const known = access.apps[app];
    const now = Date.now();
    if (known && known.name === client && now - (known.seen ?? 0) < 60_000) return;
    writeAccess(this.given().space, { ...access, apps: { ...access.apps, [app]: { levels: {}, ...known, name: client || known?.name || app, seen: now } } });
  }

  async handle(call: Call): Promise<Answer> {
    const access = this.access();
    if (call.app === ASSISTANT) return say("This name is reserved.", true);
    if (!access.on) return say(CLOSED, true);
    if (access.apps[call.app]?.cut) return say("The user disconnected this app from Mindfern. They can reconnect it in Settings > Connected apps.", true);
    this.meet(call, access);
    return this.serve(call, access, PATIENCE);
  }

  /** Kendi asistanımızın isteği: onayı süresiz bekler. `more` yalnız onun kullanabildiği araçlardır. */
  assist(call: Omit<Call, "app" | "id">, more: readonly Tool[] = []): Promise<Answer> {
    return this.serve({ ...call, app: ASSISTANT, id: 0 }, this.access(), undefined, more);
  }

  private async serve(call: Call, access: Access, patience?: number, more: readonly Tool[] = []): Promise<Answer> {
    const found = this.tools.get(call.name) ?? more.find(({ name }) => name === call.name);
    if (!found) return say(`Unknown tool: ${call.name}`, true);
    const group = (typeof call.args === "object" && call.args && found.groupFor?.(call.args as never, this.given())) || found.group;
    const level = found.own ?? levelsOf(access, call.app)[group];
    if (level === "off") return say(`The user has not allowed this kind of change ("${group}") in Mindfern. They can change it in Settings > Connected apps.`, true);
    const args = call.args ?? {};
    let about: About | undefined;
    try {
      check(args, found.input);
      // Var olmayan ya da kilitli bir sayfa için kullanıcıya boşuna sorulmaz.
      about = await found.about?.(args as never, this.given());
    } catch (error) {
      return this.failed(call.name, error);
    }
    if (level === "always" && !found.asks) return (await this.perform(found, args, call, about)) ?? say(BUSY, true);
    return this.ask(found, group, args, call, about ?? { title: call.name }, patience);
  }

  private ask(found: Tool, group: Group, args: unknown, call: Call, about: About, patience?: number): Promise<Answer> {
    // Onay beklerken aynı istek yeniden gelirse ikinci kart açılmaz; ilkinin sonucu verilir.
    const key = JSON.stringify([call.app, call.name, args]);
    let waiting = this.pending.get(key);
    if (!waiting) {
      if (this.asked.length >= MOST_ASKED) return Promise.resolve(say("Too many requests are already waiting for the user's approval in Mindfern.", true));
      const look = async () => (await found.about?.(args as never, this.given())) ?? about;
      const card = (about: About): Asked => ({ id: crypto.randomUUID(), app: call.app, client: call.client, group, about, ...(found.asks && { once: true }) });
      const made: Pending = { asked: card(about), outcome: Promise.resolve(say(DECLINED, true)), decide: () => {}, look };
      made.outcome = this.settle(made, found, args, call);
      waiting = made;
      this.pending.set(key, waiting);
    }
    const mine = waiting;
    return new Promise((resolve) => {
      let late = false;
      const timer =
        patience &&
        setTimeout(() => {
          late = true;
          resolve(say(WAITING));
        }, patience);
      void mine.outcome.then((answer) => {
        if (timer) clearTimeout(timer);
        const drop = () => void (this.pending.get(key) === mine && this.pending.delete(key));
        // Sonucu bekleyen kalmadıysa, aynı istek yeniden gelince verilmek üzere saklanır.
        if (late) setTimeout(drop, KEEP);
        else drop();
        resolve(answer);
      });
    });
  }

  /** Kartı gösterir ve yanıtına göre işi yapar. Sayfa kart açıkken değiştiyse yazmaz, yeni farkla bir daha sorar. */
  private async settle(waiting: Pending, found: Tool, args: unknown, call: Call): Promise<Answer> {
    for (;;) {
      const decided = new Promise<Decision>((resolve) => (waiting.decide = resolve));
      this.asked = waiting.asked.again ? [waiting.asked, ...this.asked] : [...this.asked, waiting.asked];
      this.notify();
      this.onAsk(waiting.asked);
      const { yes, shown, without = [] } = await decided;
      // Kart sıradayken tazelenmiş olabilir; onaylanan, en son gösterilendir.
      const { id, about } = waiting.asked;
      this.asked = this.asked.filter((each) => each.id !== id);
      this.notify();
      if (!yes) return say(DECLINED, true);
      const change = shown && about.change;
      const answer = await this.perform(found, args, call, about, change && without.length ? leaveOut(change, without, this.titleOf) : change);
      if (answer) return answer;
      if (waiting.gone) return say(DECLINED, true);
      try {
        waiting.asked = { ...waiting.asked, id: crypto.randomUUID(), about: await waiting.look(), again: true };
      } catch (error) {
        return this.failed(call.name, error);
      }
      if (waiting.gone) return say(DECLINED, true);
    }
  }

  /** Sayfa değişince sırada bekleyen kartların farkını yeniler. Kimlikleri de değişir: eski kartta basılan düğme yenisini onaylamaz. */
  private async refresh(page: string) {
    for (const waiting of [...this.pending.values()]) {
      const old = waiting.asked;
      if (old.about.change?.page !== page || !this.asked.includes(old)) continue;
      // Artık yapılamıyorsa kart durur; nedeni onaylanınca yapay zekâya söylenir.
      const about = await waiting.look().catch(() => undefined);
      if (!about || waiting.asked !== old || !this.asked.includes(old)) continue;
      waiting.asked = { ...old, id: crypto.randomUUID(), about };
      this.asked = this.asked.map((each) => (each === old ? waiting.asked : each));
      this.notify();
    }
  }

  /** Karttaki yanıt. `always` verilirse bu uygulama aynı tür işi bir daha sormaz; `without`, kartta istenmeyen satırlardır. */
  decide(id: string, yes: boolean, always = false, without: readonly string[] = []) {
    const waiting = [...this.pending.values()].find(({ asked }) => asked.id === id);
    if (!waiting) return;
    const { app, group } = waiting.asked;
    if (yes && always) this.setLevel(app, group, "always");
    waiting.decide({ yes, shown: true, without });
    if (!yes || !always) return;
    for (const { asked, decide } of this.pending.values()) if (asked.app === app && asked.group === group && !asked.once) decide({ yes: true });
  }

  /** Sahibi vazgeçince bekleyen onayları kapatır. */
  withdraw(app: string) {
    for (const waiting of [...this.pending.values()]) {
      if (waiting.asked.app !== app) continue;
      waiting.gone = true;
      waiting.decide({ yes: false });
    }
  }

  setLevel(app: string, group: Group, level: Level) {
    const access = this.access();
    const known = access.apps[app] ?? { name: app, levels: {} };
    writeAccess(this.given().space, { ...access, apps: { ...access.apps, [app]: { ...known, levels: { ...known.levels, [group]: level } } } });
  }

  /** İşi yapar. Sayfa arada değiştiği için yapılmadıysa yanıt yoktur. */
  private perform(found: Tool, args: unknown, call: Call, about: About | undefined, shown?: Change): Promise<Answer | undefined> {
    const run = async (): Promise<Answer | undefined> => {
      try {
        const { text, images = [], undo, page } = await found.run(args as never, this.given(), shown);
        const answer: Answer = { content: [{ type: "text", text }, ...images.map((image) => ({ type: "image" as const, ...image }))] };
        if (about && found.group !== "read") {
          const { change: _, ...brief } = about;
          const done: Work = { id: crypto.randomUUID(), app: call.app, client: call.client, about: brief, time: Date.now(), page, undo };
          this.work = [done, ...this.work].slice(0, MOST_WORK);
          this.done.set(answer, done);
          this.notify();
          this.onWork(done);
          if (page) void this.refresh(page);
        }
        return answer;
      } catch (error) {
        if (error instanceof Stale) return undefined;
        return this.failed(call.name, error);
      }
    };
    if (found.group === "read" || found.own) return run();
    const turn = this.line.then(run);
    this.line = turn;
    return turn;
  }

  private failed(name: string, error: unknown): Answer {
    if (!(error instanceof ToolError)) console.error(`${name} yapılamadı`, error);
    return say(error instanceof ToolError ? error.message : `Mindfern could not do this: ${error instanceof Error ? error.message : "unknown error"}`, true);
  }

  /** İşi geri alır. Arada başka değişiklik olduysa dokunmaz ve `false` döner. */
  async undo(id: string): Promise<boolean> {
    const work = this.work.find((each) => each.id === id);
    if (!work?.undo || work.state) return false;
    const turn = this.line.then(work.undo);
    this.line = turn.catch(() => {});
    const done = await turn.then(
      (answer) => answer !== false,
      (error) => {
        console.error("Geri alınamadı", error);
        return false;
      },
    );
    this.work = this.work.map((each) => (each.id === id ? { ...each, state: done ? "undone" : "stuck" } : each));
    this.notify();
    return done;
  }

  /** Geri alınabilen bütün işleri, sondan başa doğru geri alır; kaçının alınamadığını söyler. */
  async undoAll(): Promise<{ done: number; stuck: number }> {
    const count = { done: 0, stuck: 0 };
    for (const { id, undo, state } of [...this.work]) if (undo && !state) count[(await this.undo(id)) ? "done" : "stuck"]++;
    return count;
  }
}
