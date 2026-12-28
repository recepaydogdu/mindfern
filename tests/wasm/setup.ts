import { afterAll } from "vitest";
import * as wasm from "./node-sqlite";

// Bazı sınamalar Node'unkini doğrudan ister.
const builtin = process.getBuiltinModule.bind(process);
process.getBuiltinModule = ((id: string) => (id === "node:sqlite" ? wasm : builtin(id))) as typeof process.getBuiltinModule;
afterAll(() => console.log(`wasm SQLite ${wasm.VERSION}, ${wasm.DatabaseSync.made} veritabanı`));
