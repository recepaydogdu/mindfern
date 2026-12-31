/*
 * Uygulamadaki sahneleri ve kapakları sitenin düz HTML'ine çevirir (src/scenes/site.tsx). Site dosyalarına dokunmaz:
 *   node scripts/site-scenes.mjs              boyutları yazar
 *   node scripts/site-scenes.mjs --out KLASÖR  tr.json, en.json, kapaklar.json ve sahne.css dosyalarını o klasöre yazar
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(`${root}/${file}`, "utf8").replaceAll("\r\n", "\n");

const vite = await createServer({ root, configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const { scenesHtml, coverHtml, sceneCss } = await vite.ssrLoadModule("/src/scenes/site.tsx");
const json = (value) => `${JSON.stringify(value, null, 1)}\n`;
const files = {
  "tr.json": json(scenesHtml("tr")),
  "en.json": json(scenesHtml("en")),
  "kapaklar.json": json(Object.fromEntries(["work", "study", "personal"].map((area) => [area, coverHtml(area)]))),
  "sahne.css": sceneCss(read("src/theme/theme.css"), read("src/scenes/scenes.css")),
};
await vite.close();

const at = process.argv.indexOf("--out");
const folder = at > 0 && process.argv[at + 1];
if (folder) mkdirSync(folder, { recursive: true });
const size = (name, text) => console.log(`${name.padEnd(16)} ${(text.length / 1024).toFixed(1)} KB, sıkışmış ${(gzipSync(text, { level: 9 }).length / 1024).toFixed(1)} KB`);
for (const [name, text] of Object.entries(files)) {
  if (folder) writeFileSync(`${folder}/${name}`, text);
  if (!name.endsWith(".json")) size(name, text);
  else {
    const parts = JSON.parse(text);
    size(name, Object.values(parts).join(""));
    if (name !== "kapaklar.json") for (const [area, html] of Object.entries(parts)) size(`  ${area}`, html);
  }
}
