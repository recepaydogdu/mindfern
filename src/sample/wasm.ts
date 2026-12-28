import address from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";

/** SQLite'ın kendisi. Sayfanın betiğiyle aynı anda inmeye başlar. */
export const wasm: Promise<WebAssembly.Module> = (async () => {
  const answer = await fetch(address);
  if (!answer.ok) throw new Error(`wasm inmedi: ${answer.status}`);
  // Dosya başka bir türle gelirse akarken derlenemez; bütünü beklenir.
  if (answer.headers.get("content-type")?.startsWith("application/wasm") && "compileStreaming" in WebAssembly) return WebAssembly.compileStreaming(answer);
  return WebAssembly.compile(await answer.arrayBuffer());
})();
// Hatayı `start.ts` gösterir; o bakana kadar sahipsiz sayılmasın.
wasm.catch(() => {});
