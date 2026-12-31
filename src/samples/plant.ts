import { generateNKeysBetween } from "fractional-indexing";
import { DATABASE } from "../database/model";
import { HOMES, homesOf } from "../home/capture";
import { isSheets } from "../sheet/model";
import type { Json, Op, Page } from "../store/types";
import { Workspace } from "../store/workspace";
import { type SeedPage, swapIds } from "../templates/seed";
import { frameOf } from "./cells";
import { mentionsIn, orderOf, pagePrint, type StarterMark, starterParts } from "./starter";
import { printOf } from "./mark";

/*
 * Alanla birlikte gelen hazır takımın biçimi ve yazılması.
 *
 * Takım `Kit` ile (`src/templates/kit.ts`) kurulur; `pages`, `kit.pages`in kendisidir. Kişinin silmesi beklenmeyen her şeyin
 * kimliği `stays`e yazılır: ana sayfalar ve veritabanları, kalacak satırlar, `[K]` başlık ve yazı blokları, tahtanın kalacak
 * parçaları. Orada olmayan her sayfa, blok ve parça örnektir; dokunulmadıysa temizlenince gider. Açılır satır, çağrı kutusu ve
 * tablo tek parçadır. Hesap tablosunda örnek hücre `e: true` taşır; formüller ve başlıklar taşımaz. İşaretsiz gelen hücreler
 * takımın yapısı sayılır, sonradan yazılan her hücre kişinindir: onun satırındaki ve formülünün gösterdiği örnekler kalır.
 *
 *   const kit = new Kit(turkish, now);
 *   const [root, head] = [kit.add({ kind: "page", title: kit.say("Ders notu", "Lesson notes") }), kit.h(kit.say("Özet", "Summary"))];
 *   kit.finish(root, [head, kit.p(kit.say("Örnek satır.", "An example line."))]);
 *   return { id: "study-learn", pages: kit.pages, stays: [root, head.id] };
 *
 * Tarihlerde `remind` olmaz: örnek bildirim göndermez. Kalan bir parça, gidecek bir satıra bağlantı vermez; verirse satır hiç
 * gitmez. `checkStarter` bunlara bakar, her takımın sınamasında çağrılır.
 */
export interface StarterSet {
  /** Seçilen türün adı: `work`, `study-learn` gibi. */
  id: string;
  pages: readonly SeedPage[];
  stays: readonly string[];
  /** Hızlı notun iş ve etkinlik yazacağı sayfalar, takımdaki kimlikleriyle. */
  homes?: { task?: string; event?: string };
}

/** Kimlikleri verilmiş, yazılmayı bekleyen takım. Yeniden denemede aynısı yazılır; ikinci bir takım açılmaz. */
export interface PreparedStarter {
  ops: Op[];
  pages: Page[];
  contents: ReadonlyMap<string, Json>;
  homes: Record<string, string>;
  /** Takımdaki kimlikten yenisine. */
  ids: ReadonlyMap<string, string>;
}

/** Takımı bellekte kurar ve tek işlem bütünü olarak verir. `beside`, alanın en üst düzeydeki sayfalarıdır; takım onların sonuna gelir. */
export async function prepareStarter(set: StarterSet, beside: readonly Page[] = []): Promise<PreparedStarter> {
  const ids = new Map(set.pages.map(({ id }) => [id, crypto.randomUUID() as string]));
  const stays = new Set(set.stays);
  const now = Date.now();
  const places = generateNKeysBetween(beside.at(-1)?.position ?? null, null, set.pages.filter(({ parent }) => parent === null).length);
  const contents = new Map<string, Json>();
  let at = 0;
  const pages = set.pages.map(({ content, ...page }): Page => {
    const id = ids.get(page.id)!;
    // Özet, bağlantılar yeni kimliklerle yazıldıktan sonra alınır; önce alınsaydı hiç tutmazdı.
    const written = swapIds(content, ids);
    if (written !== null) contents.set(id, written);
    const made: Page = {
      pinned: false,
      locked: false,
      ...page,
      id,
      parent: page.parent === null ? null : ids.get(page.parent)!,
      position: page.parent === null ? places[at++]! : page.position,
      props: swapIds(page.props, ids),
      fields: swapIds(page.fields, ids),
      views: swapIds(page.views, ids),
      created_at: now,
      edited_at: now,
      trashed_at: null,
    };
    const exam = (made.props as Record<string, Json> | null)?.exam;
    const mark: StarterMark = { v: 1, set: set.id, id, keep: stays.has(page.id), print: pagePrint(made), parts: starterParts(written, stays), ...(written !== null && { text: true as const }), ...(!stays.has(page.id) && { order: orderOf(written) }), ...(isSheets(written) && { frame: frameOf(written) }), ...(exam !== undefined && { exam: printOf(exam) }) };
    return { ...made, style: { ...(made.style as object | null), starter: mark } as unknown as Json };
  });
  const ops: Op[] = [];
  const space = new Workspace({ pages: [], settings: {} }, { apply: async (each) => void ops.push(...each), content: async () => null });
  space.putPages(pages.map(({ id, ...page }) => ({ id, set: page })));
  for (const [id, content] of contents) space.putContent(id, content);
  const homes = swapIds({ ...set.homes }, ids) as Record<string, string>;
  if (Object.keys(homes).length) space.putSetting(HOMES, homes);
  await space.saver.flush();
  // Örnekler kişinin haftalık sayımına girmez.
  return { ops: ops.filter((op) => op.op !== "put" || op.table === "pages" || op.id === HOMES), pages, contents, homes, ids };
}

/** Takımı açık alana yazar. Kapalı alana `spaces.io.apply(alan, ops)` ile yazılır. İkinci kez çağrılırsa bir şey yapmaz. */
export function plantStarter(space: Workspace, { ops, pages, contents, homes }: PreparedStarter) {
  if (pages.some(({ id }) => space.page(id))) return;
  space.take({ pages, settings: {}, comments: [], contents: [], erased: { pages: [], comments: [], settings: [] } });
  for (const [id, content] of contents) space.adopt(id, content);
  space.saver.push(ops.filter((op) => op.op !== "put" || op.table === "pages"));
  // Kişinin seçtiği yer değişmez.
  if (Object.keys(homes).length) space.putSetting(HOMES, { ...homes, ...homesOf(space) });
}

/** Takımın biçim hataları; sağlamsa boş liste. */
export function checkStarter({ pages, stays, homes = {} }: StarterSet): string[] {
  const problems: string[] = [];
  const [ids, frame] = [new Set(pages.map(({ id }) => id)), new Set(stays)];
  const parts = new Set(pages.flatMap(({ content }) => (content === null ? [] : [...mentionsIn(content, new Set())])));
  for (const id of frame) if (!ids.has(id) && !parts.has(id)) problems.push(`stays içindeki ${id} takımda yok`);
  for (const id of Object.values(homes)) if (!ids.has(id)) problems.push(`homes içindeki ${id} takımda yok`);
  for (const page of pages) {
    const { id, title, kind, parent, props, fields, views, content } = page;
    if (JSON.stringify([props, fields]).includes('"remind":')) problems.push(`${title}: hatırlatma taşıyor`);
    if (!frame.has(id) && kind !== "page") problems.push(`${title}: ${kind} çöpe gidemez, stays içine yazılmalı`);
    if (kind === DATABASE && content !== null) problems.push(`${title}: veritabanının yazısı olmaz`);
    if (parent !== null && !ids.has(parent)) problems.push(`${title}: üst sayfası takımda yok`);
    if (!frame.has(id)) continue;
    const own = mentionsIn([props, fields, views, framed(content, frame)], new Set());
    for (const other of pages) if (!frame.has(other.id) && own.has(other.id)) problems.push(`${title}: kalan bir parça, gidecek "${other.title}" satırını gösteriyor`);
  }
  return problems;
}

/** İçeriğin yalnız kalacak blokları ve parçaları. */
function framed(content: Json, frame: ReadonlySet<string>): Json {
  const examples = starterParts(content, frame);
  const visit = (value: Json): Json => {
    if (Array.isArray(value)) return value.filter((each) => !(typeof each === "object" && each !== null && !Array.isArray(each) && typeof each.id === "string" && Object.hasOwn(examples, each.id))).map(visit);
    return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([name, each]) => [name, visit(each)])) : value;
  };
  return visit(content);
}
