/// whisper'ın Metal kodu macOS sürümünü derleyicinin yardımcı kitaplığıyla sorar; Rust onu kendiliğinden bağlamaz.
fn link_clang_runtime() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let found = std::process::Command::new("clang")
        .arg("--print-runtime-dir")
        .output()
        .expect("clang bulunamadı");
    println!(
        "cargo:rustc-link-search={}",
        String::from_utf8_lossy(&found.stdout).trim()
    );
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}

fn main() {
    link_clang_runtime();
    tauri_build::build()
}
