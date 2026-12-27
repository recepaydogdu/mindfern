import { isRecord, isText } from "./sql";

/*
 * Web Push: bildirimi tarayıcının kendi hizmetine bırakır (RFC 8030). İçerik cihazın anahtarıyla şifrelenir (RFC 8291),
 * hizmet onu okuyamaz; gönderenin biz olduğumuz imzayla anlaşılır (RFC 8292). Yalnız WebCrypto kullanılır.
 */

/** Hizmetin bir sorun olursa yazacağı adres. */
const CONTACT = "mailto:info@mindfern.app";
const HOUR = 60 * 60 * 1000;
/** Telefon kapalıysa hizmet bildirimi bu kadar bekletir; bundan eskisi artık işe yaramaz. */
export const KEPT_FOR = 12 * HOUR;
const PATIENCE = 10_000;
/** Şifreli gövde tek kayıttır; hizmetler 4096 bayttan büyüğünü almaz. */
const RECORD = 4096;

/** Yalnız tarayıcıların kendi hizmetleri. Adresi cihaz söyler; buraya uymayan adrese sunucu hiç istek yapmaz. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export function isService(address: unknown): address is string {
  if (!isText(address) || address.length > 1000 || !URL.canParse(address)) return false;
  const { protocol, hostname, port, username, password, href } = new URL(address);
  // Yazıldığı gibi okunmayan adres (gizli satır sonu, ters bölü) alınmaz.
  return href === address && protocol === "https:" && !port && !username && !password && SERVICES.some((service) => service.test(hostname));
}

type Bytes = Uint8Array<ArrayBuffer>;
export const encode64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export function decode64(text: string): Bytes | undefined {
  if (!/^[\w-]*$/.test(text)) return undefined;
  try {
    return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}
const utf8 = (text: string) => new TextEncoder().encode(text);
function join(...parts: Uint8Array[]): Bytes {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

const CURVE = "P-256";
const POINT = 65;
const isPoint = (bytes: Uint8Array | undefined): bytes is Bytes => bytes?.length === POINT && bytes[0] === 4;
/** `açık (65 bayt) + gizli (32 bayt)`: tek gizli değer yeter, açık yarısı ondan okunur. */
export interface Keys {
  open: Bytes;
  secret: Bytes;
}
/** Anahtar tanımlı değilse ya da bozuksa bildirim özelliği kapalıdır. */
export function keysOf(value: string | undefined): Keys | undefined {
  const bytes = decode64(value?.trim() ?? "");
  const open = bytes?.slice(0, POINT);
  return bytes?.length === POINT + 32 && isPoint(open) ? { open, secret: bytes.slice(POINT) } : undefined;
}
const jwk = ({ open, secret }: Keys) => ({ kty: "EC", crv: CURVE, x: encode64(open.slice(1, 33)), y: encode64(open.slice(33)), d: encode64(secret) });

/** Cihazın bildirim aboneliği. */
export interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}
/** Tarayıcının verdiği abonelik; biçimi ya da adresi uymuyorsa `undefined`. */
export async function deviceOf(value: unknown): Promise<Device | undefined> {
  if (!isRecord(value)) return undefined;
  const { endpoint, p256dh, auth } = value;
  if (!isService(endpoint) || !isText(p256dh) || !isText(auth)) return undefined;
  const point = decode64(p256dh);
  if (!isPoint(point) || decode64(auth)?.length !== 16) return undefined;
  // Eğrinin üstünde olmayan nokta burada anlaşılır.
  return crypto.subtle.importKey("raw", point, { name: "ECDH", namedCurve: CURVE }, false, []).then(() => ({ endpoint, p256dh, auth }), () => undefined);
}

async function derive(secret: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}
/** İçeriği yalnız o cihazın açabileceği biçimde şifreler (`aes128gcm`). `fixed` yalnız RFC'deki örneği sınamak içindir. */
export async function seal(text: string, { p256dh, auth }: Pick<Device, "p256dh" | "auth">, fixed?: { keys: Keys; salt: Bytes }): Promise<Bytes> {
  const ecdh = { name: "ECDH", namedCurve: CURVE };
  const theirs = decode64(p256dh)!;
  const mine = fixed
    ? { open: fixed.keys.open, key: await crypto.subtle.importKey("jwk", jwk(fixed.keys), ecdh, false, ["deriveBits"]) }
    : await (async () => {
        const pair = (await crypto.subtle.generateKey(ecdh, true, ["deriveBits"])) as CryptoKeyPair;
        return { open: new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer), key: pair.privateKey };
      })();
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, ecdh, false, []) }, mine.key, 256));
  const input = await derive(shared, decode64(auth)!, join(utf8("WebPush: info\0"), theirs, mine.open), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await derive(input, salt, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await derive(input, salt, utf8("Content-Encoding: nonce\0"), 12);
  // Sondaki 2, son kayıt demektir.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(utf8(text), new Uint8Array([2]))));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD);
  return join(salt, size, new Uint8Array([POINT]), mine.open, sealed);
}

/** Gönderenin biz olduğumuzu gösteren başlık. İmza yalnız o hizmet için ve kısa süre geçerlidir. */
export async function signed(endpoint: string, keys: Keys, now = Date.now()): Promise<string> {
  const part = (value: object) => encode64(utf8(JSON.stringify(value)));
  const text = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor((now + 12 * HOUR) / 1000), sub: CONTACT })}`;
  const key = await crypto.subtle.importKey("jwk", jwk(keys), { name: "ECDSA", namedCurve: CURVE }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(text)));
  return `vapid t=${text}.${encode64(signature)}, k=${encode64(keys.open)}`;
}

/** `gone`: abonelik artık yok, silinmeli. `later`: hizmet şimdi alamıyor. `lost`: bu bildirim hiç gitmeyecek. */
export type Sent = "sent" | "gone" | "later" | "lost";
/** `topic`: hizmette bekleyen aynı konulu bildirimin yerine geçer; aynı bildirim iki kez gösterilmez. */
export async function send(device: Device, text: string, topic: string, keys: Keys): Promise<Sent> {
  if (!isService(device.endpoint)) return "gone";
  try {
    const { status, body } = await fetch(device.endpoint, {
      method: "POST",
      // Hizmet başka bir adrese yönlendirirse oraya gidilmez.
      redirect: "manual",
      headers: { authorization: await signed(device.endpoint, keys), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(KEPT_FOR / 1000), urgency: "high", topic },
      body: await seal(text, device),
      signal: AbortSignal.timeout(PATIENCE),
    });
    await body?.cancel();
    if (status >= 200 && status < 300) return "sent";
    if (status === 404 || status === 410) return "gone";
    // 401 ve 403: imza tutmadı. Abonelik silinmez; anahtar değiştiyse cihaz sonraki açılışta yenisini kurar.
    return status === 429 || status >= 500 ? "later" : "lost";
  } catch {
    return "later";
  }
}
/** Konu en çok 32 harf olabilir; kimliğin kendisi hizmete gitmez. */
export const topicOf = async (id: string) => encode64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(id)))).slice(0, 32);
