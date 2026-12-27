import { base64url } from "./google";

/*
 * Belirtecin mührü. Belirteç 16 rastgele bayt ve bunun mühründen oluşur; mührü tutmayan istek hiçbir nesneye
 * sorulmadan geri çevrilir. Yoksa biçimi doğru her uydurma çerez, ücretsiz haktan bir nesne isteği yerdi.
 * Anahtar, zaten gizli olan Google sırrından türer: sır değişirse herkes yeniden girer.
 */
export type Purpose = "oturum" | "uygulama" | "kod" | "kapali";

const utf8 = (text: string) => new TextEncoder().encode(text);
const HALF = 16;

async function sealFor(secret: string, purpose: Purpose, owner: string, half: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", utf8(`mindfern.${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(`${purpose}.${owner}.${base64url(half)}`))).slice(0, HALF);
}

/** Yalnız bu hesapta ve yalnız bu işte geçen belirteç. */
export async function makeToken(secret: string, purpose: Purpose, owner: string): Promise<string> {
  const half = crypto.getRandomValues(new Uint8Array(HALF));
  const whole = new Uint8Array(HALF * 2);
  whole.set(half);
  whole.set(await sealFor(secret, purpose, owner, half), HALF);
  return base64url(whole);
}

export async function isOurs(secret: string | undefined, purpose: Purpose, owner: string, token: string): Promise<boolean> {
  if (!secret) return false;
  const whole = Uint8Array.from(atob(token.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
  const seal = await sealFor(secret, purpose, owner, whole.slice(0, HALF));
  // Hepsine bakılır: nerede ayrıldığı süreden anlaşılmasın.
  return whole.length === HALF * 2 && seal.reduce((sum, byte, i) => sum | (byte ^ whole[HALF + i]!), 0) === 0;
}
