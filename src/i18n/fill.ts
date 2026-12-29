/**
 * `{ad}` biçimindeki yerlere verilen değerler konur. `{ad|tekil|çoğul}` sayı 1 ise ilk sözü, değilse ikincisini yazar:
 * "{count} {count|task|tasks} waiting".
 */
export const fill = (text: string, values: Record<string, string> = {}): string =>
  text.replace(/\{(\w+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (whole, name: string, one?: string, many?: string) => {
    const value = values[name];
    return value === undefined ? whole : one === undefined ? value : value === "1" ? one : many!;
  });
