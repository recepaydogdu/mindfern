import type { Language } from "../../src/i18n";
import { dayOf } from "./limits";
import type { Device } from "./push";
import type { Sql } from "./sql";

/** Bir hesabın bildirim alan en çok cihazı; yenisi en uzun süredir açılmayanın yerine geçer. */
export const MOST_DEVICES = 10;
/** Bir hesaba günde gönderilen en çok bildirim. */
export const PUSHES_A_DAY = 200;

export interface Subscribed extends Device {
  session: string;
  /** Kilit ekranında işin adı görünsün mü? */
  names: boolean;
}

/**
 * Bildirim alan cihazlar. Her abonelik bir oturumundur: oturum kapanınca, süresi dolunca ya da hesap silinince o da gider.
 * Tablo yalnız biri bildirimleri açınca kurulur.
 */
export class Pushes {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {}

  private get ready() {
    return this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'push'").length > 0;
  }
  on(session: string, { endpoint, p256dh, auth }: Device, names: boolean, lang: Language, zone: string) {
    this.sql.whole(() => {
      this.sql.run("CREATE TABLE IF NOT EXISTS push (session TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, names INTEGER NOT NULL, lang TEXT NOT NULL, zone TEXT NOT NULL, seen INTEGER NOT NULL) WITHOUT ROWID");
      // Aynı tarayıcı yeni bir oturumla gelmiş olabilir; bildirim ona iki kez gitmesin.
      this.sql.run("DELETE FROM push WHERE endpoint = ? OR session NOT IN (SELECT hash FROM sessions WHERE until > ?)", endpoint, this.now());
      this.sql.run("INSERT OR REPLACE INTO push VALUES (?, ?, ?, ?, ?, ?, ?, ?)", session, endpoint, p256dh, auth, Number(names), lang, zone, this.now());
      this.sql.run("DELETE FROM push WHERE session NOT IN (SELECT session FROM push ORDER BY seen DESC LIMIT ?)", MOST_DEVICES);
    });
  }
  /** `null` bütün cihazlar demektir. Bir şey silindiyse `true`. */
  off(session: string | null): boolean {
    if (!this.ready || !this.sql.run("SELECT 1 FROM push WHERE ?1 IS NULL OR session = ?1", session).length) return false;
    if (session === null) this.sql.run("DROP TABLE push");
    else this.sql.run("DELETE FROM push WHERE session = ?", session);
    return true;
  }
  /** Oturumu süren cihazlar, en son açılan başta. */
  private get rows() {
    return this.ready ? this.sql.run("SELECT push.* FROM push JOIN sessions ON hash = session WHERE until > ? ORDER BY seen DESC", this.now()) : [];
  }
  list = (): Subscribed[] => this.rows.map(({ session, endpoint, p256dh, auth, names }) => ({ session, endpoint, p256dh, auth, names: names !== 0 }) as Subscribed);
  /** Saat dilimi ve dil hesabın en son açılan cihazınınkidir: yolculukta hatırlatma gidilen yerin saatiyle gelir. */
  place(): { lang: Language; zone: string } | undefined {
    const [last] = this.rows;
    return last && { lang: last.lang as Language, zone: last.zone as string };
  }
  /** Bugünkü sayıya ekler; dolduysa `false`. */
  count(some: number): boolean {
    const key = "pushed";
    const [day, sent] = String(this.sql.run("SELECT value FROM kept WHERE key = ?", key)[0]?.value ?? "0 0").replaceAll('"', "").split(" ").map(Number) as [number, number];
    const today = dayOf(this.now());
    const total = (day === today ? sent : 0) + some;
    if (total > PUSHES_A_DAY) return false;
    this.sql.run("INSERT OR REPLACE INTO kept VALUES (?, ?)", key, JSON.stringify(`${today} ${total}`));
    return true;
  }
}
