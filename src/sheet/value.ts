import { parseNumber } from "../database/values";
import { dayLabelShort } from "./dateText";
import { fold } from "../ui/Menu";

export const ERRORS = ["#ERROR!", "#CIRC!", "#N/A", "#NAME?", "#VALUE!", "#DIV/0!", "#REF!", "#NUM!"] as const;
export type ErrorCode = (typeof ERRORS)[number];
/** Hücrede görünen hata; hesap sırasında fırlatılır, hücrede değer olarak durur. */
export class Problem {
  constructor(readonly code: ErrorCode) {}
}
const problems = Object.fromEntries(ERRORS.map((code) => [code, new Problem(code)])) as Record<ErrorCode, Problem>;
export const problem = (code: ErrorCode) => problems[code];

export type Value = number | string | boolean | null | Problem;

export const FORMATS = ["auto", "int", "two", "group", "percent", "try", "usd", "eur", "gbp", "date", "time", "text"] as const;
export type Format = (typeof FORMATS)[number];
const CURRENCIES = { try: "TRY", usd: "USD", eur: "EUR", gbp: "GBP" } as const;
export const isCurrency = (format: Format | undefined): format is keyof typeof CURRENCIES => !!format && format in CURRENCIES;

const DAY = 86_400_000;
const START = Date.UTC(1899, 11, 30);
/** Tarihler Excel'deki gibi gün sayısıdır; böylece toplanıp çıkarılabilir. */
export const serial = (year: number, month: number, day: number) => {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return Math.round((date.getTime() - START) / DAY);
};
export const fromSerial = (days: number) => new Date(START + Math.round(days * 86_400) * 1000);
export const serialNow = (now: Date) =>
  serial(now.getFullYear(), now.getMonth() + 1, now.getDate()) + (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86_400;
const FARTHEST_DAY = serial(9999, 12, 31);
export const isSerial = (days: number) => days >= 0 && days <= FARTHEST_DAY;

const TRUTHS: Record<string, boolean> = { true: true, dogru: true, false: false, yanlis: false };
export const boolText = (value: boolean, language: string) => (language === "tr" ? (value ? "DOĞRU" : "YANLIŞ") : value ? "TRUE" : "FALSE");

/** 0,1 + 0,2 sonucu 0,30000000000000004 görünmesin. */
export const tidy = (value: number) => Number(value.toPrecision(14));

const formats = new Map<string, Intl.NumberFormat>();
function numberFormat(language: string, format: Format): Intl.NumberFormat {
  const key = `${language} ${format}`;
  let found = formats.get(key);
  if (!found) {
    const fixed = (digits: number) => ({ minimumFractionDigits: digits, maximumFractionDigits: digits });
    found = new Intl.NumberFormat(language, {
      useGrouping: format !== "auto" && format !== "text",
      ...(format === "int" ? { ...fixed(0), useGrouping: false } : format === "two" ? { ...fixed(2), useGrouping: false } : { maximumFractionDigits: format === "auto" || format === "text" ? 10 : 2 }),
      ...(format === "percent" && { style: "percent", maximumFractionDigits: 2 }),
      ...(isCurrency(format) && { style: "currency", currency: CURRENCIES[format], ...fixed(2) }),
    });
    formats.set(key, found);
  }
  return found;
}

/** Değerin hücrede görünen yazılışı. */
export function show(value: Value, format: Format, language: string): string {
  if (value === null) return "";
  if (value instanceof Problem) return value.code;
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return boolText(value, language);
  if ((format === "date" || format === "time") && isSerial(value)) return dayLabelShort(fromSerial(value), language, format === "time");
  const plain = format === "date" || format === "time" ? "auto" : format;
  if (plain === "auto" && value !== 0 && (Math.abs(value) >= 1e15 || Math.abs(value) < 1e-9)) return value.toExponential().replace(".", language === "tr" ? "," : ".");
  return numberFormat(language, plain).format(tidy(value) || 0);
}

/** Düzenlerken görünen yazı: biçimsiz ve yeniden okununca aynı değeri veren hâl. */
export function editText(value: Value, format: Format, language: string): string {
  if (typeof value === "string") return format !== "text" && (value.startsWith("=") || value.startsWith("'") || typeof readTyped(value, language).value !== "string") ? `'${value}` : value;
  if (typeof value !== "number") return show(value, format, language);
  if ((format === "date" || format === "time") && isSerial(value)) {
    const date = fromSerial(value);
    const two = (n: number) => String(n).padStart(2, "0");
    const day = `${two(date.getUTCDate())}.${two(date.getUTCMonth() + 1)}.${String(date.getUTCFullYear()).padStart(4, "0")}`;
    return format === "time" ? `${day} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}` : day;
  }
  const digits = (number: number) => String(number).replace(".", language === "tr" ? "," : ".");
  return format === "percent" ? (language === "tr" ? `%${digits(tidy(value * 100))}` : `${digits(tidy(value * 100))}%`) : digits(value);
}

const MONTHS = ["oca", "sub", "mar", "nis", "may", "haz", "tem", "agu", "eyl", "eki", "kas", "ara"];
const MONTHS_EN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function readDate(text: string): { value: number; format: Format } | undefined {
  const [, day, clock] = /^(.*?)(?:[ T](\d{1,2}:\d{2}))?$/s.exec(text)!;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(day!);
  const local = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(day!);
  const named = /^(\d{1,2}) (\p{L}{3,9})\.? (\d{4})$/u.exec(day!);
  let parts: number[] | undefined;
  if (iso) parts = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) parts = [Number(local[3]), Number(local[2]), Number(local[1])];
  else if (named) {
    const month = [MONTHS, MONTHS_EN].map((list) => list.indexOf(fold(named[2]!).slice(0, 3))).find((at) => at >= 0);
    if (month !== undefined) parts = [Number(named[3]), month + 1, Number(named[1])];
  }
  if (!parts) return undefined;
  const value = serial(parts[0]!, parts[1]!, parts[2]!);
  const date = fromSerial(value);
  // 31 Şubat gibi olmayan bir gün yazı olarak kalır.
  if (!isSerial(value) || date.getUTCMonth() + 1 !== parts[1] || date.getUTCDate() !== parts[2]) return undefined;
  const [hour, minute] = clock?.split(":").map(Number) ?? [];
  if (hour === undefined) return { value, format: "date" };
  return hour < 24 && minute! < 60 ? { value: value + (hour * 60 + minute!) / 1440, format: "time" } : undefined;
}

/** Yazılanı değere çevirir: "12,5", "%20", "₺100", "25.12.2026", "DOĞRU". Başına konan ' yazı olarak bırakır. */
export function readTyped(typed: string, language: string): { value: Value; format?: Format } {
  if (typed.startsWith("'")) return { value: typed.slice(1) };
  const text = typed.trim();
  if (!text) return { value: typed === "" ? null : typed };
  const truth = TRUTHS[fold(text)];
  if (truth !== undefined) return { value: truth };
  const date = readDate(text);
  if (date) return date;
  // "0532 123 45 67" telefon numarası ve "007" gibi kodlar sayıya çevrilmez.
  if (/^0\d/.test(text) || /\d \d/.test(text)) return { value: typed };
  const number = parseNumber(text, language);
  if (number === undefined) return { value: typed };
  if (text.includes("%")) return { value: tidy(number / 100), format: "percent" };
  const currency: Format | undefined = /₺|TL$/i.test(text) ? "try" : text.includes("$") ? "usd" : text.includes("€") ? "eur" : text.includes("£") ? "gbp" : undefined;
  return { value: number, ...(currency && { format: currency }) };
}
