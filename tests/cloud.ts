import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { googleDoor } from "../server/src/door";
import { Account, Depot, type Env, Notebook, serve } from "../server/src/index";
import { sqlOf } from "./sqlite";
import { ALLOWED, CLIENT, fakeGoogle, PEOPLE } from "./worker/google";

/* Sunucunun bütünü, Cloudflare olmadan: gerçek kapı, gerçek hesap ve defter nesneleri, Node'un SQLite'ı. */

export class FakeSocket {
  sent: Record<string, unknown>[] = [];
  closed = false;
  private about: unknown;
  send = (text: string) => void this.sent.push(JSON.parse(text));
  close = () => void (this.closed = true);
  serializeAttachment = (value: unknown) => void (this.about = structuredClone(value));
  deserializeAttachment = () => this.about;
}
/** Bellekteki R2: özeti denetler, boyu bilinmeyen akışı ve aynı anda bitmeyen işi gerçeği gibi karşılar. */
export class FakeBucket {
  readonly kept = new Map<string, { bytes: Uint8Array<ArrayBuffer>; httpMetadata: { contentType: string } }>();
  /** Bir sonraki saklama ya da silmeden önce çalışır; sırayı bozmak ve hata vermek için. */
  before: (work: "put" | "delete", keys: string[]) => Promise<void> | void = () => {};
  async put(key: string, value: ReadableStream | Uint8Array, { sha256, httpMetadata }: { sha256: string; httpMetadata: { contentType: string } }) {
    if (value instanceof ReadableStream && !fixed.has(value)) throw new TypeError("Provided readable stream must have a known length");
    const bytes = new Uint8Array(await new Response(value as BodyInit).arrayBuffer());
    await this.before("put", [key]);
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (actual !== sha256) throw new Error(`put: The SHA-256 checksum you specified did not match what we received.\nYou provided a SHA-256 checksum with value: ${sha256}\nActual SHA-256 was: ${actual} (10037)`);
    this.kept.set(key, { bytes, httpMetadata });
    return { size: bytes.length, httpMetadata };
  }
  async head(key: string) {
    const found = this.kept.get(key);
    return found ? { size: found.bytes.length, httpMetadata: found.httpMetadata } : null;
  }
  async get(key: string, { range }: { range?: { offset: number; length: number } } = {}) {
    const found = this.kept.get(key);
    if (!found) return null;
    const bytes = range ? found.bytes.slice(range.offset, range.offset + range.length) : found.bytes;
    // R2'nin verdiği akışın boyu bilinir; olduğu gibi yeniden saklanabilir.
    const body = new Response(bytes).body!;
    fixed.add(body);
    return { size: found.bytes.length, httpMetadata: found.httpMetadata, body };
  }
  async delete(keys: string[]) {
    await this.before("delete", keys);
    for (const key of keys) this.kept.delete(key);
  }
}
const fixed = new WeakSet<ReadableStream>();
/** Fazla ya da eksik veri gelirse hata verir. */
class FakeFixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number) {
    let left = length;
    super({
      transform(part, to) {
        left -= part.length;
        if (left < 0) to.error(new TypeError("çok veri geldi"));
        else to.enqueue(part);
      },
      flush(to) {
        if (left > 0) to.error(new TypeError("eksik veri geldi"));
      },
    });
    fixed.add(this.readable);
  }
}
/** Node 101 yanıtı kurmaz; Cloudflare'de WebSocket yanıtı budur. */
class LiveResponse extends Response {
  readonly webSocket: FakeSocket | undefined;
  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: FakeSocket }) {
    super(body, init?.status === 101 ? { ...init, status: 200 } : init);
    this.webSocket = init?.webSocket;
    if (init?.status === 101) Object.defineProperty(this, "status", { value: 101 });
  }
}

/** Cloudflare'in saydığına yakın: değişen her satır bir yazmadır (dizinler sayılmaz). */
const writes = (sql: string, db: DatabaseSync) => (/^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(sql) ? Number(db.prepare("SELECT changes() AS n").get()!.n) : 0);

export function cloud() {
  Object.assign(globalThis, {
    Response: LiveResponse,
    FixedLengthStream: FakeFixedLengthStream,
    WebSocketRequestResponsePair: class {},
    // İki uç tek nesnedir: sunucunun gönderdiği, tarayıcının aldığıdır.
    WebSocketPair: function (this: Record<number, FakeSocket>) {
      this[0] = this[1] = new FakeSocket();
    },
  });
  /** Bütün nesneler ve veritabanları, adlarıyla. */
  const objects = new Map<string, { db: DatabaseSync; fetch(request: Request): Promise<Response>; /** Çalar saatin kurulduğu an. */ alarm?: number; ring(): Promise<void> }>();
  const space = (kind: "Notebook" | "Account" | "Depot") => ({
    getByName(name: string) {
      const key = `${kind} ${name}`;
      let found = objects.get(key);
      if (!found) {
        const db = new DatabaseSync(":memory:");
        const sockets: [FakeSocket, string[]][] = [];
        const exec = sqlOf(db);
        const state = {
          storage: {
            sql: {
              exec(sql: string, ...values: (string | number | null)[]) {
                const rows = exec.run(sql, ...values);
                return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator](), rowsRead: rows.length, rowsWritten: writes(sql, db) };
              },
              get databaseSize() {
                const one = (name: string) => Number(Object.values(db.prepare(`PRAGMA ${name}`).get()!)[0]);
                return (one("page_count") - one("freelist_count")) * one("page_size");
              },
            },
            transactionSync: exec.whole,
            deleteAll: async () => {
              for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql LIKE 'CREATE VIRTUAL%'").all()) db.exec(`DROP TABLE "${name}"`);
              db.exec("PRAGMA foreign_keys = OFF");
              for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) db.exec(`DROP TABLE "${name}"`);
              db.exec("PRAGMA foreign_keys = ON");
              found!.alarm = undefined;
            },
            setAlarm: async (time: number) => void (found!.alarm = time),
            getAlarm: async () => found!.alarm ?? null,
            deleteAlarm: async () => void (found!.alarm = undefined),
          },
          setWebSocketAutoResponse() {},
          acceptWebSocket: (socket: FakeSocket, tags: string[]) => void sockets.push([socket, tags]),
          getWebSockets: () => sockets.flatMap(([socket]) => (socket.closed ? [] : [socket])),
          getTags: (socket: FakeSocket) => sockets.find(([each]) => each === socket)![1],
        } as unknown as DurableObjectState;
        objects.set(key, (found = { db, fetch: (request) => made.fetch(request), ring: async () => {
          // Çalarken saat artık kurulu değildir.
          found!.alarm = undefined;
          await (made as Account | Notebook).alarm();
        } }));
        const made = kind === "Notebook" ? new Notebook(state, env) : kind === "Depot" ? new Depot(state, env) : new Account(state, env);
      }
      return found;
    },
  });
  const bucket = new FakeBucket();
  const env: Env = { NOTEBOOK: space("Notebook"), ACCOUNT: space("Account"), DEPOT: space("Depot"), FILES: bucket, GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret, ALLOWED_EMAILS: ALLOWED };
  const google = fakeGoogle();
  return { env, objects, bucket, google, server: serve(googleDoor(google.provider)) };
}
export type Cloud = ReturnType<typeof cloud>;

export const idOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export const SITE = "https://app.ornek.test";
/** Bir tarayıcı: çerezleri vardır, girince kendi kimliğini her istekte söyler. */
export class Browser {
  readonly cookies = new Map<string, string>();
  who: string | undefined;
  constructor(readonly cloud: Cloud) {}

  async fetch(path: string, init: RequestInit = {}): Promise<LiveResponse> {
    const headers = new Headers(init.headers);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    const answer = await this.cloud.server.fetch(new Request(new URL(path, SITE), { ...init, headers }), this.cloud.env);
    for (const line of answer.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (/Max-Age=0\b/.test(line)) this.cookies.delete(name!);
      else this.cookies.set(name!, value!);
    }
    return answer as LiveResponse;
  }
  post(work: string, body: object = {}, { space, headers = {} }: { space?: string; headers?: Record<string, string> } = {}) {
    const text = JSON.stringify(body);
    return this.fetch(`/api/${work}${space ? `?space=${space}` : ""}`, {
      method: "POST",
      body: text,
      headers: { origin: SITE, "content-type": "application/json", "content-length": String(new TextEncoder().encode(text).length), ...(this.who && { "x-person": this.who }), ...headers },
    });
  }
  /** Dosya yükler. Özet ve boy, denemek için yanlış da verilebilir. */
  upload(bytes: Uint8Array<ArrayBuffer>, name = "dosya.bin", { space = "ilk", id = idOf(bytes), headers = {} }: { space?: string; id?: string; headers?: Record<string, string> } = {}) {
    return this.fetch(`/api/addFile?space=${space}`, {
      method: "POST",
      body: bytes,
      headers: { origin: SITE, "content-type": "application/octet-stream", "content-length": String(bytes.length), "x-digest": id, "x-name": encodeURIComponent(name), ...(this.who && { "x-person": this.who }), ...headers },
    });
  }
  file(id: string, { space = "ilk", who = this.who, headers = {}, method = "GET" }: { space?: string; who?: string; headers?: Record<string, string>; method?: string } = {}) {
    return this.fetch(`/api/file/${id}?space=${space}&who=${who ?? ""}`, { method, headers });
  }
  live(space = "ilk", who = this.who, headers: Record<string, string> = {}) {
    return this.fetch(`/api/live?space=${space}&tab=${crypto.randomUUID()}&who=${who}`, { headers: { origin: SITE, upgrade: "websocket", ...headers } });
  }
  /** Google'a gider; dönülecek adresi verir. */
  async ask(person: object, change?: object, sealed?: (token: string) => Promise<string> | string, next = "") {
    const asked = new URL((await this.fetch(`/auth/google${next}`)).headers.get("location")!).searchParams;
    return this.cloud.google.choose(asked, person as Record<string, unknown>, change as Record<string, unknown>, sealed);
  }
  async enter(name: keyof typeof PEOPLE) {
    const answer = await this.fetch(await this.ask(PEOPLE[name]));
    this.who = undefined;
    const me = await this.post("me");
    this.who = me.ok ? ((await me.json()) as { who: string }).who : undefined;
    return answer;
  }
}
