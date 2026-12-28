import { IN_APP, sealNetwork, siteTheme } from "./seal";
import { fail } from "./fail";
import { wasm } from "./wasm";

/** Kalan parçalar aynı anda bu kadar iner. */
const TOGETHER = 4;

if (siteTheme) document.documentElement.dataset.first = siteTheme;
if (IN_APP) document.documentElement.dataset.app = "";

/** Sonradan gereken parçaları önceden indirir: defter açıldıktan sonra tıklanan hiçbir şey ağa çıkmasın. */
async function bringRest() {
  const waiting = JSON.parse(document.getElementById("late")!.textContent!) as string[];
  const bring = async () => {
    for (let address = waiting.shift(); address; address = waiting.shift()) await fetch(address).then((answer) => answer.arrayBuffer()).catch(() => {});
  };
  await Promise.all(Array.from({ length: TOGETHER }, bring));
}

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
