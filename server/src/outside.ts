import { invalid, StoreError } from "./sql";

/*
 * Yer imi ve adresten resim için dışarıdaki siteyi okur. Adresi kullanıcı verir; sunucunun ulaşıp kullanıcının
 * ulaşamayacağı bir yere (iç ağ, bu bilgisayar) gidilmez. Yönlendirmeler tek tek izlenir ve her durakta yeniden bakılır.
 */

const PATIENCE = 10_000;
const HOPS = 5;
const PAGE_LIMIT = 1024 * 1024;
const IMAGE_LIMIT = 25 * 1024 * 1024;
const NAMES = "https://cloudflare-dns.com/dns-query";
/** İnternette olmayan adlar. */
const INNER = /(^|\.)(localhost|local|internal|intranet|private|corp|home|lan|arpa|test|invalid|example|onion|alt)$/;

const closed = () => invalid("bu adrese gidilmez");
const unreachable = () => new StoreError("other", "siteye ulaşılamadı");

const NOT_PUBLIC: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
];
const numberOf = (ip: string) => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

/** Herkesin ulaşabildiği bir internet adresi mi? Tanınmayan her şey değildir. */
export function isPublic(ip: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
    const value = numberOf(ip);
    return ip.split(".").every((part) => Number(part) < 256) && !NOT_PUBLIC.some(([from, bits]) => Math.floor(value / 2 ** (32 - bits)) === Math.floor(numberOf(from) / 2 ** (32 - bits)));
  }
  let whole: string;
  try {
    whole = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  } catch {
    return false;
  }
  const [first = "", second = ""] = whole.split(":");
  const [a, b] = [Number.parseInt(first || "0", 16), Number.parseInt(second || "0", 16)];
  // Dağıtılmış adresler 2000::/3 içindedir. İçinde IPv4 taşıyan (6to4, Teredo) ve belgeler için ayrılanlar çıkar.
  return a >= 0x2000 && a <= 0x3fff && a !== 0x2002 && !(a === 0x2001 && (b < 0x200 || b === 0xdb8)) && !(a === 0x3fff && b < 0x1000);
}

/** Adın kendisi uygun mu? `own`: bu sunucunun adı; kendine istek atmaz. */
export function readTarget(address: string, own: string): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw closed();
  }
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  // Sayıyla yazılmış adresler (`127.1`, `0x7f000001` gibi yazılanlar da çözülmüş gelir) baştan reddedilir.
  if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password || host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".") || INNER.test(host) || host === own) throw closed();
  url.hash = "";
  return url;
}

type Get = typeof fetch;

/** Adın gösterdiği bütün adresler herkese açık olmalı. */
async function lookUp(host: string, get: Get, signal: AbortSignal) {
  const found = await Promise.all(
    [["A", 1], ["AAAA", 28]].map(async ([type, number]) => {
      const answer = await get(`${NAMES}?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal, redirect: "manual" });
      if (!answer.ok) throw unreachable();
      const { Status, Answer = [] } = (await answer.json()) as { Status: number; Answer?: { type: number; data: string }[] };
      if (Status !== 0) throw unreachable();
      return Answer.filter((each) => each.type === number).map(({ data }) => data);
    }),
  );
  const all = found.flat();
  if (!all.length) throw unreachable();
  if (!all.every(isPublic)) throw closed();
}

/** Sınırı aşınca ya keser ya da hata verir. */
function limited(most: number, cut: boolean) {
  let left = most;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(part, to) {
      if (part.length <= left) {
        left -= part.length;
        to.enqueue(part);
      } else if (cut) {
        to.enqueue(part.subarray(0, left));
        to.terminate();
      } else to.error(new Error("çok büyük"));
    },
  });
}

/** Yanıtın ilk satırı son adres ve tür, kalanı sayfanın ya da resmin kendisidir; `src-tauri/src/commands.rs`teki `site_read` ile aynı biçim. */
export async function readOutside(address: unknown, kind: unknown, own: string, get: Get = (...asked) => fetch(...asked)): Promise<Response> {
  if (typeof address !== "string" || address.length > 4000 || (kind !== "page" && kind !== "image")) throw closed();
  const signal = AbortSignal.timeout(PATIENCE);
  try {
    let url = readTarget(address, own);
    for (let hop = 0; ; hop++) {
      await lookUp(url.hostname, get, signal);
      const answer = await get(url.href, { redirect: "manual", signal, headers: { accept: kind === "page" ? "text/html" : "image/*", "user-agent": "Mozilla/5.0 (compatible)" } });
      const next = answer.status >= 300 && answer.status < 400 && answer.headers.get("location");
      if (next) {
        await answer.body?.cancel();
        if (hop >= HOPS) throw unreachable();
        url = readTarget(URL.canParse(next, url) ? new URL(next, url).href : "", own);
        continue;
      }
      const type = answer.headers.get("content-type") ?? "";
      if (!answer.ok || (kind === "image" && Number(answer.headers.get("content-length") ?? 0) > IMAGE_LIMIT)) {
        await answer.body?.cancel();
        throw unreachable();
      }
      const wanted = kind === "image" || type.includes("html");
      if (!wanted) await answer.body?.cancel();
      const line = new TextEncoder().encode(`${JSON.stringify({ address: url.href, kind: type.slice(0, 200) })}\n`);
      const all = new TransformStream<Uint8Array, Uint8Array>({ start: (to) => to.enqueue(line) });
      // Uzun sayfanın kalanı okunmaz; başlık ve açıklama baştadır.
      const body = wanted && answer.body ? answer.body.pipeThrough(limited(kind === "page" ? PAGE_LIMIT : IMAGE_LIMIT, kind === "page"), { signal }).pipeThrough(all) : line;
      return new Response(body, { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment", "x-content-type-options": "nosniff", "cache-control": "no-store" } });
    }
  } catch (error) {
    throw error instanceof StoreError ? error : unreachable();
  }
}
