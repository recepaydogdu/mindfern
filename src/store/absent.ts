/** Web'de karşılığı olmayan iş. Düğmesi `abilities` ile gizlidir; yine de çağrılırsa sessizce geçmez. */
const absent = () => Promise.reject({ kind: "other", message: "bu iş web sürümünde yok" });

/** Yalnız verilen işleri yapan küme; kalanları reddeder. */
export const only = <T extends object>(kept: Partial<T>): T =>
  new Proxy(kept, { get: (jobs, name) => (jobs as Record<PropertyKey, unknown>)[name] ?? absent }) as T;

/** Hiç gelmeyecek bir olayı dinler. */
export const never = async () => () => {};
