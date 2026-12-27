import { StoreError } from "./sql";

/*
 * İstek gövdesi, nesneye gitmeden burada bütünüyle okunur. Süren bir yükleme nesneyi uyanık tutar ve ücretsiz süre
 * hakkından (günde 13.000 GB-sn) yer; Worker'ın beklemesi ise sayılmaz. Yavaş gelen gövde yalnız kendini bekletir.
 * https://developers.cloudflare.com/durable-objects/platform/pricing/
 */

/** Gövdeye tanınan süre: başta bu kadar, üstüne saniyede en az bu kadar bayt. */
export const PATIENCE = { first: 30_000, bytesPerSecond: 50_000 };
/** Bundan küçük gövdeler sayılmaz. */
const SMALL = 1_000_000;
/** Bir hesabın aynı anda sürebilecek büyük gövdesi. */
export const AT_ONCE = 3;
/** Worker kopyasının 128 MB belleği var; aynı anda açılan büyük gövdelerin toplamı bunu geçmez. */
const MOST_LOAD = 80_000_000;
const RETRY_AFTER = 5;

const taking = new Map<string, number>();
let load = 0;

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

/** Gövdenin bütünü. `size`, isteğin söylediği boydur ve çoktan sınırlanmıştır. */
export async function bodyOf(request: Request, owner: string, size: number): Promise<ArrayBuffer> {
  const big = size > SMALL;
  const mine = taking.get(owner) ?? 0;
  if (big && (mine >= AT_ONCE || load + size > MOST_LOAD)) throw new Slow("aynı anda çok fazla yükleme var");
  if (big) {
    taking.set(owner, mine + 1);
    load += size;
  }
  try {
    const body = await within(PATIENCE.first + (size / PATIENCE.bytesPerSecond) * 1000, request.arrayBuffer());
    if (body.byteLength !== size) throw new StoreError("invalid", "istek söylediği boyda değil");
    return body;
  } finally {
    if (big) {
      load -= size;
      const left = taking.get(owner)! - 1;
      if (left) taking.set(owner, left);
      else taking.delete(owner);
    }
  }
}
