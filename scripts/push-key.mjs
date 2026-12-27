/*
 * Bildirimlerin imza anahtarını üretir (P-256). Bir kez, canlıya ilk yüklemeden önce çalıştırılır; değer hiçbir dosyaya
 * yazılmaz, doğrudan Cloudflare'e verilir:
 *
 *   node scripts/push-key.mjs | npx wrangler@4.177.0 secret put PUSH_PRIVATE_KEY --config server/wrangler.jsonc
 *
 * Yeniden üretilirse eski abonelikler geçersiz olur; her cihaz uygulamayı açınca kendiliğinden yenisini kurar.
 */
const { privateKey } = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const { x, y, d } = await crypto.subtle.exportKey("jwk", privateKey);
const bytes = (text) => Buffer.from(text, "base64url");
const key = Buffer.concat([Buffer.from([4]), bytes(x), bytes(y), bytes(d)]).toString("base64url");
if (process.stdout.isTTY) console.error("Anahtar ekrana yazılmaz; komutu yukarıdaki gibi wrangler'a bağla.");
else process.stdout.write(key);
