import schema from "../../src-tauri/src/store/schema.sql";
import { merge, same } from "../../src/store/merge";
import { type Batch, type Changes, type Contents, type Kept, MOST_INSTEAD, MOST_STEPS, type Received, type Sent, stepsOf, SYNCED_SETTINGS } from "../../src/store/sync";
import { fileIdsIn } from "../../src/store/kinds";
import type { FileInfo, Json, Page, Snapshot, Task } from "../../src/store/types";
import { type Cell, fold, invalid, isRecord, isText, type Sql, StoreError, tooDeep } from "./sql";

/*
 * Web sürümünün deposu. Davranışı `src-tauri/src/store/mod.rs` ile aynıdır; biri değişirse öbürü de değişir.
 * `tests/fixtures/shared` içindeki örnekler ikisinde de çalışır ve sonuçları karşılaştırılır.
 * Yalnız burada olan: aynı deftere birkaç sekmeden yazılırken hiçbir yazının kaybolmaması.
 */

/** Yeni bir sürüm gerektiğinde sona eklenir; eski satırlar değişmez. */
const MIGRATIONS = [
  schema,
  // İçeriğin son yazılışı ve yazan sekme; başka yerde değiştiği bununla anlaşılır.
  "ALTER TABLE contents ADD COLUMN rev INTEGER NOT NULL DEFAULT 0; ALTER TABLE contents ADD COLUMN tab TEXT NOT NULL DEFAULT '';",
  // Dosyanın hiçbir yerde geçmediğinin anlaşıldığı an; kullanılan dosyada boştur.
  "ALTER TABLE files ADD COLUMN loose INTEGER;",
  // Son yazan sekme ve ondan başkasının son yazdığı numara: kişinin kendi yazdığı, silerken "görülmemiş" sayılmaz.
  // Eski kayıtta yazan bilinmez; temkinli davranılır, başkası yazmış sayılır.
  ["pages", "comments"].map((table) => `ALTER TABLE ${table} ADD COLUMN tab TEXT NOT NULL DEFAULT ''; ALTER TABLE ${table} ADD COLUMN other INTEGER NOT NULL DEFAULT 0;`).join(" "),
];
const VERSION_GAP = 10 * 60 * 1000;
const VERSIONS_KEPT = 40;
/** Bir günden kısa süredir boşta olan eşzamanlı içerik ve dosya silinmez: geri alınabilir ya da yazısı daha yolda olabilir. */
const LOOSE_AGE = 24 * 60 * 60 * 1000;
/**
 * Yanıtı yolda kaybolan kayıt ikinci kez gelirse tanınsın diye son kayıtların kimlikleri tutulur. Kapanan telefon aynı kaydı
 * günler sonra, öbür cihaz yüzlerce kayıt yazdıktan sonra yineleyebilir; yeniden yazılsa aradaki yazıların önüne geçerdi.
 * Bu yüzden her sekmenin son isteğindekiler de, kısaltılmış olarak (`sekme:kayıt`), uzun süre durur: sekme yanıtını
 * almadığı kaydı her isteğinde yineler, yani yeni isteğinde olmayan eskisi artık gelmez.
 * Yalnız ağda takılmış bir istek, vazgeçildikten sonra ulaşabilir; o bir iki dakikada yazılanlar ilk listeye sığmalı.
 */
const BATCHES_KEPT = 200;
const TABS_KEPT = 1500;
const shortOf = (id: string) => `:${id.slice(0, 12)}`;
const isKnown = (kept: string[], id: string) => kept.includes(id) || kept.some((each) => each.endsWith(shortOf(id)));
/** Bu kayıtla birlikte tanınacaklar: kendisi ve yerini aldıkları. */
const idsOf = ({ id, instead }: Batch) => [id, ...(Array.isArray(instead) ? instead.slice(-MOST_INSTEAD).filter((each) => isText(each) && /^[^ :]{1,200}$/.test(each)) : [])];
function remember(kept: string[], batch: Batch, request: ReadonlySet<string>): string[] {
  const mine = batch.tab.slice(0, 8).replaceAll(/[ :]/g, "-");
  const ids = idsOf(batch);
  const recent = kept.filter((each) => !each.includes(":") && !ids.includes(each));
  const lasting = kept.filter((each) => each.includes(":") && (!each.startsWith(`${mine}:`) || request.has(each.slice(mine.length))));
  return [...[...ids, ...recent].slice(0, BATCHES_KEPT), ...[...ids.map((id) => mine + shortOf(id)), ...lasting].slice(0, TABS_KEPT)];
}
/** İçerikler bir istekte en çok bu kadar sayfa ve yaklaşık bu kadar yazı olarak verilir. */
const PAGES_AT_ONCE = 50;
const CONTENTS_AT_ONCE = 4_000_000;
/** Bir haberde Mac'e verilen ezilmiş hâllerin boyu; sığmayan yalnız web'deki geçmişte durur. */
const CLASHES_AT_ONCE = 8_000_000;
/** Yarıda bırakılıp unutulan yükleme temizliği sonsuza dek durdurmasın. */
const LONGEST_FILL = 30 * 24 * 60 * 60 * 1000;
/** Durable Object'te bir satır en çok 8 MB olabilir; öbür sütunlara da yer kalır. */
export const MAX_ROW = 7_500_000;

type Kind = "text" | "text?" | "json" | "flag" | "time" | "time?";
/** Dışarıdan değiştirilebilen sütunlar. SQL'e giren adlar yalnız buradan gelir. */
const COLUMNS = {
  pages: {
    kind: "text", title: "text", icon: "json", cover: "json", parent: "text?", position: "text", props: "json", fields: "json", views: "json", style: "json",
    pinned: "flag", locked: "flag", template: "flag", created_at: "time", edited_at: "time", trashed_at: "time?",
  },
  comments: { page: "text", parent: "text?", anchor: "json", text: "text", created_at: "time", resolved_at: "time?" },
  versions: { page: "text", title: "text", content: "json", created_at: "time" },
  chats: { title: "text", page: "text?", messages: "json", created_at: "time", edited_at: "time" },
  settings: { value: "json" },
} as const satisfies Record<string, Record<string, Kind>>;
export type Table = keyof typeof COLUMNS;
export type Row = { id: string } & Record<string, Json>;

const bytes = (text: string) => new TextEncoder().encode(text).length;
const newId = () => crypto.randomUUID().replaceAll("-", "");

const WRITTEN = ["text", "heading", "bullet", "number", "todo", "toggle", "quote", "code"];
const LOOKS = ["color", "background", "align", "level", "done", "start", "language"];
const allOf = (list: unknown, test: (one: unknown) => boolean) => Array.isArray(list) && list.every(test);
/** Sayfada hiçbir şey yok mu? Resim, bağlantı, çizim gibi yazısız içerik boş değildir; tanınmayan her şey de dolu sayılır. `mod.rs`teki `is_blank` ile aynıdır. */
function isBlank(content: unknown): boolean {
  if (!isRecord(content)) return content === null;
  return content.v === 1 && Object.entries(content).every(([key, value]) => {
    if (key === "blocks") return allOf(value, isBlankBlock);
    if (key === "items" || key === "strokes") return allOf(value, () => false);
    if (key === "sheets") return allOf(value, (sheet) => isRecord(sheet) && isRecord(sheet.cells) && !Object.keys(sheet.cells).length);
    return key === "v" || key === "paper" || key === "height";
  });
}
const isBlankBlock = (block: unknown): boolean =>
  isRecord(block) && Object.entries(block).every(([key, value]) => {
    if (key === "type") return WRITTEN.includes(value as string);
    if (key === "props") return isRecord(value) && Object.keys(value).every((name) => LOOKS.includes(name));
    if (key === "content") return allOf(value, (piece) => isRecord(piece) && isText(piece.text) && /^ *$/.test(piece.text));
    if (key === "children") return allOf(value, isBlankBlock);
    return key === "id";
  });

function known(table: unknown): Table {
  if (!isText(table) || !Object.hasOwn(COLUMNS, table)) throw invalid("böyle bir tablo yok");
  return table as Table;
}
export function named(id: unknown): string {
  if (!isText(id) || !id || id.length > 200) throw invalid("kimlik uygun değil");
  return id;
}
function cellOf(kind: Kind, value: unknown): Cell | undefined {
  if (kind === "json") return value === null ? null : value === undefined || tooDeep(value) ? undefined : JSON.stringify(value);
  if (value === null) return kind === "text?" || kind === "time?" ? null : undefined;
  if (kind === "text" || kind === "text?") return isText(value) ? value : undefined;
  if (kind === "flag") return typeof value === "boolean" ? Number(value) : undefined;
  return Number.isSafeInteger(value) ? (value as number) : undefined;
}
const valueOf = (kind: Kind, cell: Cell): Json => (cell === null ? null : kind === "json" ? (JSON.parse(cell as string) as Json) : kind === "flag" ? cell !== 0 : cell);

/** Bağlı uygulama yalnız sayfaları, kenar notlarını ve eşitlenen ayarları değiştirebilir. */
const isForApp = (op: unknown): boolean => {
  if (!isRecord(op)) return false;
  if (op.op === "content") return true;
  if (op.op !== "put" && op.op !== "erase") return false;
  if (op.table === "settings") return (op.op === "put" ? [op.id] : Array.isArray(op.ids) ? op.ids : [op.ids]).every((id) => isText(id) && SYNCED_SETTINGS.has(id));
  return op.table === "pages" || op.table === "comments";
};
/** Uygulamaya öbür ayarlar hiç gitmez. */
export const forApp = (changes: Changes): Changes => ({
  ...changes,
  settings: Object.fromEntries(Object.entries(changes.settings).filter(([id]) => SYNCED_SETTINGS.has(id))),
  erased: changes.erased.filter(([table, id]) => table === "pages" || table === "comments" || table === "contents" || (table === "settings" && SYNCED_SETTINGS.has(id))),
});
/** Uygulamanın sorduğu değişiklikler; arada ezilen hâller de içindedir. */
export function changesForApp(store: Store, since: unknown): Changes {
  const changes = store.changes(since);
  const kept = store.clashesIn(changes);
  return { ...forApp(changes), ...(kept.length && { kept }) };
}

/** Bir kayıtta dokunulan her şey. */
interface Touched {
  pages: Set<string>;
  settings: Set<string>;
  comments: Set<string>;
  contents: Set<string>;
  erased: [string, string][];
}

/** Dosyanın geçebileceği her yer; `src-tauri/src/store/mod.rs`teki `used_files` ile aynı. Yeni bir yer eklenirse buraya da eklenir, yoksa kullanılan dosya silinir. */
const PLACES: [sql: string, page: string][] = [
  ["SELECT coalesce(icon, '') || ' ' || coalesce(cover, '') || ' ' || coalesce(props, '') || ' ' || coalesce(fields, '') || ' ' || coalesce(views, '') || ' ' || coalesce(style, '') AS text FROM pages", "id"],
  ["SELECT content AS text FROM contents", "page"],
  ["SELECT content AS text FROM versions", "page"],
  ["SELECT coalesce(anchor, '') || ' ' || text AS text FROM comments", "page"],
  ["SELECT messages AS text FROM chats", ""],
  ["SELECT value AS text FROM settings", ""],
];
/** Bir sayfada ya da bütün defterde geçen dosyalar. */
function usedFiles(sql: Sql, page?: string): Set<string> {
  const found = new Set<string>();
  for (const [query, column] of PLACES) {
    if (page !== undefined && !column) continue;
    for (const { text } of page === undefined ? sql.each(query) : sql.each(`${query} WHERE ${column} = ?`, page)) for (const id of fileIdsIn(text as string)) found.add(id);
  }
  return found;
}

export class Store {
  /** Defterden düşen, depodan da silinmesi gereken dosyalar. */
  readonly dropped: string[] = [];

  constructor(
    readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {
    this.migrate();
  }

  private migrate() {
    const version = Store.exists(this.sql) ? Number(this.sql.run("SELECT value FROM meta WHERE key = 'schema'")[0]?.value ?? 0) : 0;
    if (version > MIGRATIONS.length) throw new StoreError("tooNew", `veri sürümü ${version}`);
    if (version === MIGRATIONS.length) return;
    this.sql.whole(() => {
      for (const sql of MIGRATIONS.slice(version)) this.sql.run(sql);
      this.sql.run("INSERT OR REPLACE INTO meta VALUES ('schema', ?)", String(MIGRATIONS.length));
    });
  }

  /** Bu veritabanında daha önce defter kurulmuş mu? */
  static exists = (sql: Sql) => sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'meta'").length > 0;

  records(table: Table, where = "", ...values: Cell[]): Row[] {
    const columns = Object.entries(COLUMNS[table]) as [string, Kind][];
    const order = table === "pages" ? "position, id" : table === "settings" ? "id" : "created_at, id";
    return this.sql
      .run(`SELECT id, ${columns.map(([name]) => name).join(", ")} FROM ${table} ${where && `WHERE ${where}`} ORDER BY ${order}`, ...values)
      .map((row) => ({ id: row.id as string, ...Object.fromEntries(columns.map(([name, kind]) => [name, valueOf(kind, row[name]!)])) }));
  }
  ofPage = (table: "comments" | "versions", page: unknown) => this.records(table, "page = ?", named(page));

  file(id: string): FileInfo | undefined {
    return this.sql.run("SELECT id, name, mime, size FROM files WHERE id = ?", id)[0] as unknown as FileInfo | undefined;
  }
  /** Saklanmış dosyayı deftere yazar. Yazısı gelene kadar boşta sayılır; bir gün içinde gelmezse silinir. */
  addFile({ id, name, mime, size }: FileInfo) {
    const now = this.now();
    this.sql.run("INSERT INTO files (id, name, mime, size, created_at, loose) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT (id) DO UPDATE SET created_at = ?5, loose = ?5", id, name, mime, size, now);
  }
  /** Kalıcı silinen sayfalarda geçenlerden artık hiçbir yerde olmayanları düşürür. Yazısı daha yolda olan kalır. */
  private free(ids: Set<string>) {
    const known = [...ids].filter((id) => this.sql.run("SELECT 1 FROM files WHERE id = ? AND loose IS NULL", id).length);
    if (!known.length) return;
    const used = usedFiles(this.sql);
    this.forgetFiles(known.filter((id) => !used.has(id)));
  }
  private forgetFiles(ids: string[]) {
    for (const id of ids) this.sql.run("DELETE FROM files WHERE id = ?", id);
    this.dropped.push(...ids);
  }
  /** Bir günden uzun süredir hiçbir sayfada, geçmişte ve çöpte geçmeyen dosyaları düşürür. */
  private cleanFiles() {
    const files = this.sql.run("SELECT id, loose FROM files");
    if (!files.length) return;
    const used = usedFiles(this.sql);
    const old: string[] = [];
    for (const { id, loose } of files as { id: string; loose: number | null }[]) {
      if (used.has(id)) loose !== null && this.sql.run("UPDATE files SET loose = NULL WHERE id = ?", id);
      else if (loose === null) this.sql.run("UPDATE files SET loose = ? WHERE id = ?", this.now(), id);
      else if (this.now() - loose > LOOSE_AGE) old.push(id);
    }
    this.forgetFiles(old);
  }

  snapshot(): Snapshot & { rev: number } {
    const settings = Object.fromEntries(this.records("settings").map(({ id, value }) => [id, value!]));
    return { pages: this.records("pages") as unknown as Page[], settings, rev: this.meta().rev };
  }

  content(page: unknown): Json {
    return this.contentAt(page).content;
  }
  contentAt(page: unknown): { content: Json; rev: number } {
    const row = this.sql.run("SELECT content, rev FROM contents WHERE page = ?", named(page))[0];
    return row ? { content: JSON.parse(row.content as string) as Json, rev: row.rev as number } : { content: null, rev: 0 };
  }

  rev = () => this.meta().rev;

  private meta() {
    const meta = Object.fromEntries(this.sql.run("SELECT key, value FROM meta").map(({ key, value }) => [key, String(value)]));
    // Numaranın yanında son kayıtların kimlikleri de durur; ayrı satırda dursalar her kayıt bir satır fazla yazardı.
    const [rev, ...batches] = meta.rev!.split(" ");
    return { device: meta.device!, rev: Number(rev), batches };
  }

  /** İşi tek seferde yapar: ya bütünüyle yazılır ya da hiç. */
  writing<T>(work: (writer: Writer) => T, batch?: Batch, viewer?: string, request: ReadonlySet<string> = new Set()): T {
    try {
      return this.sql.whole(() => {
        const { device, rev, batches } = this.meta();
        const writer = new Writer(this.sql, device, rev, this.now, batch?.tab, viewer);
        const done = work(writer);
        const kept = batch ? remember(batches, batch, request) : batches;
        this.sql.run("UPDATE meta SET value = ? WHERE key = 'rev'", [writer.rev, ...kept].join(" "));
        return done;
      });
    } catch (error) {
      // Tablonun kuralına uymayan kayıt yeniden denense de yazılmaz.
      if (error instanceof Error && /constraint/i.test(error.message)) throw invalid("kayıt tablonun kuralına uymuyor");
      throw error;
    }
  }

  /** Bütün işlemleri tek seferde yazar. Biri bile olmazsa hiçbiri yazılmaz. */
  apply(ops: unknown) {
    if (!Array.isArray(ops)) throw invalid("işlem listesi bekleniyor");
    this.free(this.writing((writer) => (ops.forEach((op) => writer.write(op)), writer)).freed);
  }

  /**
   * Bir sekmenin biriktirdiği kayıtları sırayla yazar. Yazılamayan kayıtta durur: arkasındakiler onun önüne geçerse
   * sekme onu düzeltip yeniden gönderince yeni yazının üstüne eskisi yazılırdı.
   * `others`, öbür sekmelere haber verilecek değişikliktir; yalnız istenirse toplanır.
   */
  receive({ since, batches, keep, born }: Sent, tell: boolean, app = false, viewer?: string): { answer: Received; others?: Changes } {
    const before = this.meta();
    if (since !== null && !Number.isSafeInteger(since)) throw invalid("sıra numarası uygun değil");
    if (!Array.isArray(batches)) throw invalid("kayıtlar okunamadı");
    if (born !== undefined && (born !== before.device || (since ?? 0) > before.rev)) throw new StoreError("missing", "bu alan tanınan alan değil");
    // Tek istek günlük satır hakkını bitirmesin. Tarayıcı bunun çok altında böler.
    if (batches.reduce((sum, batch) => sum + stepsOf(batch?.ops), 0) > MOST_STEPS) throw invalid("bir istekte çok fazla işlem var");
    const all: Touched = { pages: new Set(), settings: new Set(), comments: new Set(), contents: new Set(), erased: [] };
    const again: Touched = { pages: new Set(), settings: new Set(), comments: new Set(), contents: new Set(), erased: [] };
    const conflicts = new Set<string>();
    let settled = true;
    const [freed, lacking] = [new Set<string>(), new Set<string>()];
    const results: Received["results"] = [];
    const kept: Kept[] = [];
    const request = new Set(batches.flatMap((batch) => (isText(batch?.id) ? idsOf(batch).map(shortOf) : [])));
    for (const batch of batches) {
      const id = named(batch?.id);
      if (isKnown(this.meta().batches, id)) {
        // Yanıtı kaybolan kayıtta eksik dosya söylenmişti; yeniden söylenir.
        for (const file of fileIdsIn(JSON.stringify(batch.ops) ?? "")) if (!this.file(file)) lacking.add(file);
        if (keep && since !== null) kept.push(...this.keptSince(since, batch.ops));
        if (!app && since !== null) this.recall(batch, again, all.contents);
        results.push({ id });
        continue;
      }
      try {
        if (!isText(batch.tab) || !batch.tab || batch.tab.length > 60 || id.includes(" ") || !Array.isArray(batch.ops)) throw invalid("kayıt okunamadı");
        if (app && !batch.ops.every(isForApp)) throw invalid("bu kayıt uygulamadan yazılamaz");
        const writer = this.writing((writer) => (batch.ops.forEach((op) => writer.write(op)), writer), batch, viewer, request);
        for (const page of writer.conflicts) conflicts.add(page);
        if (writer.adjusted) settled = false;
        if (!app && since !== null) again.erased.push(...writer.dropped);
        for (const name of ["pages", "settings", "comments", "contents"] as const) for (const each of writer.touched[name]) all[name].add(each);
        for (const page of writer.touched.contents) again.contents.delete(page);
        all.erased.push(...writer.touched.erased);
        for (const file of writer.freed) freed.add(file);
        for (const file of writer.lacking) lacking.add(file);
        kept.push(...writer.kept);
        results.push({ id });
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        results.push({ id, problem: { kind: error.kind, message: error.message, ...(error.page && { page: error.page }) } });
        break;
      }
    }
    // Bütün kayıtlardan sonra: silinen sayfadaki resim, sıradaki kayıtla başka sayfaya konmuş olabilir.
    this.free(freed);
    const { rev } = this.meta();
    const wrote = rev !== before.rev;
    const own = !wrote || (settled && !tell) ? undefined : this.collect(before.rev, rev, all, [...conflicts]);
    // Tanınan kaydın yazısı kayıttakinden başkaysa gönderen onu yazılmış sanmasın.
    const written = [...all.contents].filter((page) => !again.contents.has(page)).flatMap((page) => this.sql.run("SELECT page, rev FROM contents WHERE page = ?", page).map((row): [string, number] => [row.page as string, row.rev as number]));
    // Sekme geride kalmışsa aradakilerin hepsi, kalmamışsa yalnız sunucunun değiştirdikleri gider.
    let news = since === null ? undefined : since !== before.rev ? this.changes(since) : settled ? undefined : own;
    if ([again.pages, again.settings, again.comments, again.contents].some(({ size }) => size) || again.erased.length) {
      const now = this.collect(since!, rev, again, [...conflicts]);
      // Aynı istekteki başka kaydı yazmış olabilir; kendi yazısı sanıp geçmesin diye yazanı söylenmez.
      now.contents = now.contents.map(([page, at]) => [page, at, ""]);
      // Kayıt ikisinde de varsa bir kez söylenir; tekrarlanan kenar notu ekranda iki kez görünürdü.
      const both = <T extends { id: string }>(one: T[], two: T[]) => [...new Map([...one, ...two].map((each) => [each.id, each])).values()];
      news = news ? { ...news, pages: both(now.pages, news.pages), settings: { ...now.settings, ...news.settings }, comments: both(now.comments, news.comments), contents: [...now.contents, ...news.contents.filter(([page]) => !again.contents.has(page))], erased: [...now.erased, ...news.erased] } : now;
    }
    if (app && keep && news) kept.push(...this.clashesIn(news).filter((each) => !kept.some(({ page, title, content }) => page === each.page && title === each.title && content === each.content)));
    return { answer: { rev, results, written, conflicts: [...conflicts], ...(news && { news }), ...(lacking.size && { lacking: [...lacking] }), ...(keep && { kept, born: before.device }) }, ...(tell && wrote && { others: own }) };
  }

  /**
   * Tanınan kaydın yanıtı kaybolmuştu. Gönderen arada başka yerde değişeni duymuş, ama kendi bekleyen yazısını onun üstünde
   * göstermiştir; yazısı artık beklemediğine göre kayıttaki son hâl yeniden söylenir, yoksa ekranda eskisi kalırdı.
   */
  private recall({ ops, tab }: Batch, again: Touched, written: Set<string>) {
    const [ids, isThere] = [new Set<string>(), (table: string, id: string) => this.sql.run(`SELECT 1 FROM ${table} WHERE id = ?`, id).length > 0];
    for (const op of Array.isArray(ops) ? ops : []) {
      if (op?.op === "content" && isText(op.id)) {
        ids.add(`pages ${op.id}`);
        const now = this.sql.run("SELECT content FROM contents WHERE page = ?", op.id)[0];
        if (now && now.content !== JSON.stringify(op.content)) again.contents.add(op.id);
        else if (now && isText(tab)) {
          // Yazı duruyor; sekme kapanıp başka adla açıldıysa bundan sonra yazdığı kendi yazısıyla çakışmasın.
          this.sql.run("UPDATE contents SET tab = ? WHERE page = ? AND tab <> ?", tab, op.id, tab);
          written.add(op.id);
          again.contents.delete(op.id);
        }
      } else if ((op?.op === "put" || op?.op === "erase") && (op.table === "pages" || op.table === "settings" || op.table === "comments")) for (const id of op.op === "put" ? [op.id] : op.ids) if (isText(id)) ids.add(`${op.table} ${id}`);
    }
    for (const each of ids) {
      const [table, id] = [each.slice(0, each.indexOf(" ")) as "pages" | "settings" | "comments", each.slice(each.indexOf(" ") + 1)];
      if (isThere(table, id)) again[table].add(id);
      else again.erased.push([table, id]);
    }
  }

  /** Tanınan kaydın yanıtı kaybolmuştu; o sırada geçmişe girenler yeniden söylenir. Gönderen elindekileri ayıklar. */
  private keptSince(since: number, ops: unknown): Kept[] {
    const pages = new Set((Array.isArray(ops) ? ops : []).flatMap((op: { op?: unknown; table?: unknown; id?: unknown; ids?: unknown }) => (op?.op === "erase" && op.table === "pages" && Array.isArray(op.ids) ? op.ids.filter(isText) : isText(op?.id) && (op.op === "content" || op.table === "pages") ? [op.id] : [])));
    return [...pages].flatMap((page) => this.sql.run("SELECT page, title, content, created_at FROM versions WHERE page = ? AND rev > ?", page, since) as unknown as Kept[]);
  }

  /**
   * Mac'in haberine, aradaki çakışmalarda ezilen hâller de eklenir: ezilen yazı Mac'inki olabilir, onun geçmişine de girer.
   * Yalnız haberde geçen sayfalara bakılır. Mac'e ilk kez verilen alanda hiçbiri söylenmez; eski Mac okumadan geçer.
   */
  clashesIn({ from, pages, contents, comments }: Changes): Kept[] {
    if (!from) return [];
    const ids = new Set([...pages.map(({ id }) => id), ...contents.map(([page]) => page), ...comments.map(({ page }) => page)]);
    const found: Kept[] = [];
    let size = 0;
    for (const page of ids)
      for (const row of this.sql.each("SELECT page, title, content, created_at FROM versions WHERE page = ? AND rev > ? AND substr(device, 1, 6) = ? ORDER BY changed_at, rev", page, from, CLASH)) {
        const long = bytes(row.content as string);
        // Büyük bir sayfa sığmadı diye arkasındaki küçükler de susmasın.
        if (size + long > CLASHES_AT_ONCE) continue;
        size += long;
        found.push(row as unknown as Kept);
      }
    return found;
  }

  /** İstenen sayfaların içerikleri, aramada kullanılan yazıları, bağlantıları ve işleriyle. */
  contents(ids: unknown): Contents {
    if (!Array.isArray(ids) || ids.length > PAGES_AT_ONCE) throw invalid("sayfa listesi uygun değil");
    const found: Contents = { pages: [], left: [], none: [] };
    let size = 0;
    for (const page of ids.map(named)) {
      const row = this.sql.run("SELECT content, text, rev FROM contents WHERE page = ?", page)[0] as { content: string; text: string; rev: number } | undefined;
      if (!row) {
        found.none.push(page);
        continue;
      }
      size += bytes(row.content) + bytes(row.text);
      // İlk sayfa ne kadar büyük olursa olsun gider; yoksa hiç gidemezdi.
      if (found.pages.length && size > CONTENTS_AT_ONCE) {
        found.left.push(page);
        continue;
      }
      const links = this.sql.run("SELECT target FROM links WHERE source = ? ORDER BY target", page).map(({ target }) => target as string);
      const tasks = this.sql.run("SELECT block, text, done FROM tasks WHERE page = ? ORDER BY block", page).map(({ block, text, done }): Task => ({ block: block as string, text: text as string, done: done !== 0 }));
      found.pages.push({ page, ...row, links, tasks });
    }
    return found;
  }

  /** Mac'teki alan yüklenirken temizlik yapılmaz: yarısı gelmiş yazının parçaları boşta sanılıp silinirdi. */
  fill(on: unknown) {
    if (on === true) this.sql.run("INSERT OR REPLACE INTO meta VALUES ('filling', ?)", String(this.now()));
    else this.sql.run("DELETE FROM meta WHERE key = 'filling'");
  }
  private get filling() {
    const since = Number(this.sql.run("SELECT value FROM meta WHERE key = 'filling'")[0]?.value ?? Number.NaN);
    return this.now() - since < LONGEST_FILL;
  }

  /** Verilen numaradan sonra değişen her şey. */
  changes(since: unknown): Changes {
    if (!Number.isSafeInteger(since)) throw invalid("sıra numarası uygun değil");
    const from = since as number;
    const { rev, device: born } = this.meta();
    // Sık sorulur; değişen yoksa tablolar hiç okunmaz.
    if (from === rev) return { from, rev, pages: [], settings: {}, comments: [], contents: [], erased: [], conflicts: [], born };
    return {
      from,
      rev,
      born,
      pages: this.records("pages", "rev > ?", from) as unknown as Page[],
      settings: Object.fromEntries(this.records("settings", "rev > ?", from).map(({ id, value }) => [id, value!])),
      comments: this.records("comments", "rev > ?", from) as never,
      contents: this.sql.run("SELECT page, rev, tab FROM contents WHERE rev > ?", from).map(({ page, rev, tab }) => [page as string, rev as number, tab as string]),
      erased: this.sql.run("SELECT kind, id FROM erased WHERE rev > ?", from).map(({ kind, id }) => [kind as string, id as string]),
      conflicts: [],
    };
  }

  private collect(from: number, rev: number, { pages, settings, comments, contents, erased }: Touched, conflicts: string[]): Changes {
    const one = (table: "pages" | "comments" | "settings", ids: Set<string>) => [...ids].flatMap((id) => this.records(table, "id = ?", id));
    return {
      from,
      rev,
      pages: one("pages", pages) as unknown as Page[],
      settings: Object.fromEntries(one("settings", settings).map(({ id, value }) => [id, value!])),
      comments: one("comments", comments) as never,
      contents: [...contents].flatMap((id) => this.sql.run("SELECT page, rev, tab FROM contents WHERE page = ?", id).map(({ page, rev, tab }): [string, number, string] => [page as string, rev as number, tab as string])),
      // Silineni, aynı istekte arkasından gelen geri getirmiş olabilir: silinip geri alınan kenar notu gibi.
      erased: erased.filter(([table, id]) => !this.sql.run(`SELECT 1 FROM ${table} WHERE ${table === "contents" ? "page" : "id"} = ?`, id).length),
      conflicts,
    };
  }

  /** Hiçbir sayfada, geçmişte ve çöpte kalmamış eşzamanlı içerikleri ve dosyaları siler; bütün yazıları okuduğu için günde bir kez. Yapıldıysa `true`. */
  clean(): boolean {
    const day = String(Math.floor(this.now() / LOOSE_AGE));
    if (this.filling || this.sql.run("SELECT value FROM meta WHERE key = 'cleaned'")[0]?.value === day) return false;
    // Eşzamanlı içerik yoksa sayfalar okunur, yazılar okunmaz.
    const loose = this.sql.run(
      `SELECT id FROM pages p WHERE kind = 'synced' AND changed_at < ?1
       AND NOT EXISTS (SELECT 1 FROM links l WHERE l.target = p.id AND l.source <> p.id)
       AND NOT EXISTS (SELECT 1 FROM contents c WHERE c.page <> p.id AND instr(c.content, p.id))
       AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.page <> p.id AND instr(v.content, p.id))`,
      this.now() - LOOSE_AGE,
    );
    if (loose.length) this.apply([{ op: "erase", table: "pages", ids: loose.map(({ id }) => id) }]);
    this.cleanFiles();
    this.sql.run("INSERT OR REPLACE INTO meta VALUES ('cleaned', ?)", day);
    return true;
  }
}

/**
 * Çakışmada geçmişe giren hâlin `device` alanında onu gören oturumlar yazar (sekmenin adı her açılışta değişir); öbür satırlarda defterin kimliği durur
 * ve hiçbir yerde okunmaz. Ezilen yazı yalnız ezene söylenir. Öbür cihazlar onu görmeden sayfayı kalıcı silerse
 * yazı da giderdi; silmeleri bir kez geri çevrilir ve yazı onlara da verilir.
 */
const CLASH = "clash ";
const clash = (viewers: string[]) => CLASH + JSON.stringify(viewers);

/** Yazanı kaydeder; yazan değişiyorsa öncekinin numarası `other`a geçer. `rev`in eski hâli okunur. */
const BY = "other = CASE WHEN tab = ? THEN other ELSE rev END, tab = ?";

export class Writer {
  private time = 0;
  readonly touched: Touched = { pages: new Set(), settings: new Set(), comments: new Set(), contents: new Set(), erased: [] };
  /** Başka yerde de değişmiş, eski hâli geçmişe konmuş sayfalar. */
  readonly conflicts = new Set<string>();
  /** Kalıcı silinen sayfalarda geçen dosyalar. */
  readonly freed = new Set<string>();
  /** Yazılanlarda geçen ama defterde olmayan dosyalar. */
  readonly lacking = new Set<string>();
  /** Çakışmada üstüne yazılan hâller. */
  readonly kept: Kept[] = [];
  /** Çoktan silinmiş olduğu için yazılmayanlar; gönderen silindiğini önceden duymuş olabilir, yine de söylenir. */
  readonly dropped: [string, string][] = [];
  /** Yazılan, gönderilenden başka mı? */
  adjusted = false;

  constructor(
    private readonly sql: Sql,
    private readonly device: string,
    public rev: number,
    private readonly now: () => number,
    /** Yazan sekme. Yoksa (geri yükleme gibi) çakışmaya bakılmaz. */
    private readonly tab = "",
    /** Yazanın oturumu; ezilen yazıyı kimin gördüğü bununla bilinir. */
    private readonly viewer = tab,
  ) {
    this.time = now();
  }

  write(op: unknown) {
    if (!isRecord(op)) throw invalid("işlem okunamadı");
    this.rev++;
    this.time = this.now();
    if (op.op === "put") return this.put(known(op.table), named(op.id), op.set, op.was, op.fresh === true);
    if (op.op === "content") return this.content(named(op.id), op);
    if (op.op === "keep") return void this.keep(named(op.id));
    if (op.op === "erase") {
      const table = known(op.table);
      if (!Array.isArray(op.ids)) throw invalid("silinecekler okunamadı");
      const live = Array.isArray(op.live) ? op.live : undefined;
      for (const id of op.ids) this.erase(table, named(id), live, Number.isSafeInteger(op.seen) ? (op.seen as number) : undefined);
      return;
    }
    throw invalid("böyle bir işlem yok");
  }

  /** Yazıda geçen dosya artık kullanılıyordur. */
  private mention(text: string) {
    for (const id of new Set(fileIdsIn(text))) {
      const file = this.sql.run("SELECT loose FROM files WHERE id = ?", id)[0];
      if (!file) this.lacking.add(id);
      else if (file.loose !== null) this.sql.run("UPDATE files SET loose = NULL WHERE id = ?", id);
    }
  }

  put(table: Table, id: string, given: unknown, was?: unknown, fresh = false) {
    if (!isRecord(given)) throw invalid("değerler okunamadı");
    const columns: Record<string, Kind> = COLUMNS[table];
    for (const name of Object.keys(given)) if (!Object.hasOwn(columns, name)) throw invalid(`${table} tablosunda böyle bir alan yok`);
    // Gönderenin yeni sandığı kayıt burada varsa (yanıtı kaybolmuş, arada başka yerde değişmiş olabilir) ikisi birleşir.
    // Web'de bunu, `was`ı olmayıp oluşturulma zamanı olan kayıt söyler: iki sekmenin birden devraldığı ya da geç ulaşan ilk kayıt, sonradan yazılanın üstüne sessizce binmesin.
    const isNew = fresh || (!!this.tab && was === undefined && "created_at" in given && (table === "pages" || table === "comments"));
    if (isNew && this.sql.run(`SELECT 1 FROM ${table} WHERE id = ?`, id).length) was = Object.fromEntries(Object.keys(given).map((name) => [name, null]));
    const set = isRecord(was) && (table === "pages" || table === "settings" || table === "comments") ? this.settle(table, id, given, was) : given;
    if (!set) return;
    const assigned = ["rev = ?", "changed_at = ?", "device = ?"];
    const values: Cell[] = [this.rev, this.time, this.device];
    if (table === "pages" || table === "comments") {
      assigned.push(BY);
      values.push(this.tab, this.tab);
    }
    let size = 0;
    for (const [name, value] of Object.entries(set)) {
      const cell = cellOf(columns[name]!, value);
      if (cell === undefined) throw invalid(`${name} değeri uygun değil`);
      if (isText(cell)) {
        size += bytes(cell);
        this.mention(cell);
      }
      assigned.push(`${name} = ?`);
      values.push(cell);
    }
    if (size > MAX_ROW) throw invalid("kayıt çok büyük");
    // Başka yerde kalıcı silinmiş sayfaya yazılan not kaybolmasın diye sekme sayfayı geri ister.
    if ((table === "comments" || table === "versions") && isText(set.page) && !this.sql.run("SELECT 1 FROM pages WHERE id = ?", set.page).length) throw new StoreError("missing", "sayfa bulunamadı", set.page);
    this.sql.run(`INSERT INTO ${table} (id) VALUES (?) ON CONFLICT (id) DO NOTHING`, id);
    this.sql.run(`UPDATE ${table} SET ${assigned.join(", ")} WHERE id = ?`, ...values, id);
    this.sql.run("DELETE FROM erased WHERE kind = ? AND id = ?", table, id);
    if (table !== "versions" && table !== "chats") this.touched[table].add(id);
    if (table !== "pages") return;
    if (set.parent != null) this.rejectLoop(id);
    if ("title" in set) this.index(id);
  }

  /** Gönderen, kaydın `was` hâlini görüyordu. Arada başka yerde değiştiyse ikisi birleşir; üstüne yazılan yazı geçmişe girer. */
  private settle(table: "pages" | "settings" | "comments", id: string, set: Record<string, unknown>, was: Record<string, unknown>): Record<string, unknown> | undefined {
    const columns: Record<string, Kind> = COLUMNS[table];
    const names = Object.keys(set).filter((name) => Object.hasOwn(was, name));
    if (!names.length) return set;
    const now = this.sql.run(`SELECT ${names.join(", ")} FROM ${table} WHERE id = ?`, id)[0];
    if (!now) {
      if (table !== "pages") return set;
      // Sayfa başka yerde kalıcı silinmiş. Yazı taşıyan değişiklik sayfayı geri ister, öbürleri düşer.
      if (["title", "props", "fields"].some((name) => name in set)) throw new StoreError("missing", "sayfa silinmiş", id);
      this.touched.erased.push(["pages", id]);
      this.dropped.push(["pages", id]);
      this.adjusted = true;
      return undefined;
    }
    const settled = { ...set };
    const lost: { title?: string; values: [string, string][] } = { values: [] };
    for (const name of names) {
      const here = valueOf(columns[name]!, now[name]!);
      const next = merge(was[name], here, set[name], (path, old) => {
        if (table === "comments" && name === "text") lost.values.push(["", old]);
        if (table !== "pages") return;
        if (name === "title") lost.title = old;
        else if (name === "props" && path[0]) lost.values.push([path[0], old]);
      });
      if (!same(next, set[name])) this.adjusted = true;
      settled[name] = next;
    }
    if (lost.title !== undefined || lost.values.length) this.keepLost(table === "comments" ? (this.sql.run("SELECT page FROM comments WHERE id = ?", id)[0]!.page as string) : id, lost);
    return settled;
  }

  /** Üstüne yazılan başlığı, satır değerlerini ya da kenar notunu sayfanın geçmişine koyar. */
  private keepLost(id: string, { title, values }: { title?: string; values: [string, string][] }) {
    const page = this.sql.run("SELECT p.title, p.edited_at, c.content, up.fields FROM pages p LEFT JOIN contents c ON c.page = p.id LEFT JOIN pages up ON up.id = p.parent WHERE p.id = ?", id)[0]!;
    const content = (page.content === null ? null : JSON.parse(page.content as string)) as { blocks?: unknown[] } | null;
    const fields = JSON.parse((page.fields as string | null) ?? "null") as unknown;
    const nameOf = (field: string) => (Array.isArray(fields) ? (fields as { id?: unknown; name?: unknown }[]).find((each) => each?.id === field)?.name : undefined);
    const lines = values.map(([field, old]) => ({ id: newId(), type: "text", content: [{ text: [nameOf(field), old].filter(isText).join(": ") }] }));
    const blocks = content === null ? [] : content.blocks;
    const kept = Array.isArray(blocks) ? { v: 1, ...content, blocks: [...lines, ...blocks] } : content;
    const version: Kept = { page: id, title: title ?? (page.title as string), content: JSON.stringify(kept), created_at: page.edited_at as number };
    this.addVersion(newId(), id, version.title, version.content, version.created_at);
    this.markClash(id);
    this.kept.push(version);
    this.conflicts.add(id);
  }

  /** Sayfa kendi alt sayfasının içine taşınamaz; yoksa ağaçtan kaybolur. */
  private rejectLoop(id: string) {
    const looped = this.sql.run(
      `WITH RECURSIVE up (id) AS (
         SELECT parent FROM pages WHERE id = ?1
         UNION SELECT p.parent FROM pages p JOIN up ON p.id = up.id
       ) SELECT 1 FROM up WHERE id = ?1`,
      id,
    );
    if (looped.length) throw invalid("sayfa kendi içine taşınamaz");
  }

  content(id: string, { content, text, links, tasks, base }: Record<string, unknown>) {
    if (content === undefined || !isText(text)) throw invalid("içerik okunamadı");
    if (!Array.isArray(links) || !links.every(isText)) throw invalid("bağlantılar okunamadı");
    if (!Array.isArray(tasks) || !tasks.every((task) => isRecord(task) && isText(task.block) && isText(task.text) && typeof task.done === "boolean")) throw invalid("işler okunamadı");
    if (tooDeep(content)) throw invalid("içerik çok derin");
    const next = JSON.stringify(content);
    if (bytes(next) + bytes(text) > MAX_ROW) throw invalid("sayfa çok büyük");
    if (!this.sql.run("SELECT 1 FROM pages WHERE id = ?", id).length) throw new StoreError("missing", "sayfa bulunamadı", id);
    const now = this.sql.run("SELECT content, rev, tab FROM contents WHERE page = ?", id)[0];
    const planted = (!now || now.content === next) && this.isPlanted(id);
    const elsewhere = this.tab && now && now.tab !== this.tab && Number(now.rev) > (Number.isSafeInteger(base) ? (base as number) : 0) && !same(JSON.parse(now.content as string), content);
    if (elsewhere) {
      // Bu sekmenin görmediği bir hâlin üstüne yazılıyor: süresine bakılmadan geçmişe girer.
      if (this.keep(id)) {
        this.markClash(id);
        this.conflicts.add(id);
        this.kept.push(this.sql.run("SELECT id AS page, title, content, edited_at AS created_at FROM pages JOIN contents ON page = id WHERE id = ?", id)[0] as unknown as Kept);
      }
    } else this.keep(id, next);
    this.sql.run(
      "INSERT INTO contents (page, content, text, rev, tab) VALUES (?, ?, ?, ?, ?) ON CONFLICT (page) DO UPDATE SET content = excluded.content, text = excluded.text, rev = excluded.rev, tab = excluded.tab",
      id, next, text, this.rev, this.tab,
    );
    this.sql.run("DELETE FROM erased WHERE kind = 'contents' AND id = ?", id);
    this.touched.contents.add(id);
    this.mention(next);
    // Rust hepsini silip yeniden yazar. Burada yalnız değişen yazılır: günlük satır sınırı en dar yerdir.
    const targets = new Set(links);
    for (const { target } of this.sql.run("SELECT target FROM links WHERE source = ?", id)) if (!targets.delete(target as string)) this.sql.run("DELETE FROM links WHERE source = ? AND target = ?", id, target!);
    for (const target of targets) this.sql.run("INSERT INTO links VALUES (?, ?)", id, target);
    const jobs = new Map((tasks as Task[]).map((task) => [task.block, task]));
    if (jobs.size < tasks.length) throw invalid("aynı iş iki kez geçiyor");
    for (const { block, text, done } of this.sql.run("SELECT block, text, done FROM tasks WHERE page = ?", id)) {
      const job = jobs.get(block as string);
      if (!job) this.sql.run("DELETE FROM tasks WHERE page = ? AND block = ?", id, block!);
      else if (job.text === text && Number(job.done) === done) jobs.delete(job.block);
    }
    for (const { block, text, done } of jobs.values())
      this.sql.run("INSERT INTO tasks VALUES (?, ?, ?, ?) ON CONFLICT (page, block) DO UPDATE SET text = excluded.text, done = excluded.done", id, block, text, Number(done));
    this.sql.run(`UPDATE pages SET edited_at = iif(?, edited_at, ?), changed_at = ?, rev = ?, device = ?, ${BY} WHERE id = ?`, Number(planted), this.time, this.time, this.rev, this.device, this.tab, this.tab, id);
    this.touched.pages.add(id);
    this.index(id);
  }

  /**
   * Yazısıyla gelen başlangıç örneği mi? Alanla ilk kez gelen ya da yeniden denenince aynısı gelen yazıyı kişi yazmamıştır,
   * düzenlenme anı değişmez. `mod.rs` içindeki `is_planted` ile aynı.
   */
  private isPlanted = (id: string) => this.sql.run("SELECT 1 FROM pages WHERE id = ? AND json_extract(style, '$.starter.id') = id AND json_extract(style, '$.starter.text') = 1", id).length > 0;

  /**
   * Yerine `next` gelecek içeriği geçmişe ekler. `next` yoksa son sürümün zamanına bakılmaz.
   * Eski hâl geçmişte duruyorsa `true` döner; boş sayfanın saklanacak bir hâli yoktur.
   */
  keep(id: string, next?: string): boolean {
    const old = this.sql.run("SELECT title, content, edited_at, text = '' AND length(content) < 200 AS wordless FROM contents JOIN pages ON id = page WHERE page = ?", id)[0];
    if (!old || (old.wordless && isBlank(JSON.parse(old.content as string)))) return false;
    if (old.content === next) return true;
    const last = this.sql.run("SELECT content, changed_at FROM versions WHERE page = ? ORDER BY changed_at DESC, rev DESC LIMIT 1", id)[0];
    if (last) {
      // Saat geri alınmışsa aradaki süre eksi çıkar; o zaman da saklanır.
      const past = this.time - Number(last.changed_at);
      if (last.content === old.content || (next !== undefined && past >= 0 && past < VERSION_GAP)) return true;
    }
    this.addVersion(newId(), id, old.title as string, old.content as string, old.edited_at as number);
    return true;
  }

  /** Sayfanın geçmişine en son giren, bu sekmenin ezdiği hâldir. */
  private markClash(page: string) {
    // Numara yenilenir: o hâl geçmişe daha önce girmiş olsa da Mac'e söylenir (`clashesIn`).
    if (this.tab) this.sql.run("UPDATE versions SET device = iif(substr(device, 1, 6) = ?3, device, ?2), rev = ?4 WHERE id = (SELECT id FROM versions WHERE page = ?1 ORDER BY changed_at DESC, rev DESC LIMIT 1)", page, clash([this.viewer]), CLASH, this.rev);
  }
  /** Bu oturumun görmediği ezilmiş hâller varsa onları söyler ve görülmüş sayar. Çok büyükse kalanı sonraki denemeye bırakır. */
  private tellClashes(page: string): boolean {
    let size = 0;
    for (const { id, title, content, created_at, device } of this.sql.run("SELECT id, title, content, created_at, device FROM versions WHERE page = ? AND substr(device, 1, 6) = ? ORDER BY changed_at, rev", page, CLASH)) {
      const viewers = JSON.parse((device as string).slice(CLASH.length)) as string[];
      if (viewers.includes(this.viewer)) continue;
      const more = bytes(content as string);
      if (size && size + more > CONTENTS_AT_ONCE) break;
      size += more;
      // Numara da yenilenir: yanıt kaybolursa `keptSince` yeniden söyler.
      this.sql.run("UPDATE versions SET device = ?, rev = ? WHERE id = ?", clash([...viewers, this.viewer]), this.rev, id!);
      this.kept.push({ page, title, content, created_at } as unknown as Kept);
    }
    return size > 0;
  }

  addVersion(id: string, page: string, title: string, content: string, time: number) {
    this.sql.run(
      "INSERT OR IGNORE INTO versions (id, page, title, content, created_at, rev, changed_at, device) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      id, page, title, content, time, this.rev, this.time, this.device,
    );
    this.sql.run("DELETE FROM versions WHERE page = ?1 AND id NOT IN (SELECT id FROM versions WHERE page = ?1 ORDER BY changed_at DESC, rev DESC LIMIT ?2)", page, VERSIONS_KEPT);
  }

  private index(id: string) {
    const { n, title, text } = this.sql.run("SELECT n, title, coalesce(text, '') AS text FROM pages LEFT JOIN contents ON page = id WHERE id = ?", id)[0]!;
    this.sql.run("INSERT OR REPLACE INTO search (rowid, title, body) VALUES (?, ?, ?)", n!, fold(title as string), fold(text as string));
  }

  /** `live`: silen sekmenin çöpte olmadığını bildiği sayfalar. `seen`: gönderenin gördüğü son numara. */
  erase(table: Table, id: string, live?: unknown[], seen?: number) {
    // Olmayanın izi de yazılmaz: uydurma kimlikler günlük satır hakkını yerdi.
    if (!this.sql.run(`SELECT 1 FROM ${table} WHERE id = ?`, id).length) return;
    const untold = seen !== undefined && table === "pages" && this.tellClashes(id);
    if (untold || (seen !== undefined && this.isUnseen(table, id, seen))) {
      // Yerinde kalır; silen, sayfayı içeriği ve notlarıyla geri alır.
      if (table !== "versions" && table !== "chats") this.touched[table].add(id);
      if (table === "pages") {
        // Görülmeyen yalnız bir nottur belki; sayfa da yeni sayılır ki silene her durumda, yanıt kaybolsa bile, geri gitsin.
        this.sql.run("UPDATE pages SET rev = ? WHERE id = ?", this.rev, id);
        this.touched.contents.add(id);
        for (const note of this.sql.run("SELECT id FROM comments WHERE page = ?", id)) this.touched.comments.add(note.id as string);
      }
      this.adjusted = true;
      return;
    }
    if (table === "pages") {
      const page = live && this.sql.run("SELECT trashed_at FROM pages WHERE id = ?", id)[0];
      if (page && page.trashed_at === null && !live.includes(id)) {
        // Çöpteyken silinmek istendi ama başka yerde geri getirilmiş; yerinde kalır.
        this.touched.pages.add(id);
        this.adjusted = true;
        return;
      }
      for (const file of usedFiles(this.sql, id)) this.freed.add(file);
      this.sql.run("DELETE FROM search WHERE rowid = (SELECT n FROM pages WHERE id = ?)", id);
      this.touched.pages.delete(id);
      this.touched.contents.delete(id);
      // Sayfayla birlikte gidenlerin de izi kalır: sayfa sonra başka yerden geri gelirse öbürleri neyin gelmediğini bilsin.
      const [notes, content] = [this.sql.run("SELECT id FROM comments WHERE page = ?", id), this.sql.run("SELECT 1 FROM contents WHERE page = ?", id)];
      for (const { id: note } of notes) this.erase("comments", note as string);
      if (content.length) this.bury("contents", id);
    }
    if (table === "comments" || table === "settings") this.touched[table].delete(id);
    this.sql.run(`DELETE FROM ${table} WHERE id = ?`, id);
    this.bury(table, id);
  }
  /**
   * Kaydı ya da sayfanın bir notunu, gönderenin görmediği bir anda başkası da yazmış mı? Gönderenin kendi yazdığı
   * sayılmaz: yanıtı yolda kalmış olabilir. Onun üstünü örttüğü başka yazı ise yine sayılır.
   */
  private isUnseen(table: Table, id: string, seen: number): boolean {
    if (table !== "pages" && table !== "comments") return false;
    const theirs = "(CASE WHEN tab = ? THEN other ELSE rev END) > ?";
    const has = (from: string, column: string) => this.sql.run(`SELECT 1 FROM ${from} WHERE ${column} = ? AND ${theirs} LIMIT 1`, id, this.tab, seen).length > 0;
    return has(table, "id") || (table === "pages" && has("comments", "page"));
  }
  private bury(kind: Table | "contents", id: string) {
    this.sql.run("INSERT OR REPLACE INTO erased VALUES (?, ?, ?, ?, ?)", kind, id, this.rev, this.time, this.device);
    this.touched.erased.push([kind, id]);
  }
}
