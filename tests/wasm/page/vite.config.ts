import type { Plugin } from "vite";
import { defineConfig } from "vite";
import base from "../../../vite.config";

const here = (name: string) => new URL(name, import.meta.url).pathname;
const swap: Plugin = {
  name: "wasm-page",
  enforce: "pre",
  resolveId(source, importer) {
    if (source === "node:sqlite" || (source === "./sqlite" && importer?.includes("/tests/"))) return here("../node-sqlite.ts");
    if (source === "./wasm" && importer?.endsWith("node-sqlite.ts")) return here("wasm.ts");
    if (source === "vitest") return here("vitest.ts");
  },
};
/** Deneme sayfası: `npx vite build --config tests/wasm/page/vite.config.ts --outDir <klasör>`. */
export default defineConfig((env) => ({ root: here("."), base: "/ornek-dosya/", plugins: [swap, ...base({ ...env, mode: "page" }).plugins!], build: { target: ["safari17", "chrome120", "firefox121"], assetsDir: "", emptyOutDir: true } }));
