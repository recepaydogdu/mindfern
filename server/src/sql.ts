import type { ErrorKind } from "../../src/store/types";

/** Cloudflare'e bağlı olmayan SQLite: Durable Object'te onunki, sınamalarda Node'unki. */
export type Cell = string | number | null;
export interface Sql {
  /** Çalıştırır ve bütün satırları verir. */
  run(sql: string, ...values: Cell[]): Record<string, Cell>[];
  /** Satırları birer birer verir; uzun yazıların hepsi aynı anda belleğe alınmaz. Sürerken yazılmaz. */
  each(sql: string, ...values: Cell[]): Iterable<Record<string, Cell>>;
  /** Ya bütünüyle yazılır ya da hiç. */
  whole<T>(work: () => T): T;
}

export class StoreError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    /** Hatanın olduğu sayfa. */
    readonly page?: string,
    /** Günlük hak dolduysa yenileneceği an. */
    readonly until?: number,
  ) {
    super(message);
  }
}
export const invalid = (message: string) => new StoreError("invalid", message);

/** Aramada fark sayılmayan harfleri eşitler: İ, I ve ı → i; ş → s; ğ → g; é → e. Rust'taki `fold` ile aynıdır. */
export const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/Σ/g, "σ").toLowerCase().replace(/ı/g, "i");

/** Mac uygulaması 127 kattan derin bir yedeği okuyamaz; değerler yedekte üç kat daha içeride durur. */
const DEEPEST = 120;
/** İç içe değer fazla derin mi? Derini yazılsa bir daha okunamaz, alan açılmazdı. Kendini çağırmaz: yoksa denetimin kendisi taşardı. */
export function tooDeep(value: unknown): boolean {
  const inside = (all: unknown[]) => all.filter((each) => typeof each === "object" && each !== null) as object[];
  let layer = inside([value]);
  for (let depth = 0; layer.length; depth++) {
    if (depth >= DEEPEST) return true;
    layer = layer.flatMap((each) => inside(Object.values(each)));
  }
  return false;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isText = (value: unknown): value is string => typeof value === "string";
