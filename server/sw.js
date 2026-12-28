/*
 * Web sürümünün service worker'ı: uygulama internetsiz de açılsın diye yalnız uygulamanın kendi dosyalarını saklar.
 * Derlenirken `vite.config.ts` dosya listesini ve sürümü içine yazar.
 *
 * - Sayfa: önce ağ; yanıt ya da yeni sürümün dosyaları gecikirse saklanan. Yeni sürüm böylece ilk açılışta, en geç ikincisinde gelir.
 * - `/assets/*`: adında özeti vardır, içeriği değişmez; önce saklanan.
 * - `/api/*` ve `/auth/*`: hiç dokunulmaz. Notlar burada saklanmaz (`src/store/copy.ts`).
 *
 * Android'de başka uygulamadan paylaşılan yazıyı da bu karşılar (`/gonder/al`): yazı cihazda bekler, sunucuya gitmez
 * (`src/share/shares.ts`).
 *
 * Vakti gelen hatırlatmayı da bu gösterir (`server/src/push.ts` gönderir); basınca ilgili sayfa açılır.
 *
 * Kapatmak için: `MINDFERN_SW=off npm run web:build` ile derlenip yüklenir; `sw-off.js` her cihazda kendini kaldırır.
 */
const FILES = [/* dosyalar */];
const PREFIX = "mindfern-kabuk-";
const NAME = `${PREFIX}SÜRÜM`;
const PAGE = "/";
/** Sayfa bu sürede gelmezse saklanan açılır. */
const PATIENCE = 5000;
/** Aynı anda en çok bu kadar dosya indirilir. */
const ABREAST = 6;

const isHtml = (answer) => (answer.headers.get("content-type") ?? "").includes("text/html");
/** Sunucu olmayan dosya için de sayfanın kendisini verir; o, dosya diye saklanmasın. */
const isFile = (answer) => answer.ok && !answer.redirected && !isHtml(answer);

async function keepFile(path) {
  const cache = await caches.open(NAME);
  if (await cache.match(path)) return;
  // Önceki sürümle ortak dosyalar yeniden indirilmez.
  const answer = (await caches.match(path)) ?? (await fetch(path));
  if (!isFile(answer)) throw new Error(`${path} alınamadı`);
  await cache.put(path, answer);
}
/** Sayfayı, andığı dosyalar saklandıktan sonra saklar: açılıp da dosyası eksik kalan sayfa olmasın. */
async function keepPage(answer) {
  const text = await answer.clone().text();
  await Promise.all([...new Set(text.match(/\/assets\/[\w.-]+/g) ?? [])].map(keepFile));
  await (await caches.open(NAME)).put(PAGE, answer);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const page = await fetch(PAGE, { cache: "reload" });
      if (!page.ok || page.redirected || !isHtml(page)) throw new Error("sayfa alınamadı");
      await keepPage(page);
      const left = [...FILES];
      await Promise.all(
        Array.from({ length: ABREAST }, async () => {
          // Sayfanın andıkları yukarıda saklandı; kalanlardan biri inmezse kullanılınca yine istenir.
          for (let path = left.shift(); path; path = left.shift()) await keepFile(path).catch(() => {});
        }),
      );
    })(),
  );
});

// Yenisi, eski sürümle açık bir sekme kaldıkça bekler; o sekme daha açılmamış parçalarını eski saklananlardan bulur.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== NAME) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

async function openPage(event) {
  const kept = await caches.match(PAGE);
  let answer;
  const asked = (async () => {
    answer = await fetch(event.request);
    // Yönlendirilmiş ya da hatalı yanıt saklanmaz. Yenisi, dosyaları da inince açılır: yarım yüklenmiş sürüm boş ekran olurdu.
    if (answer.ok && !answer.redirected && isHtml(answer)) await keepPage(answer.clone());
    else if (answer.status >= 500) throw new Error("sunucu hata verdi");
  })();
  event.waitUntil(asked.catch(() => {}));
  if (!kept) return asked.then(() => answer, (error) => answer ?? Promise.reject(error));
  // Yavaş ağda eskisi açılır, yenisi arkada iner ve sonraki açılışa hazır olur.
  return Promise.race([asked.then(() => answer, () => kept), new Promise((done) => setTimeout(() => done(kept), PATIENCE))]);
}
async function openFile(event) {
  const kept = await caches.match(event.request);
  if (kept) return kept;
  const answer = await fetch(event.request);
  if (isFile(answer)) {
    const copy = answer.clone();
    event.waitUntil(caches.open(NAME).then((cache) => cache.put(event.request, copy)).catch(() => {}));
  }
  return answer;
}

// ——— Paylaşılan yazı ———

/** Yazıyı kişi "Kaydet" diyene kadar cihazda tutar. Adlar `src/share/shares.ts` ile aynıdır. */
const MOST_SHARES = 40;
const keepShare = (parts) =>
  new Promise((done, fail) => {
    const asked = indexedDB.open("mindfern-gonder", 1);
    asked.onupgradeneeded = () => asked.result.createObjectStore("shares", { keyPath: "id" });
    asked.onerror = () => fail(asked.error);
    asked.onsuccess = () => {
      const work = asked.result.transaction("shares", "readwrite");
      const store = work.objectStore("shares");
      // Asıl sınırı sayfa koyar (`MOST`); bu, sayfa hiç açılmadan yığılan isteklere karşıdır.
      const count = store.count();
      let full = false;
      count.onsuccess = () => {
        full = count.result >= MOST_SHARES;
        if (!full) store.put({ id: crypto.randomUUID(), at: Date.now(), ...parts });
      };
      work.oncomplete = () => (asked.result.close(), done(!full));
      work.onerror = work.onabort = () => (asked.result.close(), fail(work.error));
    };
  });
async function openShare(request) {
  const parts = {};
  try {
    const form = await request.formData();
    for (const name of ["title", "text", "url"]) if (typeof form.get(name) === "string") parts[name] = form.get(name).slice(0, 100_000);
    if (Object.values(parts).some((part) => part.trim()) && !(await keepShare(parts))) return Response.redirect("/gonder/dolu", 303);
    return Response.redirect("/gonder", 303);
  } catch {
    // Saklanamadıysa sayfaya adresin `#` sonrasında verilir; orası da ağa gitmez.
    let text = Object.values(parts).filter(Boolean).join("\n").replace(/\r\n?/g, "\n").replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim();
    // Eski tarayıcıda bu yoktur; orada yarım emoji zaten çok seyrektir.
    text = text.toWellFormed?.() ?? text;
    // Bir harf fazlası kalır ki sayfa yazının kesildiğini anlayıp söylesin (`carried`, `src/share/text.ts`).
    if (text.length > 20_000) text = text.slice(0, 20_000).replace(/[\ud800-\udbff]$/, "").padEnd(20_001, "…");
    return Response.redirect(`/gonder#${encodeURIComponent(text)}`, 303);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method === "POST" && origin === self.location.origin && pathname === "/gonder/al") return event.respondWith(openShare(request));
  if (request.method !== "GET" || origin !== self.location.origin || /^\/(api|auth)\//.test(pathname)) return;
  if (request.mode === "navigate") event.respondWith(openPage(event));
  else if (pathname.startsWith("/assets/")) event.respondWith(openFile(event));
});

// ——— Bildirimler ———

self.addEventListener("push", (event) => {
  let said = {};
  try {
    said = event.data.json();
  } catch {
    // Okunamayan ileti de gösterilir: tarayıcı, gelen her ileti için bir bildirim bekler.
  }
  const { title = "Mindfern", body = "", tag, space, page } = said;
  // Aynı etiketli bildirim öncekinin yerine geçer; aynı hatırlatma iki kez görünmez.
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: "/simge-192.png", badge: "/simge-192.png", data: { space, page } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { space, page } = event.notification.data ?? {};
  const known = /^[a-z0-9-]{1,40}$/.test(space ?? "");
  const place = known ? `/a/${space}${/^[\w-]{1,200}$/.test(page ?? "") ? `/s/${page}` : ""}` : "/";
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const best = open.find(({ focused }) => focused) ?? open.find(({ visibilityState }) => visibilityState === "visible") ?? open[0];
      if (!best) return self.clients.openWindow(place);
      // Açık sekme yeniden yüklenmez: yazılmakta olan bir şey olabilir.
      if (known) best.postMessage({ open: { space, page: page ?? "" } });
      await best.focus().catch(() => {});
    })(),
  );
});
