import { shift } from "../database/formula";
import type { NumberFormat, Repeat } from "../database/model";
import { addDays, dayDate, dayId } from "../editor/dates";

export const KINDS = ["event", "task", "budget", "idea", "note"] as const;
export type Kind = (typeof KINDS)[number];

/** Bir satır yazıdan anlaşılanlar. */
export interface Understood {
  kind: Kind;
  /** Tarih, saat ve tutar çıkarılınca kalan ad. */
  title: string;
  /** İlk satırdan sonrası. */
  body: string;
  /** `2026-12-25` ya da saatiyle. */
  start?: string;
  end?: string;
  repeat?: Repeat;
  amount?: number;
  currency?: Extract<NumberFormat, "try" | "usd" | "eur" | "gbp">;
}

const LETTERS: Record<string, string> = { ı: "i", İ: "i", I: "i", ş: "s", Ş: "s", ğ: "g", Ğ: "g", ü: "u", Ü: "u", ö: "o", Ö: "o", ç: "c", Ç: "c", â: "a", î: "i", û: "u", "’": "'" };
/** Harfleri sadeleştirir ama uzunluğu değiştirmez; bulunan yer asıl yazıda da aynı yerdir. */
const plain = (text: string) =>
  text.replace(/[^\0-\x7f]|[A-Z]/g, (char) => LETTERS[char] ?? (char.toLowerCase().length === char.length ? char.toLowerCase() : char));

const NUMBERS: Record<string, number> = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const COUNT = String.raw`(\d{1,3}|bir|iki|uc|dort|bes|alti|yedi|sekiz|dokuz|on|an?|one|two|three|four|five|six|seven)`;
const toCount = (word: string) => NUMBERS[word] ?? Number(word);

/** "salıya", "cumadan", "15:00'te" gibi ekler. */
const ENDING = String.raw`(?:'?(?:ya|ye|yi|yu|a|e|i|u|da|de|ta|te|dan|den|tan|ten|na|ne|nda|nde|in|un|ki))?`;
/** "salı günü", "cumaya kadar". */
const DAY_ENDING = String.raw`${ENDING}(?:\s+gunu?(?:ne|nde)?)?(?:\s+kadar)?\b`;

const WEEKDAYS: Record<string, number> = { pazartesi: 1, sali: 2, carsamba: 3, persembe: 4, cumartesi: 6, cuma: 5, pazar: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 0 };
const WEEKDAY = `(${Object.keys(WEEKDAYS).join("|")})`;

const MONTHS: Record<string, number> = {};
["ocak subat mart nisan mayis haziran temmuz agustos eylul ekim kasim aralik", "january february march april may june july august september october november december"].forEach((names) =>
  names.split(" ").forEach((name, month) => (MONTHS[name] = month)),
);
const SHORT: Record<string, number> = {};
["oca sub mar nis may haz tem agu eyl eki kas ara", "jan feb mar apr may jun jul aug sep oct nov dec"].forEach((names) => names.split(" ").forEach((name, month) => (SHORT[name] = month)));
SHORT.sept = 8;
const MONTH = `(${Object.keys(MONTHS).join("|")})`;
const ENGLISH_MONTH = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/;
/** Yanında gün sayısı olunca başka söz sanılmayan İngilizce kısaltmalar. "3 mar" bunlardan değildir, aşağıda daha sıkı koşulla okunur; "may" zaten tam addır. */
const CLEAR_SHORT = "jan|feb|apr|jun|jul|aug|sept|sep|oct|nov|dec";

const UNITS: Record<string, Exclude<Repeat["unit"], "weekday">> = { gun: "day", hafta: "week", ay: "month", yil: "year", sene: "year", day: "day", days: "day", week: "week", weeks: "week", month: "month", months: "month", year: "year", years: "year" };
const UNIT = `(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|")})`;

const CURRENCIES: Record<string, Understood["currency"]> = { "₺": "try", tl: "try", try: "try", lira: "try", liralik: "try", $: "usd", usd: "usd", dolar: "usd", dollars: "usd", dollar: "usd", "€": "eur", eur: "eur", euro: "eur", avro: "eur", "£": "gbp", gbp: "gbp", sterlin: "gbp", pounds: "gbp" };
const AMOUNT = String.raw`(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)`;

const EVENT_WORDS = /\b(toplanti|randevu|sinav|vize|final|bulusma|gorusme|ucus|konser|dugun|dogum gunu|mac|ders|etkinlik|meeting|appointment|exam|flight|concert|wedding|birthday|call)/;

/** Binlik ve ondalık ayracı yazılışından ayırt edilir: 1.250,50 ile 1,250.50 aynı sayıdır. */
function readAmount(text: string): number {
  const last = Math.max(text.lastIndexOf("."), text.lastIndexOf(","));
  const cents = last >= 0 && text.length - last - 1 < 3;
  const whole = (cents ? text.slice(0, last) : text).replace(/[.,]/g, "");
  return Number(cents ? `${whole}.${text.slice(last + 1)}` : whole);
}

export function understand(given: string, now = new Date()): Understood {
  const [first = "", ...rest] = given.normalize("NFC").trim().split("\n");
  const body = rest.join("\n").trim();
  let left = first;
  let look = plain(first);
  let before = [left, look];
  /** Bulunan tarih ya da saat geçersizse ("31 şubat") yazıya geri konur. */
  const putBack = () => void ([left, look] = before as [string, string]);
  /** Eşleşeni yazıdan çıkarır; yerine boşluk koyar ki yerler kaymasın. */
  const take = (pattern: string | RegExp): RegExpExecArray | null => {
    const match = (typeof pattern === "string" ? new RegExp(pattern) : pattern).exec(look);
    if (!match) return null;
    before = [left, look];
    const blank = " ".repeat(match[0].length);
    left = left.slice(0, match.index) + blank + left.slice(match.index + match[0].length);
    look = look.slice(0, match.index) + blank + look.slice(match.index + match[0].length);
    return match;
  };

  let marked: Kind | undefined;
  if (take(/^\s*(?:-\s*)?\[ ?\]\s*|^\s*(?:yapilacak|gorev|todo|task)\s*:\s*/)) marked = "task";
  else if (take(/^\s*(?:fikir|idea)\s*:\s*/)) marked = "idea";
  else if (take(/^\s*(?:not|note)\s*:\s*/)) marked = "note";

  let amount: number | undefined;
  let currency: Understood["currency"];
  const money = take(String.raw`(₺|\$|€|£)\s?${AMOUNT}(?![\d.,]*\d)`);
  if (money) [amount, currency] = [readAmount(money[2]!), CURRENCIES[money[1]!]];
  else {
    const named = take(String.raw`(?<![\d.,])${AMOUNT}\s?(₺|\$|€|£|(?:liralik|lira|tl|try|dolar|dollars?|usd|euro|avro|eur|sterlin|pounds|gbp)${ENDING}\b)`);
    if (named) {
      const name = Object.keys(CURRENCIES).sort((a, b) => b.length - a.length).find((word) => named[2]!.startsWith(word))!;
      [amount, currency] = [readAmount(named[1]!), CURRENCIES[name]];
    }
  }

  const today = dayDate(dayId(now));
  let day: string | undefined;
  let time: string | undefined;
  let endTime: string | undefined;
  let repeat: Repeat | undefined;
  const on = (date: Date) => (day = dayId(date));
  /** Haftanın verilen gününün sıradaki tarihi; `same` ise bugün de sayılır. */
  const next = (weekday: number, same: boolean) => addDays(today, (weekday - today.getDay() + 7) % 7 || (same ? 0 : 7));
  /** Gelecek haftanın verilen günü; hafta pazartesi başlar. */
  const inNextWeek = (weekday: number) => addDays(today, 7 - ((today.getDay() + 6) % 7) + ((weekday + 6) % 7));
  const inMonth = (date: number, month: number, year?: number) => {
    const found = new Date(year ?? today.getFullYear(), month, date, 12);
    if (found.getMonth() !== month) return undefined;
    // Yılı yazılmamış, geçmişte kalan tarih gelecek yıldır.
    if (year === undefined && dayId(found) < dayId(today)) found.setFullYear(found.getFullYear() + 1);
    return found;
  };
  /** "by jan 5", "on january 15": günün başındaki söz de adda kalmaz. */
  const dropLead = ({ 0: words, index }: RegExpExecArray) => {
    const lead = ENGLISH_MONTH.test(words) && /\b(?:on|by)\s+$/.exec(look.slice(0, index));
    if (lead) [left, look] = [left, look].map((text) => text.slice(0, lead.index) + " ".repeat(lead[0].length) + text.slice(index)) as [string, string];
  };
  let match: RegExpExecArray | null;

  // Tekrar
  if (take(/\b(?:her\s+(?:hafta\s+ici|is\s+gunu)|hafta\s+ici\s+her\s+gun|every\s+(?:weekday|workday)|on\s+weekdays)\b/)) repeat = { every: 1, unit: "weekday" };
  else if ((match = take(String.raw`\b(?:her|every)\s+${WEEKDAY}${DAY_ENDING}`))) {
    repeat = { every: 1, unit: "week" };
    on(next(WEEKDAYS[match[1]!]!, true));
  } else if ((match = take(/\b(?:her\s+ayin|every\s+month\s+on\s+the)\s+(\d{1,2})(?:'?[a-z]{1,4})?\b/))) {
    repeat = { every: 1, unit: "month" };
    const wanted = Math.min(31, Math.max(1, Number(match[1])));
    for (let ahead = 0; ahead < 12 && !day; ahead++) {
      const date = new Date(today.getFullYear(), today.getMonth() + ahead, wanted, 12);
      if (date.getDate() === wanted && date >= today) on(date);
    }
  } else if ((match = take(String.raw`\b(?:her\s+)?${COUNT}\s+(gun|hafta|ay|yil)(?:da|de)\s+bir\b`) ?? take(String.raw`\bevery\s+${COUNT}\s+${UNIT}\b`))) {
    repeat = { every: Math.max(1, toCount(match[1]!)), unit: UNITS[match[2]!]! };
  } else if ((match = take(String.raw`\b(?:her|every)\s+${UNIT}\b`))) repeat = { every: 1, unit: UNITS[match[1]!]! };
  else if (take(/\b(?:her\s+(?=sabah|aksam|gece|ogle))|\bevery\s+(?=morning|evening|night)/)) repeat = { every: 1, unit: "day" };

  // Şu andan sonrası
  if ((match = take(String.raw`\b${COUNT}\s+(saat|dakika|dk)\s+sonra\b`) ?? take(String.raw`\bin\s+${COUNT}\s+(hours?|minutes?|mins?)\b`) ?? take(/\b(yarim)\s+(saat)\s+sonra\b/))) {
    const minutes = match[1] === "yarim" ? 30 : toCount(match[1]!) * (/^(saat|hour)/.test(match[2]!) ? 60 : 1);
    const then = new Date(now.getTime() + minutes * 60_000);
    on(then);
    time = `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  }

  // Gün
  if (!day) {
    if ((match = take(/\b(\d{4})-(\d{2})-(\d{2})\b/))) {
      const found = inMonth(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
      if (found) on(found);
      else putBack();
    } else if (
      (match =
        take(String.raw`\b(\d{1,2})\s+${MONTH}${ENDING}(?:\s+(\d{4}))?${DAY_ENDING}`) ??
        take(String.raw`\b(\d{1,2})\s+(${CLEAR_SHORT})\b\.?(?:,?\s+(\d{4})\b)?`) ??
        take(String.raw`\b(\d{1,2})\s+(${Object.keys(SHORT).join("|")})\b(?=\s*(?:\d|$|at\s+\d))(?:\s+(\d{4})\b)?`))
    ) {
      const found = inMonth(Number(match[1]), MONTHS[match[2]!] ?? SHORT[match[2]!]!, match[3] ? Number(match[3]) : undefined);
      if (found) {
        on(found);
        dropLead(match);
      } else putBack();
    } else if (
      (match =
        take(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4})\b)?/) ??
        // Kısaltmanın yanındaki sayı saat, ondalık ya da yüzde ise ("jan 10 am", "dec 3.25") gün değildir.
        take(String.raw`\b(${CLEAR_SHORT}|mar)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?![.:,/]\d|\s?%|\s?(?:am|pm)\b)(?:,?\s+(\d{4})\b)?`))
    ) {
      const found = inMonth(Number(match[2]), MONTHS[match[1]!] ?? SHORT[match[1]!]!, match[3] ? Number(match[3]) : undefined);
      if (found) {
        on(found);
        dropLead(match);
      } else putBack();
    } else if ((match = take(/(?<!saat\s)(?<![\d.:/])\b(0?[1-9]|[12]\d|3[01])([./])(0?[1-9]|1[0-2])(?:\2(\d{4}))?(?:'?(?:ya|ye|a|e|te|ta|de|da))?\b(?![.:/]?\d)/))) {
      const found = inMonth(Number(match[1]), Number(match[3]) - 1, match[4] ? Number(match[4]) : undefined);
      if (found) on(found);
      else putBack();
    } else if (take(/\b(?:obur\s+gun|ertesi\s+gun|yarindan\s+sonra|day\s+after\s+tomorrow)\b/)) on(addDays(today, 2));
    else if (take(String.raw`\b(?:yarin|tomorrow)${DAY_ENDING}`)) on(addDays(today, 1));
    else if ((match = take(String.raw`\b(?:haftaya|(?:gelecek|onumuzdeki)\s+hafta|next\s+week)\s+(?:on\s+)?${WEEKDAY}${DAY_ENDING}`) ?? take(String.raw`\b(?:gelecek|onumuzdeki|next)\s+${WEEKDAY}${DAY_ENDING}`))) on(inNextWeek(WEEKDAYS[match[1]!]!));
    else if ((match = take(String.raw`\b(?:(?:bu|this|on|by)\s+)?${WEEKDAY}${DAY_ENDING}`))) on(next(WEEKDAYS[match[1]!]!, false));
    else if (take(String.raw`\b(?:bugun|today|bu\s+(?:aksam|gece|sabah|ogle(?:n|den\s+sonra)?)(?!\s+\d)|tonight)${DAY_ENDING}`)) on(today);
    else if (take(/\bbu\s+(?=(?:aksam|gece|sabah|ogle)\w*\s+\d)/)) on(today);
    else if ((match = take(String.raw`\b${COUNT}\s+(gun|hafta|ay|yil)\s+sonra\b`) ?? take(String.raw`\bin\s+${COUNT}\s+${UNIT}\b`))) day = shift(dayId(today), toCount(match[1]!), UNITS[match[2]!]!);
    else if (take(/\b(?:hafta\s+sonu(?:na|nda)?|this\s+weekend)\b/)) on(next(6, true));
    else if (take(/\b(?:ay\s+sonu(?:na|nda)?|end\s+of\s+(?:the\s+)?month)(?:\s+kadar)?\b/)) on(new Date(today.getFullYear(), today.getMonth() + 1, 0, 12));
    else if (take(/\b(?:haftaya|(?:gelecek|onumuzdeki)\s+hafta|next\s+week)\b/)) on(addDays(today, 7));
    else if (take(/\b(?:gelecek|onumuzdeki)\s+ay\b|\bnext\s+month\b/)) day = shift(dayId(today), 1, "month");
  }

  // Saat
  if (!time) {
    const [left_, look_] = [left, look];
    const put = (hour: number, minute = 0) => (hour < 24 && minute < 60 ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` : undefined);
    const HOUR = String.raw`(\d{1,2})[:.](\d{2})`;
    if ((match = take(String.raw`\b(?:saat\s+|at\s+|from\s+)?${HOUR}\s*(?:-|–|to)\s*${HOUR}(?:\s+aras[iı])?\b`))) {
      time = put(Number(match[1]), Number(match[2]));
      endTime = put(Number(match[3]), Number(match[4]));
    } else if ((match = take(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s?(am|pm)\b/))) time = put((Number(match[1]) % 12) + (match[3] === "pm" ? 12 : 0), Number(match[2] ?? 0));
    else if ((match = take(String.raw`\b(?:(sabah|ogle|oglen|ogleden\s+sonra|aksam|gece)\s+)?(?:saat\s+|at\s+)?(?<![\d.])(\d{1,2}):(\d{2})${ENDING}\b`) ?? take(String.raw`\b(?:()saat\s+)(\d{1,2})\.(\d{2})${ENDING}\b`) ?? (day ? take(String.raw`(?<![\d.,])\b()(\d{1,2})\.([0-5]\d)${ENDING}\b(?![.,]?\d)`) : null)))
      time = put(Number(match[2]) + (/^(aksam|ogleden)/.test(match[1] ?? "") && Number(match[2]) < 12 ? 12 : 0), Number(match[3]));
    else if ((match = take(String.raw`\b(sabah|ogleden\s+sonra|oglen|ogle|aksam|gece)\s+(?:saat\s+)?(\d{1,2})(\s+bucuk)?${ENDING}\b(?!\s*\d)`) ?? take(String.raw`\b()(?:saat|at)\s+(\d{1,2})(\s+bucuk)?${ENDING}\b(?!\s*\d)`))) {
      const hour = Number(match[2]);
      const part = match[1]!;
      // "saat 3" günlük konuşmada öğleden sonradır; "sabah 3" değildir.
      const late = part ? /^(ogleden|aksam)/.test(part) || (part === "gece" && hour >= 8) || (/^ogle/.test(part) && hour < 6) : hour >= 1 && hour <= 6;
      time = put(hour + (late && hour < 12 ? 12 : 0), match[3] ? 30 : 0);
    }
    if (match && !time) [left, look] = [left_, look_];
  }
  if (time && !day) {
    // Günü yazılmamışsa ve saat geçtiyse yarın demektir.
    const passed = `${dayId(now)}T${time}` <= `${dayId(now)}T${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    on(passed ? addDays(today, 1) : today);
  }
  if (repeat && !day) on(today);
  if (repeat?.unit === "weekday") {
    const first = dayDate(day!);
    // Hafta sonuna düşen ilk gün pazartesiye kayar.
    if (first.getDay() % 6 === 0) on(addDays(first, first.getDay() ? 2 : 1));
  }

  const start = day && (time ? `${day}T${time}` : day);
  const end = day && time && endTime && endTime > time ? `${day}T${endTime}` : undefined;
  const title = left
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,.;:–-]+|[\s,;:–-]+$/g, "")
    .trim();
  const kind = marked ?? (amount !== undefined ? "budget" : start && (time || EVENT_WORDS.test(look)) ? "event" : start ? "task" : "note");
  return {
    kind,
    title: title || first.trim(),
    body,
    ...(start && { start }),
    ...(end && { end }),
    ...(repeat && { repeat }),
    ...(amount !== undefined && { amount, currency }),
  };
}
