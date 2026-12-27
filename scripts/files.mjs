/** Kurulum dosyalarının sürümsüz adları: sitedeki indirme düğmeleri her sürümde aynı adresi kullanır. */
export const STEADY = { mac: "Mindfern.dmg", windows: "Mindfern-setup.exe" };

/** Yayımlama komutu. Windows dosyası verilmediyse yayın yalnız Mac içindir. */
export function publishCommand({ version, archive, image, setup }) {
  const files = [archive, image, STEADY.mac, ...(setup ? [setup, STEADY.windows] : []), "latest.json"];
  return `gh release create v${version} ${files.join(" ")} --title "Mindfern ${version}" --notes-file aciklama.md`;
}
