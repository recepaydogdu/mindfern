import { HEAD, isFileId, mimeOf, PLAIN, SHOWN } from "../../src/store/kinds";
import type { ErrorKind, FileInfo } from "../../src/store/types";
import type { Env } from "./index";
import { invalid, StoreError } from "./sql";
import type { Store } from "./store";

/* Notlara eklenen dosyalar. Kendileri R2'de, herkese kapalı bir depoda durur; oraya yalnız bu sunucu ulaşır. */

export const MAX_FILE = 25 * 1024 * 1024;
/** R2 bir çağrıda en çok bu kadar siler. */
const DELETED_AT_ONCE = 1000;

/** Dosyanın depodaki yeri. Hesap her zaman oturumdan gelir; istekte yazan hiçbir şey başka hesabın yerini gösteremez. */
const keyOf = (owner: string, space: string, id: string) => `${owner}/${space}/${id}`;

/** `bytes=10-`, `bytes=10-20` ve `bytes=-5`; aralık dosyanın dışındaysa `undefined`. */
export function rangeOf(text: string, size: number): { offset: number; length: number } | undefined {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(text.replaceAll(" ", "")) ?? [];
  if (from === undefined || (!from && !to) || !size) return undefined;
  const offset = from ? Number(from) : Math.max(0, size - Number(to));
  const last = from && to ? Math.min(Number(to), size - 1) : size - 1;
  return offset <= last ? { offset, length: last - offset + 1 } : undefined;
}

/** Ne gelirse gelsin tarayıcı onu sayfa olarak açmaz: `attachment` gezinmeyi indirmeye çevirir, `sandbox` ve `nosniff` kalanı kapatır. */
const SAFE = {
  "content-disposition": "attachment",
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "x-robots-tag": "noindex",
  "accept-ranges": "bytes",
  // Tarayıcı kopyasını saklar ama her gösterişte sunucuya sorar; oturum kapandıysa göstermez.
  "cache-control": "private, no-cache",
};

/** Dosyayı verir. Çağıran, oturumu çoktan denetlemiştir. */
export async function serveFile(request: Request, { FILES }: Env, owner: string, space: string, id: string): Promise<Response> {
  const missing = () => new Response(null, { status: 404, headers: { ...SAFE, "cache-control": "no-store" } });
  if (!isFileId(id)) return missing();
  const key = keyOf(owner, space, id);
  const headers = new Headers({ ...SAFE, etag: `"${id}"` });
  // Kimlik içeriğin özetidir: aynı kimlikli dosya hiç değişmez.
  if (request.headers.get("if-none-match")?.includes(id)) return new Response(null, { status: 304, headers });
  const about = (file: R2Object, length: number) => {
    const mime = file.httpMetadata?.contentType ?? PLAIN;
    headers.set("content-type", SHOWN.has(mime) ? mime : PLAIN);
    headers.set("content-length", String(length));
  };
  const wanted = request.headers.get("range");
  if (request.method === "HEAD" || wanted) {
    const file = await FILES.head(key);
    if (!file) return missing();
    if (request.method === "HEAD") {
      about(file, file.size);
      return new Response(null, { headers });
    }
    // Video ve ses oynatıcı dosyayı parça parça ister; ileri sarma bununla çalışır.
    const range = rangeOf(wanted!, file.size);
    if (!range) {
      headers.set("content-range", `bytes */${file.size}`);
      return new Response(null, { status: 416, headers });
    }
    const part = await FILES.get(key, { range });
    if (!part) return missing();
    about(file, range.length);
    headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${file.size}`);
    return new Response(part.body, { status: 206, headers });
  }
  const file = await FILES.get(key);
  if (!file) return missing();
  about(file, file.size);
  return new Response(file.body, { headers });
}

/** Gövdenin başını okur, kalanıyla birlikte boyu bilinen tek akış olarak geri verir. */
async function peek(body: ReadableStream<Uint8Array>, size: number) {
  const reader = body.getReader();
  let head = new Uint8Array(0);
  while (head.length < HEAD) {
    const { done, value } = await reader.read();
    if (done) break;
    const more = new Uint8Array(head.length + value.length);
    more.set(head);
    more.set(value, head.length);
    head = more;
  }
  reader.releaseLock();
  const whole = new FixedLengthStream(size);
  const pour = async () => {
    const writer = whole.writable.getWriter();
    if (head.length) await writer.write(head);
    writer.releaseLock();
    await body.pipeTo(whole.writable);
  };
  return { head, stream: whole.readable, pour };
}

/**
 * Bir defterin dosyaları. Sıra her zaman aynıdır: yer ayrılır, dosya saklanır, en son deftere yazılır; silerken tersi.
 * Yarıda kalan iş yer kaybettirebilir (günlük temizlik geri alır) ama defterde yazan dosyanın kendisi hep vardır.
 */
export class Files {
  /** Aynı dosyayla ilgili işler sıraya girer: silinirken yeniden eklenen dosya kaybolmasın. */
  private readonly lanes = new Map<string, Promise<unknown>>();

  constructor(
    private readonly env: Env,
    private readonly owner: string,
    private readonly space: string,
    /** Defter silindiyse `undefined`. */
    private readonly store: () => Store | undefined,
  ) {}

  private alone<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.lanes.get(id) ?? Promise.resolve()).then(work, work);
    const settled = next.catch(() => {}).then(() => void (this.lanes.get(id) === settled && this.lanes.delete(id)));
    this.lanes.set(id, settled);
    return next;
  }
  private async depot<T>(work: string, body: object): Promise<T> {
    const answer = await this.env.DEPOT.getByName("depo").fetch(new Request(`https://depo/${work}`, { method: "POST", body: JSON.stringify({ owner: this.owner, space: this.space, ...body }) }));
    const said = (await answer.json()) as T;
    if (!answer.ok) throw new StoreError((said as { kind: ErrorKind }).kind, (said as { message: string }).message);
    return said;
  }
  private known = (id: string) => this.store()?.file(id);

  async add(request: Request): Promise<FileInfo> {
    try {
      const id = request.headers.get("x-digest");
      const size = Number(request.headers.get("content-length") ?? Number.NaN);
      if (!isFileId(id)) throw invalid("dosyanın özeti yok");
      if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE) throw invalid("dosya 25 MB sınırını aşıyor");
      let name: string;
      try {
        name = decodeURIComponent(request.headers.get("x-name") ?? "").slice(0, 300);
      } catch {
        throw invalid("dosyanın adı okunamadı");
      }
      return await this.alone(id, () => this.save(id, name, size, request.body));
    } catch (error) {
      // Okunmadan bırakılan gövde, tarayıcıda bağlantı kopmuş gibi görünür; neden reddedildiği anlaşılmazdı.
      if (request.body && !request.bodyUsed && !request.body.locked) await request.body.pipeTo(new WritableStream()).catch(() => {});
      throw error;
    }
  }

  private async save(id: string, name: string, size: number, body: ReadableStream<Uint8Array> | null): Promise<FileInfo> {
    const old = this.known(id);
    if (old) {
      this.store()!.addFile({ ...old, name });
      if (body) await body.pipeTo(new WritableStream());
      return { ...old, name };
    }
    await this.depot("reserve", { id, size });
    try {
      const { head, stream, pour } = body && size ? await peek(body, size) : { head: new Uint8Array(0), stream: new Uint8Array(0), pour: async () => {} };
      const mime = mimeOf(name, head);
      // Özeti R2 kendisi denetler: içeriği adını tutmayan dosya saklanmaz.
      await Promise.all([this.env.FILES.put(keyOf(this.owner, this.space, id), stream, { sha256: id, httpMetadata: { contentType: mime } }), pour()]);
      const store = this.store();
      if (!store) throw new StoreError("missing", "bu alan artık yok");
      const info = { id, name, mime, size };
      store.addFile(info);
      return info;
    } catch (error) {
      await this.discard([id]).catch(() => {});
      // R2 hata kodunu yalnız iletinin sonuna, ayraç içinde yazar; 10037 özet uyuşmazlığıdır. Öbür R2 hataları geçici olabilir, tarayıcı onları yeniden dener.
      if (error instanceof Error && error.message.endsWith("(10037)")) throw invalid("dosyanın içeriği özetini tutmuyor");
      throw error;
    }
  }

  /** Önce dosyaları siler, sonra yerlerini açar. */
  private async discard(ids: string[]) {
    for (let at = 0; at < ids.length; at += DELETED_AT_ONCE) {
      const some = ids.slice(at, at + DELETED_AT_ONCE);
      await this.env.FILES.delete(some.map((id) => keyOf(this.owner, this.space, id)));
      await this.depot("release", { ids: some });
    }
  }

  /** Defterden düşmüş dosyaları depodan da siler. O sırada yeniden eklenen kalır. */
  async drop(ids: string[]) {
    // Her kimliğin sırası beklenmeden alınır; araya giren yükleme silmeden önce mi sonra mı olduğunu bilir.
    let go = () => {};
    const ready = new Promise<void>((done) => (go = done));
    const waiting: Promise<void>[] = [];
    const turns = ids.map((id) => {
      let mine = () => {};
      waiting.push(new Promise<void>((done) => (mine = done)));
      return this.alone(id, () => (mine(), ready));
    });
    await Promise.all(waiting);
    try {
      await this.discard(ids.filter((id) => !this.known(id)));
    } finally {
      go();
      await Promise.all(turns);
    }
  }

  /** Yarıda kalmış yükleme ve silmelerden artanlar: yeri ayrılmış ama defterde yazmayanlar. */
  async sweep() {
    const busy = new Set(this.lanes.keys());
    const kept = await this.depot<string[]>("list", {});
    await this.drop(kept.filter((id) => !busy.has(id) && !this.lanes.has(id) && !this.known(id)));
  }

  /** Alan kalıcı siliniyor. `store` artık boştur; süren yüklemeler bitince kendilerini siler. */
  async wipe() {
    await Promise.all(this.lanes.values());
    await this.discard(await this.depot<string[]>("list", {}));
  }
}
