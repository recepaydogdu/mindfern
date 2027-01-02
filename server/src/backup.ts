import { same } from "../../src/store/merge";
import type { Json } from "../../src/store/types";
import { stepsOf } from "../../src/store/sync";
import { invalid, isRecord, isText, type Sql, StoreError, tooDeep } from "./sql";
import type { Row, Store, Table } from "./store";

/* Yedek alma ve geri yükleme; `src-tauri/src/store/backup.rs` ile aynı biçim. Dosyaların yalnız listesi buradadır; kendilerini tarayıcı zip'e koyar ve geri yüklerken önce onları gönderir. */

const FORMAT = 1;
/** Bir istekte geri yüklenen en çok kayıt. Tarayıcı büyük yedeği böler (`src/store/backup-parts.ts`). */
export const MOST_RECORDS = 20_000;
/** Yedeğin bir parçası bundan sonra biter; nesnenin 128 MB belleği var. */
const PART = 4_000_000;
/** Büyüyebilen listeler, yedekte verildikleri sırayla. */
const LISTS = ["pages", "contents", "comments", "versions", "chats"] as const;
/** Alanın defterinde olmayıp yedeğe girenler; hesapta dururlar. Adı verilmemiş alanda `about` yoktur. */
export interface About {
  about?: { name: string; icon: Json };
  shared: Record<string, Json> | null;
}
/** Türlerden önce görünüm ve kenar çubuğu yalnız burada, ortak ayarlardaydı. Alandaki kopyaları eskimiş olabilir; yedeğe ekranda geçerli olanlar yazılır. */
const SHARED_LOOK = ["look", "sidebarHidden"];
/** Geri yüklenen bir kaydın ortalama yazdığı satır (ölçüldü). */
export const ROWS_PER_RECORD = 6;

/**
 * Bütün notlar, uygulamanın yedek dosyasındaki biçimde. Büyükse parça parça verilir: yanıtta `next` varsa kalanı
 * `after` ile istenir, listeler uç uca eklenir. Ayarlar ve dosya listesi ilk parçadadır. `wanted`da olmayan liste boş kalır.
 */
export function collectPart(store: Store, after?: unknown, now = Date.now(), wanted: readonly (typeof LISTS)[number][] = LISTS, about?: About) {
  const { sql } = store;
  const [, from, last] = after == null ? [] : (/^(\w+) (.*)$/s.exec(String(after)) ?? []);
  if (after != null && !LISTS.includes(from as (typeof LISTS)[number])) throw invalid("yedeğin sırası okunamadı");
  const found: Record<(typeof LISTS)[number], Record<string, unknown>[]> = { pages: [], contents: [], comments: [], versions: [], chats: [] };
  let size = 0;
  let next: string | undefined;
  for (const name of LISTS.slice(from ? LISTS.indexOf(from as (typeof LISTS)[number]) : 0)) {
    if (!wanted.includes(name)) continue;
    const key = name === "contents" ? "page" : "id";
    const start = name === from ? last! : "";
    const ids: string[] = [];
    // Uzun yazıların hepsi belleğe alınmasın diye önce boylarına bakılır.
    for (const row of sql.each(`SELECT ${key} AS id, ${WEIGHT[name]} AS size FROM ${name} WHERE ${key} > ? ORDER BY ${key}`, start)) {
      if (size >= PART) {
        next = `${name} ${ids.at(-1) ?? start}`;
        break;
      }
      ids.push(row.id as string);
      size += Number(row.size) + 200;
    }
    if (ids.length) {
      const among = `${key} > ?1 AND ${key} <= ?2`;
      if (name !== "contents") found[name] = store.records(name, among, start, ids.at(-1)!);
      else
        found.contents = sql.run(`SELECT page, content, text FROM contents WHERE ${among} ORDER BY page`, start, ids.at(-1)!).map(({ page, content, text }) => ({
          page,
          content: JSON.parse(content as string) as Json,
          text,
          links: sql.run("SELECT target FROM links WHERE source = ? ORDER BY target", page!).map(({ target }) => target),
          tasks: sql.run("SELECT block, text, done FROM tasks WHERE page = ? ORDER BY block", page!).map(({ block, text, done }) => ({ block, text, done: done !== 0 })),
        }));
    }
    if (next) break;
  }
  return {
    app: "mindfern",
    v: FORMAT,
    created_at: now,
    ...(!from && about?.about && { space: about.about }),
    ...found,
    settings: from ? {} : { ...Object.fromEntries(store.records("settings").map(({ id, value }) => [id, value])), ...Object.fromEntries(Object.entries(about?.shared ?? {}).filter(([id]) => SHARED_LOOK.includes(id))) },
    files: from ? [] : sql.run("SELECT id, name, mime, size FROM files ORDER BY id"),
    ...(next && { next }),
  };
}
/** Parça istemeyen, güncellemeden önce açılmış sekmeye verilen en çok parça; fazlası nesnenin belleğine sığmaz. */
const MOST_WHOLE = 3;
/** Bütün yedek tek yanıtta. Sığmıyorsa eksik verilmez. */
export function collectWhole(store: Store, about?: About) {
  const { next, ...whole } = collectPart(store, undefined, undefined, undefined, about);
  let parts = 1;
  for (let after = next; after; parts++) {
    if (parts >= MOST_WHOLE) throw new StoreError("other", "yedek tek parçaya sığmıyor; sayfayı yenile");
    const part = collectPart(store, after);
    for (const name of LISTS) for (const each of part[name]) whole[name].push(each);
    after = part.next;
  }
  return whole;
}
const WEIGHT = { pages: ["title", "props", "fields", "views", "style"].map((name) => `coalesce(length(${name}), 0)`).join(" + "), contents: "length(content) + length(text)", comments: "length(text)", versions: "length(content)", chats: "length(messages)" } as const;

/** Alanın kendi türü, görünümü ve kenar çubuğu (`src/spaces/own.ts`); `backup.rs` ile aynı. */
const OWN_LOOK: ReadonlySet<string> = new Set(["spaceKind", "spaceLook", "spaceSidebar"]);
/** Kişinin yazdığı, eklediği ya da değiştirdiği bir şey; `backup.rs` ile aynı. Dokunulmamış başlangıç örneğinin düzenlenme anı oluşturulduğu andır (`isPlanted`, `store.ts`). */
const USED = "SELECT 1 WHERE EXISTS (SELECT 1 FROM pages WHERE json_extract(style, '$.sample') IS NOT 1 AND (json_extract(style, '$.starter.id') IS NOT id OR edited_at <> created_at OR trashed_at IS NOT NULL)) OR EXISTS (SELECT 1 FROM comments) OR EXISTS (SELECT 1 FROM chats)";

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

/**
 * Yedekte olup bu alanın ayarlarına yazılamayanlar; sekme koyar (`src/spaces/spaces.ts`, `takeBack`). Alanın kendi görünümü ya da
 * türü varsa ortak olan zaten görünmezdi. `backup.rs` ile aynıdır.
 */
function brought(sql: Sql, backup: Record<string, unknown>, settings: Record<string, unknown>): Record<string, unknown> | undefined {
  const now = (id: string) => JSON.parse((sql.run("SELECT value FROM settings WHERE id = ?", id)[0]?.value as string | undefined) ?? "null") as unknown;
  const found: Record<string, unknown> = {};
  const { space } = backup;
  if (isRecord(space)) for (const key of ["name", "icon"]) if (key in space) found[key] = space[key];
  const kind = settings.spaceKind;
  // "Boş" türünün kendi rengi yoktur, menüsü vardır.
  const plain = kind === undefined || (isRecord(kind) && kind.kind === "blank");
  const own = now("spaceLook");
  if ("look" in settings && plain && !(isRecord(own) && Object.keys(own).length)) found.look = settings.look;
  if ("sidebarHidden" in settings && kind === undefined && !Array.isArray(now("spaceSidebar"))) found.sidebarHidden = settings.sidebarHidden;
  return Object.keys(found).length ? found : undefined;
}

/** Yedekteki kayıt sayısı; okunamayanı `restore` reddeder. */
export function recordsOf(backup: unknown): number {
  if (!isRecord(backup)) return 0;
  const size = (value: unknown) => (Array.isArray(value) ? value.length : isRecord(value) ? Object.keys(value).length : 0);
  const written = Array.isArray(backup.contents) ? backup.contents.map((content) => ({ ...(isRecord(content) && content), op: "content" })) : [];
  return ["pages", "comments", "versions", "chats", "files", "settings"].reduce((sum, name) => sum + size(backup[name]), 0) + stepsOf(written);
}

/**
 * Yedekteki eksikleri geri getirir; var olan hiçbir şeyi ezmez. `more`: tek isteğe sığmayan bir sayfanın kalan notları ve
 * sürümleri; sayfa önceki parçayla geldiği için burada olması olağandır.
 */
export function restore(store: Store, backup: unknown): { pages: number; kept: number; missing_files: number; space?: Record<string, unknown> } {
  if (!isRecord(backup) || backup.app !== "mindfern" || !Number.isInteger(backup.v)) throw notABackup();
  if ((backup.v as number) > FORMAT) throw new StoreError("tooNew", "yedek daha yeni bir sürümle alınmış");
  const [pages, written, comments, versions, chats, files] = [list(backup, "pages", true), list(backup, "contents", true), ...["comments", "versions", "chats", "files"].map((name) => list(backup, name))] as [Row[], Row[], Row[], Row[], Row[], Row[]];
  const settings = backup.settings ?? {};
  if (!isRecord(settings)) throw notABackup();
  if (recordsOf(backup) > MOST_RECORDS) throw new StoreError("full", "yedek çok büyük");
  const { sql } = store;
  const done: ReturnType<typeof restore> = { pages: 0, kept: 0, missing_files: files.filter((file) => !store.file(textOf(file, "id"))).length };
  store.writing((write) => {
    write.rev++;
    // Kullanılan alan yedek açılınca birden renk ya da düzen değiştirmesin. Boş ya da yalnız dokunulmamış örnekleri olan alan ise
    // yedektekini alır, yeni seçilmiş olanın yerine de. Ayarlar hep ilk parçadadır.
    const used = sql.run(USED).length > 0;
    const keepsHome = used && exists(sql, "settings", "spaceKind");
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
      for (const record of records) {
        const [id, page] = [textOf(record, "id"), textOf(record, "page")];
        if (fresh.has(page) || (backup.more === true && exists(sql, "pages", page) && !exists(sql, table, id))) write.put(table, id, without(record, ["id"]));
      }
    for (const record of chats) if (!exists(sql, "chats", textOf(record, "id"))) write.put("chats", record.id, without(record, ["id"]));
    for (const [id, saved] of Object.entries(settings)) {
      const own = OWN_LOOK.has(id);
      if ((used && own) || (keepsHome && id === "homeHidden")) continue;
      const value = harmless(id, saved);
      if (value !== undefined && (own || !exists(sql, "settings", id))) write.put("settings", id, { value });
    }
    const space = used ? undefined : brought(sql, backup, settings);
    if (space) done.space = space;
  });
  return done;
}
