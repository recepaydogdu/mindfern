import { Account, accountOf, notebookOf } from "./account";
import { bodyOf, hold, PATIENCE, Slow, within } from "./body";
import { Depot } from "./depot";
import { APP_VERSION, deleteAccount, devicesOf, type Door, FORGET, FORGET_CLOSED, fromBrowser, googleDoor, leaveDevice, NotNow, Resting, signOut, signOutApp, signOutClosed } from "./door";
import { answerOf, tired } from "./durable";
import { MAX_FILE, serveFile } from "./files";
import { GOOGLE } from "./google";
import type { Stop } from "./limits";
import { Notebook } from "./notebook";
import { readOutside } from "./outside";
import { handBack, SHARED } from "./share";
import { isSpaceId } from "./spaces";
import { isAccountWork, isAppWork, isClosedWork, isFileWork, isNotebookWork, isSessionWork, type Work } from "./works";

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
  /**
   * Kapatılmış hesaplar, virgülle ayrılmış: e-posta adresi ya da Google numarasının özeti (`google:<numara>`, sha256).
   * Hesabın bir kez girdiği her adres tutar; adresini değiştiren de giremez. Açık oturumu geçmez, hiçbir şeyi silinmez.
   * Kişi Google ile yeniden girince yalnız notlarını indirebilir ve hesabını silebilir (`CLOSED_WORKS`).
   * Kişisel olduğundan `wrangler secret put` ile girilir.
   */
  BLOCKED_EMAILS?: string;
  /**
   * Bildirimlerin imza anahtarı (`scripts/push-key.mjs` üretir, `wrangler secret put` ile girilir). Yoksa bildirim
   * özelliği hiç görünmez. Değişirse her cihaz uygulamayı bir sonraki açışında kendiliğinden yeniden kaydolur.
   */
  PUSH_PRIVATE_KEY?: string;
  /** Herkese açma anahtarı: `acik`, `mevcut` ya da `kapali` (`door.ts`, `wrangler.jsonc`). */
  OPEN_TO_ALL?: string;
}

/** Satır sınırı 8 MB; bir istekte birkaç küçük değişiklik de gelebilir. */
const MAX_BODY = 16_000_000;
/** Açık sekmenin haber bağlantısı bundan uzun sürmez; yeniden bağlanırken oturuma yine bakılır. */
const LONGEST_LIVE = 24 * 60 * 60 * 1000;
/** Yazma hakkı bitince duran işler. Okumak, silmek ve alan değiştirmek sürer. */
const STOPPABLE = new Set<string>(["apply", "restore", "add", "change", "addFile", "pushOn", "pushTest"] satisfies Work[]);
/** Hakkı biten de çıkabilir ve hesabını silebilir. */
const ALWAYS = new Set<string>(["signOut", "deleteAccount"] satisfies Work[]);
const isStopped = ({ what }: Stop, work: string) => !ALWAYS.has(work) && (what === "write" ? STOPPABLE.has(work) || work === "clean" : what === "all" || work === "outside");
/** Resim, ses ve video etiketleri ile `fetch`. Adres çubuğundan, çerçeveden ya da başka siteden istenen dosya verilmez. */
const shownInPage = (headers: Headers) => (headers.get("sec-fetch-site") ?? "same-origin") === "same-origin" && ["image", "video", "audio", "empty"].includes(headers.get("sec-fetch-dest") ?? "empty");
const no = (status: number, message: string, kind = "other") => Response.json({ kind, message }, { status, headers: { "cache-control": "no-store" } });

/** Okunmadan bırakılan gövde, tarayıcıda bağlantı kopmuş gibi görünür; neden durulduğu anlaşılmazdı. */
async function drain(request: Request) {
  if (request.body && !request.bodyUsed) await within(PATIENCE.first, request.body.pipeTo(new WritableStream())).catch(() => {});
}
/** Hak doldu. */
async function refuse(request: Request, { kind, until }: Stop, work: string): Promise<Response> {
  await drain(request);
  // Temizlik kendiliğinden istenir, kişiye söylenecek bir şey yoktur.
  return work === "clean" ? Response.json(null) : tired(kind, until);
}

/** Sunucu. Kimin geldiğini `door` söyler; canlıda bu yalnız Google girişidir (`server/local` depoda ama canlı derlemede yoktur). */
export const serve = (door: Door) => ({
  async fetch(request: Request, env: Env): Promise<Response> {
    const held: { drop?: () => void } = {};
    try {
      return await this.answer(request, env, held);
    } finally {
      held.drop?.();
    }
  },
  async answer(request: Request, env: Env, held: { drop?: () => void }): Promise<Response> {
    const { origin, pathname, searchParams, search } = new URL(request.url);
    if (pathname.startsWith("/auth/")) return door.answer(request, env);
    if (pathname === SHARED) return handBack(request);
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

    const about = { work, space: searchParams.get("space") };
    // Kapatılmış hesabın dar oturumuna yalnız listedeki işlerde bakılır; öbür işler için hiç girilmemiş gibidir.
    const inBrowser = async () => (await door.who(request, env, about)) ?? (isClosedWork(work) ? door.closed(request, env, about) : null);
    const person = await (app ? door.app(request, env, about) : inBrowser()).catch((error) => {
      if (error instanceof Resting) return error.stop;
      if (error instanceof NotNow) return undefined;
      throw error;
    });
    if (person === undefined) return Response.json({ kind: "other", message: "biraz sonra yeniden dene" }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "60" } });
    if (person && "what" in person) return refuse(request, person, work);
    if (!person) return no(401, "giriş yapılmamış", "signedOut");
    const { owner, email, session, until } = person;
    // Sekme hangi hesapla açıldıysa onu söyler. O sırada bu tarayıcıda başka hesaba geçildiyse yazdığı oraya gitmez.
    const meant = !app && (live || file) ? searchParams.get("who") : request.headers.get("x-person");
    if (meant !== owner && !(work === "me" && meant === null && !app)) return no(401, "bu tarayıcıda başka hesap açık", "signedOut");
    let body: ArrayBuffer | undefined;
    if (!live && !file) {
      const size = Number(request.headers.get("content-length") ?? Number.NaN);
      if (!(size <= (adding ? MAX_FILE : MAX_BODY))) return no(413, "istek çok büyük", "invalid");
      // Hakkı dolmuş kapatılmış hesap da ekranını açıp hesabını silebilsin; bunun sınırı `door.ts`tedir.
      const stop = person.closed && work === "me" ? undefined : person.allowance?.stop;
      if (stop && isStopped(stop, work)) return refuse(request, stop, work);
      try {
        held.drop = hold(owner, size);
        body = await bodyOf(request, size);
      } catch (error) {
        if (error instanceof Slow) {
          await drain(request);
          return error.answer();
        }
        return no(422, "istek okunamadı", "invalid");
      }
    } else if (person.allowance?.stop && isStopped(person.allowance.stop, work)) return refuse(request, person.allowance.stop, work);
    /** Gövdedeki JSON; okunamıyorsa boş. */
    const said = () => {
      try {
        return (JSON.parse(new TextDecoder().decode(body)) ?? {}) as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    const answered = (answer: Response, cookie = person.cookie) => {
      if (!cookie || answer.status === 101) return answer;
      const headers = new Headers(answer.headers);
      headers.append("set-cookie", cookie);
      return new Response(answer.body, { status: answer.status, headers });
    };
    if (work === "me") return answered(Response.json({ who: owner, email, ...(person.closed && { closed: true }) }, { headers: { "cache-control": "no-store" } }));
    if (work === "devices" || work === "leaveDevice") {
      const { id } = said();
      return answered(Response.json(work === "devices" ? await devicesOf(env, owner) : await leaveDevice(env, owner, id), { headers: { "cache-control": "no-store" } }));
    }
    if (work === "signOut") {
      const { everywhere } = said();
      if (person.closed) {
        // Dar oturum da yalnız kendini kapatabilir.
        if (everywhere) return no(403, "istek reddedildi");
        await signOutClosed(env, owner, session);
        return answered(Response.json(null), FORGET_CLOSED);
      }
      if (app) {
        // Uygulama yalnız kendi oturumunu kapatabilir.
        if (everywhere) return no(403, "istek reddedildi");
        await signOutApp(env, owner, session);
        return Response.json(null);
      }
      await signOut(env, owner, everywhere === true ? null : session);
      return answered(Response.json(null), FORGET);
    }

    if (work === "deleteAccount") {
      const { sure } = said();
      if (sure !== true) return no(400, "onay yok", "invalid");
      const answer = answered(Response.json({ done: await deleteAccount(env, owner) }, { headers: { "cache-control": "no-store" } }), person.closed ? FORGET_CLOSED : FORGET);
      // Tarayıcının sakladığı resim ve dosya kopyaları da silinir.
      answer.headers.set("clear-site-data", '"cache"');
      return answer;
    }

    if (work === "outside") {
      return answered(
        await answerOf(async () => {
          const { url, kind } = said();
          return readOutside(url, kind, new URL(origin).hostname);
        }),
      );
    }

    // Nesnelere yalnız gerekenler gider; çerez ve dışarıdan verilmiş `x-` başlıkları gitmez.
    const headers = new Headers({ "x-owner": owner, "x-session": session, "x-until": String(Math.min(until, Date.now() + LONGEST_LIVE)) });
    // Defter, uygulamadan gelen kaydı daha dar bir listeyle alır.
    if (app) headers.set("x-app", APP_VERSION);
    if (person.allowance) headers.set("x-room", String(person.allowance.room.here));
    if (request.headers.has("content-type")) headers.set("content-type", request.headers.get("content-type")!);
    if (body) headers.set("content-length", String(body.byteLength));
    /** İstek, gövdesi çoktan okunmuş olarak. */
    const passed = (to: string) => new Request(to, { method: request.method, headers, ...(body && { body }) });
    if (adding) for (const name of ["x-digest", "x-name"]) headers.set(name, request.headers.get(name) ?? "");
    if (live) for (const [name, value] of request.headers) if (name === "upgrade" || name === "connection" || name.startsWith("sec-websocket-")) headers.set(name, value);
    const account = accountOf(env, owner);
    if (isAccountWork(work)) return answered(await account.fetch(passed(request.url)));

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
    if (file) return answered(await serveFile(request, env, owner, space, more!, searchParams.has("old")));
    headers.set("x-space", space);
    return answered(await notebookOf(env, owner, space).fetch(passed(`${origin}/api/${work}${search}`)));
  },
});

export default serve(googleDoor(GOOGLE));
