import { dayDate, dayId } from "../editor/dates";
import type { StoredBlock, StoredContent } from "../editor/format";
import type { Json, Page } from "../store/types";
import { shift } from "./formula";
import { type DateValue, type Field, type Repeat, valueOf } from "./model";

/** Tekrarın `count` birim sonrası. Hafta içi tekrarda cumartesi ve pazar sayılmaz. */
export function repeated(start: string, count: number, unit: Repeat["unit"]): string {
  if (unit !== "weekday") return shift(start, count, unit);
  const day = (dayDate(start.slice(0, 10)).getDay() + 6) % 7;
  // Hafta sonu başlayan tekrar cumadan sayılır; sıradaki gün pazartesi olur.
  const from = Math.min(day, 4);
  const turn = from + count;
  return shift(start, Math.floor(turn / 5) * 7 + (turn % 5) - day, "day");
}

/** Tekrarın bugünden önceye düşmeyen ilk günü; geç bitirilen iş geçmişte bir satır daha açmaz. */
export function nextDate(value: DateValue, { every, unit }: Repeat, now: Date): DateValue {
  const today = dayId(now);
  let start = value.start;
  // Hep ilk günden sayılır: 31 Ocak'tan iki ay sonrası 28 değil 31 Mart'tır.
  for (let turn = 1; turn < 10_000; turn++) {
    start = repeated(value.start, every * turn, unit);
    if (start.slice(0, 10) >= today) break;
  }
  const kept = { repeat: { every, unit }, ...(value.remind !== undefined && { remind: value.remind }) };
  if (!value.end) return { start, ...kept };
  const days = Math.round((dayDate(start.slice(0, 10)).getTime() - dayDate(value.start.slice(0, 10)).getTime()) / 86_400_000);
  return { start, end: shift(value.end, days, "day"), ...kept };
}

/** Biten işin kendisi (tekrarı kalkmış) ve bir sonraki satırın değerleri. Tekrarlanan tarihi yoksa `undefined`. */
export function nextTurn(row: Page, fields: Field[], now: Date): { done: Json; next: Json } | undefined {
  const done = { ...(row.props as Record<string, Json>) };
  const next = { ...done };
  let repeats = false;
  for (const field of fields) {
    if (field.type === "date") {
      const value = valueOf(row, field) as DateValue | undefined;
      if (!value?.repeat) continue;
      repeats = true;
      const { repeat, ...once } = value;
      done[field.id] = once;
      next[field.id] = nextDate(value, repeat, now) as Json;
    } else if (field.type === "check") delete next[field.id];
    else if (field.type === "status") {
      const first = field.options!.find((option) => !option.done);
      if (first) next[field.id] = first.id;
      else delete next[field.id];
    }
  }
  return repeats ? { done, next } : undefined;
}

/** Yazıdaki yapılacak kutularının hepsi boşalır. */
export function uncheck(content: StoredContent): StoredContent {
  const clear = (blocks: StoredBlock[]): StoredBlock[] =>
    blocks.map((block) => ({
      ...block,
      ...(block.props?.checked === true && { props: { ...block.props, checked: false } }),
      ...(block.children && { children: clear(block.children) }),
    }));
  return { ...content, blocks: clear(content.blocks) };
}

