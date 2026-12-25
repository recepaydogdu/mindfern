import { isBoard, readItems, withArrows } from "../board/model";
import type { StoredBlock, StoredContent } from "../editor/format";
import { isSheets } from "../sheet/model";
import { readStyle, type SampleParts } from "../store/look";
import type { Json, Page } from "../store/types";

/*
 * "+" ile gelen örnekler. Sayfada iki işaret durur:
 * - `sample`: sayfaya ya da satıra hiç dokunulmamış. Arama, harita, işler ve takvim onu görmez.
 * - `samples`: örneğin parçalarının ilk hâli. Değişmemiş parçalar buradan tanınır; değişen parça artık kullanıcınındır.
 * Hesap tablosunda hücreler yer değiştirebildiği için işaret hücrenin kendisindedir (`e`).
 */

export const isSample = (page: Page | undefined): boolean => (page?.style as { sample?: unknown } | null | undefined)?.sample === true;
export const samplesOf = (page: Page | undefined): SampleParts | undefined => (page?.style ? readStyle(page.style).samples : undefined);

/** Alanların sırası önemli değil; veritabanı onları harf sırasıyla verir. */
const plain = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(plain).join()}]`;
  if (typeof value !== "object" || value === null) return JSON.stringify(value) ?? "";
  const entries = Object.entries(value).filter(([, each]) => each !== undefined);
  return `{${entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, each]) => `${JSON.stringify(key)}:${plain(each)}`).join()}}`;
};

/** Kısa özet; iki ayrı 32 bitlik karma. */
export function printOf(value: unknown): string {
  const text = plain(value);
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const isPage = (content: unknown): content is StoredContent => typeof content === "object" && content !== null && Array.isArray((content as { blocks?: unknown }).blocks);
const own = ({ children: _, ...block }: StoredBlock) => block;
/** İçi boş satır; editör sona kendiliğinden ekler. */
const isBlank = ({ type, content, children, props }: StoredBlock) => type === "text" && !content?.length && !children?.length && !props;

/** Örneğin parçalarının ilk hâli. */
export function partsOf(content: Json): Record<string, string> {
  const parts: Record<string, string> = {};
  const visit = (block: StoredBlock) => {
    parts[block.id] = printOf(own(block));
    block.children?.forEach(visit);
  };
  if (isBoard(content)) for (const item of readItems(content.items)) parts[item.id] = printOf(item);
  else if (isPage(content)) content.blocks.forEach(visit);
  return parts;
}

type Cells = Record<string, { v?: unknown; f?: unknown; e?: unknown }>;
const sheetsIn = (content: { sheets: unknown }) => (Array.isArray(content.sheets) ? content.sheets : []) as ({ cells?: Cells; widths?: unknown } & Record<string, unknown>)[];

/** İçerikten dokunulmamış örnek parçaları çıkarır; kullanıcının yazdıkları ve değiştirdikleri kalır. */
export function ownContent(content: Json, { parts }: SampleParts): Json {
  if (isBoard(content)) {
    const items = readItems(content.items);
    const kept = new Set(items.filter((item) => parts[item.id] !== printOf(item)).map(({ id }) => id));
    // Kullanıcının oku, bağlı olduğu örnek kutu gidince yerinde kalır.
    return { ...(content as object), items: withArrows(items, kept) } as unknown as Json;
  }
  if (isSheets(content)) {
    const sheets = sheetsIn(content).map((sheet) => {
      const cells = Object.fromEntries(Object.entries(sheet.cells ?? {}).filter(([, cell]) => cell.e !== true));
      return { ...sheet, cells, ...(!Object.keys(cells).length && { widths: {} }) };
    });
    return { ...(content as object), sheets } as unknown as Json;
  }
  if (!isPage(content)) return content;
  const visit = (block: StoredBlock): StoredBlock[] => {
    const inside = block.children?.flatMap(visit) ?? [];
    if (parts[block.id] === printOf(own(block))) return inside;
    return [{ ...own(block), ...(inside.length && { children: inside }) }];
  };
  return { ...(content as object), blocks: content.blocks.flatMap(visit) } as unknown as Json;
}

/** İçerikte dokunulmamış örnek parça kaldı mı? */
export function hasSamples(content: Json, { parts }: SampleParts): boolean {
  if (isBoard(content)) return readItems(content.items).some((item) => parts[item.id] === printOf(item));
  if (isSheets(content)) return sheetsIn(content).some(({ cells }) => Object.values(cells ?? {}).some(({ e }) => e === true));
  const visit = (block: StoredBlock): boolean => parts[block.id] === printOf(own(block)) || (block.children?.some(visit) ?? false);
  return isPage(content) && content.blocks.some(visit);
}

/** Örnekten başka bir şey var mı? */
export function hasOwn(content: Json, parts: SampleParts): boolean {
  if (content === null) return false;
  const left = ownContent(content, parts);
  if (isBoard(left)) return left.items.length > 0;
  if (isSheets(left)) return sheetsIn(left).some(({ cells }) => Object.values(cells ?? {}).some(({ v, f }) => v !== undefined || f !== undefined));
  return isPage(left) && left.blocks.some((block) => !isBlank(block));
}

/** Temizlenen örneği, arada yazılanlara dokunmadan geri koyar. */
export function putBack(now: Json, before: Json): Json {
  if (now === null) return before;
  if (isBoard(now) && isBoard(before)) {
    const taken = new Set(now.items.map(({ id }) => id));
    return { ...(now as object), items: [...before.items.filter(({ id }) => !taken.has(id)), ...now.items] } as unknown as Json;
  }
  if (isSheets(now) && isSheets(before)) {
    const old = new Map(sheetsIn(before).map((sheet) => [sheet.id, sheet]));
    const sheets = sheetsIn(now).map((sheet) => {
      const was = old.get(sheet.id);
      return was ? { ...sheet, cells: { ...was.cells, ...sheet.cells }, widths: { ...(was.widths as object), ...(sheet.widths as object) } } : sheet;
    });
    return { ...(now as object), sheets } as unknown as Json;
  }
  if (!isPage(now) || !isPage(before)) return before;
  const taken = new Set<string>();
  const see = ({ id, children }: StoredBlock) => (taken.add(id), children?.forEach(see));
  const added = now.blocks.filter((block) => !isBlank(block));
  added.forEach(see);
  const visit = (block: StoredBlock): StoredBlock[] => {
    const inside = block.children?.flatMap(visit) ?? [];
    return taken.has(block.id) ? inside : [{ ...own(block), ...(inside.length && { children: inside }) }];
  };
  return { ...(now as object), blocks: [...before.blocks.flatMap(visit), ...added] } as unknown as Json;
}

/** Kopyada ve şablonda örnek işareti kalmaz; onu isteyen kullanıcının kendisidir. */
export function withoutSample(style: Json): Json {
  if (typeof style !== "object" || style === null || Array.isArray(style) || !("sample" in style || "samples" in style)) return style;
  const { sample: _, samples: __, ...rest } = style;
  return Object.keys(rest).length ? rest : null;
}
