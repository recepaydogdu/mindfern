import { SESSION_AGE } from "./sessions";
import type { Sql } from "./sql";

const DAY = 24 * 60 * 60 * 1000;
/** Tarayıcıdaki onay ile uygulamanın kodu kullanması arasında geçebilecek süre. */
export const GRANT_AGE = 2 * 60 * 1000;
const MOST_GRANTS = 5;
/** Bir hesaba bağlı en çok bilgisayar; yenisi en eskisinin yerine geçer. */
const MOST = 10;

/** Web'de listelenen bağlı bilgisayar. */
export interface Device {
  id: string;
  name: string;
  made: number;
}

/**
 * Hesaba bağlanan Mindfern uygulamaları ve bağlanırken verilen tek kullanımlık kodlar. Tarayıcı
 * oturumlarından ayrı tablodadır: birinin belirteci öbürünün yerine geçmez. Yalnız özetler saklanır.
 */
export class Apps {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  /** Uydurma hesapla gelen istek tablo kurmasın diye tablolar yalnız girmiş kişi onay verince açılır. */
  private ready(table: "grants" | "apps") {
    return this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?", table).length > 0;
  }

  grant(hash: string, challenge: string, email: string) {
    this.sql.run("CREATE TABLE IF NOT EXISTS grants (hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, email TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
    this.sql.run("DELETE FROM grants WHERE until <= ? OR hash IN (SELECT hash FROM grants ORDER BY until DESC LIMIT -1 OFFSET ?)", this.now(), MOST_GRANTS - 1);
    this.sql.run("INSERT INTO grants VALUES (?, ?, ?, ?)", hash, challenge, email, this.now() + GRANT_AGE);
  }

  /** Kodu kullanır. Önce siler: tutmayan deneme de kodu bitirir. */
  redeem(hash: string, challenge: string): { email: string } | null {
    if (!this.ready("grants")) return null;
    const row = this.sql.run("SELECT challenge, email, until FROM grants WHERE hash = ?", hash)[0];
    if (!row) return null;
    this.sql.run("DELETE FROM grants WHERE hash = ?", hash);
    return Number(row.until) > this.now() && row.challenge === challenge ? { email: row.email as string } : null;
  }

  enter(hash: string, id: string, email: string, name: string) {
    this.sql.run("CREATE TABLE IF NOT EXISTS apps (hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, email TEXT NOT NULL, name TEXT NOT NULL, made INTEGER NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
    this.sql.run("DELETE FROM apps WHERE until <= ? OR hash IN (SELECT hash FROM apps ORDER BY until DESC LIMIT -1 OFFSET ?)", this.now(), MOST - 1);
    this.sql.run("INSERT INTO apps VALUES (?, ?, ?, ?, ?, ?)", hash, id, email, name, this.now(), this.now() + SESSION_AGE);
  }

  /** Tarayıcı oturumu gibi: 30 gün kullanılmayan kapanır, günde en çok bir kez uzar. */
  check(hash: string): { email: string; until: number } | null {
    const row = this.ready("apps") ? this.sql.run("SELECT email, until FROM apps WHERE hash = ?", hash)[0] : undefined;
    const until = Number(row?.until ?? 0);
    if (!row || until <= this.now()) return null;
    const next = this.now() + SESSION_AGE;
    if (next - until <= DAY) return { email: row.email as string, until };
    this.sql.run("UPDATE apps SET until = ? WHERE hash = ?", next, hash);
    return { email: row.email as string, until: next };
  }

  list(): Device[] {
    if (!this.ready("apps")) return [];
    return this.sql.run("SELECT id, name, made FROM apps WHERE until > ? ORDER BY made DESC", this.now()).map(({ id, name, made }) => ({ id: id as string, name: name as string, made: Number(made) }));
  }

  /** Listedeki kimliğin oturum özeti. */
  hashOf(id: unknown): string | undefined {
    return this.ready("apps") && typeof id === "string" ? (this.sql.run("SELECT hash FROM apps WHERE id = ?", id)[0]?.hash as string | undefined) : undefined;
  }

  /** `null`: bağlı bütün bilgisayarlar ve bekleyen kodlar. */
  leave(hash: string | null) {
    if (hash === null) for (const table of ["grants", "apps"] as const) if (this.ready(table)) this.sql.run(`DELETE FROM ${table}`);
    if (hash !== null && this.ready("apps")) this.sql.run("DELETE FROM apps WHERE hash = ?", hash);
  }
}
