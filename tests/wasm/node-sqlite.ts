import type { Database } from "@sqlite.org/sqlite-wasm";
import type { Cell } from "../../server/src/sql";
import { openMemory, sqlOf as driver, startSqlite } from "../../src/sample/sql";
import { wasm } from "./wasm";

/*
 * `MINDFERN_WASM=1` iken sınamalardaki `node:sqlite`ın ve `tests/sqlite.ts`in yerine geçer: aynı sınamalar, tarayıcıda
 * çalışacak SQLite ve onun sürücüsüyle koşar. Yalnız sınamaların doğrudan kullandıkları vardır.
 */
const sqlite = await startSqlite(wasm);
export const VERSION = sqlite.version.libVersion;

export class DatabaseSync {
  static made = 0;
  readonly inner: Database;
  constructor(_: string) {
    this.inner = openMemory(sqlite);
    // Bu derlemenin sayfası 8 KB'tır; yer hesabını sayan sınamalar 4 KB bekler.
    this.inner.exec("PRAGMA page_size = 4096");
    DatabaseSync.made++;
  }
  exec(query: string) {
    this.inner.exec(query);
  }
  prepare(query: string) {
    const all = (...values: Cell[]) => driver(this.inner).run(query, ...values);
    return { all, run: all, get: (...values: Cell[]) => all(...values)[0] };
  }
}

export function sqlOf({ inner }: DatabaseSync) {
  const sql = driver(inner);
  return {
    ...sql,
    run(query: string, ...values: Cell[]) {
      // Durable Object'in sınırı; `tests/sqlite.ts` ile aynı.
      if (values.length > 100) throw new Error("bir sorguda en çok 100 değer");
      return sql.run(query, ...values);
    },
  };
}
