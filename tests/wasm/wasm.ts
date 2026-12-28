import { readFileSync } from "node:fs";

export const wasm = new WebAssembly.Module(readFileSync("node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm"));
