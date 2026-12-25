import type { FieldType, ViewType } from "../database/model";
import type { StoredBlock } from "../editor/format";
import type { TagColor } from "../store/look";
import type { Kit } from "./kit";
import type { Shelf, Template } from "./library";

/*
 * Şablonları kısa yazma biçimi. Her yazı "Türkçe ~ English" çiftidir; ~ yoksa iki dilde aynıdır.
 *
 * Sayfanın yazısı, satır satır:
 *   # başlık    ## küçük başlık    - madde    [] iş    1. adım    > alıntı    + açılır bölüm
 *   ! 💡 green renkli kutu         = hücre | hücre (tablo satırı)    @ veritabanı
 *   { sütunları açar, bir sonraki sütun için ; ve kapatmak için }    boş satır: boş paragraf
 *
 * Alan: "tür; ad; ek". Ek, seçeneklerde "ad:renk" listesidir (sondaki ! bitmiş sayılır),
 * sayıda biçim, formülde formül ve biçimdir. "steps" hazır Yapılacak / Yapılıyor / Bitti durumudur.
 * Görünüm: "table sort:due sum:cost=sum", "board by:state", "chart by:kind chart:ring measure:sum of:cost".
 * Satır değerleri: seçenekte sırası, tarihte bugünden kaç gün sonra olduğu ("2 09:00" saatlidir).
 */
export interface Sheet {
  name: string;
  fields: Record<string, string>;
  views: string[];
  rows?: [title: string, values?: Record<string, number | string | boolean | number[]>, text?: string][];
}
export type Sketch = [id: string, icon: string, color: TagColor, second: TagColor, words: string, name: string, about: string, text: string, base?: Sheet];

const STEPS = "status; Durum ~ Status; Yapılacak ~ To do:gray, Yapılıyor ~ In progress:blue, Bitti ~ Done:green!";
const pair = (text: string): [string, string] => {
  const [tr = "", en = tr] = text.split("~").map((part) => part.trim());
  return [tr, en];
};

function blocksOf(kit: Kit, text: string, base: () => StoredBlock): StoredBlock[] {
  const say = (part: string) => kit.say(...pair(part));
  const top: StoredBlock[] = [];
  let out = top;
  let columns: StoredBlock[][] = [];
  let rows: string[][] = [];
  const endTable = () => {
    if (rows.length) out.push(kit.table(rows));
    rows = [];
  };
  for (const raw of text.replace(/^\n|\n\s*$/g, "").split("\n")) {
    const line = raw.trim();
    const [mark = "", ...rest] = line.split(" ");
    const words = rest.join(" ");
    if (mark !== "=") endTable();
    if (mark === "=") rows.push(words.split("|").map(say));
    else if (mark === "{") (columns = [[]]), (out = columns[0]!);
    else if (mark === ";") columns.push((out = []));
    else if (mark === "}") (out = top).push(kit.cols(...columns));
    else if (mark === "@") out.push(base());
    else if (mark === "#") out.push(kit.h(say(words)));
    else if (mark === "##") out.push(kit.h(say(words), 3));
    else if (mark === "-") out.push(kit.li(say(words)));
    else if (mark === "[]") out.push(kit.todo(say(words)));
    else if (mark === "1.") out.push(kit.step(say(words)));
    else if (mark === ">") out.push(kit.quote(say(words)));
    else if (mark === "+") out.push(kit.fold(say(words), kit.p()));
    else if (mark === "!") out.push(kit.tip(rest[0]!, rest[1] as TagColor, say(rest.slice(2).join(" "))));
    else out.push(kit.p(say(line)));
  }
  endTable();
  return top;
}

function baseOf(kit: Kit, root: string, icon: string, color: TagColor, { name, fields, views, rows = [] }: Sheet): StoredBlock {
  const say = (part: string) => kit.say(...pair(part));
  const money = kit.turkish ? "try" : "usd";
  const columns = Object.fromEntries(
    Object.entries(fields).map(([key, spec]) => {
      const [type = "", title = "", extra = "", format = ""] = (spec === "steps" ? STEPS : spec).split(";").map((part) => part.trim());
      const choices = ["status", "select", "multi"].includes(type)
        ? extra.split(",").map((part): [string, TagColor, true?] => {
            const at = part.lastIndexOf(":");
            const [tone, done] = [part.slice(at + 1).replace("!", ""), part.endsWith("!")];
            return done ? [say(part.slice(0, at)), tone as TagColor, true] : [say(part.slice(0, at)), tone as TagColor];
          })
        : undefined;
      const shape = type === "formula" ? format : type === "number" ? extra : "";
      const more = { ...(type === "formula" && { formula: extra }), ...(shape && { format: shape === "money" ? money : shape }) };
      return [key, { type: type as FieldType, name: say(title), ...(choices && { choices }), more }];
    }),
  );
  return kit.base(root, {
    name: say(name),
    icon,
    color,
    fields: columns as Parameters<Kit["base"]>[1]["fields"],
    views: views.map((spec) => {
      const [type, ...parts] = spec.split(" ");
      const view: Record<string, unknown> = { type: type as ViewType };
      const sums: Record<string, string> = {};
      for (const part of parts) {
        const [key = "", value = ""] = part.split(":");
        if (key === "sum") Object.assign(sums, Object.fromEntries([value.split("=")]));
        else view[key] = key === "desc" ? true : value;
      }
      return { ...view, sums } as unknown as Parameters<Kit["base"]>[1]["views"][number];
    }),
    rows: rows.map(([title, values = {}, text]) => [
      say(title),
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => {
          const { type, choices } = columns[key]!;
          const pick = (at: number) => choices![at]![0];
          if (choices) return [key, Array.isArray(value) ? value.map(pick) : pick(value as number)];
          if (type !== "date") return [key, typeof value === "string" ? say(value) : (value as number)];
          const [after, time] = String(value).split(" ");
          return [key, kit.day(Number(after), time)];
        }),
      ),
      ...(text ? [blocksOf(kit, text, () => kit.p())] : []),
    ]) as unknown as NonNullable<Parameters<Kit["base"]>[1]["rows"]>,
  });
}

export const sketches = (shelf: Shelf, list: Sketch[]): Template[] =>
  list.map(([id, icon, color, second, words, name, about, text, base]) => ({
    id, shelf, icon, color, second, words, name: pair(name), about: pair(about),
    build: (kit, root) => blocksOf(kit, text, () => baseOf(kit, root, icon, color, base!)),
  }));
