// Açık ve koyu tema: seçim yapılmadıysa sistem izlenir. Yalnız seçilen temanın adı bu tarayıcıda saklanır.
(() => {
  const root = document.documentElement, system = matchMedia("(prefers-color-scheme: dark)"), store = { get: () => { try { return localStorage.getItem("theme"); } catch { return null; } }, set: (v) => { try { localStorage.setItem("theme", v); } catch {} } };
  const chosen = store.get(); if (chosen === "dark" || chosen === "light") root.dataset.theme = chosen;
  const dark = () => (root.dataset.theme ?? (system.matches ? "dark" : "light")) === "dark";
  // Resimler ve tarayıcı çubuğu da seçilen temayı izler.
  const dress = (part = document) => {
    const pick = root.dataset.theme; if (!pick) return;
    for (const e of part.querySelectorAll("source[media*=dark], source[data-dark]")) { e.dataset.dark = ""; e.media = pick === "dark" ? "all" : "not all"; }
    for (const e of part.querySelectorAll("meta[name=theme-color]")) { e.dataset.scheme ||= /dark/.test(e.media) ? "dark" : "light"; e.media = e.dataset.scheme === pick ? "all" : "not all"; }
  };
  // Resimler sayfaya girdikçe giyinir; öbür temadan en çok ilk bir iki resim boşuna iner.
  if (root.dataset.theme) { const watch = new MutationObserver((list) => { for (const { addedNodes } of list) for (const n of addedNodes) if (n.nodeName === "SOURCE" || n.nodeName === "META") dress(n.parentNode); }); watch.observe(root, { childList: true, subtree: true }); addEventListener("DOMContentLoaded", () => { watch.disconnect(); dress(); }); }
  addEventListener("DOMContentLoaded", () => document.querySelector(".theme").addEventListener("click", () => {
    const turn = () => { root.dataset.theme = dark() ? "light" : "dark"; store.set(root.dataset.theme); dress(); };
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(turn); else turn();
  }));
})();

// Windows'tan gelene Windows indirmesi öne çıkar; sayfa çizilmeden bilinir ki düğme gözün önünde değişmesin.
if (/Windows NT/.test(navigator.userAgent)) document.documentElement.dataset.os = "win";
