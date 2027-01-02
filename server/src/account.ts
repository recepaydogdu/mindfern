import { Apps } from "./apps";
import { isIn } from "./blocked";
import { askDepot } from "./depot";
import { answerOf, sqlOf } from "./durable";
import { keyOf } from "./files";
import type { Env } from "./index";
import { chance, type Counts, LIMITS, Meter, MOST_SPACES, nextDay, type Room, type Spare, type Stop } from "./limits";
import { deviceOf, encode64, keysOf, send, topicOf } from "./push";
import { Pushes } from "./pushes";
import { type Due, isZone } from "./remind";
import { ClosedSessions, type Session, Sessions } from "./sessions";
import { Spaces } from "./spaces";
import type { ErrorKind, SpaceList } from "../../src/store/types";
import type { Received } from "../../src/store/sync";
import { invalid, isRecord, type Sql, StoreError } from "./sql";
import { wordsIn } from "./words";

/** Silme yarıda kaldıysa bu kadar sonra yeniden denenir. */
const AGAIN = 10 * 60 * 1000;
const FILES_AT_ONCE = 1000;

/** Silinmekte olan hesaptan kalan tek kayıt. */
interface Leaving {
  owner: string;
  /** Bütün alanların kimlikleri. */
  all: string[];
  /** Daha silinmemiş olanlar. */
  left: string[];
  /** Notlar ve dosyalar silindi; silme sürerken yolda olan istekler için bir kez daha bakılacak. */
  swept: boolean;
}

/** Oturumla birlikte dönen kullanım bilgisi. */
export interface Allowance {
  stop?: Stop;
  room: Room;
}

/** Bir kişinin hesabı: açık oturumları, kullanımı ve çalışma alanlarının listesi. Notlar burada değil, her alanın kendi defterindedir. */
export class Account {
  private spaces: Spaces | undefined;
  private readonly sessions: Sessions;
  private readonly apps: Apps;
  private readonly closed: ClosedSessions;
  private readonly meter: Meter;
  private readonly pushes: Pushes;
  private readonly sql: Sql;
  private readonly count = { read: 0, written: 0 };
  private told = { read: 0, written: 0 };
  private finishing: Promise<void> | undefined;
  /** Kapatılmış hesabın açık haber bağlantıları kesildi mi? */
  private hung = false;
  /** Alanın yerini en son ayıran iş. */
  private readonly latest = new Map<string, object>();
  /** Şu an doldurulan yeni alanlar. */
  private readonly adding = new Map<string, Promise<SpaceList>>();
  /** Süren temizlik. İkincisi başlamaz: geç kalan silme, bu arada yeniden açılan alanın defterine gitmesin. */
  private clearing?: Promise<void>;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {
    this.sessions = new Sessions(sqlOf(state, this.count));
    this.apps = new Apps(sqlOf(state, this.count));
    this.closed = new ClosedSessions(sqlOf(state, this.count));
    this.sql = sqlOf(state, this.count);
    this.meter = new Meter(this.sql);
    this.pushes = new Pushes(this.sql);
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(async () => {
      const owner = request.headers.get("x-owner")!;
      const body = ((await request.json()) ?? {}) as Record<string, unknown>;
      const [, side, work] = new URL(request.url).pathname.split("/");
      try {
        if (side === "session") return await this.session(work!, body, owner);
        // Silinirken yolda olan istek yeni bir şey kurmasın.
        if (this.leaving()) throw new StoreError("missing", "hesap silindi");
        this.spaces ??= new Spaces(sqlOf(this.state, this.count));
        return await this.answer(work ?? side!, body, owner, request.headers.get("x-session") ?? "");
      } finally {
        await this.spendOwn(owner);
      }
    });
  }

  // ——— Kullanım ———

  /** Oturumu olmayan hesabın sayacı kurulmaz: uydurma ya da silinmiş hesapta iz kalmasın. */
  private async spend(owner: string, counts: Partial<Counts>, size?: { space: string; bytes: number }) {
    if (!this.sessions.ready || this.leaving()) return;
    if (!size && !Object.values(counts).some(Boolean)) return;
    const bytes = size && this.meter.sizeWith(size.space, size.bytes);
    const all = await askDepot<{ counts: Counts; size: number }>(this.env, "spend", { owner, counts, bytes }).catch((error) => void console.error("kullanım toplanamadı", (error as Error).name));
    if (this.sessions.ready && !this.leaving()) this.meter.add(counts, size, all ?? undefined);
  }
  /** Kendiliğinden yapılan işten önce toplamın son hâli sorulur: günlerdir açılmamış hesabın bildiği eskidir. */
  private async canSpare(owner: string, what: Spare): Promise<boolean> {
    const all = await askDepot<{ counts: Counts; size: number }>(this.env, "spend", { owner, counts: { asks: chance(1, LIMITS.asks.step) } });
    if (this.leaving() || !this.sessions.ready) return false;
    this.meter.learn(all.counts, all.size);
    return this.meter.canSpare(what);
  }
  /** Büyük bir işin hakkını önceden ayırır; sığmıyorsa hiçbir şey ayrılmaz. */
  private async reserve(owner: string, counts: Partial<Counts>, grow?: { space: string; want: number | null }): Promise<number | undefined> {
    const refuse = (kind: "dayLimit" | "dayFull") => new StoreError(kind, "bugünkü hak yetmiyor", undefined, nextDay(Date.now()));
    const short = this.meter.short(counts);
    if (short) throw refuse(short);
    // Hesaba hemen yazılır: aynı anda gelen öbür istek aynı hakkı bir daha ayıramaz.
    this.meter.add({ ...counts, asks: chance(0.5, LIMITS.asks.step) });
    const before = grow && this.meter.room(grow.space).here;
    const given = grow && this.meter.lease(grow.space, grow.want ?? Number.POSITIVE_INFINITY);
    const me = {};
    if (grow) this.latest.set(grow.space, me);
    const minus = Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, -count]));
    /** Defter bunları almadı. Aynı alana arada başka bir iş yer ayırdıysa o yer artık onundur. */
    const undo = () => {
      if (!this.sessions.ready || this.leaving()) return;
      const mine = grow && this.latest.get(grow.space) === me && this.meter.room(grow.space).here === given;
      this.meter.add(minus, mine ? { space: grow.space, bytes: before! } : undefined);
    };
    const tell = (counts: Partial<Counts>) => askDepot<{ counts: Counts; size: number }>(this.env, "spend", { owner, counts, ...(grow && { bytes: this.meter.sizeWith(grow.space, this.meter.room(grow.space).here) }) });
    const all = await tell(counts).catch((error) => {
      undo();
      throw error;
    });
    if (this.leaving()) return given;
    this.meter.learn(all.counts, all.size);
    if (all.counts.rows <= LIMITS.rows.all && all.counts.reads <= LIMITS.reads.all) return given;
    // Hak bu arada başka hesaplarda bitmiş; ayrılan geri verilir.
    undo();
    await tell(minus).catch((error) => console.error("kullanım toplanamadı", (error as Error).name));
    throw refuse("dayFull");
  }
  /** Hesap nesnesinin kendi yazıp okuduğu. */
  private async spendOwn(owner: string) {
    const [rows, reads] = [this.count.written - this.told.written, this.count.read - this.told.read];
    this.told = { ...this.count };
    await this.spend(owner, { rows: chance(rows, LIMITS.rows.step), reads: chance(reads, LIMITS.reads.step) });
  }
  private async allow(owner: string, work: unknown, space: unknown): Promise<Allowance> {
    const outside = work === "outside";
    const stop = this.meter.stop(outside);
    if (outside && (!stop || stop.what === "write")) this.meter.outside();
    // Durdurulmuş hesabın istekleri sayılmaz; sayılsaydı her biri bir satır daha yazardı.
    if (stop?.what !== "all") await this.spend(owner, { asks: chance(1, LIMITS.asks.step) });
    return { ...(stop && { stop }), room: this.meter.room(typeof space === "string" ? space : "") };
  }

  // ——— Hesabı silme ———

  private hasTable = (name: string) => this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?", name).length > 0;
  private leaving(): Leaving | undefined {
    const [row] = this.hasTable("leaving") ? this.sql.run("SELECT value FROM leaving") : [];
    return row && (JSON.parse(row.value as string) as Leaving);
  }
  private keepLeaving(leaving: Leaving) {
    this.sql.run("CREATE TABLE IF NOT EXISTS leaving (one INTEGER PRIMARY KEY CHECK (one = 1), value TEXT NOT NULL)");
    this.sql.run("INSERT OR REPLACE INTO leaving VALUES (1, ?)", JSON.stringify(leaving));
  }

  /**
   * Hesabı siler. Önce silineceği yazılır ve oturumlar kapanır; bundan sonra geri dönüş yoktur. Kalanı yarıda kesilirse
   * çalar saat sürdürür. Her şey bittiyse `true`.
   */
  private async remove(owner: string): Promise<boolean> {
    if (!this.leaving()) {
      // Kapatılmış hesap silinince kişi listeye takılı kalır. Bu yazılamazsa silme hiç başlamaz.
      const names = this.blockedAs();
      if (names.length) await askDepot(this.env, "bar", { owner, names });
      this.spaces ??= new Spaces(sqlOf(this.state, this.count));
      const { list, deleted } = this.spaces.list();
      const all = [...[...list, ...deleted].map(({ id }) => id), ...this.spaces.unfinished()];
      await this.state.storage.setAlarm(Date.now() + AGAIN);
      this.sql.whole(() => {
        this.keepLeaving({ owner, all, left: all, swept: false });
        for (const table of ["sessions", "apps", "grants", "closed", "names", "kept", "used", "push"]) this.sql.run(`DROP TABLE IF EXISTS ${table}`);
      });
      this.spaces = undefined;
      // Açık sekmeler hesabın silindiğini duyar ve gönderemediklerini bırakır.
      await Promise.allSettled(all.map((id) => this.tell(owner, id, "erased")));
    }
    return this.finish().then(() => true, (error) => (console.error("hesap silme sürecek", (error as Error).name), false));
  }
  /** Kaldığı yerden sürdürür. Aynı anda bir kez çalışır. */
  private finish(): Promise<void> {
    return (this.finishing ??= this.sweep().finally(() => (this.finishing = undefined)));
  }
  private async sweep() {
    const now = this.leaving();
    if (!now) return;
    const { owner } = now;
    // Kişi yeniden girerse bu hesabı değil, boş bir hesabı açar.
    if (!now.swept) await askDepot(this.env, "leave", { owner });
    while (now.left.length) {
      await this.tell(owner, now.left[0]!, "wipe");
      now.left = now.left.slice(1);
      this.keepLeaving(now);
    }
    // Hiçbir defterde yazmayan dosya da kalmasın.
    const files = await askDepot<{ space: string; id: string }[]>(this.env, "all", { owner });
    for (let at = 0; at < files.length; at += FILES_AT_ONCE) await this.env.FILES.delete(files.slice(at, at + FILES_AT_ONCE).map(({ space, id }) => keyOf(owner, space, id)));
    if (!now.swept) {
      this.keepLeaving({ ...now, left: now.all, swept: true });
      return this.state.storage.setAlarm(Date.now() + AGAIN);
    }
    await askDepot(this.env, "gone", { owner });
    await this.state.storage.deleteAlarm();
    await this.state.storage.deleteAll();
  }
  async alarm() {
    if (!this.leaving()) return;
    // Önce sonraki deneme kurulur: Cloudflare hata veren çalar saati yalnız birkaç kez yeniden çalar.
    await this.state.storage.setAlarm(Date.now() + AGAIN);
    await this.finish().catch((error) => console.error("hesap silme sürecek", (error as Error).name));
  }

  /**
   * Sahip bu hesabı kapattı mı? Hesabın girdiği bütün adreslere ve kişinin koduna bakılır: Google'daki adresini
   * değiştiren yine kapalıdır. Kimse kapatılmamışsa hiçbir şey okunmaz.
   */
  private isBlocked = (...more: string[]) => this.blockedAs(...more).length > 0;
  /** Listede tutan adları. */
  private blockedAs(...more: string[]): string[] {
    const list = this.env.BLOCKED_EMAILS;
    if (!list?.trim()) return [];
    const names = [["names", "name"], ["sessions", "email"], ["apps", "email"]].flatMap(([table, column]) => (this.hasTable(table!) ? this.sql.run(`SELECT DISTINCT ${column} AS name FROM ${table}`) : []));
    return [...new Set([...more, ...names.map(({ name }) => name as string)])].filter((name) => isIn(list, name));
  }
  private remember(...names: string[]) {
    this.sql.run("CREATE TABLE IF NOT EXISTS names (name TEXT PRIMARY KEY) WITHOUT ROWID");
    for (const name of names) this.sql.run("INSERT OR IGNORE INTO names VALUES (?)", name);
  }

  /** Kapının sorduğu işler; dışarıdan çağrılamaz. */
  private async session(work: string, body: Record<string, unknown>, owner: string): Promise<unknown> {
    const { hash, email, challenge, id, name, space } = body as Record<string, string>;
    // Depo bunu, süren silmenin ona sorduğu bir işin içinden de çağırabilir; o silmeyi beklese ikisi de hiç bitmezdi.
    if (work === "resume") return this.finishing ? undefined : this.finish();
    if (work === "deleteAccount") return this.remove(owner);
    if (work === "pushSend") return this.leaving() || !this.sessions.ready ? { again: [] } : this.pushSend(owner, space!, body.notices as Due[], body.only as string[] | undefined);
    // Kapı, eski hesabı olan kişiyi bununla tanır; silinmekte olan artık onun değildir.
    if (work === "lives") return !this.leaving() && this.sessions.ready;
    if (this.leaving()) return null;
    if (work === "check" || work === "checkApp") {
      if (this.sessions.ready && this.isBlocked()) {
        await this.cutLive(owner);
        return false;
      }
      this.hung = false;
      const session: Partial<Session> | null = work === "check" ? this.sessions.check(hash!) : this.apps.check(hash!);
      if (session) return { ...session, ...(await this.allow(owner, body.work, space)) };
      // Kapanmış oturumla gelen istek de sunucunun toplamından düşer; hesabın kendi hakkından değil.
      const asks = this.sessions.ready ? chance(1, LIMITS.asks.step) : 0;
      if (asks) await askDepot(this.env, "spend", { owner, counts: { asks } }).catch(() => {});
      return null;
    }
    if (work === "checkClosed") {
      if (!this.isBlocked()) {
        // Kapatma kalktı: kişi olağan yoldan girer. Yeniden kapatılırsa eski dar oturum geri gelmez.
        this.closed.leave(null);
        return false;
      }
      const session = this.closed.check(hash!);
      return session && { ...session, ...(await this.allow(owner, body.work, space)) };
    }
    if (work === "enterClosed") {
      const { person } = body as Record<string, string>;
      if (!this.sessions.ready || !this.isBlocked(email!, person!)) return null;
      this.closed.enter(hash!, email!);
      // Sonraki isteklerde hesabın kapalı olduğu bu adlardan anlaşılır.
      this.remember(email!, person!);
      await this.cutLive(owner);
      return true;
    }
    if (work === "leaveClosed") return this.closed.leave(hash!);
    if (work === "spent") return this.spend(owner, { ...(body.counts as Partial<Counts>), asks: chance(0.5, LIMITS.asks.step) }, body.size as { space: string; bytes: number } | undefined);
    if (work === "spare" && !(await this.canSpare(owner, "backup"))) throw new StoreError("dayFull", "bugünkü hak yedeğe yetmiyor", undefined, nextDay(Date.now()));
    if (work === "reserve" || work === "spare") return this.reserve(owner, body.counts as Partial<Counts>, body.grow as { space: string; want: number | null } | undefined);
    if (work === "enter") {
      const { person } = body as Record<string, string>;
      if (this.isBlocked(email!, person!)) return false;
      this.sessions.enter(hash!, email!);
      this.remember(email!, person!);
      return true;
    }
    if (work === "grant") return this.apps.grant(hash!, challenge!, email!);
    if (work === "redeem") return this.isBlocked() ? null : this.apps.redeem(hash!, challenge!);
    if (work === "enterApp") return this.apps.enter(hash!, id!, email!, name!);
    if (work === "devices") return this.apps.list();
    if (work === "leaveApp") return this.leaveApp(hash!, owner);
    if (work === "leaveDevice") {
      const found = this.apps.hashOf(id);
      if (found) await this.leaveApp(found, owner);
      return this.apps.list();
    }
    if (work !== "leave") throw new StoreError("missing", "böyle bir iş yok");
    // Uydurma ya da eski biçimli bir çerezle gelen çıkış, olmayan bir hesap kurmasın.
    if (!this.sessions.ready) return null;
    const which = body.hash as string | null;
    this.sessions.leave(which);
    await this.pushOff(owner, which);
    // "Bütün cihazlar" bağlı uygulamaları ve bekleyen kodları da kapsar.
    if (which === null) this.apps.leave(null);
    await this.hangUp(owner, which);
  }
  /** Kapatılmış hesabın açık haber bağlantıları bir kez kesilir. */
  private async cutLive(owner: string) {
    if (!this.hung) await this.hangUp(owner, null);
    this.hung = true;
  }
  private async leaveApp(hash: string, owner: string) {
    this.apps.leave(hash);
    await this.hangUp(owner, hash);
  }
  private async hangUp(owner: string, hash: string | null) {
    // Çıkan sekmelerin açık haber bağlantıları da kapanır.
    this.spaces ??= new Spaces(sqlOf(this.state, this.count));
    const { list, deleted } = this.spaces.list();
    // Silinmiş alanın sekmesi de açık kalmış olabilir.
    await Promise.allSettled([...list, ...deleted].map(({ id }) => this.tell(owner, id, "signOut", { session: hash })));
  }

  // ——— Bildirimler ———

  /** Alanın defterine bildirimlerin açık olup olmadığını, dili ve saat dilimini söyler. Defter aynısını zaten biliyorsa bir şey yazmaz. */
  private async tellPlace(owner: string, ...spaces: string[]) {
    const place = this.pushes.place();
    const clock = this.spaces!.shared()?.clock ?? null;
    await Promise.allSettled(spaces.map((id) => this.tell(owner, id, "push", { place: place ? { ...place, clock } : null })));
  }
  private allSpaces = () => this.spaces!.list().list.map(({ id }) => id);
  private async pushOff(owner: string, session: string | null) {
    if (!this.pushes.off(session)) return;
    this.spaces ??= new Spaces(sqlOf(this.state, this.count));
    // Kalan cihaz varsa hatırlatmalar sürer.
    if (!this.pushes.place()) await this.tellPlace(owner, ...this.allSpaces());
  }
  private pushState(session: string) {
    const keys = keysOf(this.env.PUSH_PRIVATE_KEY);
    const mine = keys && this.pushes.list().find((each) => each.session === session);
    return { key: keys ? encode64(keys.open) : null, on: !!mine, names: mine?.names ?? true };
  }
  /**
   * Defterin vakti gelmiş saydığı hatırlatmaları cihazlara gönderir. Hizmeti o an alamayan cihazları döner; defter yalnız
   * onları yeniden dener. İşin adını kapatan cihaza ad hiç gönderilmez. `rest`: bugünkü hak doldu, defter o ana kadar
   * hiç sormaz; yoksa her dakikaya hatırlatma kuran bir hesap, bir şey gönderilmese de herkesin hakkını bitirirdi.
   */
  private async pushSend(owner: string, space: string, notices: Due[], only?: string[]): Promise<{ again: string[]; rest?: number }> {
    const keys = keysOf(this.env.PUSH_PRIVATE_KEY);
    this.spaces ??= new Spaces(sqlOf(this.state, this.count));
    const { list } = this.spaces.list();
    const here = list.find(({ id }) => id === space);
    const place = this.pushes.place();
    if (!place) {
      // Cihazların hepsinin oturumu bitmiş: adresleri silinir, defterler saat kurmayı bırakır.
      this.pushes.off(null);
      await this.tellPlace(owner, ...this.allSpaces());
      return { again: [] };
    }
    const rest = { again: [], rest: nextDay(Date.now()) };
    const devices = this.pushes.list().filter(({ session }) => !only || only.includes(session));
    // Gönderilmeyen de sayılır; onun için de saat çalmıştır.
    if (!this.pushes.count(Math.max(1, devices.length * notices.length)) || !(await this.canSpare(owner, "push"))) return rest;
    if (!devices.length || !keys || !here || this.isBlocked() || (this.spaces.shared()?.notices as { off?: unknown } | null | undefined)?.off === true) return { again: [] };
    const t = wordsIn(place.lang);
    const name = list.length > 1 ? here.name : "";
    const again = new Set<string>();
    await Promise.all(
      devices.map(async (device) => {
        for (const { id, page, title, body } of notices) {
          const tag = `${space}/${id}`;
          const said = device.names ? { title: title.slice(0, 200), body: [name, body].filter(Boolean).join(" · ").slice(0, 300) } : { title: t("push.hidden"), body: t("push.hiddenBody") };
          const sent = await send(device, JSON.stringify({ tag, space, page, ...said }), await topicOf(tag), keys);
          if (sent === "later") again.add(device.session);
          if (sent !== "gone") continue;
          // Bu sırada yeniden kaydolduysa yenisi kalır.
          if (this.pushes.list().some(({ session, endpoint }) => session === device.session && endpoint === device.endpoint)) this.pushes.off(device.session);
          return;
        }
      }),
    );
    if (!this.pushes.place()) await this.tellPlace(owner, ...this.allSpaces());
    return { again: [...again] };
  }
  private async pushWork(work: string, body: Record<string, unknown>, owner: string, session: string): Promise<unknown> {
    if (work === "pushState") return this.pushState(session);
    if (work === "pushOff") {
      await this.pushOff(owner, session);
      return this.pushState(session);
    }
    const keys = keysOf(this.env.PUSH_PRIVATE_KEY);
    if (!keys) throw new StoreError("missing", "bildirimler bu sunucuda kapalı");
    if (work === "pushOn") {
      const { names, lang, zone } = body;
      const device = await deviceOf(body);
      if (!device || typeof names !== "boolean" || (lang !== "tr" && lang !== "en") || !isZone(zone)) throw invalid("abonelik okunamadı");
      // Beklerken oturum kapanmış ya da hesap silinmiş olabilir.
      if (this.leaving() || !this.sessions.check(session)) throw new StoreError("missing", "oturum kapandı");
      this.pushes.on(session, device, names, lang, zone);
      await this.tellPlace(owner, ...this.allSpaces());
      return this.pushState(session);
    }
    const device = this.pushes.list().find((each) => each.session === session);
    if (!device || !this.pushes.count(1)) return { sent: false };
    const t = wordsIn(this.pushes.place()!.lang);
    const sent = await send(device, JSON.stringify({ tag: "deneme", title: t("notice.test"), body: t("notice.testBody") }), await topicOf("deneme"), keys);
    if (sent === "gone") await this.pushOff(owner, session);
    return { sent: sent === "sent" };
  }

  private async answer(work: string, body: Record<string, unknown>, owner: string, session: string): Promise<unknown> {
    const spaces = this.spaces!;
    const { id } = body;
    if (work === "list") {
      await this.dropUnfinished(owner).catch((error) => console.error("yarım alan silinemedi", (error as Error).name));
      return spaces.list();
    }
    // `notes`: yazılara kalan yer. Mac, bağlanmadan önce sığmayacağını söyleyebilsin.
    if (work === "room") return { ...(await askDepot<{ used: number; left: number }>(this.env, "room", { owner })), notes: this.meter.room("").most };
    if (work === "where" || work === "share") await this.spend(owner, { asks: chance(0.5, LIMITS.asks.step) });
    if (work === "where") return { space: spaces.where(body.space), shared: spaces.shared(), about: spaces.about(body.space) };
    if (work === "share") return spaces.share(body.values);
    if (work === "add") {
      await this.dropUnfinished(owner).catch((error) => console.error("yarım alan silinemedi", (error as Error).name));
      const going = this.adding.get(id as string);
      if (going && body.batch !== undefined) return going;
      const now = spaces.list();
      if (now.list.length + now.deleted.length + this.adding.size >= MOST_SPACES) throw new StoreError("full", "en çok 20 alan olabilir");
      if (body.batch !== undefined) {
        const filling = this.addFilled(owner, session, body).finally(() => this.adding.delete(id as string));
        this.adding.set(id as string, filling);
        return filling;
      }
      const list = spaces.add(id, body.name, body.icon);
      await this.tell(owner, id as string, "create");
      if (this.pushes.place()) await this.tellPlace(owner, id as string);
      return list;
    }
    if (work === "change") return spaces.change(id, body);
    if (work === "enter") return spaces.open(id);
    if (work === "delete") {
      // Son açılan alan, silen sekmenin açık alanı olmayabilir.
      if (spaces.list().open === id && body.from !== id) spaces.open(body.from);
      const list = spaces.delete(id);
      await this.tell(owner, id as string, "leave");
      return list;
    }
    if (work === "restoreSpace") {
      const list = spaces.restore(id);
      if (this.pushes.place()) await this.tellPlace(owner, id as string);
      return list;
    }
    if (work.startsWith("push")) return this.pushWork(work, body, owner, session);
    if (work === "erase") {
      for (const each of id == null ? spaces.expired() : [id as string]) {
        // Önce listeye bakılır: yalnız silinmişlerin arasındaki alanın notları silinir.
        if (!spaces.list().deleted.some((space) => space.id === each)) throw new StoreError("invalid", "böyle bir silinmiş alan yok");
        await this.tell(owner, each, "wipe");
        spaces.erase(each);
        await this.spend(owner, {}, { space: each, bytes: 0 });
      }
      return spaces.list();
    }
    throw new StoreError("missing", "böyle bir iş yok");
  }

  /**
   * Alanı hazır sayfalarıyla açar. Önce defteri doldurulur, listeye en son girer: istek yarıda kesilirse alan hiç görünmez.
   * Yanıttaki `filled`, sayfaların yazıldığını söyler; eski sunucu bunu söylemez, sekme sayfaları ayrıca gönderir.
   */
  private async addFilled(owner: string, session: string, { id: wanted, name, icon, batch }: Record<string, unknown>): Promise<SpaceList & { filled: true }> {
    const spaces = this.spaces!;
    if (!isRecord(batch)) throw invalid("kayıt okunamadı");
    const id = spaces.begin(wanted, name, icon);
    try {
      await this.tell(owner, id, "create");
      const body = JSON.stringify({ via: batch.tab, since: null, batches: [batch] });
      const headers = { "x-owner": owner, "x-space": id, "x-session": session, "content-length": String(new TextEncoder().encode(body).length), ...(this.sessions.ready && { "x-room": String(this.meter.room(id).here) }) };
      const answer = await notebookOf(this.env, owner, id).fetch(new Request("https://defter/api/apply", { method: "POST", headers, body }));
      const said = (await answer.json()) as Partial<Received> & { kind: ErrorKind; message: string; until?: number };
      if (!answer.ok) throw new StoreError(said.kind, said.message, undefined, said.until);
      const [done] = said.results ?? [];
      if (!done || done.problem) throw new StoreError(done?.problem?.kind ?? "other", done?.problem?.message ?? "alan hazırlanamadı");
      if (this.leaving()) throw new StoreError("missing", "hesap silindi");
      const list = spaces.add(id, name, icon);
      spaces.finish(id);
      if (this.pushes.place()) await this.tellPlace(owner, id);
      return { ...list, filled: true };
    } catch (error) {
      if (this.leaving()) await this.tell(owner, id, "wipe").catch(() => {});
      else await this.wipeUnfinished(owner, id).catch((error) => console.error("yarım alan silinemedi", (error as Error).name));
      throw error;
    }
  }
  /** Listeye girmemiş alanın defterini siler. Girmişse yalnız işareti kalkar. */
  private async wipeUnfinished(owner: string, id: string) {
    const { list, deleted } = this.spaces!.list();
    if (![...list, ...deleted].some((space) => space.id === id)) {
      await this.tell(owner, id, "wipe");
      await this.spend(owner, {}, { space: id, bytes: 0 });
    }
    if (!this.leaving()) this.spaces!.finish(id);
  }
  /** Sunucu alan açarken kapandıysa kalanlar. */
  private dropUnfinished(owner: string): Promise<void> {
    return (this.clearing ??= (async () => {
      for (const id of this.spaces!.unfinished()) if (!this.adding.has(id)) await this.wipeUnfinished(owner, id);
    })().finally(() => (this.clearing = undefined)));
  }

  private async tell(owner: string, space: string, work: string, body: object = {}) {
    const answer = await notebookOf(this.env, owner, space).fetch(new Request(`https://defter/inside/${work}`, { method: "POST", headers: { "x-owner": owner, "x-space": space }, body: JSON.stringify(body) }));
    if (!answer.ok) throw new StoreError("other", "alan hazırlanamadı");
  }
}

/** İlk alanın defteri, alanlar gelmeden önce yazılanların durduğu yerdir. */
export const notebookOf = ({ NOTEBOOK }: Env, owner: string, space: string) => NOTEBOOK.getByName(space === "ilk" ? owner : `${owner}/${space}`);
export const accountOf = ({ ACCOUNT }: Env, owner: string) => ACCOUNT.getByName(owner);
