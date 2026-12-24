import { useMemo } from "react";
import type { Page } from "../store/types";
import { rowsOf } from "./compute";
import { useDatabase } from "./host";
import { canPlace, type Field, type Value, type View } from "./model";
import { type Branch, branches, canGroup, type Group, groupRows } from "./query";

/** Tabloda ve listede alt alta duranlar: bölüm başlıkları ve satırlar. */
export type Line = { key: string } & (
  | { kind: "group"; group: Group; field: Field; depth: number; open: boolean; values: Record<string, Value>; settable: boolean }
  | ({ kind: "row"; home?: string } & Branch)
);
export type RowLine = Extract<Line, { kind: "row" }>;

const EMPTY: ReadonlySet<string> = new Set();

/** Kapatılmış bölümler ve alt görevler. Geri alma geçmişine karışmasın diye görünümden ayrı saklanır. */
export function useFolded(view: string): [ReadonlySet<string>, (key: string) => void] {
  const { space } = useDatabase();
  const id = `folded:${view}`;
  const saved = space.setting(id);
  const folded = useMemo(() => (Array.isArray(saved) ? new Set(saved as string[]) : EMPTY), [saved]);
  const toggle = (key: string) => {
    const next = new Set(folded);
    if (!next.delete(key)) next.add(key);
    space.putSetting(id, [...next]);
  };
  return [folded, toggle];
}

export const groupFields = (view: View, fields: Field[]): Field[] => {
  const find = (id: string | undefined) => fields.find((field) => field.id === id && canGroup(field));
  const first = find(view.group);
  const second = find(view.split);
  return [first, second === first ? undefined : second].filter((field) => field !== undefined);
};

/** Bölümün değeri yeni satıra yazılabilir mi? */
const settable = (field: Field, group: Group) => canPlace(field) && (group.key === "" || group.value !== undefined);

export function buildLines(rows: readonly Page[], all: readonly Page[], fields: Field[], by: Field[], language: string, folded: ReadonlySet<string>): Line[] {
  const [first, second] = by;
  if (!first) return branches(rows, all, fields, folded).map((branch) => ({ kind: "row", key: branch.row.id, ...branch }));
  const lines: Line[] = [];
  const put = (field: Field, list: readonly Page[], depth: number, above: string, values: Record<string, Value>, writable: boolean) => {
    for (const group of groupRows(list, field, language)) {
      // Durumun boş bölümü üst düzeyde görünür kalır ki oraya satır eklenebilsin.
      if (!group.rows.length && depth) continue;
      const key = `${above}/${field.id}:${group.key}`;
      const open = !folded.has(key);
      const inside = { ...values, ...(group.value !== undefined && { [field.id]: group.value }) };
      const canSet = writable && settable(field, group);
      lines.push({ kind: "group", key, group, field, depth, open, values: inside, settable: canSet });
      if (!open) continue;
      if (second && !depth) put(second, group.rows, 1, key, inside, canSet);
      else for (const row of group.rows) lines.push({ kind: "row", key: `${key}/${row.id}`, home: key, row, depth: 0 });
    }
  };
  put(first, rows, 0, "", {}, true);
  return lines;
}

export function useLines(database: string, view: View, fields: Field[], rows: Page[]) {
  const { space, language } = useDatabase();
  const [folded, toggle] = useFolded(view.id);
  const { version } = space;
  const lines = useMemo(
    () => buildLines(rows, rowsOf(space, database), fields, groupFields(view, fields), language, folded),
    [space, version, database, rows, fields, view, language, folded],
  );
  return { lines, folded, toggle };
}
