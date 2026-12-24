/** Yazının içinde açılabilen siteler. Çerçeve ancak kullanıcı isteyince yüklenir. */
export interface Embed {
  site: string;
  src: string;
  /** Genişliğin yüksekliğe oranı ya da piksel olarak sabit yükseklik. */
  ratio?: number;
  height?: number;
  /** Bulunulan saniyesi okunabilen video. */
  timed?: boolean;
}

const seconds = (text: string | null) => {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(text ?? "") ?? [];
  return Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0);
};

/** Tanınan bir sitenin adresini, gömülebilen adresine çevirir; başkasında `undefined`. */
export function readEmbed(address: string): Embed | undefined {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const host = url.hostname.replace(/^(www|m)\./, "");
  const path = url.pathname.split("/").filter(Boolean);

  if (host === "youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    const inPath = ["shorts", "embed", "live"].includes(path[0] ?? "") ? path[1] : undefined;
    const id = host === "youtu.be" ? path[0] : (url.searchParams.get("v") ?? inPath);
    if (!id || !/^[\w-]{11}$/.test(id)) return undefined;
    const start = seconds(url.searchParams.get("t") ?? url.searchParams.get("start"));
    const src = `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1${start ? `&start=${start}` : ""}`;
    return { site: "YouTube", src, ratio: 16 / 9, timed: true };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const at = path.findIndex((part) => /^\d+$/.test(part));
    if (at < 0) return undefined;
    // Listelenmemiş videonun adresinde ikinci bir anahtar bulunur.
    const key = url.searchParams.get("h") ?? (/^[\da-f]{8,}$/.test(path[at + 1] ?? "") ? path[at + 1] : undefined);
    return { site: "Vimeo", src: `https://player.vimeo.com/video/${path[at]}?dnt=1${key ? `&h=${key}` : ""}`, ratio: 16 / 9 };
  }
  if (host === "open.spotify.com") {
    const at = path.findIndex((part) => ["track", "album", "playlist", "artist", "episode", "show"].includes(part));
    const [kind, id] = path.slice(at);
    if (at < 0 || !id || !/^\w+$/.test(id)) return undefined;
    return { site: "Spotify", src: `https://open.spotify.com/embed/${kind}/${id}`, height: kind === "track" ? 152 : 352 };
  }
  if (host === "figma.com") {
    if (!["file", "design", "proto", "board", "slides"].includes(path[0] ?? "")) return undefined;
    return { site: "Figma", src: `https://www.figma.com/embed?embed_host=mindfern&url=${encodeURIComponent(url.href)}`, ratio: 4 / 3 };
  }
  if (host === "docs.google.com") {
    const [kind, d, id] = path;
    if (!["document", "spreadsheets", "presentation", "forms"].includes(kind ?? "") || d !== "d" || !id) return undefined;
    const open = id === "e" ? `e/${path[3]}` : id;
    const end = kind === "forms" ? "viewform?embedded=true" : id === "e" ? (kind === "presentation" ? "embed" : "pubhtml") : "preview";
    return { site: "Google Docs", src: `https://docs.google.com/${kind}/d/${open}/${end}`, ratio: 4 / 3 };
  }
  if (/^(maps\.)?google\.[a-z.]{2,6}$/.test(host) && (host.startsWith("maps.") || path[0] === "maps")) {
    if (path[1] === "embed") return { site: "Google Maps", src: `https://www.google.com${url.pathname}${url.search}`, ratio: 4 / 3 };
    const [, lat, lng, zoom] = /@(-?[\d.]+),(-?[\d.]+),([\d.]+)z/.exec(url.pathname) ?? [];
    const place = /\/(?:place|search)\/([^/@]+)/.exec(url.pathname)?.[1];
    const query = url.searchParams.get("q") ?? (place ? decodeURIComponent(place.replace(/\+/g, " ")) : lat && `${lat},${lng}`);
    if (!query) return undefined;
    const near = lat ? `&ll=${lat},${lng}&z=${Math.round(Number(zoom))}` : "";
    return { site: "Google Maps", src: `https://www.google.com/maps?q=${encodeURIComponent(query)}${near}&output=embed`, ratio: 4 / 3 };
  }
  return undefined;
}

export interface SiteCard {
  title: string;
  description: string;
  image?: string;
}

/** Sitenin kendini tanıttığı başlık, açıklama ve resim. Sayfanın içindeki hiçbir kod çalışmaz. */
export function readSiteCard(html: string, address: string): SiteCard {
  const page = new DOMParser().parseFromString(html, "text/html");
  const meta = (...names: string[]) => {
    for (const name of names) {
      const found = page.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content")?.trim();
      if (found) return found;
    }
    return "";
  };
  const short = (text: string, most: number) => {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
  };
  const picture = meta("og:image", "twitter:image");
  let image: string | undefined;
  try {
    if (picture) image = new URL(picture, address).href;
  } catch {
    // Bozuk resim adresi; kart resimsiz olur.
  }
  return {
    title: short(meta("og:title", "twitter:title") || (page.querySelector("title")?.textContent ?? ""), 200),
    description: short(meta("og:description", "description", "twitter:description"), 300),
    ...(image?.startsWith("http") && { image }),
  };
}

/** Sayfanın harf kodlaması; Türkçe eski siteler çoğu zaman windows-1254 kullanır. */
export function decodeSite(bytes: Uint8Array, kind: string): string {
  const inHead = () => /<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder("latin1").decode(bytes.subarray(0, 4096)))?.[1];
  const name = /charset=["']?([\w-]+)/i.exec(kind)?.[1] ?? inHead() ?? "utf-8";
  try {
    return new TextDecoder(name).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
