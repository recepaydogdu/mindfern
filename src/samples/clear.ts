import { dayId } from "../editor/dates";
import type { Notes } from "../notes/notes";
import { isSheets } from "../sheet/model";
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

/** Yazılardan başka bilinmesi gerekenler. */
interface Around {
  /** Kenar notu olan sayfalar ve notların bağlı olduğu bloklar. */
  noted: Map<string, string[]>;
  /** Notları ya da ona bağlantı veren sayfa okunamayanlar. */
  unread: Set<string>;
  /** Örnek olmayan sayfaların bağlantı verdiği sayfalar ve `sayfa#blok` hâliyle bloklar. */
  linked: Set<string>;
}

async function around({ space, notes, backend }: StarterTools): Promise<Around> {
  // Notlar ve bağlantılar kayıttan okunur: son yazılanlar da orada olmalı.
  if (!(await space.saver.flush())) throw { kind: space.saver.status.state === "failed" ? space.saver.status.kind : "other", message: "bekleyen yazılar kaydedilemedi" };
  const ids = new Set(startersIn(space).map(({ id }) => id));
  const [noted, unread, linked] = [new Map<string, string[]>(), new Set<string>(), new Set<string>()];
  const left = [...ids];
  const read = async () => {
    for (let id; (id = left.shift()) !== undefined; ) {
      const page = id;
      await notes.open(page).then(
        () => {
          const threads = notes.threads(page);
          if (threads.length) noted.set(page, threads.flatMap(({ note }) => note.anchor?.block ?? []));
        },
        () => void unread.add(page),
      );
    }
  };
  const [links] = await Promise.all([backend.graph(), ...Array.from({ length: AT_ONCE }, read)]);
  const outside = links.filter(([source, target]) => !ids.has(source) && ids.has(target));
  const sources = await space.contentsOf([...new Set(outside.map(([source]) => source))]);
  for (const [source, target] of outside) {
    linked.add(target);
    // Bağlantının hangi bloğa gittiği yalnız yazının kendisinden bilinir.
    if (sources.has(source)) mentionsIn(sources.get(source)!, linked);
    else unread.add(target);
  }
  return { noted, unread, linked };
}

interface Decision {
  /** Çöpe gidecek satırlar. */
  going: Set<string>;
  /** Yazısından örnek çıkacak sayfalar. */
  changed: Map<string, Cleared>;
  /** Temizleme bitince işareti düşecek, kalan sayfalar. */
  kept: Page[];
  count: StarterCount;
}

/** Neyin gidip neyin kalacağı. Arada bir şey yazılamasın diye hiç beklemeden hesaplanır. */
function decide({ space }: StarterTools, { noted, unread, linked }: Around, contents: ReadonlyMap<string, Json>): Decision {
  const all = startersIn(space);
  const pages = all.filter(({ id }) => isKnown(contents.get(id)) && !unread.has(id));
  const read = new Set(pages.map(({ id }) => id));
  // Satır, kalan bir şey onu gösteriyorsa kalır. Kalan her satır yenilerini tutabileceği için değişen kalmayana kadar bakılır.
  const refs = new Set(linked);
  const others = [...space.livePages(), ...space.templates().flatMap((page) => [page, ...space.below(page.id)])];
  const pointsFrom = ({ props, fields, views }: Page) => [props, fields, views].forEach((value) => mentionsIn(value, refs));
  for (const page of others) if (!read.has(page.id)) pointsFrom(page);
  let going = new Set(
    pages
      .filter((page) => !starterOf(page)!.keep && page.kind === "page" && !page.pinned && !noted.has(page.id) && isUntouched(page) && isWhole(contents.get(page.id)!, starterOf(page)!))
      .map(({ id }) => id),
  );
  const clear = ({ id, ...page }: Page) => {
    const content = contents.get(id)!;
    const mark = starterOf({ id, ...page })!;
    // Kalan satırın içi olduğu gibi durur: "içi ya da bir alanı değiştiyse kalır" bütün satır içindir.
    if (!mark.keep) return { content, gone: 0, kept: 0 };
    const held = new Set([...(noted.get(id) ?? []), ...blocksNamed(id, refs)]);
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
    changed: new Map(cleared.flatMap(([{ id }, each]) => (each.gone ? [[id, each] as const] : []))),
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

const contentsNow = ({ space }: StarterTools) => space.contentsOf(startersIn(space).map(({ id }) => id));

/** Temizlenirse kaç şey gider, kaç şey kalır. Hiçbir şeyi değiştirmez. Kaydedilemez ya da bağlantılar okunamazsa hata verir. */
export async function previewStarters(tools: StarterTools): Promise<StarterCount> {
  const found = await around(tools);
  return decide(tools, found, await contentsNow(tools)).count;
}

export interface StarterClear {
  count: StarterCount;
  /** Gidenlerin hepsini geri getirir; arada yazılanlara dokunmaz. Bir sayfa geri gelemediyse `false`. */
  undo: () => Promise<boolean>;
}

/** Bütün alandaki dokunulmamış başlangıç örneklerini temizler. Önizlemeden sonra değişen her şey yeniden hesaba katılır. */
export async function clearStarters(tools: StarterTools): Promise<StarterClear> {
  const { space, commands } = tools;
  const found = await around(tools);
  for (const id of decide(tools, found, await contentsNow(tools)).changed.keys()) await space.keepVersion(id);
  if (!(await space.saver.flush())) throw { kind: "other", message: "sayfaların önceki hâli saklanamadı" };
  // Yazılar artık bellektedir; okumakla karar arasına kişinin yazdığı bir harf giremez.
  const contents = await contentsNow(tools);
  const { going, changed, kept, count } = decide(tools, found, contents);
  const exams = kept.filter((page) => {
    const { exam } = starterOf(page)!;
    return exam !== undefined && exam === printOf(propOf(page, "exam"));
  });
  const restore = commands.clearStarters([...going], kept.map(({ id }) => id));
  for (const [id, { content }] of changed) await openerOf(tools, space.page(id)!).replace(id, content);
  const today = dayId(new Date());
  const lifted: (() => void)[] = [];
  for (const { id } of exams) {
    if (!(await hasNoCards(tools, id, today))) continue;
    const step = examStep(space, id, today, undefined, {});
    step.redo();
    lifted.push(step.undo);
  }
  return {
    count,
    undo: async () => {
      let whole = true;
      for (const [id, { content }] of changed) {
        const page = space.page(id);
        if (!page || page.trashed_at !== null || page.locked) {
          whole = false;
          continue;
        }
        try {
          await openerOf(tools, page).replace(id, putStarters(await space.content(id), content, contents.get(id)!));
        } catch (error) {
          whole = false;
          console.error("Örnek geri konamadı", (error as Error | null)?.name);
        }
      }
      restore();
      for (const put of lifted) put();
      return whole;
    },
  };
}

/** Örnek sınav günü, kapsadığı sayfalarda kart kalmadıysa kalkar. Okunamayan sayfa varsa kalır. */
async function hasNoCards({ space }: StarterTools, id: string, today: string): Promise<boolean> {
  const pages = pagesIn(space, id, today);
  const contents = await space.contentsOf(pages);
  return pages.every((page) => {
    const content = contents.get(page);
    return content === null || (isPage(content) && !cardsOf(content.blocks, () => "").length);
  });
}

/** Temizlenen parçaları eski yerlerine koyar. `cleared` temizlenmiş hâl, `now` ondan sonra yazılanlarla şimdiki hâldir; çakışmada kişinin yazdığı kalır. */
export function putStarters(now: Json, cleared: Json, before: Json): Json {
  if (same(now, cleared)) return before;
  if (!isSheets(now) || !isSheets(before)) return merge(cleared, now, before);
  const old = new Map(sheetsIn(before).map((sheet) => [sheet.id, sheet]));
  const sheets = sheetsIn(now).map((sheet) => {
    const cells = { ...sheet.cells };
    for (const [place, cell] of Object.entries(old.get(sheet.id)?.cells ?? {})) if (cell.e === true && cells[place]?.v === undefined && cells[place]?.f === undefined) cells[place] = cell;
    return { ...sheet, cells };
  });
  return { ...(now as object), sheets } as unknown as Json;
}
