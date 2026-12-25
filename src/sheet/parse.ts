import { colIndex, colName, MOST_COLS, MOST_ROWS } from "./ref";
import { isTurkishOnly } from "./functions";
import { ERRORS, type ErrorCode } from "./value";

/** Adresin bir ucu; satırı yoksa bütün sütundur (A:A). */
export interface End {
  col: number;
  row?: number;
  colFixed: boolean;
  rowFixed: boolean;
}
export interface Ref {
  /** Başka sekmedeyse adı. */
  sheet?: string;
  from: End;
  to?: End;
}

type Part =
  | { type: "number"; value: number }
  | { type: "string"; value: string }
  | { type: "name"; name: string }
  | { type: "ref"; ref: Ref }
  | { type: "error"; code: ErrorCode }
  | { type: "mark"; mark: string }
  | { type: "end" };
export type Token = Part & { at: number; end: number };
export class SyntaxProblem extends Error {}

const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,5}`;
const COLUMN = String.raw`\$?[A-Za-z]{1,3}`;
const REF = new RegExp(String.raw`^(?:('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?(?:(${CELL})(?::(${CELL}))?|(${COLUMN}):(${COLUMN}))(?![\p{L}\p{N}_.(!])`, "u");
const NAME = /^[\p{L}_][\p{L}\p{N}\p{M}_.]*/u;
const MARKS = ["<>", "<=", ">=", ..."+-*/^&=<>%(),;"];

function readEnd(text: string): End | undefined {
  const [, colFixed, letters, rowFixed, digits] = /^(\$?)([A-Za-z]+)(\$?)(\d*)$/.exec(text)!;
  const col = colIndex(letters!);
  const row = digits ? Number(digits) - 1 : undefined;
  if (col >= MOST_COLS || (row !== undefined && row >= MOST_ROWS)) return undefined;
  return { col, row, colFixed: !!colFixed, rowFixed: !!rowFixed };
}

const endText = ({ col, row, colFixed, rowFixed }: End) => `${colFixed ? "$" : ""}${colName(col)}${row === undefined ? "" : `${rowFixed ? "$" : ""}${row + 1}`}`;
export const sheetPrefix = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^[a-z]{1,3}\d*$/i.test(name) ? `${name}!` : `'${name.replaceAll("'", "''")}'!`);
export const refText = ({ sheet, from, to }: Ref) => `${sheet === undefined ? "" : sheetPrefix(sheet)}${endText(from)}${to ? `:${endText(to)}` : ""}`;

/**
 * Formülü parçalara ayırır; baştaki `=` verilmez. İki yazım da okunur: `SUM(1.5,2)` ve `TOPLA(1,5;2)`.
 * Noktalı virgül ya da Türkçe işlev adı varsa rakamlar arasındaki virgül ondalık ayracıdır; yoksa yalnız işlev dışındaki öyledir.
 */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const bare = source.replace(/"[^"]*"|'[^']*'/g, "");
  const decimal = bare.includes(";") || (bare.match(/[\p{L}_][\p{L}\p{N}\p{M}_.]*(?=\()/gu) ?? []).some(isTurkishOnly);
  /** Açık parantezler; işlevinki `true`. */
  const open: boolean[] = [];
  let at = 0;
  while (at < source.length) {
    const rest = source.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) {
      at += space[0].length;
      continue;
    }
    const push = (part: Part, length: number) => {
      tokens.push({ ...part, at, end: at + length });
      at += length;
    };
    const comma = decimal || !open.includes(true);
    const number = (comma ? /^(\d+([.,]\d+)?|[.]\d+)(e[+-]?\d+)?/i : /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i).exec(rest);
    const ref = REF.exec(rest);
    const error = ERRORS.find((code) => rest.startsWith(code));
    const name = NAME.exec(rest);
    if (error) push({ type: "error", code: error }, error.length);
    else if (ref) {
      const [text, sheet, a, b, c, d] = ref;
      const from = readEnd((a ?? c)!);
      const last = b ?? d;
      const to = last === undefined ? undefined : readEnd(last);
      const quoted = sheet?.startsWith("'") ? sheet.slice(1, -1).replaceAll("''", "'") : sheet;
      if (!from || (last !== undefined && !to)) push({ type: "error", code: "#REF!" }, text.length);
      else push({ type: "ref", ref: { ...(quoted !== undefined && { sheet: quoted }), from, ...(to && { to }) } }, text.length);
    } else if (/^[“”]/.test(rest)) {
      // macOS'in kıvırdığı tırnaklar da yazıyı çevreler.
      const text = /^[“”]([^“”"]*)[“”"]/.exec(rest);
      if (!text) throw new SyntaxProblem("Tırnak kapanmamış");
      push({ type: "string", value: text[1]! }, text[0].length);
    } else if (number) push({ type: "number", value: Number(number[0].replace(",", ".")) }, number[0].length);
    else if (name) push({ type: "name", name: name[0] }, name[0].length);
    else if (rest[0] === '"') {
      const text = /^"((?:[^"]|"")*)"/.exec(rest);
      if (!text) throw new SyntaxProblem("Tırnak kapanmamış");
      push({ type: "string", value: text[1]!.replaceAll('""', '"') }, text[0].length);
    } else {
      const mark = MARKS.find((each) => rest.startsWith(each));
      if (!mark) throw new SyntaxProblem(`Beklenmeyen işaret: ${rest[0]}`);
      if (mark === "(") open.push(tokens.at(-1)?.type === "name");
      if (mark === ")") open.pop();
      push({ type: "mark", mark }, mark.length);
    }
  }
  tokens.push({ type: "end", at, end: at });
  return tokens;
}

export type Node =
  | { type: "value"; value: number | string | boolean | null }
  | { type: "error"; code: ErrorCode }
  | { type: "ref"; ref: Ref }
  | { type: "sign" | "percent"; of: Node }
  | { type: "math"; mark: string; left: Node; right: Node }
  | { type: "call"; name: string; args: Node[] }
  | { type: "name"; name: string };

const LEVELS = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];
const DEEPEST = 200;

export function parse(source: string): Node {
  const tokens = tokenize(source);
  let at = 0;
  let depth = 0;
  const peek = (...marks: string[]) => {
    const token = tokens[at]!;
    return token.type === "mark" && marks.includes(token.mark) ? token.mark : undefined;
  };
  const expect = (mark: string) => {
    if (!peek(mark)) throw new SyntaxProblem(`${mark} bekleniyordu`);
    at++;
  };
  const binary = (level: number): Node => {
    if (level === LEVELS.length) return unary();
    let left = binary(level + 1);
    for (let mark; (mark = peek(...LEVELS[level]!)); ) {
      at++;
      left = { type: "math", mark, left, right: binary(level + 1) };
    }
    return left;
  };
  // Excel'de eksi işareti üsten önce gelir: -2^2 = 4.
  const unary = (): Node => {
    if (++depth > DEEPEST) throw new SyntaxProblem("Çok derin");
    let node: Node;
    if (peek("+")) {
      at++;
      node = unary();
    } else if (peek("-")) {
      at++;
      node = { type: "sign", of: unary() };
    } else node = primary();
    depth--;
    return node;
  };
  const primary = (): Node => {
    const token = tokens[at++]!;
    let node: Node;
    if (token.type === "number" || token.type === "string") node = { type: "value", value: token.value };
    else if (token.type === "ref") node = { type: "ref", ref: token.ref };
    else if (token.type === "error") node = { type: "error", code: token.code };
    else if (token.type === "name") node = peek("(") ? call(token.name) : { type: "name", name: token.name };
    else if (token.type === "mark" && token.mark === "(") {
      node = binary(0);
      expect(")");
    } else throw new SyntaxProblem("Değer bekleniyordu");
    while (peek("%")) {
      at++;
      node = { type: "percent", of: node };
    }
    return node;
  };
  const call = (name: string): Node => {
    at++;
    const args: Node[] = [];
    if (peek(")")) {
      at++;
      return { type: "call", name, args };
    }
    for (;;) {
      // Boş bırakılan değer: IF(A1;;"yok")
      args.push(peek(",", ";", ")") ? { type: "value", value: null } : binary(0));
      if (peek(")")) break;
      if (!peek(",", ";")) throw new SyntaxProblem("Ayraç bekleniyordu");
      at++;
    }
    at++;
    return { type: "call", name, args };
  };
  const node = binary(0);
  if (tokens[at]!.type !== "end") throw new SyntaxProblem("Fazladan yazı");
  return node;
}

/** Formüldeki adresleri değiştirir; yazının kalanına dokunmaz. Çözülemeyen formül olduğu gibi kalır. */
export function rewrite(formula: string, change: (ref: Ref) => Ref | undefined): string {
  let tokens: Token[];
  try {
    tokens = tokenize(formula.slice(1));
  } catch {
    return formula;
  }
  let text = "=";
  let done = 0;
  const source = formula.slice(1);
  for (const token of tokens) {
    if (token.type !== "ref") continue;
    const next = change(token.ref);
    if (next === token.ref) continue;
    text += source.slice(done, token.at) + (next ? refText(next) : "#REF!");
    done = token.end;
  }
  return text + source.slice(done);
}

/** Kopyalanan formülün sabitlenmemiş ($) adresleri kayar; tablodan taşan adres #REF! olur. */
export function shiftRefs(formula: string, rows: number, cols: number): string {
  if (!rows && !cols) return formula;
  const move = (end: End): End | undefined => {
    const col = end.colFixed ? end.col : end.col + cols;
    const row = end.row === undefined || end.rowFixed ? end.row : end.row + rows;
    return col < 0 || col >= MOST_COLS || (row !== undefined && (row < 0 || row >= MOST_ROWS)) ? undefined : { ...end, col, row };
  };
  return rewrite(formula, (ref) => {
    const from = move(ref.from);
    const to = ref.to && move(ref.to);
    return from && (!ref.to || to) ? { ...ref, from, ...(to && { to }) } : undefined;
  });
}
