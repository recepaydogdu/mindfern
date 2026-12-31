import { dayId } from "../editor/dates";
import { isBoard } from "../board/model";
import type { Notes } from "../notes/notes";
import { isSheets, SHEET } from "../sheet/model";
import type { backend } from "../store/backend";
import { merge, same } from "../store/merge";
import type { Json, Page } from "../store/types";
import { cardsOf } from "../study/cards";
import { examStep, pagesIn } from "../study/exam";
import { isPage, printOf, sheetsIn } from "./mark";
import { clearParts, type Cleared, isUntouched, isWhole, mentionsIn, startersIn, starterOf } from "./starter";
import { openerOf, type SampleTools } from "./work";

/*
 * "Örnekleri temizle". Kişinin yazdığı hiçbir sözcük kaybolmaz: emin olunmayan her şey kalır, giden satır yalnız çöpe gider,
 * değişen sayfanın önceki hâli geçmişe konur. Kalıcı silme hiçbir yolda yoktur.
 */

export interface StarterTools extends SampleTools {
  notes: Pick<Notes, "open" | "threads">;
  backend: Pick<typeof backend, "graph">;
}

/** Onay kutusunda söylenecekler. */
export interface StarterCount {
  /** Çöpe gidecek ve kalacak örnek satırlar. */
  rows: number;
  keptRows: number;
  /** Sayfaların içinden gidecek ve kalacak örnek parçalar: yazı satırı, tahta parçası, hesap tablosu hücresi. */
  parts: number;
  keptParts: number;
  /** Okunamadığı için dokunulmayacak sayfalar. */
  unread: string[];
}

const AT_ONCE = 8;
const propOf = (page: Page, name: string) => (page.props as Record<string, Json> | null)?.[name];

/** Kayıttan okunması gerekenler. Yazılar burada değildir: karar anında bellekten alınır. */
interface Around {
  /** Kenar notları okunamayan sayfalar. */
  unread: ReadonlySet<string>;
  /** Kayıttaki bütün bağlantılar: veren ve alan sayfa. */
  links: readonly [string, string][];
  /** Okunduğundan beri hiçbir yerde hiçbir şey değişmedi mi? Açık sayfaya yazılan tek harf de sayılır. */
  isFresh: () => boolean;
}

async function around({ space, notes, backend }: StarterTools): Promise<Around> {
  const { saver } = space;
  // Notlar ve bağlantılar kayıttan okunur: son yazılanlar da orada olmalı.
  if (!(await saver.flush())) throw { kind: saver.status.state === "failed" ? saver.status.kind : "other", message: "bekleyen yazılar kaydedilemedi" };
  // Buradaki her değişiklik kayıt durumunu, başka cihazdan gelen de alanın sayacını değiştirir.
  const [status, version] = [saver.status, space.version];
  const ids = new Set(startersIn(space).map(({ id }) => id));
  const unread = new Set<string>();
  const left = [...ids];
  const read = async () => {
    for (let id; (id = left.shift()) !== undefined; ) {
      const page = id;
      await notes.open(page).catch(() => void unread.add(page));
    }
  };
  const [links] = await Promise.all([backend.graph(), ...Array.from({ length: AT_ONCE }, read)]);
  const loaded = await space.contentsOf([...new Set([...ids, ...links.flatMap(([source, target]) => (ids.has(target) ? [source] : []))])]);
  return {
    unread,
    links,
    isFresh: () => status.state !== "pending" && saver.status === status && space.version === version && [...loaded.keys()].every((id) => space.inMemory(id) !== undefined),
  };
}

interface Decision {
  /** Çöpe gidecek satırlar. */
  going: Set<string>;
  /** Yazısından örnek çıkacak sayfalar; `before` kararın verildiği hâlidir. */
  changed: Map<string, Cleared & { before: Json }>;
  /** Temizleme bitince işareti düşecek, kalan sayfalar. */
  kept: Page[];
  count: StarterCount;
}

/** Neyin gidip neyin kalacağı. Her şeyi bellekteki son hâlinden, hiç beklemeden hesaplar: arada bir harf bile yazılamaz. */
function decide({ space, notes }: StarterTools, { unread, links }: Around): Decision {
  const all = startersIn(space);
  const ids = new Set(all.map(({ id }) => id));
  const contents = new Map(all.map(({ id }) => [id, space.inMemory(id)]));
  // Satır, kalan bir şey onu gösteriyorsa kalır. Kalan her satır yenilerini tutabileceği için değişen kalmayana kadar bakılır.
  const refs = new Set<string>();
  // İçi okunamayan sayfanın hangi bloğa bağlantı verdiği bilinmez: gösterdiği sayfaya hiç dokunulmaz.
  const shut = new Set(unread);
  for (const [source, target] of links) {
    if (!ids.has(target)) continue;
    const content = ids.has(source) ? contents.get(source) : space.inMemory(source);
    if (content === undefined) shut.add(target);
    else if (!ids.has(source)) mentionsIn(content, refs.add(target));
  }
  const pages = all.filter(({ id }) => isKnown(contents.get(id)) && !shut.has(id));
  const read = new Set(pages.map(({ id }) => id));
  for (const { id } of all) if (!read.has(id)) mentionsIn(contents.get(id) ?? null, refs);
  const noted = new Map(pages.map(({ id }) => [id, notes.threads(id)]));
  const others = [...space.livePages(), ...space.templates().flatMap((page) => [page, ...space.below(page.id)])];
  const pointsFrom = ({ props, fields, views }: Page) => [props, fields, views].forEach((value) => mentionsIn(value, refs));
  for (const page of others) if (!read.has(page.id)) pointsFrom(page);
  let going = new Set(
    pages
      .filter((page) => !starterOf(page)!.keep && page.kind === "page" && !page.pinned && !noted.get(page.id)!.length && isUntouched(page) && isWhole(contents.get(page.id)!, starterOf(page)!))
      .map(({ id }) => id),
  );
  const clear = ({ id, ...page }: Page) => {
    const content = contents.get(id)!;
    const mark = starterOf({ id, ...page })!;
    // Kalan satırın içi olduğu gibi durur: "içi ya da bir alanı değiştiyse kalır" bütün satır içindir.
    if (!mark.keep) return { content, gone: 0, kept: 0 };
    const held = new Set([...noted.get(id)!.flatMap(({ note }) => note.anchor?.block ?? []), ...blocksNamed(id, refs)]);
    return clearParts(content, mark, held);
  };
  for (;;) {
    const before = refs.size;
    for (const page of pages) {
      if (going.has(page.id)) continue;
      pointsFrom(page);
      mentionsIn(clear(page).content, refs);
    }
    const left = new Set([...going].filter((id) => !refs.has(id) && space.children(id).every((child) => going.has(child.id))));
    const settled = left.size === going.size && refs.size === before;
    going = left;
    if (settled) break;
  }
  const kept = pages.filter(({ id }) => !going.has(id));
  const cleared = kept.map((page) => [page, clear(page)] as const);
  const sum = (of: "gone" | "kept") => cleared.reduce((total, [, each]) => total + each[of], 0);
  return {
    going,
    changed: new Map(cleared.flatMap(([{ id }, each]) => (each.gone ? [[id, { ...each, before: contents.get(id)! }] as const] : []))),
    kept,
    count: {
      rows: going.size,
      keptRows: kept.filter((page) => !starterOf(page)!.keep).length,
      parts: sum("gone"),
      keptParts: sum("kept"),
      unread: all.filter(({ id }) => !read.has(id)).map(({ id }) => id),
    },
  };
}

/** Bu sürümün yazabildiği biçim mi? Okunamamış yazı `undefined`dır. */
const isKnown = (content: Json | undefined) => content === null || (typeof content === "object" && !Array.isArray(content) && content.v === 1);

/** `sayfa#blok` hâliyle bağlantı almış bloklar. */
function* blocksNamed(page: string, refs: ReadonlySet<string>) {
  for (const ref of refs) if (ref.startsWith(`${page}#`)) yield ref.slice(page.length + 1);
}

/** Hücrede yazılıp daha kaydedilmemiş harfleri tabloya koyar. */
function settleCells({ space, books }: StarterTools) {
  for (const { id, kind } of space.livePages()) if (kind === SHEET) books.now(id)?.settle?.();
}

/** Temizlenirse kaç şey gider, kaç şey kalır. Hiçbir şeyi değiştirmez. Kaydedilemez ya da bağlantılar okunamazsa hata verir. */
export async function previewStarters(tools: StarterTools): Promise<StarterCount> {
  return decide(tools, await around(tools)).count;
}

export interface StarterClear {
  count: StarterCount;
  /** Gidenlerin hepsini geri getirir; arada yazılanlara dokunmaz. Bir sayfa geri gelemediyse `false`. */
  undo: () => Promise<boolean>;
}

/** Bu kadar denemede ortalık durulmazsa vazgeçilir. */
const ROUNDS = 8;

/**
 * Bütün alandaki dokunulmamış başlangıç örneklerini temizler. Önizlemeden sonra değişen her şey yeniden hesaba katılır. Bakarken
 * bir şey yazılırsa baştan bakar; durmadan yazılıyorsa hiçbir şeye dokunmadan `busy` hatası verir.
 */
export async function clearStarters(tools: StarterTools): Promise<StarterClear> {
  const { space } = tools;
  /** Geçmişe konduğu kesin olan hâller. */
  const saved = new Map<string, Json>();
  for (let round = 0; round < ROUNDS; round++) {
    settleCells(tools);
    const found = await around(tools);
    // Buradan temizlemeye kadar hiç beklenmez.
    settleCells(tools);
    if (!found.isFresh()) continue;
    const decision = decide(tools, found);
    const unsaved = [...decision.changed].filter(([id, { before }]) => !saved.has(id) || !same(saved.get(id), before));
    if (!unsaved.length) return carryOut(tools, decision);
    for (const [id] of unsaved) await space.keepVersion(id);
    if (!(await space.saver.flush()) || space.saver.status.state === "failed") throw { kind: space.saver.status.state === "failed" ? space.saver.status.kind : "other", message: "sayfaların önceki hâli saklanamadı" };
    // Bu arada yazılan geçmişte olmayabilir; o sayfa yeniden saklanır.
    for (const [id, { before }] of unsaved) if (same(before, space.inMemory(id))) saved.set(id, before);
  }
  throw { kind: "busy", message: "temizlerken yazılmaya devam ediliyor" };
}

const examIn = (space: StarterTools["space"], id: string) => propOf(space.page(id)!, "exam");

/** Kararı uygular. Çöpe atma, işaretler ve yazıların değişmesi, araya kişinin bir işi giremeden biter. */
async function carryOut(tools: StarterTools, { going, changed, kept, count }: Decision): Promise<StarterClear> {
  const { space, commands } = tools;
  const exams = kept.flatMap((page) => {
    const { exam } = starterOf(page)!;
    return exam !== undefined && exam === printOf(examIn(space, page.id)) ? [[page.id, exam] as const] : [];
  });
  const restore = commands.clearStarters([...going], kept.map(({ id }) => id));
  const failed = (error: unknown) => (console.error("Örnek sayfanın yazısı değiştirilemedi", (error as Error | null)?.name), false);
  const replaced = await Promise.all([...changed].map(async ([id, { content }]) => openerOf(tools, space.page(id)!).replace(id, content).then(() => true, failed)));
  const cleared = [...changed].filter((_, i) => replaced[i]);
  const today = dayId(new Date());
  const lifted: [string, () => void][] = [];
  for (const [id, exam] of exams) {
    await space.contentsOf(pagesIn(space, id, today));
    if (!space.isLive(id) || printOf(examIn(space, id)) !== exam || !hasNoCards(space, id, today)) continue;
    const step = examStep(space, id, today, undefined, {});
    step.redo();
    lifted.push([id, step.undo]);
  }
  return {
    count,
    undo: async () => {
      let whole = cleared.length === changed.size;
      settleCells(tools);
      for (const [id, { content, before }] of cleared) {
        if (!space.page(id) || !space.isLive(id) || space.page(id)!.locked) {
          whole = false;
          continue;
        }
        try {
          await space.content(id);
          await openerOf(tools, space.page(id)!).replace(id, putStarters(space.inMemory(id)!, content, before));
        } catch (error) {
          whole = failed(error);
        }
      }
      restore();
      // Arada konan sınav günü kişinindir.
      for (const [id, put] of lifted) if (space.isLive(id) && examIn(space, id) === undefined) put();
      return whole;
    },
  };
}

/** Örnek sınav günü, kapsadığı sayfalarda kart kalmadıysa kalkar. Okunamayan sayfa varsa kalır. */
const hasNoCards = (space: StarterTools["space"], id: string, today: string): boolean =>
  pagesIn(space, id, today).every((page) => {
    const content = space.inMemory(page);
    return content === null || (isPage(content) && !cardsOf(content.blocks, () => "").length);
  });

/** Temizlenen parçaları eski yerlerine koyar. `cleared` temizlenmiş hâl, `now` ondan sonra yazılanlarla şimdiki hâldir; çakışmada kişinin yazdığı ve verdiği sıra kalır. */
export function putStarters(now: Json, cleared: Json, before: Json): Json {
  if (same(now, cleared)) return before;
  if (!isSheets(now) || !isSheets(before)) {
    const merged = merge(cleared, now, before);
    if (isPage(merged) && isPage(now) && isPage(before)) return { ...(merged as object), blocks: inPlace(merged.blocks, now.blocks, before.blocks) } as unknown as Json;
    if (isBoard(merged) && isBoard(now) && isBoard(before)) return { ...(merged as object), items: inPlace<Ordered>(merged.items, now.items, before.items) } as unknown as Json;
    return merged;
  }
  const old = new Map(sheetsIn(before).map((sheet) => [sheet.id, sheet]));
  const sheets = sheetsIn(now).map((sheet) => {
    const cells = { ...sheet.cells };
    for (const [place, cell] of Object.entries(old.get(sheet.id)?.cells ?? {})) if (cell.e === true && cells[place]?.v === undefined && cells[place]?.f === undefined) cells[place] = cell;
    return { ...sheet, cells };
  });
  return { ...(now as object), sheets } as unknown as Json;
}

interface Ordered {
  id: string;
  children?: Ordered[];
}
/** Şimdiki sırayı bozmadan geri gelenleri araya koyar: her biri eskiden ardından geldiğinin, onun altına yazılmış yenilerin de altına. */
function inPlace<T extends Ordered>(merged: readonly T[], now: readonly Ordered[], before: readonly Ordered[]): T[] {
  const all = new Map(merged.map((each) => [each.id, each]));
  const [here, was] = [new Map(now.map((each) => [each.id, each])), new Map(before.map((each) => [each.id, each]))];
  const order = [...here.keys()].filter((id) => all.has(id));
  before.forEach(({ id }, i) => {
    if (here.has(id) || !all.has(id)) return;
    let at = 0;
    for (let back = i - 1; back >= 0 && !at; back--) at = order.indexOf(before[back]!.id) + 1;
    while (at && at < order.length && !was.has(order[at]!)) at++;
    order.splice(at, 0, id);
  });
  return order.map((id) => {
    const each = all.get(id)!;
    const [mine, old] = [here.get(id)?.children, was.get(id)?.children];
    return each.children && mine && old ? { ...each, children: inPlace(each.children, mine, old) } : each;
  });
}
