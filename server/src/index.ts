import { Account, accountOf, notebookOf } from "./account";
import { Notebook } from "./notebook";
import { isSpaceId } from "./spaces";

export { Account, Notebook };

export interface Env {
  NOTEBOOK: DurableObjectNamespace;
  ACCOUNT: DurableObjectNamespace;
}

/** Satır sınırı 8 MB; bir istekte birkaç küçük değişiklik de gelebilir. */
const MAX_BODY = 16_000_000;
/** Yedek dosyası bellekte açılır; Durable Object'in 128 MB belleği var. */
const MAX_RESTORE = 32_000_000;
/** Hesabın işleri; kalanlar alanın defterine gider. */
const ACCOUNT_WORK = new Set(["list", "add", "change", "enter", "delete", "restoreSpace", "erase"]);
/** Giriş gelene kadar (Paket 2-3) herkes bu bilgisayardaki tek kişidir. */
const OWNER = "yerel";
const no = (status: number, message: string) => Response.json({ kind: "other", message }, { status });

/*
 * Giriş daha yok (Paket 2-3). O gelene kadar sunucu yalnız bu bilgisayara yanıt verir:
 * yanlışlıkla internete yüklense bile not vermez, açık bir başka sitenin sayfası da buraya yazamaz.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { hostname, origin, pathname, searchParams, search } = new URL(request.url);
    if (hostname !== "127.0.0.1") return no(403, "yalnız bu bilgisayarda");
    const [, api, work, more] = pathname.split("/");
    if (api !== "api" || !work || more !== undefined) return no(404, "bulunamadı");
    const live = work === "live";
    if (request.method !== (live ? "GET" : "POST")) return no(405, "yöntem uygun değil");
    if (request.headers.get("origin") !== origin) return no(403, "istek reddedildi");
    if (live ? request.headers.get("upgrade") !== "websocket" : request.headers.get("content-type") !== "application/json") return no(403, "istek reddedildi");
    if (!live) {
      const size = Number(request.headers.get("content-length") ?? Number.NaN);
      if (!(size <= (work === "restore" ? MAX_RESTORE : MAX_BODY))) return Response.json({ kind: "invalid", message: "istek çok büyük" }, { status: 413 });
    }
    const headers = new Headers(request.headers);
    headers.set("x-owner", OWNER);
    const account = accountOf(env, OWNER);
    if (ACCOUNT_WORK.has(work)) return account.fetch(new Request(request, { headers }));

    let space = searchParams.get("space");
    if (space !== null && !isSpaceId(space)) return no(404, "böyle bir alan yok");
    if (work === "open" || work === "look") {
      const where = await account.fetch(new Request(`${origin}/where`, { method: "POST", headers: { "x-owner": OWNER }, body: JSON.stringify({ space }) }));
      if (!where.ok) return where;
      const found = (await where.json()) as { space: string; shared: unknown };
      if (work === "look" && found.space !== space) return no(404, "böyle bir alan yok");
      space = found.space;
      headers.set("x-space", space);
      headers.delete("content-length");
      return notebookOf(env, OWNER, space).fetch(new Request(`${origin}/api/${work}`, { method: "POST", headers, body: JSON.stringify({ shared: found.shared }) }));
    }
    if (space === null) return no(404, "alan belirtilmedi");
    headers.set("x-space", space);
    return notebookOf(env, OWNER, space).fetch(new Request(`${origin}/api/${work}${search}`, new Request(request, { headers })));
  },
};
