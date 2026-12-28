import type { Plugin } from "vite";
import base from "../../vite.config";

/** Deponun var olan sınamalarını tarayıcıdaki SQLite ile koşar: `npx vitest run --config tests/wasm/vitest.config.ts`. */
const OURS = new URL("node-sqlite.ts", import.meta.url).pathname;
const USERS = ["server", "server-sync", "shared", "sync", "files", "web-random", "find-ten", "backups", "web-account", "web-ledger", "limits", "closed-account", "leave-account", "connect", "door", "push"];
const swap: Plugin = {
  name: "wasm-sqlite",
  enforce: "pre",
  // `node:` ile başlayan ad eklentilere sorulmadan Node'a verilir; o yüzden yazının kendisi değişir.
  transform: (code, id) => (/\/tests\/[^/]+\.ts$/.test(id) ? code.replaceAll(/(["'])(node:sqlite|\.\/sqlite)\1/g, (all, _quote, _name, at: number) => (code.lastIndexOf("getBuiltinModule", at) === at - "getBuiltinModule(".length ? all : JSON.stringify(OURS))) : undefined),
};
export default (env: { mode: string; command: "serve" }) => {
  const config = base(env);
  return { ...config, root: new URL("../..", import.meta.url).pathname, plugins: [swap, ...config.plugins!], test: { ...config.test, testTimeout: 30_000, setupFiles: [new URL("setup.ts", import.meta.url).pathname], include: USERS.map((name) => `tests/${name}.test.ts`) } };
};
