import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";

/* Sahte bildirim hizmeti ve cihaz. Şifreyi sunucunun kodunu kullanmadan, Node'un kendi araçlarıyla açar. */

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");

export class Phone {
  private readonly pair = createECDH("prime256v1");
  private readonly secret = randomBytes(16);
  /** Hizmetin bu cihaza verdiği yanıt. */
  status = 201;
  /** Gelen iletiler, açılmış olarak. */
  got: (Record<string, string> & { topic: string; ttl: string })[] = [];
  readonly endpoint: string;
  constructor(endpoint: string) {
    this.endpoint = endpoint;
    this.pair.generateKeys();
  }
  get subscription() {
    return { endpoint: this.endpoint, p256dh: text(this.pair.getPublicKey()), auth: text(this.secret) };
  }
  open(body: Uint8Array): string {
    const all = Buffer.from(body);
    const [salt, size, length] = [all.subarray(0, 16), all.readUInt32BE(16), all[20]!];
    if (size !== 4096 || length !== 65 || all.length > 4096) throw new Error("başlık uygun değil");
    const theirs = all.subarray(21, 21 + length);
    const input = Buffer.from(hkdfSync("sha256", this.pair.computeSecret(theirs), this.secret, Buffer.concat([Buffer.from("WebPush: info\0"), this.pair.getPublicKey(), theirs]), 32));
    const key = Buffer.from(hkdfSync("sha256", input, salt, "Content-Encoding: aes128gcm\0", 16));
    const nonce = Buffer.from(hkdfSync("sha256", input, salt, "Content-Encoding: nonce\0", 12));
    const sealed = all.subarray(21 + length);
    const lock = createDecipheriv("aes-128-gcm", key, nonce);
    lock.setAuthTag(sealed.subarray(-16));
    const plain = Buffer.concat([lock.update(sealed.subarray(0, -16)), lock.final()]);
    const end = plain.lastIndexOf(2);
    if (end !== plain.length - 1) throw new Error("dolgu uygun değil");
    return plain.subarray(0, end).toString();
  }
}

/** İmza anahtarı; `scripts/push-key.mjs` ile aynı biçimde, her sınamada yeni. */
export function newKey() {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  const secret = Buffer.alloc(32);
  pair.getPrivateKey().copy(secret, 32 - pair.getPrivateKey().length);
  return { value: text(Buffer.concat([pair.getPublicKey(), secret])), open: text(pair.getPublicKey()) };
}
/** Başlıktaki imzayı doğrular, içindekini verir. */
export function readVapid(header: string): { aud: string; exp: number; sub: string; key: string } {
  const [, head, body, signature, key] = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header)!;
  const point = Buffer.from(key!, "base64url");
  const open = createPublicKey({ key: { kty: "EC", crv: "P-256", x: text(point.subarray(1, 33)), y: text(point.subarray(33)) }, format: "jwk" });
  if (!verify("sha256", Buffer.from(`${head}.${body}`), { key: open, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url"))) throw new Error("imza tutmadı");
  return { ...(JSON.parse(Buffer.from(body!, "base64url").toString()) as { aud: string; exp: number; sub: string }), key: key! };
}
