import { dayId } from "../editor/dates";
import type { Notes } from "../notes/notes";
import { SHEET } from "../sheet/model";
import type { backend } from "../store/backend";
import { same } from "../store/merge";
import type { Json, Page } from "../store/types";
import { cardsOf } from "../study/cards";
import { examStep, pagesIn } from "../study/exam";
import { isPage, printOf } from "./mark";
import { clearParts, type Cleared, isUntouched, isWhole, mentionsIn, startersIn, starterOf, trimmed } from "./starter";
import { saveTyped } from "../ui/typing";
import { openerOf, type SampleTools } from "./work";

/*
 * "Örnekleri temizle". Kişinin yazdığı hiçbir sözcük kaybolmaz: emin olunmayan her şey kalır, giden satır yalnız çöpe gider,
 * değişen sayfanın önceki hâli geçmişe konur. Kalıcı silme hiçbir yolda yoktur.
 */

export interface StarterTools extends SampleTools {
  notes: Pick<Notes, "open" | "threads">;
  backend: Pick<typeof backend, "graph">;
  /** Bağlı alanda bir eşitleme turu: öbür cihazda yazılan, karardan önce gelir. Hata verse ya da uzasa da temizleme sürer. */
  settle?: () => Promise<void>;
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

/** Kutularda ve hücrelerde yazılıp daha kaydedilmemiş harfleri yerlerine koyar. */
function settleCells({ space, books }: StarterTools) {
  saveTyped();
  for (const { id, kind } of space.livePages()) if (kind === SHEET) books.now(id)?.settle?.();
}

/** Temizlenirse kaç şey gider, kaç şey kalır. Hiçbir şeyi değiştirmez. Kaydedilemez ya da bağlantılar okunamazsa hata verir. */
export async function previewStarters(tools: StarterTools): Promise<StarterCount> {
  return decide(tools, await around(tools)).count;
}

export interface StarterClear {
  count: StarterCount;
  /**
   * Çöpteki satırları ve sayfaların temizlenen parçalarını geri getirir. Temizlemeden sonra içinde herhangi bir şey değişen
   * sayfaya hiç dokunmaz, örnekleri geçmişinde durur; böyle bir sayfa varsa `false`.
   */
  undo: () => Promise<boolean>;
}

/** Eşitleme turu en çok bu kadar beklenir. */
export const SETTLE_LIMIT = 8000;
async function settleFirst({ settle }: StarterTools) {
  if (!settle) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((done) => (timer = setTimeout(done, SETTLE_LIMIT)));
  try {
    await Promise.race([settle(), late]);
  } catch (error) {
    console.error("Temizlemeden önce eşitlenemedi", (error as Error | null)?.name);
  } finally {
    clearTimeout(timer);
  }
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
  await settleFirst(tools);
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
  const put = async (id: string, content: Json, still: () => boolean) => {
    try {
      return await openerOf(tools, space.page(id)!).replaceIf(id, content, still);
    } catch (error) {
      console.error("Örnek sayfanın yazısı değiştirilemedi", (error as Error | null)?.name);
      return false;
    }
  };
  /** Temizlemenin değiştirdiği sayfalar: `left`, bıraktığı hâl. */
  const cleared = new Map<string, { before: Json; left: Json }>();
  await Promise.all(
    [...changed].map(async ([id, { content, before }]) => {
      if (await put(id, content, () => same(space.inMemory(id), before))) cleared.set(id, { before, left: space.inMemory(id)! });
    }),
  );
  const today = dayId(new Date());
  const lifted: [string, () => void][] = [];
  for (const [id, exam] of exams) {
    await space.contentsOf(pagesIn(space, id, today));
    if (!space.isLive(id) || printOf(examIn(space, id)) !== exam || !hasNoCards(space, id, today)) continue;
    const step = examStep(space, id, today, undefined, {}, {});
    step.redo();
    lifted.push([id, step.undo]);
  }
  return {
    count,
    undo: async () => {
      settleCells(tools);
      const missing = new Set([...changed.keys()].filter((id) => !cleared.has(id)));
      for (const [id, { before, left }] of cleared) {
        await space.content(id).catch(() => {});
        const isMine = () => {
          const page = space.page(id);
          if (!page || !space.isLive(id) || page.locked) return false;
          if (page.kind === SHEET) tools.books.now(id)?.settle?.();
          return isAlike(space.inMemory(id), left);
        };
        // ⌘Z ile ya da geçmişten zaten dönmüş olabilir.
        if (space.isLive(id) && isAlike(space.inMemory(id), before)) continue;
        if (!isMine() || !(await put(id, before, isMine))) missing.add(id);
      }
      restore(missing);
      // Arada konan sınav günü kişinindir. Örnekleri dönmeyen sayfaya örnek sınav günü de dönmez.
      for (const [id, put] of lifted) if (!missing.has(id) && space.isLive(id) && examIn(space, id) === undefined) put();
      return !missing.size;
    },
  };
}

/** Örnek sınav günü, kapsadığı sayfalarda kart kalmadıysa kalkar. Okunamayan sayfa varsa kalır. */
const hasNoCards = (space: StarterTools["space"], id: string, today: string): boolean =>
  pagesIn(space, id, today).every((page) => {
    const content = space.inMemory(page);
    return content === null || (isPage(content) && !cardsOf(content.blocks, () => "").length);
  });

/** İki yazı aynı mı? Sayfaya bakınca editörün sona kendiliğinden eklediği boş satır fark sayılmaz. */
const isAlike = (now: Json | undefined, then: Json) => now !== undefined && same(isPage(now) ? trimmed(now.blocks) : now, isPage(then) ? trimmed(then.blocks) : then);
