import { DatabaseSync } from "node:sqlite";
import { googleDoor } from "../server/src/door";
import { Account, type Env, Notebook, serve } from "../server/src/index";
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
/** Node 101 yanıtı kurmaz; Cloudflare'de WebSocket yanıtı budur. */
class LiveResponse extends Response {
  readonly webSocket: FakeSocket | undefined;
  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: FakeSocket }) {
    super(body, init?.status === 101 ? { ...init, status: 200 } : init);
    this.webSocket = init?.webSocket;
    if (init?.status === 101) Object.defineProperty(this, "status", { value: 101 });
  }
}

export function cloud() {
  Object.assign(globalThis, {
    Response: LiveResponse,
    WebSocketRequestResponsePair: class {},
    // İki uç tek nesnedir: sunucunun gönderdiği, tarayıcının aldığıdır.
    WebSocketPair: function (this: Record<number, FakeSocket>) {
      this[0] = this[1] = new FakeSocket();
    },
  });
  /** Bütün nesneler ve veritabanları, adlarıyla. */
  const objects = new Map<string, { db: DatabaseSync; fetch(request: Request): Promise<Response> }>();
  const space = (kind: "Notebook" | "Account") => ({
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
                return { toArray: () => rows, rowsRead: 0, rowsWritten: 0 };
              },
            },
            transactionSync: exec.whole,
            deleteAll: async () => {},
          },
          setWebSocketAutoResponse() {},
          acceptWebSocket: (socket: FakeSocket, tags: string[]) => void sockets.push([socket, tags]),
          getWebSockets: () => sockets.flatMap(([socket]) => (socket.closed ? [] : [socket])),
          getTags: (socket: FakeSocket) => sockets.find(([each]) => each === socket)![1],
        } as unknown as DurableObjectState;
        objects.set(key, (found = { db, fetch: (request) => made.fetch(request) }));
        const made = kind === "Notebook" ? new Notebook(state, env) : new Account(state, env);
      }
      return found;
    },
  });
  const env: Env = { NOTEBOOK: space("Notebook"), ACCOUNT: space("Account"), GOOGLE_CLIENT_ID: CLIENT.id, GOOGLE_CLIENT_SECRET: CLIENT.secret, ALLOWED_EMAILS: ALLOWED };
  const google = fakeGoogle();
  return { env, objects, google, server: serve(googleDoor(google.provider)) };
}
export type Cloud = ReturnType<typeof cloud>;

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
