import { accountOf, type Allowance } from "./account";
import type { Device } from "./apps";
import { isIn } from "./blocked";
import { askPage, type Asked, backTo, isSealed, lostPage, packAsked, readAsked, unpackAsked } from "./connect";
import { askDepot } from "./depot";
import { askGoogle, base64url, challengeOf, hashOf, type Provider, random, whoIs } from "./google";
import type { Env } from "./index";
import type { Stop } from "./limits";
import { makeToken, isOurs, type Purpose } from "./seal";
import { CLOSED_AGE, SESSION_AGE, type Session } from "./sessions";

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
  /** Kullanım; yalnız bu bilgisayardaki deneme defterinde yoktur. */
  allowance?: Allowance;
  /** Hesabı sahip kapatmış; yalnız `CLOSED_WORKS` yapılabilir. */
  closed?: true;
}
/** İstenen iş ve alan; kullanım buna göre sayılır. */
export interface About {
  work: string;
  space: string | null;
}
export interface Door {
  /** Tarayıcı: yalnız çereze bakar. */
  who(request: Request, env: Env, about?: About): Promise<Person | null>;
  /** Bağlanmış uygulama: yalnız `Authorization` başlığına bakar. */
  app(request: Request, env: Env, about?: About): Promise<Person | null>;
  /** Kapatılmış hesabın dar oturumu: yalnız kendi çerezine bakar. Yalnız `CLOSED_WORKS` için sorulur. */
  closed(request: Request, env: Env, about: About): Promise<Person | null>;
  /** `/auth/...` adresleri. */
  answer(request: Request, env: Env): Promise<Response>;
}

const SESSION = "__Host-mindfern";
/** Kapatılmış hesabın dar oturumu. Ayrı çerez ve ayrı mühür: biri öbürünün yerine hiçbir zaman geçmez. */
const CLOSED = "__Host-mindfern-kapali";
const ASKED = "__Host-mindfern-giris";
/** Hesaba bağlanmak isteyen uygulamanın isteği; araya Google girişi girebilir. */
const LINKING = "__Host-mindfern-bagla";
/** Google'da hesap seçmek için verilen süre. */
const PATIENCE = 10 * 60;

/** `__Host-`: tarayıcı bu çerezi yalnız https'te ve yalnız bu ad için kabul eder. */
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
export const FORGET = cookie(SESSION, "", 0);
export const FORGET_CLOSED = cookie(CLOSED, "", 0);

function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const at = part.indexOf("=");
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

const isListed = ({ ALLOWED_EMAILS }: Env, email: string) => isIn(ALLOWED_EMAILS, email);
/**
 * `acik`: herkes girer. `mevcut`: hesabı olan girer, yeni hesap açılmaz; açıldıktan sonraki fren budur. Başka her değer,
 * boş ve yanlış yazılmış olanlar da, kapalıdır: yalnız izin listesindekiler girer, listede kimse yoksa kimse giremez.
 */
const isOpen = ({ OPEN_TO_ALL }: Env) => OPEN_TO_ALL === "acik";
const isOpenToOld = (env: Env) => isOpen(env) || env.OPEN_TO_ALL === "mevcut";
/** Bu adresle girilebilir mi? Yeni hesap açılıp açılamayacağına `findOwner` bakar. Sahibin kapattığı hesap hiçbir durumda giremez. */
export const allowed = (env: Env, email: string) => !isIn(env.BLOCKED_EMAILS, email) && (isOpenToOld(env) || isListed(env, email));

/** Hesap ve belirteç: çerezde, uygulamanın başlığında ve kodunda aynı biçimdedir ama hiçbiri öbürünün yerine geçmez. */
const TOKEN = /^([0-9a-f]{64})\.([\w-]{43})$/;
/** Uygulamayla konuşmanın sürümü. */
export const APP_VERSION = "1";
/** Tarayıcının kendi koyduğu başlıklar; uygulamadan gelen istekte hiçbiri olmaz. */
export const fromBrowser = (headers: Headers) => [...headers.keys()].some((name) => name === "cookie" || name === "origin" || name.startsWith("sec-fetch-"));

/**
 * Mühür gelmeden önce verilmiş belirteçler bu ana kadar geçer: girmiş tarayıcılar ve bağlı bilgisayarlar o sürüm
 * yüklenince düşmesin. Yeni verilen her belirteç mühürlü olduğundan, mühürsüzü ancak o günden kalmış bir kayıtla
 * eşleşebilir. Bu tarihten sonra buna bağlı kod kaldırılabilir.
 */
export const OLD_UNTIL = Date.UTC(2027, 3, 1);
interface Token {
  owner: string;
  token: string;
  hash: string;
  /** Mührü yok; geçip geçmeyeceğini yalnız hesaptaki kayıt söyler. */
  old: boolean;
}
/** Belirteci okur. Mührü tutmayan, hiçbir nesneye sorulmadan reddedilir. */
async function readToken(text: string, { GOOGLE_CLIENT_SECRET }: Env, purpose: Purpose): Promise<Token | undefined> {
  const [, owner, token] = TOKEN.exec(text) ?? [];
  if (!owner || !token) return undefined;
  const old = !(await isOurs(GOOGLE_CLIENT_SECRET, purpose, owner, token));
  // Bağlanma kodu iki dakika yaşar, dar oturum da mühürle birlikte geldi; ikisinin eskisi olmaz.
  if (old && (purpose === "kod" || purpose === "kapali" || Date.now() >= OLD_UNTIL)) return undefined;
  return { owner, token, hash: await hashOf(token), old };
}
const readSession = (request: Request, env: Env) => readToken(cookieOf(request, SESSION) ?? "", env, "oturum");
async function askAccount<T>(env: Env, owner: string, work: string, body: object): Promise<T> {
  const answer = await accountOf(env, owner).fetch(new Request(`https://hesap/session/${work}`, { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify(body) }));
  if (!answer.ok) throw new Error("hesap yanıt vermedi");
  return (await answer.json()) as T;
}
/*
 * Bütün hakkı bitmiş hesapların istekleri, gün dönene kadar nesnelere sorulmadan geri çevrilir. Yalnız bu Worker
 * kopyasının belleğindedir; unutulursa hesap nesnesi yine aynı yanıtı verir.
 */
const resting = new Map<string, Stop>();
const MOST_RESTING = 1000;
/*
 * Mühürsüz belirtecin uydurma olup olmadığı ancak hesaba sorulunca anlaşılır ve her soru ücretsiz haktan yer. Tutmayanlar
 * bu yüzden sayılır: süre içinde bu kadarı geçince tanınmayan mühürsüz belirteç sorulmaz, "biraz sonra" denir. Oturum
 * kapandı denmez, çünkü gelen gerçekten eski bir oturum da olabilir. Bir kez tanınan bundan etkilenmez.
 */
const old = { known: new Set<string>(), misses: 0, since: 0 };
export const OLD_MISSES = { most: 5, within: 10 * 60 * 1000 };
/** Mühürlü ama oturumu kapanmış belirteçler: bir daha açılmaz, o yüzden yeniden sorulmaz. */
const closed = new Set<string>();
/**
 * Sahibin kapattığı hesaplar: tam oturumları ve uygulamaları hesaba dakikada bir sorulur, arada sorulmadan geri çevrilir.
 * Süresi kısadır; kapatma kalkınca hesap nesnesi yeni listeyi biraz geç görse de kişi dışarıda kalmaz.
 */
const blocked = new Map<string, number>();
/** Hakkı dolmuş dar oturumun kimliği. Ekran açılabilsin diye `me` yanıtlanır; hesaba en çok dakikada bir sorulur. */
const seen = new Map<string, { session: object; until: number }>();
const SEEN_FOR = 60_000;
/** Şimdi bakılamıyor; biraz sonra yeniden denenmeli. */
export class NotNow extends Error {}

type Check = "check" | "checkApp" | "checkClosed";
async function check<T extends { email: string; until: number }>(env: Env, token: Token, work: Check, about?: About): Promise<(T & Allowance) | null> {
  if (!token.old || old.known.has(token.hash)) return ask(env, token, work, about);
  if (Math.abs(Date.now() - old.since) > OLD_MISSES.within) [old.misses, old.since] = [0, Date.now()];
  if (old.misses >= OLD_MISSES.most) throw new NotNow("eski oturuma şimdi bakılamıyor");
  // Yanıt gelmeden sayılır: aynı anda gelenler sınırı aşamasın.
  old.misses++;
  const session = await ask<T>(env, token, work, about);
  if (session) {
    old.misses--;
    if (old.known.size >= MOST_RESTING) old.known.clear();
    old.known.add(token.hash);
  }
  return session;
}
async function ask<T extends { email: string; until: number }>(env: Env, { owner, hash }: Token, work: Check, about?: About): Promise<(T & Allowance) | null> {
  const narrow = work === "checkClosed";
  if (!narrow && env.BLOCKED_EMAILS && (blocked.get(owner) ?? 0) > Date.now()) return null;
  const stop = resting.get(owner);
  const isResting = !!stop && stop.until > Date.now();
  const asksWho = narrow && about?.work === "me";
  const known = asksWho && isResting ? seen.get(hash) : undefined;
  if (known && known.until > Date.now()) return known.session as T & Allowance;
  // Çıkmak ve hesabı silmek her zaman hesaba sorulur.
  if (isResting && about && !asksWho && about.work !== "signOut" && about.work !== "deleteAccount") throw new Resting(stop);
  if (closed.has(hash)) return null;
  const session = await askAccount<(T & Allowance) | null | false>(env, owner, work, { hash, ...about });
  // `false`: hesabı sahip kapatmış. Oturum durur, listeden çıkınca yine geçer. Dar oturumda tersi: kapatma kalkmış.
  if (session === false) {
    if (narrow) return null;
    if (blocked.size >= MOST_RESTING) blocked.clear();
    blocked.set(owner, Date.now() + SEEN_FOR);
    return null;
  }
  if (!session) {
    if (closed.size >= MOST_RESTING) closed.clear();
    closed.add(hash);
  }
  if (session?.stop?.what === "all") {
    if (resting.size >= MOST_RESTING) resting.clear();
    resting.set(owner, session.stop);
    if (asksWho) {
      if (seen.size >= MOST_RESTING) seen.clear();
      seen.set(hash, { session, until: Math.min(session.until, Date.now() + SEEN_FOR) });
    }
  }
  return session;
}
/** Hakkı bitmiş hesabın isteği; oturumuna bakılmadan geri çevrildi. */
export class Resting extends Error {
  constructor(readonly stop: Stop) {
    super("bugünkü hak doldu");
  }
}
/** `null` bütün cihazlardır. */
export const signOut = (env: Env, owner: string, hash: string | null) => askAccount(env, owner, "leave", { hash });

export const signOutApp = (env: Env, owner: string, hash: string) => askAccount(env, owner, "leaveApp", { hash });
export const signOutClosed = (env: Env, owner: string, hash: string) => askAccount(env, owner, "leaveClosed", { hash });
export const devicesOf = (env: Env, owner: string) => askAccount<Device[]>(env, owner, "devices", {});
/** Bağlı bir bilgisayarı kimliğiyle çıkarır; kalanları verir. */
export const leaveDevice = (env: Env, owner: string, id: unknown) => askAccount<Device[]>(env, owner, "leaveDevice", { id });

const APPROVE = "/auth/app";
/** Girişten sonra yalnız bu sitenin bir sayfasına dönülür (`src/shell/address.ts`teki adresler ya da onay sayfası). */
const safePlace = (path: string | null) => (path === APPROVE ? path : path && /^(?:\/a\/[a-z0-9-]{1,40})?(?:\/s\/[\w-]{1,200})?$/.test(path) ? path : "/");

function go(to: string, ...cookies: string[]): Response {
  return send(302, to, cookies);
}
function send(status: 302 | 303, to: string, cookies: string[] = []): Response {
  const headers = new Headers({ location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" });
  for (const each of cookies) headers.append("set-cookie", each);
  return new Response(null, { status, headers });
}
/** Uygulamaya döner; istek bitmiştir. */
const back = (asked: Asked, said: Record<string, string>) => send(303, backTo(asked, said), [cookie(LINKING, "", 0)]);

/** Onay sayfası ve düğmeleri. */
async function approve(door: Door, request: Request, env: Env): Promise<Response> {
  const { origin, search, searchParams } = new URL(request.url);
  if (request.method === "GET" && search) {
    const asked = readAsked(searchParams);
    // İstek çerezde bekler; adreste kalmaz.
    return asked ? go(APPROVE, cookie(LINKING, packAsked(asked), PATIENCE)) : lostPage(request);
  }
  if (request.method !== "GET" && request.method !== "POST") return new Response(null, { status: 405 });
  if (request.method === "POST" && (request.headers.get("origin") !== origin || request.headers.get("content-type") !== "application/x-www-form-urlencoded" || !(Number(request.headers.get("content-length") ?? Number.NaN) <= 1000))) return new Response(null, { status: 403 });
  const asked = unpackAsked(cookieOf(request, LINKING));
  if (!asked) return lostPage(request);
  const person = await door.who(request, env).catch((error) => {
    // Şimdi bakılamayan eski oturum yerine yeniden girilir.
    if (error instanceof NotNow) return null;
    throw error;
  });
  const token = (await readSession(request, env))?.token;
  // Formdan sonra Google'a geçilmez: sayfanın `form-action` kuralı onu keser. Kişi uygulamadan yeniden başlar.
  if (!person?.email || !token) return request.method === "GET" ? go(`/auth/google?next=${APPROVE}`) : lostPage(request);
  if (request.method === "GET") {
    const page = await askPage(request, person, token, asked);
    if (person.cookie) page.headers.append("set-cookie", person.cookie);
    return page;
  }
  const form = new URLSearchParams(await request.text());
  // Bu arada başka hesap açıldıysa ya da başka bir istek geldiyse kişi yenisini görmeden onaylamış olmaz.
  if (!(await isSealed(form.get("key"), token, asked))) return send(303, APPROVE);
  if (form.get("answer") !== "yes") return back(asked, { error: "access_denied" });
  const code = await makeToken(env.GOOGLE_CLIENT_SECRET!, "kod", person.owner);
  await askAccount(env, person.owner, "grant", { hash: await hashOf(code), challenge: asked.challenge, email: person.email });
  return back(asked, { code: `${person.owner}.${code}` });
}

/** Uygulama kodu oturuma çevirir. Tarayıcıdan çağrılamaz. */
async function exchange(request: Request, env: Env): Promise<Response> {
  const say = (status: number, body: object) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const no = (status: number, kind: string) => say(status, { kind, message: "" });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (fromBrowser(request.headers) || request.headers.get("content-type") !== "application/json") return no(403, "other");
  if (request.headers.get("x-app") !== APP_VERSION) return no(400, "oldApp");
  if (!(Number(request.headers.get("content-length") ?? Number.NaN) <= 2000)) return no(413, "invalid");
  const { code, verifier, name } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const asked = typeof code === "string" ? await readToken(code, env, "kod") : undefined;
  if (!asked || typeof verifier !== "string" || !/^[\w-]{43}$/.test(verifier)) return no(400, "invalid");
  const { owner } = asked;
  const granted = await askAccount<{ email: string } | null>(env, owner, "redeem", { hash: asked.hash, challenge: await challengeOf(verifier) });
  // Onaydan sonra izin listesinden çıkarılan da giremez.
  if (!granted || !allowed(env, granted.email)) return no(401, "signedOut");
  const token = await makeToken(env.GOOGLE_CLIENT_SECRET!, "uygulama", owner);
  const called = typeof name === "string" ? name.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60) : "";
  await askAccount(env, owner, "enterApp", { hash: await hashOf(token), id: crypto.randomUUID(), email: granted.email, name: called || "Mac" });
  return say(200, { who: owner, email: granted.email, token: `${owner}.${token}` });
}

/**
 * Kişinin hesabı. Yeni gelene rastgele bir kimlik verilir: hesabını silen kişi yeniden girince eskisiyle hiç ilgisi
 * olmayan boş bir hesap açılır, eskisinin silinmesi arkada sürebilir. İlk hesapların kimliği kişiden türemişti; onlar
 * tanınır ve olduğu gibi kalır. Yeni hesaba yer yoksa ya da yeni hesap alınmıyorsa `null`; kişi kapatılmış hesabını silmişse `false`.
 */
async function findOwner(env: Env, person: string, email: string): Promise<string | null | false> {
  const known = await askDepot<string | null>(env, "ownerOf", { person });
  if (known) return known;
  const old = await askAccount<boolean>(env, person, "lives", {});
  const fresh = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return askDepot<string | null | false>(env, "join", { person, owner: old ? person : fresh, free: old || isListed(env, email), shut: !old && !isOpen(env) && !isListed(env, email) });
}

/** Kişinin var olan hesabı; yoksa açılmaz. */
const ownerOf = async (env: Env, person: string) => (await askDepot<string | null>(env, "ownerOf", { person })) ?? ((await askAccount<boolean>(env, person, "lives", {})) ? person : null);

export const deleteAccount = (env: Env, owner: string) => askAccount<boolean>(env, owner, "deleteAccount", {});

export const googleDoor = (google: Provider): Door => ({
  async who(request, env, about) {
    const found = await readSession(request, env);
    if (!found) return null;
    const { owner, token, hash } = found;
    const session = await check<Session>(env, found, "check", about);
    // İzin listesinden çıkarılan, açık oturumuyla da giremez.
    if (!session || !allowed(env, session.email)) return null;
    return { owner, email: session.email, session: hash, until: session.until, allowance: session, ...(session.renewed && { cookie: cookie(SESSION, `${owner}.${token}`, SESSION_AGE / 1000) }) };
  },

  async app(request, env, about) {
    const found = await readToken(/^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "", env, "uygulama");
    if (!found) return null;
    const { owner, hash } = found;
    const session = await check<{ email: string; until: number }>(env, found, "checkApp", about);
    return session && allowed(env, session.email) ? { owner, email: session.email, session: hash, until: session.until, allowance: session } : null;
  },

  async closed(request, env, about) {
    const found = await readToken(cookieOf(request, CLOSED) ?? "", env, "kapali");
    if (!found) return null;
    const { owner, hash } = found;
    // Hesabın hâlâ kapalı olduğuna hesap nesnesi her istekte bakar.
    const session = await check<{ email: string; until: number }>(env, found, "checkClosed", about);
    return session && { owner, email: session.email, session: hash, until: session.until, allowance: session, closed: true };
  },

  async answer(request, env) {
    const { pathname, origin, searchParams } = new URL(request.url);
    if (pathname === APPROVE) return approve(this, request, env);
    if (pathname === "/auth/token") return exchange(request, env);
    if (request.method !== "GET") return new Response(null, { status: 405 });
    const client = { id: env.GOOGLE_CLIENT_ID ?? "", secret: env.GOOGLE_CLIENT_SECRET ?? "" };
    const here = `${origin}/auth/callback`;
    if (pathname === "/auth/google") {
      if (!client.id || !client.secret) return go("/?giris=olmadi");
      const asked = { state: random(), nonce: random(), verifier: random() };
      const kept = base64url(new TextEncoder().encode(JSON.stringify([asked.state, asked.nonce, asked.verifier, safePlace(searchParams.get("next"))])));
      return go(await askGoogle(google, client, here, asked), cookie(ASKED, kept, PATIENCE));
    }
    if (pathname !== "/auth/callback") return new Response(null, { status: 404 });

    const done = cookie(ASKED, "", 0);
    /** Girilemedi. Uygulama bekliyorsa neden ona da söylenir. */
    const fail = (why: "olmadi" | "izinsiz" | "dolu", place?: string) => {
      const asked = place === APPROVE ? unpackAsked(cookieOf(request, LINKING)) : undefined;
      if (!asked) return go(`/?giris=${why}`, done);
      const answer = back(asked, { error: why === "olmadi" ? "failed" : "not_allowed" });
      answer.headers.append("set-cookie", done);
      return answer;
    };
    let someone: Awaited<ReturnType<typeof whoIs>>;
    let next: string | undefined;
    try {
      const kept = cookieOf(request, ASKED);
      const [state, nonce, verifier, place] = JSON.parse(atob((kept ?? "").replaceAll("-", "+").replaceAll("_", "/"))) as string[];
      const code = searchParams.get("code");
      // Girişi bu tarayıcı başlatmadıysa kod kullanılmaz.
      if (!state || !nonce || !verifier || searchParams.get("state") !== state) throw new Error("state");
      next = safePlace(place ?? null);
      if (!code) return go(next === APPROVE ? next : "/", done);
      someone = await whoIs(google, client, here, code, verifier, nonce);
    } catch (error) {
      console.error("giriş olmadı", (error as Error).name);
      return fail("olmadi", next);
    }
    const comeIn = async () => {
      const { email } = someone;
      const person = await hashOf(`google:${someone.sub}`);
      // Bu tarayıcıdaki eski oturum açık kalmaz; onun sekmeleri de kapanır.
      const leaveOld = async () => {
        const old = await readSession(request, env);
        if (old) await signOut(env, old.owner, old.hash).catch(() => {});
      };
      /** Sahibin kapattığı hesap: kişi kim olduğunu az önce kanıtladı, yalnız dar oturum alır. Uygulama bağlanamaz; hesabı olmayana hesap açılmaz. */
      const enterClosed = async (owner: string | null) => {
        if (!owner || next === APPROVE) return fail("izinsiz", next);
        const token = await makeToken(client.secret, "kapali", owner);
        if (!(await askAccount<boolean | null>(env, owner, "enterClosed", { hash: await hashOf(token), email, person }))) return fail("izinsiz", next);
        await leaveOld();
        return go("/", done, FORGET, cookie(CLOSED, `${owner}.${token}`, CLOSED_AGE / 1000));
      };
      if (isIn(env.BLOCKED_EMAILS, email) || isIn(env.BLOCKED_EMAILS, person)) return enterClosed(await ownerOf(env, person));
      if (!allowed(env, email)) return fail("izinsiz", next);
      let owner = await findOwner(env, person, email);
      if (!owner) return fail(owner === false ? "izinsiz" : "dolu", next);
      await leaveOld();
      const enter = async (owner: string) => {
        const token = await makeToken(client.secret, "oturum", owner);
        const entered = await askAccount<boolean | null>(env, owner, "enter", { hash: await hashOf(token), email, person });
        // `false`: hesap, eski adresiyle kapatılmış.
        return entered === false ? false : entered ? token : undefined;
      };
      let token = await enter(owner);
      if (token === undefined) {
        // Hesap tam o sırada siliniyordu ve listeden daha düşmemişti; yerine yenisi açılır.
        await askDepot(env, "leave", { owner });
        owner = await findOwner(env, person, email);
        if (owner === false) return fail("izinsiz", next);
        token = owner ? await enter(owner) : undefined;
        if (token === undefined) return fail("olmadi", next);
      }
      if (token === false) return enterClosed(owner);
      return go(next, done, cookie(SESSION, `${owner}.${token}`, SESSION_AGE / 1000), ...(cookieOf(request, CLOSED) === undefined ? [] : [FORGET_CLOSED]));
    };
    return comeIn().catch((error) => {
      // Hesap ya da depo yanıt vermediyse kişi hata sayfası değil, giriş ekranını görür.
      console.error("giriş olmadı", (error as Error).name);
      return fail("olmadi", next);
    });
  },
});
