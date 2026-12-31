import type { Commands } from "../commands";
import { dayId } from "../editor/dates";
import { ACTIVITY } from "../home/activity";
import { HOMES } from "../home/capture";
import { kindValue, SPACE_KIND } from "../spaces/own";
import type { Options, Starter } from "../starters/parts";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Progress, saveStudy } from "../study/cards";
import { pagesIn, planExam, readCards, readExam, savePlan } from "../study/exam";
import { type SeedPage, swapIds } from "../templates/seed";
import { type Area, kindOf } from "./area";

/*
 * Bir alanın dolu defteri. `books/` altında alan başına bir dosya vardır; her biri tek bir `book` verir. İki dil de aynı
 * dosyadadır: `kit.say("Türkçesi", "English")`. Sayfalar `Kit` ya da `StarterKit` ile kurulur, `pages` kit'in kendi listesidir:
 *
 *   export const book: WriteBook = (options) => {
 *     const kit = new StarterKit(options);              // options: turkish, now, touch (parmakla kullanımda tuş anlatılmaz)
 *     const start = kit.add({ kind: "page", title: kit.say("Buradan bak", "Look here first"), pinned: true, style: { uncounted: true } });
 *     kit.finish(start, [kit.p(kit.say("...", "..."))]);
 *     return { ...kit.done("work"), start };           // `done` yan yana duran sayfaları yazıldıkları sırayla dizer
 *   };
 *
 * Kimlikler yalnız defterin içinde geçerlidir, yazılırken yenilenir; aşağıdaki alanlarda da defterdeki kimlikler verilir.
 * Tarihler `kit.day(3)`, `kit.day(-2, "14:00")` gibi bugüne göredir. Sayfanın eski görünmesi için `kit.add`e `created_at` ve
 * `edited_at` verilir. Alanlar arasında bağlantı kurulmaz: her alan ayrı bir veritabanıdır. Alanın rengi, menüsü ve ana sayfası
 * türünden gelir, burada yazılmaz. `stays` ve örnek işareti burada okunmaz: bu defterde "Örnekleri temizle" yoktur.
 */
export interface Book {
  pages: readonly SeedPage[];
  /** Alan ilk açıldığında gelen sayfa. */
  start: string;
  /** Hızlı notun iş ve etkinlik yazdığı, günlük sayfaların açıldığı yer. */
  homes?: { task?: string; event?: string; daily?: string };
  /** Son otuz günde sırayla yazılmış görünen sayfalar: eğrelti, haftalık özet ve ısı haritası bunlarla dolar. */
  busy?: readonly string[];
  /**
   * Daha önce çalışılmış kartlar: sayfa, kartın blok kimliği, [basamak, sonraki gün]. Sınavı olan sayfaların kalan kartları
   * günlere kendiliğinden dağılır (`props: { exam: [sınav günü, başladığı gün] }`).
   */
  studied?: Readonly<Record<string, Readonly<Record<string, Progress>>>>;
  /** Alana özgü başka ayarlar; içindeki kimlikler de yenilenir. */
  settings?: Readonly<Record<string, NonNullable<Json>>>;
}
export type WriteBook = (options: Options) => Book;
/** GEÇİCİ: uygulamadaki kısa takım, ilk sayfasıyla açılır. */
export const short = (set: Starter): Book => ({ pages: set.pages, start: set.pages.find(({ parent }) => parent === null)!.id, ...(set.homes && { homes: set.homes }) });

const BUSY_DAYS = 30;

/** Defteri boş alana, uygulamanın kendi komutlarıyla yazar. */
export async function plantBook(space: Workspace, commands: Commands, area: Area, { pages, start, homes = {}, busy = [], studied = {}, settings = {} }: Book, now = new Date()) {
  const { ids } = commands.bring(pages);
  const real = (value: Json) => swapIds(value, ids) as NonNullable<Json>;
  const at = (id: string) => real(id) as string;
  for (const [name, value] of Object.entries(settings)) space.putSetting(name, real(value));
  space.putSetting(SPACE_KIND, kindValue(kindOf(area)));
  space.putSetting("recent", [at(start)]);
  if (Object.keys(homes).length) space.putSetting(HOMES, real(homes));
  if (busy.length) {
    const day = (ago: number) => dayId(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago));
    // Dört günde bir boş gün: her gün yazılmış bir ay inandırıcı durmaz.
    const days = Array.from({ length: BUSY_DAYS }, (_, ago) => ago).filter((ago) => ago > 0 && ago % 4 !== 3);
    space.putSetting(ACTIVITY, Object.fromEntries(days.map((ago) => [day(ago), { done: ago % 3, pages: { [at(busy[ago % busy.length]!)]: 1 + (ago % 4) } }])));
  }
  if (Object.keys(studied).length) saveStudy(space, Object.fromEntries(Object.entries(studied).map(([page, cards]) => [at(page), { ...cards }])));
  const today = dayId(now);
  for (const page of space.livePages()) {
    const exam = readExam(page);
    if (exam && exam.day >= today) savePlan(space, planExam(space, exam, today, (await readCards(space, pagesIn(space, page.id, today), () => "", today)).cards));
  }
}
