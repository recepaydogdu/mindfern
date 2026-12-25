import { generateNKeysBetween } from "fractional-indexing";
import { DATABASE, type Field, type FieldType, newId, newView, type Option, type View, type ViewType } from "../database/model";
import { dayId } from "../editor/dates";
import type { StoredBlock, StoredInline } from "../editor/format";
import type { TagColor } from "../store/look";
import type { Json } from "../store/types";
import type { Seed, SeedPage } from "./seed";

type Choice = [name: string, color: TagColor, done?: true];
interface Column {
  type: FieldType;
  name: string;
  choices?: Choice[];
  more?: Partial<Field>;
}
type Cell = string | number | boolean | string[] | { start: string; end?: string; repeat?: Json };
interface Base {
  name: string;
  icon: string;
  color: TagColor;
  fields: Record<string, Column>;
  /** `by`, `group`, `sort` ve `of` alanın buradaki adıdır. */
  views: ({ type: ViewType; name?: string; by?: string; group?: string; sort?: string; desc?: true; of?: string; sums?: Record<string, string> } & Partial<Pick<View, "chart" | "measure" | "scale">>)[];
  /** İlk değer satırın adı, ikincisi alanları, üçüncüsü yazısı. */
  rows?: [title: string, values?: Record<string, Cell>, text?: StoredBlock[]][];
}

/** Hazır şablonları kısa yazmaya yarayan parçalar. */
export class Kit {
  readonly pages: SeedPage[] = [];
  constructor(
    readonly turkish: boolean,
    private readonly now: Date,
  ) {}

  /** Kullanılan dildeki yazı. */
  say = (tr: string, en: string) => (this.turkish ? tr : en);
  day = (after: number, time = "") => dayId(new Date(this.now.getFullYear(), this.now.getMonth(), this.now.getDate() + after)) + (time && `T${time}`);

  private block = (type: string, text?: string | StoredInline[], props?: Record<string, Json>, children?: StoredBlock[]): StoredBlock => ({
    id: newId(),
    type,
    ...(props && { props }),
    ...(text && { content: typeof text === "string" ? inline(text) : text }),
    ...(children?.length && { children }),
  });
  p = (text = "") => this.block("text", text);
  h = (text: string, level: 1 | 2 | 3 = 2) => this.block("heading", text, { level });
  todo = (text: string, done = false) => this.block("todo", text, done ? { done } : undefined);
  li = (text: string, ...inside: StoredBlock[]) => this.block("bullet", text, undefined, inside);
  step = (text: string) => this.block("number", text);
  quote = (text: string) => this.block("quote", text);
  tip = (emoji: string, background: TagColor, text: string) => this.block("callout", text, { icon: JSON.stringify({ emoji }), background });
  fold = (title: string, ...inside: StoredBlock[]) => this.block("toggle", title, undefined, inside);
  line = () => this.block("divider");
  cols = (...columns: StoredBlock[][]) => this.block("columns", undefined, undefined, columns.map((inside) => this.block("column", undefined, undefined, inside)));
  table = (rows: string[][], columns: (number | null)[] = rows[0]!.map(() => null)): StoredBlock => ({
    id: newId(),
    type: "table",
    table: { columns, headerRows: 1, rows: rows.map((cells) => cells.map((text) => ({ content: text ? inline(text) : [] }))) },
  });

  add(page: Partial<SeedPage> & Pick<SeedPage, "title" | "kind">): string {
    const id = page.id ?? crypto.randomUUID();
    this.pages.push({ icon: null, cover: null, parent: null, position: "a0", props: null, fields: null, views: null, style: null, template: false, content: null, ...page, id });
    return id;
  }

  /** Sayfanın içinde duran veritabanı. */
  base = (root: string, { name, icon, color, fields, views, rows = [] }: Base): StoredBlock => {
    const columns = new Map(
      Object.entries(fields).map(([key, { type, name, choices, more }]) => {
        const options = choices?.map(([name, color, done]): Option => ({ id: newId(), name, color, ...(done && { done }) }));

        return [key, { id: newId(), name, type, ...(options && { options }), ...more } as Field] as const;
      }),
    );
    const idOf = (key?: string) => (key ? columns.get(key)?.id : undefined);
    for (const field of columns.values()) if (field.formula) field.formula = field.formula.replace(/\{(\w+)\}/g, (_, key: string) => `[#${idOf(key)}]`);
    const id = this.add({
      kind: DATABASE,
      title: name,
      icon: { name: icon, color },
      parent: root,
      position: generateNKeysBetween(null, null, this.pages.length + 1).at(-1)!,
      fields: [...columns.values()] as unknown as Json,
      views: views.map(({ type, name = "", by, group, sort, desc, of, sums = {}, ...rest }) => ({
        ...newView(type, idOf(by)),
        ...rest,
        name,
        ...(group && { group: idOf(group) }),
        ...(of && { of: idOf(of) }),
        sorts: sort ? [{ field: idOf(sort)!, ...(desc && { desc }) }] : [],
        sums: Object.fromEntries(Object.entries(sums).map(([key, sum]) => [idOf(key)!, sum])),
      })) as unknown as Json,
    });
    const places = generateNKeysBetween(null, null, rows.length);
    rows.forEach(([title, values = {}, text], i) =>
      this.add({
        kind: "page",
        title,
        parent: id,
        position: places[i]!,
        props: Object.fromEntries(
          Object.entries(values).map(([key, value]) => {
            const field = columns.get(key)!;
            const option = (name: string) => field.options!.find((each) => each.name === name)!.id;
            if (field.type === "date" && typeof value === "string") return [field.id, { start: value }];
            if (!field.options) return [field.id, value];
            return [field.id, Array.isArray(value) ? value.map(option) : option(value as string)];
          }),
        ) as Json,
        content: text ? ({ v: 1, blocks: text } as unknown as Json) : null,
      }),
    );
    return this.block("database", undefined, { page: id });
  };

  finish = (root: string, blocks: StoredBlock[]): Seed => {
    this.pages.find(({ id }) => id === root)!.content = { v: 1, blocks } as unknown as Json;
    return { pages: this.pages };
  };
}

/** `**kalın**` yazılan yer kalın olur. */
const inline = (text: string): StoredInline[] =>
  text.split("**").flatMap((part, i): StoredInline[] => (part ? [{ text: part, ...(i % 2 === 1 && { bold: true as const }) }] : []));
