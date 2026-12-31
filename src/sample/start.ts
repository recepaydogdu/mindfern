import { IN_APP, sealNetwork, siteTheme } from "./seal";
import type { Language } from "../i18n";
import { areaIn } from "./area";
import { bookOf } from "./books";
import { fail } from "./fail";
import { wasm } from "./wasm";

/** Kalan parçalar aynı anda bu kadar iner. */
const TOGETHER = 4;

if (siteTheme) document.documentElement.dataset.first = siteTheme;
if (IN_APP) document.documentElement.dataset.app = "";

/** Alan değişince adres de değişir, tarayıcı sekmenin simgesini her seferinde yeniden ister. Simge sayfanın içine alınır. */
async function keepIcon() {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!;
  const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer());
  link.href = `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
}

/**
 * Sonradan gereken parçaları önceden sayfaya bağlar: defter açıldıktan sonra tıklanan hiçbir şey ağa çıkmasın.
 * Yalnız indirmek yetmez; tarayıcı sakladığını bir süre sonra yeniden sorar.
 */
async function bringRest() {
  const waiting = JSON.parse(document.getElementById("late")!.textContent!) as string[];
  const bring = async () => {
    for (let address = waiting.shift(); address; address = waiting.shift()) {
      const link = document.createElement("link");
      link.rel = address.endsWith(".css") ? "stylesheet" : "modulepreload";
      link.crossOrigin = "";
      link.href = address;
      await new Promise((done) => {
        link.onload = link.onerror = done;
        document.head.append(link);
      });
    }
  };
  await Promise.all([...Array.from({ length: TOGETHER }, bring), keepIcon().catch(() => {})]);
  await Promise.all([...document.fonts].map((font) => font.load().catch(() => {})));
}

// Açılacak alanın yazısı da SQLite ile aynı anda inmeye başlar; hatası defter kurulurken görülür.
bookOf(areaIn(location.search, document.documentElement.lang as Language)).catch(() => {});

wasm.then(() => import("../main")).then(
  async () => {
    // İlk ekran çizilsin, sonra. Uygulamanın penceresinde dosyalar zaten bilgisayardadır.
    await new Promise((done) => setTimeout(done, 1500));
    if (!IN_APP) await bringRest();
    sealNetwork();
    document.documentElement.dataset.sealed = "";
  },
  fail,
);
