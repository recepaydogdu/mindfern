import init, { type Database, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import type { Cell, Sql } from "../../server/src/sql";

type Row = Record<string, Cell>;
/** Paketin tanımında bu seçenek yazmaz; kodunda vardır. */
type Start = (options: { instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void): void }) => Promise<Sqlite3Static>;

/**
 * SQLite'ı kurar. wasm dosyasını kendimiz veririz: paketin kendi yolu onu, tarayıcıda varsa, siteler arası ortak
 * depoya da yazar ve sekme kapandıktan sonra orada iz bırakırdı.
 */
export const startSqlite = (wasm: WebAssembly.Module): Promise<Sqlite3Static> =>
  new Promise((done, fail) => {
    (init as unknown as Start)({ instantiateWasm: (imports, ready) => void WebAssembly.instantiate(wasm, imports).then(ready, fail) }).then(done, fail);
  });

/** Yalnız bellekte duran boş bir veritabanı. */
export function openMemory(sqlite: Sqlite3Static): Database {
  const db = new sqlite.oo1.DB(":memory:");
  // Durable Object'te ve Node'da açıktır, burada öntanımlı kapalı: açılmazsa silinen sayfanın içeriği geride kalır.
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

/** Tarayıcıdaki SQLite; sunucuda Durable Object'inkinin (`server/src/durable.ts`) yaptığı iş. */
export function sqlOf(db: Database): Sql {
  return {
    run: (query: string, ...values: Cell[]) => db.exec({ sql: query, ...(values.length && { bind: values }), rowMode: "object", returnValue: "resultRows" }) as unknown as Row[],
    *each(query, ...values) {
      const asked = db.prepare(query);
      try {
        if (values.length) asked.bind(values);
        while (asked.step()) yield asked.get({}) as Row;
      } finally {
        asked.finalize();
      }
    },
    whole(work) {
      db.exec("BEGIN");
      try {
        const answer = work();
        db.exec("COMMIT");
        return answer;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
