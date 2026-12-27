/*
 * Web sürümünün ana ekran simgelerini logodan üretir: node scripts/web-icons.mjs <playwright-core yolu>
 * Çıktı `server/public`e yazılır ve depoda durur; logo değişince yeniden çalıştırılır.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { chromium } = await import(process.argv[2]);
const logo = readFileSync(`${root}logo/mindfern-ikon.svg`, "utf8");
// Logonun çevresindeki boşluk kırpılır.
const round = logo.replace('viewBox="0 0 256 256"', 'viewBox="25 25 206 206"');
// Köşeleri telefonun kendisi keser; zemin bütün kareyi doldurur.
const full = round.replace('rx="46"', "");
const browser = await chromium.launch();
for (const [name, size, svg] of [["simge-192", 192, round], ["simge-512", 512, round], ["simge-dolu-512", 512, full], ["apple-touch-icon", 180, full]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `${root}server/public/${name}.png`, omitBackground: true });
}
await browser.close();
