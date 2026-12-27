/**
 * Yayın dosyalarını hazırlar: npm run release
 * Kendisi hiçbir yere göndermez; sonunda GitHub'a konacak dosyaları ve komutu yazar.
 *
 * Sürüm adı package.json'dan, yenilikler src/updates/news.json'dan okunur. MINDFERN_KEYS bir klasördür:
 *   guncelleme.key                 güncellemelerin imzası (tauri signer generate)
 *   sertifika.key, sertifika.crt   uygulamanın imzası; aynı kaldıkça macOS verilen izinleri unutmaz
 *
 * Windows'un kurulum dosyasını GitHub'daki "Windows" iş akışı yapar. İndirilip MINDFERN_WINDOWS ile yolu verilirse
 * o da imzalanır ve güncelleme bilgisine girer; verilmezse yayın yalnız Mac içindir. Yanında aynı iş akışının
 * bıraktığı SHA256.txt durmalı; dosya ona uymuyorsa imzalanmaz.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkedSum, sumOf } from "./sum.mjs";

const REPO = "https://github.com/recepaydogdu/mindfern";
const keys = process.env.MINDFERN_KEYS ?? join(homedir(), "Developer/mindfern-anahtar");
const run = (program, args, env) => execFileSync(program, args, { stdio: "inherit", env: { ...process.env, ...env } });
const read = (program, args) => execFileSync(program, args, { encoding: "utf8" });

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const news = JSON.parse(readFileSync("src/updates/news.json", "utf8")).find((each) => each.version === version);
const cargo = /^version = "(.+)"/m.exec(readFileSync("src-tauri/Cargo.toml", "utf8"))[1];
if (!news) throw new Error(`src/updates/news.json içinde ${version} yok`);
if (cargo !== version) throw new Error(`Cargo.toml ${cargo}, package.json ${version}`);
for (const name of ["guncelleme.key", "sertifika.key", "sertifika.crt"]) readFileSync(join(keys, name));

// Uzun derlemeden önce bakılır: yanlış ya da yarım inmiş dosyayla yola çıkılmasın.
const setup = `Mindfern_${version}_x64-setup.exe`;
const windows = process.env.MINDFERN_WINDOWS;
const sum = windows && checkedSum(windows, setup);

// Derleyici, hata satırları için bu bilgisayardaki klasör yollarını programın içine yazar; yayında kullanıcı adı görünmesin.
const hidden = [[homedir(), "/ev"], [process.cwd(), "/mindfern"]];
const flags = hidden.map(([from, to]) => `-ffile-prefix-map=${from}=${to}`).join(" ");
run("npx", ["tauri", "build", "--bundles", "app", ...process.argv.slice(2)], {
  CARGO_ENCODED_RUSTFLAGS: hidden.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join("\x1f"),
  CFLAGS: flags,
  CXXFLAGS: flags,
  OBJCFLAGS: flags,
});

const out = resolve("src-tauri/target/yayin");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "kutu"), { recursive: true });
const app = join(out, "kutu/Mindfern.app");
run("ditto", ["src-tauri/target/release/bundle/macos/Mindfern.app", app]);

// Sertifika yalnız imza süresince, kendi geçici anahtar zincirinde durur.
const temporary = mkdtempSync(join(tmpdir(), "mindfern-imza-"));
const chain = join(temporary, "imza.keychain-db");
const word = randomUUID();
try {
  const packed = join(temporary, "imza.p12");
  run("/usr/bin/openssl", ["pkcs12", "-export", "-inkey", join(keys, "sertifika.key"), "-in", join(keys, "sertifika.crt"), "-out", packed, "-passout", "env:WORD"], { WORD: word });
  read("security", ["create-keychain", "-p", word, chain]);
  read("security", ["unlock-keychain", "-p", word, chain]);
  read("security", ["import", packed, "-k", chain, "-P", word, "-T", "/usr/bin/codesign"]);
  read("security", ["set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", word, chain]);
  const print = read("/usr/bin/openssl", ["x509", "-in", join(keys, "sertifika.crt"), "-noout", "-fingerprint", "-sha1"]).split("=")[1].replaceAll(":", "").trim();
  const sign = (path, ...more) => run("codesign", ["--force", "--sign", print, "--keychain", chain, "--options", "runtime", ...more, path]);
  sign(join(app, "Contents/MacOS/mindfern-llama"));
  sign(app, "--entitlements", "src-tauri/Entitlements.plist");
} finally {
  read("security", ["delete-keychain", chain]);
  rmSync(temporary, { recursive: true, force: true });
}
run("codesign", ["--verify", "--deep", "--strict", app]);

for (const name of ["mindfern", "mindfern-llama"])
  if (readFileSync(join(app, "Contents/MacOS", name)).includes(homedir())) throw new Error(`${name} içinde bu bilgisayarın klasör yolu kalmış`);

const archive = `Mindfern_${version}_aarch64.app.tar.gz`;
const image = `Mindfern_${version}_aarch64.dmg`;
run("tar", ["-czf", join(out, archive), "-C", join(out, "kutu"), "Mindfern.app"], { COPYFILE_DISABLE: "1" });
/** Güncelleme anahtarıyla imzalar ve güncelleme bilgisindeki satırı verir. */
function signed(file) {
  run("npx", ["tauri", "signer", "sign", "--app-version", version, join(out, file)], { TAURI_SIGNING_PRIVATE_KEY_PATH: join(keys, "guncelleme.key"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "" });
  return { url: `${REPO}/releases/download/v${version}/${file}`, signature: readFileSync(join(out, `${file}.sig`), "utf8").trim() };
}
const platforms = { "darwin-aarch64": signed(archive) };
if (windows) {
  copyFileSync(windows, join(out, setup));
  if (sumOf(join(out, setup)) !== sum) throw new Error(`${setup} derleme sürerken değişmiş`);
  platforms["windows-x86_64"] = signed(setup);
}
symlinkSync("/Applications", join(out, "kutu/Applications"));
run("hdiutil", ["create", "-quiet", "-volname", "Mindfern", "-srcfolder", join(out, "kutu"), "-format", "UDZO", join(out, image)]);
// Aynı dosyanın sürümsüz adı: sitedeki indirme düğmesi her sürümde aynı adresi kullanır.
copyFileSync(join(out, image), join(out, "Mindfern.dmg"));

const release = {
  version,
  pub_date: new Date().toISOString(),
  changes: { tr: news.tr, en: news.en },
  platforms,
};
writeFileSync(join(out, "latest.json"), `${JSON.stringify(release, null, 2)}\n`);
const lines = (list) => list.map((line) => `- ${line}`).join("\n");
writeFileSync(join(out, "aciklama.md"), `${lines(news.tr)}\n\n---\n\n${lines(news.en)}\n`);
console.log(`\nHazır: ${out}\nYayımlamak için bu klasörde:\n  gh release create v${version} ${archive} ${image} Mindfern.dmg ${platforms["windows-x86_64"] ? `${setup} ` : ""}latest.json --title "Mindfern ${version}" --notes-file aciklama.md`);
