import { compose } from "../../src/share/text";
import { bodyOf } from "./body";

/*
 * Android'in Paylaş'ı yazıyı bu adrese POST eder; olağanda isteği cihazdaki `sw.js` karşılar ve buraya hiçbir şey gelmez.
 * Cihazda `sw.js` yoksa ya da eski sürümüyse tarayıcı yazıyı ister istemez buraya yollar. O zaman yazı kaybolmasın diye
 * aynı yanıtta geri verilir: saklanmaz, kayda yazılmaz, hiçbir hesaba ya da deftere sorulmaz.
 */
export const SHARED = "/gonder/al";
/** Android'in bir paylaşmada verebildiğinden çoktur. */
const MOST = 1_000_000;

export async function handBack(request: Request): Promise<Response> {
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  if (request.method === "GET" || request.method === "HEAD") return go("/");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const size = Number(request.headers.get("content-length") ?? Number.NaN);
  if (!(size <= MOST)) return go("/gonder");
  const form = await bodyOf(request, size)
    .then((body) => new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData())
    .catch(() => undefined);
  const part = (name: string) => {
    const value = form?.get(name);
    return typeof value === "string" ? value : "";
  };
  const { text } = compose({ title: part("title"), text: part("text"), url: part("url") });
  if (!text) return go("/gonder");
  // Yönlendirme başlığına uzun yazı sığmaz; betiksiz bir sayfa aynı işi görür. Kodlanmış yazıda HTML'i bozacak harf kalmaz.
  const to = `/gonder#${encodeURIComponent(text)}`;
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${to}"><title>Mindfern</title><a href="${to}">Mindfern</a>`, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
      "strict-transport-security": "max-age=31536000",
    },
  });
}
