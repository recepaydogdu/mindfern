// src/ui/emoji.json dosyasını üretir. Kaynaklar npm'deki unicode-emoji-json 0.9.0 ve
// cldr-annotations-modern 45.0.0 paketleridir; ikisi de uygulamanın bağımlılığı değildir.
// Kullanım: node scripts/emoji.mjs <unicode-emoji-json klasörü> <cldr-annotations-modern klasörü>
import { readFileSync, writeFileSync } from "node:fs";

const [emojiDir, cldrDir] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const groups = read(`${emojiDir}/data-by-group.json`);
/** macOS 14'ün gösterebildiği en yeni emoji sürümü. */
const NEWEST = 15;

const words = (language) => {
  const { annotations } = read(`${cldrDir}/annotations/${language}/annotations.json`).annotations;
  const regions = new Intl.DisplayNames([language], { type: "region" });
  const wordsOf = (emoji) => {
    const found = annotations[emoji] ?? annotations[emoji.replaceAll("\uFE0F", "")];
    const letters = [...emoji].map((char) => char.codePointAt(0) - 0x1f1e6);
    const flag = letters.length === 2 && letters.every((n) => n >= 0 && n < 26);
    const region = flag ? [regions.of(String.fromCharCode(...letters.map((n) => n + 65)))] : [];
    if (flag) return [...region, language === "tr" ? "bayrak" : "flag"];
    if (found) return [...(found.tts ?? []), ...(found.default ?? [])];
    // Aile gibi birleşik emojiler kendilerini oluşturanların adını alır.
    const parts = emoji.split("\u200D");
    const names = [...new Set(parts.length > 1 ? parts.map((part) => wordsOf(part)[0]).filter(Boolean) : [])];
    return names.length ? [names.join(", ")] : [];
  };
  return wordsOf;
};
const tr = words("tr");
const en = words("en");

const list = groups
  .flatMap((group) => group.emojis)
  .filter((item) => Number(item.emoji_version) <= NEWEST)
  .map(({ emoji, name }) => {
    const english = [...new Set([name, ...en(emoji)])];
    const turkish = [...new Set(tr(emoji))];
    // İlk sözcük adıdır; kalanlar yalnız aramada kullanılır.
    return [emoji, (turkish.length ? turkish : english).join("|"), english.join("|")];
  });
writeFileSync(new URL("../src/ui/emoji.json", import.meta.url), `[\n${list.map((row) => JSON.stringify(row)).join(",\n")}\n]\n`);
console.log(`${list.length} emoji`);
