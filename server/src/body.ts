import { StoreError } from "./sql";

/*
 * İstek gövdesi, nesneye gitmeden burada bütünüyle okunur. Süren bir yükleme nesneyi uyanık tutar ve ücretsiz süre
 * hakkından (günde 13.000 GB-sn) yer; Worker'ın beklemesi ise sayılmaz. Yavaş gelen gövde yalnız kendini bekletir.
 * https://developers.cloudflare.com/durable-objects/platform/pricing/
 */

/** Gövdeye tanınan süre: başta bu kadar, üstüne saniyede en az bu kadar bayt. 1 Mbit/sn yükleyen evden 25 MB'lık dosya sığar. */
export const PATIENCE = { first: 30_000, bytesPerSecond: 100_000 };
/** Bir hesabın aynı anda tutabildiği: en büyük dosya ve yanında küçük kayıtlar sığar. */
export const SHARE = { bytes: 30_000_000, count: 40 };
/** Worker kopyasının 128 MB belleği var; aynı anda açılan gövdelerin toplamı bunu geçmez. */
const MOST_LOAD = 80_000_000;
/**
 * Küçük gövdelerin ayrı payı: başkalarının büyük ve bitmeyen yüklemeleri belleği doldursa da kayıtlar geçer. Bir hesap bu
 * paydan en çok `each` tutar; kalanı büyüklerin payından, orada yer varsa alınır.
 */
export const SMALL = { size: 1_000_000, each: 2_000_000, all: 20_000_000 };
const RETRY_AFTER = 5;

const taken = new Map<string, { bytes: number; count: number; small: number }>();
const load = { big: 0, small: 0 };

/** Gövde alınamadı; biraz sonra yeniden denenmeli. */
export class Slow extends StoreError {
  constructor(message: string) {
    super("other", message);
  }
  answer = () => Response.json({ kind: this.kind, message: this.message }, { status: 503, headers: { "cache-control": "no-store", "retry-after": String(RETRY_AFTER) } });
}

/** `ms` içinde bitmeyen işi bekletmez. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Slow("istek çok yavaş geldi")), ms)));
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Gövdeye yer ayırır; verdiği işlev geri bırakır. Gövde, nesne yanıtlayana kadar bellekte durduğundan o zaman bırakılır. */
export function hold(owner: string, size: number): () => void {
  const mine = taken.get(owner) ?? { bytes: 0, count: 0, small: 0 };
  const small = size <= SMALL.size && mine.small + size <= SMALL.each && load.small + size <= SMALL.all;
  if (mine.count >= SHARE.count || (!small && (mine.bytes + size > SHARE.bytes || load.big + size > MOST_LOAD))) throw new Slow("aynı anda çok fazla istek var");
  mine.count++;
  mine[small ? "small" : "bytes"] += size;
  load[small ? "small" : "big"] += size;
  taken.set(owner, mine);
  return () => {
    mine.count--;
    mine[small ? "small" : "bytes"] -= size;
    load[small ? "small" : "big"] -= size;
    if (!mine.count) taken.delete(owner);
  };
}

/** Okunmadan bırakılan gövde, tarayıcıda bağlantı kopmuş gibi görünür; neden durulduğu anlaşılmazdı. */
export async function drain(request: Request, ms = PATIENCE.first) {
  if (request.body && !request.bodyUsed) await within(ms, request.body.pipeTo(new WritableStream())).catch(() => {});
}

/** Gövdenin bütünü. `size`, isteğin söylediği boydur ve çoktan sınırlanmıştır. */
export async function bodyOf(request: Request, size: number): Promise<ArrayBuffer> {
  const body = await within(PATIENCE.first + (size / PATIENCE.bytesPerSecond) * 1000, request.arrayBuffer());
  if (body.byteLength !== size) throw new StoreError("invalid", "istek söylediği boyda değil");
  return body;
}
