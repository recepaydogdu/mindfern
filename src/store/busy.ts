/* Kısa süreli hız sınırı: aynı adresten çok istek gelince Cloudflare birkaç saniye 429 verir. Günlük hakkın dolması değildir. */

/** Bundan uzun bekleten 429 günlük haktır; beklemekle geçmez. */
const MOST_WAIT = 60_000;
/** Yanıt süre söylemiyorsa. */
const WAIT = 11_000;
const TRIES = 5;

/** Hız sınırına takılan yanıt için beklenecek süre; başka her yanıtta `undefined`. */
export function busyFor({ status, headers }: Pick<Response, "status" | "headers">): number | undefined {
  if (status !== 429) return undefined;
  const said = Number(headers.get("retry-after") || Number.NaN) * 1000;
  if (Number.isNaN(said)) return WAIT;
  return said > MOST_WAIT ? undefined : Math.max(1000, said + 500);
}

/** `fetch`, ama hız sınırına takılınca biraz bekleyip yeniden dener. */
export async function patient(path: string, init?: RequestInit): Promise<Response> {
  for (let left = TRIES; ; left--) {
    const answer = await fetch(path, init);
    const wait = left > 1 ? busyFor(answer) : undefined;
    if (wait === undefined) return answer;
    await new Promise((done) => setTimeout(done, wait));
  }
}
