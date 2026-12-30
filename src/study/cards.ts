import { dayDate, dayId } from "../editor/dates";
import type { StoredBlock, StoredInline } from "../editor/format";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { fold } from "../ui/Menu";

export interface Card {
  /** Aynı kart, yazısı düzeltilse de tekrar gününü korur. */
  id: string;
  front: string;
  back: string;
}

const MOST_TERM = 60;

type Titles = (page: string) => string;

const lineOf = (items: StoredInline[] = [], titles: Titles) =>
  items
    .map((item) => ("text" in item ? item.text : "page" in item ? titles(item.page) : item.date))
    .join("")
    .trim();

const TEXTS = new Set(["text", "bullet", "number", "quote", "callout", "todo"]);

/** Bloğun ve altındakilerin düz yazısı. */
function textOf(block: StoredBlock, titles: Titles): string {
  const rows = block.table?.rows.map((cells) => cells.map(({ content }) => lineOf(content, titles)).filter(Boolean).join(" · ")) ?? [];
  const tex = typeof block.props?.tex === "string" ? block.props.tex : "";
  return [lineOf(block.content, titles), tex, ...rows, ...(block.children ?? []).map((child) => textOf(child, titles))].filter(Boolean).join("\n");
}

/** Ayırıcının iki yanı boşlukludur; "e-posta" ya da "3-4" kart sayılmaz. */
const ONE_LINE = /^([^:\n?？]+?)(?::\s+|\s+(?:[-–—=→]|[-=]>)\s+)(\S[\s\S]*)$/;
const QUESTION = /^([^\n?？]+[?？])\s+(\S[\s\S]*)$/;

const asks = (text: string) => /[?？]$/.test(text);

/**
 * Sayfadaki kartlar: soru ile altındaki cevap, "kavram: anlam" satırı, açılır blok
 * ve iki sütunlu tablo. Aynı satırdaki "Soru? Cevap", "kavram - anlam", "kavram = anlam" ve
 * "kavram → anlam" da karttır.
 */
export function cardsOf(blocks: StoredBlock[], titles: Titles): Card[] {
  const cards: Card[] = [];
  const add = (id: string, front: string, back: string) => {
    if (front && back) cards.push({ id, front, back });
  };
  const visit = (list: StoredBlock[]) => {
    for (let i = 0; i < list.length; i++) {
      const block = list[i]!;
      const text = lineOf(block.content, titles);
      const children = block.children ?? [];
      const inside = children.map((child) => textOf(child, titles)).filter(Boolean).join("\n");
      if (block.type === "table") {
        const { rows = [], headerRows = 0 } = block.table ?? {};
        if (rows.length && rows.every((cells) => cells.length === 2)) {
          for (const cells of rows.slice(headerRows)) {
            const [front, back] = cells.map(({ content }) => lineOf(content, titles)) as [string, string];
            add(`${block.id}:${fold(front)}`, front, back);
          }
        }
        continue;
      }
      if (block.type === "toggle" || (block.type === "heading" && block.props?.isToggleable === true)) {
        if (inside) add(block.id, text, inside);
        continue;
      }
      if (asks(text) && (TEXTS.has(block.type) || block.type === "heading")) {
        if (inside) {
          add(block.id, text, inside);
          continue;
        }
        // Başlık sorusunun cevabı bir sonraki başlığa ya da soruya, satırınki yalnız altındaki satıra kadardır.
        const answer: string[] = [];
        let next = i + 1;
        for (; next < list.length; next++) {
          const other = list[next]!;
          const line = textOf(other, titles);
          if (other.type === "heading" || other.type === "divider" || asks(lineOf(other.content, titles))) break;
          if (line) answer.push(line);
          if (block.type !== "heading" && answer.length) {
            next++;
            break;
          }
        }
        if (answer.length) {
          add(block.id, text, answer.join("\n"));
          i = next - 1;
        }
        continue;
      }
      const [, term, meaning] = TEXTS.has(block.type) && block.type !== "todo" ? (ONE_LINE.exec(text) ?? QUESTION.exec(text) ?? []) : [];
      if (term && meaning && (term.length <= MOST_TERM || asks(term))) {
        add(block.id, term.trim(), [meaning.trim(), inside].filter(Boolean).join("\n"));
        continue;
      }
      visit(children);
    }
  };
  visit(blocks);
  // Tabloda aynı soru iki kez yazılmışsa ilki kalır.
  const seen = new Set<string>();
  return cards.filter(({ id }) => !seen.has(id) && seen.add(id));
}

/** Kart bildikçe bu aralıklarla, gün olarak yeniden sorulur. */
export const STEPS = [0, 1, 3, 7, 16, 35, 90] as const;
const TOP = STEPS.length - 1;

export type Answer = "forgot" | "hard" | "knew";
/**
 * Kaçıncı basamakta olduğu ve yeniden sorulacağı gün. Sınav gününe hazırlanırken son sorulduğu gün de yazılır;
 * boşsa kart yalnız o güne konmuştur, daha hiç sorulmamıştır ve son değer onu koyan sınavdır.
 */
export type Progress = [level: number, due: string, seen?: string, exam?: number];
export type PageProgress = Record<string, Progress>;

export const later = (today: string, days: number) => {
  const date = dayDate(today);
  date.setDate(date.getDate() + days);
  return dayId(date);
};

export function answered(old: Progress | undefined, answer: Answer, today: string): Progress {
  const level = old?.[0] ?? 0;
  if (answer === "forgot") return [0, today];
  // Zorlanılan kart basamak çıkmaz, bir öncekinin aralığıyla sorulur; en az bir gün sonra.
  if (answer === "hard") return [Math.max(1, level), later(today, STEPS[Math.max(1, level - 1)]!)];
  const next = Math.min(level + 1, TOP);
  return [next, later(today, STEPS[next]!)];
}

/** Sınav için bir güne konmuş, daha hiç sorulmamış kart. */
export const isWaiting = (progress: Progress | undefined) => progress?.[2] === "";
/** Bilinemeyip henüz öğrenilmemiş kart. */
export const isMissed = (progress: Progress | undefined) => progress?.[0] === 0 && !isWaiting(progress);

export const isDue = (progress: Progress | undefined, today: string) => !progress || progress[1] <= today;

/** Yüzde kaçı öğrenildi: her basamak yolun bir parçasıdır. */
export const learned = <C extends Card>(cards: C[], progress: (card: C) => Progress | undefined) =>
  cards.length ? Math.round((cards.reduce((sum, card) => sum + (progress(card)?.[0] ?? 0), 0) / (cards.length * TOP)) * 100) : 0;

const STUDY = "study";
/**
 * Sorulmamış kartın planı, yanıttan ayrı durur: kartın kimliğinin önünde bu yazı vardır. İki cihazın kayıtları anahtar anahtar birleşir;
 * aynı yere yazılsaydı geride kalan cihazın planı, öbüründe verilen yanıtın yerine geçerdi.
 */
const PLAN = "plan ";
/**
 * Yanıtı olup sayfada bulunamayan kartın işareti; bu da kendi anahtarındadır, yanıta dokunmaz. Bulunamadığı gün ve o andaki yanıtı yazar:
 * yanıt değiştiyse işaret geçmez. Günü hiç gelmez ki eski sürüm onu kart diye saymasın.
 */
const GONE = "gone ";
type Mark = [level: 0, due: typeof NEVER, since: string, was: number, wasDue: string];
const NEVER = "9999-12-31";
/** Sayfaya geri dönmeyen kartın yanıtı bu kadar gün saklanır. */
const KEEP_GONE = 90;

const isProgress = (value: unknown): value is Progress =>
  Array.isArray(value) && Number.isInteger(value[0]) && value[0] >= 0 && value[0] <= TOP && /^\d{4}-\d{2}-\d{2}$/.test(String(value[1]));

export function readStudy(value: Json | undefined): Record<string, PageProgress> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([page, cards]) => [page, Object.fromEntries(Object.entries(cards ?? {}).filter(([, each]) => isProgress(each))) as PageProgress]),
  );
}

const isGone = (saved: PageProgress, id: string) => {
  const [mark, now] = [saved[GONE + id] as Mark | undefined, saved[id]];
  return !!mark && !!now && mark[3] === now[0] && mark[4] === now[1];
};
/** Sayfalardaki kartların kayıtları, kimlikleriyle. Yanıtı olan kartın planı, sayfada bulunamayan kartın da bütünü dışarıda kalır; `all` ile o da gelir. */
export const studyOf = (space: Workspace, all = false): Record<string, PageProgress> =>
  Object.fromEntries(
    Object.entries(readStudy(space.setting(STUDY))).map(([page, saved]) => {
      const each: PageProgress = {};
      for (const [key, now] of Object.entries(saved)) {
        if (key.startsWith(GONE) || (!all && isGone(saved, key))) continue;
        const id = key.startsWith(PLAN) ? key.slice(PLAN.length) : key;
        if (key.startsWith(PLAN) === isWaiting(now) && (id === key || !saved[id])) each[id] = now;
      }
      return [page, each];
    }),
  );
/** Silinmiş sayfaların ve boşalanların kaydı kalmaz. */
const write = (space: Workspace, study: Record<string, PageProgress>) =>
  space.putSetting(STUDY, Object.fromEntries(Object.entries(study).filter(([page, each]) => space.page(page) && Object.keys(each).length)) as NonNullable<Json>);
/** Sorulmuş kartlar; sınavdan kalan plan, sınav yoksa yok sayılır. */
export const asked = (progress: PageProgress): PageProgress => Object.fromEntries(Object.entries(progress).filter(([, each]) => !isWaiting(each)));
export const progressOf = (space: Workspace, page: string): PageProgress => asked(studyOf(space, true)[page] ?? {});

/** Verilen sayfaların yanıtlarını ekler, planlarını değiştirir. Buraya verilmeyen yanıt silinmez: başka cihazda yazılmış yeni bir kartın olabilir. */
export function saveStudy(space: Workspace, progress: Record<string, PageProgress>) {
  const study = readStudy(space.setting(STUDY));
  for (const [page, each] of Object.entries(progress)) {
    const next: PageProgress = Object.fromEntries(Object.entries(study[page] ?? {}).filter(([key, now]) => !key.startsWith(PLAN) && !isWaiting(now)));
    for (const [id, now] of Object.entries(each)) {
      if (!isWaiting(now)) {
        if (next[id] === now) continue;
        next[id] = now;
        delete next[GONE + id];
      } else if (!next[id]) next[PLAN + id] = now;
    }
    study[page] = next;
  }
  write(space, study);
}

/**
 * Okunan sayfalarda bulunmayan kartları ayırır. Planları silinir; yanıtları yerinde durur, yalnız işaretlenir ve sayılmaz.
 * Yazı bu cihazda eski kalmış olabilir: kart yeniden görülünce ya da başka yerde yanıtlanınca işaret düşer. Uzun süre dönmeyenin yanıtı da silinir.
 * `known`: okumaya başlanırken bilinen kayıtlar; o sırada gelenlere bakılmaz.
 */
export function settleStudy(space: Workspace, cards: Record<string, Card[]>, known: Record<string, PageProgress>, today: string) {
  const study = readStudy(space.setting(STUDY));
  let changed = false;
  for (const [page, list] of Object.entries(cards)) {
    const saved = study[page];
    if (!saved) continue;
    const ids = new Set(list.map(({ id }) => id));
    const next = { ...saved };
    for (const key of Object.keys(saved)) {
      if (key.startsWith(GONE)) {
        const id = key.slice(GONE.length);
        if (ids.has(id) || !saved[id]) delete next[key];
      } else if (key.startsWith(PLAN)) {
        if (!ids.has(key.slice(PLAN.length)) && known[page]?.[key.slice(PLAN.length)]) delete next[key];
      } else if (ids.has(key)) continue;
      else if (!isGone(saved, key)) {
        if (known[page]?.[key]) next[GONE + key] = [0, NEVER, today, saved[key]![0], saved[key]![1]] satisfies Mark as unknown as Progress;
      } else if (saved[GONE + key]![2]! < later(today, -KEEP_GONE)) {
        delete next[key];
        delete next[GONE + key];
      }
    }
    const count = Object.keys(next).length;
    if (count === Object.keys(saved).length && Object.keys(next).every((key) => next[key] === saved[key])) continue;
    study[page] = next;
    changed = true;
  }
  if (changed) write(space, study);
}

/** Başka uygulamadan gelen kartların ilerlemesini ekler. */
export function bringProgress(space: Workspace, brought: Record<string, PageProgress>) {
  if (Object.keys(brought).length) saveStudy(space, brought);
}

export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
  }
  return mixed;
}

export interface Question<C extends Card = Card> {
  card: C;
  choices: string[];
}
const QUESTIONS = 10;
const CHOICES = 4;

const answersOf = (cards: Card[]) => [...new Map(cards.map(({ back }) => [fold(back), back])).values()];
export const canTest = (cards: Card[]) => answersOf(cards).length >= CHOICES;

export function makeTest<C extends Card>(cards: C[], random = Math.random): Question<C>[] {
  const answers = answersOf(cards);
  return shuffle(cards, random)
    .slice(0, QUESTIONS)
    .map((card) => {
      const others = shuffle(answers.filter((answer) => fold(answer) !== fold(card.back)), random).slice(0, CHOICES - 1);
      return { card, choices: shuffle([card.back, ...others], random) };
    });
}
