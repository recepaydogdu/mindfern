import { DatabaseSync } from "../node-sqlite";
import { runAll as run } from "./vitest";

/** Deponun var olan sınamaları, değiştirilmeden. */
export async function runAll() {
  await import("../../server.test");
  await import("../../shared.test");
  await import("../../find-ten.test");
  return { ...(await run()), databases: DatabaseSync.made };
}
