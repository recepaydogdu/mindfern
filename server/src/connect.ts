import type { Person } from "./door";
import { base64url } from "./google";

/*
 * Mac uygulamasını hesaba bağlama. Uygulama tarayıcıda `/auth/app` sayfasını açar; kişi onaylayınca tek kullanımlık
 * kod, yalnız bu bilgisayarın kendisine (127.0.0.1) yollanır. Kodu, onu isteyen uygulamadan başkası kullanamaz:
 * `challenge`ın karşılığı olan `verifier` uygulamadan hiç çıkmadan sorulmaz.
 */

/** Uygulamanın isteği. */
export interface Asked {
  port: number;
  challenge: string;
  state: string;
}

const WORD = /^[\w-]{43}$/;
const askedFrom = (port: string | null | undefined, challenge: string | null | undefined, state: string | null | undefined): Asked | undefined => {
  if (!/^\d{4,5}$/.test(port ?? "") || !WORD.test(challenge ?? "") || !WORD.test(state ?? "")) return undefined;
  const number = Number(port);
  return number >= 1024 && number <= 65535 ? { port: number, challenge: challenge!, state: state! } : undefined;
};
export const readAsked = (params: URLSearchParams) => askedFrom(params.get("port"), params.get("challenge"), params.get("state"));
export const packAsked = ({ port, challenge, state }: Asked) => `${port}.${challenge}.${state}`;
export function unpackAsked(text: string | undefined): Asked | undefined {
  const [port, challenge, state, more] = (text ?? "").split(".");
  return more === undefined ? askedFrom(port, challenge, state) : undefined;
}

/** Uygulamanın bu bilgisayarda dinlediği yer. Dışarıdan yalnız kapı numarası alınır; başka bir adrese gidilemez. */
export const backTo = ({ port, state }: Asked, said: Record<string, string>) => `http://127.0.0.1:${port}/callback?${new URLSearchParams({ ...said, state })}`;

/** Uygulamada da görünen dört hane; `src-tauri/src/cloud/account.rs`te aynısı vardır. */
export function numberOf(challenge: string): string {
  const bytes = atob(challenge.slice(0, 8).replaceAll("-", "+").replaceAll("_", "/"));
  const value = [...bytes.slice(0, 4)].reduce((sum, char) => sum * 256 + char.charCodeAt(0), 0);
  return String(value % 10_000).padStart(4, "0");
}

const utf8 = (text: string) => new TextEncoder().encode(text);
const keyOf = (token: string) => crypto.subtle.importKey("raw", utf8(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
/** Düğmenin anahtarı: yalnız bu oturumun, yalnız ekranda gördüğü isteği onaylamasına yarar. */
export const sealOf = async (token: string, asked: Asked) => base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await keyOf(token), utf8(`bagla.${packAsked(asked)}`))));
export async function isSealed(seal: string | null, token: string, asked: Asked): Promise<boolean> {
  if (!WORD.test(seal ?? "")) return false;
  const bytes = Uint8Array.from(atob(seal!.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
  return crypto.subtle.verify("HMAC", await keyOf(token), bytes, utf8(`bagla.${packAsked(asked)}`));
}

const WORDS = {
  tr: {
    title: "Mac'ini hesabına bağla",
    who: "Bağlanacak hesap",
    number: "Uygulamada da bu sayı görünmeli",
    warn: "Sayılar aynı değilse ya da bunu sen başlatmadıysan vazgeç. Bağlanan uygulama bu hesaptaki notlara ulaşabilir. Mac'indeki notlar gönderilmez.",
    yes: "Bu Mac'i bağla",
    no: "Vazgeç",
    other: "Başka hesap kullan",
    lost: "Bu bağlantının süresi dolmuş",
    lostBody: "Mindfern uygulamasına dönüp Ayarlar'dan yeniden bağlan.",
  },
  en: {
    title: "Connect your Mac to your account",
    who: "Account",
    number: "The app should show this number too",
    warn: "Cancel if the numbers don't match or if you didn't start this. The connected app can reach the notes in this account. The notes on your Mac are not sent.",
    yes: "Connect this Mac",
    no: "Cancel",
    other: "Use another account",
    lost: "This link has expired",
    lostBody: "Go back to the Mindfern app and connect again from Settings.",
  },
};
const languageOf = (request: Request) => (/^\s*tr\b/i.test(request.headers.get("accept-language") ?? "") ? "tr" : "en");
const safe = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Sayfada betik yoktur. `form-action`daki ikinci adres, düğmeden sonraki dönüş içindir: tarayıcı yönlendirmeye de bakar. */
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' http://127.0.0.1:*; base-uri 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  // `no-referrer` olsaydı tarayıcı formun kaynağını `null` diye söylerdi ve istek reddedilirdi.
  "referrer-policy": "same-origin",
  "x-robots-tag": "noindex",
  "strict-transport-security": "max-age=31536000",
};
const STYLE = `:root{color-scheme:light dark;--back:#f7f5ec;--card:#fff;--ink:#1d2a21;--soft:#5b665e;--line:#d9d9cc;--main:#14532d;--on:#fff}
@media(prefers-color-scheme:dark){:root{--back:#141a16;--card:#1d2520;--ink:#e9ede7;--soft:#a5b0a8;--line:#38433b;--main:#86d39a;--on:#10251a}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--back);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{box-sizing:border-box;width:min(26rem,calc(100vw - 2rem));margin:1rem;padding:2rem;background:var(--card);border:1px solid var(--line);border-radius:16px}
h1{margin:0 0 1rem;font-size:1.35rem;line-height:1.3}p{margin:.25rem 0}small,.soft{color:var(--soft)}small{display:block;margin:1rem 0;font-size:.9rem}
b{overflow-wrap:anywhere}.number{margin:0;font-size:2.5rem;font-weight:650;letter-spacing:.12em;font-variant-numeric:tabular-nums}.gap{margin-top:1rem}
button{width:100%;min-height:44px;margin:.25rem 0;border:1px solid var(--line);border-radius:10px;background:none;color:inherit;font:inherit;cursor:pointer}
button.main{border-color:var(--main);background:var(--main);color:var(--on);font-weight:600}a{display:block;padding:.6rem;color:inherit;text-align:center}
:focus-visible{outline:3px solid var(--main);outline-offset:2px}`;
const draw = (status: number, language: keyof typeof WORDS, title: string, body: string) =>
  new Response(`<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} · Mindfern</title><style>${STYLE}</style><main><h1>${title}</h1>${body}</main></html>`, { status, headers: HEADERS });

/** İsteği olmayan ya da bozuk gelen kişiye. */
export function lostPage(request: Request): Response {
  const language = languageOf(request);
  return draw(400, language, WORDS[language].lost, `<p>${WORDS[language].lostBody}</p>`);
}

export async function askPage(request: Request, { email }: Person, token: string, asked: Asked): Promise<Response> {
  const language = languageOf(request);
  const t = WORDS[language];
  return draw(
    200,
    language,
    t.title,
    `<p class="soft">${t.who}</p><p><b>${safe(email ?? "")}</b></p><p class="soft gap">${t.number}</p><p class="number">${numberOf(asked.challenge)}</p><small>${t.warn}</small>
<form method="post" action="/auth/app"><input type="hidden" name="key" value="${await sealOf(token, asked)}"><button class="main" name="answer" value="yes">${t.yes}</button><button name="answer" value="no">${t.no}</button></form>
<a href="/auth/google?next=/auth/app">${t.other}</a>`,
  );
}
