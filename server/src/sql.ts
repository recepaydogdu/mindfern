import type { ErrorKind } from "../../src/store/types";

/** Cloudflare'e bağlı olmayan SQLite: Durable Object'te onunki, sınamalarda Node'unki. */
export type Cell = string | number | null;
export interface Sql {
  /** Çalıştırır ve bütün satırları verir. */
  run(sql: string, ...values: Cell[]): Record<string, Cell>[];
  /** Ya bütünüyle yazılır ya da hiç. */
  whole<T>(work: () => T): T;
}

export class StoreError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    /** Hatanın olduğu sayfa. */
    readonly page?: string,
  ) {
    super(message);
  }
}
export const invalid = (message: string) => new StoreError("invalid", message);

/** Aramada fark sayılmayan harfleri eşitler: İ, I ve ı → i; ş → s; ğ → g; é → e. Rust'taki `fold` ile aynıdır. */
export const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/Σ/g, "σ").toLowerCase().replace(/ı/g, "i");

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
export const isText = (value: unknown): value is string => typeof value === "string";
