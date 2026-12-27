import { same } from "../../src/store/merge";
import type { Json } from "../../src/store/types";
import { stepsOf } from "../../src/store/sync";
import { invalid, isRecord, isText, type Sql, StoreError, tooDeep } from "./sql";
import type { Row, Store, Table } from "./store";

/* Yedek alma ve geri yükleme; `src-tauri/src/store/backup.rs` ile aynı biçim. Dosyaların yalnız listesi buradadır; kendilerini tarayıcı zip'e koyar ve geri yüklerken önce onları gönderir. */

const FORMAT = 1;
/** Yedekteki en çok kayıt. */
export const MOST_RECORDS = 20_000;
/** Geri yüklenen bir kaydın ortalama yazdığı satır (ölçüldü). */
export const ROWS_PER_RECORD = 6;

/** Bütün notlar, uygulamanın yedek dosyasındaki biçimde. */
export function collect(store: Store, now = Date.now()) {
  const { sql } = store;
  const group = (rows: Record<string, unknown>[], key: string) => {
    const found = new Map<unknown, Record<string, unknown>[]>();
    for (const row of rows) found.get(row[key])?.push(row) ?? found.set(row[key], [row]);
    return found;
  };
  const links = group(sql.run("SELECT source, target FROM links"), "source");
  const tasks = group(sql.run("SELECT page, block, text, done FROM tasks"), "page");
  const all = (table: Table) => store.records(table);
  return {
    app: "mindfern",
    v: FORMAT,
    created_at: now,
    pages: all("pages"),
    contents: sql.run("SELECT page, content, text FROM contents").map(({ page, content, text }) => ({
      page,
      content: JSON.parse(content as string) as Json,
      text,
      links: (links.get(page) ?? []).map(({ target }) => target),
      tasks: (tasks.get(page) ?? []).map(({ block, text, done }) => ({ block, text, done: done !== 0 })),
    })),
    comments: all("comments"),
    versions: all("versions"),
    chats: all("chats"),
    settings: Object.fromEntries(all("settings").map(({ id, value }) => [id, value])),
    files: sql.run("SELECT id, name, mime, size FROM files ORDER BY id"),
  };
}

const notABackup = () => invalid("dosya bir Mindfern yedeği değil");
const only = (record: Row, keys: string[]) => Object.fromEntries(keys.flatMap((key) => (key in record ? [[key, record[key]]] : [])));
const without = (record: Row, keys: string[]) => Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
const exists = (sql: Sql, table: Table, id: string) => sql.run(`SELECT 1 FROM ${table} WHERE id = ?`, id).length > 0;

function list(backup: Record<string, unknown>, name: string, needed = false): Row[] {
  const value = backup[name] ?? (needed ? undefined : []);
  if (!Array.isArray(value) || !value.every(isRecord)) throw notABackup();
  return value as Row[];
}
function textOf(record: Row, key: string): string {
  const value = record[key];
  if (!isText(value)) throw notABackup();
  return value;
}

/** Yedek başkasından gelmiş olabilir: bağlı uygulamaların izinleri alınmaz, eklentiler kapalı ve "her seferinde sor" olarak, asistanın kendiliğinden yaptığı işler kapalı gelir. `backup.rs` ile aynıdır. */
function harmless(id: string, value: unknown): unknown {
  if (id === "access") return undefined;
  if (id === "routines") return Array.isArray(value) ? value.filter(isRecord).map((one) => ({ ...one, on: false })) : undefined;
  if (id === "brain") return isRecord(value) ? { ...value, on: false } : undefined;
  if (id !== "plugs") return value;
  if (!isRecord(value) || !Array.isArray(value.servers)) return undefined;
  return { ...value, servers: value.servers.filter(isRecord).map((server) => ({ ...server, on: false, ask: "always" })) };
}

/** Yedekteki kayıt sayısı; okunamayanı `restore` reddeder. */
export function recordsOf(backup: unknown): number {
  if (!isRecord(backup)) return 0;
  const size = (value: unknown) => (Array.isArray(value) ? value.length : isRecord(value) ? Object.keys(value).length : 0);
  const written = Array.isArray(backup.contents) ? backup.contents.map((content) => ({ ...(isRecord(content) && content), op: "content" })) : [];
  return ["pages", "comments", "versions", "chats", "files", "settings"].reduce((sum, name) => sum + size(backup[name]), 0) + stepsOf(written);
}

/** Yedekteki eksikleri geri getirir; var olan hiçbir şeyi ezmez. */
export function restore(store: Store, backup: unknown): { pages: number; kept: number; missing_files: number } {
  if (!isRecord(backup) || backup.app !== "mindfern" || !Number.isInteger(backup.v)) throw notABackup();
  if ((backup.v as number) > FORMAT) throw new StoreError("tooNew", "yedek daha yeni bir sürümle alınmış");
  const [pages, written, comments, versions, chats, files] = [list(backup, "pages", true), list(backup, "contents", true), ...["comments", "versions", "chats", "files"].map((name) => list(backup, name))] as [Row[], Row[], Row[], Row[], Row[], Row[]];
  const settings = backup.settings ?? {};
  if (!isRecord(settings)) throw notABackup();
  if (recordsOf(backup) > MOST_RECORDS) throw new StoreError("full", "yedek çok büyük");
  const { sql } = store;
  const done = { pages: 0, kept: 0, missing_files: files.filter((file) => !store.file(textOf(file, "id"))).length };
  store.writing((write) => {
    write.rev++;
    const contents = new Map(written.map((content) => [textOf(content, "page"), content]));
    const fresh = new Set<string>();
    const homes: Row[] = [];
    for (const page of pages) {
      const id = textOf(page, "id");
      const live = page.trashed_at == null;
      const visible = page.kind !== "synced";
      const content = contents.get(id);
      const now = sql.run("SELECT trashed_at IS NULL AS live, content FROM pages LEFT JOIN contents ON page = id WHERE id = ?", id)[0];
      if (!now) {
        write.put("pages", id, without(page, ["id", "parent"]));
        if (content) write.content(id, content);
        // İçerik yazılınca düzenlenme zamanı bugün olur; eskisine döner.
        write.put("pages", id, only(page, ["edited_at"]));
        homes.push(page);
        fresh.add(id);
        done.pages += Number(visible);
        continue;
      }
      if (live && !now.live) {
        write.put("pages", id, only(page, ["trashed_at", "position"]));
        homes.push(page);
        done.pages += Number(visible);
      }
      if (content && !(now.content !== null && same(JSON.parse(now.content as string), content.content))) {
        if (tooDeep(content.content)) throw invalid("içerik çok derin");
        const time = typeof page.edited_at === "number" ? page.edited_at : 0;
        // Aynı yedek ikinci kez yüklenince geçmişte ikinci bir kopya oluşmaz.
        write.addVersion(`backup-${id}-${time}`, id, isText(page.title) ? page.title : "", JSON.stringify(content.content), time);
        done.kept += Number(visible && !!now.live);
      }
    }
    for (const page of homes) {
      // Üst sayfası bugün onun altına taşınmışsa en üst düzeye konur.
      try {
        write.put("pages", page.id, only(page, ["parent"]));
      } catch {
        write.put("pages", page.id, { parent: null });
      }
    }
    for (const [table, records] of [["comments", comments], ["versions", versions]] as const)
      for (const record of records) if (fresh.has(textOf(record, "page"))) write.put(table, textOf(record, "id"), without(record, ["id"]));
    for (const record of chats) if (!exists(sql, "chats", textOf(record, "id"))) write.put("chats", record.id, without(record, ["id"]));
    for (const [id, saved] of Object.entries(settings)) {
      const value = harmless(id, saved);
      if (value !== undefined && !exists(sql, "settings", id)) write.put("settings", id, { value });
    }
  });
  return done;
}
