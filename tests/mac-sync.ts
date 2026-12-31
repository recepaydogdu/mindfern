import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, request as ask, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Outbox, type Shelf } from "../src/store/outbox";
import type { Changes, Parcel, Received } from "../src/store/sync";
import type { Json, Note, Op, Page, Snapshot, Version } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { cloud } from "./cloud";
import worker from "./worker/index";

/*
 * Mac ile web'in eşitlenmesi, iki yanın da gerçek koduyla: Mac tarafı Rust örneğidir (`src-tauri/examples/sync.rs`),
 * web tarafı gerçek giden kutusu, ortada gerçek sunucu. Sunucu Node'da açılır; `MINDFERN_SERVER` verilirse
 * bu bilgisayardaki `wrangler dev` kullanılır (`tests/worker/wrangler.jsonc`).
 */

/** `MINDFERN_SYNC_BINARY`: daha eski bir sürümün örneği; yeni sunucuyla da çalıştığı onunla denenir. */
export const OLD = process.env.MINDFERN_SYNC_BINARY;
export const BINARY = OLD ?? join(import.meta.dirname, `../src-tauri/target/debug/examples/sync${process.platform === "win32" ? ".exe" : ""}`);
const REMOTE = process.env.MINDFERN_SERVER;
if (REMOTE && !/^http:\/\/127\.0\.0\.1:\d+$/.test(REMOTE)) throw new Error("yalnız bu bilgisayardaki sunucu");

export const written = (...words: string[]): Json => ({ v: 1, blocks: words.map((word, i) => ({ id: `b${i}`, type: "text", content: [{ text: word }] })) });
export const wordsOf = (content: unknown): string[] => ((content as { blocks?: { content?: { text: string }[] }[] } | null)?.blocks ?? []).map(({ content }) => content?.[0]?.text ?? "");
export const put = (id: string, set: object, table = "pages") => ({ op: "put", table, id, set });
export const write = (id: string, words: string[], links: string[] = []) => ({ op: "content", id, content: written(...words), text: words.join("\n"), links, tasks: [] });
export const erase = (ids: string[], table = "pages") => ({ op: "erase", table, ids });

type Answer = { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer };
/** Yolda ne olacağı: istek sunucuya varmaz, yanıtı geri gelmez, sunucu başka bir şey söyler ya da araya bir iş girer. */
export type Trouble = "request" | "answer" | { status: number; body?: string; headers?: Record<string, string> } | (() => Promise<unknown> | unknown) | undefined;

const readAll = async (from: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of from) parts.push(part as Buffer);
  return Buffer.concat(parts);
};

/** Sunucu ve önündeki yol. */
export class Road {
  readonly world = REMOTE ? undefined : cloud();
  private server!: Server;
  root = "";
  /** Mac'ten çıkan isteklerin işleri, sırasıyla. */
  asked: string[] = [];
  bodies: { work: string; body: Record<string, unknown> }[] = [];
  trouble: (work: string, body: Record<string, unknown>) => Trouble = () => undefined;

  async open() {
    this.server = createServer(async (request, response) => {
      const body = await readAll(request);
      const work = request.url!.split("?")[0]!.split("/")[2] ?? "";
      const isJson = /json/.test(request.headers["content-type"] ?? "");
      const parsed = body.length && isJson ? (JSON.parse(body.toString()) as Record<string, unknown>) : {};
      this.asked.push(work);
      this.bodies.push({ work, body: parsed });
      const trouble = this.trouble(work, parsed);
      if (trouble === "request") return void request.socket.destroy();
      if (typeof trouble === "object") return void response.writeHead(trouble.status, trouble.headers).end(trouble.body ?? "");
      const answer = await this.send(request.method!, request.url!, request.headers as Record<string, string>, body);
      if (typeof trouble === "function") await trouble();
      if (trouble === "answer") return void request.socket.destroy();
      const { "content-type": type, "retry-after": wait } = answer.headers;
      response.writeHead(answer.status, { ...(type && { "content-type": type as string }), ...(wait && { "retry-after": wait as string }) }).end(answer.body);
    });
    await new Promise<void>((done) => this.server.listen(0, "127.0.0.1", done));
    this.root = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
    return this;
  }
  close() {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** İsteği olduğu gibi sunucuya verir. */
  async send(method: string, path: string, headers: Record<string, string>, body?: Buffer): Promise<Answer> {
    const { host: _, connection: __, ...rest } = headers;
    const length = body?.length ? { "content-length": String(body.length) } : {};
    if (!REMOTE) {
      const answer = await worker.fetch(new Request(`http://127.0.0.1${path}`, { method, headers: { ...rest, ...(length as Record<string, string>) }, ...(body?.length && { body: new Uint8Array(body) }) }), this.world!.env);
      const cookies = answer.headers.getSetCookie();
      return { status: answer.status, headers: { ...Object.fromEntries(answer.headers), "set-cookie": cookies }, body: Buffer.from(await answer.arrayBuffer()) };
    }
    return new Promise((done, fail) => {
      const going = ask(`${REMOTE}${path}`, { method, headers: { ...rest, ...length } }, (answer) => void readAll(answer).then((body) => done({ status: answer.statusCode!, headers: answer.headers, body }), fail));
      going.on("error", fail);
      going.end(body);
    });
  }
}
const SITE = REMOTE ?? "http://127.0.0.1";

/** Tarayıcı: gerçek giden kutusu ve gerçek çalışma alanı. */
export class Web {
  private readonly cookies = new Map<string, string>();
  who = "";
  space = "";
  outbox!: Outbox;
  notes!: Workspace;
  readonly told: [string, string[]][] = [];
  /** Kayıt sunucuya varır ama yanıtı yolda kaybolur. */
  deaf = false;
  constructor(readonly road: Road) {}

  async fetch(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
    const answer = await this.road.send(method, path.replace(/^http:\/\/[^/]+/, ""), { ...headers, ...(this.cookies.size && { cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ") }) }, body === undefined ? undefined : Buffer.from(body));
    for (const line of [answer.headers["set-cookie"] ?? []].flat()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (/Max-Age=0\b/.test(line)) this.cookies.delete(name!);
      else this.cookies.set(name!, value!);
    }
    return { status: answer.status, to: answer.headers.location as string, text: answer.body.toString() };
  }
  async post<T>(work: string, body: object = {}, space = this.space): Promise<T> {
    const answer = await this.fetch("POST", `/api/${work}${space && `?space=${space}`}`, { origin: SITE, "content-type": "application/json", ...(this.who && { "x-person": this.who }) }, JSON.stringify(body));
    const said = JSON.parse(answer.text) as T;
    if (answer.status !== 200) throw Object.assign(new Error(`${work}: ${answer.status}`), said);
    return said;
  }
  /** Sahte Google'dan girer. */
  async enter(name = "a") {
    const google = (await this.fetch("GET", "/auth/google")).to;
    const back = (await this.fetch("GET", `${google}&kim=${name}`)).to;
    await this.fetch("GET", back);
    this.who = (await this.post<{ who: string }>("me")).who;
    await this.post("open");
    return this;
  }
  /** Mac'i hesaba bağlar; belirteci verir. */
  async connect(): Promise<string> {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    await this.fetch("GET", `/auth/app?${new URLSearchParams({ port: "54321", challenge, state: randomBytes(32).toString("base64url") })}`);
    const key = /name="key" value="([\w-]{43})"/.exec((await this.fetch("GET", "/auth/app")).text)![1]!;
    const form = await this.fetch("POST", "/auth/app", { origin: SITE, "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ key, answer: "yes" }).toString());
    const code = new URL(form.to).searchParams.get("code")!;
    const answer = await this.road.send("POST", "/auth/token", { "content-type": "application/json", "x-app": "1" }, Buffer.from(JSON.stringify({ code, verifier, name: "Mac" })));
    return (JSON.parse(answer.body.toString()) as { token: string }).token;
  }

  /** Alanı bir sekmede açar. */
  async open(space: string) {
    this.space = space;
    const kept = new Map<string, Parcel>();
    const shelf: Shelf = { put: async (all, gone = []) => (all.forEach((each) => kept.set(each.id, each)), gone.forEach((id) => kept.delete(id))), putNow: () => true, drop: (ids) => ids.forEach((id) => kept.delete(id)), left: async () => [] };
    const outbox = new Outbox(
      crypto.randomUUID(),
      {
        send: async (_, body) => {
          const answer = await this.post<Received>("apply", body);
          if (this.deaf) throw new TypeError("yanıt gelmedi");
          return answer;
        },
        changes: (_, since) => this.post<Changes>("changes", { since }),
        content: (_, id) => this.post<{ content: Json; rev: number }>("content", { id }),
      },
      shelf,
    );
    const snapshot = await this.post<Snapshot & { rev: number }>("open");
    outbox.enter(this.who);
    outbox.start({ ...structuredClone(snapshot), space });
    const notes = new Workspace(snapshot, {
      apply: async (ops: Op[]) => outbox.add(ops),
      content: async (id) => {
        const { content, rev } = await this.post<{ content: Json; rev: number }>("content", { id });
        outbox.readContent(id, rev);
        return content;
      },
    });
    outbox.follow({
      drain: () => notes.saver.flush(),
      take: (news) => {
        notes.take(news);
        for (const id of news.contents) this.fetching.push(outbox.fresh(id).then((found) => void (found && notes.adopt(id, found.content))));
      },
      tell: (what, pages) => void this.told.push([what, pages]),
    });
    [this.outbox, this.notes] = [outbox, notes];
    return this;
  }
  private fetching: Promise<void>[] = [];
  /** Kendi yazdıklarını gönderir, başka yerde değişenleri alır. */
  async sync() {
    await this.notes.saver.flush();
    await this.outbox.send();
    this.outbox.hear({ rev: Number.MAX_SAFE_INTEGER });
    await this.outbox.send();
    await Promise.all(this.fetching.splice(0));
  }
  words = async (id: string) => wordsOf(await this.notes.content(id));
  async write(id: string, words: string[]) {
    await this.notes.content(id);
    this.notes.putContent(id, written(...words));
    await this.notes.saver.flush();
  }

  // ——— Sunucudaki hâl ———
  words_ = async (id: string) => wordsOf((await this.post<{ content: Json }>("content", { id })).content);
  history = async (id: string) => (await this.post<Version[]>("versions", { id })).map(({ title, content }) => ({ title, words: wordsOf(content) }));
  async state(): Promise<State> {
    const { pages, settings } = await this.post<Snapshot>("open");
    const contents: State["contents"] = {};
    const comments: Note[] = [];
    for (let at = 0; at < pages.length; at += 50) {
      let ids = pages.slice(at, at + 50).map(({ id }) => id);
      while (ids.length) {
        const found = await this.post<{ pages: { page: string; content: string; text: string; links: string[]; tasks: unknown[] }[]; left: string[] }>("contents", { ids });
        for (const { page, content, text, links, tasks } of found.pages) contents[page] = { content: JSON.parse(content), text, links, tasks };
        ids = found.left;
      }
    }
    const all = await this.post<Changes>("changes", { since: 0 });
    comments.push(...all.comments);
    return { pages: tidy(pages), contents, comments: byId(comments), settings: only(settings) };
  }
}

export interface State {
  pages: Page[];
  contents: Record<string, { content: unknown; text: string; links: string[]; tasks: unknown[] }>;
  comments: Note[];
  settings: Record<string, unknown>;
}
const byId = <T extends { id: string }>(all: T[]) => all.toSorted((a, b) => (a.id < b.id ? -1 : 1));
/** Düzenlenme zamanı iki yanda ayrı saatle yazılır. */
const tidy = (pages: Page[]) => byId(pages.map((page) => ({ ...page, edited_at: 0 })));
export const SYNCED = ["homes", "dailyParent", "pageTemplate", "dailyTemplate", "study", "trashDays", "spaceKind", "spaceLook"];
const only = (settings: Record<string, unknown>) => Object.fromEntries(SYNCED.filter((id) => id in settings).map((id) => [id, settings[id]]));

export type Passed = { end: string; wait: number; news: Record<"pages" | "contents" | "comments" | "settings" | "erased" | "conflicts" | "revived" | "moved", string[]> };

export interface Rounds {
  status: { state: string; why: string; working: boolean; fault: string | null; until: number | null; count: number; done: number; all: number; waiting: boolean; last: number; stuck: { kind: string; page: string | null; title: string }[]; files: { waiting: number; full: { name: string; size: number }[] } } | null;
  wait: number | null;
  /** Anahtar Zinciri kaç kez okundu? */
  reads: number;
  news: Passed["news"][];
  arrived: string[];
}

/** Rust örneğini çalıştırır; içinde birkaç Mac olabilir. */
export class Program {
  private child!: ChildProcessWithoutNullStreams;
  private waiting: { done: (said: { ok?: unknown; error?: string }) => void; fail: (error: Error) => void }[] = [];
  readonly dir = mkdtempSync(join(tmpdir(), "mindfern-esitleme-"));
  constructor(readonly road: Road) {
    this.start();
  }
  start() {
    const child = (this.child = spawn(BINARY, [this.road.root], { stdio: ["pipe", "pipe", "pipe"] }));
    const waiting = (this.waiting = [] as typeof this.waiting);
    let errors = "";
    child.stderr.on("data", (part) => (errors += part));
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.done(JSON.parse(line)));
    child.on("exit", () => waiting.splice(0).forEach(({ fail }) => fail(new Error(`program kapandı ${errors}`))));
  }
  /** Program bir anda ölür; hiçbir şeyi toparlayamaz. */
  async kill() {
    const gone = new Promise((done) => this.child.on("exit", done));
    this.child.kill("SIGKILL");
    await gone;
  }
  async ask(body: object): Promise<unknown> {
    const said = await new Promise<{ ok?: unknown; error?: string }>((done, fail) => {
      this.waiting.push({ done, fail });
      this.child.stdin.write(`${JSON.stringify(body)}\n`);
    });
    if (said.error !== undefined) throw new Error(said.error);
    return said.ok;
  }
  async close() {
    await this.kill();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export class Mac {
  token = "";
  constructor(
    readonly program: Program,
    readonly name: string,
    readonly owner: string,
  ) {}
  get dir() {
    return join(this.program.dir, this.name);
  }
  private ask = <T>(what: string, more: object = {}) => this.program.ask({ do: what, mac: this.name, ...more }) as Promise<T>;
  async open(more: object = {}) {
    await this.ask("open", { dir: this.dir, ...more });
    return this;
  }
  close = () => this.ask("close");
  bind = (space: string, down = false) => this.ask("bind", { owner: this.owner, space, down });
  resume = () => this.ask("resume");
  unlink = () => this.ask("unlink");
  apply = (...ops: object[]) => this.ask("apply", { ops });
  sql = <T = unknown[][]>(sql: string) => this.ask<T>("sql", { sql });
  run = (sql: string) => this.ask("run", { sql });
  restore = (path: string) => this.ask("restore", { path });
  backup = (path: string) => this.ask("backup", { path });
  stuck = () => this.ask<[string, string, string][]>("stuck");
  seen = (id: string) => this.ask<[Json, number, string]>("content", { id });
  /** Editörün gördüğü hâlin numarası; yazarken geri verilir. */
  base = async (id: string) => {
    const [, base, born] = await this.seen(id);
    return { base, born };
  };
  pass = (more: object = {}) => this.ask<Passed>("pass", { owner: this.owner, token: this.token, ...more });
  // ——— Uygulamadaki motor ———
  private words_ = (what: string, more: object = {}) => this.ask<null>(what, more);
  /** Hesaba girer; `token` boşsa çıkar. */
  sign = (more: object = {}) => this.words_("sign", { dir: this.dir, owner: this.owner, token: this.token, ...more });
  rounds = () => this.ask<Rounds>("rounds");
  link = () => this.words_("link");
  cut = (erase = false) => this.ask<string | null>("cut", { erase });
  reply = (erase: boolean) => this.words_("answer", { erase });
  retry = () => this.words_("retry");
  work = () => this.words_("work");
  /** Anahtar Zinciri okunamıyor. */
  lock = (on: boolean) => this.words_("lock", { on });
  front = (on: boolean) => this.words_("front", { on });
  account = () => this.words_("account");
  /** Silinip geri getirilmiş gibi. */
  hold = () => this.words_("hold");
  preview = () => this.ask<{ pages: number; files: number; bytes: number; left: number; tight: boolean; days: number; again: boolean }>("preview");
  file = (path: string, name: string) => this.ask<string>("file", { path, name });

  /** Eşit olana kadar döner. */
  async sync(more: object = {}): Promise<Passed> {
    for (let i = 0; i < 20; i++) {
      const done = await this.pass(more);
      if (done.end !== "more") return done;
    }
    throw new Error("eşitleme bitmiyor");
  }
  words = async (id: string) => wordsOf((await this.seen(id))[0]);
  history = async (id: string) => (await this.sql<[string, string][]>(`SELECT title, content FROM versions WHERE page = '${id}'`)).map(([title, content]) => ({ title, words: wordsOf(JSON.parse(content)) }));
  page = async (id: string) => ((await this.sql<unknown[][]>(`SELECT title, parent, trashed_at, props FROM pages WHERE id = '${id}'`)) as [string, string | null, number | null, string | null][])[0];
  async state(): Promise<State> {
    const names = ["id", "kind", "title", "icon", "cover", "parent", "position", "props", "fields", "views", "style", "pinned", "locked", "template", "created_at", "trashed_at"];
    const json = new Set(["icon", "cover", "props", "fields", "views", "style"]);
    const flags = new Set(["pinned", "locked", "template"]);
    const pages = (await this.sql<Json[][]>(`SELECT ${names.join()} FROM pages`)).map((row) => Object.fromEntries(row.map((cell, i) => [names[i]!, json.has(names[i]!) && cell !== null ? JSON.parse(cell as string) : flags.has(names[i]!) ? cell !== 0 : cell])) as unknown as Page);
    const contents: State["contents"] = {};
    for (const [page, content, text] of await this.sql<string[][]>("SELECT page, content, text FROM contents")) contents[page!] = { content: JSON.parse(content!), text: text!, links: [], tasks: [] };
    for (const [source, target] of await this.sql<string[][]>("SELECT source, target FROM links ORDER BY target")) contents[source!]!.links.push(target!);
    for (const [page, block, text, done] of await this.sql<[string, string, string, number][]>("SELECT page, block, text, done FROM tasks ORDER BY block")) contents[page]!.tasks.push({ block, text, done: done !== 0 });
    const comments = (await this.sql<Json[][]>("SELECT id, page, parent, anchor, text, created_at, resolved_at FROM comments")).map(([id, page, parent, anchor, text, created_at, resolved_at]) => ({ id, page, parent, anchor: anchor === null ? null : JSON.parse(anchor as string), text, created_at, resolved_at }) as Note);
    const settings = Object.fromEntries((await this.sql<string[][]>("SELECT id, value FROM settings")).map(([id, value]) => [id!, JSON.parse(value!) as unknown]));
    return { pages: tidy(pages), contents, comments: byId(comments), settings: only(settings) };
  }
}

/** Boş bir hesap, girmiş tarayıcı ve ona bağlı Mac'ler. */
export async function setup(...names: string[]) {
  const road = await new Road().open();
  const web = await new Web(road).enter();
  const program = new Program(road);
  const macs: Mac[] = [];
  for (const name of names) {
    const mac = await new Mac(program, name, web.who).open();
    mac.token = await web.connect();
    macs.push(mac);
  }
  return {
    road,
    web,
    program,
    macs,
    async close() {
      await program.close();
      road.close();
    },
  };
}
export type Setup = Awaited<ReturnType<typeof setup>>;
