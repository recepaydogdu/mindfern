import { base64url, type Provider } from "../../server/src/google";

/* Sınamalardaki sahte Google. Gerçeği gibi imzalı kimlik belirteci verir; canlı sunucuda yoktur. */

export const CLIENT = { id: "deneme-istemcisi", secret: "deneme-sirri" };
export const PEOPLE = {
  a: { sub: "1001", email: "Ayse@ornek.test", email_verified: true },
  b: { sub: "1002", email: "bora@ornek.test", email_verified: true },
  yabanci: { sub: "1003", email: "yabanci@ornek.test", email_verified: true },
};
export const ALLOWED = "ayse@ornek.test, bora@ornek.test";
type Claims = Record<string, unknown>;

const utf8 = (text: string) => new TextEncoder().encode(text);
const part = (value: object) => base64url(utf8(JSON.stringify(value)));
const kind = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const makeKey = () => crypto.subtle.generateKey({ ...kind, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;

export function fakeGoogle(authorize = "https://google.test/auth") {
  let key: Promise<CryptoKeyPair> | undefined;
  const codes = new Map<string, { asked: URLSearchParams; claims: Claims; sealed?: (token: string) => Promise<string> | string }>();
  const getKey = () => (key ??= makeKey());
  const sign = async (claims: Claims, by?: CryptoKeyPair, head: object = { alg: "RS256", kid: "k1" }) => {
    const text = `${part(head)}.${part(claims)}`;
    return `${text}.${base64url(new Uint8Array(await crypto.subtle.sign(kind.name, (by ?? (await getKey())).privateKey, utf8(text))))}`;
  };
  const provider: Provider = {
    authorize,
    token: "https://google.test/token",
    keys: "https://google.test/keys",
    issuers: ["https://accounts.google.com"],
    async fetch(request) {
      if (request.url === provider.keys) return Response.json({ keys: [{ ...(await crypto.subtle.exportKey("jwk", (await getKey()).publicKey)), kid: "k1" }] });
      const body = new URLSearchParams(await request.text());
      const found = codes.get(body.get("code") ?? "");
      codes.delete(body.get("code") ?? "");
      const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(body.get("code_verifier") ?? ""))));
      const right =
        found && body.get("client_id") === CLIENT.id && body.get("client_secret") === CLIENT.secret && body.get("redirect_uri") === found.asked.get("redirect_uri") && challenge === found.asked.get("code_challenge") && found.asked.get("code_challenge_method") === "S256";
      if (!right) return Response.json({ error: "invalid_grant" }, { status: 400 });
      const token = await sign(found.claims);
      return Response.json({ id_token: found.sealed ? await found.sealed(token) : token });
    },
  };
  return {
    provider,
    sign,
    makeKey,
    /** Kişi Google'da hesabını seçti: dönülecek adres. */
    choose(asked: URLSearchParams, person: Claims, change: Claims = {}, sealed?: (token: string) => Promise<string> | string): string {
      const code = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      codes.set(code, { asked, sealed, claims: { iss: "https://accounts.google.com", aud: asked.get("client_id"), azp: asked.get("client_id"), iat: now, exp: now + 3600, nonce: asked.get("nonce"), ...person, ...change } });
      return `${asked.get("redirect_uri")}?${new URLSearchParams({ code, state: asked.get("state")! })}`;
    },
  };
}
