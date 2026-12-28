import url from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";

export const wasm = await WebAssembly.compileStreaming(fetch(url));
