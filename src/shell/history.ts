const LIMIT = 60;

/** Çöp ekranının gezinmedeki adı; sayfa kimlikleriyle karışmaz. */
export const TRASH = "trash";

/** Haritanın gezinmedeki adı. */
export const MAP = "map";
/** Şablonların gezinmedeki adı. */
export const TEMPLATES = "templates";
/** Sayfa olmayan, her zaman açılabilen ekranlar. */
export const isScreen = (place: string) => place === TRASH || place === MAP || place === TEMPLATES;

/** Gezilen yerler. `null` başlangıç ekranıdır. Değişmez; her işlem yenisini döndürür. */
export interface History {
  places: (string | null)[];
  at: number;
}

export const START: History = { places: [null], at: 0 };

export const current = (history: History) => history.places[history.at] ?? null;

export function visit(history: History, place: string | null): History {
  if (current(history) === place) return history;
  const places = [...history.places.slice(0, history.at + 1), place].slice(-LIMIT);
  return { places, at: places.length - 1 };
}

/** Bir yönde, hâlâ açılabilen en yakın yer. Yoksa `undefined`. */
export function step(history: History, by: 1 | -1, exists: (id: string) => boolean): History | undefined {
  const from = current(history);
  for (let at = history.at + by; at >= 0 && at < history.places.length; at += by) {
    const place = history.places[at]!;
    if (place !== from && (place === null || exists(place))) return { ...history, at };
  }
  return undefined;
}
