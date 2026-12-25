import { addDays, dayDate, dayId } from "../editor/dates";
import { type DateValue, isDay } from "./model";
import { momentId } from "./values";

/** Formülün gördüğü değer türleri. Türler yazılırken bellidir; süzgeç ve sıralama buna göre çalışır. */
export type Kind = "text" | "number" | "check" | "date" | "list";
export type Result = string | number | boolean | DateValue | string[] | undefined;

export type Problem = "unexpected" | "incomplete" | "function" | "unit" | "field" | "arguments" | "tooDeep";
export class FormulaError extends Error {
  constructor(
    readonly problem: Problem,
    /** Sorunlu parça: beklenmeyen işaret, bulunamayan alan veya işlev. */
    readonly part: string,
    readonly at: number,
  ) {
    super(`${problem}: ${part}`);
  }
}

/** Formülde adıyla geçebilen alan. */
export interface Source {
  id: string;
  name: string;
  kind: Kind;
}
export interface Env {
  read: (field: string) => Result;
  now: Date;
  /** Sayı ve tarihin kullanıcının dilindeki yazılışı. */
  show: (value: number | DateValue) => string;
}
type Run = (env: Env) => Result;
interface Node {
  kind: Kind;
  run: Run;
  /** Yazının içine doğrudan yazılmış değer; birim adını önceden denetlemek için. */
  literal?: string;
}
export interface Formula {
  kind: Kind;
  run: Run;
  /** Okuduğu alanlar; döngüyü bulmak için. */
  reads: string[];
}

type TokenType = "number" | "string" | "name" | "field" | "mark" | "end";
interface Token {
  type: TokenType;
  text: string;
  at: number;
  end: number;
}

const MARKS = ["==", "!=", "<>", "<=", ">=", "&&", "||", ..."+-*/%^=<>!?:(),;"];
const ESCAPES: Record<string, string> = { n: "\n", t: "\t" };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const push = (type: TokenType, text: string, end: number) => {
    tokens.push({ type, text, at, end });
    at = end;
  };
  while (at < source.length) {
    const char = source[at]!;
    const rest = source.slice(at);
    if (/\s/.test(char)) {
      at++;
      continue;
    }
    const number = /^(\d+\.?\d*|\.\d+)/.exec(rest)?.[0];
    const name = /^[\p{L}_][\p{L}\p{N}\p{M}_]*/u.exec(rest)?.[0];
    if (number) push("number", number, at + number.length);
    else if (name) push("name", name, at + name.length);
    else if (char === "[") {
      const close = source.indexOf("]", at);
      if (close < 0) throw new FormulaError("incomplete", "]", source.length);
      push("field", source.slice(at + 1, close).trim(), close + 1);
    } else if (char === '"' || char === "'" || char === "“") {
      // Başka yerden yapıştırılan formülde tırnaklar kıvrık olabilir.
      const close = char === "“" ? "”" : char;
      let text = "";
      let end = at + 1;
      for (; source[end] !== close; end++) {
        if (end >= source.length) throw new FormulaError("incomplete", close, source.length);
        if (source[end] !== "\\") text += source[end];
        else if (++end < source.length) text += ESCAPES[source[end]!] ?? source[end];
      }
      push("string", text, end + 1);
    } else {
      const mark = MARKS.find((each) => rest.startsWith(each));
      if (!mark) throw new FormulaError("unexpected", String.fromCodePoint(rest.codePointAt(0)!), at);
      push("mark", mark, at + mark.length);
    }
  }
  tokens.push({ type: "end", text: "", at, end: at });
  return tokens;
}

/** 0,1 + 0,2 sonucu 0,30000000000000004 görünmesin. Taşan ve tanımsız sonuç boş kalır. */
const tidy = (value: number) => (Number.isFinite(value) ? Number(value.toPrecision(14)) : undefined);

const isDate = (value: Result): value is DateValue => typeof value === "object" && !Array.isArray(value);
const truthy = (value: Result) => (Array.isArray(value) ? value.length > 0 : !!value);
const isEmpty = (value: Result) => value === undefined || value === "" || (Array.isArray(value) && !value.length);

function toNumber(value: Result): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return Number(value);
  if (typeof value !== "string" || !value.trim()) return undefined;
  const number = Number(value.trim().replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
}

function toText(value: Result, env: Env): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "✓" : "";
  if (Array.isArray(value)) return value.join(", ");
  return env.show(value);
}

const toMoment = (value: Result) =>
  isDate(value) ? value.start : typeof value === "string" && isDay(value.trim()) && realDay(value.trim()) ? value.trim() : undefined;
/** 31 Şubat gibi olmayan bir gün sessizce Mart'a kaymasın. */
const realDay = (id: string) => dayId(dayDate(id.slice(0, 10))) === id.slice(0, 10);
const toDate = (moment: string) => (moment.includes("T") ? new Date(moment) : dayDate(moment));

/** Karşılaştırma: küçükse eksi, eşitse sıfır, büyükse artı; karşılaştırılamıyorsa `undefined`. */
function compare(a: Result, b: Result, env: Env): number | undefined {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b) ? 0 : undefined;
  if (isDate(a) || isDate(b)) {
    let [x, y] = [toMoment(a), toMoment(b)];
    if (!x || !y) return undefined;
    // Biri yalnız günse saat hesaba katılmaz.
    const length = Math.min(x.length, y.length);
    [x, y] = [x.slice(0, length), y.slice(0, length)];
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if (typeof a === "number" || typeof b === "number" || typeof a === "boolean" || typeof b === "boolean") {
    const [x, y] = [toNumber(a), toNumber(b)];
    return x === undefined || y === undefined ? undefined : x - y;
  }
  const [x, y] = [toText(a, env), toText(b, env)];
  return x === y ? 0 : x.localeCompare(y) || (x < y ? -1 : 1);
}

type Unit = "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";
/** Yazılan sözcükle bakılan tablolar: "constructor" gibi adlar JavaScript'in kendi özelliklerine denk gelmez. */
const table = <T>(entries: Record<string, T>): Record<string, T | undefined> => Object.assign(Object.create(null), entries);

const UNITS = table<Unit>({
  dakika: "minute",
  saat: "hour",
  gün: "day",
  gun: "day",
  hafta: "week",
  ay: "month",
  çeyrek: "quarter",
  yıl: "year",
  yil: "year",
});
for (const unit of ["minute", "hour", "day", "week", "month", "quarter", "year"] as const) UNITS[unit] = UNITS[`${unit}s`] = unit;
const unitOf = (text: string): Unit | undefined => UNITS[text.trim().toLowerCase()];
const MONTHS: Partial<Record<Unit, number>> = { month: 1, quarter: 3, year: 12 };

/** 31 Ocak + 1 ay = 28 Şubat. Saatsiz günde sonuç da saatsizdir; saat veya dakika eklenirse gece yarısından sayılır. */
export function shift(moment: string, count: number, unit: Unit): string {
  const timed = moment.includes("T");
  const months = MONTHS[unit];
  const date = toDate(moment);
  if (months) {
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + Math.trunc(count) * months);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
  } else if (unit === "day" || unit === "week") {
    const days = Math.trunc(count) * (unit === "week" ? 7 : 1);
    if (!timed) return dayId(addDays(date, days));
    date.setDate(date.getDate() + days);
  } else {
    if (!timed) date.setHours(0, 0, 0, 0);
    date.setTime(date.getTime() + count * (unit === "hour" ? 3_600_000 : 60_000));
    return momentId(date);
  }
  return timed ? momentId(date) : dayId(date);
}

/** `a - b`: dolmuş tam birim sayısı. */
function between(a: string, b: string, unit: Unit): number {
  // Biri saatsizse ikisi de gün olarak sayılır; yaz saati geçişi gün sayısını değiştirmez.
  if (!a.includes("T") || !b.includes("T")) [a, b] = [a.slice(0, 10), b.slice(0, 10)];
  const [x, y] = [toDate(a), toDate(b)];
  const months = MONTHS[unit];
  if (months) {
    const sign = x < y ? -1 : 1;
    const [from, to] = sign > 0 ? [b, a] : [a, b];
    const [early, late] = [toDate(from), toDate(to)];
    let whole = (late.getFullYear() - early.getFullYear()) * 12 + late.getMonth() - early.getMonth();
    if (shift(from, whole, "month") > to) whole--;
    return sign * Math.trunc(whole / months) || 0;
  }
  const zones = (x.getTimezoneOffset() - y.getTimezoneOffset()) * 60_000;
  const passed = x.getTime() - y.getTime();
  if (unit === "minute") return Math.trunc(passed / 60_000);
  if (unit === "hour") return Math.trunc(passed / 3_600_000);
  return Math.trunc((passed - zones) / 86_400_000 / (unit === "week" ? 7 : 1)) || 0;
}

interface Func {
  /** En az ve en çok kaç değer alır. */
  takes: [number, number];
  kind: Kind | ((args: Node[]) => Kind);
  run: (args: Result[], env: Env, nodes: Node[]) => Result;
}
const numeric = (count: number, work: (...numbers: number[]) => number, most = count): Func => ({
  takes: [count, most],
  kind: "number",
  run: (args) => {
    const numbers = args.map(toNumber);
    return numbers.some((value) => value === undefined) ? undefined : tidy(work(...(numbers as number[])));
  },
});
/** Boş olanları atlayarak birçok sayıdan tek sayı çıkarır. */
const several = (work: (numbers: number[]) => number): Func => ({
  takes: [1, Infinity],
  kind: "number",
  run: (args) => {
    const numbers = args.map(toNumber).filter((value) => value !== undefined);
    return numbers.length ? tidy(work(numbers)) : undefined;
  },
});
const textual = (count: number, work: (texts: string[]) => Result, kind: Kind = "text"): Func => ({
  takes: [count, count],
  kind,
  run: (args, env) => work(args.map((value) => toText(value, env))),
});
const datePart = (work: (date: Date, moment: string) => number | undefined): Func => ({
  takes: [1, 1],
  kind: "number",
  run: ([value]) => {
    const moment = toMoment(value);
    return moment && work(toDate(moment), moment);
  },
});
const total = (numbers: number[]) => numbers.reduce((sum, value) => sum + value, 0);
/** 2,5 → 3 ve -2,5 → -3; 1,005 de 2 basamakta 1,01 olur. */
const round = (value: number, digits = 0) => {
  const by = 10 ** Math.max(-12, Math.min(12, Math.trunc(digits)));
  return (Math.sign(value) * Math.round(Number((Math.abs(value) * by).toPrecision(15)))) / by || 0;
};
const sameKind = (nodes: Node[]): Kind => (nodes.every(({ kind }) => kind === nodes[0]!.kind) ? nodes[0]!.kind : "text");
/** Dalların türü ayrıysa sonuç yazıya çevrilir. */
const settle = (value: Result, from: Node, kind: Kind, env: Env) =>
  value === undefined || from.kind === kind ? value : toText(value, env);

const FUNCTIONS = table<Func>({
  concat: { takes: [1, Infinity], kind: "text", run: (args, env) => args.map((value) => toText(value, env)).join("") },
  /** join(ayraç, …) veya join(liste, ayraç) */
  join: {
    takes: [1, Infinity],
    kind: "text",
    run: ([first, ...rest], env) =>
      Array.isArray(first)
        ? first.join(rest.length ? toText(rest[0], env) : ", ")
        : rest.flatMap((value) => (Array.isArray(value) ? value : [toText(value, env)])).filter(Boolean).join(toText(first, env)),
  },
  length: {
    takes: [1, 1],
    kind: "number",
    run: ([value], env) => (Array.isArray(value) ? value.length : [...toText(value, env)].length),
  },
  upper: textual(1, ([text]) => text!.toLocaleUpperCase()),
  lower: textual(1, ([text]) => text!.toLocaleLowerCase()),
  trim: textual(1, ([text]) => text!.trim()),
  replace: textual(3, ([text, from, to]) => (from ? text!.split(from).join(to) : text)),
  contains: {
    takes: [2, 2],
    kind: "check",
    run: ([inside, part], env) => (Array.isArray(inside) ? inside.includes(toText(part, env)) : toText(inside, env).toLocaleLowerCase().includes(toText(part, env).toLocaleLowerCase())),
  },
  slice: {
    takes: [2, 3],
    kind: "text",
    run: ([text, from, to], env) => [...toText(text, env)].slice(toNumber(from) ?? 0, toNumber(to)).join(""),
  },
  round: numeric(1, round, 2),
  floor: numeric(1, Math.floor),
  ceil: numeric(1, Math.ceil),
  abs: numeric(1, Math.abs),
  sqrt: numeric(1, Math.sqrt),
  pow: numeric(2, Math.pow),
  sign: numeric(1, Math.sign),
  min: several((numbers) => numbers.reduce((a, b) => Math.min(a, b))),
  max: several((numbers) => numbers.reduce((a, b) => Math.max(a, b))),
  sum: several(total),
  mean: several((numbers) => total(numbers) / numbers.length),
  number: { takes: [1, 1], kind: "number", run: ([value]) => toNumber(value) },
  text: { takes: [1, 1], kind: "text", run: ([value], env) => toText(value, env) },
  empty: { takes: [1, 1], kind: "check", run: ([value]) => isEmpty(value) },
  now: { takes: [0, 0], kind: "date", run: (_, { now }) => ({ start: momentId(now) }) },
  today: { takes: [0, 0], kind: "date", run: (_, { now }) => ({ start: dayId(now) }) },
  /** date("2026-12-25") veya date(2026, 12, 25) */
  date: {
    takes: [1, 3],
    kind: "date",
    run: (args) => {
      const two = (value: Result) => String(toNumber(value) ?? 1).padStart(2, "0");
      const moment = args.length === 1 ? toMoment(args[0]) : toMoment(`${toNumber(args[0])}-${two(args[1])}-${two(args[2])}`);
      return moment === undefined ? undefined : { start: moment };
    },
  },
  year: datePart((date) => date.getFullYear()),
  month: datePart((date) => date.getMonth() + 1),
  day: datePart((date) => date.getDate()),
  /** Pazartesi 1, pazar 7. */
  weekday: datePart((date) => date.getDay() || 7),
  hour: datePart((date, moment) => (moment.includes("T") ? date.getHours() : undefined)),
  dateadd: {
    takes: [2, 3],
    kind: "date",
    run: ([value, count, unit], env) => {
      const [moment, by, name] = [toMoment(value), toNumber(count), unit === undefined ? "day" : unitOf(toText(unit, env))];
      if (!moment || by === undefined || !name) return undefined;
      const start = shift(moment, by, name);
      return isDay(start) ? { start } : undefined;
    },
  },
  datebetween: {
    takes: [2, 3],
    kind: "number",
    run: ([a, b, unit], env) => {
      const [x, y, name] = [toMoment(a), toMoment(b), unit === undefined ? "day" : unitOf(toText(unit, env))];
      return x && y && name ? between(x, y, name) : undefined;
    },
  },
});
export const FUNCTION_NAMES = ["if", ...Object.keys(FUNCTIONS)];

const COMPARE: Record<string, (order: number | undefined) => boolean> = {
  "=": (order) => order === 0,
  "==": (order) => order === 0,
  "!=": (order) => order !== 0,
  "<>": (order) => order !== 0,
  "<": (order) => order !== undefined && order < 0,
  ">": (order) => order !== undefined && order > 0,
  "<=": (order) => order !== undefined && order <= 0,
  ">=": (order) => order !== undefined && order >= 0,
};
const MATH: Record<string, (a: number, b: number) => number> = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
  "%": (a, b) => a % b,
  "^": (a, b) => a ** b,
};
const WORDS = table({ and: "&&", ve: "&&", or: "||", veya: "||", not: "not", değil: "not" });
const MAX_DEPTH = 100;

/** Formülü bir kez çözer; dönen `run` her satırda yeniden kullanılır. Yanlış formül `FormulaError` atar. */
export function compile(source: string, fields: readonly Source[]): Formula {
  const tokens = tokenize(source);
  const reads = new Set<string>();
  let index = 0;
  let depth = 0;
  const now = () => tokens[index]!;
  const word = () => (now().type === "name" ? WORDS[now().text.toLowerCase()] : now().type === "mark" ? now().text : undefined);
  const accept = (...marks: string[]) => {
    const found = word();
    if (!found || !marks.includes(found)) return undefined;
    index++;
    return found;
  };
  const wrong = (token = now()) =>
    token.type === "end" ? new FormulaError("incomplete", "", token.at) : new FormulaError("unexpected", source.slice(token.at, token.end), token.at);
  const expect = (mark: string) => {
    if (accept(mark)) return;
    throw now().type === "end" ? new FormulaError("incomplete", mark, now().at) : wrong();
  };
  const nested = <T>(work: () => T): T => {
    if (++depth > MAX_DEPTH) throw new FormulaError("tooDeep", "", now().at);
    const result = work();
    depth--;
    return result;
  };

  const math = (op: string, a: Node, b: Node): Node => {
    const plain = (kind: Kind) => kind === "number" || kind === "check";
    if (op === "+" && !(plain(a.kind) && plain(b.kind))) {
      return { kind: "text", run: (env) => toText(a.run(env), env) + toText(b.run(env), env) };
    }
    return {
      kind: "number",
      run: (env) => {
        const [x, y] = [toNumber(a.run(env)), toNumber(b.run(env))];
        return x === undefined || y === undefined ? undefined : tidy(MATH[op]!(x, y));
      },
    };
  };
  const choose = (test: Node, yes: Node, no?: Node): Node => {
    const kind = sameKind(no ? [yes, no] : [yes]);
    return {
      kind,
      run: (env) => {
        const picked = truthy(test.run(env)) ? yes : no;
        return picked && settle(picked.run(env), picked, kind, env);
      },
    };
  };

  const expression = (): Node =>
    nested(() => {
      const test = either();
      if (!accept("?")) return test;
      const yes = expression();
      expect(":");
      return choose(test, yes, expression());
    });
  const either = (): Node => {
    let left = both();
    while (accept("||")) {
      const [a, b] = [left, both()];
      left = { kind: "check", run: (env) => truthy(a.run(env)) || truthy(b.run(env)) };
    }
    return left;
  };
  const both = (): Node => {
    let left = negated();
    while (accept("&&")) {
      const [a, b] = [left, negated()];
      left = { kind: "check", run: (env) => truthy(a.run(env)) && truthy(b.run(env)) };
    }
    return left;
  };
  /** `not a = b` karşılaştırmanın tamamını, `!a = b` yalnız a'yı tersine çevirir. */
  const negated = (): Node => {
    if (!accept("not")) return comparison();
    const inner = nested(negated);
    return { kind: "check", run: (env) => !truthy(inner.run(env)) };
  };
  const comparison = (): Node => {
    let left = additive();
    for (let op = accept(...Object.keys(COMPARE)); op; op = accept(...Object.keys(COMPARE))) {
      const [a, b, test] = [left, additive(), COMPARE[op]!];
      left = { kind: "check", run: (env) => test(compare(a.run(env), b.run(env), env)) };
    }
    return left;
  };
  const additive = (): Node => {
    let left = multiplicative();
    for (let op = accept("+", "-"); op; op = accept("+", "-")) left = math(op, left, multiplicative());
    return left;
  };
  const multiplicative = (): Node => {
    let left = unary();
    for (let op = accept("*", "/", "%"); op; op = accept("*", "/", "%")) left = math(op, left, unary());
    return left;
  };
  const unary = (): Node => {
    const op = accept("-", "+", "!");
    if (!op) return power();
    const inner = nested(unary);
    if (op === "!") return { kind: "check", run: (env) => !truthy(inner.run(env)) };
    const sign = op === "-" ? -1 : 1;
    return {
      kind: "number",
      run: (env) => {
        const value = toNumber(inner.run(env));
        return value === undefined ? undefined : sign * value || 0;
      },
    };
  };
  /** Üs sağdan bağlanır ve eksiden önce gelir: -2^2 = -4. */
  const power = (): Node => {
    const base = primary();
    return accept("^") ? math("^", base, nested(unary)) : base;
  };

  const field = (name: string, at: number): Node => {
    const found = fields.find((each) => `#${each.id}` === name) ?? fields.find((each) => each.name === name) ?? fields.find((each) => each.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!found) throw new FormulaError("field", name, at);
    reads.add(found.id);
    return { kind: found.kind, run: (env) => env.read(found.id) };
  };
  const call = (token: Token): Node => {
    const name = token.text.toLowerCase();
    if (name === "prop") {
      const asked = now();
      if (asked.type !== "string") throw wrong();
      index++;
      expect(")");
      return field(asked.text, asked.at);
    }
    const known = FUNCTIONS[name];
    if (!known && name !== "if") throw new FormulaError("function", token.text, token.at);
    const args: Node[] = [];
    const starts: number[] = [];
    if (!accept(")")) {
      do {
        starts.push(now().at);
        args.push(expression());
      } while (accept(",", ";"));
      expect(")");
    }
    const [least, most] = known?.takes ?? [2, 3];
    if (args.length < least || args.length > most) throw new FormulaError("arguments", token.text, token.at);
    if (!known) return choose(args[0]!, args[1]!, args[2]);
    const unit = name === "dateadd" || name === "datebetween" ? args[2]?.literal : undefined;
    if (unit !== undefined && !unitOf(unit)) throw new FormulaError("unit", unit, starts[2]!);
    const kind = typeof known.kind === "function" ? known.kind(args) : known.kind;
    return { kind, run: (env) => known.run(args.map((arg) => arg.run(env)), env, args) };
  };
  const primary = (): Node => {
    const token = now();
    // Bağlaç sözcükleri değer yerinde duramaz.
    if (token.type === "end" || (token.type === "name" && WORDS[token.text.toLowerCase()])) throw wrong();
    index++;
    switch (token.type) {
      case "number": {
        const value = Number(token.text);
        return { kind: "number", run: () => value };
      }
      case "string":
        return { kind: "text", run: () => token.text, literal: token.text };
      case "field":
        return field(token.text, token.at);
      case "name": {
        const name = token.text.toLowerCase();
        if (accept("(")) return call(token);
        if (["true", "doğru", "false", "yanlış"].includes(name)) {
          const value = name === "true" || name === "doğru";
          return { kind: "check", run: () => value };
        }
        throw FUNCTION_NAMES.includes(name) ? new FormulaError("incomplete", "(", token.end) : new FormulaError("function", token.text, token.at);
      }
      default: {
        if (token.text !== "(") throw wrong(token);
        const inner = expression();
        expect(")");
        return inner;
      }
    }
  };

  const root = expression();
  if (now().type !== "end") throw wrong();
  return { kind: root.kind, run: root.run, reads: [...reads] };
}

/** Alan adlarının geçtiği yerler; formül yarım yazılmışsa boş döner. */
function mentions(source: string): { name: string; at: number; end: number }[] {
  let tokens: Token[];
  try {
    tokens = tokenize(source);
  } catch {
    return [];
  }
  return tokens.flatMap((token, i) => {
    if (token.type === "field") return [{ name: token.text, at: token.at, end: token.end }];
    const called = tokens[i - 1]?.text === "(" && tokens[i - 2]?.type === "name" && tokens[i - 2]!.text.toLowerCase() === "prop";
    const close = tokens[i + 1];
    return token.type === "string" && called && close?.text === ")" ? [{ name: token.text, at: tokens[i - 2]!.at, end: close.end }] : [];
  });
}

function rewrite(source: string, change: (name: string) => string | undefined): string {
  let result = "";
  let from = 0;
  for (const { name, at, end } of mentions(source)) {
    result += source.slice(from, at) + (change(name) ?? source.slice(at, end));
    from = end;
  }
  return result + source.slice(from);
}

const written = (name: string) => (/^\s|[[\]]|\s$/.test(name) || !name ? `prop(${JSON.stringify(name)})` : `[${name}]`);

/** Kayıtta alanlar kimlikleriyle durur; adları değişince formül bozulmaz. */
export const toStored = (source: string, fields: readonly Source[]) =>
  rewrite(source, (name) => {
    const found = fields.find((each) => each.name === name) ?? fields.find((each) => each.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    return found && `[#${found.id}]`;
  });
/** Kullanıcının gördüğü yazılış. Silinmiş alan "?" olur. */
export const toShown = (source: string, fields: readonly Source[]) =>
  rewrite(source, (name) => (name.startsWith("#") ? written(fields.find((each) => `#${each.id}` === name)?.name ?? "?") : undefined));
