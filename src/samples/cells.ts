import { parse, type Ref, rewrite, tokenize } from "../sheet/parse";
import { type Area, areaOf, holds, MOST_ROWS, readArea } from "../sheet/ref";
import type { Json } from "../store/types";
import { printOf, sheetsIn } from "./mark";

/*
 * Hesap tablosunda hangi örnek hücre temizlenebilir? Araya satır girince hücreler ve formüller kayar; bu yüzden hiçbiri yerinden
 * tanınmaz. Örnek hücre işaretinden ve ilk hâlinden, takımın başlığı yazısından, takımın formülü de biçiminden ve hâlâ aynı örnek
 * hücreleri göstermesinden tanınır. Bunların dışındaki her dolu hücre kişinindir.
 */

type Cell = { v?: unknown; f?: unknown; e?: unknown };
const FORMULA = "=";
const isFull = ({ v, f }: Cell) => v !== undefined || f !== undefined;
const textOf = ({ f }: Cell) => (typeof f === "string" ? f : undefined);
const low = (name: unknown) => String(name).toLocaleLowerCase();

/** Takımla gelen başlıklar ve formüller: formülün kendisi (sekme adı yerine kimliğiyle), başlığın yazısının özeti. */
export function frameOf(content: Json): Record<string, string> {
  const sheets = sheetsIn(content as never);
  const ids = new Map(sheets.map(({ id, name }) => [low(name), String(id)]));
  const named = (ref: Ref): Ref => (ref.sheet === undefined ? ref : { ...ref, sheet: ids.get(low(ref.sheet)) ?? ref.sheet });
  return Object.fromEntries(
    sheets.flatMap(({ id, cells }) =>
      Object.entries(cells ?? {}).flatMap(([place, cell]) => (cell.e === true || !isFull(cell) ? [] : [[`${id} ${place}`, textOf(cell) === undefined ? printOf(cell.v) : rewrite(textOf(cell)!, named)]])),
    ),
  );
}

interface Pointed {
  sheet: string;
  area: Area;
}
const areaIn = ({ from, to = from }: Ref): Area => areaOf({ row: from.row ?? 0, col: from.col }, { row: to.row ?? MOST_ROWS - 1, col: to.col });

/** Formülün gösterdiği yerler ve adresleri çıkarılmış biçimi. Çözülemeyen formülde `undefined`. */
function readFormula(formula: string, home: string, sheetOf: (name: string) => string | undefined): { shape: string; points: Pointed[] } | undefined {
  try {
    const source = formula.slice(FORMULA.length);
    parse(source);
    const points: Pointed[] = [];
    let [shape, done] = ["", 0];
    for (const token of tokenize(source)) {
      if (token.type !== "ref") continue;
      const sheet = token.ref.sheet === undefined ? home : sheetOf(token.ref.sheet);
      if (sheet !== undefined) points.push({ sheet, area: areaIn(token.ref) });
      shape += `${source.slice(done, token.at)}\n`;
      done = token.end;
    }
    return { shape: shape + source.slice(done), points };
  } catch {
    return undefined;
  }
}

const count = (values: Iterable<string>) => {
  const all = new Map<string, number>();
  for (const value of values) all.set(value, (all.get(value) ?? 0) + 1);
  return all;
};

interface Spotted {
  key: string;
  sheet: string;
  row: number;
  col: number;
}
const spotted = (sheet: string, place: string): Spotted[] => {
  const area = readArea(place);
  return area ? [{ key: `${sheet} ${place}`, sheet, row: area.top, col: area.left }] : [];
};
const covers = (points: readonly Pointed[], { sheet, row, col }: Spotted) => points.some((point) => point.sheet === sheet && holds(point.area, { row, col }));

/** Kişinin satırındaki, kişinin formülünün doğrudan ya da başka formül üstünden gösterdiği örnekler kalır; emin olunamazsa hepsi kalır. */
export function clearExamples(content: Json, parts: Readonly<Record<string, string>>, frame: Readonly<Record<string, string>> = {}): { content: Json; gone: number } {
  const sheets = sheetsIn(content as never);
  const prints = new Set(Object.values(parts));
  const names = new Map(sheets.map(({ id, name }) => [low(name), String(id)]));
  const all = sheets.flatMap(({ id, cells }) =>
    Object.entries(cells ?? {}).flatMap(([place, cell]) =>
      isFull(cell)
        ? spotted(String(id), place).map((spot) => {
            const [formula, print] = [textOf(cell), printOf(cell)];
            return { ...spot, cell, print, example: cell.e === true && prints.has(print), formula, read: formula === undefined ? undefined : readFormula(formula, spot.sheet, (name) => names.get(low(name))) };
          })
        : [],
    ),
  );
  type Each = (typeof all)[number];

  // Takımın yapısı.
  const examples = all.filter(({ example }) => example);
  const left = count(examples.map(({ print }) => print));
  const [ids, first] = [new Set(names.values()), Object.entries(frame).map(([key, text]) => [key.split(" ") as [string, string], text] as const)];
  const firstParts = Object.entries(parts).flatMap(([key, print]) => spotted(...(key.split(" ") as [string, string])).map((spot) => ({ ...spot, print })));
  const built = new Set<Each>();
  const isTheirs = ({ example, cell }: Each) => !example && cell.e !== true;
  for (const id of ids) {
    const mine = all.filter((each) => each.sheet === id && isTheirs(each));
    const texts = first.filter(([[sheet]]) => sheet === id).map(([, text]) => text);
    const words = count(texts.filter((text) => !text.startsWith(FORMULA)));
    const now = mine.filter(({ formula }) => formula === undefined).map((each) => [each, printOf(each.cell.v)] as const);
    const seen = count(now.map(([, print]) => print));
    // Aynı yazı takımdakinden çok geçiyorsa hangisinin kişinin olduğu bilinmez.
    for (const [each, print] of now) if (seen.get(print)! <= (words.get(print) ?? 0)) built.add(each);
    const formulas = texts.flatMap((text) => {
      const read = text.startsWith(FORMULA) ? readFormula(text, id, (name) => name) : undefined;
      return read ? [{ shape: read.shape, shown: count(firstParts.filter((spot) => covers(read.points, spot)).map(({ print }) => print)) }] : [];
    });
    for (const each of mine) {
      const { read } = each;
      if (!read) continue;
      const shown = count(examples.filter((spot) => covers(read.points, spot)).map(({ print }) => print));
      const at = formulas.findIndex((old) => old.shape === read.shape && [...new Set([...old.shown.keys(), ...shown.keys()])].every((print) => (shown.get(print) ?? 0) === Math.min(old.shown.get(print) ?? 0, left.get(print) ?? 0)));
      if (at < 0) continue;
      formulas.splice(at, 1);
      built.add(each);
    }
  }

  // Kişinin hücreleri ve onlara bağlı olanlar.
  const own = all.filter((each) => !each.example && !built.has(each));
  const rows = new Set(own.map(({ sheet, row }) => `${sheet} ${row}`));
  const stays = new Set<Each>([...own, ...examples.filter(({ sheet, row }) => rows.has(`${sheet} ${row}`))]);
  const others = all.filter((each) => !stays.has(each));
  for (const each of stays) {
    if (each.formula === undefined) continue;
    if (!each.read) return { content, gone: 0 };
    for (const other of others) if (!stays.has(other) && covers(each.read.points, other)) stays.add(other);
  }

  const goes = new Set(examples.filter((each) => !stays.has(each)).map(({ key }) => key));
  if (!goes.size) return { content, gone: 0 };
  const cleared = sheets.map((sheet) => ({
    ...sheet,
    cells: Object.fromEntries(
      Object.entries(sheet.cells ?? {}).flatMap(([place, cell]) => {
        if (!goes.has(`${sheet.id} ${place}`)) return [[place, cell]];
        // Sayı gider, hücrenin biçimi yapının parçasıdır.
        const { v: _, f: __, e: ___, ...look } = cell;
        return Object.keys(look).length ? [[place, look]] : [];
      }),
    ),
  }));
  return { content: { ...(content as object), sheets: cleared } as unknown as Json, gone: goes.size };
}
