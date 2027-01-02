import type { ErrorKind, Json } from "../../src/store/types";
import { same } from "../../src/store/merge";
import { type Changes, type Received, type Sent, stepsOf } from "../../src/store/sync";
import { SNOOZED } from "../../src/reminders/turns";
import type { Translate } from "../../src/i18n";
import { accountOf } from "./account";
import { type About, collectPart, collectWhole, recordsOf, restore, ROWS_PER_RECORD } from "./backup";
import { Backups } from "./backups";
import { answerOf, sqlOf } from "./durable";
import type { Env } from "./index";
import { Files } from "./files";
import { BURST, chance, type Counts, GROWTH, LEASE, LIMITS, ROWS_PER_STEP, SLACK } from "./limits";
import { type Due, dueNow, indexReminders, type Place } from "./remind";
import * as find from "./search";
import { FIRST, gone, sharedOf, withShared } from "./spaces";
import { type Sql, StoreError } from "./sql";
import { changesForApp, forApp, named, Store } from "./store";
import type { NotebookWork } from "./works";
import { wordsIn } from "./words";

/** Bundan büyük haber gönderilmez; sekme değişiklikleri kendisi ister. */
const LONGEST_NEWS = 500_000;

/** Haber bağlantısını hangi oturumun, ne zamana kadar açtığı. */
interface Seen {
  session: string;
  until: number;
  /** Bağlı uygulama; ona yalnız sıra numarası gider. */
  app?: boolean;
}
const seenBy = (socket: WebSocket) => socket.deserializeAttachment() as Seen;

/** Bildirim hizmeti alamadıysa yeniden denenene kadar geçen süreler. */
const AGAIN = [1, 5, 15].map((minutes) => minutes * 60_000);
/** Hatırlatmalara bakılamadıysa bu kadar sonra yeniden bakılır. Saat geçmişe kurulu kalsaydı durmadan çalar, herkesin günlük hakkını bitirirdi. */
const REMIND_AGAIN = 15 * 60_000;
/** Aynı anda vakti gelen işlerin en çok bu kadarı ayrı ayrı söylenir; kalanı tek bildirimde sayılır. */
const MOST_AT_ONCE = 4;

/** Bildirimleri açık alanın hatırlatma planı; `meta`da durur. */
interface Reminding extends Place {
  /** Bu ana kadarkiler gönderildi. */
  from: number;
  /** Sıradaki hatırlatma. */
  next?: number;
  /** Gönderilmeyi bekleyenler. Önce buraya yazılır, gidince silinir: yarıda kesilen gönderim unutulmaz. */
  left: { id: string; at: number; tries: number; notices: Due[]; only?: string[] }[];
}
/** Kişi bir sabah için otuz iş kurmuş olabilir; telefon otuz kez çalmasın. */
function pressed(due: Due[], t: Translate): Due[] {
  if (due.length <= MOST_AT_ONCE + 1) return due;
  const rest = due.slice(MOST_AT_ONCE);
  const names = rest.slice(0, 3).map(({ title }) => title).join(", ");
  return [...due.slice(0, MOST_AT_ONCE), { ...rest[0]!, page: "", id: `cok|${rest[0]!.at}`, title: t("push.more", { count: String(rest.length) }), body: names }];
}
/** Hatırlatmayı değiştirebilecek işler. `rows`: yalnız bu satırlar değişti; `all`: bütün plan yeniden yapılır. */
function touches({ batches }: Sent): { rows: string[]; all: boolean } {
  const found = { rows: [] as string[], all: false };
  for (const { ops } of batches)
    for (const op of Array.isArray(ops) ? ops : []) {
      if (op?.op !== "put") continue;
      const set = op.set as Record<string, unknown>;
      if (op.table === "settings") found.all ||= op.id === SNOOZED;
      if (op.table !== "pages") continue;
      if (["fields", "trashed_at", "template", "kind"].some((name) => name in set)) found.all = true;
      else if (["props", "parent", "style"].some((name) => name in set)) found.rows.push(op.id);
    }
  return found;
}

/** Yedekleme bir nedenle olmadıysa bu kadar sonra yeniden denenir. */
const BACKUP_AGAIN = 6 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
/** Notlardan bir şey değişti mi; açık sekme ve kenar çubuğu genişliği gibi ayarlar yeni bir yedek gerektirmez. */
const changesNotes = ({ batches }: Sent) => batches.some(({ ops }) => Array.isArray(ops) && ops.some((op) => op && !("table" in op && op.table === "settings")));

/** Bir çalışma alanının defteri: kendi SQLite veritabanı olan Durable Object. */
export class Notebook {
  private store: Store | undefined;
  private files: Files | undefined;
  /** Süren yedekleme; alan silinirken bitmesi beklenir ki silinmiş alandan yedek kalmasın. */
  private backing: Promise<void> | undefined;
  /** Olmayan temizlik bundan önce yeniden denenmez. */
  private notBefore = 0;
  /** Alan kalıcı silinirken yeni istek alınmaz. */
  private closing = false;
  /** Yazılan satırlar; toplu yükleme günlük hakka göre yavaşlar. */
  private readonly count = { read: 0, written: 0 };
  private told = { read: 0, written: 0 };
  /** Hesaptan ayrılmış, daha kullanılmamış hak. */
  private readonly credit = { rows: 0, reads: 0 };
  /** Uyandığından beri önceden ayırmadan kullandığı. */
  private readonly loose = { rows: 0, reads: 0 };
  /**
   * Bu alan için hesaptan ayrılmış yer: defter bundan fazla büyüyemez. Sınır yalnız kapıdan geçen isteklerde vardır; yerel
   * denemede yoktur.
   */
  private lease: number | undefined;
  /** Yer kurulurken ve silinirken sınıra bakılmaz. */
  private free = false;
  /** Yer ayırmış, daha bitmemiş işler. */
  private flying = 0;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {
    // Sekmenin "orada mısın" sorusu uyuyan nesneyi uyandırmadan yanıtlanır.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("?", "!"));
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(async () => {
      const { pathname, searchParams } = new URL(request.url);
      const [, side, work] = pathname.split("/");
      const [owner, space] = [request.headers.get("x-owner")!, request.headers.get("x-space")!];
      this.know(owner, space);
      if (side === "inside") {
        const body = (await request.json()) as { session?: string | null; place?: Place | null };
        return work === "push" ? this.remindIn(owner, space, body.place ?? null) : this.inside(work!, body);
      }
      if (this.closing) throw gone();
      if (!this.store) {
        const sql = this.sql();
        // Hiç açılmamış hesap: indirilecek not yok. Bunu sormak defteri kurmaz.
        if (space === FIRST && work === "backup" && !Store.exists(sql)) return null;
        // Yalnız ilk alan kendiliğinden kurulur; öbürlerini hesap kurar. Silinen alanın yerine boşu açılmaz.
        if (!(space === FIRST && work === "open") && !Store.exists(sql)) throw gone();
        // Yeni sürümün tabloları, yeri dolmuş alanda da kurulur; yoksa defter açılamazdı.
        this.unbound(() => (this.store = new Store(sql)));
      }
      const limited = request.headers.has("x-room");
      if (limited) this.lease ??= Number(request.headers.get("x-room"));
      if (work === "live") return this.listen(searchParams.get("tab"), request.headers.get("x-session")!, Number(request.headers.get("x-until")), request.headers.has("x-app"));
      this.flying++;
      try {
        if (work === "addFile") return await this.files!.add(request);
        const body = ((await request.json()) ?? {}) as Record<string, unknown>;
        if (limited) await this.afford(owner, space, work!, body, Number(request.headers.get("content-length")));
        return await this.answer(work as NotebookWork, body, owner, space, request.headers);
      } finally {
        this.flying--;
        if (limited) await this.report(owner, space).catch((error) => console.error("kullanım bildirilemedi", (error as Error).name));
      }
    });
  }

  private know(owner: string, space: string): Files {
    return (this.files ??= new Files(this.env, owner, space, () => this.store, (): ReadonlySet<string> => (this.store ? this.backups(owner, space, this.store).mentioned() : new Set())));
  }
  private backups = (owner: string, space: string, store: Store) => new Backups(this.env, owner, space, store, this.know(owner, space));
  private size = () => this.state.storage.sql.databaseSize;
  private unbound(work: () => void) {
    this.free = true;
    try {
      work();
    } finally {
      this.free = false;
    }
  }
  /** Yeri dolmuş alanda defteri büyüten kayıt geri alınır; küçülten ve aynı bırakan geçer, silerek yer açılabilir. */
  private sql(): Sql {
    const sql = sqlOf(this.state, this.count);
    return {
      ...sql,
      whole: (work) =>
        sql.whole(() => {
          const before = this.size();
          const done = work();
          const after = this.size();
          if (!this.free && after > before && after > (this.lease ?? Number.POSITIVE_INFINITY) + (after - before <= SLACK.grow ? SLACK.most : 0)) throw new StoreError("notesFull", "hesabın not yeri doldu");
          return done;
        }),
    };
  }
  private ask = (owner: string, work: string, body: object) => accountOf(this.env, owner).fetch(new Request(`https://hesap/session/${work}`, { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify(body) }));
  /** Büyük ya da art arda gelen işin hakkını önceden ayırır. Yetmiyorsa iş hiç başlamaz: yarısı yüklenmiş yedek olmaz. */
  private async afford(owner: string, space: string, work: string, body: Record<string, unknown>, weight: number) {
    const batches = work === "apply" && Array.isArray(body.batches) ? body.batches : [];
    const rows = work === "restore" ? recordsOf(body.backup) * ROWS_PER_RECORD : batches.reduce<number>((sum, batch) => sum + stepsOf(batch?.ops), 0) * ROWS_PER_STEP;
    if (work === "restore" && rows > LIMITS.rows.own) throw new StoreError("full", "yedek çok büyük");
    const need: Partial<Counts> = {};
    if (rows > this.credit.rows && this.loose.rows + rows > BURST.rows) need.rows = Math.max(rows, BURST.rows);
    if (this.credit.reads <= 0 && this.loose.reads > BURST.reads) need.reads = BURST.reads;
    const size = work === "restore" || batches.length ? this.size() + weight * GROWTH.times + this.replaced(batches) + GROWTH.edge : 0;
    const grow = size > this.lease! ? { space, want: size + LEASE.more } : undefined;
    if (need.rows || need.reads || grow) await this.reserve(owner, need, grow);
  }
  private async reserve(owner: string, counts: Partial<Counts>, grow?: { space: string; want: number | null }, work: "reserve" | "spare" = "reserve") {
    const answer = await this.ask(owner, work, { counts, grow });
    if (!answer.ok) {
      const { kind, message, until } = (await answer.json()) as { kind: ErrorKind; message: string; until?: number };
      throw new StoreError(kind, message, undefined, until);
    }
    this.credit.rows += counts.rows ?? 0;
    this.credit.reads += counts.reads ?? 0;
    const given = (await answer.json()) as number | null;
    if (grow && given !== null) this.lease = Math.max(this.lease!, given);
  }
  /** Üstüne yazılacakların boyu: eski hâlleri geçmişe girebilir. */
  private replaced(batches: { ops?: unknown }[]): number {
    const ids = batches.flatMap(({ ops }) => (Array.isArray(ops) ? ops : []).flatMap((op) => [op?.id, op?.set?.page].filter((id) => typeof id === "string")));
    if (!ids.length) return 0;
    // Harf sayısı baytın altında kalabilir.
    return 2 * Number(this.store!.sql.run("SELECT coalesce(sum(length(content)), 0) AS n FROM contents WHERE page IN (SELECT value FROM json_each(?))", JSON.stringify([...new Set(ids)]))[0]!.n);
  }
  /** Ayrılan yer işe yetmediyse hesapta kalan bütün yer istenir ve iş bir kez daha yapılır. */
  private async roomy<T>(owner: string, space: string, work: () => T, short: (done: T) => boolean): Promise<T> {
    const done = work();
    if (this.lease === undefined || !short(done)) return done;
    const before = this.lease;
    await this.reserve(owner, {}, { space, want: null });
    return this.lease > before ? work() : done;
  }
  /** Kullanılanı önce ayrılmış haktan düşer. Kalanı hesaba bildirir; çoğu istekte bildirecek bir şey çıkmaz. */
  private async report(owner: string, space: string, always = false) {
    const { read, written } = this.count;
    const used = { rows: written - this.told.written, reads: read - this.told.read };
    this.told = { read, written };
    for (const each of ["rows", "reads"] as const) {
      const paid = Math.min(this.credit[each], used[each]);
      this.credit[each] -= paid;
      used[each] -= paid;
      this.loose[each] += used[each];
    }
    const counts = { rows: chance(used.rows, LIMITS.rows.step), reads: chance(used.reads, LIMITS.reads.step) };
    const bytes = this.size();
    // Süren başka bir iş varsa onun ayırdığı yer geri verilmez.
    const idle = this.lease! - bytes;
    const size = idle < 0 ? { space, bytes } : idle > LEASE.idle && !this.flying ? { space, bytes: bytes + LEASE.more } : undefined;
    if (size) this.lease = size.bytes;
    if (!always && !counts.rows && !counts.reads && !size) return;
    await this.ask(owner, "spent", { counts, size });
  }

  /** Hesabın istediği işler; dışarıdan çağrılamaz. */
  private async inside(work: string, { session }: { session?: string | null }) {
    if (work === "signOut") return this.tell({ signedOut: true }, this.state.getWebSockets().filter((socket) => session === null || seenBy(socket).session === session));
    if (work === "erased") return this.tell({ accountGone: true });
    if (work === "create") this.unbound(() => (this.store = new Store(this.sql())));
    else if (work === "wipe") {
      this.store = undefined;
      this.lease = undefined;
      // Önce dosyalar: yarıda kalırsa alan listede durur, yeniden denenir.
      this.closing = true;
      try {
        await this.backing;
        await this.files!.wipe();
        await this.state.storage.deleteAlarm();
        await this.state.storage.deleteAll();
      } finally {
        this.closing = false;
      }
    }
    if (work === "leave") await this.remindIn("", "", null);
    if (work !== "create") this.tell({ gone: true });
  }

  // ——— Çalar saat ———

  private kept<T>(key: string): T | undefined {
    const [row] = this.store!.sql.run("SELECT value FROM meta WHERE key = ?", key);
    return row && (JSON.parse(row.value as string) as T);
  }
  private keep(key: string, value: unknown) {
    if (value === undefined) this.store!.sql.run("DELETE FROM meta WHERE key = ?", key);
    else this.store!.sql.run("INSERT OR REPLACE INTO meta VALUES (?, ?)", key, JSON.stringify(value));
  }
  /** Defter kurulmuşsa açar. */
  private ready(): Store | undefined {
    if (this.store) return this.store;
    const sql = this.sql();
    if (this.closing || !Store.exists(sql)) return undefined;
    this.unbound(() => (this.store = new Store(sql)));
    return this.store;
  }
  /** Çalar saati bekleyenlerin en yakınına kurar. Saat zaten doğruysa bir şey yazılmaz. */
  private async arm() {
    if (!this.store) return;
    const { next, left } = this.kept<Reminding>("push") ?? { left: [] };
    const home = this.kept<{ owner: string; space: string }>("home");
    const old = home && this.backups(home.owner, home.space, this.store).oldAt();
    const times = [next, ...left.map(({ at }) => at), this.kept<number>("backup"), old && Math.max(old, this.notBefore)].filter((time) => time !== undefined);
    const { storage } = this.state;
    const now = await storage.getAlarm();
    if (!times.length) {
      if (now !== null) await storage.deleteAlarm();
      return;
    }
    const time = Math.min(...times);
    if (now !== time) await storage.setAlarm(time);
  }
  async alarm() {
    const store = this.ready();
    const home = store && this.kept<{ owner: string; space: string }>("home");
    if (!home) return;
    this.know(home.owner, home.space);
    // Cloudflare hata veren saati yalnız birkaç kez yeniden çalar; onun yerine burada yakalanıp yeniden kurulur.
    await this.remindNow(store, home.owner, home.space).catch((error) => {
      console.error("hatırlatma gönderilemedi", (error as Error).name);
      const push = this.store && this.kept<Reminding>("push");
      const at = Date.now() + REMIND_AGAIN;
      if (push) this.unbound(() => this.keep("push", { ...push, ...(push.next !== undefined && { next: Math.max(push.next, at) }), left: push.left.map((each) => ({ ...each, at: Math.max(each.at, at) })) }));
    });
    this.backing = this.backUp(store, home.owner, home.space).finally(() => (this.backing = undefined));
    await this.backing;
    await this.arm();
    await this.report(home.owner, home.space, true).catch((error) => console.error("kullanım bildirilemedi", (error as Error).name));
  }

  // ——— Kendiliğinden yedek ———

  /** Notlar değişti: bugünkü yedek planlanmamışsa planlanır. */
  private async backUpLater(owner: string, space: string, store: Store) {
    const due = this.kept<number>("backup");
    if (due !== undefined) {
      // Saat kurulu olmalı; eski bir sürüm çalarken kaybettiyse yeniden kurulur.
      if (due < Date.now() - BACKUP_AGAIN) await this.arm();
      return;
    }
    this.unbound(() => {
      if (!this.kept("home")) this.keep("home", { owner, space });
      this.keep("backup", this.backups(owner, space, store).dueAt());
    });
    await this.arm();
  }
  /** Alan duruyor mu? Yanında hesapta duran adı ve ortak ayarlar. */
  private async where(owner: string, space: string): Promise<About & { space: string }> {
    const where = await accountOf(this.env, owner).fetch(new Request("https://hesap/where", { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify({ space }) }));
    if (!where.ok) throw new Error("hesaba sorulamadı");
    return where.json() as Promise<About & { space: string }>;
  }
  /** Vakti geldiyse yedeği alır, süresi dolanı siler. Hata vermez; olmadıysa sonra yeniden denenir. */
  private async backUp(store: Store, owner: string, space: string): Promise<void> {
    const backups = this.backups(owner, space, store);
    const now = Date.now();
    // Bu sırada alan silinmiş olabilir.
    const plan = (at?: number) => this.store && this.unbound(() => this.keep("backup", at));
    try {
      if ((this.kept<number>("backup") ?? Number.POSITIVE_INFINITY) > now) {
        if ((backups.oldAt() ?? Number.POSITIVE_INFINITY) <= now) await backups.sweep();
        return;
      }
      // Yarıda kesilirse unutulmasın.
      plan(now + BACKUP_AGAIN);
      const found = await this.where(owner, space);
      // Silinmiş alan 30 gün olduğu gibi durur; kişi kapattıysa yedek alınmaz.
      if (found.space !== space || found.shared?.backup === false) {
        plan();
        return void (await backups.sweep());
      }
      await this.reserve(owner, { reads: backups.weight() }, undefined, "spare");
      const rev = store.rev();
      await backups.take(() => this.count.read, found);
      plan(store.rev() === rev ? undefined : backups.dueAt());
    } catch (error) {
      console.error("yedek alınamadı", (error as Error).name);
      this.notBefore = now + BACKUP_AGAIN;
      // Hak bütün hesaplarda aynı anda yenilenir; yedekler o ana yığılmasın. Yer yoksa her deneme bütün notları boşuna okur, günde bire iner.
      const known = error instanceof StoreError ? error : undefined;
      plan(known?.until ? known.until + Math.floor(Math.random() * BACKUP_AGAIN) : now + (known?.kind === "serverFull" ? DAY : BACKUP_AGAIN));
    }
  }

  // ——— Hatırlatmalar ———

  /** Hesap, bildirim alan cihaz olduğunu ve kişinin saatini söyler. `null`: artık alan yok. */
  private async remindIn(owner: string, space: string, place: Place | null) {
    const store = this.ready();
    if (!store) return;
    const old = this.kept<Reminding>("push");
    if (!place) {
      if (!old) return;
      this.unbound(() => store.sql.whole(() => (this.keep("push", undefined), indexReminders(store.sql, false))));
      return this.arm();
    }
    if (old && old.zone === place.zone && old.lang === place.lang && same(old.clock, place.clock)) return this.arm();
    this.unbound(() =>
      store.sql.whole(() => {
        indexReminders(store.sql, true);
        if (!old) this.keep("home", { owner, space });
        const now = Date.now();
        const from = old?.from ?? now;
        this.keep("push", { ...place, from, left: old?.left ?? [], next: dueNow(store, place, from, from).next } satisfies Reminding);
      }),
    );
    await this.arm();
  }
  /** Kayıttan sonra: sıradaki hatırlatma öne geldiyse saat de öne alınır. Geriye gidenler için saat boşuna çalar, bir şey göndermez. */
  private async remindLater(store: Store, sent: Pick<Sent, "batches"> | undefined) {
    const { rows, all } = sent ? touches(sent as Sent) : { rows: [], all: true };
    if (!all && !rows.length) return;
    const push = this.kept<Reminding>("push");
    if (!push) return;
    const now = Date.now();
    const from = Math.max(now, push.from);
    const { next } = dueNow(store, push, from, from, all ? undefined : rows);
    if (next === undefined || (push.next !== undefined && push.next <= next)) return;
    this.unbound(() => this.keep("push", { ...push, next }));
    await this.arm();
  }
  private async remindNow(store: Store, owner: string, space: string) {
    const push = this.kept<Reminding>("push");
    if (!push) return;
    const now = Date.now();
    if (push.next !== undefined && push.next <= now) {
      const { due, next } = dueNow(store, push, push.from, now);
      if (due.length) push.left.push({ id: crypto.randomUUID(), at: now, tries: 0, notices: pressed(due, wordsIn(push.lang)) });
      this.unbound(() => this.keep("push", { ...push, from: now, next }));
    }
    for (const { id, at, tries, notices, only } of push.left) {
      if (at > now) continue;
      const answer = await this.ask(owner, "pushSend", { space, notices, only }).catch(() => undefined);
      const { again, rest } = answer?.ok ? ((await answer.json()) as { again: string[]; rest?: number }) : { again: only };
      const wait = !answer?.ok || again!.length ? AGAIN[tries] : undefined;
      // Beklerken plan değişmiş ya da bildirimler kapanmış olabilir.
      const latest = this.store && this.kept<Reminding>("push");
      if (!latest) return;
      const left = latest.left.flatMap((each) => (each.id !== id ? [each] : wait === undefined ? [] : [{ ...each, at: now + wait, tries: tries + 1, ...(again && { only: again }) }]));
      // Hak dolduysa arada kalanlar hiç söylenmez: gece yarısı topluca çalmasın.
      const later = rest === undefined ? undefined : { from: rest, next: dueNow(store, latest, rest, rest).next, left: [] };
      this.unbound(() => this.keep("push", { ...latest, left, ...later }));
      if (later) return;
    }
  }

  private async answer(work: NotebookWork, body: Record<string, unknown>, owner: string, space: string, headers: Headers): Promise<unknown> {
    const app = headers.has("x-app");
    const store = this.store!;
    const { sql } = store;
    const { id } = body;
    switch (work) {
      case "open":
      case "look": {
        const shared = body.shared as Record<string, Json> | null;
        const { settings, ...rest } = store.snapshot();
        // İlk açılışta ortak ayarlar bu alandan alınır.
        if (!shared) await this.share(owner, sharedOf(settings));
        return { ...rest, settings: shared ? withShared(settings, shared) : settings, space, ...(work === "look" && { tasks: find.openTasks(sql) }) };
      }
      case "apply": {
        const via = body.via as string;
        const sockets = this.state.getWebSockets().filter((socket) => !this.state.getTags(socket).includes(via));
        const before = this.count.written;
        const again = this.stillFull(body as unknown as Sent, store);
        if (again) return again;
        const isFull = ({ answer }: { answer: Received }) => answer.results.some(({ problem }) => problem?.kind === "notesFull");
        const { answer, others } = await this.roomy(owner, space, () => store.receive(body as unknown as Sent, sockets.length > 0, app, headers.get("x-session") ?? undefined), isFull);
        if (body.keep) answer.rows = this.count.written - before;
        const full = answer.results.find(({ problem }) => problem?.kind === "notesFull");
        if (full) sql.run("INSERT OR REPLACE INTO meta VALUES ('full', ?)", `${full.id} ${(this.lease ?? 0) - this.size()}`);
        if (app && answer.news) answer.news = forApp(answer.news);
        if (others) this.tell(others, sockets);
        await this.dropFiles(store);
        await this.remindLater(store, body as unknown as Sent).catch((error) => console.error("hatırlatma planlanamadı", (error as Error).name));
        if (answer.results.some(({ problem }) => !problem) && changesNotes(body as unknown as Sent)) await this.backUpLater(owner, space, store).catch((error) => console.error("yedek planlanamadı", (error as Error).name));
        // Uygulamanın yazabildiği ayarların hiçbiri alanlar arasında ortak değildir.
        const shared = app ? {} : this.sharedIn(body as unknown as Sent, answer.results);
        if (Object.keys(shared).length) await this.share(owner, shared);
        return answer;
      }
      case "changes":
        return app ? changesForApp(store, body.since) : store.changes(body.since);
      case "contents":
        return store.contents(body.ids);
      case "fill":
        return store.fill(body.on) ?? null;
      case "content":
        return store.contentAt(id);
      case "search":
        return find.search(sql, String(body.query ?? "").slice(0, 1000), find.readNarrow(body.narrow));
      case "held":
        return find.held(sql);
      case "pageStart":
        return find.pageStart(sql, named(id));
      case "linksTo":
        return find.linksTo(sql, named(id));
      case "mentionsOf":
        return find.mentionsOf(sql, named(id));
      case "graph":
        return find.graph(sql);
      case "openTasks":
        return find.openTasks(sql);
      case "recentNotes":
        return find.recentNotes(sql);
      case "notes":
        return store.ofPage("comments", id);
      case "versions":
        return store.ofPage("versions", id);
      case "clean":
        if (!store.clean()) return null;
        await this.dropFiles(store);
        await this.files!.sweep();
        return null;
      case "backup":
        // Adı ve rengi öğrenilemese de notlar iner.
        if (body.after != null) return collectPart(store, body.after);
        return (body.parts === true ? (about?: About) => collectPart(store, undefined, undefined, undefined, about) : (about?: About) => collectWhole(store, about))(await this.where(owner, space).catch(() => undefined));
      case "backups":
        return this.backups(owner, space, store).list();
      case "backupDay":
        return this.backups(owner, space, store).open(body.at);
      case "restore": {
        // Silinmiş ama kopyası duran dosyalar yazılardan önce döner.
        const files = await this.files!.bring((body.backup as { files?: unknown } | null)?.files);
        const done = await this.roomy(
          owner,
          space,
          () => {
            try {
              return restore(store, body.backup);
            } catch (error) {
              if (error instanceof StoreError && error.kind === "notesFull") return error;
              throw error;
            }
          },
          (done) => done instanceof StoreError,
        );
        if (done instanceof StoreError) throw done;
        this.tell({ rev: store.rev() });
        await this.remindLater(store, undefined).catch((error) => console.error("hatırlatma planlanamadı", (error as Error).name));
        await this.backUpLater(owner, space, store).catch((error) => console.error("yedek planlanamadı", (error as Error).name));
        return { ...done, ...files };
      }
    }
    throw new StoreError("missing", "böyle bir iş yok");
  }

  /**
   * Sığmayan kayıt yer açılmadan yeniden gelirse denenmez. Geri alınan yazma da günlük haktan yer: 0.2.x Mac uygulaması
   * büyük bir kaydı gün boyu yineler, hesabın bütün hakkını bitirirdi.
   */
  private stillFull(sent: Sent, store: Store): Received | undefined {
    const [batch, more] = Array.isArray(sent.batches) ? sent.batches : [];
    if (!batch || more || this.lease === undefined) return undefined;
    const [id, room] = String(store.sql.run("SELECT value FROM meta WHERE key = 'full'")[0]?.value ?? "").split(" ");
    if (id !== batch.id || this.lease - this.size() > Number(room) + SLACK.grow) return undefined;
    const { answer } = store.receive({ ...sent, batches: [] }, false);
    return { ...answer, results: [{ id, problem: { kind: "notesFull", message: "hesabın not yeri doldu" } }] };
  }

  /** Defterden düşen dosyaları depodan da siler. Olmazsa yazılan kayıt geri alınmaz; kalanı günlük temizlik bulur. */
  private async dropFiles(store: Store) {
    const ids = store.dropped.splice(0);
    if (ids.length) await this.files!.drop(ids).catch((error) => console.error("dosya silinemedi", (error as Error).name));
  }

  /** Yazılan ayarların bütün alanlarda aynı olanları. */
  private sharedIn({ batches }: Sent, results: { problem?: unknown }[]): Record<string, Json> {
    const written: Record<string, Json> = {};
    batches.forEach(({ ops }, i) => {
      // Yazılamayan kayıtta durulur; arkasındakilerin sonucu yoktur.
      if (!results[i] || results[i].problem) return;
      for (const op of ops) if (op.op === "put" && op.table === "settings" && "value" in op.set) written[op.id] = op.set.value as Json;
    });
    return sharedOf(written);
  }
  private async share(owner: string, values: Record<string, Json>) {
    await accountOf(this.env, owner).fetch(new Request("https://hesap/share", { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify({ values }) }));
  }

  /** Açık sekme buradan haber alır. Haber beklerken nesne uyuyabilir. */
  private listen(tab: string | null, session: string, until: number, app: boolean): Response {
    const pair = new WebSocketPair();
    pair[1].serializeAttachment({ session, until, ...(app && { app }) } satisfies Seen);
    this.state.acceptWebSocket(pair[1], [named(tab)]);
    pair[1].send(JSON.stringify({ rev: this.store!.rev() }));
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }
  private tell(news: Changes | { rev: number } | { gone: true } | { signedOut: true } | { accountGone: true }, sockets = this.state.getWebSockets()) {
    let text = JSON.stringify(news);
    if (text.length > LONGEST_NEWS && "rev" in news) text = JSON.stringify({ rev: news.rev });
    for (const socket of sockets) {
      try {
        // Süresi dolan bağlantı haber almaz; sekme yeniden bağlanırken oturumuna yine bakılır.
        if (seenBy(socket).until > Date.now()) socket.send(seenBy(socket).app && "rev" in news ? JSON.stringify({ rev: news.rev }) : text);
        if ("signedOut" in news || "gone" in news || "accountGone" in news || seenBy(socket).until <= Date.now()) socket.close(1000);
      } catch {
        // Kopmuş sekme yeniden bağlanınca aradakileri kendisi ister.
      }
    }
  }

  /** Sekme "orada mısın" dışında bir şey söylemez; onu da Cloudflare yanıtlar. Başka her ileti haktan yer. */
  webSocketMessage(socket: WebSocket) {
    socket.close(1008);
  }
  webSocketClose(socket: WebSocket, code: number) {
    socket.close(code === 1005 || code === 1006 ? 1000 : code);
  }
}
