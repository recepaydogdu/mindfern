import type { ErrorKind } from "../../src/store/types";
import { type Cell, type Sql, StoreError } from "./sql";

/** Durable Object'in SQLite'ı; okunan ve yazılan satırları da sayar. */
export function sqlOf({ storage }: DurableObjectState, count = { read: 0, written: 0 }): Sql {
  return {
    run(sql: string, ...values: Cell[]) {
      const cursor = storage.sql.exec(sql, ...values);
      const rows = cursor.toArray();
      count.read += cursor.rowsRead;
      count.written += cursor.rowsWritten;
      return rows;
    },
    *each(sql, ...values) {
      const cursor = storage.sql.exec(sql, ...values);
      try {
        yield* cursor;
      } finally {
        count.read += cursor.rowsRead;
      }
    },
    whole: (work) => storage.transactionSync(work),
  };
}

/** Günlük hak doldu. Mac uygulaması ne kadar bekleyeceğini `retry-after`dan, tarayıcı `until`den bilir. */
export const tired = (kind: ErrorKind, until: number, message = "bugünkü hak doldu") =>
  Response.json({ kind, message, until }, { status: 429, headers: { "cache-control": "no-store", "retry-after": String(Math.max(1, Math.ceil((until - Date.now()) / 1000))) } });

/** İşin yanıtı ya da hatanın türü. Kayda not içeriği girmez: yalnız hatanın adı yazılır. */
export async function answerOf(work: () => Promise<unknown>): Promise<Response> {
  try {
    const answer = await work();
    return answer instanceof Response ? answer : Response.json(answer ?? null);
  } catch (error) {
    const known = error instanceof StoreError;
    if (!known) console.error("defter hatası", (error as Error).name);
    if (known && error.until) return tired(error.kind, error.until, error.message);
    const kind = known ? error.kind : error instanceof SyntaxError ? "invalid" : "other";
    return Response.json({ kind, message: known ? error.message : "" }, { status: known || kind === "invalid" ? 422 : 500 });
  }
}
