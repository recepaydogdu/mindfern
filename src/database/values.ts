import { dayDate, dayId, dayLabel } from "../editor/dates";
import { clockTag, hourStyle } from "../i18n/region";
import { type DateValue, type Field, type FileValue, newOption, optionOf, type Option, type Value, valueOf } from "./model";
import type { Page } from "../store/types";
import { fold } from "../ui/fold";

const CURRENCIES: Record<string, string> = { try: "TRY", usd: "USD", eur: "EUR", gbp: "GBP" };
const formats = new Map<string, Intl.NumberFormat>();

function numberFormat(language: string, format: string | undefined): Intl.NumberFormat {
  const key = `${language} ${format}`;
  let found = formats.get(key);
  if (!found) {
    const currency = format && CURRENCIES[format];
    found = new Intl.NumberFormat(language, {
      maximumFractionDigits: currency ? 2 : 10,
      // 13,5 lira "13,50" yazılır; kuruşu yoksa "13" kalır.
      ...(currency && { trailingZeroDisplay: "stripIfInteger" }),
      useGrouping: format !== undefined && format !== "plain" && format !== "stars",
      ...(currency && { style: "currency", currency }),
      ...(format === "percent" && { style: "percent" }),
    });
    formats.set(key, found);
  }
  return found;
}

export const formatNumber = (value: number, language: string, format?: string) =>
  // Yüzde alanına 12 yazan %12 görmek ister, %1200 değil.
  numberFormat(language, format).format(format === "percent" ? value / 100 : value);

/** Hücreyi düzenlerken gösterilen, gruplanmamış yazılış. */
export const editNumber = (value: number, language: string) => numberFormat(language, undefined).format(value);

/** "1.234,5 ₺", "%12" veya "1,234.5" gibi yazılanı sayıya çevirir. */
export function parseNumber(typed: string, language: string): number | undefined {
  let digits = typed.replace(/[\s%₺$€£]|TL\b/gi, "").replace(/^[−–]/, "-");
  const comma = digits.lastIndexOf(",");
  const dot = digits.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    // İkisi de varsa sonuncusu ondalık ayracıdır.
    digits = comma > dot ? digits.replaceAll(".", "").replace(",", ".") : digits.replaceAll(",", "");
  } else if (comma >= 0 || dot >= 0) {
    const mark = comma >= 0 ? "," : ".";
    const decimal = language === "tr" ? "," : ".";
    const groups = mark !== decimal && (mark === "," ? /^-?\d{1,3}(,\d{3})+$/ : /^-?\d{1,3}(\.\d{3})+$/).test(digits);
    digits = groups ? digits.replaceAll(mark, "") : digits.replace(mark, ".");
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(digits)) return undefined;
  const value = Number(digits);
  return Number.isFinite(value) ? value : undefined;
}

const times = new Map<string, Intl.DateTimeFormat>();
export function timeLabel(clock: string, language: string): string {
  const tag = clockTag(language);
  let format = times.get(tag);
  if (!format) times.set(tag, (format = new Intl.DateTimeFormat(tag, { hour: hourStyle(tag), minute: "2-digit" })));
  return format.format(new Date(`2000-01-01T${clock}`));
}

const momentLabel = (moment: string, language: string, now?: Date) => {
  const [day, clock] = moment.split("T");
  return dayLabel(day!, language, now) + (clock ? ` ${timeLabel(clock, language)}` : "");
};

export function dateLabel({ start, end }: DateValue, language: string, now?: Date): string {
  if (!end) return momentLabel(start, language, now);
  const [day, clock] = end.split("T");
  const sameDay = start.startsWith(day!) && clock;
  return `${momentLabel(start, language, now)} → ${sameDay ? timeLabel(clock, language) : momentLabel(end, language, now)}`;
}

/** Yerel saatle `2026-12-25T14:30`. */
export const momentId = (time: number | Date) => {
  const date = new Date(time);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${dayId(date)}T${two(date.getHours())}:${two(date.getMinutes())}`;
};

/** Değerin düz yazı hâli: aramada, kopyalamada ve tür değiştirirken kullanılır. */
export function textOf(row: Page, field: Field, language: string): string {
  const value = valueOf(row, field);
  if (value === undefined) return "";
  switch (field.type) {
    case "number":
      return formatNumber(value as number, language, field.format === "bar" || field.format === "stars" ? "plain" : field.format);
    case "select":
    case "status":
      return optionOf(field, value)!.name;
    case "multi":
    case "person":
    case "relation":
      return (value as string[]).map((id) => optionOf(field, id)!.name).join(", ");
    case "date": {
      const { start, end } = value as DateValue;
      return end ? `${start} → ${end}` : start;
    }
    case "created":
    case "edited":
      return momentId(value as number);
    case "check":
      return value ? "✓" : "";
    case "files":
      return (value as FileValue[]).map(({ name }) => name).join(", ");
    default:
      return value as string;
  }
}

const YES = new Set(["✓", "x", "1", "true", "evet", "yes", "dogru", "tamam"]);

function parseDate(typed: string): DateValue | undefined {
  const find = (part: string) => {
    const iso = /(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}:\d{2}))?/.exec(part);
    const local = /(\d{1,2})[./](\d{1,2})[./](\d{4})(?: (\d{1,2}:\d{2}))?/.exec(part);
    const [year, month, day, clock] = iso ? iso.slice(1) : local ? [local[3], local[2], local[1], local[4]] : [];
    if (!year) return undefined;
    const id = `${year}-${month!.padStart(2, "0")}-${day!.padStart(2, "0")}`;
    // 31 Şubat gibi olmayan bir gün sessizce Mart'a kaymasın.
    const date = dayDate(id);
    if (Number.isNaN(date.getTime()) || dayId(date) !== id) return undefined;
    return clock ? `${id}T${clock.padStart(5, "0")}` : id;
  };
  const [first, second] = typed.split("→");
  const start = find(first!);
  const end = second && find(second);
  return start ? { start, ...(end && end >= start && { end }) } : undefined;
}

/**
 * Yazıyı alanın değerine çevirir. Seçenekli alanda olmayan seçenek eklenir; eklenenler
 * `options` listesine konur. Çevrilemeyen yazı `undefined` verir.
 */
export function parseValue(typed: string, field: Field, language: string, options: Option[]): Value | undefined {
  const clean = typed.trim();
  if (!clean) return undefined;
  const option = (name: string) => {
    const known = options.find((each) => fold(each.name) === fold(name));
    if (known) return known.id;
    const added = newOption(name, options);
    options.push(added);
    return added.id;
  };
  switch (field.type) {
    case "number":
      return parseNumber(clean, language);
    case "select":
    case "status":
      return option(clean);
    case "multi":
    case "person":
      return [...new Set(clean.split(",").map((name) => name.trim()).filter(Boolean).map(option))];
    case "date":
      return parseDate(clean);
    case "check":
      return YES.has(fold(clean)) || undefined;
    case "text":
    case "url":
    case "email":
    case "phone":
      return clean;
    default:
      return undefined;
  }
}
