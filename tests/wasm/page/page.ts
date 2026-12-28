import url from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import { openMemory, sqlOf, startSqlite } from "../../../src/sample/sql";
import { scenario } from "../scenario";

/* Gerçek tarayıcıda: açılma süresi, uydurma defter ve istenirse (`?sinamalar`) deponun kendi sınamaları. */
const answer: Record<string, unknown> = {};
try {
  const t0 = performance.now();
  const wasm = await WebAssembly.compileStreaming(fetch(url));
  const t1 = performance.now();
  const sqlite = await startSqlite(wasm);
  const t2 = performance.now();
  const db = openMemory(sqlite);
  answer.scenario = scenario(sqlOf(db));
  const t3 = performance.now();
  scenario(sqlOf(openMemory(sqlite)), 300);
  answer.times = { indirVeDerle: t1 - t0, kur: t2 - t1, kucukDefter: t3 - t2, ucYuzSayfa: performance.now() - t3 };
  answer.memory = { wasm: sqlite.wasm.heap8u().byteLength };
  answer.version = sqlite.version.libVersion;
  answer.vfs = sqlite.capi.sqlite3_js_vfs_list();
  if (location.search.includes("sinamalar")) answer.tests = await (await import("./tests")).runAll();
} catch (error) {
  answer.error = String(error);
}
Object.assign(globalThis, { answer });
document.getElementById("out")!.textContent = JSON.stringify(answer, null, 1).slice(0, 4000);
