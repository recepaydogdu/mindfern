/*
 * Uygulamadaki sahneleri, kapakları ve Potto ile Ferni'yi sitenin düz dosyalarına çevirir (src/scenes/site.tsx, scripts/site-area.tsx).
 *   node scripts/site-scenes.mjs           site/public/alan/ klasörünü ve iki ana sayfadaki işaretli yeri yazar
 *   node scripts/site-scenes.mjs --check   hiçbir şey yazmaz; duran dosyalar kaynaktan üretilenle aynı değilse hata verir
 *   node scripts/site-scenes.mjs --out KLASÖR   yalnız sahneleri (tr.json, en.json) ve sahne.css dosyasını o klasöre yazar
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { JSDOM } from "jsdom";
import { rolldown } from "rolldown";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(`${root}/${file}`, "utf8").replaceAll("\r\n", "\n");
const FOLDER = "site/public/alan";
const PAGES = { tr: "site/public/tr/index.html", en: "site/public/index.html" };
const [START, END] = ["<!-- alan: node scripts/site-scenes.mjs yazar, elle değiştirme -->", "<!-- /alan -->"];

// Potto ile Ferni'yi yerine koyan iskelet bir belge ister.
const { window } = new JSDOM("<!doctype html>");
Object.assign(globalThis, { document: window.document });

const vite = await createServer({ root, configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const files = {};
const plain = {};
try {
  const { scenesHtml, sceneCss } = await vite.ssrLoadModule("/src/scenes/site.tsx");
  const { duoHtml, linesOf, pickHtml } = await vite.ssrLoadModule("/scripts/site-area.tsx");
  const module = (value) => `export default ${JSON.stringify(value)};\n`;
  const theme = read("src/theme/theme.css");

  // Her alanın sahneleri ayrı dosyadadır; yalnız bakılan alanınki iner.
  for (const language of ["tr", "en"]) {
    const scenes = scenesHtml(language);
    plain[`${language}.json`] = `${JSON.stringify(scenes, null, 1)}\n`;
    const { blank: _, ...areas } = scenes;
    for (const [area, html] of Object.entries(areas)) files[`${FOLDER}/${language}-${area}.js`] = module(html);
    files[`${FOLDER}/${language}-soz.js`] = module(linesOf(language));
    const page = read(PAGES[language]);
    const [from, to] = [page.indexOf(START), page.indexOf(END)];
    if (from < 0 || to < from) throw new Error(`${PAGES[language]} içinde işaretli yer yok`);
    files[PAGES[language]] = `${page.slice(0, from + START.length)}\n${pickHtml(language)}${page.slice(to)}`;
  }

  // Maskotların ve kıyafetlerinin renkleri de uygulamanın dosyalarından okunur.
  const small = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/ ?([{};]) ?/g, "$1").replace(/([,:]) /g, "$1").replace(/;}/g, "}").trim();
  const own = theme.slice(theme.indexOf("/* Potto ile Ferni'nin kendi renkleri"));
  const block = (start) => { const from = own.indexOf(start); if (from < 0) throw new Error(`theme.css'te bulunamadı: ${start}`); return own.slice(own.indexOf("{", from) + 1, own.indexOf("}", from)); };
  const wear = read("src/mascot/wear.css");
  const colors = [...wear.matchAll(/--wear-([\w-]+):/g)].map((m) => m[1]);
  const mascot = read("src/mascot/mascot.css");
  const drawn = mascot.slice(mascot.indexOf(".mascot {"), mascot.indexOf(".mascot[data-happy]"));
  const dark = block(':root[data-mode="dark"] {');
  plain["sahne.css"] = sceneCss(theme, read("src/scenes/scenes.css"));
  files[`${FOLDER}/sahne.css`] =
    plain["sahne.css"] +
    small(`:root {${block(":root {")}} :root[data-theme="dark"] {${dark}} @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {${dark}} } ${wear} ${drawn} ${colors.map((name) => `.w-fill-${name} { fill: var(--wear-${name}); } .w-stroke-${name} { stroke: var(--wear-${name}); }`).join(" ")}`) + "\n";

  const bundle = await rolldown({ input: `${root}/scripts/site-duo.ts`, logLevel: "silent" });
  const { output } = await bundle.generate({ format: "esm", minify: true });
  await bundle.close();
  files[`${FOLDER}/ikili.js`] = `${output[0].code.trim()}\nexport const LOOKS = ${JSON.stringify(Object.fromEntries(["work", "learn", "teach", "none"].map((area) => [area, duoHtml(area === "none" ? undefined : area, "live")])))};\n`;
} finally {
  await vite.close();
  window.close();
}

const there = existsSync(`${root}/${FOLDER}`) ? readdirSync(`${root}/${FOLDER}`).map((name) => `${FOLDER}/${name}`) : [];
const extra = there.filter((name) => !(name in files));
const at = process.argv.indexOf("--out");
if (at > 0) {
  const folder = process.argv[at + 1];
  if (!folder) throw new Error("--out için klasör yaz");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(plain)) writeFileSync(`${folder}/${name}`, text);
} else if (process.argv.includes("--check")) {
  const old = Object.keys(files).filter((name) => !existsSync(`${root}/${name}`) || read(name) !== files[name]);
  if (old.length || extra.length) {
    console.error(`Güncel değil: ${[...old, ...extra].join(", ")}\nÇalıştır: node scripts/site-scenes.mjs`);
    process.exit(1);
  }
} else {
  mkdirSync(`${root}/${FOLDER}`, { recursive: true });
  for (const name of extra) rmSync(`${root}/${name}`);
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(`${root}/${name}`, text);
    console.log(`${name.padEnd(36)} ${(text.length / 1024).toFixed(1)} KB, sıkışmış ${(gzipSync(text, { level: 9 }).length / 1024).toFixed(1)} KB`);
  }
}
