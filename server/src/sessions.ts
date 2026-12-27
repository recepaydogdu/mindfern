import type { Sql } from "./sql";

const DAY = 24 * 60 * 60 * 1000;
/** Bu kadar süre hiç açılmayan cihaz yeniden giriş ister. */
export const SESSION_AGE = 30 * DAY;
/** Kapatılmış hesabın dar oturumu; uzamaz. İndirmeye ve silmeye yeter. */
export const CLOSED_AGE = 60 * 60 * 1000;
const MOST_CLOSED = 5;
/** Bir hesabın en çok açık oturumu; yenisi en eskisinin yerine geçer. */
const MOST = 20;

export interface Session {
  email: string;
  until: number;
  /** Süresi az önce uzatıldı; çerez de yenilenir. */
  renewed: boolean;
}

/** Hesabın açık oturumları. Belirtecin kendisi değil yalnız özeti saklanır. */
export class Sessions {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  /** Uydurma bir hesapla gelen istek, boş hesap kurmasın diye tablo yalnız girişte açılır. */
  get ready() {
    return this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'sessions'").length > 0;
  }

  enter(hash: string, email: string) {
    this.sql.run("CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, email TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
    this.sql.run("DELETE FROM sessions WHERE until <= ? OR hash IN (SELECT hash FROM sessions ORDER BY until DESC LIMIT -1 OFFSET ?)", this.now(), MOST - 1);
    this.sql.run("INSERT INTO sessions VALUES (?, ?, ?)", hash, email, this.now() + SESSION_AGE);
  }

  check(hash: string): Session | null {
    const row = this.ready ? this.sql.run("SELECT email, until FROM sessions WHERE hash = ?", hash)[0] : undefined;
    const until = Number(row?.until ?? 0);
    if (!row || until <= this.now()) return null;
    const next = this.now() + SESSION_AGE;
    // Günde en çok bir kez yazılır; her istekte yazılsaydı günlük satır hakkı biterdi.
    const renewed = next - until > DAY;
    if (renewed) this.sql.run("UPDATE sessions SET until = ? WHERE hash = ?", next, hash);
    return { email: row.email as string, until: renewed ? next : until, renewed };
  }

  /** `null` bütün cihazlar demektir. */
  leave(hash: string | null) {
    if (!this.ready) return;
    if (hash === null) this.sql.run("DELETE FROM sessions");
    else this.sql.run("DELETE FROM sessions WHERE hash = ?", hash);
  }
}

/** Kapatılmış hesabın dar oturumları. Kendi tablosundadır: tam oturum buraya, buradaki tam oturuma dönüşemez. */
export class ClosedSessions {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  private get ready() {
    return this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'closed'").length > 0;
  }
  enter(hash: string, email: string) {
    this.sql.run("CREATE TABLE IF NOT EXISTS closed (hash TEXT PRIMARY KEY, email TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID");
    this.sql.run("DELETE FROM closed WHERE until <= ? OR hash IN (SELECT hash FROM closed ORDER BY until DESC LIMIT -1 OFFSET ?)", this.now(), MOST_CLOSED - 1);
    this.sql.run("INSERT INTO closed VALUES (?, ?, ?)", hash, email, this.now() + CLOSED_AGE);
  }
  check(hash: string): { email: string; until: number } | null {
    const row = this.ready ? this.sql.run("SELECT email, until FROM closed WHERE hash = ?", hash)[0] : undefined;
    return row && Number(row.until) > this.now() ? { email: row.email as string, until: Number(row.until) } : null;
  }
  /** `null` hepsi demektir. */
  leave(hash: string | null) {
    if (!this.ready) return;
    if (hash === null) this.sql.run("DROP TABLE closed");
    else this.sql.run("DELETE FROM closed WHERE hash = ?", hash);
  }
}
