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
/** Kaçıncı basamakta olduğu ve yeniden sorulacağı gün. */
export type Progress = [level: number, due: string];
export type PageProgress = Record<string, Progress>;

const later = (today: string, days: number) => {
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

export const isDue = (progress: Progress | undefined, today: string) => !progress || progress[1] <= today;

/** Yüzde kaçı öğrenildi: her basamak yolun bir parçasıdır. */
export const learned = (cards: Card[], progress: PageProgress) =>
  cards.length ? Math.round((cards.reduce((sum, { id }) => sum + (progress[id]?.[0] ?? 0), 0) / (cards.length * TOP)) * 100) : 0;

const STUDY = "study";

const isProgress = (value: unknown): value is Progress =>
  Array.isArray(value) && Number.isInteger(value[0]) && value[0] >= 0 && value[0] <= TOP && /^\d{4}-\d{2}-\d{2}$/.test(String(value[1]));

export function readStudy(value: Json | undefined): Record<string, PageProgress> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([page, cards]) => [page, Object.fromEntries(Object.entries(cards ?? {}).filter(([, each]) => isProgress(each))) as PageProgress]),
  );
}

export const progressOf = (space: Workspace, page: string): PageProgress => readStudy(space.setting(STUDY))[page] ?? {};

/** Sayfada artık olmayan kartların ve silinmiş sayfaların günleri de temizlenir. */
export function saveProgress(space: Workspace, page: string, cards: Card[], progress: PageProgress) {
  const ids = new Set(cards.map(({ id }) => id));
  const kept = Object.fromEntries(Object.entries(progress).filter(([id]) => ids.has(id)));
  const all = Object.entries({ ...readStudy(space.setting(STUDY)), [page]: kept }).filter(([id, each]) => space.page(id) && Object.keys(each).length);
  space.putSetting(STUDY, Object.fromEntries(all));
}

/** Başka uygulamadan gelen kartların ilerlemesini ekler. */
export function bringProgress(space: Workspace, brought: Record<string, PageProgress>) {
  if (Object.keys(brought).length) space.putSetting(STUDY, { ...readStudy(space.setting(STUDY)), ...brought });
}

/** Bugün tekrar edilecek kartı olan sayfalar. */
export function duePages(space: Workspace, today: string): { page: string; count: number }[] {
  return Object.entries(readStudy(space.setting(STUDY)))
    .filter(([page]) => space.isLive(page) && !space.inTemplate(page))
    .map(([page, cards]) => ({ page, count: Object.values(cards).filter((each) => isDue(each, today)).length }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count);
}

export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const mixed = [...items];
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
  }
  return mixed;
}

export interface Question {
  card: Card;
  choices: string[];
}
const QUESTIONS = 10;
const CHOICES = 4;

const answersOf = (cards: Card[]) => [...new Map(cards.map(({ back }) => [fold(back), back])).values()];
export const canTest = (cards: Card[]) => answersOf(cards).length >= CHOICES;

export function makeTest(cards: Card[], random = Math.random): Question[] {
  const answers = answersOf(cards);
  return shuffle(cards, random)
    .slice(0, QUESTIONS)
    .map((card) => {
      const others = shuffle(answers.filter((answer) => fold(answer) !== fold(card.back)), random).slice(0, CHOICES - 1);
      return { card, choices: shuffle([card.back, ...others], random) };
    });
}
