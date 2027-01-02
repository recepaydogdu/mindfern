import { limitOf, stepsOf } from "./sync";
import type { Json } from "./types";

/* Büyük yedeğin parçaları. Sunucunun belleği dardır ve günlük yazma hakkı vardır: yedek parça parça iner, parça parça geri yüklenir. */

type Item = Record<string, Json>;
const LISTS = ["pages", "contents", "comments", "versions", "chats"] as const;
export type BackupPart = { [K in (typeof LISTS)[number]]: Item[] } & Item & { next?: string };

const compare = (a: unknown, b: unknown) => (a === b ? 0 : (a as string) < (b as string) ? -1 : 1);

/** Yedeği baştan sona ister; tek yedek gibi verir. Defter hiç açılmamışsa yedek yoktur. */
export async function wholeBackup(ask: (after?: string) => Promise<BackupPart | null>): Promise<BackupPart | undefined> {
  const first = await ask();
  if (!first) return undefined;
  const { next, ...whole } = first;
  for (let after = next; after; ) {
    const part = (await ask(after))!;
    for (const name of LISTS) for (const item of part[name]) whole[name]!.push(item);
    after = part.next;
  }
  // Parçalar kimlik sırasıyla gelir; dosyada bildiğimiz sıra olur.
  whole.pages!.sort((a, b) => compare(a.position, b.position) || compare(a.id, b.id));
  for (const name of ["comments", "versions", "chats"] as const) whole[name]!.sort((a, b) => compare(a.created_at, b.created_at) || compare(a.id, b.id));
  return whole as BackupPart;
}

/** Bir istekte geri yüklenen: günlük haktan bir kerede çok ayrılmaz, gövde sınırın çok altında kalır. */
const MOST = { steps: 400, bytes: 5_000_000 };
/** Bir istekte anılan dosya. Sunucu, silinmişlerin kopyasını tek tek geri koyar ve bir istekte yapabildiği iş sayılıdır. */
const MOST_FILES = 200;
const weigh = (value: unknown) => new Blob([JSON.stringify(value)]).size;
const isItem = (value: unknown): value is Item => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Yedeği, her biri tek başına geçerli küçük yedeklere böler. Sayfa; yazısı, notları ve geçmişiyle birlikte ve üst
 * sayfasından sonra gider. Yarıda kalırsa aynı yedek yeniden yüklenince gelenler atlanır, kalanlar gelir. Yalnız tek
 * isteğe sığmayan sayfanın geçmişi bölünür (`more`).
 */
export function partsOfBackup(backup: Json): Item[] {
  const all = backup as unknown as BackupPart;
  // Bildiğimiz biçimde değilse olduğu gibi gider; nedenini sunucu söyler.
  if (!isItem(backup) || !Array.isArray(all.pages) || !Array.isArray(all.contents) || LISTS.some((name) => all[name] !== undefined && !(Array.isArray(all[name]) && all[name].every(isItem)))) return [backup as Item];
  const { pages, contents, comments = [], versions = [], chats = [], settings = {}, files = [], ...about } = all;
  const empty = (): BackupPart => ({ ...about, pages: [], contents: [], comments: [], versions: [], chats: [] }) as BackupPart;
  const listed = Array.isArray(files) ? files : [];
  const parts: BackupPart[] = [{ ...empty(), settings, files: Array.isArray(files) ? files.slice(0, MOST_FILES) : files } as BackupPart];
  for (let at = MOST_FILES; at < listed.length; at += MOST_FILES) parts.push({ ...empty(), files: listed.slice(at, at + MOST_FILES) } as BackupPart);
  let [steps, bytes] = [stepsOf([]) + Object.keys(settings as object).length, weigh(settings)];
  const fits = (more: number, weight: number) => steps + more <= MOST.steps && bytes + weight <= MOST.bytes;
  const start = (part: BackupPart) => {
    parts.push(part);
    [steps, bytes] = [0, 0];
  };
  const put = (name: (typeof LISTS)[number], item: Item, count: number, weight: number) => {
    parts.at(-1)![name].push(item);
    steps += count;
    bytes += weight;
  };
  const ofPage = (list: Item[]) => {
    const found = new Map<Json, Item[]>();
    for (const item of list) found.get(item.page!)?.push(item) ?? found.set(item.page!, [item]);
    return found;
  };
  const [written, notes, past] = [new Map(contents.map((content) => [content.page!, content])), ofPage(comments), ofPage(versions)];
  for (const page of parentsFirst(pages)) {
    const id = page.id!;
    const content = written.get(id);
    const heart = [["pages", page, 3, weigh(page)], ...(content ? [["contents", content, stepsOf([{ ...content, op: "content" }]), weigh(content)] as const] : [])] as [(typeof LISTS)[number], Item, number, number][];
    const rest = [...(notes.get(id) ?? []).map((item) => ["comments", item, 1, weigh(item)]), ...(past.get(id) ?? []).map((item) => ["versions", item, 1, weigh(item)])] as typeof heart;
    const sum = (list: typeof heart) => list.reduce(([a, b], [, , count, weight]) => [a + count, b + weight] as [number, number], [0, 0] as [number, number]);
    if (!fits(...sum([...heart, ...rest])) && steps) start(empty());
    for (const each of heart) put(...each);
    for (const [name, item, count, weight] of rest) {
      if (!fits(count, weight)) start({ ...empty(), more: true } as BackupPart);
      put(name, item, count, weight);
    }
    // Bölünmüş sayfanın kalanına başka sayfa katılmaz.
    if (parts.at(-1)!.more) start(empty());
  }
  for (const chat of chats) {
    const weight = weigh(chat);
    if (!fits(1, weight) && steps) start(empty());
    put("chats", chat, 1, weight);
  }
  return parts.filter((part, i) => !i || part.files || LISTS.some((name) => part[name].length));
}
/** Üst sayfalar altındakilerden önce. */
function parentsFirst(pages: Item[]): Item[] {
  const known = new Map(pages.map((page) => [page.id!, page]));
  const done = new Set<Item>();
  for (const page of pages) {
    const way: Item[] = [];
    for (let at: Item | undefined = page; at && !done.has(at) && !way.includes(at); at = known.get(at.parent!)) way.push(at);
    for (const each of way.reverse()) done.add(each);
  }
  return [...done];
}

export interface PartlyRestored {
  pages: number;
  kept: number;
  missing_files: number;
  /** Kullanılmamış alana gelen yedekteki ad, simge ve türlerden önceki ortak görünüm (`takeBack`). */
  space?: { name?: Json; icon?: Json; look?: Json; sidebarHidden?: Json };
  /** Hepsi gelmedi: neden durdu ve kaç sayfaya bakılmadı. Aynı yedek yeniden yüklenince kaldığı yerden sürer. */
  left?: { why: "day" | "full" | "other"; pages: number; until?: number };
}
/** Parçaları sırayla gönderir. İlki tutmazsa hata verir; sonrakilerden biri tutmazsa gelenleri ve kalanı söyler. */
export async function restoreParts(backup: Json, send: (backup: Item) => Promise<PartlyRestored>, wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<PartlyRestored> {
  const parts = partsOfBackup(backup);
  let done: PartlyRestored | undefined;
  for (const [i, part] of parts.entries()) {
    try {
      const one = await send(part).catch(async (error: unknown) => {
        // Geçici bir aksaklıkta yarıda bırakılmaz; aynı parça iki kez yazılmaz.
        if (((error ?? {}) as { kind?: string }).kind !== "other" && !(error instanceof TypeError)) throw error;
        await wait(3000);
        return send(part);
      });
      done = done ? { ...one, ...done, pages: done.pages + one.pages, kept: done.kept + one.kept, missing_files: done.missing_files + one.missing_files } : one;
    } catch (error) {
      if (!done) throw error;
      const limit = limitOf(error);
      const kind = ((error ?? {}) as { kind?: string }).kind;
      return { ...done, left: { why: limit ? "day" : kind === "notesFull" ? "full" : "other", pages: parts.slice(i).reduce((sum, { pages }) => sum + (pages as unknown as Item[]).length, 0), ...(limit && { until: limit.until }) } };
    }
  }
  return done!;
}
