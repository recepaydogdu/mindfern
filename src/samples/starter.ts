import { isBoard, readItems } from "../board/model";
import { readPageLink, type StoredBlock } from "../editor/format";
import { isSheets } from "../sheet/model";
import type { Json, OpenTask, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { clearExamples } from "./cells";
import { isBlank, isPage, printOf, sheetsIn } from "./mark";

/*
 * Alanla birlikte gelen başlangıç örnekleri. "+" ile gelen örnekten (`mark.ts`) farkı: ana sayfada, takvimde ve aramada
 * görünürler. Dokunulup dokunulmadığı bir bayrakta durmaz; o anki hâl ilk hâlin özetiyle karşılaştırılır. Böylece işareti
 * bilmeyen eski sürümün, web'in ya da bağlı uygulamanın değişikliği de görülür. Kural: kuşku varsa kalır.
 */

export interface StarterMark {
  v: 1;
  /** Geldiği takım: `study-learn` gibi. */
  set: string;
  /** Sayfanın kendi kimliği. Eski sürüm sayfayı kopyalarken işareti de kopyalar; kimlik tutmayınca işaret geçmez. */
  id: string;
  /** Temizlenince sayfa kalır, yalnız örnek parçaları gider. `false` ise dokunulmamış satırın kendisi çöpe gider. */
  keep: boolean;
  /** Yazısı dışındaki her şeyin özeti. */
  print: string;
  /** Örnek parçaların, içindekilerle birlikte, özetleri. Yapıyı oluşturan parçalar burada yoktur. */
  parts: Record<string, string>;
  /** Yazısıyla geldi. Depo ilk yazılışını kişinin düzenlemesi saymaz: hiç yazılmamış örnekte `edited_at`, `created_at`e eşit kalır. */
  text?: true;
  /** Çöpe gidebilecek satırda blokların sırasının özeti. */
  order?: string;
  /** Hesap tablosunda takımla gelen başlıklar ve formüller (`cells.ts`); bunların dışındaki dolu hücre kişinindir. */
  frame?: Record<string, string>;
  /** Örnek sınav gününün özeti. */
  exam?: string;
}

const isRecord = (value: unknown): value is Record<string, Json> => typeof value === "object" && value !== null && !Array.isArray(value);

export function starterOf(page: Page | undefined): StarterMark | undefined {
  const mark = isRecord(page?.style) ? page.style.starter : undefined;
  if (!isRecord(mark) || mark.v !== 1 || mark.id !== page!.id || typeof mark.keep !== "boolean" || typeof mark.print !== "string" || !isRecord(mark.parts)) return undefined;
  return mark as unknown as StarterMark;
}

export function withoutStarter(style: Json): Json {
  if (!isRecord(style) || !("starter" in style)) return style;
  const { starter: _, ...rest } = style;
  return Object.keys(rest).length ? rest : null;
}

/** Yazılmasa da aynı anlama gelen görünüm değerleri; görünüm bir kez değişip dönünce yazılı kalırlar. */
const PLAIN: Record<string, Json> = { font: "sans", small: false, wide: false };
const orNull = (value: Json) => (isRecord(value) && !Object.keys(value).length ? null : value);

/**
 * Sayfanın yazısı dışındaki hâlinin özeti. Kilidi ve sabitlenmesi girmez. Sıra değeri yalnız sayfanın kendisi taşınınca değişir;
 * yanına satır eklenince ya da komşusu gidince aynı kalır.
 */
export function pagePrint({ kind, title, icon, cover, parent, position, props, fields, views, style }: Page): string {
  const look = isRecord(style) ? Object.fromEntries(Object.entries(style).filter(([name, value]) => name !== "starter" && value !== PLAIN[name])) : null;
  return printOf([kind, title, icon, cover, parent, position, orNull(props), fields, views, orNull(look)]);
}

/** Başlangıç örneği olup adı, alanları ve görünümü hiç değişmemiş sayfa. İçine yazılıp yazılmadığını söylemez. */
export const isUntouched = (page: Page | undefined): boolean => {
  const mark = starterOf(page);
  return !!mark && mark.print === pagePrint(page!);
};

/** Dokunulmamış örnek satır: bildirim göndermez, kendiliğinden doldurulmaz, bağlı uygulamalara örnek diye söylenir. */
export const isStarterRow = (page: Page | undefined): boolean => starterOf(page)?.keep === false && isUntouched(page);

/** Sondaki boş satırları editör kendiliğinden ekler. */
export function trimmed(blocks: StoredBlock[]): StoredBlock[] {
  let end = blocks.length;
  while (end && isBlank(blocks[end - 1]!)) end--;
  return blocks.slice(0, end);
}

/** Yazının en üst düzeydeki bloklarının sırası. */
export const orderOf = (content: Json): string => printOf(isPage(content) ? trimmed(content.blocks).map(({ id }) => id) : []);

/** Örnek parçaların özetleri. `stays` içindekiler ve onları taşıyanlar yapıdandır; hesap tablosunda örnek hücre `e` taşır. */
export function starterParts(content: Json, stays: ReadonlySet<string>): Record<string, string> {
  const parts: Record<string, string> = {};
  if (isBoard(content)) for (const item of readItems(content.items)) !stays.has(item.id) && (parts[item.id] = printOf(item));
  else if (isSheets(content))
    for (const { id, cells } of sheetsIn(content)) for (const [place, cell] of Object.entries(cells ?? {})) cell.e === true && (parts[`${id} ${place}`] = printOf(cell));
  else if (isPage(content)) {
    const framed = ({ id, children }: StoredBlock): boolean => stays.has(id) || (children?.some(framed) ?? false);
    const visit = (block: StoredBlock) => {
      if (framed(block)) block.children?.forEach(visit);
      else parts[block.id] = printOf(block);
    };
    trimmed(content.blocks).forEach(visit);
  }
  return parts;
}

export interface Cleared {
  content: Json;
  /** Giden örnek parça. */
  gone: number;
  /** Değiştiği ya da bir şey ona bağlı olduğu için kalan örnek parça. */
  kept: number;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Dokunulmamış örnek parçaları çıkarır. İçinde tek şey değişmiş açılır satır bütünüyle kalır. `held`, kenar notu ya da
 * bağlantı alan parçalardır; onlar da kalır. Hesap tablosunda kişinin satırı ve formülünün gösterdikleri kalır. Tanınmayan her
 * şey olduğu gibi durur.
 */
export function clearParts(content: Json, { parts, frame }: Pick<StarterMark, "parts" | "frame">, held: ReadonlySet<string> = NONE): Cleared {
  const known = (id: string) => (Object.hasOwn(parts, id) ? parts[id] : undefined);
  let [gone, kept] = [0, 0];
  if (isBoard(content)) {
    const prints = new Map(readItems(content.items).map((item) => [item.id, printOf(item)]));
    const all = content.items as unknown as { id: string; from?: { item?: string }; to?: { item?: string } }[];
    const same = ({ id }: { id: string }) => known(id) !== undefined && known(id) === prints.get(id) && !held.has(id);
    // Kalan okun bağlı olduğu kutu da kalır.
    const tied = new Set(all.filter((item) => !same(item)).flatMap(({ from, to }) => [from?.item, to?.item]));
    const items = all.filter((item) => {
      const goes = same(item) && !tied.has(item.id);
      if (known(item.id) !== undefined) goes ? gone++ : kept++;
      return !goes;
    });
    return { content: { ...(content as object), items } as unknown as Json, gone, kept };
  }
  if (isSheets(content)) {
    const cleared = clearExamples(content, parts, frame);
    return { ...cleared, kept: Math.max(0, Object.keys(parts).length - cleared.gone) };
  }
  if (!isPage(content)) return { content, gone, kept };
  const isHeld = ({ id, children }: StoredBlock): boolean => held.has(id) || (children?.some(isHeld) ?? false);
  const visit = (block: StoredBlock): StoredBlock[] => {
    const first = known(block.id);
    if (first !== undefined) {
      const goes = first === printOf(block) && !isHeld(block);
      goes ? gone++ : kept++;
      return goes ? [] : [block];
    }
    if (!block.children?.length) return [block];
    const inside = block.children.flatMap(visit);
    if (inside.length === block.children.length && inside.every((each, i) => each === block.children![i])) return [block];
    // Editör boş sütunu açamaz. Kimlik hep aynı çıkar: karar verilirken bu iş birkaç kez yapılır.
    if (!inside.length && block.type === "column") inside.push({ id: `${block.id}-0`, type: "text" });
    const { children: _, ...own } = block;
    return [{ ...own, ...(inside.length && { children: inside }) }];
  };
  const blocks = content.blocks.flatMap(visit);
  return { content: { ...(content as object), blocks } as unknown as Json, gone, kept };
}

/** Yazının bütünü ilk hâlinde mi: ne eklenmiş, ne silinmiş, ne değişmiş, ne yer değiştirmiş. Tanınmayan yazı değişmiş sayılır. */
export function isWhole(content: Json, { parts, order }: Pick<StarterMark, "parts" | "order">): boolean {
  const count = Object.keys(parts).length;
  if (content === null) return count === 0;
  if (!isPage(content) || content.v !== 1) return false;
  const top = trimmed(content.blocks);
  return top.length === count && order === orderOf(content) && top.every((block) => Object.hasOwn(parts, block.id) && parts[block.id] === printOf(block));
}

/** İşaretlenmemiş örnek yapılacak mı? Yazının kendisi okunmadan bilinir; biçimli ya da altı dolu satırda emin olunamaz, `false` döner. */
export function isStarterTask(space: Pick<Workspace, "page">, { page, block, text }: Pick<OpenTask, "page" | "block" | "text">): boolean {
  const mark = starterOf(space.page(page));
  return !!mark && Object.hasOwn(mark.parts, block) && mark.parts[block] === printOf({ id: block, type: "todo", content: [{ text }] });
}

/** Değerin içinde geçen bütün yazılar; sayfa bağlantısıysa sayfası ve `sayfa#blok` hâliyle bloğu. */
export function mentionsIn(value: Json, found: Set<string>): Set<string> {
  if (typeof value === "string") {
    const linked = value.startsWith("mindfern:") ? readPageLink(value) : undefined;
    found.add(linked?.page ?? value);
    if (linked?.block) found.add(`${linked.page}#${linked.block}`);
  } else if (Array.isArray(value)) for (const each of value) mentionsIn(each, found);
  else if (value !== null && typeof value === "object") for (const each of Object.values(value)) mentionsIn(each, found);
  return found;
}

const isShut = (space: Workspace, page: Page) => page.locked || (page.parent !== null && !!space.page(page.parent)?.locked);

/** Temizlemede bakılacak sayfalar. Kilitli olana dokunulmaz; kilidi açılınca yine örnektir. */
export const startersIn = (space: Workspace): Page[] => space.livePages().filter((page) => starterOf(page) && !page.template && !isShut(space, page));

/** Alanda temizlenecek örnek kalmış olabilir mi? Yazıları okumadan söyler; temizlemeden sonra hep `false`. */
export const hasStarters = (space: Workspace): boolean =>
  startersIn(space).some((page) => {
    const { keep, parts } = starterOf(page)!;
    return !keep || Object.keys(parts).length > 0;
  });
