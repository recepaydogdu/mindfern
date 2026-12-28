/*
 * Örnek defter iz bırakmaz. Bu dosya sayfadaki bütün kodlardan önce çalışır: tarayıcının deposu yerine yalnız bu sekmenin
 * belleğinde duran bir benzerini koyar, defter açıldıktan sonra da ağ isteklerini kapatır. Asıl engel sayfanın güvenlik
 * başlığıdır (`site/public/_headers`); bu, uygulamanın ve kitaplıklarının kendi yazdıkları içindir.
 */

class Memory implements Storage {
  private readonly kept = new Map<string, string>();
  get length() {
    return this.kept.size;
  }
  key = (at: number) => [...this.kept.keys()][at] ?? null;
  getItem = (name: string) => this.kept.get(String(name)) ?? null;
  setItem = (name: string, value: string) => void this.kept.set(String(name), String(value));
  removeItem = (name: string) => void this.kept.delete(String(name));
  clear = () => this.kept.clear();
}

/** Uygulamanın içindeki ayrı pencere mi? Orada adres ve şeridin sözleri başkadır. */
export const IN_APP = new URLSearchParams(location.search).has("app");

/** Sitede seçilmiş tema; yalnız okunur. Uygulamanın penceresinde hiçbir şey okunmaz. */
export const siteTheme = (() => {
  try {
    const theme = IN_APP ? null : localStorage.getItem("theme");
    return theme === "dark" || theme === "light" ? theme : undefined;
  } catch {
    return undefined;
  }
})();

for (const name of ["localStorage", "sessionStorage"] as const) Object.defineProperty(window, name, { configurable: true, value: new Memory() });
// Kitaplıklar bunların yokluğunu bilir ve onlarsız çalışır.
for (const name of ["indexedDB", "caches", "cookieStore", "BroadcastChannel", "SharedWorker"]) Object.defineProperty(window, name, { configurable: true, value: undefined });
Object.defineProperty(Document.prototype, "cookie", { configurable: true, get: () => "", set: () => {} });

/** Defter açıldıktan sonra hiçbir yere istek gitmez; yalnız sekmenin belleğindeki dosyalar okunabilir. */
export function sealNetwork() {
  const real = window.fetch.bind(window);
  const refuse = () => {
    throw new TypeError("örnek defter ağa çıkmaz");
  };
  window.fetch = async (asked, options) => (/^(blob|data):/.test(asked instanceof Request ? asked.url : String(asked)) ? real(asked, options) : refuse());
  XMLHttpRequest.prototype.open = refuse;
  navigator.sendBeacon = () => false;
  for (const name of ["WebSocket", "EventSource", "RTCPeerConnection", "WebTransport"]) Object.defineProperty(window, name, { configurable: true, value: refuse });
}
