import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * C++ renklendirmesi GLSL tanımını da çağırır; o tanımın kaynağında lisans yoktur, dağıtılmaz.
 * Yerine boş bir tanım konur: C++ içindeki GLSL parçaları renksiz kalır.
 */
const noGlsl: Plugin = {
  name: "no-glsl",
  enforce: "pre",
  load(id) {
    if (/@shikijs\/langs\/dist\/glsl\.mjs/.test(id)) return 'export default [{ name: "glsl", scopeName: "source.glsl", patterns: [] }]';
  },
};

export default defineConfig({
  plugins: [noGlsl, react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "safari17" },
  test: { environment: "jsdom", include: ["tests/**/*.test.{ts,tsx}"] },
});
