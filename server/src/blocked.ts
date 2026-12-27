/** Virgülle ayrılmış listede bu ad var mı? */
export const isIn = (list: string | undefined, name: string) =>
  (list ?? "")
    .toLowerCase()
    .split(/[\s,;]+/)
    .includes(name.toLowerCase());
