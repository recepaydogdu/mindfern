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
    each: (sql, ...values) => storage.sql.exec(sql, ...values),
    whole: (work) => storage.transactionSync(work),
  };
}

/** İşin yanıtı ya da hatanın türü. Kayda not içeriği girmez: yalnız hatanın adı yazılır. */
export async function answerOf(work: () => Promise<unknown>): Promise<Response> {
  try {
    const answer = await work();
    return answer instanceof Response ? answer : Response.json(answer ?? null);
  } catch (error) {
    const known = error instanceof StoreError;
    if (!known) console.error("defter hatası", (error as Error).name);
    const kind = known ? error.kind : error instanceof SyntaxError ? "invalid" : "other";
    return Response.json({ kind, message: known ? error.message : "" }, { status: known || kind === "invalid" ? 422 : 500 });
  }
}
