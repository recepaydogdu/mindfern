import { linesFrom, linesOf, shorten } from "../../src/store/lines";
import { type Hit, type Mention, type Narrow, type OpenTask, type RecentNote, type What, WHATS } from "../../src/store/types";
import { type Cell, fold, isRecord, type Sql } from "./sql";

/* Sayfalarda arama ve sayfalar arası bağlantılar. `src-tauri/src/store/search.rs` ile aynıdır. */

const MOST = 40;
const MOST_MENTIONS = 20;
const MOST_TASKS = 1000;
/** Bundan uzun sayfada yapılacaklar sayfadaki sırasıyla dizilmez. */
const LONG_PAGE = 200_000;
/** Durable Object bir sorguda en çok 100 değer alır; her sözcük en çok iki yer tutar. */
const MOST_WORDS = 40;

const NOT_SAMPLE = "coalesce(json_extract(host.style, '$.sample'), 0) = 0";
/** Eşzamanlı içerik kendi başına açılmaz; onu gösteren sayfalar bulunur. */
const HOST = `LEFT JOIN links h ON p.kind = 'synced' AND h.target = p.id
  JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN h.source ELSE p.id END`;

/** İçerikte bu türden bir blok var mı? Yazının içindeki tırnaklar kaçışlı saklandığı için karışmaz. */
const block = (type: string) => `instr(k.content, '"type":"${type}"') > 0`;
/** Sayfanın kendisinde ya da gösterdiği eşzamanlı içerikte. */
const holds = (type: string) => `host.kind = 'page' AND (
  EXISTS (SELECT 1 FROM contents k WHERE k.page = host.id AND ${block(type)})
  OR EXISTS (SELECT 1 FROM links m JOIN pages q ON q.id = m.target AND q.kind = 'synced'
    JOIN contents k ON k.page = q.id WHERE m.source = host.id AND ${block(type)}))`;
const KINDS: Record<What, string> = {
  page: "host.kind = 'page'",
  table: `(host.kind = 'database' OR ${holds("table")})`,
  cards: `host.kind = 'database' AND instr(host.views, '"type":"board"') > 0`,
  board: "host.kind = 'board'",
  sheet: "host.kind = 'sheet'",
  ink: `(host.kind = 'ink' OR ${holds("ink")})`,
  voice: holds("audio"),
};
/** Yalnız içeriğe bakınca bilinen türler. */
const HELD = { table: "table", ink: "ink", voice: "audio" } satisfies Partial<Record<What, string>>;

const SPACE = /\p{White_Space}+/u;
const trim = (text: string) => text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
const quoted = (word: string) => `"${word.replaceAll('"', '""')}"`;
const letters = (text: string) => [...text];

/** `word`, satırda bütün bir sözcük olarak nerede geçiyor? */
function wholeWord(line: string, word: string): number | undefined {
  const letter = /[\p{Alphabetic}\p{N}]/u;
  for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + word.length)) {
    const before = letters(line.slice(Math.max(0, at - 2), at)).at(-1) ?? "";
    const after = letters(line.slice(at + word.length, at + word.length + 2))[0] ?? "";
    if (!letter.test(before) && !letter.test(after)) return at;
  }
}

/** Bu sayfaya bağlantı veren sayfalar, yeni düzenlenen başta. */
export const linksTo = (sql: Sql, id: string): string[] =>
  sql
    .run(
      `SELECT host.id FROM links l JOIN pages p ON p.id = l.source ${HOST}
       WHERE l.target = ?1 AND host.id <> ?1 AND host.trashed_at IS NULL AND host.kind <> 'synced'
       GROUP BY host.id ORDER BY host.edited_at DESC, host.id`,
      id,
    )
    .map((row) => row.id as string);

/** Bu sayfanın adı geçen ama ona bağlanmamış sayfalar. */
export function mentionsOf(sql: Sql, id: string): Mention[] {
  const word = fold(trim((sql.run("SELECT title FROM pages WHERE id = ?", id)[0]?.title as string | undefined) ?? ""));
  // Çok kısa ad her yerde geçer; dizin de üç harften kısasını bilmez.
  if (letters(word).length < 3) return [];
  const seen = new Set(linksTo(sql, id));
  const found: Mention[] = [];
  const rows = sql.run(
    `SELECT host.id AS host, p.kind <> 'synced' AS own, s.body, c.text FROM search s
     JOIN pages p ON p.n = s.rowid JOIN contents c ON c.page = p.id ${HOST}
     WHERE search MATCH ?1 AND host.id <> ?2 AND host.trashed_at IS NULL
       AND host.kind <> 'synced' AND host.template = 0 AND ${NOT_SAMPLE}
     ORDER BY host.edited_at DESC, host.id`,
    `body : ${quoted(word)}`,
    id,
  );
  for (const { host, own, body, text } of rows) {
    if (seen.has(host as string)) continue;
    const lines = linesOf(body as string);
    const at = lines.findIndex((line) => wholeWord(line, word) !== undefined);
    if (at < 0) continue;
    seen.add(host as string);
    const start = letters(lines[at]!.slice(0, wholeWord(lines[at]!, word))).length;
    found.push({ id: host as string, line: shorten(linesOf(text as string)[at] ?? "", start), own: own !== 0 });
    if (found.length === MOST_MENTIONS) break;
  }
  return found;
}

/** İşaretlenmemiş yapılacaklar, yeni düzenlenen sayfanınkiler başta. */
export const openTasks = (sql: Sql): OpenTask[] =>
  sql.run(
    `WITH shown AS (
       SELECT host.id AS host, host.edited_at AS edited, t.page, t.block, t.text FROM tasks t
       JOIN pages p ON p.id = t.page ${HOST}
       WHERE t.done = 0 AND trim(t.text) <> '' AND host.trashed_at IS NULL
         AND host.kind <> 'synced' AND host.template = 0
       GROUP BY t.page, t.block
       ORDER BY host.edited_at DESC, host.id, t.block LIMIT ?2)
     SELECT s.host, s.page, s.block, s.text FROM shown s JOIN contents c ON c.page = s.page
     ORDER BY s.edited DESC, s.host,
       CASE WHEN length(c.content) < ?1 THEN instr(c.content, s.block) ELSE 0 END, s.block`,
    LONG_PAGE,
    MOST_TASKS,
  ) as unknown as OpenTask[];

/** Son yazılan, çözülmemiş kenar notları. */
export const recentNotes = (sql: Sql): RecentNote[] =>
  sql.run(
    `SELECT c.id, c.page, c.text, c.created_at FROM comments c JOIN pages p ON p.id = c.page
     WHERE c.resolved_at IS NULL AND c.parent IS NULL AND p.trashed_at IS NULL
     ORDER BY c.created_at DESC, c.id LIMIT 4`,
  ) as unknown as RecentNote[];

/** Çöpte olmayan sayfaların arasındaki bütün bağlantılar. */
export const graph = (sql: Sql): [string, string][] =>
  sql
    .run(
      `SELECT source, target FROM links JOIN pages a ON a.id = source JOIN pages b ON b.id = target
       WHERE a.trashed_at IS NULL AND b.trashed_at IS NULL AND source <> target ORDER BY source, target`,
    )
    .map(({ source, target }) => [source as string, target as string]);

/** Dışarıdan gelen daraltma; tanınmayan değeri yok sayılır. */
export function readNarrow(given: unknown): Narrow | undefined {
  if (!isRecord(given)) return undefined;
  const time = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : undefined);
  return { since: time(given.since), until: time(given.until), what: WHATS.find((what) => what === given.what) };
}

/** Sayfaların içinde hangi türler var? */
export const held = (sql: Sql): What[] =>
  (Object.keys(HELD) as (keyof typeof HELD)[]).filter(
    (what) => sql.run(`SELECT 1 FROM contents k JOIN pages p ON p.id = k.page WHERE p.kind IN ('page', 'synced') AND p.trashed_at IS NULL AND ${block(HELD[what])} LIMIT 1`).length,
  );

/**
 * Bütün sözcükleri içeren sayfalar; önce başlığı eşleşenler, sonra yeni düzenlenenler. Daraltılmışsa sözcük olmadan
 * da arar; seçilen zamanda oluşan sayfa oluştuğu günle, öbürleri değiştiği günle dizilir.
 */
export function search(sql: Sql, query: string, narrow?: Narrow): Hit[] {
  const words = fold(query).split(SPACE).filter(Boolean).slice(0, MOST_WORDS);
  if (!words.length && !narrow) return [];
  const values: Cell[] = [words.join(" ")];
  const put = (value: Cell) => `?${values.push(value)}`;
  const only: string[] = [];
  let order = "host.edited_at";
  if (narrow?.since !== undefined || narrow?.until !== undefined) {
    const [since, until] = [put(narrow.since ?? 0), put(narrow.until ?? Number.MAX_SAFE_INTEGER)];
    const within = (at: string) => `(${at} >= ${since} AND ${at} < ${until})`;
    only.push(`(${within("host.created_at")} OR ${within("host.edited_at")})`);
    order = `CASE WHEN ${within("host.created_at")} THEN host.created_at ELSE host.edited_at END`;
  }
  if (narrow?.what) only.push(`(${KINDS[narrow.what]})`);
  if (!words.length) {
    const found = sql.run(
      `SELECT host.id AS host FROM pages host
       WHERE ?1 = '' AND host.trashed_at IS NULL AND host.kind <> 'synced' AND host.template = 0
         AND ${[NOT_SAMPLE, ...only].join(" AND ")}
       ORDER BY ${order} DESC, host.id LIMIT ${MOST}`,
      ...values,
    );
    return found.map(({ host }) => lookInside(sql, host as string, host as string, []));
  }
  const inTitle = words.map((word) => `instr(s.title, ${put(word)}) > 0`);
  // Dizin en az üç harfli parçaları bilir; kısa sözcükler tek tek bakılarak bulunur.
  const long = words.filter((word) => letters(word).length >= 3);
  const tests = words
    .filter((word) => !long.includes(word))
    .map((word) => put(word))
    .map((at) => `(instr(s.title, ${at}) > 0 OR instr(s.body, ${at}) > 0)`);
  if (long.length) tests.push(`search MATCH ${put(long.map(quoted).join(" AND "))}`);
  // Tek sözcükte yazıya bakmak gerekmez: dizin eşleştiğini zaten söyledi.
  const inBody = words.length > 1 ? "instr(s.body, ?1) > 0" : "1";
  const found = sql.run(
    `SELECT host.id AS host, p.id AS source, min(CASE
       WHEN p.kind = 'synced' THEN CASE WHEN ${inBody} THEN 5 ELSE 6 END
       WHEN s.title = ?1 THEN 0
       WHEN instr(s.title, ?1) = 1 THEN 1
       WHEN instr(' ' || s.title, ' ' || ?1) > 0 THEN 2
       WHEN instr(s.title, ?1) > 0 THEN 3
       WHEN ${inTitle.join(" AND ")} THEN 4
       WHEN ${inBody} THEN 5
       ELSE 6 END) AS tier
     FROM search s JOIN pages p ON p.n = s.rowid ${HOST}
     WHERE ${tests.join(" AND ")} AND host.trashed_at IS NULL AND host.kind <> 'synced' AND ${[NOT_SAMPLE, ...only].join(" AND ")}
     GROUP BY host.id ORDER BY tier, ${order} DESC, host.id LIMIT ${MOST}`,
    ...values,
  );
  return found.map(({ host, source }) => lookInside(sql, host as string, source as string, words));
}

export const pageStart = (sql: Sql, id: string): string[] => lookInside(sql, id, id, []).lines;

function lookInside(sql: Sql, id: string, source: string, words: string[]): Hit {
  const row = sql.run("SELECT c.text, s.body FROM contents c JOIN pages p ON p.id = c.page JOIN search s ON s.rowid = p.n WHERE c.page = ?", source)[0];
  // Sadeleştirme satır sonlarını değiştirmez; satır numarası iki metinde de aynıdır.
  const body = linesOf((row?.body as string | undefined) ?? "");
  let [best, at] = [0, 0];
  body.forEach((line, i) => {
    const count = words.filter((word) => line.includes(word)).length;
    if (count > best) [best, at] = [count, i];
  });
  const places = best ? words.map((word) => body[at]!.indexOf(word)).filter((place) => place >= 0) : [];
  const start = places.length ? letters(body[at]!.slice(0, Math.min(...places))).length : 0;
  return { id, lines: linesFrom((row?.text as string | undefined) ?? "", at, start), cut: at > 0, inside: best > 0 };
}
