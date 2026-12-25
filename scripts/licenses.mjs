/**
 * Uygulamayla dağıtılan parçaların lisans metinlerini src/settings/licenses.json dosyasına toplar.
 * Paketler değişince çalıştırılır: npm run licenses (cargo gerekir, ağa çıkmaz).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const IS_LICENSE = /^(licen[sc]e|copying|unlicense|notice)/i;
const own = (name) => readFileSync(`licenses/${name}.txt`, "utf8");
const textsIn = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && IS_LICENSE.test(entry.name))
    .map((entry) => readFileSync(join(dir, entry.name), "utf8"));
const parts = [];
const add = (name, version, license, url, texts) => {
  const clean = texts.map((text) => text.replace(/\r\n/g, "\n").trim()).filter(Boolean);
  if (!clean.length) throw new Error(`Lisans metni yok: ${name} ${version}`);
  parts.push({ name, version, license, url, texts: clean });
};
const webAddress = (value) => (typeof value === "string" ? value : (value?.url ?? "")).replace(/^git\+/, "").replace(/^(git|ssh):\/\/(git@)?/, "https://").replace(/\.git$/, "");

// Arayüz
const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
for (const [path, { dev, version, license }] of Object.entries(packages)) {
  if (!path || dev || !existsSync(path)) continue;
  const about = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const name = path.split("node_modules/").at(-1);
  // Yalnız derlerken kullanılır, dağıtılmaz.
  if (/(^|\/)typescript/.test(name)) continue;
  // Paketin kendi dosyasında yalnız MIT var; yazı tiplerinin metni bizdedir.
  add(name, version, license ?? about.license, webAddress(about.repository) || about.homepage || `https://www.npmjs.com/package/${name}`, name === "katex" ? [own("katex")] : textsIn(path));
}

// Uygulama
const metadata = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--offline", "--locked", "--filter-platform", "aarch64-apple-darwin", "--manifest-path", "src-tauri/Cargo.toml"], { encoding: "utf8", maxBuffer: 1 << 28 }),
);
const crates = new Map(metadata.packages.map((each) => [each.id, each]));
const nodes = new Map(metadata.resolve.nodes.map((each) => [each.id, each]));
const used = new Set();
const waiting = [metadata.resolve.root];
while (waiting.length) {
  const id = waiting.pop();
  if (used.has(id)) continue;
  used.add(id);
  for (const { pkg, dep_kinds } of nodes.get(id).deps) if (dep_kinds.some(({ kind }) => kind === null)) waiting.push(pkg);
}
used.delete(metadata.resolve.root);
const folderOf = (name) => dirname([...crates.values()].find((each) => each.name === name).manifest_path);
/** Paketine lisans dosyası konmamış olanların metni, aynı deponun başka yerinden. */
const elsewhere = (name) => {
  if (/^(objc2|block2|dispatch2)/.test(name)) return [own("objc2")];
  if (name.startsWith("whisper-rs")) return [own("whisper-rs")];
  if (name === "alloc-stdlib") return textsIn(folderOf("alloc-no-stdlib"));
  if (name === "selectors") return textsIn(folderOf("cssparser"));
  return [];
};
for (const id of used) {
  const { name, version, license, repository, manifest_path } = crates.get(id);
  const texts = textsIn(dirname(manifest_path));
  add(name, version, license ?? "", repository ?? `https://crates.io/crates/${name}`, texts.length ? texts : elsewhere(name));
}

// Paket yöneticisinden gelmeyenler
const rust = join(execFileSync("rustc", ["--print", "sysroot"], { encoding: "utf8" }).trim(), "share/doc/rust/licenses");
add("Rust standard library", "", "MIT OR Apache-2.0", "https://github.com/rust-lang/rust", ["MIT", "Apache-2.0"].map((each) => readFileSync(join(rust, `${each}.txt`), "utf8")));
for (const [name, license, url, file] of [
  ["Emoji (unicode-emoji-json)", "MIT", "https://github.com/muan/unicode-emoji-json", "unicode-emoji-json"],
  ["Unicode CLDR", "Unicode-3.0", "https://cldr.unicode.org", "unicode-cldr"],
  ["whisper.cpp, ggml", "MIT", "https://github.com/ggml-org/whisper.cpp", "whisper-cpp"],
  ["llama.cpp", "MIT", "https://github.com/ggml-org/llama.cpp", "llama-cpp"],
  ["Qwen3.5", "Apache-2.0", "https://huggingface.co/Qwen", "qwen-model"],
  ["multilingual-e5-small", "MIT", "https://huggingface.co/intfloat/multilingual-e5-small", "e5-model"],
  ["Whisper large-v3-turbo", "MIT", "https://huggingface.co/openai/whisper-large-v3-turbo", "whisper-model"],
]) add(name, "", license, url, [own(file)]);

const texts = [...new Set(parts.flatMap((part) => part.texts))];
const place = new Map(texts.map((text, at) => [text, at]));
parts.sort((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"));
writeFileSync("src/settings/licenses.json", `${JSON.stringify({ parts: parts.map((part) => ({ ...part, texts: part.texts.map((text) => place.get(text)) })), texts })}\n`);
console.log(`${parts.length} parça, ${texts.length} ayrı metin`);
