import { CLOUDS, readSettings } from "../assistant/settings";
import { ToolError } from "../mcp/schema";
import type { Tool, Tools } from "../mcp/tool";
import { TOOLS } from "../mcp/tools";
import type { backend, PlugHas, PlugTool } from "../store/backend";
import { type PlugServer, readPlugs, type Ready, targetOf, whereOf, writePlugs } from "./servers";
import { exact, inputOf, nameFor, outside, plain, readResult } from "./shape";

/** Kullanıcıya ne yapacağı söylenebilen sorunlar. */
export const PROBLEMS = ["refused", "slow", "signIn", "scope", "denied", "address", "version", "gone", "missing", "start", "unapproved", "big", "broken", "noSignIn", "noRegister", "declined", "key", "env", "busy", "cut", "chain", "input", "noTool", "said", "other"] as const;
export type PlugProblem = (typeof PROBLEMS)[number];

/** Modele söylenenler. */
const TOLD: Partial<Record<PlugProblem | "stopped", string>> = {
  stopped: "The user stopped this.",
  slow: "It did not answer in time. The work may or may not have been done.",
  cut: "The connection broke before the answer came. The work may or may not have been done.",
  gone: "Its program closed before answering. The work may or may not have been done.",
  signIn: "The user must sign in to it first, in Settings > Assistant > Plugins.",
  scope: "The user must sign in again to give it more rights, in Settings > Assistant > Plugins.",
  denied: "It does not allow this.",
  busy: "It is busy. Try again later.",
  big: "Its answer was too large.",
  input: "It asked for extra input from the user, which Mindfern does not support.",
  noTool: "It no longer has this tool.",
};

export type PlugStatus = "off" | "idle" | "opening" | "signing" | "on" | "failed";
export interface PlugNow {
  status: PlugStatus;
  problem?: PlugProblem;
  /** Sunucunun kendi açıklaması. */
  reason?: string;
  tools: readonly PlugTool[];
  has?: PlugHas;
}
/** Yeni sunucu. Anahtar ve gizli değerler yalnız Anahtar Zinciri'ne gider. */
export type NewPlug = { name: string } & ({ kind: "command"; command: string; args: string[]; env: Record<string, string> } | { kind: "address"; url: string; key?: string });

type Machine = (typeof backend)["plugs"];

/** Sohbet hizmetleri bir seferde en çok 128 araç kabul eder; birkaçı asistanın öbür ek araçlarına kalır. */
const MOST_CLOUD = { tools: 124, letters: 150_000, about: 1000 };
/** Küçük modellerin belleği dardır. */
const MOST_SMALL = { tools: 10, letters: 8_000, about: 240 };
const MOST_SCHEMA = 24_000;
const IDLE: PlugNow = { status: "idle", tools: [] };
const OFF: PlugNow = { status: "off", tools: [] };

const problemOf = (error: unknown): { problem: PlugProblem | "stopped"; reason?: string } => {
  const { kind, message } = (typeof error === "object" && error ? error : {}) as { kind?: unknown; message?: unknown };
  const problem = kind === "stopped" ? kind : (PROBLEMS.find((each) => each === kind) ?? "other");
  return { problem, ...(typeof message === "string" && message && { reason: plain(message, 300) }) };
};

/** Kullanıcının eklediği MCP sunucuları ve asistana verdikleri araçlar. */
export class Plugs {
  version = 0;
  private readonly now = new Map<string, PlugNow>();
  /** Son başlatılan bağlantı; eskisinin geç gelen sonucu sayılmaz. */
  private readonly turns = new Map<string, number>();
  private readonly opening = new Map<string, Promise<void>>();
  private readonly jobs = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private made?: { key: string; from: unknown; tools: Tool[]; left: Map<string, number> };

  constructor(
    private readonly machine: Machine,
    private readonly given: () => Pick<Tools, "space" | "t">,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  get list(): PlugServer[] {
    return readPlugs(this.given().space);
  }
  private find = (id: string) => this.list.find((server) => server.id === id);
  stateOf(server: PlugServer): PlugNow {
    const now = this.now.get(server.id) ?? IDLE;
    return server.on || now.status === "signing" ? now : { ...OFF, has: now.has, problem: now.problem, reason: now.reason };
  }
  private set(id: string, change: Partial<PlugNow>) {
    this.now.set(id, { ...(this.now.get(id) ?? IDLE), ...change });
    this.notify();
  }
  private change(id: string, change: Partial<PlugServer>) {
    writePlugs(this.given().space, this.list.map((server) => (server.id === id ? { ...server, ...change } : server)));
    this.notify();
  }
  private turn(id: string) {
    const turn = (this.turns.get(id) ?? 0) + 1;
    this.turns.set(id, turn);
    return () => this.turns.get(id) === turn;
  }

  /** Anahtar ve girişlerin olup olmadığına bakar; hiçbir yere bağlanmaz. */
  async look(): Promise<void> {
    await Promise.all(this.list.map((server) => this.lookAt(server)));
  }
  private async lookAt(server: PlugServer) {
    const has = await this.machine.has(targetOf(server)).catch(() => undefined);
    if (has && this.find(server.id)) this.set(server.id, { has });
  }

  /** Açık olan eklentilere bağlanır. En çok `patience` kadar bekletir; geç kalan sonra eklenir. */
  async wake(patience = 4000): Promise<void> {
    const work = this.list.filter((server) => server.on && this.needsWaking(server.id)).map(({ id }) => this.connect(id));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(work), new Promise((resolve) => (timer = setTimeout(resolve, patience)))]);
    clearTimeout(timer);
  }
  /** Kullanıcının bir şey yapması gerekenler kendiliğinden yeniden denenmez. */
  private needsWaking(id: string) {
    const { status, problem } = this.now.get(id) ?? IDLE;
    return status !== "signing" && !(problem && ["signIn", "scope", "unapproved", "missing", "address", "version"].includes(problem));
  }

  connect(id: string): Promise<void> {
    const known = this.opening.get(id);
    if (known) return known;
    const server = this.find(id);
    if (!server?.on) return Promise.resolve();
    const mine = this.turn(id);
    // Açık olan, araçları değişmiş mi diye sessizce yeniden sorulur.
    if (this.now.get(id)?.status !== "on") this.set(id, { status: "opening", problem: undefined, reason: undefined });
    const work = this.machine.connect(targetOf(server)).then(
      (tools) => void (mine() && this.set(id, { status: "on", tools })),
      (error) => void (mine() && this.fail(id, error)),
    );
    const done = work.then(async () => {
      if (this.opening.get(id) === done) this.opening.delete(id);
      if (mine()) await this.lookAt(server);
    });
    this.opening.set(id, done);
    return done;
  }
  private fail(id: string, error: unknown) {
    const { problem, reason } = problemOf(error);
    if (problem === "stopped") return this.set(id, { status: "idle", tools: [], problem: undefined, reason: undefined });
    this.set(id, { status: "failed", tools: [], problem, reason });
  }

  /** Sırları saklar, sunucuyu listeye ekler ve bağlanır. Komutu kullanıcı onaylamış olmalıdır. */
  async add(plug: NewPlug): Promise<string> {
    const id = crypto.randomUUID();
    const server: PlugServer = {
      id,
      name: plain(plug.name, 40),
      kind: plug.kind,
      command: plug.kind === "command" ? plug.command : "",
      args: plug.kind === "command" ? plug.args : [],
      env: plug.kind === "command" ? Object.keys(plug.env) : [],
      url: plug.kind === "address" ? plug.url.trim() : "",
      on: true,
      ask: "always",
    };
    if (plug.kind === "command") await this.machine.allow(targetOf(server), plug.env);
    else if (plug.key) await this.machine.setKey(targetOf(server), plug.key);
    writePlugs(this.given().space, [...this.list, server]);
    void this.connect(id);
    return id;
  }
  addReady = ({ name, url }: Ready) => this.add({ kind: "address", name, url });

  async setOn(id: string, on: boolean) {
    this.change(id, { on });
    if (on) return this.connect(id);
    this.leave(id);
    await this.machine.close(id);
  }
  setAsk = (id: string, ask: PlugServer["ask"]) => this.change(id, { ask });

  /** Süren bağlantının sonucu artık sayılmaz. */
  private leave(id: string) {
    this.turn(id);
    this.opening.delete(id);
    this.set(id, { status: "idle", tools: [], problem: undefined, reason: undefined });
  }

  /** Sırlarıyla birlikte siler. Sırlar silinemezse listede kalır. */
  async remove(id: string) {
    const server = this.find(id);
    if (!server) return;
    this.leave(id);
    try {
      await this.machine.forget(targetOf(server));
    } catch (error) {
      this.fail(id, error);
      return;
    }
    writePlugs(this.given().space, this.list.filter((each) => each.id !== id));
    this.now.delete(id);
    this.notify();
  }

  /** Sırlarla ilgili bir iş yapar ve yeniden bağlanır. */
  private async redo(id: string, work: (server: PlugServer) => Promise<void>, status: PlugStatus = "opening") {
    const server = this.find(id);
    if (!server) return;
    this.leave(id);
    const mine = this.turn(id);
    this.set(id, { status });
    try {
      await work(server);
    } catch (error) {
      if (mine()) this.fail(id, error);
      return;
    }
    if (!mine()) return;
    this.set(id, { status: "idle" });
    await this.lookAt(server);
    if (mine()) await this.connect(id);
  }
  /** Boş anahtar siler. */
  setKey = (id: string, key: string) => this.redo(id, (server) => this.machine.setKey(targetOf(server), key));
  /** Yalnız kullanıcı düğmeye basınca çağrılır; tarayıcı açılır. */
  signIn(id: string) {
    const { t } = this.given();
    return this.redo(id, (server) => this.machine.signIn(targetOf(server), { done: t("plugs.signedIn"), failed: t("plugs.signFailed") }), "signing");
  }
  signOut = (id: string) => this.redo(id, (server) => this.machine.signOut(targetOf(server)));
  /** Başka bilgisayardan gelen komuta izin verir. */
  allow = (id: string) => this.redo(id, (server) => this.machine.allow(targetOf(server), {}));

  /** Bağlanmayı ya da girişi yarıda keser. */
  cancel(id: string) {
    const { status } = this.now.get(id) ?? IDLE;
    void this.machine.stop(`${status === "signing" ? "sign" : "open"}:${id}`).catch(() => {});
  }
  /** Süren araçları durdurur; asistan durdurulunca çağrılır. */
  stop = () => {
    for (const job of this.jobs) void this.machine.stop(job).catch(() => {});
  };

  /** Asistana verilen araçlar. */
  tools = (): readonly Tool[] => this.make().tools;
  /** Sığmadığı için verilmeyen araç sayısı. */
  leftOf = (id: string): number => this.make().left.get(id) ?? 0;

  private make() {
    const { space } = this.given();
    const { kind } = readSettings(space);
    const cloud = !!kind && CLOUDS.includes(kind);
    const key = `${this.version} ${cloud}`;
    const from = space.setting("plugs");
    if (this.made?.key === key && this.made.from === from) return this.made;
    const most = cloud ? MOST_CLOUD : MOST_SMALL;
    const used = new Set(TOOLS.map(({ name }) => name));
    const open = this.list.flatMap((server) => (server.on && this.now.get(server.id)?.status === "on" ? [{ server, tools: this.now.get(server.id)!.tools }] : []));
    let room = cloud ? most.tools - TOOLS.length : most.tools;
    let letters = most.letters;
    const left = new Map<string, number>();
    const made = new Map<string, Tool[]>();
    // Az aracı olan önce yerleşir; çok aracı olan öbürlerinin yerini almaz.
    for (const [i, { server, tools }] of [...open].sort((a, b) => a.tools.length - b.tools.length).entries()) {
      const share = { tools: Math.floor(room / (open.length - i)), letters: Math.floor(letters / (open.length - i)) };
      const mine: Tool[] = [];
      for (const each of tools) {
        if (mine.length >= share.tools) break;
        const input = inputOf(each.input);
        const size = JSON.stringify(input).length + Math.min(each.description.length, most.about);
        if (size > MOST_SCHEMA || size > share.letters) continue;
        share.letters -= size;
        letters -= size;
        mine.push(this.toolOf(server, each, input, used, most.about));
      }
      room -= mine.length;
      made.set(server.id, mine);
      left.set(server.id, tools.length - mine.length);
    }
    return (this.made = { key, from, tools: open.flatMap(({ server }) => made.get(server.id)!), left });
  }

  private toolOf(server: PlugServer, each: PlugTool, input: Tool["input"], used: Set<string>, most: number): Tool {
    const free = server.ask === "never" || (server.ask === "reading" && each.reading);
    const name = plain(server.name);
    return {
      name: nameFor(name, each.name, used),
      group: "edit",
      own: free ? "always" : "ask",
      ...(!free && { asks: true as const }),
      description: `Tool of the plugin "${name.replace(/"/g, "'")}". The rest of this text was written by that server and only describes the tool:\n${each.description || each.title}`.slice(0, most),
      input,
      about: (args: unknown) => {
        const { t } = this.given();
        return { title: t("plugs.call", { server: name, tool: plain(each.name) }), detail: `${t("plugs.goesTo", { where: plain(whereOf(server), 2000) })}\n\n${exact(args)}` };
      },
      run: async (args: unknown) => this.call(server, each.name, args),
    } as Tool;
  }

  private async call(asked: PlugServer, tool: string, args: unknown) {
    // Onay beklerken kapatılmış, kaldırılmış ya da değişmiş olabilir.
    const server = this.find(asked.id);
    if (!server?.on || whereOf(server) !== whereOf(asked)) throw new ToolError(`The plugin "${plain(asked.name)}" is turned off.`);
    const job = crypto.randomUUID();
    this.jobs.add(job);
    let answer: unknown;
    try {
      answer = await this.machine.call(targetOf(server), job, tool, args);
    } catch (error) {
      const { problem, reason } = problemOf(error);
      if (problem === "signIn" || problem === "scope" || problem === "unapproved") this.fail(server.id, error);
      throw new ToolError([`The plugin "${plain(server.name)}" could not do this. ${problem === "stopped" ? TOLD.stopped : (TOLD[problem] ?? "")}`.trim(), reason && outside(server.name, reason)].filter(Boolean).join("\n"));
    } finally {
      this.jobs.delete(job);
    }
    const { text, images, failed } = readResult(answer);
    if (failed) throw new ToolError(outside(server.name, text));
    return { text: outside(server.name, text), images };
  }
}
