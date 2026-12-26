import type { Json } from "./types";

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is (Fields & { id: string })[] => Array.isArray(value) && value.every((item) => isFields(item) && typeof item.id === "string");

/** İki değer aynı mı? Alanların sırası önemli değildir. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [one, two] = [Object.entries(a), b as Fields];
  return one.length === Object.keys(two).length && one.every(([key, value]) => Object.hasOwn(two, key) && same(value, two[key]));
}

/**
 * Aynı değer iki yerde değişince ikisini birleştirir: `was` ikisinin de gördüğü hâl, `now` kayıttaki, `mine` yeni gelen.
 * Aynı yere ikisi de yazdıysa yeni gelen kalır, kaybolan yazı `lost` ile bildirilir.
 */
export function merge(was: unknown, now: unknown, mine: unknown, lost: (path: string[], old: string) => void = () => {}, path: string[] = []): Json {
  if (same(was, mine)) return now as Json;
  if (same(was, now) || same(now, mine)) return mine as Json;
  if (isFields(now) && isFields(mine)) return mergeFields(isFields(was) ? was : {}, now, mine, lost, path);
  if (isList(now) && isList(mine) && (now.length || mine.length)) {
    const byId = (list: (Fields & { id: string })[]) => Object.fromEntries(list.map((item) => [item.id, item]));
    const kept = mergeFields(isList(was) ? byId(was) : {}, byId(now), byId(mine), lost, path);
    // Sıra yeni gelenindir; yalnız kayıtta olanlar sona eklenir.
    const order = new Set([...mine, ...now].map(({ id }) => id));
    return [...order].flatMap((id) => (Object.hasOwn(kept, id) ? [kept[id]!] : []));
  }
  if (typeof now === "string" && now.trim()) lost(path, now);
  return mine as Json;
}

function mergeFields(was: Fields, now: Fields, mine: Fields, lost: (path: string[], old: string) => void, path: string[]): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const key of new Set([...Object.keys(now), ...Object.keys(mine)])) {
    const [known, here, there] = [Object.hasOwn(was, key), Object.hasOwn(now, key), Object.hasOwn(mine, key)];
    if (here && there) out[key] = merge(was[key], now[key], mine[key], lost, [...path, key]);
    // Bir yerde silinen, öbür yerde değiştirilmediyse silinir.
    else if (here && !(known && same(was[key], now[key]))) out[key] = now[key] as Json;
    else if (there && !(known && same(was[key], mine[key]))) out[key] = mine[key] as Json;
  }
  return out;
}
