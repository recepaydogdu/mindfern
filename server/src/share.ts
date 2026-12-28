import { carried } from "../../src/share/text";
import { bodyOf, drain, hold, Slow, within } from "./body";

/*
 * Android'in Paylaş'ı yazıyı bu adrese POST eder; olağanda isteği cihazdaki `sw.js` karşılar ve buraya hiçbir şey gelmez.
 * Cihazda `sw.js` yoksa ya da eski sürümüyse tarayıcı yazıyı ister istemez buraya yollar. O zaman yazı kaybolmasın diye
 * aynı yanıtta geri verilir: saklanmaz, kayda yazılmaz, hiçbir hesaba ya da deftere sorulmaz.
 */
export const SHARED = "/gonder/al";
/**
 * 20.000 harf UTF-8'de en çok 60.000 bayttır; `multipart` buna birkaç yüz bayt ekler. En genişi `urlencoded`dır: harf başına
 * dokuz karakter, 180.000. Kalanı başlık ve adres içindir.
 */
const MOST = 300_000;
/** Girişsiz bir kapı olduğundan sabrı kısadır; bu boy 160 kbit/sn ile de yetişir. */
const PATIENCE = 15_000;
/** Bir adresin aynı anda açık tutabildiği. Hepsinin toplamı ayrıca `hold`un tek payındadır; hesapların kayıtlarından yemez. */
const EACH = 4;
const open = new Map<string, number>();

/** Bellekte yer ayırır; doluysa `Slow` fırlatır. */
function room(from: string, size: number): () => void {
  const mine = open.get(from) ?? 0;
  if (mine >= EACH) throw new Slow("aynı anda çok fazla paylaşma var");
  const free = hold("gonder", size);
  open.set(from, mine + 1);
  return () => {
    free();
    const left = open.get(from)! - 1;
    if (left) open.set(from, left);
    else open.delete(from);
  };
}

export async function handBack(request: Request): Promise<Response> {
  const go = (to: string) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  if (request.method === "GET" || request.method === "HEAD") return go("/");
  if (request.method !== "POST") return new Response(null, { status: 405 });
  /** Yazı alınamadı; nedenini uygulama kişinin dilinde söyler (`SAID`, `src/share/shares.ts`). */
  const refuse = async (why: "uzun" | "yogun") => {
    await drain(request, 5000);
    return go(`/gonder/${why}`);
  };
  const size = Number(request.headers.get("content-length") ?? Number.NaN);
  if (!(size <= MOST)) return refuse("uzun");
  let free: (() => void) | undefined;
  let form: FormData | undefined;
  try {
    free = room(request.headers.get("cf-connecting-ip") ?? "", size);
    const body = await within(PATIENCE, bodyOf(request, size));
    form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch (error) {
    if (error instanceof Slow) return refuse("yogun");
  } finally {
    free?.();
  }
  const part = (name: string) => {
    const value = form?.get(name);
    return typeof value === "string" ? value : "";
  };
  const text = carried({ title: part("title"), text: part("text"), url: part("url") });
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
