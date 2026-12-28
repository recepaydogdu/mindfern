import type { StoredBlock, StoredInline } from "../editor/format";

/*
 * Başka uygulamadan paylaşılan yazı. Nereden gelirse gelsin (Android'in Paylaş'ı, iPhone kestirmesi, bir bağlantı) yalnız
 * düz yazıdır: içindeki HTML ya da biçim işareti yorumlanmaz.
 */

/**
 * En çok bu kadar harf alınır: yaklaşık on sayfa. iPhone yolunda yazı adresin içinde gelir ve orada her harf 1-6 karakter
 * yer tutar; çok daha uzunu tarayıcının adres sınırına dayanır. Uzunu sessizce değil, söylenerek kesilir.
 */
export const LONGEST = 20_000;
/** Satırın adı bundan uzunsa kesilir; bütünü satırın içinde durur. */
const TITLE = 120;

/** Telefonun ayrı ayrı verdiği parçalar. Android bağlantıyı çoğu zaman `url`de değil `text`te verir. */
export interface Parts {
  title?: string;
  text?: string;
  url?: string;
}

const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const clean = (text: string) =>
  text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    // Görünmeyen denetim karakterleri nota girmez.
    .replace(new RegExp(CONTROL, "g"), "")
    .trim();

/** Parçaları tek yazıda toplar; aynı şey iki parçada geldiyse bir kez yazılır. */
export function compose({ title = "", text = "", url = "" }: Parts): { text: string; cut: boolean } {
  const [name, body, link] = [clean(title), clean(text), clean(url)];
  const whole = [body.startsWith(name) ? "" : name, body, `${name}\n${body}`.includes(link) ? "" : link].filter(Boolean).join("\n");
  if (whole.length <= LONGEST) return { text: whole, cut: false };
  // Emoji ortasından bölünmesin.
  return { text: whole.slice(0, LONGEST).replace(/[\ud800-\udbff]$/, ""), cut: true };
}

/** Adreste taşınacak yazı. Uzunsa bir harf fazlasıyla geçer ki karşıda `compose` kesildiğini anlasın. `server/sw.js` de böyle yapar. */
export function carried(parts: Parts): string {
  const { text, cut } = compose(parts);
  return cut ? text.padEnd(LONGEST + 1, "…") : text;
}

/** Çözülemeyen ya da çözülünce denetim karakteri çıkan parça kodlanmamış demektir ("%100"); olduğu gibi kalır. */
const open = (part: string) => {
  try {
    const text = decodeURIComponent(part);
    return CONTROL.test(text) ? undefined : text;
  } catch {
    return undefined;
  }
};
/** Adresteki `#` sonrası. Kodlanmadan konmuşsa olduğu kadarı okunur. */
export const decode = (hash: string): string => open(hash) ?? hash.replace(/(?:%[0-9a-f]{2})+/gi, (part) => open(part) ?? part);

/** Yalnız http ve https bağlantı olur; `javascript:` gibi başka her adres düz yazı kalır. */
function* linksIn(line: string): Generator<{ at: number; link: string }> {
  for (const { 0: found, index: at } of line.matchAll(/\bhttps?:\/\/[^\s<>"“”«»]+/gi)) {
    let link = found.replace(/[.,;:!?'’…]+$/, "");
    // Cümledeki ayraç bağlantının değildir, "…/Ada_(roman)"daki öyledir.
    for (const [open, close] of ["()", "[]", "{}"] as const) while (link.endsWith(close!) && link.split(close!).length > link.split(open!).length) link = link.slice(0, -1).replace(/[.,;:!?'’…]+$/, "");
    if (URL.canParse(link) && new URL(link).hostname) yield { at, link };
  }
}
function inline(line: string): StoredInline[] {
  const out: StoredInline[] = [];
  let from = 0;
  for (const { at, link } of linksIn(line)) {
    if (at > from) out.push({ text: line.slice(from, at) });
    out.push({ text: link, link });
    from = at + link.length;
  }
  if (from < line.length) out.push({ text: line.slice(from) });
  return out;
}

/** Satırın adı, ilk bağlantısı ve içindeki yazı. `id` verilen blok kimlikleri iki sekmede de aynı çıkar. */
export function toRow(id: string, text: string): { title: string; link?: string; blocks: StoredBlock[] } {
  const lines = clean(text).split("\n");
  const first = lines[0]!.trim();
  const { value: link } = linksIn(clean(text)).next();
  const alone = link?.link === first;
  // Yalnız bağlantı geldiyse adı, adresin okunur hâlidir.
  const name = alone ? first.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") : first;
  const long = name.length > TITLE;
  const title = long ? `${name.slice(0, TITLE).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : name;
  // Adı bütünüyle taşıyan satır içeride yinelenmez; bağlantısı olan ya da kesilen içeride de durur.
  const body = !long && !linksIn(first).next().value ? lines.slice(1) : lines;
  while (body.length && !body[0]!.trim()) body.shift();
  return {
    title,
    ...(link && { link: link.link }),
    blocks: body.map((line, at) => {
      const content = inline(line);
      return { id: `${id}-${at}`, type: "text", ...(content.length && { content }) };
    }),
  };
}
