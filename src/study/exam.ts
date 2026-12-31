import { dayDate, dayId } from "../editor/dates";
import type { StoredContent } from "../editor/format";
import type { Translate } from "../i18n";
import { isSample } from "../samples/mark";
import { starterOf } from "../samples/starter";
import type { Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Answer, answered, asked, type Card, cardsOf, isDue, isWaiting, later, type PageProgress, type Progress, saveStudy, settleStudy, STEPS, studyOf } from "./cards";

/*
 * Sınav günü: sayfanın ve altındakilerin kartları sınava kadarki günlere dağılır. Tekrar düzeninin yerine geçmez, üstüne konur:
 * sınavdan sonraya düşen tekrar öne çekilmiş gösterilir, kaydı değişmez.
 */

/** Sınavın sayfası, günü ve planın başladığı gün. */
export interface Exam {
  page: string;
  day: string;
  from: string;
}
/** Sayfa sayfa kart kayıtları. */
export type Study = Record<string, PageProgress>;
/** Sayfa sayfa kartlar; okunmamış sayfa içinde olmaz. */
export type Cards = Record<string, Card[]>;

const EXAM = "exam";
const propsOf = (page: Page) => (page.props ?? {}) as Record<string, Json>;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dayDate(value).getTime());
const between = (from: string, to: string) => Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / 86_400_000);

/** Sayfanın kendi sınavı; günü geçmişse de verilir. */
export function readExam(page: Page | undefined): Exam | undefined {
  const saved = page && propsOf(page)[EXAM];
  if (!Array.isArray(saved) || !isDay(saved[0])) return undefined;
  const [day, from] = saved as [string, unknown];
  return { page: page!.id, day, from: isDay(from) && from < day ? from : later(day, -1) };
}
/** Sınav günü olmadan sayfanın değerleri. Sınav sayfanın kendisinindir; kopyasına ve şablonuna geçmez. */
export function withoutExam(props: Json): Json {
  if (typeof props !== "object" || props === null || Array.isArray(props) || !(EXAM in props)) return props;
  const { [EXAM]: _, ...rest } = props;
  return Object.keys(rest).length ? rest : null;
}
const putExam = (page: Page, exam: Json | undefined, empty: Json = null): Json => {
  const rest = withoutExam(page.props) ?? empty;
  return exam ? { ...(rest as object | null), [EXAM]: exam } : rest;
};
/** Sayfanın sınav konmuş ya da (gün verilmezse) kaldırılmış değerleri. */
export const withExam = (page: Page, today: string, day?: string): Json => putExam(page, day && [day, today]);

/** Sınava kalan gün; sınav günü 0. */
export const daysLeft = ({ day }: Exam, today: string) => between(today, day);
/** "Sınava 7 gün"; yarınsa ve bugünse kendi sözüyle. */
export function leftText(t: Translate, exam: Exam, today: string): string {
  const days = daysLeft(exam, today);
  return t(days === 0 ? "exam.today" : days === 1 ? "exam.tomorrow" : "exam.left", { days: String(days) });
}
const isActive = (exam: Exam | undefined, today: string): exam is Exam => !!exam && exam.day >= today;
/** Şablonun ve dokunulmamış örneğin kartları, üstteki sayfanın sınavına girmez. */
const isApart = (page: Page) => page.template || isSample(page);

/** Sayfanın hazırlandığı sınav: kendisininki, yoksa en yakın üst sayfanınki. Günü geçmiş sınav sayılmaz. */
export function examOf(space: Workspace, id: string, today: string): Exam | undefined {
  if (!space.isLive(id) || space.inTemplate(id)) return undefined;
  const seen = new Set<string>();
  for (let page = space.page(id); page && !seen.has(page.id); ) {
    const exam = readExam(page);
    if (isActive(exam, today)) return exam;
    if (isApart(page)) return undefined;
    seen.add(page.id);
    const up = space.parentOf(page);
    page = up === null ? undefined : space.page(up);
  }
  return undefined;
}

/** Sınavın kapsadığı sayfalar, ağaçtaki sırayla. Kendi sınavı olan alt sayfa altındakilerle birlikte dışarıda kalır; veritabanının satırları da sayfadır. */
export function pagesIn(space: Workspace, root: string, today: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const visit = (page: Page) => {
    if (seen.has(page.id)) return;
    seen.add(page.id);
    if (page.kind === "page") found.push(page.id);
    for (const child of space.children(page.id)) if (!isApart(child) && !isActive(readExam(child), today)) visit(child);
  };
  const page = space.page(root);
  if (page && space.isLive(root) && !space.inTemplate(root)) visit(page);
  return found;
}

/** Sayfaların kartları. Kayıtlar da okunanla uyuşur: silinen kart ana sayfada da sayılmaz. Okunamayan sayfa öbürlerini durdurmaz; adı `failed` içinde döner. */
export async function readCards(space: Workspace, pages: readonly string[], titles: (page: string) => string, today = dayId(new Date())): Promise<{ cards: Cards; failed: string[] }> {
  const known = studyOf(space);
  const found = await space.contentsOf(pages);
  const cards = Object.fromEntries(pages.flatMap((page) => (found.has(page) ? [[page, cardsOf((found.get(page) as unknown as StoredContent | null)?.blocks ?? [], titles)] as const] : [])));
  settleStudy(space, cards, known, today);
  return { cards, failed: pages.filter((page) => !found.has(page)) };
}

const MOST_FINAL = 3;
/** Yeni kartların son günü, son bakışın ilk günü ve sınavdan önceki gün. */
function shapeOf({ day, from }: Exam) {
  const days = between(from, day);
  const final = Math.min(MOST_FINAL, Math.max(1, Math.round(days / 5)));
  // Yeni kartlar günlerin ilk beşte üçündedir; gerisi tekrara kalır.
  const fresh = Math.max(1, Math.min(days - final, Math.ceil((days * 3) / 5)));
  return { final, lastFresh: later(from, fresh - 1), firstFinal: later(day, -final), last: later(day, -1) };
}
type Shape = ReturnType<typeof shapeOf>;

/** Her kart bir kez daha soruluyor mu? */
export const isFinalLook = (exam: Exam, today: string) => today >= shapeOf(exam).firstFinal && today < exam.day && between(exam.from, exam.day) > 1;

/** Son bakışın günü kartın kimliğinden çıkar: her cihazda aynıdır, başka kart yanıtlanınca değişmez. */
const mix = (text: string) => [...text].reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) | 0, 7) >>> 0;
function dueIn({ final, firstFinal, last }: Shape, page: string, id: string, [, due, seen]: Progress): string {
  return due > last && !(seen && seen >= firstFinal) ? later(firstFinal, mix(`${page} ${id}`) % final) : due;
}

const daysFrom = (from: string, to: string) => Array.from({ length: Math.max(0, between(from, to) + 1) }, (_, i) => later(from, i));

/**
 * Kartların sınava göre sorulacağı günler. Hiç sorulmamış kart en boş güne konur; günü kaçan ve başka sınavdan gelen de kalan günlere yeniden dağılır.
 * Okunmamış sayfanın yalnız kayıtlı kartları bilinir: ana sayfa içerik okumadan aynı sayıyı bulur.
 * `anew`: sınav yeni kondu ya da günü değişti; sorulmamışların hepsi baştan dağılır.
 */
export function planExam(space: Workspace, exam: Exam, today: string, cards: Cards = {}, anew = false): Study {
  const shape = shapeOf(exam);
  // Bu cihazın gördüğü kart, başka cihaz onu bulamamış olsa da kaydıyla girer.
  const [study, all] = [studyOf(space), studyOf(space, true)];
  const sign = mix(exam.page);
  const plan: Study = {};
  const loose: { page: string; id: string; due: string }[] = [];
  const fresh: typeof loose = [];
  const days = daysFrom(today, today <= shape.lastFresh ? shape.lastFresh : shape.last);
  const load = new Map(days.map((day) => [day, 0]));
  for (const page of pagesIn(space, exam.page, today)) {
    const saved = (cards[page] ? all : study)[page] ?? {};
    const mine: PageProgress = (plan[page] = {});
    for (const id of cards[page]?.map((card) => card.id) ?? Object.keys(saved)) {
      const old = saved[id];
      if (!old) fresh.push({ page, id, due: "" });
      else if (!isWaiting(old)) mine[id] = old[2] === undefined ? [old[0], dueIn(shape, page, id, old)] : [old[0], dueIn(shape, page, id, old), old[2]];
      else if (anew) fresh.push({ page, id, due: "" });
      else if (old[3] === sign && load.has(old[1])) {
        mine[id] = old;
        load.set(old[1], load.get(old[1])! + 1);
      } else loose.push({ page, id, due: old[1] });
    }
  }
  // Bunların sırası, sayfa okunmuş olsa da olmasa da aynıdır. Sınav günü yeni kart sorulmaz.
  loose.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.page < b.page ? -1 : a.page > b.page ? 1 : a.id < b.id ? -1 : 1));
  for (const { page, id } of [...loose, ...fresh]) {
    const day = days.length ? days.reduce((best, each) => (load.get(each)! < load.get(best)! ? each : best)) : later(exam.day, 1);
    load.set(day, (load.get(day) ?? 0) + 1);
    plan[page]![id] = [0, day, "", sign];
  }
  return plan;
}

/** Planda bir güne konan kartları yazar; değişen yoksa yazmaz. Öne çekilen tekrarın asıl günü de, bu arada başka yerde yanıtlanan kart da kayıttaki gibi kalır. */
export function savePlan(space: Workspace, plan: Study) {
  const study = studyOf(space);
  const changed = Object.entries(plan).flatMap(([page, each]) => {
    const placed = Object.entries(each).filter(([id, now]) => {
      const old = study[page]?.[id];
      return isWaiting(now) && (!old || (isWaiting(old) && (old[1] !== now[1] || old[3] !== now[3])));
    });
    return placed.length ? [[page, { ...study[page], ...Object.fromEntries(placed) }] as const] : [];
  });
  if (changed.length) saveStudy(space, Object.fromEntries(changed));
}

/** Yanıtlanan kartın yeni kaydı. `old` kayıttaki, `due` planda gösterilen günüdür. */
export function answeredFor(old: Progress | undefined, due: string | undefined, answer: Answer, today: string): Progress {
  const known = isWaiting(old) ? undefined : old;
  // Sınav için öne çekilmiş kart erken sorulmuştur; bilinirse basamak çıkmaz.
  const early = answer === "knew" && known && known[0] > 0 && due !== undefined && due < known[1];
  const [level, next] = early ? [known[0], later(today, STEPS[known[0]]!)] : answered(known, answer, today);
  return [level, next, today];
}
/** Yanıtı, planla birlikte yazar; başka cihazdan bu arada gelen kayıtların üstüne yazmaz. */
export function saveAnswer(space: Workspace, plan: Study, page: string, id: string, answer: Answer, today: string) {
  savePlan(space, plan);
  const saved = studyOf(space, true)[page] ?? {};
  saveStudy(space, { [page]: { ...saved, [id]: answeredFor(saved[id], plan[page]?.[id]?.[1], answer, today) } });
}

/** Sınavı kalkan sayfalarda, sorulmamış kartların planını siler. Üstteki sayfanın sınavına geçenlerinki kalır. */
export function dropPlan(space: Workspace, pages: readonly string[], today: string) {
  const study = studyOf(space);
  const changed = pages.filter((page) => study[page] && Object.values(study[page]).some(isWaiting) && !examOf(space, page, today));
  if (changed.length) saveStudy(space, Object.fromEntries(changed.map((page) => [page, asked(study[page]!)])));
}

/** Sınavı koyan, değiştiren ya da (gün verilmezse) kaldıran iş ve geri alınması. Sorulmamış kartların günleri de birlikte gelir gider; öğrenilenlere dokunmaz. `empty`, son alan da kalkınca yazılacak değerdir. */
export function examStep(space: Workspace, id: string, today: string, day: string | undefined, cards: Cards, empty: Json = null) {
  const before = propsOf(space.page(id)!)[EXAM];
  const pages = pagesIn(space, id, today);
  const study = studyOf(space);
  const old: Study = Object.fromEntries(pages.map((page) => [page, Object.fromEntries(Object.entries(study[page] ?? {}).filter(([, each]) => isWaiting(each)))]));
  const put = (exam: Json | undefined, set: { edited_at?: number } = {}) => space.putPages([{ id, set: { props: putExam(space.page(id)!, exam, empty), ...set } }]);
  return {
    redo: () => {
      if (!space.page(id)) return;
      // Gün konan başlangıç örneğine kişi dokunmuştur; depo bunu düzenlenme anından anlar.
      put(day && [day, today], day && starterOf(space.page(id)) ? { edited_at: Date.now() } : {});
      if (day) savePlan(space, planExam(space, readExam(space.page(id))!, today, cards, true));
      else dropPlan(space, pages, today);
    },
    undo: () => {
      if (!space.page(id)) return;
      put(before);
      // Dönülen sınavın, varsa üstteki sayfanınkinin, eski günleri geri gelir; bu arada verilen yanıtlar kalır.
      const now = studyOf(space);
      saveStudy(space, Object.fromEntries(pages.map((page) => [page, { ...old[page], ...asked(now[page] ?? {}) }])));
    },
  };
}

export interface Forecast {
  cards: number;
  days: number;
  /** Yeni kart sorulan günlerin en doluluğu ve bütün günlerin en doluluğu. */
  fresh: number;
  most: number;
}
/** Bütün kartlar bilinirse günlere düşen yük; kaydetmeden önce gösterilir. */
export function forecast(exam: Exam, plan: Study, saved: Study, today: string): Forecast {
  const shape = shapeOf(exam);
  const days = daysFrom(today, shape.last);
  const [all, fresh] = [new Map<string, number>(), new Map<string, number>()];
  const add = (to: Map<string, number>, day: string) => to.set(day, (to.get(day) ?? 0) + 1);
  let cards = 0;
  for (const [page, each] of Object.entries(plan)) {
    for (const [id, planned] of Object.entries(each)) {
      cards++;
      let due = planned[1] < today ? today : planned[1];
      let now = isWaiting(planned) ? planned : (saved[page]?.[id] ?? planned);
      if (isWaiting(now)) add(fresh, due);
      while (due <= shape.last) {
        add(all, due);
        now = answeredFor(now, due, "knew", due);
        due = dueIn(shape, page, id, now);
      }
    }
  }
  const top = (of: Map<string, number>) => Math.max(0, ...days.map((day) => of.get(day) ?? 0));
  return { cards, days: days.length, fresh: top(fresh), most: top(all) };
}

/** Bugünden sonra kart sorulacak ilk gün. */
export const nextDay = (plan: Study, today: string): string | undefined =>
  Object.values(plan)
    .flatMap((each) => Object.values(each).map(([, due]) => due))
    .reduce<string | undefined>((first, due) => (due > today && (!first || due < first) ? due : first), undefined);

export interface DuePage {
  page: string;
  count: number;
  /** Satır bir sınavınsa; sayı kapsamdaki bütün sayfalarındır. */
  exam?: Exam;
}
/** Bugün tekrar edilecek kartı olan sayfalar. Sınav, altındaki sayfalarla tek satırdır; yakın sınav başta durur. */
export function duePages(space: Workspace, today: string): DuePage[] {
  const taken = new Set<string>();
  const exams = space.livePages().flatMap((page): DuePage[] => {
    const exam = readExam(page);
    if (!isActive(exam, today)) return [];
    const plan = planExam(space, exam, today);
    for (const id of Object.keys(plan)) taken.add(id);
    return [{ page: page.id, exam, count: Object.values(plan).reduce((sum, each) => sum + countDue(each, today), 0) }];
  });
  const others = Object.entries(studyOf(space))
    .filter(([page]) => !taken.has(page) && space.isLive(page) && !space.inTemplate(page))
    .map(([page, cards]): DuePage => ({ page, count: countDue(asked(cards), today) }));
  return [...exams.sort((a, b) => (a.exam!.day < b.exam!.day ? -1 : a.exam!.day > b.exam!.day ? 1 : b.count - a.count)), ...others.sort((a, b) => b.count - a.count)].filter(({ count }) => count > 0);
}
const countDue = (progress: PageProgress, today: string) => Object.values(progress).filter((each) => isDue(each, today)).length;
