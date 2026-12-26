import { type Cell, type Sql, Store, StoreError } from "./store";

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
    whole: (work) => storage.transactionSync(work),
  };
}

/** Bir kişinin defteri: kendi SQLite veritabanı olan Durable Object. */
export class Notebook {
  private store: Store | undefined;

  constructor(private readonly state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    try {
      this.store ??= new Store(sqlOf(this.state));
      const body = (await request.json()) as { id?: unknown; ops?: unknown } | null;
      return Response.json(this.answer(new URL(request.url).pathname, body ?? {}) ?? null);
    } catch (error) {
      const known = error instanceof StoreError;
      // Kayda not içeriği girmez: yalnız hatanın türü yazılır.
      if (!known) console.error("defter hatası", (error as Error).name);
      const kind = known ? error.kind : error instanceof SyntaxError ? "invalid" : "other";
      return Response.json({ kind, message: known ? error.message : "" }, { status: known || kind === "invalid" ? 422 : 500 });
    }
  }

  private answer(path: string, { id, ops }: { id?: unknown; ops?: unknown }) {
    const store = this.store!;
    if (path === "/api/open") return store.snapshot();
    if (path === "/api/apply") return store.apply(ops);
    if (path === "/api/content") return store.content(id);
    throw new StoreError("missing", "böyle bir iş yok");
  }
}
