import { Notebook } from "./notebook";

export { Notebook };

interface Env {
  NOTEBOOK: DurableObjectNamespace;
}

/** Satır sınırı 8 MB; bir istekte birkaç küçük değişiklik de gelebilir. */
const MAX_BODY = 16_000_000;
const no = (status: number, message: string) => Response.json({ kind: "other", message }, { status });

/*
 * Giriş daha yok (Paket 2-3). O gelene kadar sunucu yalnız bu bilgisayara yanıt verir:
 * yanlışlıkla internete yüklense bile not vermez, açık bir başka sitenin sayfası da buraya yazamaz.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { hostname, origin, pathname } = new URL(request.url);
    if (hostname !== "127.0.0.1") return no(403, "yalnız bu bilgisayarda");
    if (!pathname.startsWith("/api/")) return no(404, "bulunamadı");
    if (request.method !== "POST") return no(405, "yalnız POST");
    if (request.headers.get("origin") !== origin || request.headers.get("content-type") !== "application/json") return no(403, "istek reddedildi");
    const size = Number(request.headers.get("content-length") ?? Number.NaN);
    if (!(size <= MAX_BODY)) return Response.json({ kind: "invalid", message: "istek çok büyük" }, { status: 413 });
    return env.NOTEBOOK.getByName("yerel").fetch(request);
  },
};
