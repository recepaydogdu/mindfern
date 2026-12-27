import type { ErrorKind } from "../../src/store/types";
import { BACKUP_LIMIT, backupKey, type Fits, heldKey } from "./backups";
import { isIn } from "./blocked";
import { answerOf, sqlOf } from "./durable";
import type { Env } from "./index";
import { ACCOUNTS, chance, COUNTED, type Counts, dayOf, LIMITS, nextDay, UPLOADS } from "./limits";
import { type Sql, StoreError } from "./sql";

/*
 * Bütün hesaplar için tek nesne: dosyaların yer hesabı, hesapların listesi ve günlük toplamlar. Yer ayırmalar sıraya girer,
 * aynı anda gelen yüklemeler sınırı aşamaz.
 */

const MB = 1024 * 1024;
export const ACCOUNT_LIMIT = 40 * MB;
/** R2'nin ücretsiz payı 10 GB; altında kalınır. */
export const TOTAL_LIMIT = 8 * 1024 * MB;

/** Yedekte geçtiği için bekletilen silinmiş dosyalar: hesap başına ve toplam yer, bir günde konan kopya. Sığmayan bekletilmez. */
export const HELD_LIMIT = { own: 40 * MB, all: 256 * MB, aDay: 5000 };
/** Bekletilenlerin ve yedeklerin günlük sayısı `uploads`ta bu adlarla durur; hesap adları onaltılıktır. */
const DAILY = { held: "yedek", backed: "yedekler" };

export class Ledger {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = () => Date.now(),
  ) {
    sql.run(
      `CREATE TABLE IF NOT EXISTS files (owner TEXT NOT NULL, space TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (owner, space, id)) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS held (owner TEXT NOT NULL, space TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (owner, space, id)) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS backed (owner TEXT NOT NULL, space TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (owner, space, id)) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS sums (kind TEXT NOT NULL, owner TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY (kind, owner)) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS totals (owner TEXT PRIMARY KEY, bytes INTEGER NOT NULL) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS accounts (person TEXT PRIMARY KEY, owner TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS uploads (owner TEXT PRIMARY KEY, day INTEGER NOT NULL, count INTEGER NOT NULL) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS joins (person TEXT PRIMARY KEY, day INTEGER NOT NULL, count INTEGER NOT NULL) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS barred (person TEXT PRIMARY KEY, names TEXT NOT NULL) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS leaving (owner TEXT PRIMARY KEY) WITHOUT ROWID;
       CREATE TABLE IF NOT EXISTS days (day INTEGER PRIMARY KEY, rows INTEGER NOT NULL DEFAULT 0, reads INTEGER NOT NULL DEFAULT 0, asks INTEGER NOT NULL DEFAULT 0, uploads INTEGER NOT NULL DEFAULT 0, joined INTEGER NOT NULL DEFAULT 0);`,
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
      this.countUpload(owner);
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

  // ——— Yedekler ———

  /** Bir hesabın ya da bütün hesapların yeri. Satırlar her seferinde toplanmaz: binlerce dosya silinince günlük okuma hakkı biterdi. */
  private sum = (table: "held" | "backed", owner?: string) =>
    Number((owner === undefined ? this.sql.run("SELECT coalesce(sum(bytes), 0) AS bytes FROM sums WHERE kind = ?", table) : this.sql.run("SELECT bytes FROM sums WHERE kind = ? AND owner = ?", table, owner))[0]?.bytes ?? 0);
  private add = (table: "held" | "backed", owner: string, bytes: number) =>
    void (bytes && this.sql.run("INSERT INTO sums VALUES (?, ?, ?) ON CONFLICT (kind, owner) DO UPDATE SET bytes = bytes + excluded.bytes", table, owner, bytes));
  private take(table: "held" | "backed", owner: string, space: string, ids: string[]) {
    this.sql.whole(() => {
      let sum = 0;
      for (const id of ids) sum += Number(this.sql.run(`DELETE FROM ${table} WHERE owner = ? AND space = ? AND id = ? RETURNING size`, owner, space, id)[0]?.size ?? 0);
      this.add(table, owner, -sum);
    });
  }
  private doneToday = (table: "held" | "backed") => Number(this.sql.run("SELECT count FROM uploads WHERE owner = ? AND day = ?", DAILY[table], dayOf(this.now()))[0]?.count ?? 0);
  private isLeaving = (owner: string) => this.sql.run("SELECT 1 FROM leaving WHERE owner = ?", owner).length > 0;
  /** Silinen dosyaların bekletilecek kopyalarına yer ayırır; sığanları verir. Hesabın kendi yerinden sayılmaz. */
  hold(owner: string, space: string, ids: string[]): string[] {
    return this.sql.whole(() => {
      if (this.isLeaving(owner)) return [];
      let [mine, all, today, sum] = [this.sum("held", owner), this.sum("held"), this.doneToday("held"), 0];
      const taken = ids.filter((id) => {
        const size = this.sql.run("SELECT size FROM files WHERE owner = ? AND space = ? AND id = ?", owner, space, id)[0]?.size;
        if (typeof size !== "number" || today >= HELD_LIMIT.aDay || mine + size > HELD_LIMIT.own || all + size > HELD_LIMIT.all) return false;
        if (!this.sql.run("INSERT OR IGNORE INTO held VALUES (?, ?, ?, ?) RETURNING id", owner, space, id, size).length) return true;
        [mine, all, today, sum] = [mine + size, all + size, today + 1, sum + size];
        return true;
      });
      this.add("held", owner, sum);
      if (taken.length) this.sql.run("INSERT OR REPLACE INTO uploads VALUES (?, ?, ?)", DAILY.held, dayOf(this.now()), today);
      return taken;
    });
  }
  unhold = (owner: string, space: string, ids: string[]) => this.take("held", owner, space, ids);
  /**
   * Yedeğe yer ayırır. `free`: alanın, en yenisi dışındaki yedekleri silinince açılacak yer. Yalnız bu yetecekse `free`
   * döner; yetmeyecekse eldeki yedeklere boşuna dokunulmasın. En yenisi kalırken hesabın sınırı iki katına kadar aşılabilir.
   */
  back(owner: string, space: string, id: string, size: number, free: number): Fits {
    return this.sql.whole(() => {
      if (this.isLeaving(owner) || size > BACKUP_LIMIT.own || this.doneToday("backed") >= BACKUP_LIMIT.aDay) return "no";
      const [mine, all] = [this.sum("backed", owner) + size, this.sum("backed") + size];
      if (mine > BACKUP_LIMIT.own * (free ? 1 : 2) || all > BACKUP_LIMIT.all) return free && mine - free <= BACKUP_LIMIT.own * 2 && all - free <= BACKUP_LIMIT.all ? "free" : "no";
      this.sql.run("INSERT INTO backed VALUES (?, ?, ?, ?)", owner, space, id, size);
      this.add("backed", owner, size);
      this.sql.run("INSERT OR REPLACE INTO uploads VALUES (?, ?, ?)", DAILY.backed, dayOf(this.now()), this.doneToday("backed") + 1);
      return "ok";
    });
  }
  unback = (owner: string, space: string, ids: string[]) => this.take("backed", owner, space, ids);
  /** Alanın dosya listesinde görünmeyen, R2'de duran öbür şeyleri. */
  extras(owner: string, space: string) {
    const ids = (table: "held" | "backed") => this.sql.run(`SELECT id FROM ${table} WHERE owner = ? AND space = ?`, owner, space).map(({ id }) => id as string);
    return { held: ids("held"), backups: ids("backed") };
  }

  // ——— Günlük toplamlar ———

  private get today() {
    return (this.sql.run("SELECT rows, reads, asks, uploads, joined FROM days WHERE day = ?", dayOf(this.now()))[0] ?? { rows: 0, reads: 0, asks: 0, uploads: 0, joined: 0 }) as unknown as Counts & { uploads: number; joined: number };
  }
  private count(name: keyof Counts | "uploads" | "joined", amount: number) {
    this.sql.run(`INSERT INTO days (day, ${name}) VALUES (?1, ?2) ON CONFLICT (day) DO UPDATE SET ${name} = ${name} + ?2`, dayOf(this.now()), amount);
  }
  /** Yükleme de sayılır, tutmayan da: R2 her saklama isteğini sayar. */
  private countUpload(owner: string) {
    const day = dayOf(this.now());
    const mine = Number(this.sql.run("SELECT count FROM uploads WHERE owner = ? AND day = ?", owner, day)[0]?.count ?? 0);
    const until = nextDay(this.now());
    if (mine >= UPLOADS.own) throw new StoreError("dayLimit", "bugünkü yükleme hakkı doldu", undefined, until);
    if (this.today.uploads >= UPLOADS.all) throw new StoreError("dayFull", "sunucunun bugünkü yükleme hakkı doldu", undefined, until);
    this.sql.run("INSERT OR REPLACE INTO uploads VALUES (?, ?, ?)", owner, day, mine + 1);
    this.count("uploads", 1);
  }

  /** Bir hesabın kullandığını toplama ekler. Günün ilk kaydıysa `first`. */
  spend(owner: string, counts: Partial<Counts>, bytes?: number): { counts: Counts; size: number; first: boolean } {
    return this.sql.whole(() => {
      const first = !this.sql.run("SELECT 1 FROM days WHERE day = ?", dayOf(this.now())).length;
      const [rows, reads, asks] = COUNTED.map((each) => counts[each] ?? 0) as [number, number, number];
      this.sql.run("INSERT INTO days (day, rows, reads, asks) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (day) DO UPDATE SET rows = rows + ?2, reads = reads + ?3, asks = asks + ?4", dayOf(this.now()), rows, reads, asks);
      if (first) {
        this.sql.run("DELETE FROM days WHERE day < ?", dayOf(this.now()) - 30);
        for (const table of ["joins", "uploads"]) this.sql.run(`DELETE FROM ${table} WHERE day < ?`, dayOf(this.now()));
      }
      if (bytes !== undefined) this.sql.run("UPDATE accounts SET bytes = ? WHERE owner = ?", bytes, owner);
      const today = this.today;
      return { counts: { rows: today.rows, reads: today.reads, asks: today.asks }, size: Number(this.sql.run("SELECT coalesce(sum(bytes), 0) AS bytes FROM accounts")[0]!.bytes), first };
    });
  }

  // ——— Hesaplar ———

  ownerOf = (person: string) => (this.sql.run("SELECT owner FROM accounts WHERE person = ?", person)[0]?.owner as string | undefined) ?? null;
  /** Yeni hesap açar. `free`: izin listesindeki kişi sayıya takılmaz. Yer yoksa `null`. */
  join(person: string, owner: string, free: boolean): string | null {
    return this.sql.whole(() => {
      const old = this.ownerOf(person);
      if (old) return old;
      const count = Number(this.sql.run("SELECT count(*) AS n FROM accounts")[0]!.n);
      const day = dayOf(this.now());
      const mine = Number(this.sql.run("SELECT count FROM joins WHERE person = ? AND day = ?", person, day)[0]?.count ?? 0);
      if (!free && (count >= ACCOUNTS.most || this.today.joined >= ACCOUNTS.aDay || mine >= ACCOUNTS.again)) return null;
      this.sql.run("DELETE FROM joins WHERE day < ?", day);
      this.sql.run("INSERT OR REPLACE INTO joins VALUES (?, ?, ?)", person, day, mine + 1);
      this.sql.run("INSERT INTO accounts (person, owner) VALUES (?, ?)", person, owner);
      this.count("joined", 1);
      return owner;
    });
  }
  /**
   * Kapatılmış hesabını silen kişi. Hesapla birlikte girdiği adresler de silinir; bu kayıt olmasa Google'daki adresini
   * değiştirip yeni hesap açabilirdi. `names`: kapatılanlar listesinde tutan adları; hepsi listeden çıkınca kayıt da düşer.
   */
  bar(owner: string, names: string[]) {
    // İlk hesapların kimliği kişinin kendisidir ve listede olmayabilir.
    const person = (this.sql.run("SELECT person FROM accounts WHERE owner = ?", owner)[0]?.person as string | undefined) ?? owner;
    this.sql.run("INSERT OR REPLACE INTO barred VALUES (?, ?)", person, names.join(","));
  }
  isBarred = (person: string, list: string | undefined) => this.sql.run("SELECT names FROM barred WHERE person = ?", person).some(({ names }) => (names as string).split(",").some((name) => isIn(list, name)));
  unbar(list: string | undefined) {
    for (const { person } of this.sql.run("SELECT person FROM barred")) if (!this.isBarred(person as string, list)) this.sql.run("DELETE FROM barred WHERE person = ?", person!);
  }
  /** Hesap siliniyor: kişi bundan sonra girerse yeni bir hesap açılır. Silme bitene kadar adı `leaving`de durur. */
  leave(owner: string) {
    this.sql.whole(() => {
      this.sql.run("DELETE FROM accounts WHERE owner = ?", owner);
      this.sql.run("INSERT OR IGNORE INTO leaving VALUES (?)", owner);
    });
  }
  /** Silme bitti; hesaptan burada hiçbir iz kalmaz. */
  gone(owner: string) {
    this.sql.whole(() => {
      for (const table of ["files", "held", "backed", "sums", "totals", "uploads", "leaving"]) this.sql.run(`DELETE FROM ${table} WHERE owner = ?`, owner);
    });
  }
  leaving = () => this.sql.run("SELECT owner FROM leaving LIMIT 5").map(({ owner }) => owner as string);
  /** Hesabın bütün alanlarında R2'de duran her şey: dosyalar, bekletilenler ve yedekler. */
  all = (owner: string) => [
    ...(this.sql.run("SELECT space, id FROM files WHERE owner = ?", owner) as { space: string; id: string }[]),
    ...this.sql.run("SELECT space, id FROM held WHERE owner = ?", owner).map(({ space, id }) => ({ space: space as string, id: heldKey(id as string) })),
    ...this.sql.run("SELECT space, id FROM backed WHERE owner = ?", owner).map(({ space, id }) => ({ space: space as string, id: backupKey(Number(id)) })),
  ];

  list = (owner: string, space: string) => this.sql.run("SELECT id FROM files WHERE owner = ? AND space = ?", owner, space).map(({ id }) => id as string);
}

/** Yalnız kapı, hesaplar ve defterler çağırır; dışarıdan ulaşılamaz. */
export class Depot {
  private readonly ledger: Ledger;
  private readonly count = { read: 0, written: 0 };
  private told = { read: 0, written: 0 };
  constructor(
    state: DurableObjectState,
    private readonly env: Env,
  ) {
    this.ledger = new Ledger(sqlOf(state, this.count));
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(() => this.answer(request).finally(() => this.spendOwn()));
  }
  /** Bu nesneye gelen istek ve onun yazıp okudukları da aynı ortak haktandır. */
  private async spendOwn() {
    const [rows, reads] = [this.count.written - this.told.written, this.count.read - this.told.read];
    this.told = { ...this.count };
    const counts = { rows: chance(rows, LIMITS.rows.step), reads: chance(reads, LIMITS.reads.step), asks: chance(0.5, LIMITS.asks.step) };
    if (counts.rows || counts.reads || counts.asks) await this.spend("", counts);
  }
  private async spend(owner: string, counts: Partial<Counts>, bytes?: number) {
    const { first, ...all } = this.ledger.spend(owner, counts, bytes);
    if (first) this.ledger.unbar(this.env.BLOCKED_EMAILS);
    // Yarıda kalmış silme kendiliğinden sürer; çalar saati de kaçırdıysa her günün ilk kullanımı onu yeniden başlatır.
    if (first) await Promise.allSettled(this.ledger.leaving().map((each) => this.env.ACCOUNT.getByName(each).fetch(new Request("https://hesap/session/resume", { method: "POST", headers: { "x-owner": each }, body: "{}" }))));
    return all;
  }
  private async answer(request: Request): Promise<unknown> {
    const { owner, space, id, ids, size, spare, person, free, counts, bytes, names, shut } = (await request.json()) as { owner: string; space: string; id: string; ids: string[]; size: number; spare: number; person: string; free: boolean; counts: Partial<Counts>; bytes?: number; names: string[]; shut?: boolean };
    const work = new URL(request.url).pathname;
    if (work === "/reserve") return this.ledger.reserve(owner, space, id, size);
    if (work === "/release") return this.ledger.release(owner, space, ids);
    if (work === "/hold") return this.ledger.hold(owner, space, ids);
    if (work === "/unhold") return this.ledger.unhold(owner, space, ids);
    if (work === "/back") return this.ledger.back(owner, space, id, size, spare);
    if (work === "/unback") return this.ledger.unback(owner, space, ids);
    if (work === "/extras") return this.ledger.extras(owner, space);
    if (work === "/room") return this.ledger.room(owner);
    if (work === "/list") return this.ledger.list(owner, space);
    if (work === "/ownerOf") return this.ledger.ownerOf(person);
    if (work === "/bar") return this.ledger.bar(owner, names);
    if (work === "/join" && !this.ledger.ownerOf(person) && this.ledger.isBarred(person, this.env.BLOCKED_EMAILS)) return false;
    // Yeni hesap alınmıyor.
    if (work === "/join" && shut && !this.ledger.ownerOf(person)) return null;
    if (work === "/join") return this.ledger.join(person, owner, free);
    if (work === "/leave") return this.ledger.leave(owner);
    if (work === "/all") return this.ledger.all(owner);
    if (work === "/gone") return this.ledger.gone(owner);
    if (work === "/spend") return this.spend(owner, counts, bytes);
    throw new StoreError("missing", "böyle bir iş yok");
  }
}

/** Tek nesneye sorar; reddederse aynı hatayı verir. */
export async function askDepot<T>({ DEPOT }: Env, work: string, body: object): Promise<T> {
  const answer = await DEPOT.getByName("depo").fetch(new Request(`https://depo/${work}`, { method: "POST", body: JSON.stringify(body) }));
  const said = (await answer.json()) as T;
  if (!answer.ok) {
    const { kind, message, until } = said as { kind: ErrorKind; message: string; until?: number };
    throw new StoreError(kind, message, undefined, until);
  }
  return said;
}
