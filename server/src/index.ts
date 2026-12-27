import { Account, accountOf, notebookOf } from "./account";
import { Depot } from "./depot";
import { APP_VERSION, devicesOf, type Door, FORGET, fromBrowser, googleDoor, leaveDevice, signOut, signOutApp } from "./door";
import { answerOf } from "./durable";
import { MAX_FILE, serveFile } from "./files";
import { GOOGLE } from "./google";
import { Notebook } from "./notebook";
import { readOutside } from "./outside";
import { isSpaceId } from "./spaces";
import { isAccountWork, isAppWork, isFileWork, isNotebookWork, isSessionWork } from "./works";

export { Account, Depot, Notebook };

export interface Env {
  NOTEBOOK: DurableObjectNamespace;
  ACCOUNT: DurableObjectNamespace;
  /** Dosyaların yer hesabı. */
  DEPOT: DurableObjectNamespace;
  /** Dosyaların kendileri; depo herkese kapalıdır. */
  FILES: R2Bucket;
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
/** Resim, ses ve video etiketleri ile `fetch`. Adres çubuğundan, çerçeveden ya da başka siteden istenen dosya verilmez. */
const shownInPage = (headers: Headers) => (headers.get("sec-fetch-site") ?? "same-origin") === "same-origin" && ["image", "video", "audio", "empty"].includes(headers.get("sec-fetch-dest") ?? "empty");
const no = (status: number, message: string, kind = "other") => Response.json({ kind, message }, { status, headers: { "cache-control": "no-store" } });

/** Sunucu. Kimin geldiğini `door` söyler; canlıda bu yalnız Google girişidir (`server/local` depoda ama canlı derlemede yoktur). */
export const serve = (door: Door) => ({
  async fetch(request: Request, env: Env): Promise<Response> {
    const { origin, pathname, searchParams, search } = new URL(request.url);
    if (pathname.startsWith("/auth/")) return door.answer(request, env);
    const [, api, work, more, deeper] = pathname.split("/");
    const file = work === "file";
    if (api !== "api" || !work || (more !== undefined) !== file || deeper !== undefined || !(isAccountWork(work) || isNotebookWork(work) || isFileWork(work) || isSessionWork(work))) return no(404, "bulunamadı");
    const live = work === "live";
    if (file ? request.method !== "GET" && request.method !== "HEAD" : request.method !== (live ? "GET" : "POST")) return no(405, "yöntem uygun değil");
    // İki ayrı yol vardır: tarayıcı çereziyle, bağlanmış uygulama `Authorization` başlığıyla gelir. Biri tutmazsa öbürü denenmez.
    const app = request.headers.has("authorization");
    if (app) {
      if (fromBrowser(request.headers)) return no(403, "istek reddedildi");
      if (!isAppWork(work)) return no(404, "bulunamadı");
      if (request.headers.get("x-app") !== APP_VERSION) return no(400, "uygulama eski", "oldApp");
    // Resim etiketi kaynağını söylemez; onun yerine tarayıcının isteği nereden yaptığını söyleyen başlıklara bakılır.
    } else if (file ? !shownInPage(request.headers) || (request.headers.get("origin") ?? origin) !== origin : request.headers.get("origin") !== origin) {
      return no(403, "istek reddedildi");
    }
    const adding = work === "addFile";
    if (!file && (live ? request.headers.get("upgrade") !== "websocket" : request.headers.get("content-type") !== (adding ? "application/octet-stream" : "application/json"))) return no(403, "istek reddedildi");

    const person = await (app ? door.app(request, env) : door.who(request, env));
    if (!person) return no(401, "giriş yapılmamış", "signedOut");
    const { owner, email, session, until } = person;
    // Sekme hangi hesapla açıldıysa onu söyler. O sırada bu tarayıcıda başka hesaba geçildiyse yazdığı oraya gitmez.
    const meant = !app && (live || file) ? searchParams.get("who") : request.headers.get("x-person");
    if (meant !== owner && !(work === "me" && meant === null && !app)) return no(401, "bu tarayıcıda başka hesap açık", "signedOut");
    if (!live && !file) {
      const size = Number(request.headers.get("content-length") ?? Number.NaN);
      if (!(size <= (work === "restore" ? MAX_RESTORE : adding ? MAX_FILE : MAX_BODY))) return no(413, "istek çok büyük", "invalid");
    }

    const answered = (answer: Response, cookie = person.cookie) => {
      if (!cookie || answer.status === 101) return answer;
      const headers = new Headers(answer.headers);
      headers.append("set-cookie", cookie);
      return new Response(answer.body, { status: answer.status, headers });
    };
    if (work === "me") return answered(Response.json({ who: owner, email }, { headers: { "cache-control": "no-store" } }));
    if (work === "devices" || work === "leaveDevice") {
      const { id } = ((await request.json().catch(() => null)) ?? {}) as { id?: unknown };
      return answered(Response.json(work === "devices" ? await devicesOf(env, owner) : await leaveDevice(env, owner, id), { headers: { "cache-control": "no-store" } }));
    }
    if (work === "signOut") {
      const { everywhere } = ((await request.json().catch(() => null)) ?? {}) as { everywhere?: unknown };
      if (app) {
        // Uygulama yalnız kendi oturumunu kapatabilir.
        if (everywhere) return no(403, "istek reddedildi");
        await signOutApp(env, owner, session);
        return Response.json(null);
      }
      await signOut(env, owner, everywhere === true ? null : session);
      return answered(Response.json(null), FORGET);
    }

    if (work === "outside") {
      return answered(
        await answerOf(async () => {
          const { url, kind } = ((await request.json()) ?? {}) as { url?: unknown; kind?: unknown };
          return readOutside(url, kind, new URL(origin).hostname);
        }),
      );
    }

    // Nesnelere yalnız gerekenler gider; çerez ve dışarıdan verilmiş `x-` başlıkları gitmez.
    const headers = new Headers({ "x-owner": owner, "x-session": session, "x-until": String(Math.min(until, Date.now() + LONGEST_LIVE)) });
    // Defter, uygulamadan gelen kaydı daha dar bir listeyle alır.
    if (app) headers.set("x-app", APP_VERSION);
    for (const name of ["content-type", "content-length"]) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!);
    if (adding) for (const name of ["x-digest", "x-name"]) headers.set(name, request.headers.get(name) ?? "");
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
    if (file) return answered(await serveFile(request, env, owner, space, more!));
    headers.set("x-space", space);
    return answered(await notebookOf(env, owner, space).fetch(new Request(`${origin}/api/${work}${search}`, new Request(request, { headers }))));
  },
});

export default serve(googleDoor(GOOGLE));
