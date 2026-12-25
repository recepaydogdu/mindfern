import { fold } from "../ui/Menu";
import type { Node } from "./parse";
import { boolText, fromSerial, isSerial, Problem, problem, readTyped, serial, serialNow, show, tidy, type Value } from "./value";

/** Aralık ya da dizi. `used` dışındaki hücreler kesinlikle boştur. */
export interface Matrix {
  rows: number;
  cols: number;
  used: { rows: number; cols: number };
  at: (row: number, col: number) => Value;
}
export type Result = Value | Matrix;
export const isMatrix = (value: Result): value is Matrix => typeof value === "object" && value !== null && "rows" in value;

export interface Env {
  language: string;
  now: Date;
}
/** İşlevin bir değeri; okunana kadar hesaplanmaz, böylece IF yalnız gereken yanı çalıştırır. */
export interface Arg {
  node: Node;
  read: () => Result;
}

const fail = (code: Parameters<typeof problem>[0]): never => {
  throw problem(code);
};
const lower = (text: string, language: string) => text.toLocaleLowerCase(language);

/** Tek değer bekleyen yerde bir hücrelik aralık o hücredir. Hata olduğu gibi fırlatılır. */
export function scalar(value: Result): Exclude<Value, Problem> {
  const one = isMatrix(value) ? (value.rows === 1 && value.cols === 1 ? value.at(0, 0) : problem("#VALUE!")) : value;
  if (one instanceof Problem) throw one;
  return one;
}
export function toNumber(value: Result, language: string): number {
  const one = scalar(value);
  if (typeof one === "number") return one;
  if (one === null) return 0;
  if (typeof one === "boolean") return Number(one);
  const { value: read } = readTyped(one, language);
  return typeof read === "number" ? read : fail("#VALUE!");
}
export function toText(value: Result, language: string): string {
  const one = scalar(value);
  return typeof one === "boolean" ? boolText(one, language) : show(one, "auto", language);
}
function toBool(value: Result): boolean {
  const one = scalar(value);
  if (typeof one !== "string") return !!one;
  const { value: read } = readTyped(one, "en");
  return typeof read === "boolean" ? read : fail("#VALUE!");
}

/** Excel'in sırası: sayılar, yazılar, doğru/yanlış. Boş hücre karşısındakinin boş hâli sayılır. */
export function compare(a: Exclude<Value, Problem>, b: Exclude<Value, Problem>, language: string): number {
  const blank = (other: typeof a) => (typeof other === "string" ? "" : typeof other === "boolean" ? false : 0);
  const [x, y] = [a ?? blank(b), b ?? blank(a)];
  const rank = (value: typeof x) => (typeof value === "number" ? 0 : typeof value === "string" ? 1 : 2);
  if (rank(x) !== rank(y)) return rank(x) - rank(y);
  if (typeof x === "string") {
    const [p, q] = [lower(x, language), lower(y as string, language)];
    return p === q ? 0 : p.localeCompare(q, language) || (p < q ? -1 : 1);
  }
  if (typeof x === "number") return tidy(x) === tidy(y as number) ? 0 : x - (y as number);
  return Number(x) - Number(y);
}

function* cells(matrix: Matrix): Generator<Value> {
  const [rows, cols] = [Math.min(matrix.rows, matrix.used.rows), Math.min(matrix.cols, matrix.used.cols)];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) yield matrix.at(row, col);
}

/** Aralıkta yalnız sayılar alınır; doğrudan yazılan değer sayıya çevrilir. */
function numbers(args: Arg[], { language }: Env): number[] {
  const found: number[] = [];
  for (const { read } of args) {
    const value = read();
    if (!isMatrix(value)) {
      if (value !== null) found.push(toNumber(value, language));
      continue;
    }
    for (const cell of cells(value)) {
      if (cell instanceof Problem) throw cell;
      if (typeof cell === "number") found.push(cell);
    }
  }
  return found;
}
const sum = (list: number[]) => list.reduce((total, each) => total + each, 0);
/** Sayı yoksa Excel gibi 0. */
const extreme = (list: number[], pick: (a: number, b: number) => number) => (list.length ? list.reduce((a, b) => pick(a, b)) : 0);
const average = (list: number[]) => (list.length ? sum(list) / list.length : fail("#DIV/0!"));
const range = (arg: Arg): Matrix => {
  const value = arg.read();
  if (isMatrix(value)) return value;
  if (value instanceof Problem) throw value;
  return { rows: 1, cols: 1, used: { rows: 1, cols: 1 }, at: () => value };
};

function pattern(text: string): RegExp {
  let source = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === "~" && "*?~".includes(text[i + 1] ?? "-")) source += `\\${text[++i]}`;
    else source += char === "*" ? "[^]*" : char === "?" ? "[^]" : char.replace(/[.+^${}()|[\]\\/-]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "u");
}
const same = (wanted: string, language: string) => {
  const small = lower(wanted, language);
  if (!/[*?~]/.test(small)) return (value: string) => lower(value, language) === small;
  const shape = pattern(small);
  return (value: string) => shape.test(lower(value, language));
};

/** ">5", "<>elma", "a*" gibi ölçütler. */
function criterion(arg: Arg, { language }: Env): (value: Value) => boolean {
  const wanted = scalar(arg.read());
  if (typeof wanted !== "string") return (value) => !(value instanceof Problem) && value !== null && typeof value === typeof (wanted ?? 0) && compare(value, wanted, language) === 0;
  const [, mark = "", rest = ""] = /^(<>|<=|>=|=|<|>)?([^]*)$/.exec(wanted)!;
  const { value: goal } = readTyped(rest, language);
  if (mark === "" || mark === "=" || mark === "<>") {
    const matches = same(rest, language);
    const equal = (value: Value) => {
      if (value instanceof Problem) return false;
      if (rest === "") return value === null || (mark === "" && value === "");
      if (typeof goal === "string") return typeof value === "string" && matches(value);
      return typeof value === typeof goal ? compare(value, goal as number, language) === 0 : typeof value === "string" && matches(value);
    };
    return mark === "<>" ? (value) => !equal(value) : equal;
  }
  return (value) => {
    if (value === null || value instanceof Problem || goal === null || goal instanceof Problem || typeof value !== typeof goal) return false;
    const order = compare(value, goal, language);
    return mark === "<" ? order < 0 : mark === ">" ? order > 0 : mark === "<=" ? order <= 0 : order >= 0;
  };
}

/** Ölçütlerin hepsine uyan yerler. `pairs`: aralık, ölçüt, aralık, ölçüt… */
function* matching(pairs: Arg[], env: Env, size?: Matrix): Generator<[number, number]> {
  if (pairs.length % 2) fail("#ERROR!");
  const tests = Array.from({ length: pairs.length / 2 }, (_, i) => ({ area: range(pairs[2 * i]!), test: criterion(pairs[2 * i + 1]!, env) }));
  const { rows, cols } = tests[0]!.area;
  if ([...tests.map(({ area }) => area), ...(size ? [size] : [])].some((area) => area.rows !== rows || area.cols !== cols)) fail("#VALUE!");
  // Kullanılmayan satırlar ancak boşa uyan ölçütte gerekir.
  const blank = tests.every(({ test }) => test(null));
  const lastRow = blank ? rows : Math.min(rows, Math.max(...tests.map(({ area }) => area.used.rows)));
  for (let row = 0; row < lastRow; row++) for (let col = 0; col < cols; col++) if (tests.every(({ area, test }) => test(area.at(row, col)))) yield [row, col];
}
const picked = (values: Matrix, places: Iterable<[number, number]>) =>
  [...places].flatMap(([row, col]) => {
    const value = values.at(row, col);
    if (value instanceof Problem) throw value;
    return typeof value === "number" ? [value] : [];
  });

/** On tabanında kaydırır; 1,005 gibi sayılar ikilik yazım yüzünden yanlış yuvarlanmaz. */
function digits(value: number, places: number, round: (value: number) => number): number {
  const move = (number: number, by: number) => {
    const [base, power = "0"] = String(number).split("e");
    return Number(`${base}e${Number(power) + by}`);
  };
  const size = Math.trunc(places);
  return Math.sign(value) * move(round(move(Math.abs(tidy(value)), size)), -size) || 0;
}

const line = (area: Matrix) => (area.cols === 1 ? { length: area.rows, used: area.used.rows, at: (i: number) => area.at(i, 0) } : area.rows === 1 ? { length: area.cols, used: area.used.cols, at: (i: number) => area.at(0, i) } : fail("#VALUE!"));
type Line = ReturnType<typeof line> & object;

/** Sıradaki yeri. 0: tam eşleşme, 1: küçük eşit en büyüğü, -1: büyük eşit en küçüğü. */
function find(wanted: Exclude<Value, Problem>, list: Line, mode: number, { language }: Env, { wild = mode === 0, backwards = false } = {}): number {
  const length = Math.min(list.length, list.used);
  const matches = wild && typeof wanted === "string" ? same(wanted, language) : undefined;
  let best = -1;
  let bestValue: Exclude<Value, Problem> = null;
  for (let step = 0; step < length; step++) {
    const i = backwards ? length - 1 - step : step;
    const value = list.at(i);
    if (value === null || value instanceof Problem || typeof value !== typeof (wanted ?? 0)) continue;
    if (matches ? matches(value as string) : compare(value, wanted, language) === 0) return i;
    if (!mode) continue;
    const order = compare(value, wanted, language);
    if (mode > 0 ? order < 0 : order > 0) {
      const closer = best < 0 || (mode > 0 ? compare(value, bestValue, language) > 0 : compare(value, bestValue, language) < 0);
      if (closer) [best, bestValue] = [i, value];
    }
  }
  return best >= 0 ? best : fail("#N/A");
}
const part = (area: Matrix, row: number | undefined, col: number | undefined): Result => {
  if (row !== undefined && col !== undefined) return area.at(row, col);
  const top = row ?? 0;
  const left = col ?? 0;
  return {
    rows: row === undefined ? area.rows : 1,
    cols: col === undefined ? area.cols : 1,
    used: { rows: row === undefined ? area.used.rows : 1, cols: col === undefined ? area.used.cols : 1 },
    at: (r, c) => area.at(top + r, left + c),
  };
};

type Run = (args: Arg[], env: Env) => Result;
export interface SheetFunction {
  en: string;
  tr: string;
  /** Eski ya da başka yazılışları. */
  also?: string[];
  min: number;
  max: number;
  group: "basic" | "number" | "text" | "date" | "lookup";
  run: Run;
}

const ANY = 255;
const num = (arg: Arg | undefined, env: Env, fallback = 0) => (arg ? toNumber(arg.read(), env.language) : fallback);
const text = (arg: Arg, env: Env) => toText(arg.read(), env.language);
const letters = (value: string) => [...value];
const day = (arg: Arg, env: Env) => {
  const days = num(arg, env);
  return isSerial(days) ? fromSerial(days) : fail("#NUM!");
};
const truths = (args: Arg[]) => {
  const found = args.flatMap(({ read }) => {
    const value = read();
    if (!isMatrix(value)) return [toBool(value)];
    return [...cells(value)].flatMap((cell) => {
      if (cell instanceof Problem) throw cell;
      return typeof cell === "boolean" || typeof cell === "number" ? [!!cell] : [];
    });
  });
  return found.length ? found : fail("#VALUE!");
};
const joined = (args: Arg[], env: Env) =>
  args.flatMap(({ read }) => {
    const value = read();
    return isMatrix(value) ? [...cells(value)].map((cell) => toText(cell, env.language)) : [toText(value, env.language)];
  });
const nth = (args: Arg[], env: Env, order: 1 | -1) => {
  const list = numbers(args.slice(0, 1), env).sort((a, b) => order * (a - b));
  return list[Math.ceil(num(args[1], env)) - 1] ?? fail("#NUM!");
};
const tableLookup = ([wanted, area, at, near]: Arg[], env: Env, down: boolean): Result => {
  const table = range(area!);
  const index = Math.trunc(num(at, env)) - 1;
  if (index < 0) fail("#VALUE!");
  if (index >= (down ? table.cols : table.rows)) fail("#REF!");
  const heads = line(down ? (part(table, undefined, 0) as Matrix) : (part(table, 0, undefined) as Matrix)) as Line;
  const found = find(scalar(wanted!.read()), heads, !near || toBool(near.read()) ? 1 : 0, env);
  return down ? table.at(found, index) : table.at(index, found);
};

const define = (group: SheetFunction["group"], en: string, tr: string, min: number, max: number, run: Run, also?: string[]): SheetFunction => ({ group, en, tr, min, max, run, also });

export const FUNCTIONS: SheetFunction[] = [
  define("basic", "SUM", "TOPLA", 1, ANY, (args, env) => sum(numbers(args, env))),
  define("basic", "AVERAGE", "ORTALAMA", 1, ANY, (args, env) => average(numbers(args, env))),
  define("basic", "MIN", "MİN", 1, ANY, (args, env) => extreme(numbers(args, env), Math.min)),
  define("basic", "MAX", "MAK", 1, ANY, (args, env) => extreme(numbers(args, env), Math.max), ["MAKS"]),
  define("basic", "COUNT", "BAĞ_DEĞ_SAY", 1, ANY, (args) =>
    sum(args.map(({ read }) => { const value = read(); return isMatrix(value) ? [...cells(value)].filter((cell) => typeof cell === "number").length : Number(typeof value === "number"); })), ["SAY"]),
  define("basic", "COUNTA", "BAĞ_DEĞ_DOLU_SAY", 1, ANY, (args) =>
    sum(args.map(({ read }) => { const value = read(); return isMatrix(value) ? [...cells(value)].filter((cell) => cell !== null).length : Number(value !== null); }))),
  define("basic", "COUNTBLANK", "BOŞLUKSAY", 1, 1, ([area]) => {
    const all = range(area!);
    return all.rows * all.cols - [...cells(all)].filter((cell) => cell !== null && cell !== "").length;
  }),
  define("basic", "COUNTIF", "EĞERSAY", 2, 2, (args, env) => [...matching(args, env)].length),
  define("basic", "COUNTIFS", "ÇOKEĞERSAY", 2, ANY, (args, env) => [...matching(args, env)].length),
  define("basic", "SUMIF", "ETOPLA", 2, 3, ([area, test, values], env) => sum(picked(range(values ?? area!), matching([area!, test!], env)))),
  define("basic", "SUMIFS", "ÇOKETOPLA", 3, ANY, ([values, ...pairs], env) => sum(picked(range(values!), matching(pairs, env, range(values!))))),
  define("basic", "AVERAGEIF", "EĞERORTALAMA", 2, 3, ([area, test, values], env) => average(picked(range(values ?? area!), matching([area!, test!], env)))),
  define("basic", "AVERAGEIFS", "ÇOKEĞERORTALAMA", 3, ANY, ([values, ...pairs], env) => average(picked(range(values!), matching(pairs, env, range(values!))))),
  define("basic", "IF", "EĞER", 2, 3, ([test, yes, no]) => (toBool(test!.read()) ? yes!.read() : no ? no.read() : false)),
  define("basic", "IFS", "ÇOKEĞER", 2, ANY, (args) => {
    if (args.length % 2) fail("#ERROR!");
    for (let i = 0; i < args.length; i += 2) if (toBool(args[i]!.read())) return args[i + 1]!.read();
    return fail("#N/A");
  }),
  define("basic", "IFERROR", "EĞERHATA", 2, 2, ([value, other]) => {
    try {
      const found = value!.read();
      return isMatrix(found) ? found : scalar(found);
    } catch (error) {
      if (error instanceof Problem) return other!.read();
      throw error;
    }
  }),
  define("basic", "AND", "VE", 1, ANY, (args) => truths(args).every(Boolean)),
  define("basic", "OR", "YADA", 1, ANY, (args) => truths(args).some(Boolean)),
  define("basic", "NOT", "DEĞİL", 1, 1, ([value]) => !toBool(value!.read())),

  define("number", "ROUND", "YUVARLA", 1, 2, ([value, places], env) => digits(num(value, env), num(places, env), Math.round)),
  define("number", "ROUNDUP", "YUKARIYUVARLA", 1, 2, ([value, places], env) => digits(num(value, env), num(places, env), Math.ceil)),
  define("number", "ROUNDDOWN", "AŞAĞIYUVARLA", 1, 2, ([value, places], env) => digits(num(value, env), num(places, env), Math.floor)),
  define("number", "INT", "TAMSAYI", 1, 1, ([value], env) => Math.floor(tidy(num(value, env)))),
  define("number", "ABS", "MUTLAK", 1, 1, ([value], env) => Math.abs(num(value, env))),
  define("number", "SQRT", "KAREKÖK", 1, 1, ([value], env) => Math.sqrt(num(value, env))),
  define("number", "POWER", "KUVVET", 2, 2, ([value, power], env) => num(value, env) ** num(power, env)),
  define("number", "PRODUCT", "ÇARPIM", 1, ANY, (args, env) => { const list = numbers(args, env); return list.length ? list.reduce((a, b) => a * b, 1) : 0; }),
  define("number", "SUMPRODUCT", "TOPLA.ÇARPIM", 1, ANY, (args) => {
    const areas = args.map(range);
    const { rows, cols } = areas[0]!;
    if (areas.some((area) => area.rows !== rows || area.cols !== cols)) fail("#VALUE!");
    let total = 0;
    for (let row = 0; row < Math.min(rows, ...areas.map(({ used }) => used.rows)); row++) {
      for (let col = 0; col < cols; col++) {
        total += areas.reduce((product, area) => {
          const value = area.at(row, col);
          if (value instanceof Problem) throw value;
          return product * (typeof value === "number" ? value : 0);
        }, 1);
      }
    }
    return total;
  }),
  define("number", "MEDIAN", "ORTANCA", 1, ANY, (args, env) => {
    const list = numbers(args, env).sort((a, b) => a - b);
    const half = list.length >> 1;
    return list.length ? (list.length % 2 ? list[half]! : (list[half - 1]! + list[half]!) / 2) : fail("#NUM!");
  }),
  define("number", "MOD", "MOD", 2, 2, ([value, by], env) => {
    const [a, b] = [num(value, env), num(by, env)];
    return b ? tidy(a - b * Math.floor(tidy(a / b))) : fail("#DIV/0!");
  }),
  define("number", "PI", "Pİ", 0, 0, () => Math.PI),
  define("number", "STDEV", "STDSAPMA", 1, ANY, (args, env) => {
    const list = numbers(args, env);
    if (list.length < 2) return fail("#DIV/0!");
    const middle = average(list);
    return Math.sqrt(sum(list.map((each) => (each - middle) ** 2)) / (list.length - 1));
  }),
  define("number", "RANK", "RANK", 2, 3, ([value, area, up], env) => {
    const wanted = num(value, env);
    const list = numbers([area!], env);
    if (!list.includes(wanted)) fail("#N/A");
    return 1 + list.filter((each) => (num(up, env) ? each < wanted : each > wanted)).length;
  }),
  define("number", "LARGE", "BÜYÜK", 2, 2, (args, env) => nth(args, env, -1)),
  define("number", "SMALL", "KÜÇÜK", 2, 2, (args, env) => nth(args, env, 1)),
  define("number", "PMT", "DEVRESEL_ÖDEME", 3, 5, ([rate, count, now, later, early], env) => {
    const [r, n, pv, fv, type] = [num(rate, env), num(count, env), num(now, env), num(later, env), num(early, env) ? 1 : 0];
    if (!n) return fail("#NUM!");
    if (!r) return -(pv + fv) / n;
    const growth = (1 + r) ** n;
    return (-r * (pv * growth + fv)) / ((1 + r * type) * (growth - 1));
  }),

  define("text", "CONCAT", "ARALIKBİRLEŞTİR", 1, ANY, (args, env) => joined(args, env).join(""), ["CONCATENATE", "BİRLEŞTİR"]),
  define("text", "TEXTJOIN", "METİNBİRLEŞTİR", 3, ANY, ([mark, skip, ...rest], env) => {
    const list = joined(rest, env);
    return (toBool(skip!.read()) ? list.filter(Boolean) : list).join(text(mark!, env));
  }),
  define("text", "LEN", "UZUNLUK", 1, 1, ([value], env) => letters(text(value!, env)).length),
  define("text", "LEFT", "SOLDAN", 1, 2, ([value, count], env) => { const n = num(count, env, 1); return n < 0 ? fail("#VALUE!") : letters(text(value!, env)).slice(0, n).join(""); }),
  define("text", "RIGHT", "SAĞDAN", 1, 2, ([value, count], env) => { const n = Math.trunc(num(count, env, 1)); return n < 0 ? fail("#VALUE!") : n ? letters(text(value!, env)).slice(-n).join("") : ""; }),
  define("text", "MID", "PARÇAAL", 3, 3, ([value, from, count], env) => {
    const [start, length] = [Math.trunc(num(from, env)), Math.trunc(num(count, env))];
    return start < 1 || length < 0 ? fail("#VALUE!") : letters(text(value!, env)).slice(start - 1, start - 1 + length).join("");
  }),
  define("text", "UPPER", "BÜYÜKHARF", 1, 1, ([value], env) => text(value!, env).toLocaleUpperCase(env.language)),
  define("text", "LOWER", "KÜÇÜKHARF", 1, 1, ([value], env) => lower(text(value!, env), env.language)),
  define("text", "TRIM", "KIRP", 1, 1, ([value], env) => text(value!, env).trim().replace(/ +/g, " ")),
  define("text", "SUBSTITUTE", "YERİNEKOY", 3, 4, ([value, old, next, which], env) => {
    const [whole, from, to] = [text(value!, env), text(old!, env), text(next!, env)];
    if (!from) return whole;
    if (!which) return whole.replaceAll(from, () => to);
    const wanted = Math.trunc(num(which, env));
    if (wanted < 1) fail("#VALUE!");
    let at = -1;
    for (let i = 0; i < wanted; i++) if ((at = whole.indexOf(from, i ? at + from.length : 0)) < 0) return whole;
    return whole.slice(0, at) + to + whole.slice(at + from.length);
  }),
  define("text", "VALUE", "SAYIYAÇEVİR", 1, 1, ([value], env) => num(value, env)),

  define("date", "TODAY", "BUGÜN", 0, 0, (_, { now }) => Math.floor(serialNow(now))),
  define("date", "NOW", "ŞİMDİ", 0, 0, (_, { now }) => serialNow(now)),
  define("date", "DATE", "TARİH", 3, 3, ([year, month, dayOf], env) => {
    const y = Math.trunc(num(year, env));
    const days = serial(y >= 0 && y < 1900 ? y + 1900 : y, Math.trunc(num(month, env)), Math.trunc(num(dayOf, env)));
    return isSerial(days) ? days : fail("#NUM!");
  }),
  define("date", "DAYS", "GÜNSAY", 2, 2, ([end, start], env) => Math.floor(num(end, env)) - Math.floor(num(start, env))),
  define("date", "YEAR", "YIL", 1, 1, ([value], env) => day(value!, env).getUTCFullYear()),
  define("date", "MONTH", "AY", 1, 1, ([value], env) => day(value!, env).getUTCMonth() + 1),
  define("date", "DAY", "GÜN", 1, 1, ([value], env) => day(value!, env).getUTCDate()),
  define("date", "WEEKDAY", "HAFTANINGÜNÜ", 1, 2, ([value, type], env) => {
    const at = day(value!, env).getUTCDay();
    const kind = num(type, env, 1);
    return kind === 1 ? at + 1 : kind === 2 ? ((at + 6) % 7) + 1 : kind === 3 ? (at + 6) % 7 : fail("#NUM!");
  }),

  define("lookup", "VLOOKUP", "DÜŞEYARA", 3, 4, (args, env) => tableLookup(args, env, true)),
  define("lookup", "HLOOKUP", "YATAYARA", 3, 4, (args, env) => tableLookup(args, env, false)),
  define("lookup", "XLOOKUP", "ÇAPRAZARA", 3, 6, ([wanted, area, results, other, mode, order], env) => {
    const [heads, values] = [range(area!), range(results!)];
    const list = line(heads) as Line;
    const down = heads.cols === 1;
    if ((down ? values.rows : values.cols) !== list.length) fail("#VALUE!");
    const kind = num(mode, env);
    let at: number;
    try {
      // -1: yoksa bir küçüğü, 1: yoksa bir büyüğü, 2: joker.
      at = find(scalar(wanted!.read()), list, kind === -1 ? 1 : kind === 1 ? -1 : 0, env, { wild: kind === 2, backwards: num(order, env, 1) < 0 });
    } catch (error) {
      if (other && error === problem("#N/A")) return other.read();
      throw error;
    }
    const result = down ? part(values, at, undefined) : part(values, undefined, at);
    return isMatrix(result) && result.rows === 1 && result.cols === 1 ? result.at(0, 0) : result;
  }),
  define("lookup", "INDEX", "İNDİS", 2, 3, ([area, rowAt, colAt], env) => {
    const all = range(area!);
    let [row, col] = [Math.trunc(num(rowAt, env)), Math.trunc(num(colAt, env))];
    // Tek satırlık aralıkta sıra, sütun sırasıdır.
    if (!colAt && all.rows === 1) [row, col] = [1, row];
    else if (!colAt && all.cols === 1) col = 1;
    if (row < 0 || col < 0) fail("#VALUE!");
    if (row > all.rows || col > all.cols) fail("#REF!");
    return part(all, row ? row - 1 : undefined, col ? col - 1 : undefined);
  }),
  define("lookup", "MATCH", "KAÇINCI", 2, 3, ([wanted, area, mode], env) => 1 + find(scalar(wanted!.read()), line(range(area!)) as Line, Math.sign(num(mode, env, 1)), env)),
  define("lookup", "ISBLANK", "EBOŞSA", 1, 1, ([value]) => { const found = value!.read(); return (isMatrix(found) ? found.at(0, 0) : found) === null; }),
  define("lookup", "ISNUMBER", "ESAYIYSA", 1, 1, ([value]) => { const found = value!.read(); return typeof (isMatrix(found) ? found.at(0, 0) : found) === "number"; }),
];

const byName = new Map<string, SheetFunction>();
for (const each of FUNCTIONS) for (const name of [each.en, each.tr, ...(each.also ?? [])]) byName.set(fold(name), each);
export const functionOf = (name: string) => byName.get(fold(name));
/** İngilizcesiyle aynı yazılmayan Türkçe ad. */
export const isTurkishOnly = (name: string) => {
  const found = functionOf(name);
  return !!found && fold(name) !== fold(found.en) && !(found.en === "CONCAT" && fold(name) === "concatenate");
};
