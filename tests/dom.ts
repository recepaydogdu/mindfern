// @ts-expect-error türleri kurulu değil; yalnız sınamada kullanılır
import { JSDOM } from "jsdom";

/*
 * Node ortamına yalnız eksik olan DOM adlarını ekler. Sunucuyu ve editörü birlikte çalıştıran sınama içindir:
 * jsdom ortamı Node'un `Blob`, `Response` gibi adlarını da değiştirir ve sunucunun okuduğu gövde bozulur.
 */
const { window } = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/", pretendToBeVisual: true });
for (const name of Object.getOwnPropertyNames(window)) if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: (window as unknown as Record<string, unknown>)[name] });
Object.assign(globalThis, { window, document: window.document, Event: window.Event, CustomEvent: window.CustomEvent });
Object.defineProperty(globalThis, "navigator", { configurable: true, value: window.navigator });
