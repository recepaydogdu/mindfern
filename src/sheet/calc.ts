import { type Cell, cellAt, type Sheet } from "./model";
import { compare, type Env, functionOf, isMatrix, type Matrix, type Result, scalar, toNumber, toText } from "./functions";
import { type Node, parse, type Ref, SyntaxProblem } from "./parse";
import { type Area, areaOf } from "./ref";
import { type ErrorCode, type Format, isCurrency, Problem, problem, readTyped, tidy, type Value } from "./value";

type Parsed = { node: Node; refs: Ref[] } | ErrorCode;
/** Hücreler değişmez; formül bir kez çözülür. */
const parsed = new WeakMap<Cell, Parsed>();

function parseCell(cell: Cell): Parsed {
  let found = parsed.get(cell);
  if (!found) {
    try {
      const node = parse(cell.f!.slice(1));
      const refs: Ref[] = [];
      collect(node, refs);
      found = { node, refs };
    } catch (error) {
      if (!(error instanceof SyntaxProblem)) throw error;
      found = "#ERROR!";
    }
    parsed.set(cell, found);
  }
  return found;
}
function collect(node: Node, refs: Ref[]) {
  if (node.type === "ref") refs.push(node.ref);
  else if (node.type === "math") [node.left, node.right].forEach((each) => collect(each, refs));
  else if (node.type === "call") node.args.forEach((each) => collect(each, refs));
  else if ("of" in node) collect(node.of, refs);
}

/** İçinde bir şey olan son satır ve sütunun ardı. */
export function usedSize({ cells }: Sheet): { rows: number; cols: number } {
  let known = sizes.get(cells);
  if (!known) {
    let [rows, cols] = [0, 0];
    for (const [row, line] of cells) for (const [col, cell] of line) if (cell.f !== undefined || cell.v !== undefined) [rows, cols] = [Math.max(rows, row + 1), Math.max(cols, col + 1)];
    sizes.set(cells, (known = { rows, cols }));
  }
  return known;
}
const sizes = new WeakMap<Sheet["cells"], { rows: number; cols: number }>();

const HINT_DEPTH = 20;
/** Sonucu, okuduğu hücrelerin biçiminde görünen işlevler: ₺ sütununun toplamı da ₺'dir. */
const SAME_FORMAT = new Set(["SUM", "AVERAGE", "MIN", "MAX", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "MEDIAN", "LARGE", "SMALL", "IFERROR", "INDEX"]);
/** Biçimi ilk değerinden başka bir yerden gelenler. */
const FORMAT_FROM: Record<string, number> = { IF: 1, IFS: 1, SUMIF: 2, AVERAGEIF: 2, XLOOKUP: 2 };

/** Bir tablonun belli bir andaki sonuçları. Yalnız istenen hücreler ve onların okudukları hesaplanır. */
export class Calc {
  private readonly known = new Map<string, Map<number, Value>>();
  private readonly busy = new Set<string>();
  private readonly env: Env;

  constructor(
    private readonly sheets: readonly Sheet[],
    language: string,
    now = new Date(),
  ) {
    this.env = { language, now };
  }

  private sheetOf(ref: Ref, home: Sheet): Sheet | undefined {
    if (ref.sheet === undefined) return home;
    const wanted = ref.sheet.toLocaleLowerCase();
    return this.sheets.find(({ name }) => name.toLocaleLowerCase() === wanted);
  }

  private areaOf({ from, to = from }: Ref, sheet: Sheet): Area {
    if (from.row !== undefined) return areaOf({ row: from.row, col: from.col }, { row: to.row!, col: to.col });
    return areaOf({ row: 0, col: from.col }, { row: sheet.rows - 1, col: to.col });
  }

  private memo(sheet: Sheet, row: number, col: number): Value | undefined {
    const cell = cellAt(sheet, row, col);
    if (cell?.f === undefined) return cell?.v ?? null;
    return this.known.get(sheet.id)?.get(row * 1000 + col);
  }
  private keep(sheet: Sheet, row: number, col: number, value: Value) {
    let values = this.known.get(sheet.id);
    if (!values) this.known.set(sheet.id, (values = new Map()));
    values.set(row * 1000 + col, value);
  }

  /** Uzun zincirlerde yığın taşmasın diye okunan hücreler önce, sırayla hesaplanır. */
  value(sheet: Sheet, row: number, col: number): Value {
    const ready = this.memo(sheet, row, col);
    if (ready !== undefined) return ready;
    type Step = { sheet: Sheet; row: number; col: number; open: boolean };
    const stack: Step[] = [{ sheet, row, col, open: false }];
    const path = new Set<string>();
    const nameOf = (step: Step) => `${step.sheet.id} ${step.row} ${step.col}`;
    while (stack.length) {
      const step = stack.at(-1)!;
      if (!step.open) {
        if (this.memo(step.sheet, step.row, step.col) !== undefined) {
          stack.pop();
          continue;
        }
        step.open = true;
        path.add(nameOf(step));
        for (const need of this.needs(step.sheet, step.row, step.col)) {
          const name = nameOf(need);
          if (!path.has(name)) {
            stack.push(need);
            continue;
          }
          // Döngüdeki her hücre aynı hatayı gösterir.
          const from = stack.findIndex((each) => each.open && nameOf(each) === name);
          for (const each of stack.slice(from)) if (each.open) this.keep(each.sheet, each.row, each.col, problem("#CIRC!"));
        }
        continue;
      }
      stack.pop();
      path.delete(nameOf(step));
      if (this.memo(step.sheet, step.row, step.col) === undefined) this.keep(step.sheet, step.row, step.col, this.run(step.sheet, step.row, step.col));
    }
    return this.memo(sheet, row, col)!;
  }

  /** Formülün okuduğu, henüz hesaplanmamış formüller. */
  private *needs(home: Sheet, row: number, col: number) {
    const formula = parseCell(cellAt(home, row, col)!);
    if (typeof formula === "string") return;
    for (const ref of formula.refs) {
      const sheet = this.sheetOf(ref, home);
      if (!sheet) continue;
      const area = this.areaOf(ref, sheet);
      const last = Math.min(area.bottom, usedSize(sheet).rows - 1);
      for (let r = area.top; r <= last; r++) {
        const line = sheet.cells.get(r);
        if (!line) continue;
        for (const [c, cell] of line) {
          if (c >= area.left && c <= area.right && cell.f !== undefined && this.memo(sheet, r, c) === undefined) yield { sheet, row: r, col: c, open: false };
        }
      }
    }
  }

  private run(sheet: Sheet, row: number, col: number): Value {
    const formula = parseCell(cellAt(sheet, row, col)!);
    if (typeof formula === "string") return problem(formula);
    const name = `${sheet.id} ${row} ${col}`;
    if (this.busy.has(name)) return problem("#CIRC!");
    this.busy.add(name);
    try {
      const value = scalar(this.read(formula.node, sheet));
      // Boş hücreyi gösteren formül 0 verir.
      if (value === null) return 0;
      if (typeof value !== "number") return value;
      return Number.isFinite(value) ? tidy(value) : problem("#NUM!");
    } catch (error) {
      if (error instanceof Problem) return error;
      // Çok iç içe dolaylı okuma.
      if (error instanceof RangeError) return problem("#CIRC!");
      throw error;
    } finally {
      this.busy.delete(name);
    }
  }

  private read(node: Node, home: Sheet): Result {
    const { language } = this.env;
    switch (node.type) {
      case "value":
        return node.value;
      case "error":
        throw problem(node.code);
      case "name": {
        const { value } = readTyped(node.name, language);
        if (typeof value === "boolean") return value;
        throw problem("#NAME?");
      }
      case "ref": {
        const sheet = this.sheetOf(node.ref, home);
        if (!sheet) throw problem("#REF!");
        const area = this.areaOf(node.ref, sheet);
        const used = usedSize(sheet);
        return {
          rows: area.bottom - area.top + 1,
          cols: area.right - area.left + 1,
          used: { rows: Math.max(0, used.rows - area.top), cols: Math.max(0, used.cols - area.left) },
          at: (row, col) => this.value(sheet, area.top + row, area.left + col),
        };
      }
      case "sign":
        return each(this.read(node.of, home), (value) => -toNumber(value, language));
      case "percent":
        return each(this.read(node.of, home), (value) => toNumber(value, language) / 100);
      case "math":
        return pair(this.read(node.left, home), this.read(node.right, home), (a, b) => math(node.mark, a, b, language));
      case "call": {
        const found = functionOf(node.name);
        if (!found) throw problem("#NAME?");
        if (node.args.length < found.min || node.args.length > found.max) throw problem("#ERROR!");
        return found.run(node.args.map((arg) => ({ node: arg, read: () => this.read(arg, home) })), this.env);
      }
    }
  }

  /** Hücrenin görünen biçimi; seçilmemişse formülün okuduklarından çıkarılır. */
  format(sheet: Sheet, row: number, col: number, depth = 0): Format {
    const cell = cellAt(sheet, row, col);
    if (cell?.s?.n) return cell.s.n;
    if (cell?.f === undefined || depth > HINT_DEPTH) return "auto";
    const formula = parseCell(cell);
    return (typeof formula !== "string" && this.hint(formula.node, sheet, depth + 1)) || "auto";
  }

  private hint(node: Node | undefined, home: Sheet, depth: number): Format | undefined {
    if (!node) return undefined;
    if (node.type === "ref") {
      const sheet = this.sheetOf(node.ref, home);
      if (!sheet) return undefined;
      const { top, left, bottom } = this.areaOf(node.ref, sheet);
      // Başlık satırının değil, ilk sayının biçimi.
      for (let row = top; row <= Math.min(bottom, top + 5); row++) {
        const cell = cellAt(sheet, row, left);
        if (cell && (cell.f !== undefined || typeof cell.v === "number")) {
          const format = this.format(sheet, row, left, depth);
          return format === "auto" || format === "text" ? undefined : format;
        }
      }
      return undefined;
    }
    if (node.type === "sign") return this.hint(node.of, home, depth);
    if (node.type === "percent") return "percent";
    if (node.type === "call") {
      const name = functionOf(node.name)?.en ?? "";
      if (name === "TODAY" || name === "DATE") return "date";
      if (name === "NOW") return "time";
      const from = FORMAT_FROM[name];
      if (from !== undefined) return this.hint(node.args[from] ?? node.args[0], home, depth);
      return SAME_FORMAT.has(name) ? this.hint(node.args[0], home, depth) : undefined;
    }
    if (node.type !== "math") return undefined;
    const [a, b] = [this.hint(node.left, home, depth), this.hint(node.right, home, depth)];
    const isDate = (format: Format | undefined) => format === "date" || format === "time";
    if (node.mark === "-" && isDate(a) && isDate(b)) return undefined;
    if (node.mark === "+" || node.mark === "-") return a ?? (b === "percent" ? undefined : b);
    if (node.mark === "*") return isCurrency(a) ? a : isCurrency(b) ? b : undefined;
    // ₺ / ₺ bir orandır, ₺ değil.
    return node.mark === "/" && isCurrency(a) && !isCurrency(b) ? a : undefined;
  }
}

const caught = (run: () => Value): Value => {
  try {
    return run();
  } catch (error) {
    if (error instanceof Problem) return error;
    throw error;
  }
};
function each(value: Result, run: (value: Value) => Value): Result {
  if (!isMatrix(value) || (value.rows === 1 && value.cols === 1)) return run(scalar(value));
  return { ...value, used: { rows: value.rows, cols: value.cols }, at: (row, col) => caught(() => run(value.at(row, col))) };
}
/** Aralıkla yapılan işlem her hücrede ayrı yapılır: SUMPRODUCT((A1:A9="x")*B1:B9). */
function pair(a: Result, b: Result, run: (a: Value, b: Value) => Value): Result {
  const single = (value: Result) => !isMatrix(value) || (value.rows === 1 && value.cols === 1);
  if (single(a) && single(b)) return run(scalar(a), scalar(b));
  const size = (side: "rows" | "cols") => {
    const [x, y] = [isMatrix(a) ? a[side] : 1, isMatrix(b) ? b[side] : 1];
    if (x !== y && x !== 1 && y !== 1) throw problem("#VALUE!");
    return Math.max(x, y);
  };
  const [rows, cols] = [size("rows"), size("cols")];
  const at = (value: Result, row: number, col: number) => (isMatrix(value) ? value.at(value.rows === 1 ? 0 : row, value.cols === 1 ? 0 : col) : value);
  const used = (side: "rows" | "cols", whole: number) => Math.min(whole, Math.max(...[a, b].filter(isMatrix).map((value) => (value[side] === 1 ? 1 : value.used[side]))));
  return { rows, cols, used: { rows: used("rows", rows), cols: used("cols", cols) }, at: (row, col) => caught(() => run(at(a, row, col), at(b, row, col))) } satisfies Matrix;
}

function math(mark: string, a: Value, b: Value, language: string): Value {
  if (mark === "&") return toText(a, language) + toText(b, language);
  if ("=<>".includes(mark[0]!)) {
    const order = compare(scalar(a), scalar(b), language);
    return mark === "=" ? order === 0 : mark === "<>" ? order !== 0 : mark === "<" ? order < 0 : mark === ">" ? order > 0 : mark === "<=" ? order <= 0 : order >= 0;
  }
  const [x, y] = [toNumber(a, language), toNumber(b, language)];
  if (mark === "/" && y === 0) throw problem("#DIV/0!");
  const result = mark === "+" ? x + y : mark === "-" ? x - y : mark === "*" ? x * y : mark === "/" ? x / y : x ** y;
  if (!Number.isFinite(result)) throw problem("#NUM!");
  return result;
}
