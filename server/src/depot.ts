import { answerOf, sqlOf } from "./durable";
import { type Sql, StoreError } from "./sql";

/* Dosyaların yer hesabı. Bütün hesaplar için tek nesne: yer ayırmalar sıraya girer, aynı anda gelen yüklemeler sınırı aşamaz. */

const MB = 1024 * 1024;
export const ACCOUNT_LIMIT = 40 * MB;
/** R2'nin ücretsiz payı 10 GB; altında kalınır. */
export const TOTAL_LIMIT = 8 * 1024 * MB;

export class Ledger {
  constructor(private readonly sql: Sql) {
    sql.run(
      `CREATE TABLE IF NOT EXISTS files (owner TEXT NOT NULL, space TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (owner, space, id)) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS totals (owner TEXT PRIMARY KEY, bytes INTEGER NOT NULL) WITHOUT ROWID;`,
    );
  }

  used = (owner: string) => Number(this.sql.run("SELECT bytes FROM totals WHERE owner = ?", owner)[0]?.bytes ?? 0);
  total = () => Number(this.sql.run("SELECT coalesce(sum(bytes), 0) AS bytes FROM totals")[0]!.bytes);

  /** Hesapta kullanılan ve daha eklenebilecek yer. Sunucunun kalan yeri azsa o sayılır. */
  room(owner: string) {
    const used = this.used(owner);
    return { used, left: Math.max(0, Math.min(ACCOUNT_LIMIT - used, TOTAL_LIMIT - this.total())) };
  }

  /** Dosya saklanmadan önce yerini ayırır. Dosyanın yeri zaten ayrılmışsa bir şey değişmez. */
  reserve(owner: string, space: string, id: string, size: number) {
    if (!Number.isSafeInteger(size) || size < 0) throw new StoreError("invalid", "dosyanın boyu uygun değil");
    this.sql.whole(() => {
      if (this.sql.run("SELECT 1 FROM files WHERE owner = ? AND space = ? AND id = ?", owner, space, id).length) return;
      if (this.used(owner) + size > ACCOUNT_LIMIT) throw new StoreError("accountFull", "hesabın dosya yeri doldu");
      if (this.total() + size > TOTAL_LIMIT) throw new StoreError("serverFull", "sunucuda dosya yeri kalmadı");
      this.sql.run("INSERT INTO files VALUES (?, ?, ?, ?)", owner, space, id, size);
      this.sql.run("INSERT INTO totals VALUES (?, ?) ON CONFLICT (owner) DO UPDATE SET bytes = bytes + excluded.bytes", owner, size);
    });
  }

  /** Silinmiş dosyaların yerini açar. */
  release(owner: string, space: string, ids: string[]) {
    this.sql.whole(() => {
      for (const id of ids) {
        const row = this.sql.run("SELECT size FROM files WHERE owner = ? AND space = ? AND id = ?", owner, space, id)[0];
        if (!row) continue;
        this.sql.run("DELETE FROM files WHERE owner = ? AND space = ? AND id = ?", owner, space, id);
        this.sql.run("UPDATE totals SET bytes = bytes - ? WHERE owner = ?", row.size!, owner);
      }
    });
  }

  list = (owner: string, space: string) => this.sql.run("SELECT id FROM files WHERE owner = ? AND space = ?", owner, space).map(({ id }) => id as string);
}

/** Yalnız defterler çağırır; dışarıdan ulaşılamaz. */
export class Depot {
  private readonly ledger: Ledger;
  constructor(state: DurableObjectState) {
    this.ledger = new Ledger(sqlOf(state));
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(async () => {
      const { owner, space, id, ids, size } = (await request.json()) as { owner: string; space: string; id: string; ids: string[]; size: number };
      const work = new URL(request.url).pathname;
      if (work === "/reserve") return this.ledger.reserve(owner, space, id, size);
      if (work === "/release") return this.ledger.release(owner, space, ids);
      if (work === "/room") return this.ledger.room(owner);
      if (work === "/list") return this.ledger.list(owner, space);
      throw new StoreError("missing", "böyle bir iş yok");
    });
  }
}
