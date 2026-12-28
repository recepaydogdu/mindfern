// @vitest-environment node
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { openMemory, sqlOf as inBrowser, startSqlite } from "../src/sample/sql";
import { sqlOf } from "./sqlite";
import { scenario } from "./wasm/scenario";

/* Deponun bütün sınamalarını tarayıcıdaki SQLite ile koşmak için: `npx vitest run --config tests/wasm/vitest.config.ts`. */

it("defter, tarayıcının SQLite'ında sunucudakiyle aynı yanıtları verir", async () => {
  const wasm = new WebAssembly.Module(readFileSync("node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"));
  const sqlite = await startSqlite(wasm);
  const known = scenario(sqlOf(new DatabaseSync(":memory:")));
  for (const many of [0, 40]) expect(scenario(inBrowser(openMemory(sqlite)), many)).toEqual(many ? scenario(sqlOf(new DatabaseSync(":memory:")), many) : known);
  // Karşılaştırılanın kendisi de boş ya da yanlış olmasın.
  expect(known.refused).toEqual(["sayfa kendi içine taşınamaz", "böyle bir işlem yok", "sayfa bulunamadı"]);
  expect(known.search).toMatchObject({ CIGDEM: [["gezi", expect.anything()]], ışık: [["tahta", expect.anything()]], kalıcı: [] });
  expect(known.versions).toHaveLength(1);
  if (process.env.SCENARIO) writeFileSync(process.env.SCENARIO, JSON.stringify(known));
});
