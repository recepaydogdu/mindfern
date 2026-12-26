import { accountOf } from "./account";
import { askGoogle, base64url, hashOf, type Provider, random, whoIs } from "./google";
import type { Env } from "./index";
import { SESSION_AGE, type Session } from "./sessions";

/* Kapı: kimin geldiğini söyler. Buradan geçmeyen istek hiçbir deftere ulaşmaz. */

export interface Person {
  /** Defterlerin adında kullanılan, kişiye ait olduğu anlaşılmayan kimlik. */
  owner: string;
  /** Yalnız bu bilgisayardaki deneme defterinde yoktur. */
  email: string | null;
  /** Oturumun özeti. */
  session: string;
  until: number;
  /** Süresi uzadıysa yanıta konacak çerez. */
  cookie?: string;
}
export interface Door {
  who(request: Request, env: Env): Promise<Person | null>;
  /** `/auth/...` adresleri. */
  answer(request: Request, env: Env): Promise<Response>;
}

const SESSION = "__Host-mindfern";
const ASKED = "__Host-mindfern-giris";
/** Google'da hesap seçmek için verilen süre. */
const PATIENCE = 10 * 60;

/** `__Host-`: tarayıcı bu çerezi yalnız https'te ve yalnız bu ad için kabul eder. */
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
export const FORGET = cookie(SESSION, "", 0);

function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** Listede kimse yoksa kimse giremez. */
export function allowed({ ALLOWED_EMAILS }: Env, email: string): boolean {
  const list = (ALLOWED_EMAILS ?? "").toLowerCase().split(/[\s,;]+/).filter(Boolean);
  return list.includes(email.toLowerCase());
}

async function readSession(request: Request): Promise<{ owner: string; token: string; hash: string } | undefined> {
  const [, owner, token] = /^([0-9a-f]{64})\.([\w-]{43})$/.exec(cookieOf(request, SESSION) ?? "") ?? [];
  return owner && token ? { owner, token, hash: await hashOf(token) } : undefined;
}
async function askAccount<T>(env: Env, owner: string, work: string, body: object): Promise<T> {
  const answer = await accountOf(env, owner).fetch(new Request(`https://hesap/session/${work}`, { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify(body) }));
  if (!answer.ok) throw new Error("hesap yanıt vermedi");
  return (await answer.json()) as T;
}
/** `null` bütün cihazlardır. */
export const signOut = (env: Env, owner: string, hash: string | null) => askAccount(env, owner, "leave", { hash });

/** Girişten sonra yalnız bu sitenin bir sayfasına dönülür (`src/shell/address.ts`teki adresler). */
const safePlace = (path: string | null) => (path && /^(?:\/a\/[a-z0-9-]{1,40})?(?:\/s\/[\w-]{1,200})?$/.test(path) ? path : "/");

function go(to: string, ...cookies: string[]): Response {
  const headers = new Headers({ location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" });
  for (const each of cookies) headers.append("set-cookie", each);
  return new Response(null, { status: 302, headers });
}

export const googleDoor = (google: Provider): Door => ({
  async who(request, env) {
    const found = await readSession(request);
    if (!found) return null;
    const { owner, token, hash } = found;
    const session = await askAccount<Session | null>(env, owner, "check", { hash });
    // İzin listesinden çıkarılan, açık oturumuyla da giremez.
    if (!session || !allowed(env, session.email)) return null;
    return { owner, email: session.email, session: hash, until: session.until, ...(session.renewed && { cookie: cookie(SESSION, `${owner}.${token}`, SESSION_AGE / 1000) }) };
  },

  async answer(request, env) {
    const { pathname, origin, searchParams } = new URL(request.url);
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const client = { id: env.GOOGLE_CLIENT_ID ?? "", secret: env.GOOGLE_CLIENT_SECRET ?? "" };
    const back = `${origin}/auth/callback`;
    if (pathname === "/auth/google") {
      if (!client.id || !client.secret) return go("/?giris=olmadi");
      const asked = { state: random(), nonce: random(), verifier: random() };
      const kept = base64url(new TextEncoder().encode(JSON.stringify([asked.state, asked.nonce, asked.verifier, safePlace(searchParams.get("next"))])));
      return go(await askGoogle(google, client, back, asked), cookie(ASKED, kept, PATIENCE));
    }
    if (pathname !== "/auth/callback") return new Response(null, { status: 404 });

    const done = cookie(ASKED, "", 0);
    let someone: Awaited<ReturnType<typeof whoIs>>;
    let next: string;
    try {
      const kept = cookieOf(request, ASKED);
      const [state, nonce, verifier, place] = JSON.parse(atob((kept ?? "").replaceAll("-", "+").replaceAll("_", "/"))) as string[];
      const code = searchParams.get("code");
      // Girişi bu tarayıcı başlatmadıysa kod kullanılmaz.
      if (!state || !nonce || !verifier || searchParams.get("state") !== state) throw new Error("state");
      next = safePlace(place ?? null);
      if (!code) return go("/", done);
      someone = await whoIs(google, client, back, code, verifier, nonce);
    } catch (error) {
      console.error("giriş olmadı", (error as Error).name);
      return go("/?giris=olmadi", done);
    }
    if (!allowed(env, someone.email)) return go("/?giris=izinsiz", done);
    const owner = await hashOf(`google:${someone.sub}`);
    const token = random();
    // Bu tarayıcıdaki eski oturum açık kalmaz; onun sekmeleri de kapanır.
    const old = await readSession(request);
    if (old) await signOut(env, old.owner, old.hash).catch(() => {});
    await askAccount(env, owner, "enter", { hash: await hashOf(token), email: someone.email });
    return go(next, done, cookie(SESSION, `${owner}.${token}`, SESSION_AGE / 1000));
  },
});
