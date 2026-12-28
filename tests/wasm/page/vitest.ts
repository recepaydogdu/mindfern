/* Sınama dosyaları tarayıcıda da koşsun diye `vitest`ten kullandıkları kadarı. */
type Work = () => unknown;
const all: [string, Work][] = [];
const before: Work[] = [];

/** `toEqual` gibi: değeri olmayan alanı yok sayar. */
function same(a: unknown, b: unknown, loose = false): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const [one, two] = [a, b] as Record<string, unknown>[] as [Record<string, unknown>, Record<string, unknown>];
  return [...new Set([...(loose ? [] : Object.keys(one)), ...Object.keys(two)])].every((key) => same(one[key], two[key], loose));
}
export const expect = (found: unknown, note = "") => {
  const must = (ok: boolean, wanted: unknown) => {
    if (!ok) throw new Error(`${note} beklenen ${JSON.stringify(wanted)?.slice(0, 300)}, gelen ${JSON.stringify(found)?.slice(0, 300)}`);
  };
  return {
    toBe: (wanted: unknown) => must(Object.is(found, wanted), wanted),
    toBeNull: () => must(found === null, null),
    toEqual: (wanted: unknown) => must(same(found, wanted), wanted),
    toMatchObject: (wanted: unknown) => must(same(found, wanted, true), wanted),
    toHaveLength: (wanted: number) => must((found as unknown[]).length === wanted, wanted),
  };
};
export const describe = (_: string, work: Work) => work();
export const beforeEach = (work: Work) => before.push(work);
export const it = Object.assign((name: string, ...rest: unknown[]) => all.push([name, rest.find((each) => typeof each === "function") as Work]), {
  each: (cases: readonly unknown[][]) => (name: string, work: (...given: unknown[]) => unknown) => {
    for (const each of cases) all.push([`${name} ${String(each[0])}`, () => work(...each)]);
  },
});
export async function runAll() {
  const failed: string[] = [];
  for (const [name, work] of all)
    try {
      for (const each of before) await each();
      await work();
    } catch (error) {
      failed.push(`${name}: ${(error as Error).message}`);
    }
  return { count: all.length, failed };
}
