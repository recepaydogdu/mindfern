/** Aramada İ, I, ı ve i ile ş ve s gibi harfler aynı sayılır; çekirdekteki kuralla birdir. */
export const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").replace(/\p{M}/gu, "");
