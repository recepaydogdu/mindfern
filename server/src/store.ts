import schema from "../../src-tauri/src/store/schema.sql";
import type { ErrorKind, Json, Snapshot, Task } from "../../src/store/types";

/*
 * Web sürümünün deposu. Davranışı `src-tauri/src/store/mod.rs` ile aynıdır; biri değişirse öbürü de değişir.
 * Cloudflare'e bağlı değildir: SQLite'ı dışarıdan alır, sınamalar Node'un SQLite'ıyla çalışır.
 */
export type Cell = string | number | null;
export interface Sql {
  /** Çalıştırır ve bütün satırları verir. */
  run(sql: string, ...values: Cell[]): Record<string, Cell>[];
  /** Ya bütünüyle yazılır ya da hiç. */
  whole<T>(work: () => T): T;
}

export class StoreError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
  ) {
    super(message);
  }
}
const invalid = (message: string) => new StoreError("invalid", message);

/** Yeni bir sürüm gerektiğinde sona eklenir; eski satırlar değişmez. */
const MIGRATIONS = [schema];
const VERSION_GAP = 10 * 60 * 1000;
const VERSIONS_KEPT = 40;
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
type Table = keyof typeof COLUMNS;

/** Aramada fark sayılmayan harfleri eşitler: İ, I ve ı → i; ş → s; ğ → g; é → e. Rust'taki `fold` ile aynıdır. */
export const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/Σ/g, "σ").toLowerCase().replace(/ı/g, "i");

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const bytes = (text: string) => new TextEncoder().encode(text).length;

function known(table: unknown): Table {
  if (!isText(table) || !Object.hasOwn(COLUMNS, table)) throw invalid("böyle bir tablo yok");
  return table as Table;
}
function named(id: unknown): string {
  if (!isText(id) || !id || id.length > 200) throw invalid("kimlik uygun değil");
  return id;
}
function cellOf(kind: Kind, value: unknown): Cell | undefined {
  if (kind === "json") return value === null ? null : value === undefined ? undefined : JSON.stringify(value);
  if (value === null) return kind === "text?" || kind === "time?" ? null : undefined;
  if (kind === "text" || kind === "text?") return isText(value) ? value : undefined;
  if (kind === "flag") return typeof value === "boolean" ? Number(value) : undefined;
  return Number.isSafeInteger(value) ? (value as number) : undefined;
}

export class Store {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {
    this.migrate();
  }

  private migrate() {
    const made = this.sql.run("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'meta'").length > 0;
    const version = made ? Number(this.sql.run("SELECT value FROM meta WHERE key = 'schema'")[0]?.value ?? 0) : 0;
    if (version > MIGRATIONS.length) throw new StoreError("tooNew", `veri sürümü ${version}`);
    if (version === MIGRATIONS.length) return;
    this.sql.whole(() => {
      for (const sql of MIGRATIONS.slice(version)) this.sql.run(sql);
      this.sql.run("INSERT OR REPLACE INTO meta VALUES ('schema', ?)", String(MIGRATIONS.length));
    });
  }

  snapshot(): Snapshot {
    const settings = Object.fromEntries(this.sql.run("SELECT id, value FROM settings").map(({ id, value }) => [id, JSON.parse(value as string) as Json]));
    const columns = Object.entries(COLUMNS.pages);
    const pages = this.sql.run(`SELECT id, ${columns.map(([name]) => name).join(", ")} FROM pages ORDER BY position, id`).map((row) => ({
      id: row.id,
      ...Object.fromEntries(
        columns.map(([name, kind]) => {
          const value = row[name]!;
          return [name, value === null ? null : kind === "json" ? JSON.parse(value as string) : kind === "flag" ? value !== 0 : value];
        }),
      ),
    }));
    return { pages, settings } as unknown as Snapshot;
  }

  content(page: unknown): Json {
    const row = this.sql.run("SELECT content FROM contents WHERE page = ?", named(page))[0];
    return row ? (JSON.parse(row.content as string) as Json) : null;
  }

  /** Bütün işlemleri tek seferde yazar. Biri bile olmazsa hiçbiri yazılmaz. */
  apply(ops: unknown) {
    if (!Array.isArray(ops)) throw invalid("işlem listesi bekleniyor");
    this.sql.whole(() => {
      const meta = Object.fromEntries(this.sql.run("SELECT key, value FROM meta").map(({ key, value }) => [key, value]));
      const writer = new Writer(this.sql, String(meta.device), Number(meta.rev), this.now);
      for (const op of ops) writer.write(op);
      this.sql.run("UPDATE meta SET value = ? WHERE key = 'rev'", String(writer.rev));
    });
  }
}

class Writer {
  private time = 0;

  constructor(
    private readonly sql: Sql,
    private readonly device: string,
    public rev: number,
    private readonly now: () => number,
  ) {}

  write(op: unknown) {
    if (!isRecord(op)) throw invalid("işlem okunamadı");
    this.rev++;
    this.time = this.now();
    if (op.op === "put") return this.put(known(op.table), named(op.id), op.set);
    if (op.op === "content") return this.content(named(op.id), op);
    if (op.op === "keep") return this.keep(named(op.id));
    if (op.op === "erase") {
      const table = known(op.table);
      if (!Array.isArray(op.ids)) throw invalid("silinecekler okunamadı");
      for (const id of op.ids) this.erase(table, named(id));
      return;
    }
    throw invalid("böyle bir işlem yok");
  }

  private put(table: Table, id: string, set: unknown) {
    if (!isRecord(set)) throw invalid("değerler okunamadı");
    const columns: Record<string, Kind> = COLUMNS[table];
    const assigned = ["rev = ?", "changed_at = ?", "device = ?"];
    const values: Cell[] = [this.rev, this.time, this.device];
    let size = 0;
    for (const [name, value] of Object.entries(set)) {
      if (!Object.hasOwn(columns, name)) throw invalid(`${table} tablosunda böyle bir alan yok`);
      const cell = cellOf(columns[name]!, value);
      if (cell === undefined) throw invalid(`${name} değeri uygun değil`);
      if (isText(cell)) size += bytes(cell);
      assigned.push(`${name} = ?`);
      values.push(cell);
    }
    if (size > MAX_ROW) throw invalid("kayıt çok büyük");
    this.sql.run(`INSERT INTO ${table} (id) VALUES (?) ON CONFLICT (id) DO NOTHING`, id);
    this.sql.run(`UPDATE ${table} SET ${assigned.join(", ")} WHERE id = ?`, ...values, id);
    this.sql.run("DELETE FROM erased WHERE kind = ? AND id = ?", table, id);
    if (table !== "pages") return;
    if (set.parent != null) this.rejectLoop(id);
    if ("title" in set) this.index(id);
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

  private content(id: string, { content, text, links, tasks }: Record<string, unknown>) {
    if (content === undefined || !isText(text)) throw invalid("içerik okunamadı");
    if (!Array.isArray(links) || !links.every(isText)) throw invalid("bağlantılar okunamadı");
    if (!Array.isArray(tasks) || !tasks.every((task) => isRecord(task) && isText(task.block) && isText(task.text) && typeof task.done === "boolean")) throw invalid("işler okunamadı");
    const next = JSON.stringify(content);
    if (bytes(next) + bytes(text) > MAX_ROW) throw invalid("sayfa çok büyük");
    if (!this.sql.run("SELECT 1 FROM pages WHERE id = ?", id).length) throw new StoreError("missing", "sayfa bulunamadı");
    this.keep(id, next);
    this.sql.run("INSERT INTO contents VALUES (?, ?, ?) ON CONFLICT (page) DO UPDATE SET content = excluded.content, text = excluded.text", id, next, text);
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
    this.sql.run("UPDATE pages SET edited_at = ?1, changed_at = ?1, rev = ?2, device = ?3 WHERE id = ?4", this.time, this.rev, this.device, id);
    this.index(id);
  }

  /** Yerine `next` gelecek içeriği geçmişe ekler. `next` yoksa son sürümün zamanına bakılmaz. */
  private keep(id: string, next?: string) {
    const old = this.sql.run("SELECT title, content, edited_at, text = '' AND length(content) < 200 AS blank FROM contents JOIN pages ON id = page WHERE page = ?", id)[0];
    // Yeni açılmış boş sayfanın saklanacak bir hâli yok.
    if (!old || old.blank || old.content === next) return;
    const last = this.sql.run("SELECT content, changed_at FROM versions WHERE page = ? ORDER BY changed_at DESC, rev DESC LIMIT 1", id)[0];
    if (last) {
      // Saat geri alınmışsa aradaki süre eksi çıkar; o zaman da saklanır.
      const past = this.time - Number(last.changed_at);
      if (last.content === old.content || (next !== undefined && past >= 0 && past < VERSION_GAP)) return;
    }
    this.sql.run(
      "INSERT INTO versions (id, page, title, content, created_at, rev, changed_at, device) VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?)",
      id, old.title!, old.content!, old.edited_at!, this.rev, this.time, this.device,
    );
    this.sql.run("DELETE FROM versions WHERE page = ?1 AND id NOT IN (SELECT id FROM versions WHERE page = ?1 ORDER BY changed_at DESC, rev DESC LIMIT ?2)", id, VERSIONS_KEPT);
  }

  private index(id: string) {
    const { n, title, text } = this.sql.run("SELECT n, title, coalesce(text, '') AS text FROM pages LEFT JOIN contents ON page = id WHERE id = ?", id)[0]!;
    this.sql.run("INSERT OR REPLACE INTO search (rowid, title, body) VALUES (?, ?, ?)", n!, fold(title as string), fold(text as string));
  }

  private erase(table: Table, id: string) {
    if (table === "pages") this.sql.run("DELETE FROM search WHERE rowid = (SELECT n FROM pages WHERE id = ?)", id);
    this.sql.run(`DELETE FROM ${table} WHERE id = ?`, id);
    this.sql.run("INSERT OR REPLACE INTO erased VALUES (?, ?, ?, ?, ?)", table, id, this.rev, this.time, this.device);
  }
}
