import type { DatabaseSync } from "node:sqlite";
import type { Cell, Sql } from "../server/src/sql";

/** Node'un SQLite'ı; sınamalarda Durable Object'inkinin yerine geçer. */
export function sqlOf(db: DatabaseSync): Sql {
  return {
    run(sql: string, ...values: Cell[]) {
      if (!values.length && sql.includes(";")) return db.exec(sql), [];
      // Durable Object'in sınırı; Node'unki daha geniş olduğu için burada ayrıca bakılır.
      if (values.length > 100) throw new Error("bir sorguda en çok 100 değer");
      return db.prepare(sql).all(...values) as Record<string, Cell>[];
    },
    each: (sql, ...values) => db.prepare(sql).iterate(...values) as Iterable<Record<string, Cell>>,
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
