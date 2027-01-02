import { type About, collectPart } from "./backup";
import { askDepot } from "./depot";
import { type Files, keyOf } from "./files";
import type { Env } from "./index";
import { invalid, StoreError } from "./sql";
import type { Store } from "./store";

/*
 * Kendiliğinden yedek. Alanda bir şey değiştiyse günde en çok bir kez alınır; notların durduğu veritabanının dışında, hesabın
 * R2'deki kendi yerinde sıkıştırılmış durur. Geçmiş sürümler yedeğe girmez; onlar defterin kendisindedir. Dosyaların
 * kendisi yedekte değildir: silinen dosyanın kopyası, onu anan bir yedek durdukça kenarda bekletilir (`Files.letGo`).
 */

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const KEPT = 7;
/** Gizlilik sayfasında yazan süre: silinen not yedekte bundan uzun durmaz. */
export const BACKUP_AGE = 30 * DAY;
/** Değişiklikten sonra bu kadar beklenir; ilk yazılan satır değil, yazılanların bütünü yedeklensin. */
const DELAY = HOUR;
/**
 * Bir hesabın yedekleri ve bütün hesaplarınki. R2'nin ücretsiz yeri 10 GB'tır: en çok 8 GB dosya, 1 GB yedek, 256 MB
 * bekletilen. Ayda 1 milyon ücretsiz yazmanın en çok 620.000'i dosya, 155.000'i bekletilen, 155.000'i yedektir. `aDay`: bütün
 * hesapların bir günde aldığı yedek; alan silip açan ya da saklanamayıp yinelenen yedekler de bu sayıyı aşamaz.
 */
export const BACKUP_LIMIT = { own: 25 * 1024 * 1024, all: 1024 * 1024 * 1024, aDay: 5000 };
/** Yedeğe yer var mı; yoksa alanın eskileri silinince açılır mı? */
export type Fits = "ok" | "free" | "no";
/** Yedeğin okuyacağı satır, daha önce alınmış yedek yoksa böyle varsayılır. */
const READS = 2000;
const WANTED = ["pages", "contents", "comments", "chats"] as const;

export const backupKey = (at: number) => `yedek/${at}`;
/** Silinmiş ama yedekte geçen dosyanın kopyası. */
export const heldKey = (id: string) => `yedek/dosya/${id}`;
interface Row {
  at: number;
  size: number;
  reads: number;
  /** İçinde geçen dosyalar. */
  files: string[];
}

/** Yedeğin parçaları satır satır yazılır ve sıkıştırılır; hepsi aynı anda belleğe açılmaz. */
async function packed(store: Store, now: number, about: About): Promise<Uint8Array<ArrayBuffer>> {
  const zip = new CompressionStream("gzip");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const gathered = (async () => {
    for (const reader = zip.readable.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) return;
      size += value.length;
      // Zaten sığmayacak yedek belleğe bütünüyle alınmaz; nesnenin 128 MB'ı var.
      if (size <= BACKUP_LIMIT.own) chunks.push(value);
      else chunks.length = 0;
    }
  })();
  const writer = zip.writable.getWriter();
  const encode = new TextEncoder();
  for (let after: string | undefined, first = true; first || after; first = false) {
    const part = collectPart(store, after, now, WANTED, about);
    await writer.write(encode.encode(`${JSON.stringify(part)}\n`));
    after = part.next;
    if (size > BACKUP_LIMIT.own) break;
  }
  await writer.close();
  await gathered;
  if (size > BACKUP_LIMIT.own) throw new StoreError("serverFull", "yedek çok büyük");
  const whole = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks.splice(0)) {
    whole.set(chunk, at);
    at += chunk.length;
  }
  return whole;
}

export class Backups {
  constructor(
    private readonly env: Env,
    private readonly owner: string,
    private readonly space: string,
    private readonly store: Store,
    private readonly files: Files,
    private readonly now: () => number = Date.now,
  ) {}

  private get sql() {
    return this.store.sql;
  }
  private depot = <T>(work: string, body: object = {}) => askDepot<T>(this.env, work, { owner: this.owner, space: this.space, ...body });
  /** Yenisi başta. Tablo ilk yedekte kurulur. */
  private rows(): Row[] {
    if (!this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'backups'").length) return [];
    return this.sql.run("SELECT at, size, reads, files FROM backups ORDER BY at DESC").map(({ files, ...row }) => ({ ...row, files: JSON.parse(files as string) as string[] }) as Row);
  }
  list = () => this.rows().map(({ at, size }) => ({ at, size }));
  /** Duran yedeklerde geçen dosyalar. */
  mentioned = () => new Set(this.rows().flatMap(({ files }) => files));

  /** Bir şey değişti; yedeğin alınacağı an. */
  dueAt = () => Math.max((this.rows()[0]?.at ?? 0) + DAY, this.now() + DELAY);
  /** En eski yedeğin süresinin dolacağı an. */
  oldAt = () => {
    const last = this.rows().at(-1);
    return last && last.at + BACKUP_AGE;
  };
  /** Okunacak satırın tahmini; günlük haktan önceden ayrılır. */
  weight = () => Math.ceil((this.rows()[0]?.reads ?? READS) * 1.2);

  /** Yedeği alır. `reads`: o ana kadar okunan satır; yedeğin kendisi ne kadar okuduğunu bununla bilir. */
  async take(reads: () => number, about: About): Promise<void> {
    await this.sweep();
    if (!this.sql.run("SELECT 1 FROM pages LIMIT 1").length) return;
    const at = this.now();
    const before = reads();
    const files = this.sql.run("SELECT id FROM files").map(({ id }) => id as string);
    const body = await packed(this.store, at, about);
    // Yer yoksa en eskiden başlanıp açılır; son kalan yedek, yenisi yerine konmadan silinmez.
    for (;;) {
      const old = this.rows().slice(1);
      const fits = await this.depot<Fits>("back", { id: String(at), size: body.length, spare: old.reduce((sum, { size }) => sum + size, 0) });
      if (fits === "ok") break;
      if (fits === "no") throw new StoreError("serverFull", "yedek için yer yok");
      await this.forget(old.slice(-1));
    }
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    await this.env.FILES.put(keyOf(this.owner, this.space, backupKey(at)), body, { sha256: digest, httpMetadata: { contentType: "application/gzip" } });
    this.sql.run("CREATE TABLE IF NOT EXISTS backups (at INTEGER PRIMARY KEY, size INTEGER NOT NULL, reads INTEGER NOT NULL, files TEXT NOT NULL)");
    this.sql.run("INSERT INTO backups VALUES (?, ?, ?, ?)", at, body.length, reads() - before, JSON.stringify(files));
    let sum = 0;
    await this.forget(this.rows().filter(({ size }, i) => (sum += size) > BACKUP_LIMIT.own || i >= KEPT));
  }

  /** Süresi dolan yedekleri ve yarıda kalmış yedeklerden artanları siler. */
  async sweep() {
    await this.forget(this.rows().filter(({ at }) => at + BACKUP_AGE <= this.now()));
    const known = new Set(this.rows().map(({ at }) => String(at)));
    const lost = (await this.depot<{ backups: string[] }>("extras")).backups.filter((id) => !known.has(id));
    if (lost.length) await this.drop(lost);
    await this.files.letHeldGo();
  }
  private async drop(ats: string[]) {
    await this.env.FILES.delete(ats.map((at) => keyOf(this.owner, this.space, backupKey(Number(at)))));
    await this.depot("unback", { ids: ats });
  }
  /** Önce defterden düşer: listede görünen yedek hep vardır. */
  private async forget(rows: Row[]) {
    if (!rows.length) return;
    for (const { at } of rows) this.sql.run("DELETE FROM backups WHERE at = ?", at);
    await this.drop(rows.map(({ at }) => String(at)));
    await this.files.letHeldGo();
  }

  /** Yedeğin kendisi: her satırı, yedek dosyasıyla aynı biçimde bir parça. */
  async open(at: unknown): Promise<Response> {
    if (!Number.isSafeInteger(at)) throw invalid("yedek seçilmedi");
    if (!this.rows().some((each) => each.at === at)) throw new StoreError("missing", "böyle bir yedek yok");
    const found = await this.env.FILES.get(keyOf(this.owner, this.space, backupKey(at as number)));
    if (!found) throw new StoreError("missing", "yedek bulunamadı");
    return new Response(found.body.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>), { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
  }
}
