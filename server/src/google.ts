/* Google ile giriş: OpenID Connect, yetki kodu ve PKCE. Yalnız kim olduğu sorulur; başka izin istenmez, belirteç saklanmaz. */

export interface Client {
  id: string;
  secret: string;
}
/** Google'ın adresleri. Sınamalar yerine sahtesini koyar; canlı girişte (`index.ts`) hep bu kullanılır. */
export interface Provider {
  authorize: string;
  token: string;
  keys: string;
  issuers: readonly string[];
  fetch(request: Request): Promise<Response>;
}
export const GOOGLE: Provider = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  keys: "https://www.googleapis.com/oauth2/v3/certs",
  issuers: ["https://accounts.google.com", "accounts.google.com"],
  fetch: (request) => fetch(request),
};

export interface Someone {
  /** Google'ın hiç değişmeyen hesap numarası; e-posta değişebilir. */
  sub: string;
  email: string;
}

export const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromBase64url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);
export const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text)));
export const hashOf = async (text: string) => [...(await digest(text))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** PKCE S256. */
export const challengeOf = async (verifier: string) => base64url(await digest(verifier));

export async function askGoogle(google: Provider, client: Client, back: string, { state, nonce, verifier }: Record<"state" | "nonce" | "verifier", string>): Promise<string> {
  const asked = new URLSearchParams({
    client_id: client.id,
    redirect_uri: back,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: await challengeOf(verifier),
    code_challenge_method: "S256",
    // Çıkıp başka hesapla girmek isteyene hesap seçtirilir.
    prompt: "select_account",
  });
  return `${google.authorize}?${asked}`;
}

/** Google'ın verdiği kodu kimliğe çevirir. Tutmayan her şeyde hata fırlatır; hatada kişiye ait bilgi yoktur. */
export async function whoIs(google: Provider, client: Client, back: string, code: string, verifier: string, nonce: string, now = Date.now()): Promise<Someone> {
  const answer = await google.fetch(
    new Request(google.token, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: client.id, client_secret: client.secret, redirect_uri: back, code_verifier: verifier }).toString(),
    }),
  );
  if (!answer.ok) throw new Refused("kod");
  const { id_token } = (await answer.json()) as { id_token?: unknown };
  if (typeof id_token !== "string") throw new Refused("belirteç");
  const claims = await verified(google, id_token);
  const seconds = now / 1000;
  if (!google.issuers.includes(claims.iss as string)) throw new Refused("veren");
  if (claims.aud !== client.id || (claims.azp !== undefined && claims.azp !== client.id)) throw new Refused("alıcı");
  // Saatler birkaç dakika ayrı olabilir.
  if (!(typeof claims.exp === "number" && claims.exp > seconds) || !(typeof claims.iat === "number" && claims.iat < seconds + 300)) throw new Refused("süre");
  if (claims.nonce !== nonce) throw new Refused("nonce");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw new Refused("hesap");
  if (claims.email_verified !== true || typeof claims.email !== "string") throw new Refused("e-posta");
  return { sub: claims.sub, email: claims.email };
}

export class Refused extends Error {
  readonly name = "Refused";
}

async function verified(google: Provider, token: string): Promise<Record<string, unknown>> {
  const [head, body, seal, more] = token.split(".");
  if (!head || !body || !seal || more !== undefined) throw new Refused("biçim");
  const read = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, unknown>;
  const { alg, kid } = read(head);
  if (alg !== "RS256") throw new Refused("imza türü");
  const answer = await google.fetch(new Request(google.keys));
  if (!answer.ok) throw new Refused("anahtarlar");
  const { keys } = (await answer.json()) as { keys: (JsonWebKey & { kid?: string })[] };
  const found = keys.find((key) => key.kid === kid && key.kty === "RSA");
  if (!found) throw new Refused("anahtar");
  const kind = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: found.n!, e: found.e! }, kind, false, ["verify"]);
  if (!(await crypto.subtle.verify(kind, key, fromBase64url(seal), utf8(`${head}.${body}`)))) throw new Refused("imza");
  return read(body);
}
