import { Account, accountOf, notebookOf } from "./account";
import { type Door, FORGET, googleDoor, signOut } from "./door";
import { GOOGLE } from "./google";
import { Notebook } from "./notebook";
import { isSpaceId } from "./spaces";
import { isAccountWork, isNotebookWork, isSessionWork } from "./works";

export { Account, Notebook };

export interface Env {
  NOTEBOOK: DurableObjectNamespace;
  ACCOUNT: DurableObjectNamespace;
  /* Üçü de `wrangler secret put` ile girilir, depoda durmaz. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Girebilecek hesaplar, virgülle ayrılmış. */
  ALLOWED_EMAILS?: string;
}

/** Satır sınırı 8 MB; bir istekte birkaç küçük değişiklik de gelebilir. */
const MAX_BODY = 16_000_000;
/** Yedek dosyası bellekte açılır; Durable Object'in 128 MB belleği var. */
const MAX_RESTORE = 32_000_000;
/** Açık sekmenin haber bağlantısı bundan uzun sürmez; yeniden bağlanırken oturuma yine bakılır. */
const LONGEST_LIVE = 24 * 60 * 60 * 1000;
const no = (status: number, message: string, kind = "other") => Response.json({ kind, message }, { status, headers: { "cache-control": "no-store" } });

/** Sunucu. Kimin geldiğini `door` söyler; canlıda bu yalnız Google girişidir (`server/local` depoda ama canlı derlemede yoktur). */
export const serve = (door: Door) => ({
  async fetch(request: Request, env: Env): Promise<Response> {
    const { origin, pathname, searchParams, search } = new URL(request.url);
    if (pathname.startsWith("/auth/")) return door.answer(request, env);
    const [, api, work, more] = pathname.split("/");
    if (api !== "api" || !work || more !== undefined || !(isAccountWork(work) || isNotebookWork(work) || isSessionWork(work))) return no(404, "bulunamadı");
    const live = work === "live";
    if (request.method !== (live ? "GET" : "POST")) return no(405, "yöntem uygun değil");
    if (request.headers.get("origin") !== origin) return no(403, "istek reddedildi");
    if (live ? request.headers.get("upgrade") !== "websocket" : request.headers.get("content-type") !== "application/json") return no(403, "istek reddedildi");

    const person = await door.who(request, env);
    if (!person) return no(401, "giriş yapılmamış", "signedOut");
    const { owner, email, session, until } = person;
    // Sekme hangi hesapla açıldıysa onu söyler. O sırada bu tarayıcıda başka hesaba geçildiyse yazdığı oraya gitmez.
    const meant = live ? searchParams.get("who") : request.headers.get("x-person");
    if (meant !== owner && !(work === "me" && meant === null)) return no(401, "bu tarayıcıda başka hesap açık", "signedOut");
    if (!live) {
      const size = Number(request.headers.get("content-length") ?? Number.NaN);
      if (!(size <= (work === "restore" ? MAX_RESTORE : MAX_BODY))) return no(413, "istek çok büyük", "invalid");
    }

    const answered = (answer: Response, cookie = person.cookie) => {
      if (!cookie || answer.status === 101) return answer;
      const headers = new Headers(answer.headers);
      headers.append("set-cookie", cookie);
      return new Response(answer.body, { status: answer.status, headers });
    };
    if (work === "me") return answered(Response.json({ who: owner, email }, { headers: { "cache-control": "no-store" } }));
    if (work === "signOut") {
      const { everywhere } = ((await request.json().catch(() => null)) ?? {}) as { everywhere?: unknown };
      await signOut(env, owner, everywhere === true ? null : session);
      return answered(Response.json(null), FORGET);
    }

    // Nesnelere yalnız gerekenler gider; çerez ve dışarıdan verilmiş `x-` başlıkları gitmez.
    const headers = new Headers({ "x-owner": owner, "x-session": session, "x-until": String(Math.min(until, Date.now() + LONGEST_LIVE)) });
    for (const name of ["content-type", "content-length"]) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!);
    if (live) for (const [name, value] of request.headers) if (name === "upgrade" || name === "connection" || name.startsWith("sec-websocket-")) headers.set(name, value);
    const account = accountOf(env, owner);
    if (isAccountWork(work)) return answered(await account.fetch(new Request(request, { headers })));

    let space = searchParams.get("space");
    if (space !== null && !isSpaceId(space)) return no(404, "böyle bir alan yok");
    if (work === "open" || work === "look") {
      const where = await account.fetch(new Request(`${origin}/where`, { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify({ space }) }));
      if (!where.ok) return where;
      const found = (await where.json()) as { space: string; shared: unknown };
      if (work === "look" && found.space !== space) return no(404, "böyle bir alan yok");
      space = found.space;
      headers.set("x-space", space);
      headers.delete("content-length");
      return answered(await notebookOf(env, owner, space).fetch(new Request(`${origin}/api/${work}`, { method: "POST", headers, body: JSON.stringify({ shared: found.shared }) })));
    }
    if (space === null) return no(404, "alan belirtilmedi");
    headers.set("x-space", space);
    return answered(await notebookOf(env, owner, space).fetch(new Request(`${origin}/api/${work}${search}`, new Request(request, { headers }))));
  },
});

export default serve(googleDoor(GOOGLE));
