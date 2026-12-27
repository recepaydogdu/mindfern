import { merge, same } from "./merge";
import { type Changes, type Followed, type News, type Parcel, type Received, type Sent, type SentOp, stepsOf, type Sync } from "./sync";
import type { Uploads } from "./uploads";
import { type Json, type Note, type Op, type Page, type Snapshot, type Task, errorKind } from "./types";

/*
 * Web sürümünün giden kutusu. Yazılan her şey önce tarayıcıda saklanır, sonra sunucuya gider;
 * bağlantı yokken ya da sekme kapanırsa kaybolmaz. Başka sekmeden gelen değişiklikler de buradan geçer.
 */

/** Yazmaya ara verilince, hiç durulmazsa en geç ve yalnız gezinirken ne kadar beklenir. Her gönderim günlük satır hakkından yer. */
export const SENDING = { delay: 3000, limit: 20_000, lazy: 5 * 60_000 };
/** Sayfa gezerken kendiliğinden değişen ayarlar; tek başlarına gönderim başlatmazlar. */
const LAZY = new Set(["recent", "expanded"]);
/** Kimliği yazılmamış eski kayıtlar giriş gelmeden önceki, yalnız bu bilgisayardaki deneme defterinindir. */
const NOBODY = "yerel";
const RETRY = { first: 2000, most: 30_000 };
/** Bir istekte gönderilen en çok yazı; sunucu 16 MB'a kadar alır. */
const LOAD = 4_000_000;
/** Bir istekteki en çok adım; sunucu on katına kadar alır. */
const STEPS = 1000;
/** Tarayıcı, sayfa kapanırken süren isteklerin toplam 64 KB'ını tamamlar. */
const LAST_BREATH = 60_000;

/** Bekleyenlerin tarayıcıda saklandığı yer. */
export interface Shelf {
  put(parcels: Parcel[]): Promise<void>;
  /** Sayfa kapanırken beklemeden saklar; saklayamadıysa `false`. */
  putNow(parcels: Parcel[]): boolean;
  drop(ids: string[]): void;
  /** Kapanmış sekmelerin bekleyenleri, sırasıyla. */
  left(): Promise<Parcel[]>;
}
export interface Wire {
  send(space: string, body: Sent, last?: boolean): Promise<Received>;
  changes(space: string, since: number): Promise<Changes>;
  content(space: string, page: string): Promise<{ content: Json; rev: number }>;
}

const keyOf = (table: string, id: string) => `${table} ${id}`;
type Fields = Record<string, unknown>;
const weigh = (value: unknown) => new Blob([JSON.stringify(value)]).size;
const newId = () => crypto.randomUUID();

/** Tek istekte gidemeyecek kadar çok kimlikli silmeyi böler. */
function pieces(op: SentOp): SentOp[] {
  if (op.op !== "erase" || op.ids.length <= STEPS) return [op];
  const live = op.live && new Set(op.live);
  return Array.from({ length: Math.ceil(op.ids.length / STEPS) }, (_, i) => {
    const ids = op.ids.slice(i * STEPS, (i + 1) * STEPS);
    return { ...op, ids, ...(live && { live: ids.filter((id) => live.has(id)) }) };
  });
}
/**
 * Reddedilen kaydın denenecek en küçük parçaları. Taşıma, başka yerde de taşınmış sayfayı kendi içine sokuyorsa
 * reddedilir; aynı işlemdeki ad ve değerler onunla birlikte kaybolmasın diye önce ve ayrı gider.
 */
function smallest(op: SentOp): SentOp[] {
  if (op.op !== "put" || op.table !== "pages" || op.set.parent == null || Object.keys(op.set).length < 2) return pieces(op);
  const { parent, ...set } = op.set;
  const { parent: from, ...was } = op.was ?? {};
  return [
    { ...op, set, ...(op.was && { was }) },
    { op: "put", table: "pages", id: op.id, set: { parent }, ...(from !== undefined && { was: { parent: from } }) },
  ];
}
/** İşlemleri, sırası bozulmadan, birer isteğe sığacak parçalara ayırır. */
export function partsOf(ops: readonly SentOp[]): SentOp[][] {
  const parts: SentOp[][] = [[]];
  let [size, steps] = [0, 0];
  for (const op of ops.flatMap(pieces)) {
    const [weight, count] = [weigh(op), stepsOf([op]) - 1];
    if (parts.at(-1)!.length && (size + weight > LOAD || steps + count > STEPS + 1)) {
      parts.push([]);
      [size, steps] = [0, 0];
    }
    size += weight;
    steps += count;
    parts.at(-1)!.push(op);
  }
  return parts;
}

export class Outbox implements Sync {
  private space = "";
  /** Bu sekmede açık hesap. */
  private who = "";
  private since = 0;
  /** Sunucudaki son hâller: neyin üstüne yazıldığı bununla söylenir. */
  private readonly known = new Map<string, Fields>();
  /** Okunan içeriklerin sunucudaki numarası. */
  private readonly revs = new Map<string, number>();
  /** Gönderilmeye başlananlar; bunlara bir şey eklenmez. */
  private frozen: Parcel[] = [];
  private open: Parcel | undefined;
  /** Açık kayıttaki `put`ların yeri; aynı kayda art arda yazılan tek işlem olur. */
  private places = new Map<string, number>();
  /** Bekleyenlerin değiştirdikleri: ilk gördükleri ve son hâlleri. */
  private mine = new Map<string, { was: Fields; now: Fields }>();
  private readonly written = new Set<string>();
  private readonly stored = new Map<string, number>();
  private storing: Promise<void> | undefined;
  private broken = false;
  private lane: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private began = 0;
  private failures = 0;
  private count = 0;
  private gone = false;
  private signedOut = false;
  private rejected = false;
  private notes: Followed | undefined;
  /** Başka yerde bir şey değişti. */
  onNews: () => void = () => {};
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly tab: string,
    private readonly wire: Wire,
    private readonly shelf: Shelf,
    private readonly now: () => number = Date.now,
  ) {}

  private files: Uploads | undefined;
  /** Eklenen dosyaların durumu da buradan söylenir. */
  attach(files: Uploads) {
    this.files = files;
    files.onChange = () => this.changed();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private changed() {
    for (const listener of this.listeners) listener();
  }

  get state(): Sync["state"] {
    if (this.signedOut) return "signedOut";
    if (this.gone) return "gone";
    if (this.failures && this.pending.length) return this.broken ? "losing" : "waiting";
    return this.rejected ? "rejected" : (this.files?.state ?? "ok");
  }
  private get pending(): Parcel[] {
    return this.open ? [...this.frozen, this.open] : this.frozen;
  }

  /** Sunucuyla konuşulmaz; yazılanlar tarayıcıda saklanmaya devam eder. */
  private get closed() {
    return this.gone || this.signedOut;
  }
  /** Notlar okunmadan önce: bundan sonra yazılan ve gönderilen her şey bu hesabındır. */
  enter(who: string) {
    this.who = who;
  }
  /** Oturum kapandı ya da bu tarayıcıda başka hesap açıldı. */
  signOut() {
    if (this.signedOut) return;
    this.signedOut = true;
    clearTimeout(this.timer);
    this.changed();
  }

  /** Açılan defter. Öncekine ait hiçbir şey kalmaz. */
  start({ pages, settings, space, rev }: Snapshot & { rev: number }) {
    this.space = space ?? "";
    this.since = rev;
    this.known.clear();
    this.revs.clear();
    for (const page of pages) this.known.set(keyOf("pages", page.id), page as unknown as Fields);
    for (const [id, value] of Object.entries(settings)) this.known.set(keyOf("settings", id), { value });
    this.gone = false;
  }
  readContent(id: string, rev: number) {
    this.revs.set(id, rev);
  }
  /** Okunan kenar notları; üstüne yazılırken `was` buradan gelir. */
  readNotes(notes: Note[]) {
    for (const note of notes) this.known.set(keyOf("comments", note.id), note as unknown as Fields);
  }
  forget(id: string) {
    this.revs.delete(id);
  }
  follow(notes: Followed) {
    this.notes = notes;
    return () => void (this.notes === notes && (this.notes = undefined));
  }

  // ——— Yazılanlar ———

  add(ops: Op[]) {
    let urgent = false;
    for (const op of ops) urgent = this.join(op) || urgent;
    if (!this.open) return;
    this.open.v++;
    this.store();
    if (!this.failures) this.schedule(urgent);
  }

  /** İşlemi açık kayda katar. Hemen gönderilmesi gerekmeyen ya da bir şey değiştirmeyen işlemde `false` döner. */
  private join(op: Op): boolean {
    if (op.op === "put") {
      const key = keyOf(op.table, op.id);
      const tracked = op.table === "pages" || op.table === "settings" || op.table === "comments";
      const before = this.known.get(key);
      const mine = this.mine.get(key);
      const at = this.places.get(key);
      if (tracked && (before || mine) && Object.entries(op.set).every(([name, value]) => same(value, mine && name in mine.now ? mine.now[name] : before?.[name]))) return false;
      const old = at === undefined || "parent" in op.set ? undefined : (this.open!.ops[at] as Extract<SentOp, { op: "put" }>);
      const was: Fields = {};
      if (tracked && (before || mine || op.table === "settings"))
        for (const name of Object.keys(op.set)) if (!(old && name in old.set)) was[name] = (mine && name in mine.now ? mine.now[name] : before?.[name]) ?? null;
      if (old) {
        old.set = { ...old.set, ...op.set };
        if (Object.keys(was).length) old.was = { ...was, ...old.was } as Record<string, Json>;
      } else {
        this.places.set(key, this.parcel().ops.push({ ...op, ...(Object.keys(was).length && { was: was as Record<string, Json> }) }) - 1);
      }
      this.overlay(key, op.set, was);
      if (op.table === "pages") this.remember(op.id);
      // Sayfası başka yerde silinmişse not, sayfayı adıyla geri getirir.
      else if (op.table === "comments" && typeof op.set.page === "string") this.remember(op.set.page);
      return !(op.table === "settings" && LAZY.has(op.id));
    }
    const { ops } = this.parcel();
    if (op.op === "content") {
      this.written.add(op.id);
      this.remember(op.id);
      const next: SentOp = { ...op, base: this.revs.get(op.id) ?? 0 };
      // Bekleyen eski içeriği göndermeye gerek yok; silmenin ve geçmişe eklemenin önüne geçilmez.
      for (let i = ops.length - 1; i >= 0 && ops[i]!.op !== "erase" && ops[i]!.op !== "keep"; i--) {
        const old = ops[i]!;
        if (old.op !== "content" || old.id !== op.id) continue;
        ops[i] = { ...next, base: old.base! };
        return true;
      }
      ops.push(next);
      return true;
    }
    if (op.op === "erase") {
      // Çöpteki sayfa arada başka yerde geri getirildiyse sunucu onu silmez.
      const seen = this.since;
      // Bağlantı yokken silinen sayfaya arada başka yerde yazılmış olabilir; görülmeyen yazı silinmez.
      ops.push(op.table === "pages" ? { ...op, seen, live: op.ids.filter((id) => this.value("pages", id, "trashed_at") === null) } : op.table === "comments" ? { ...op, seen } : op);
      for (const id of op.ids) this.mine.delete(keyOf(op.table, id)), this.known.delete(keyOf(op.table, id));
      if (op.table === "pages") for (const id of op.ids) this.written.delete(id);
    } else ops.push(op);
    // Bundan sonraki yazılanlar bunun önüne geçmez.
    this.places.clear();
    return true;
  }

  private parcel(): Parcel {
    if (this.open) return this.open;
    this.began = this.now();
    this.places.clear();
    return (this.open = this.wrap([]));
  }
  private wrap = (ops: SentOp[], pages: Record<string, Page> = {}): Parcel => ({ id: newId(), who: this.who, tab: this.tab, space: this.space, at: this.now() * 1000 + (this.count++ % 1000), v: 1, ops, pages });

  private value(table: string, id: string, name: string): unknown {
    const key = keyOf(table, id);
    const mine = this.mine.get(key);
    return mine && name in mine.now ? mine.now[name] : this.known.get(key)?.[name];
  }
  private overlay(key: string, set: Fields, was: Fields) {
    const mine = this.mine.get(key);
    this.mine.set(key, { was: { ...was, ...mine?.was }, now: { ...mine?.now, ...set } });
  }
  private remember(id: string) {
    const key = keyOf("pages", id);
    const page = this.known.get(key);
    if (page) this.parcel().pages[id] = { ...page, ...this.mine.get(key)?.now } as unknown as Page;
  }
  /** Gönderilenler düşünce geriye kalan bekleyenlere göre yeniden kurulur. */
  private recount() {
    this.mine.clear();
    this.written.clear();
    for (const { ops } of this.pending)
      for (const op of ops) {
        if (op.op === "put") this.overlay(keyOf(op.table, op.id), op.set, op.was ?? {});
        else if (op.op === "content") this.written.add(op.id);
        else if (op.op === "erase") for (const id of op.ids) this.mine.delete(keyOf(op.table, id)), op.table === "pages" && this.written.delete(id);
      }
  }

  // ——— Tarayıcıda saklama ———

  private get unstored() {
    return this.pending.filter(({ id, v }) => this.stored.get(id) !== v);
  }
  private store() {
    this.storing ??= (async () => {
      try {
        for (let left = this.unstored; left.length; left = this.unstored) {
          const versions = left.map(({ id, v }) => [id, v] as const);
          await this.shelf.put(left);
          for (const [id, v] of versions) this.stored.set(id, v);
          // Saklanırken gönderilmiş olanlar geride kalmasın.
          const here = new Set(this.pending.map(({ id }) => id));
          const sent = versions.flatMap(([id]) => (here.has(id) ? [] : [id]));
          if (sent.length) this.unstore(sent);
        }
        this.broken = false;
      } catch (error) {
        console.error("Bekleyen yazılar tarayıcıda saklanamadı", (error as Error).name);
        this.broken = true;
      }
      this.storing = undefined;
      this.changed();
    })();
  }
  private unstore(ids: string[]) {
    this.shelf.drop(ids);
    for (const id of ids) this.stored.delete(id);
  }

  /** Sayfa kapanıyor ya da arkaya geçiyor: kalanlar beklemeden saklanır, sığıyorsa gönderilir. */
  leave() {
    if (!this.pending.length) return;
    if (this.unstored.length) this.shelf.putNow(this.unstored);
    if (this.closed) return;
    // Gönderilen kayda sonradan bir şey eklenmesin; sunucu aynı kimliği ikinci kez yazmaz.
    if (this.open) this.close();
    const batches = this.pending;
    const body = this.body(batches);
    // Büyük istek yarıda kesilir; o zaman tarayıcıda kalan kopya sonraki açılışta gider.
    if (weigh(body) > LAST_BREATH) return void this.send();
    this.wire.send(this.space, body, true).catch(() => {});
    // Sekme kapanmadıysa sonucu öğrenmek için olağan yoldan da gider; sunucu ikincisini tanır.
    this.schedule(true, 1000);
  }
  /** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? */
  wouldLose = (): boolean => this.unstored.length > 0 && !this.shelf.putNow(this.unstored);

  // ——— Gönderme ———

  private schedule(urgent: boolean, delay?: number) {
    if (this.closed) return;
    clearTimeout(this.timer);
    const late = this.began + (urgent || this.hurried ? SENDING.limit : SENDING.lazy) - this.now();
    this.hurried ||= urgent;
    this.timer = setTimeout(() => void this.send(), delay ?? Math.max(0, Math.min(this.hurried ? SENDING.delay : SENDING.lazy, late)));
  }
  private hurried = false;

  /** Bekleyen her şeyi şimdi gönderir. Hepsi sunucuya yazıldıysa `true`. */
  send(): Promise<boolean> {
    return this.queue(() => this.deliver());
  }
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lane.then(work, work);
    this.lane = next.catch(() => {});
    return next;
  }
  retry() {
    if (this.rejected) {
      this.rejected = false;
      this.changed();
    } else if (!this.failures) return this.files?.retry();
    void this.send();
  }

  private body = (batches: Parcel[]): Sent & { via: string } => ({ via: this.tab, since: this.since, batches: batches.map(({ id, tab, ops }) => ({ id, tab, ops })) });

  private async deliver(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.closed) return !this.pending.length;
    while (this.pending.length) {
      if (this.open) this.close();
      const batches: Parcel[] = [];
      let [size, steps] = [0, 0];
      for (const parcel of this.frozen) {
        size += weigh(parcel.ops);
        steps += stepsOf(parcel.ops);
        if (batches.length && (size > LOAD || steps > STEPS + 2)) break;
        batches.push(parcel);
      }
      let answer: Received;
      try {
        answer = await this.wire.send(this.space, this.body(batches));
      } catch (error) {
        const kind = errorKind(error);
        // İstek bütünüyle geri çevrildiyse sorun içindeki tek bir işlemdedir.
        if (kind === "invalid") this.refuse(batches[0]!);
        else {
          if (kind === "missing") this.gone = true;
          if (kind === "signedOut") this.signedOut = true;
          this.fail();
          return false;
        }
        continue;
      }
      if (this.failures) this.failures = 0;
      await this.settle(answer);
    }
    this.hurried = false;
    this.changed();
    return true;
  }
  private fail() {
    const wait = Math.min(RETRY.most, RETRY.first * 2 ** this.failures++);
    if (!this.closed) this.timer = setTimeout(() => void this.send(), wait);
    this.changed();
  }

  /** Açık kaydı kapatır; büyükse parçalara böler. */
  private close() {
    const { ops, pages, id, v } = this.open!;
    this.open = undefined;
    this.places.clear();
    const made = partsOf(ops).map((part) => this.wrap(part, pages));
    // Bölünmeyen kayıt kimliğini korur; saklanan kopyası da geçerlidir.
    if (made.length === 1) made[0] = { ...made[0]!, id, v };
    this.frozen.push(...made);
    if (made.length > 1) this.replaced(id);
  }
  /** Yenileri saklandıktan sonra eskisi atılır; arada kapanırsa ikisi de gider, sonuç değişmez. */
  private replaced(id: string) {
    this.store();
    void this.storing?.then(() => this.unstore([id]));
  }

  /** Kurala uymayan tek işlem, yanındaki sağlam işlemleri durdurmasın. */
  private refuse(parcel: Parcel) {
    const at = this.frozen.indexOf(parcel);
    const ops = parcel.ops.flatMap(smallest);
    if (ops.length > 1) this.frozen.splice(at, 1, ...ops.map((op) => this.wrap([op], parcel.pages)));
    else {
      this.frozen.splice(at, 1);
      this.rejected = true;
      this.recount();
    }
    this.replaced(parcel.id);
  }

  private async settle({ rev, results, written, conflicts, news }: Received) {
    const revived: string[] = [];
    for (const { id, problem } of results) {
      const parcel = this.frozen.find((each) => each.id === id)!;
      if (!problem) {
        this.frozen.splice(this.frozen.indexOf(parcel), 1);
        this.learn(parcel.ops);
        this.unstore([id]);
      } else if (problem.kind === "missing" && problem.page && !this.isRevived(parcel, problem.page)) {
        // Sayfa başka yerde kalıcı silinmiş; burada yazılan kaybolmasın diye geri gelir.
        const { id: page, ...set } = parcel.pages[problem.page] ?? { id: problem.page, title: "" };
        const back: SentOp = { op: "put", table: "pages", id: page, set: { ...set, trashed_at: null } };
        this.frozen.splice(this.frozen.indexOf(parcel), 1, this.wrap([back, ...parcel.ops], parcel.pages));
        this.replaced(id);
        revived.push(page);
      } else this.refuse(parcel);
    }
    for (const [id, at] of written) this.revs.set(id, at);
    this.recount();
    if (news) await this.take(news);
    else this.since = rev;
    if (conflicts.length) this.notes?.tell("clash", conflicts);
    if (revived.length) this.notes?.tell("revived", revived);
  }
  private isRevived = ({ ops: [first] }: Parcel, page: string) => first?.op === "put" && first.table === "pages" && first.id === page && !first.was;

  /** Sunucuya yazılanlar artık onun da bildiğidir. */
  private learn(ops: SentOp[]) {
    for (const op of ops) {
      if (op.op === "put" && (op.table === "pages" || op.table === "settings" || op.table === "comments")) {
        const key = keyOf(op.table, op.id);
        this.known.set(key, { ...(this.known.get(key) ?? (op.table === "pages" ? { id: op.id, trashed_at: null } : {})), ...op.set });
      } else if (op.op === "erase") for (const id of op.ids) this.known.delete(keyOf(op.table, id));
    }
  }

  // ——— Başka yerden gelenler ———

  /** Bağlantı geldi: bekleyenler gider, kaçırılanlar istenir. */
  wake(rev: number) {
    if (this.failures) void this.send();
    this.hear({ rev });
  }

  /** Bağlantıdan gelen haber. */
  hear(news: Changes | { rev: number } | { gone: true } | { signedOut: true }) {
    if ("signedOut" in news) return this.signOut();
    if ("gone" in news) {
      this.gone = true;
      this.changed();
      return;
    }
    void this.queue(async () => {
      if (news.rev <= this.since) return;
      if ("pages" in news && news.from === this.since) await this.take(news);
      else await this.take(await this.wire.changes(this.space, this.since));
    }).catch(() => {});
  }

  private async take({ rev, pages, settings, comments, contents, erased, conflicts }: Changes) {
    // Ekranda yazılıp daha sıraya girmemiş olanlar da korunur; bu bekleyiş yalnız bu sekmenin içindedir.
    await this.notes?.drain();
    this.since = rev;
    const news: News = { pages: [], settings: {}, comments: [], erased: { pages: [], comments: [], settings: [] }, contents: [] };
    const mixed = (key: string, fields: Fields): Fields => {
      const mine = this.mine.get(key);
      this.known.set(key, fields);
      return mine ? { ...fields, ...Object.fromEntries(Object.entries(mine.now).map(([name, value]) => [name, merge(mine.was[name], fields[name], value)])) } : fields;
    };
    const leaving = new Set(this.pending.flatMap(({ ops }) => ops.flatMap((op) => (op.op === "erase" ? op.ids.map((id) => keyOf(op.table, id)) : []))));
    for (const page of pages) {
      const key = keyOf("pages", page.id);
      const next = mixed(key, page as unknown as Fields) as unknown as Page;
      if (!leaving.has(key) || this.mine.has(key)) news.pages.push(next);
    }
    for (const [id, value] of Object.entries(settings)) news.settings[id] = mixed(keyOf("settings", id), { value }).value as Json;
    this.readNotes(comments);
    for (const note of comments) if (!leaving.has(keyOf("comments", note.id)) && !this.mine.has(keyOf("comments", note.id))) news.comments.push(note);
    for (const [table, id] of erased) {
      const key = keyOf(table, id);
      // Burada da yazılmışsa ekranda kalır; gönderilince geri gelir.
      if (this.mine.has(key) || (table === "pages" && this.written.has(id))) continue;
      this.known.delete(key);
      if (table === "pages") this.revs.delete(id);
      if (table === "pages" || table === "comments" || table === "settings") news.erased[table].push(id);
    }
    for (const [id, at, tab] of contents) if (tab === this.tab && this.revs.has(id)) this.revs.set(id, at);
    for (const [id, at] of contents) if (this.revs.has(id) && this.revs.get(id)! < at && !this.written.has(id)) news.contents.push(id);
    this.onNews();
    this.notes?.take(news);
    if (conflicts.length) this.notes?.tell("clash", conflicts);
  }

  async fresh(id: string): Promise<{ content: Json } | undefined> {
    const { content, rev } = await this.wire.content(this.space, id);
    await this.notes?.drain();
    // Okuma sürerken burada yazıldıysa alınmaz; gönderilince öbürü geçmişe girer.
    if (this.written.has(id) || !((this.revs.get(id) ?? Number.POSITIVE_INFINITY) < rev)) return undefined;
    this.revs.set(id, rev);
    return { content };
  }

  // ——— Kapanmış sekmelerden kalanlar ———

  /** Kapanan sekmelerde gönderilememiş yazıları gönderir. Bir şey gittiyse `true`. */
  async sweep(): Promise<boolean> {
    let sent = false;
    const left = (await this.shelf.left()).filter(({ who = NOBODY }) => who === this.who);
    const blocked = new Set<string>();
    while (left.length) {
      const parcel = left[0]!;
      if (blocked.has(parcel.space)) {
        left.shift();
        continue;
      }
      const { id, tab, ops } = parcel;
      let problem: Received["results"][number]["problem"];
      try {
        problem = (await this.wire.send(parcel.space, { since: null, batches: [{ id, tab, ops }] })).results[0]!.problem;
      } catch (error) {
        const kind = errorKind(error);
        if (kind === "missing") {
          // Alanı silinmiş; geri getirilirse gönderilsin diye durur.
          blocked.add(parcel.space);
          continue;
        }
        if (kind !== "invalid") throw error;
        problem = { kind, message: "" };
      }
      left.shift();
      if (!problem) sent = true;
      else {
        const page = problem.kind === "missing" ? problem.page : undefined;
        let next: Parcel[] = [];
        if (page && !this.isRevived(parcel, page)) {
          const { id: _, ...set } = parcel.pages[page] ?? { id: page, title: "" };
          next = [{ ...parcel, id: newId(), ops: [{ op: "put", table: "pages", id: page, set: { ...set, trashed_at: null } }, ...ops] }];
        } else {
          const single = ops.flatMap(smallest);
          if (single.length > 1) next = single.map((op) => ({ ...parcel, id: newId(), ops: [op] }));
          else this.rejected = true;
        }
        if (next.length) await this.shelf.put(next);
        left.unshift(...next);
      }
      this.shelf.drop([id]);
    }
    return sent;
  }
  /** Kapanmış sekmelerde gönderilememiş yazı var mı? Giriş ekranında sorulur; kimin yazısı olduğuna bakılmaz. */
  async leftovers(): Promise<boolean> {
    return (await this.shelf.left()).length > 0;
  }
  /** Onları bu tarayıcıdan kalıcı siler; yalnız kişi isteyince. Hepsi silindiyse `true`. */
  async discard(): Promise<boolean> {
    this.shelf.drop((await this.shelf.left()).map(({ id }) => id));
    return !(await this.leftovers());
  }
  /** Açılıştan sonra kapandığı anlaşılan sekmelerinkini de gönderir, sonucunu ekrana alır. */
  async sweepLate() {
    if (this.closed || this.failures || !(await this.sweep())) return;
    await this.queue(async () => this.take(await this.wire.changes(this.space, this.since)));
  }

  // ——— Okunanların üstüne bekleyenler ———

  private *waiting(): Generator<SentOp> {
    for (const { ops } of this.pending) yield* ops;
  }
  /** Bekleyen son içerik. */
  contentOf(id: string): { text: string; links: string[]; tasks: Task[] } | undefined {
    let found: Extract<SentOp, { op: "content" }> | undefined;
    if (this.written.has(id)) for (const op of this.waiting()) if (op.op === "content" && op.id === id) found = op;
    return found;
  }
  get writtenPages(): ReadonlySet<string> {
    return this.written;
  }
  pageOf = (id: string): Page | undefined => {
    const [known, mine] = [this.known.get(keyOf("pages", id)), this.mine.get(keyOf("pages", id))];
    return known || mine ? ({ id, kind: "page", trashed_at: null, ...known, ...mine?.now } as unknown as Page) : undefined;
  };
  /** Bekleyen kenar notları; silinen `undefined`. */
  notesNow(): Map<string, Note | undefined> {
    const found = new Map<string, Note | undefined>();
    for (const op of this.waiting()) {
      if (op.op === "put" && op.table === "comments") found.set(op.id, { ...(found.get(op.id) ?? { id: op.id }), ...op.set } as Note);
      else if (op.op === "erase" && op.table === "comments") for (const id of op.ids) found.set(id, undefined);
    }
    return found;
  }
}
