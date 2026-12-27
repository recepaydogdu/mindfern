import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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

/** Web sürümünde Tauri'ye bağlı iki dosyanın yerine tarayıcı karşılıkları konur; arayüzün kalanı aynıdır. */
const WEB_FILES = /\/src\/(store\/backend|shell\/system)\.ts$/;
const webFiles: Plugin = {
  name: "web-files",
  enforce: "pre",
  async resolveId(source, importer, options) {
    if (!/(^|\/)(backend|system)$/.test(source)) return;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (found && WEB_FILES.test(found.id)) return found.id.replace(/\.ts$/, ".web.ts");
  },
};

/** Telefonda ana ekrana eklemek için gerekenler; yalnız web sürümünün sayfasında bulunur, dosyaları `server/public`'tedir. */
const webHead: Plugin = {
  name: "web-head",
  transformIndexHtml: (html) => ({
    html: html.replace("width=device-width, initial-scale=1", "width=device-width, initial-scale=1, viewport-fit=cover"),
    tags: [
      { tag: "meta", attrs: { name: "theme-color", content: "#f7f5ec" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "apple-mobile-web-app-title", content: "Mindfern" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "icon", type: "image/png", sizes: "192x192", href: "/simge-192.png" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "apple-touch-icon", href: "/apple-touch-icon.png" }, injectTo: "head" },
    ],
  }),
};

/**
 * Web sürümünün internetsiz açılmasını sağlayan `sw.js` (`server/sw.js`). İçine bu derlemenin dosyaları yazılır; liste değişince
 * tarayıcı yenisini kurar. `MINDFERN_SW=off` ile derlenirse yerine kendini kaldıran `server/sw-off.js` konur (geri dönüş yolu).
 */
const serviceWorker: Plugin = {
  name: "service-worker",
  apply: "build",
  // Vite boş kalan parçaları en son atar; listeye yalnız gerçekten yazılanlar girer.
  writeBundle({ dir }, bundle) {
    const read = (name: string) => readFileSync(new URL(`server/${name}`, import.meta.url), "utf8");
    const write = (source: string) => writeFileSync(`${dir}/sw.js`, source);
    if (process.env.MINDFERN_SW === "off") return write(read("sw-off.js"));
    // Az kullanılan büyük parçalar (kod renklendirme dilleri, emojilerin öbür dillerdeki adları, lisans metinleri) önceden inmez; bir kez kullanılan saklanır.
    const rare = (each: (typeof bundle)[string]) =>
      each.type === "chunk" ? !each.isEntry && /@shikijs\/langs|@blocknote\/core\/dist\/(?!(tr|en)-)[a-z]{2}(-\w+)?-|licenses/.test(each.moduleIds.join(" ")) : /\.(ttf|woff)$/.test(each.fileName);
    const files = Object.values(bundle).filter((each) => each.fileName.startsWith("assets/") && !rare(each) && existsSync(`${dir}/${each.fileName}`)).map(({ fileName }) => `/${fileName}`).sort();
    const source = read("sw.js").replace("[/* dosyalar */]", JSON.stringify(files));
    write(source.replace("SÜRÜM", createHash("sha256").update(source).update(readFileSync(`${dir}/index.html`)).digest("hex").slice(0, 12)));
  },
};

/** Sunucunun okuduğu tablo tanımı, sınamalarda da yazı olarak gelir. */
const sqlText: Plugin = {
  name: "sql-text",
  transform: (code, id) => (id.endsWith(".sql") ? { code: `export default ${JSON.stringify(code)}`, map: null } : undefined),
};

export default defineConfig(({ mode }) => ({
  plugins: [noGlsl, sqlText, ...(mode === "web" ? [webFiles, webHead, serviceWorker] : []), react()],
  clearScreen: false,
  // Canlı adresin güvenlik başlıkları ve arama motorlarına kapalı olduğu burada yazar.
  publicDir: mode === "web" ? "server/public" : "public",
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: mode === "web" ? { target: ["safari17", "chrome120", "firefox121"], outDir: "dist-web" } : { target: "safari17" },
  test: { environment: "jsdom", include: ["tests/**/*.test.{ts,tsx}"], testTimeout: process.platform === "win32" ? 20_000 : 5_000 },
}));
