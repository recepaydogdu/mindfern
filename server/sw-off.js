/* Service worker'ı kapatma yolu: `MINDFERN_SW=off npm run web:build`. Sakladıklarını siler ve kendini kaldırır; notlara dokunmaz. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith("mindfern-kabuk-")) await caches.delete(name);
      await self.registration.unregister();
    })(),
  );
});
