import { merge, same } from "./merge";
import { type Batch, type Changes, type Followed, type Limit, limitOf, MOST_INSTEAD, type News, type Parcel, type Received, type Sent, type SentOp, stepsOf, type Sync, waitFor } from "./sync";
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
/** Bağlantı varken geciken okuma bu kadar sonra yinelenir. */
const RECHECK = 15_000;
/** Not yeri doluysa bu arayla yeniden denenir. */
const FULL_RETRY = 10 * 60_000;
/** Yeri dolmuş alanda bu kadar kayıt sığmayınca kalanı denenmez; her deneme günlük istek hakkından yer. */
const MOST_HEAVY = 20;
/** Bir istekte gönderilen en çok yazı; sunucu 16 MB'a kadar alır. */
const LOAD = 4_000_000;
/** Bir istekteki en çok adım; sunucu dört katına kadar alır. */
const STEPS = 1000;
/** Tarayıcı, sayfa kapanırken süren isteklerin toplam 64 KB'ını tamamlar. */
const LAST_BREATH = 60_000;

/** Bekleyenlerin tarayıcıda saklandığı yer. */
export interface Shelf {
  /** `gone`: yerlerine bunlar geçtiği için aynı anda silinenler. */
  put(parcels: Parcel[], gone?: string[]): Promise<void>;
  /** Sayfa kapanırken beklemeden saklar; saklayamadıysa `false`. `gone` sonraki açılışta okunmaz. */
  putNow(parcels: Parcel[], gone?: string[]): boolean;
  drop(ids: string[]): void;
  /** Kapanmış sekmelerin bekleyenleri, sırasıyla. `all`: açık sekmelerinkiler de. */
  left(all?: boolean): Promise<Parcel[]>;
}
export interface Wire {
  send(space: string, body: Sent, last?: boolean): Promise<Received>;
  changes(space: string, since: number): Promise<Changes>;
  content(space: string, page: string): Promise<{ content: Json; rev: number }>;
}

const keyOf = (table: string, id: string) => `${table} ${id}`;
type Fields = Record<string, unknown>;
/** Adı bile yazılmamış sayfa. */
const BLANK: Omit<Page, "id"> = { parent: null, position: "", kind: "page", title: "", icon: null, cover: null, props: {}, fields: null, views: null, style: null, pinned: false, locked: false, template: false, created_at: 0, edited_at: 0, trashed_at: null };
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
const batchOf = ({ id, tab, ops, instead }: Parcel): Batch => ({ id, tab, ops, ...(instead && { instead }) });
/**
 * Kaydın yerine, sırası bozulmadan geçenler. `said`: eskisi sunucuya söylenmişti; yerini aldıklarını yalnız sonuncusu söyler,
 * çünkü sekme arada kapanırsa saklanmış olan eski kayıt yeniden gönderilebilmeli.
 */
function divide({ clash, instead = [], ...old }: Parcel, lists: SentOp[][], said = true): Parcel[] {
  const gone = said ? [...instead, old.id].slice(-MOST_INSTEAD) : instead;
  return lists.map((ops, i) => ({ ...old, id: newId(), v: 1, ops, part: `${old.part ?? ""}${String(i).padStart(5, "0")}.`, ...(i === lists.length - 1 && { ...(clash && { clash }), ...(gone.length && { instead: gone }) }) }));
}
/** İşlemin dayandığı kayıtlar: kendisi, sayfası ve üst sayfası. */
const touched = (op: SentOp): string[] => (op.op === "erase" ? [] : [op.id, ...(op.op === "put" ? [op.set.page, op.set.parent].filter((id) => typeof id === "string") : [])]);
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

/**
 * İki sekme aynı sayfaya bağlantısız yazıp kapandıysa ikisini de tek sekme gönderecektir; sunucu onları aynı kişinin art arda
 * yazdığı sanıp ilkini geçmişe koymazdı. Böyle sayfanın her yazısından önce eski hâlin geçmişe eklenmesi istenir ve çakışma
 * diye söylenir; kayıtların bir kısmı çoktan yazılmış olabileceği için yalnız yazanın değiştiği yere bakmak yetmez.
 * Birinin yazdığını öbürü görmeden kalıcı sildiyse silinmez, sayfa çöpte kalır.
 */
function parted(left: Parcel[]): Parcel[] {
  const authors = new Map<string, Set<string>>();
  const named = new Map<string, Set<string>>();
  const note = (all: Map<string, Set<string>>, id: string, tab: string) => void all.set(id, (all.get(id) ?? new Set()).add(tab));
  for (const { tab, ops } of left)
    for (const op of ops)
      if (op.op === "content") note(authors, op.id, tab), note(named, op.id, tab);
      else if (op.op === "put" && op.table === "pages" && ["title", "props", "fields"].some((name) => name in op.set)) note(named, op.id, tab);
  const isUnseen = (id: string, tab: string) => [...(named.get(id) ?? [])].some((each) => each !== tab);
  return left.map((each) => {
    const parcel = { ...each, ops: each.ops.flatMap((op): SentOp[] => {
      if (op.op !== "erase" || op.table !== "pages" || !op.ids.some((id) => isUnseen(id, each.tab))) return [op];
      const ids = op.ids.filter((id) => !isUnseen(id, each.tab));
      return ids.length ? [{ ...op, ids }] : [];
    }) };
    const both = [...new Set(parcel.ops.flatMap((op) => (op.op === "content" && authors.get(op.id)!.size > 1 ? [op.id] : [])))];
    if (!both.length) return parcel;
    const ops = parcel.ops.flatMap((op): SentOp[] => (op.op === "content" && both.includes(op.id) ? [{ op: "keep", id: op.id }, op] : [op]));
    return { ...parcel, ops, clash: [...new Set([...(parcel.clash ?? []), ...both])] };
  });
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
  /** Bağlantı yokken cihazdaki kopyadan okunanlar; bağlantı gelince yenisi var mı diye bakılır. */
  private readonly doubted = new Set<string>();
  private doubting: ReturnType<typeof setTimeout> | undefined;
  /** Başka yerdeki değişikliği, buradaki bekleyen yazının altında kaldığı için ekranda görünmeyen sayfalar ve ondan önceki numara. */
  private readonly missed = new Map<string, number>();
  /** İki sekmenin de yazıp gönderemediği sayfalar (`parted`); bekleyenleri bitene kadar üstlerine yazılan da öncekini geçmişe koyar. */
  private readonly contested = new Set<string>();
  /** Yazısının başka yerde değiştiği duyulmuş, yenisi daha okunmamış sayfalar: okunana kadar ekranda eskisi vardır. */
  private readonly unread = new Set<string>();
  /** Bu sekmenin okumadığı sayfaların duyulan son numarası: haber, sürmekte olan okumayı geçmiş olabilir. */
  private readonly heard = new Map<string, number>();
  /** Başka yerde kalıcı silinmiş, burada bekleyen yazısı onu geri getirecek kayıtlar; o ana kadar sunucuda yokturlar. */
  private readonly ghosts = new Set<string>();
  /** Sunucunun almadığı ya da başka türlü birleştirdiği değişikliklerin sayfaları; ekranda kayıttaki hâllerine dönerler. */
  private readonly undone = new Set<string>();
  /** Sunucunun almadığı, ardından daha başka kayıt gelmemiş olanlar; ilk yazılan onların yerini alır (`Batch.instead`). */
  private refused: string[] = [];
  /** Gönderilmeye başlananlar; bunlara bir şey eklenmez. */
  private frozen: Parcel[] = [];
  private open: Parcel | undefined;
  /** Açık kayıttaki `put`ların yeri; aynı kayda art arda yazılan tek işlem olur. */
  private places = new Map<string, number>();
  /** Bekleyenlerin değiştirdikleri: ilk gördükleri ve son hâlleri. */
  private mine = new Map<string, { was: Fields; now: Fields }>();
  private readonly written = new Set<string>();
  private readonly stored = new Map<string, number>();
  /** Parçaları saklanınca silinecekler. */
  private stale = new Set<string>();
  private storing: Promise<void> | undefined;
  private broken = false;
  private lane: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private began = 0;
  private failures = 0;
  /** Son verilen sıra. Cihazın saati geri alınsa da yeni yazılan eskilerin arkasında kalır. */
  private last = 0;
  private gone = false;
  private signedOut = false;
  private rejected = false;
  /** Günlük hak doldu; bu ana kadar sunucuya gidilmez. */
  private resting: Limit | undefined;
  /** Yer olmadığı için sunucunun almadığı kayıtlar. Yeni yazılanlar bunların yanından geçer; yer açılınca yeniden denenirler. */
  private readonly heavy = new Set<string>();
  private abandoned = false;
  private notes: Followed | undefined;
  /** Başka yerde bir şey değişti. */
  onNews: () => void = () => {};
  /** Hesap silindi. */
  onErased: () => void = () => {};
  /** Oturum kapandı. `told`: başka yerden çıkıldığını sunucu söyledi; değilse bir istek reddedildi, süresi dolmuş da olabilir. */
  onSignOut: (told: boolean) => void = () => {};
  /** Sunucudan öğrenilen hâl değişti (`base`). */
  onBase: () => void = () => {};
  /** Kopan bağlantı geri geldi. */
  onBack: () => void = () => {};
  /** Sunucu bu içerikleri yazdı; bekleyenlerden düşmeden önce söylenir. */
  onWritten: (contents: { id: string; content: Json; rev: number }[]) => Promise<void> = async () => {};
  private awaySince: number | undefined;
  /** Bağlantı uyarısı görüldü. */
  private hushed = false;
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
    if (this.isResting && !(this.broken && this.pending.length)) return "limited";
    if (this.heavy.size) return this.broken ? "losing" : "notesFull";
    // Bağlantının olmadığı söylendiyse her yazıda yeniden söylenmez; o cümle yazılanların beklediğini de anlatır.
    if (this.failures && this.pending.length && (this.broken || !this.awaySince)) return this.broken ? "losing" : "waiting";
    return this.rejected ? "rejected" : this.files?.limit ? "limited" : (this.files?.state ?? (this.awaySince && !this.hushed ? "offline" : "ok"));
  }
  get away(): number | undefined {
    return this.awaySince;
  }
  /** Bağlantı yok. `since`: ekrandakilerin sunucuyla son aynı olduğu an. */
  leaveLine(since: number) {
    if (this.closed || this.awaySince) return;
    this.awaySince = since;
    this.hushed = false;
    this.changed();
  }
  get limit(): Limit | undefined {
    return this.isResting ? this.resting : this.files?.limit;
  }
  /** Sunucu hakkın dolduğunu söyledi. */
  rest(limit: Limit) {
    this.resting = limit;
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(() => void this.send(), waitFor(limit, this.now()));
    this.changed();
  }
  /** Hesap silindi: burada bekleyen hiçbir şey gönderilmez ve saklanmaz. */
  abandon() {
    this.signOut();
    this.abandoned = true;
    this.frozen = [];
    this.open = undefined;
    this.recount();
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
  signOut(told = false) {
    if (this.signedOut) return;
    this.signedOut = true;
    clearTimeout(this.timer);
    this.onSignOut(told);
    this.changed();
  }

  /** Açılan defter. Öncekine ait hiçbir şey kalmaz. */
  start({ pages, settings, space, rev }: Snapshot & { rev: number }) {
    this.space = space ?? "";
    this.since = rev;
    this.known.clear();
    this.revs.clear();
    for (const each of [this.doubted, this.missed, this.ghosts, this.contested, this.unread, this.heard]) each.clear();
    for (const page of pages) this.known.set(keyOf("pages", page.id), page as unknown as Fields);
    for (const [id, value] of Object.entries(settings)) this.known.set(keyOf("settings", id), { value });
    this.gone = false;
    this.onBase();
  }
  /** Sunucunun bildiği hâl, bekleyenler olmadan. Cihazdaki kopya budur; bekleyenler ayrı durur ve açılınca üstüne konur. */
  base(): Pick<Snapshot, "pages" | "settings"> & { rev: number } {
    const pages: Page[] = [];
    const settings: Record<string, Json> = {};
    for (const [key, fields] of this.known) {
      if (this.ghosts.has(key)) continue;
      const [table, id] = [key.slice(0, key.indexOf(" ")), key.slice(key.indexOf(" ") + 1)];
      if (table === "pages") pages.push({ ...BLANK, ...fields, id } as Page);
      else if (table === "settings") settings[id] = fields.value as Json;
    }
    return { pages, settings, rev: this.since };
  }
  /**
   * Önceki sekmeden kalıp sunucuya gidemeyenleri (hak ya da yer dolu) bu sekme üstlenir. Dönen defterde onlar da vardır;
   * yoksa sayfayı yenileyen kişi yazdıklarını kaybolmuş sanırdı.
   */
  async adopt<T extends Snapshot>(snapshot: T): Promise<T> {
    const left = (await this.shelf.left()).filter(({ who = NOBODY, space }) => who === this.who && space === this.space);
    if (!left.length) return snapshot;
    for (const { at } of left) this.last = Math.max(this.last, at);
    this.frozen.push(...parted(left).map((parcel) => ({ ...parcel, tab: this.tab, v: parcel.v + 1 })));
    this.recount();
    this.store();
    for (const { ops } of this.frozen) for (const op of ops) if (op.op === "keep") this.contested.add(op.id);
    const pages = new Map(snapshot.pages.map((page) => [page.id, page]));
    const settings = { ...snapshot.settings };
    const kept = Object.assign({}, ...this.pending.map((parcel) => parcel.pages)) as Record<string, Page>;
    for (const op of this.waiting()) {
      if (op.op === "content" && op.base !== undefined && !this.revs.has(op.id)) this.revs.set(op.id, op.base);
      // Sunucudaki daha yeni olabilir ve bunun altında kalır; kişi onu görmeden sayfayı kalıcı silerse silinmesin.
      if (op.op === "content") this.miss(op.id, 0);
      else if (op.op === "put" && op.table === "pages" && Object.entries(op.set).some(([name, value]) => !same(value, (pages.get(op.id) as Fields | undefined)?.[name]))) this.miss(op.id, 0);
      if (op.op === "erase") for (const id of op.ids) op.table === "pages" ? pages.delete(id) : op.table === "settings" && delete settings[id];
      if (op.op !== "put") continue;
      if (op.table === "pages") pages.set(op.id, { ...BLANK, id: op.id, ...(pages.get(op.id) ?? kept[op.id]), ...op.set } as Page);
      if (op.table === "settings") settings[op.id] = op.set.value as Json;
    }
    if (this.isResting) this.changed();
    else this.schedule(true);
    return { ...snapshot, pages: [...pages.values()], settings };
  }
  /** `copied`: sunucudan değil, cihazdaki kopyadan okundu; eski olabilir. */
  readContent(id: string, rev: number, copied = false) {
    this.revs.set(id, rev);
    this.unread.delete(id);
    const heard = this.heard.get(id) ?? 0;
    this.heard.delete(id);
    if (!copied && heard <= rev) return void this.doubted.delete(id);
    if (heard > rev) this.unread.add(id);
    this.doubt(id);
  }
  private doubt(id: string) {
    this.doubted.add(id);
    // Bağlantı yoksa gelince bakılır. Varsa yalnız bu okuma gecikmiştir; onun için haber gelmez.
    if (!this.awaySince) this.doubting ??= setTimeout(() => ((this.doubting = undefined), void this.queue(() => this.recheck())), RECHECK);
  }
  /** Kopyadan okunanların sunucudaki hâli istenir. Kopya, sayfa listesinden de eski olabildiği için değişiklik haberi yetmez. */
  private async recheck() {
    const contents = [...this.doubted].filter((id) => this.revs.has(id) && !this.written.has(id));
    // Eski kopyanın üstüne yazılmış; aradakini kişi, yazdığı gidip çakışma söylenene kadar görmüş sayılmaz.
    for (const id of this.doubted) if (this.written.has(id)) this.miss(id, this.revs.get(id) ?? 0);
    this.doubted.clear();
    if (contents.length && !this.closed) this.notes?.take({ pages: [], settings: {}, comments: [], erased: { pages: [], comments: [], settings: [] }, contents });
  }
  /** Okunan kenar notları; üstüne yazılırken `was` buradan gelir. */
  readNotes(notes: Note[]) {
    for (const note of notes) this.known.set(keyOf("comments", note.id), note as unknown as Fields);
  }
  forget(id: string) {
    this.revs.delete(id);
    this.unread.delete(id);
  }
  follow(notes: Followed) {
    this.notes = notes;
    return () => void (this.notes === notes && (this.notes = undefined));
  }

  // ——— Yazılanlar ———

  add(ops: Op[]) {
    if (this.abandoned) return;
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
      // Burada açılmış sayfa hiç okunmamıştır ama ekrandadır; başka yerde yazılınca o da haber alsın.
      if (!this.revs.has(op.id)) this.revs.set(op.id, 0);
      const next: SentOp = { ...op, base: this.revs.get(op.id) ?? 0 };
      // Bekleyen eski içeriği göndermeye gerek yok; silmenin ve geçmişe eklemenin önüne geçilmez.
      for (let i = ops.length - 1; i >= 0 && ops[i]!.op !== "erase" && ops[i]!.op !== "keep"; i--) {
        const old = ops[i]!;
        if (old.op !== "content" || old.id !== op.id) continue;
        ops[i] = { ...next, base: old.base! };
        return true;
      }
      // Yenisi okunmadan yazılan da eskinin üstünedir.
      if (this.contested.has(op.id) || this.unread.has(op.id)) ops.push({ op: "keep", id: op.id });
      ops.push(next);
      return true;
    }
    if (op.op === "erase") {
      // Çöpteki sayfa arada başka yerde geri getirildiyse sunucu onu silmez.
      const seen = Math.min(this.since, ...(op.table === "pages" ? op.ids.map((id) => this.missed.get(id) ?? this.sawUntil(id, this.since)) : []));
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
    this.open = this.wrap([]);
    if (this.refused.length) this.open.instead = this.refused.splice(0);
    return this.open;
  }
  /** Saklananların sırası. */
  private stamp = () => (this.last = Math.max(this.last + 1, this.now() * 1000));
  private wrap = (ops: SentOp[], pages: Record<string, Page> = {}): Parcel => ({ id: newId(), who: this.who, tab: this.tab, space: this.space, at: this.stamp(), v: 1, ops, pages });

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
        for (let left = this.unstored; left.length || this.stale.size; left = this.unstored) {
          const versions = left.map(({ id, v }) => [id, v] as const);
          const gone = [...this.stale];
          await this.shelf.put(left, gone);
          for (const id of gone) this.stale.delete(id), this.stored.delete(id);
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
    if (this.unstored.length) this.shelf.putNow(this.unstored, [...this.stale]);
    if (this.closed || this.isResting) return;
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
  wouldLose = (): boolean => this.unstored.length > 0 && !this.shelf.putNow(this.unstored, [...this.stale]);

  // ——— Gönderme ———

  private get isResting() {
    return !!this.resting && this.resting.until > this.now();
  }
  private schedule(urgent: boolean, delay?: number) {
    // Hak dolduysa saat çoktan kurulmuştur.
    if (this.closed || this.isResting) return;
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
  async round() {
    await this.notes?.drain();
    await this.send();
    if (this.closed || this.isResting) return;
    await this.queue(async () => {
      const news = await this.wire.changes(this.space, this.since);
      if (news.rev > this.since) await this.take(news);
    });
  }
  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lane.then(work, work);
    this.lane = next.catch(() => {});
    return next;
  }
  retry() {
    // Yanıt aynıysa sunucu yeniden söyler.
    if (this.isResting) this.resting = undefined;
    else if (this.heavy.size) this.heavy.clear();
    else if (this.rejected) {
      this.rejected = false;
      this.changed();
    } else if (this.state === "offline") {
      this.hushed = true;
      return this.changed();
    } else if (!this.failures) return this.files?.retry();
    void this.send();
  }

  private body = (batches: Parcel[]): Sent & { via: string } => ({ via: this.tab, since: this.since, batches: batches.map(batchOf) });

  private async deliver(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.closed || this.isResting) return !this.pending.length;
    this.resting = undefined;
    while (this.pending.length) {
      if (this.open) this.close();
      const batches: Parcel[] = [];
      let [size, steps] = [0, 0];
      const ready = this.ready();
      if (!ready.length || this.heavy.size > MOST_HEAVY) {
        this.timer = setTimeout(() => (this.heavy.clear(), void this.send()), FULL_RETRY);
        this.changed();
        return false;
      }
      for (const parcel of ready) {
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
        else if (limitOf(error)) {
          this.rest(limitOf(error)!);
          return false;
        } else {
          if (kind === "missing") this.gone = true;
          if (kind === "signedOut") this.signedOut = true;
          this.fail();
          return false;
        }
        continue;
      }
      if (this.failures) this.failures = 0;
      const wrote = new Map(answer.written);
      const contents = batches.flatMap(({ id, ops }) => (answer.results.some((each) => each.id === id && !each.problem) ? ops : [])).flatMap((op) => (op.op === "content" && wrote.has(op.id) ? [{ id: op.id, content: op.content, rev: wrote.get(op.id)! }] : []));
      if (contents.length) await this.onWritten(contents);
      await this.settle(answer);
    }
    this.hurried = false;
    this.changed();
    if (this.undone.size) await this.turnBack();
    return true;
  }
  /** Ekran kayıttaki hâline döner: iki yerde yapılan, birbirine uymayan taşımalar gibi. */
  private async turnBack() {
    await this.notes?.drain();
    const pages = [...this.undone].flatMap((id) => (this.known.has(keyOf("pages", id)) ? [this.pageOf(id)!] : []));
    this.undone.clear();
    if (pages.length) this.notes?.take({ pages, settings: {}, comments: [], erased: { pages: [], comments: [], settings: [] }, contents: [] });
  }
  /** Şimdi gönderilebilecekler. Yer olmadığı için bekleyenler ve aynı kayda sonradan yazılanlar kalır. */
  private ready(): Parcel[] {
    if (!this.heavy.size) return this.frozen;
    // Sayfa bu arada kısaltıldıysa eski, uzun hâli göndermeye gerek yok.
    const old = this.frozen.filter(({ id, ops: [op] }, at) => this.heavy.has(id) && op?.op === "content" && this.frozen.slice(at + 1).some(({ ops }) => ops.some((next) => next.op === "content" && next.id === op.id)));
    if (old.length) this.let(old);
    // Bekleyen içeriğin sayfası yine adlandırılır, taşınır ve silinir; kendisi bekleyen sayfaya ise hiçbir şey yazılamaz.
    const [records, contents] = [new Set<string>(), new Set<string>()];
    const inside = (op: SentOp) => op.op === "content" || op.op === "keep";
    const waits = (op: SentOp) => touched(op).some((id) => records.has(id) || (inside(op) && contents.has(id)));
    const ready: Parcel[] = [];
    const parted: Parcel[] = [];
    const split = this.frozen.flatMap((parcel) => {
      const { ops, id } = parcel;
      const stops = this.heavy.has(id) || ops.some(waits);
      const each = stops && ops.length > 1 ? divide(parcel, ops.flatMap(smallest).map((op) => [op]), false) : [parcel];
      if (each.length > 1) parted.push(parcel);
      for (const one of each) {
        if (!this.heavy.has(one.id) && !one.ops.some(waits)) ready.push(one);
        else for (const op of one.ops) if (op.op !== "erase") (inside(op) ? contents : records).add(op.id);
      }
      return each;
    });
    if (parted.length) {
      this.frozen = split;
      for (const { id } of parted) this.replaced(id);
    }
    return ready;
  }
  /** Bekleyen kayıtları bırakır. */
  private let(parcels: Parcel[]) {
    const ids = new Set(parcels.map(({ id }) => id));
    this.frozen = this.frozen.filter(({ id }) => !ids.has(id));
    for (const id of ids) this.heavy.delete(id);
    this.store();
    void this.storing?.then(() => this.unstore([...ids]));
  }
  /** Sunucuda yer yok. Yazılan silinmez; hangi işlemin sığmadığı bulunur, öbürleri gider. */
  private postpone(parcel: Parcel) {
    const ops = parcel.ops.flatMap(smallest);
    if (ops.length < 2) return void this.heavy.add(parcel.id);
    this.frozen.splice(this.frozen.indexOf(parcel), 1, ...divide(parcel, ops.map((op) => [op]), false));
    this.replaced(parcel.id);
  }
  private fail() {
    const wait = Math.min(RETRY.most, RETRY.first * 2 ** this.failures++);
    if (!this.closed) this.timer = setTimeout(() => void this.send(), wait);
    this.changed();
  }

  /** Açık kaydı kapatır; büyükse parçalara böler. */
  private close() {
    const { ops, pages, id, v, instead } = this.open!;
    this.open = undefined;
    this.places.clear();
    const made = partsOf(ops).map((part) => this.wrap(part, pages));
    // Bölünmeyen kayıt kimliğini korur; saklanan kopyası da geçerlidir.
    if (made.length === 1) made[0] = { ...made[0]!, id, v };
    if (instead) made.at(-1)!.instead = instead;
    this.frozen.push(...made);
    if (made.length > 1) this.replaced(id);
  }
  /** Yenileri saklanırken eskisi silinir; sekme arada kapanırsa yalnız biri kalır, aynı yazı iki kez hak yemez. */
  private replaced(id: string) {
    this.stale.add(id);
    this.store();
  }

  /** Kurala uymayan tek işlem, yanındaki sağlam işlemleri durdurmasın. */
  private refuse(parcel: Parcel) {
    const at = this.frozen.indexOf(parcel);
    const ops = parcel.ops.flatMap(smallest);
    if (ops.length > 1) this.frozen.splice(at, 1, ...divide(parcel, ops.map((op) => [op])));
    else {
      this.frozen.splice(at, 1);
      this.rejected = true;
      // Yerini aldıkları unutulmasın: geç ulaşan istekleri o zaman yazılabilir ve sonrakilerin üstüne binerdi.
      const gone = [...(parcel.instead ?? []), parcel.id];
      const next = this.frozen[at] ?? this.open;
      if (next) next.instead = [...gone, ...(next.instead ?? [])].slice(-MOST_INSTEAD);
      else this.refused = [...this.refused, ...gone].slice(-MOST_INSTEAD);
      this.recount();
      for (const op of ops)
        if (op.op === "put" && op.table === "pages") {
          this.undone.add(op.id);
          // Kalıcı silinip geri gelen sayfa eski yerine konamadıysa sunucuda en üsttedir; bilinen, silinmeden önceki yeriydi.
          const known = this.known.get(keyOf("pages", op.id));
          if (known && !op.was && "parent" in op.set) this.known.set(keyOf("pages", op.id), { ...known, parent: null });
        }
    }
    this.replaced(parcel.id);
  }

  private async settle({ rev, results, written, conflicts, news }: Received) {
    const revived: string[] = [];
    const left = new Set<string>();
    for (const { id, problem } of results) {
      const parcel = this.frozen.find((each) => each.id === id)!;
      if (!problem) {
        const at = this.frozen.indexOf(parcel);
        const passed = this.heavy.size ? this.frozen.slice(0, at) : [];
        this.frozen.splice(at, 1);
        this.learn(parcel.ops);
        if (parcel.clash) conflicts = [...new Set([...conflicts, ...parcel.clash])];
        this.unstore([id]);
        const erased = new Set(parcel.ops.flatMap((op) => (op.op === "erase" ? op.ids : [])));
        for (const id of erased) left.add(id);
        if (erased.size && this.heavy.size) {
          // Yer açıldı. Kalıcı silinen sayfanın bekleyen yazısı onu geri getirmesin.
          this.let(passed.filter(({ ops }) => ops.every((op) => touched(op).some((id) => erased.has(id)))));
          this.heavy.clear();
        }
      } else if (problem.kind === "notesFull") {
        this.postpone(parcel);
      } else if (problem.kind === "missing" && problem.page && !this.isRevived(parcel, problem.page)) {
        // Sayfa başka yerde kalıcı silinmiş; burada yazılan kaybolmasın diye geri gelir.
        // Kayıt beklerken başka yerde değişmişse son bilinen hâliyle döner.
        const { id: page, ...set } = (this.known.get(keyOf("pages", problem.page)) as Page | undefined) ?? parcel.pages[problem.page] ?? { id: problem.page, title: "" };
        const back: SentOp = { op: "put", table: "pages", id: page, set: { ...set, trashed_at: null } };
        this.frozen.splice(this.frozen.indexOf(parcel), 1, ...divide(parcel, [[back, ...parcel.ops]]));
        this.replaced(id);
        revived.push(page);
        // Ekranda çöpte görünüyor olabilir; geri gelen hâli gösterilir.
        this.undone.add(page);
      } else this.refuse(parcel);
    }
    for (const [id, at] of written) this.revs.set(id, at), this.unread.delete(id);
    this.recount();
    // Ekranda çoktan verilmiş kalıcı silme, görülmemiş yazı daha unutulmadan sıraya girsin.
    if (this.missed.size) await this.notes?.drain();
    for (const id of this.missed.keys()) if (!this.mine.has(keyOf("pages", id)) && !this.written.has(id)) this.missed.delete(id);
    if (news) await this.take(news, left);
    else this.since = rev;
    // Yazılıp daha sıraya girmemiş olan ve sunucudaki yeni hâl okunmadan yazılacak olan da öncekini geçmişe koysun.
    for (const id of this.contested) if (!this.written.has(id) && !this.unread.has(id)) this.contested.delete(id);
    this.onBase();
    if (conflicts.length) this.notes?.tell("clash", conflicts);
    if (revived.length) this.notes?.tell("revived", revived);
  }
  private isRevived = ({ ops: [first] }: Parcel, page: string) => first?.op === "put" && first.table === "pages" && first.id === page && !first.was;

  /** Sunucuya yazılanlar artık onun da bildiğidir. */
  private learn(ops: SentOp[]) {
    for (const op of ops) {
      if (op.op === "put" && (op.table === "pages" || op.table === "settings" || op.table === "comments")) {
        const key = keyOf(op.table, op.id);
        this.known.set(key, { ...(this.known.get(key) ?? (op.table === "pages" ? { ...BLANK, id: op.id } : {})), ...op.set });
        this.ghosts.delete(key);
      } else if (op.op === "erase") for (const id of op.ids) this.known.delete(keyOf(op.table, id));
    }
  }

  // ——— Başka yerden gelenler ———

  /** Bağlantı geldi: bekleyenler gider, kaçırılanlar istenir. */
  wake(rev: number) {
    if (this.awaySince) {
      this.awaySince = undefined;
      this.changed();
      this.onBack();
    }
    if (this.failures) void this.send();
    this.hear({ rev });
    if (this.doubted.size) void this.queue(() => this.recheck());
  }

  private late: ReturnType<typeof setTimeout> | undefined;
  /** Bağlantıdan gelen haber. */
  hear(news: Changes | { rev: number } | { gone: true } | { signedOut: true } | { accountGone: true }) {
    if ("accountGone" in news) return this.onErased();
    if ("signedOut" in news) return this.signOut(true);
    if ("gone" in news) {
      this.gone = true;
      this.changed();
      return;
    }
    void this.queue(async () => {
      if (news.rev <= this.since) return;
      if ("pages" in news && news.from === this.since) await this.take(news);
      else await this.take(await this.wire.changes(this.space, this.since));
    }).catch(() => {
      // Bağlantı ayaktayken tek istek boşa gitmiş olabilir; başka haber gelmezse ekran eskide kalırdı.
      if (!this.awaySince && !this.closed && !this.isResting) this.late ??= setTimeout(() => ((this.late = undefined), this.hear({ rev: news.rev })), RETRY.most);
    });
  }

  /** `left`: bu sekmenin sildikleri; yine geliyorlarsa silinmemişlerdir, yazıları da baştan okunur. */
  private async take({ rev, pages, settings, comments, contents, erased, conflicts }: Changes, left?: ReadonlySet<string>) {
    // Ekranda yazılıp daha sıraya girmemiş olanlar da korunur; bu bekleyiş yalnız bu sekmenin içindedir.
    await this.notes?.drain();
    const before = this.since;
    this.since = rev;
    const news: News = { pages: [], settings: {}, comments: [], erased: { pages: [], comments: [], settings: [] }, contents: [] };
    const mixed = (key: string, fields: Fields): Fields => {
      const mine = this.mine.get(key);
      this.known.set(key, fields);
      this.ghosts.delete(key);
      return mine ? { ...fields, ...Object.fromEntries(Object.entries(mine.now).map(([name, value]) => [name, merge(mine.was[name], fields[name], value)])) } : fields;
    };
    const leaving = new Set(this.pending.flatMap(({ ops }) => ops.flatMap((op) => (op.op === "erase" ? op.ids.map((id) => keyOf(op.table, id)) : []))));
    for (const page of pages) {
      const key = keyOf("pages", page.id);
      const next = mixed(key, page as unknown as Fields) as unknown as Page;
      if (!same(next, page)) this.miss(page.id, before);
      // Şimdilik iki yanın birleşimi gösterilir; sunucu başka türlü birleştirebilir (silinip geri alınan sayfa gibi).
      if (this.mine.has(key)) this.undone.add(page.id);
      if (!leaving.has(key) || this.mine.has(key)) news.pages.push(next);
    }
    for (const [id, value] of Object.entries(settings)) news.settings[id] = mixed(keyOf("settings", id), { value }).value as Json;
    this.readNotes(comments);
    for (const note of comments) if (!leaving.has(keyOf("comments", note.id)) && !this.mine.has(keyOf("comments", note.id))) news.comments.push(note);
    for (const [table, id] of erased) {
      const key = keyOf(table, id);
      // Burada da yazılmışsa ekranda kalır; gönderilince geri gelir.
      if (this.mine.has(key) || (table === "pages" && this.written.has(id))) {
        this.ghosts.add(key);
        continue;
      }
      this.known.delete(key);
      if (table === "pages") this.forget(id);
      if (table === "pages" || table === "comments" || table === "settings") news.erased[table].push(id);
    }
    // Bu sekmenin yazdığı ama yanıtı daha gelmemiş olan, başkasının yazdığını örtmüş olabilir; numarasından anlaşılmaz.
    for (const [id] of contents) if (this.written.has(id)) this.miss(id, before);
    for (const [id, at, tab] of contents) if (tab === this.tab && this.revs.has(id)) this.revs.set(id, at);
    for (const [id, at] of contents) if (!this.revs.has(id)) this.heard.set(id, at);
    for (const [id, at] of contents) if (this.revs.has(id) && this.revs.get(id)! < at && !this.written.has(id)) news.contents.push(id);
    for (const { id } of pages)
      if (left?.has(id) && !this.written.has(id)) {
        this.revs.set(id, 0);
        if (!news.contents.includes(id)) news.contents.push(id);
      }
    for (const id of news.contents) this.unread.add(id);
    this.onNews();
    this.onBase();
    this.notes?.take(news);
    if (conflicts.length) this.notes?.tell("clash", conflicts);
  }

  /** Ekrandaki yazı eski olabilirse ondan sonrası görülmüş sayılmaz. */
  private sawUntil = (id: string, rev: number) => (this.doubted.has(id) || this.unread.has(id) ? Math.min(rev, this.revs.get(id) ?? 0) : rev);
  private miss(id: string, before: number) {
    if (!this.missed.has(id)) this.missed.set(id, this.sawUntil(id, before));
  }

  async fresh(id: string): Promise<{ content: Json } | undefined> {
    const { content, rev } = await this.wire.content(this.space, id).catch((error) => {
      if (!this.closed) this.doubt(id);
      throw error;
    });
    await this.notes?.drain();
    // Okuma sürerken burada yazıldıysa alınmaz; gönderilince öbürü geçmişe girer.
    if (this.written.has(id)) return undefined;
    this.unread.delete(id);
    if (!((this.revs.get(id) ?? Number.POSITIVE_INFINITY) < rev)) return undefined;
    this.revs.set(id, rev);
    this.contested.delete(id);
    return { content };
  }

  // ——— Kapanmış sekmelerden kalanlar ———

  /** Kapanan sekmelerde gönderilememiş yazıları gönderir. Bir şey gittiyse `true`. */
  async sweep(): Promise<boolean> {
    let sent = false;
    let left = (await this.shelf.left()).filter(({ who = NOBODY }) => who === this.who);
    // Sekme bölünmeden kapandıysa kayıt tek istekte günlük hakka da sığmayabilir; öyle kalsaydı hiçbir gün gidemezdi.
    // Kimlikler eskisinden türer: iki sekme aynı anda bölerse sunucu ikisini aynı kayıt sayar.
    const large = new Set(left.flatMap(({ id, ops }) => (partsOf(ops).length > 1 ? [id] : [])));
    for (const { at } of left) this.last = Math.max(this.last, at);
    if (large.size) {
      left = left.flatMap((parcel) => (large.has(parcel.id) ? divide(parcel, partsOf(parcel.ops)).map((part, i) => ({ ...part, id: `${i}.${parcel.id}` })) : [{ ...parcel, v: parcel.v + 1 }])).map((parcel) => ({ ...parcel, at: this.stamp() }));
      await this.shelf.put(left, [...large]);
    }
    const blocked = new Set<string>();
    while (left.length) {
      const parcel = left[0]!;
      if (blocked.has(parcel.space)) {
        left.shift();
        continue;
      }
      const { id, ops } = parcel;
      let problem: Received["results"][number]["problem"];
      try {
        problem = (await this.wire.send(parcel.space, { since: null, batches: [batchOf(parcel)] })).results[0]!.problem;
      } catch (error) {
        const kind = errorKind(error);
        if (kind === "missing") {
          // Alanı silinmiş; geri getirilirse gönderilsin diye durur.
          blocked.add(parcel.space);
          continue;
        }
        const limit = limitOf(error);
        if (limit) this.rest(limit);
        if (kind !== "invalid") throw error;
        problem = { kind, message: "" };
      }
      left.shift();
      if (!problem) sent = true;
      else {
        if (problem.kind === "notesFull") {
          // Yer açılınca gönderilsin diye durur.
          blocked.add(parcel.space);
          left.unshift(parcel);
          continue;
        }
        const page = problem.kind === "missing" ? problem.page : undefined;
        let next: Parcel[] = [];
        if (page && !this.isRevived(parcel, page)) {
          const { id: _, ...set } = parcel.pages[page] ?? { id: page, title: "" };
          next = divide(parcel, [[{ op: "put", table: "pages", id: page, set: { ...set, trashed_at: null } }, ...ops]]);
        } else {
          const single = ops.flatMap(smallest);
          if (single.length > 1) next = divide(parcel, single.map((op) => [op]));
          else {
            this.rejected = true;
            if (left[0]?.space === parcel.space) left[0] = { ...left[0], instead: [...(parcel.instead ?? []), id, ...(left[0].instead ?? [])].slice(-MOST_INSTEAD) };
          }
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
  /** Bu hesabın, bu tarayıcıda bekleyen yazısı olan alanları; başka sekmede ve başka alanda bekleyenler de sayılır. */
  async waitingSpaces(): Promise<string[]> {
    // Tarayıcı saklama yerini açmıyorsa orada bekleyen de yoktur.
    const others = (await this.shelf.left(true).catch(() => [])).filter(({ who = NOBODY, tab }) => who === this.who && tab !== this.tab);
    return [...new Set([...this.pending, ...others].map(({ space }) => space))];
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
  contentOf(id: string): { content: Json; text: string; links: string[]; tasks: Task[] } | undefined {
    let found: Extract<SentOp, { op: "content" }> | undefined;
    if (this.written.has(id)) for (const op of this.waiting()) if (op.op === "content" && op.id === id) found = op;
    return found;
  }
  get writtenPages(): ReadonlySet<string> {
    return this.written;
  }
  pageOf = (id: string): Page | undefined => {
    const [known, mine] = [this.known.get(keyOf("pages", id)), this.mine.get(keyOf("pages", id))];
    return known || mine ? ({ ...BLANK, id, ...known, ...mine?.now } as unknown as Page) : undefined;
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
  /** Sunucudan okunan kenar notlarının, bekleyenler de üstüne konmuş hâli: silinen geri gelmez, gönderilmeyen kaybolmaz. */
  withWaiting(page: string, notes: readonly Note[]): Note[] {
    const found = new Map(notes.map((note) => [note.id, note]));
    for (const [id, note] of this.notesNow()) {
      if (!note) found.delete(id);
      else if (found.has(id) || note.page === page) found.set(id, { ...found.get(id), ...note });
    }
    return [...found.values()].sort((a, b) => a.created_at - b.created_at);
  }
}
