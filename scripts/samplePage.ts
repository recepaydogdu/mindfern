/* Örnek defterin tarayıcıya ilk giden sayfası. Derlenirken yazılır (`vite.config.ts`); uygulama inene kadar ekranda bu durur. */

type Language = "tr" | "en";

const WORDS = {
  tr: {
    title: "Mindfern: örnek defter",
    about: "Mindfern'i hesap açmadan dene. Dolu bir örnek defter açılır; yazdıkların hiçbir yere gönderilmez, sekme kapanınca silinir.",
    loading: "Örnek defter açılıyor",
    first: "İlk açılış birkaç saniye sürer.",
    failed: "Örnek defter bu tarayıcıda açılamadı",
    why: "Tarayıcı eski olabilir ya da bir engelleyici gereken bir dosyayı durdurmuş olabilir. Sayfayı yenile; yine açılmazsa kendi defterini aç.",
    again: "Yenile",
    own: "Kendi defterini aç",
  },
  en: {
    title: "Mindfern: sample notebook",
    about: "Try Mindfern without an account. A sample notebook opens, already filled in. What you type isn't sent anywhere and is erased when the tab closes.",
    loading: "Opening the sample notebook",
    first: "The first time takes a few seconds.",
    failed: "The sample notebook couldn't open in this browser",
    why: "The browser may be too old, or a blocker may have stopped a file it needs. Refresh the page. If it still doesn't open, start your own notebook.",
    again: "Refresh",
    own: "Open your own notebook",
  },
};

export const OWN = "https://app.mindfern.app/";
export const ADDRESS = { tr: "https://mindfern.app/ornek/", en: "https://mindfern.app/try/" } as const;

const STYLE = `
:root{color-scheme:light dark;--g:#f7f5ec;--t:#1f2a21;--i:#14532d;--o:#f7f5ec}
@media (prefers-color-scheme:dark){:root:not([data-first=light]){--g:#141c16;--t:#e8ebdf;--i:#86d39a;--o:#10261a}}
:root[data-first=dark]{--g:#141c16;--t:#e8ebdf;--i:#86d39a;--o:#10261a}
.opening{position:fixed;inset:0;display:grid;place-content:center;justify-items:center;gap:10px;padding:24px;background:var(--g);color:var(--t);font:16px/1.5 system-ui,sans-serif;text-align:center}
.opening[hidden]{display:none}
.opening svg{width:72px;height:72px;fill:none;stroke:var(--i);stroke-width:18;stroke-linecap:round;stroke-linejoin:round}
.opening h1{margin:6px 0 0;font-size:20px;font-weight:600}
.opening p{max-width:26em;margin:0}
.opening .bar{width:180px;height:4px;margin-top:10px;overflow:hidden;border-radius:4px;background:color-mix(in srgb,var(--i) 20%,transparent)}
.opening .bar i{display:block;width:40%;height:100%;border-radius:4px;background:var(--i);animation:go 1.4s ease-in-out infinite alternate}
.opening .late{margin-top:14px;visibility:hidden;animation:late 0s 12s forwards}
.opening a{color:var(--i)}
.opening .do{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:12px}
.opening .do a{padding:10px 18px;border:1px solid var(--i);border-radius:10px;text-decoration:none}
.opening .do .main{background:var(--i);color:var(--o)}
@keyframes go{from{transform:translateX(-20%)}to{transform:translateX(170%)}}
@keyframes late{to{visibility:visible}}
@media (prefers-reduced-motion:reduce){.opening .bar i{width:100%;animation:none;opacity:.5}}
`;

const MARK = `<svg viewBox="0 0 256 256" aria-hidden="true"><path d="M206 164V196A22 22 0 0 1 184 218H72A22 22 0 0 1 50 196V72A22 22 0 0 1 72 50H164A42 42 0 0 1 206 92V96A33 33 0 0 1 140 96A12 12 0 0 1 152 84M86 178H146"/></svg>`;

/**
 * `first`: ilk ekranın parçaları; tarayıcı betiği beklemeden indirmeye başlar. `late`: kalanlar; defter açılınca `start.ts` indirir.
 * Uygulama açılamazsa `start.ts` ikinci kutuyu gösterir; o da çalışamazsa 12 saniye sonra ilk kutudaki bağlantı belirir.
 */
export function samplePageOf(html: string, language: Language, first: readonly string[], late: readonly string[], base = "/ornek/"): string {
  const w = WORDS[language];
  const head = [
    `<title>${w.title}</title>`,
    `<meta name="description" content="${w.about}">`,
    `<link rel="canonical" href="${ADDRESS[language]}">`,
    ...(["tr", "en"] as const).map((each) => `<link rel="alternate" hreflang="${each}" href="${ADDRESS[each]}">`),
    `<link rel="icon" href="/potto-96.png" sizes="96x96" type="image/png">`,
    `<meta name="theme-color" content="#f7f5ec">`,
    ...first.map((name) => (name.endsWith(".css") ? `<link rel="preload" as="style" crossorigin href="${base}${name}">` : `<link rel="modulepreload" crossorigin href="${base}${name}">`)),
    `<style>${STYLE}</style>`,
  ].join("\n    ");
  const body = `<div id="root"><main class="opening" role="status">${MARK}<h1>${w.loading}</h1><p>${w.first}</p><div class="bar" aria-hidden="true"><i></i></div><p class="late"><a href="${OWN}">${w.own}</a></p></main></div>
    <main class="opening" id="failed" role="alert" hidden>${MARK}<h1>${w.failed}</h1><p>${w.why}</p><div class="do"><a class="main" href="${OWN}">${w.own}</a><a href="">${w.again}</a></div></main>
    <noscript><p style="position:fixed;bottom:0;padding:24px">${w.failed}. <a href="${OWN}">${w.own}</a></p></noscript>
    <script type="application/json" id="late">${JSON.stringify(late.map((name) => base + name))}</script>`;
  return html
    .replace(/<html lang="\w+">/, `<html lang="${language}">`)
    .replace(/<title>[^<]*<\/title>/, head)
    .replace('<div id="root"></div>', body);
}
