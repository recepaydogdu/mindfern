//! Notlara eklenen dosyalar: türünü bulma, ekrana verme, açma, kaydetme ve yer imi için site okuma.

use crate::{
    commands::Data,
    images,
    store::{ErrorKind, Result, StoreError},
};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::PoisonError,
    time::Duration,
};
use tauri::{
    async_runtime::spawn_blocking,
    http::{header, Request, Response, StatusCode},
    Manager, UriSchemeContext, UriSchemeResponder, Wry,
};

/// Saklanan dosyaların arayüzdeki adresi: `mindfern-file://localhost/<kimlik>`.
pub const SCHEME: &str = "mindfern-file";
pub const PLAIN: &str = "application/octet-stream";

fn extension(name: &str) -> String {
    let (_, end) = name.rsplit_once('.').unwrap_or_default();
    end.trim().to_lowercase()
}

/// Resmin türü içeriğinden, ses ve videonunki adından bulunur; kalanlar ekranda gösterilmez.
pub fn mime(name: &str, bytes: &[u8]) -> &'static str {
    if let Some(image) = images::mime(bytes) {
        return image;
    }
    match extension(name).as_str() {
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "weba" => "audio/webm",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "aif" | "aiff" => "audio/aiff",
        _ => PLAIN,
    }
}

/// `bytes=10-`, `bytes=10-20` ve `bytes=-5` biçimlerini okur; aralık dosyanın dışındaysa `None`.
pub fn range(text: &str, size: u64) -> Option<(u64, u64)> {
    let (from, to) = text.strip_prefix("bytes=")?.split_once('-')?;
    let last = size.checked_sub(1)?;
    let (from, to) = match (from.trim(), to.trim()) {
        ("", tail) => (size.saturating_sub(tail.parse().ok()?), last),
        (from, "") => (from.parse().ok()?, last),
        (from, to) => (from.parse().ok()?, to.parse::<u64>().ok()?.min(last)),
    };
    (from <= to).then_some((from, to))
}

fn read_part(path: &Path, from: u64, length: u64) -> std::io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::with_capacity(length as usize);
    file.take(length).read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn answer(path: &Path, mime: &str, wanted: Option<&str>) -> Option<Response<Vec<u8>>> {
    let size = fs::metadata(path).ok()?.len();
    let reply = Response::builder()
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::ACCEPT_RANGES, "bytes")
        // Kimlik içeriğin özetidir; aynı adresteki dosya hiç değişmez.
        .header(
            header::CACHE_CONTROL,
            "private, max-age=31536000, immutable",
        );
    // Video ve ses oynatıcı dosyayı parça parça ister; ileri sarma bununla çalışır.
    match wanted {
        None => reply.body(read_part(path, 0, size).ok()?).ok(),
        Some(text) => match range(text, size) {
            Some((from, to)) => reply
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {from}-{to}/{size}"))
                .body(read_part(path, from, to - from + 1).ok()?)
                .ok(),
            None => reply
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                .body(Vec::new())
                .ok(),
        },
    }
}

pub fn serve(ctx: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>, reply: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    if !crate::sample::has_notes(ctx.webview_label()) && !ctx.webview_label().starts_with("paper-")
    {
        let mut refused = Response::new(Vec::new());
        *refused.status_mut() = StatusCode::FORBIDDEN;
        return reply.respond(refused);
    }
    spawn_blocking(move || {
        let id = request.uri().path().trim_start_matches('/');
        let found = {
            let data = app.state::<Data>();
            let store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
            store
                .as_ref()
                .and_then(|store| store.file(id).ok().flatten())
        };
        let wanted = request
            .headers()
            .get(header::RANGE)
            .and_then(|value| value.to_str().ok());
        let shown = ["image/", "video/", "audio/"];
        // Tahta resme çevrilirken görsellerin pikselleri okunur; yalnız uygulamanın kendi sayfasına izin verilir.
        let own = request
            .headers()
            .get(header::ORIGIN)
            .filter(|origin| {
                ["tauri://localhost", "http://tauri.localhost"]
                    .iter()
                    .any(|own| origin == own)
            })
            .cloned();
        let mut response = found
            .filter(|(_, mime)| shown.iter().any(|kind| mime.starts_with(kind)))
            .and_then(|(path, mime)| answer(&path, &mime, wanted))
            .unwrap_or_else(|| {
                let mut missing = Response::new(Vec::new());
                *missing.status_mut() = StatusCode::NOT_FOUND;
                missing
            });
        if let Some(own) = own {
            response
                .headers_mut()
                .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, own);
        }
        // Aynı resim izinli ve izinsiz istenebilir; önbellek ikisini karıştırmasın.
        response
            .headers_mut()
            .insert(header::VARY, header::HeaderValue::from_static("Origin"));
        reply.respond(response);
    });
}

/// Dosya adını klasör dışına çıkamayacak ve gizli olamayacak hâle getirir.
pub fn safe_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':'))
        // Yazı yönünü çeviren görünmez işaretler uzantıyı gizleyebilir.
        .filter(|c| !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .collect();
    let clean: String = clean
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .chars()
        .take(80)
        .collect();
    let clean = if cfg!(windows) {
        plain_there(&clean)
    } else {
        clean
    };
    if clean.is_empty() {
        "dosya".into()
    } else {
        clean
    }
}

/// Windows'un kabul etmediği işaretler, sondaki nokta ve boşluk, `CON` gibi aygıt adları.
fn plain_there(name: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| !matches!(c, '<' | '>' | '"' | '|' | '?' | '*'))
        .collect();
    let clean = clean.trim_matches(|c: char| c == '.' || c.is_whitespace());
    let stem = clean.split('.').next().unwrap_or_default().trim_end();
    let stem = stem.to_uppercase();
    let numbered = ["COM", "LPT"].iter().any(|kind| {
        stem.strip_prefix(kind).is_some_and(|rest| {
            let mut rest = rest.chars();
            rest.next()
                .is_some_and(|c| matches!(c, '0'..='9' | '¹' | '²' | '³'))
                && rest.next().is_none()
        })
    });
    if numbered || ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&stem.as_str()) {
        format!("_{clean}")
    } else {
        clean.into()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn names_windows_refuses_are_changed() {
        for (name, good) in [
            ("CON", "_CON"),
            ("con.txt", "_con.txt"),
            ("NUL .md", "_NUL .md"),
            ("Lpt1.pdf", "_Lpt1.pdf"),
            ("COM¹", "_COM¹"),
            ("COM10.txt", "COM10.txt"),
            ("Konsol.txt", "Konsol.txt"),
            ("Ne? \"evet\" <b>|*.md", "Ne evet b.md"),
            ("son nokta. ", "son nokta"),
            ("???", ""),
        ] {
            assert_eq!(super::plain_there(name), good, "{name}");
        }
    }
}

/// Çift tıklayınca kod çalıştırabilen türler buradan açılmaz; yalnız kaydedilir.
pub fn can_open(name: &str) -> bool {
    const RUNS: &[&str] = &[
        "app",
        "applescript",
        "action",
        "bat",
        "bash",
        "cmd",
        "command",
        "csh",
        "desktop",
        "dmg",
        "exe",
        "fileloc",
        "inetloc",
        "jar",
        "js",
        "jnlp",
        "ksh",
        "mobileconfig",
        "mpkg",
        "msi",
        "osax",
        "pkg",
        "pl",
        "prefpane",
        "ps1",
        "py",
        "pyc",
        "rb",
        "scpt",
        "scptd",
        "sh",
        "shortcut",
        "terminal",
        "tool",
        "url",
        "vbs",
        "webloc",
        "workflow",
        "zsh",
        "",
    ];
    /// Yalnız Windows'ta çalışanlar.
    const RUNS_THERE: &[&str] = &[
        "appinstaller",
        "application",
        "appref-ms",
        "appx",
        "appxbundle",
        "chm",
        "com",
        "cpl",
        "deskthemepack",
        "diagcab",
        "gadget",
        "hlp",
        "hta",
        "img",
        "inf",
        "iso",
        "jse",
        "library-ms",
        "lnk",
        "msc",
        "mshxml",
        "msix",
        "msixbundle",
        "msp",
        "mst",
        "msu",
        "pif",
        "ps1xml",
        "ps2",
        "psc1",
        "psd1",
        "psm1",
        "pyw",
        "pyz",
        "pyzw",
        "rdp",
        "reg",
        "scf",
        "scr",
        "search-ms",
        "settingcontent-ms",
        "theme",
        "themepack",
        "vbe",
        "vhd",
        "vhdx",
        "ws",
        "wsc",
        "wsf",
        "wsh",
        "xbap",
        "xll",
    ];
    let kind = extension(name);
    let kind = kind.as_str();
    !RUNS.contains(&kind) && !(cfg!(windows) && RUNS_THERE.contains(&kind))
}

#[cfg(target_os = "macos")]
const QUARANTINE: &std::ffi::CStr = c"com.apple.quarantine";

/// Dosyayı internetten inmiş gibi işaretler; içinde program varsa macOS çalıştırmadan önce denetler.
#[cfg(target_os = "macos")]
fn quarantine(path: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes())?;
    let mark = format!("0081;{:08x};Mindfern;", crate::store::now() / 1000);
    // SAFETY: iki yazı da sıfırla biter, `mark` verilen uzunluktadır ve çağrı bitene dek yaşar.
    let done = unsafe {
        libc::setxattr(
            path.as_ptr(),
            QUARANTINE.as_ptr(),
            mark.as_ptr().cast(),
            mark.len(),
            0,
            0,
        )
    };
    if done == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
fn is_quarantined(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: yazılar sıfırla biter; boş arabellekle yalnız uzunluk sorulur.
    unsafe {
        libc::getxattr(
            path.as_ptr(),
            QUARANTINE.as_ptr(),
            std::ptr::null_mut(),
            0,
            0,
            0,
        ) >= 0
    }
}

/// Windows'un "bu dosya internetten geldi" işareti, dosyanın yanındaki gizli akıştır.
#[cfg(windows)]
fn mark_of(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(":Zone.Identifier");
    name.into()
}
#[cfg(windows)]
fn quarantine(path: &Path) -> std::io::Result<()> {
    fs::write(mark_of(path), "[ZoneTransfer]\r\nZoneId=3\r\n")
}
#[cfg(windows)]
fn is_quarantined(path: &Path) -> bool {
    fs::metadata(mark_of(path)).is_ok()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn quarantine(_: &Path) -> std::io::Result<()> {
    Ok(())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn is_quarantined(_: &Path) -> bool {
    true
}

/// Uygulamanın dışına konan eki işaretler. İşaret tutmayan bir diskte olağan dosya yine kalır,
/// kullanıcı kendi ekine ulaşabilsin; çalıştırılabilen dosya ise işaretsiz bırakılmaz.
pub fn mark_outside(path: &Path) -> Result<()> {
    let Err(error) = quarantine(path) else {
        return Ok(());
    };
    eprintln!("Karantina işareti yazılamadı: {error}");
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    if can_open(&name) {
        return Ok(());
    }
    let _ = fs::remove_file(path);
    Err(error.into())
}

/// Açılacak ekin salt okunur, işaretli kopyası. İşaret yazılamazsa kopya da kalmaz, ek açılmaz.
pub fn copy_to_open(dir: &Path, name: &str, source: &Path) -> Result<PathBuf> {
    let copy = dir.join(name);
    // Eski sürümlerin bıraktığı işaretsiz kopya yenilenir. Kullanıcının onayı işarette
    // tutulduğundan işaretli kopyaya dokunulmaz.
    if copy.is_file() && is_quarantined(&copy) {
        return Ok(copy);
    }
    fs::create_dir_all(dir)?;
    let part = dir.join(".hazirlaniyor");
    let made = (|| {
        fs::write(&part, fs::read(source)?)?;
        quarantine(&part)?;
        let mut access = fs::metadata(&part)?.permissions();
        access.set_readonly(true);
        fs::set_permissions(&part, access)?;
        fs::rename(&part, &copy)
    })();
    if made.is_err() {
        let _ = fs::remove_file(&part);
    }
    made?;
    Ok(copy)
}

/// Eki, adı doluysa sonuna sayı ekleyerek kopyalar; var olan dosyanın üstüne yazmaz.
pub fn copy_to(dir: &Path, name: &str, source: &Path) -> Result<PathBuf> {
    let path = save_to(dir, name, &fs::read(source)?)?;
    mark_outside(&path)?;
    Ok(path)
}

/// Verilen adla yazar; ad doluysa sonuna sayı ekler. Boş içerikle yalnız yer ayrılır.
pub fn save_to(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let name = safe_name(name);
    let (stem, end) = match name.rsplit_once('.') {
        Some((stem, end)) => (stem, format!(".{end}")),
        None => (name.as_str(), String::new()),
    };
    for n in 1..1000 {
        let path = dir.join(match n {
            1 => name.clone(),
            n => format!("{stem} {n}{end}"),
        });
        match File::options().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                file.write_all(bytes)?;
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Err(StoreError::invalid("bu adda çok fazla dosya var"))
}

/// Bağlı uygulamalar bilgisayardan yalnız bu türleri okutabilir.
const SHARED: [&str; 24] = [
    "md", "markdown", "txt", "zip", "enex", "docx", "xlsx", "xlsm", "pptx", "html", "htm", "csv",
    "tsv", "json", "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "heif", "bmp", "tiff",
];
const SHARED_LIMIT: u64 = 200 * 1024 * 1024;

/// Windows'ta yol harfli bir diskte mi? `\\sunucu\klasör` gibi bir yola bakmak bile oturum bilgisini o
/// sunucuya gönderir; bu yüzden dosyaya dokunmadan önce sorulur.
fn on_disk(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    !cfg!(windows)
        || matches!(path.components().next(), Some(Component::Prefix(start)) if matches!(start.kind(), Prefix::Disk(_)))
}

/// Bağlı uygulamanın verdiği yoldaki dosya. Kısayollar çözüldükten sonra ev klasöründe olmalı;
/// gizli klasörler (anahtarlar, ayarlar) ve uygulamaların verileri (Kitaplık, AppData) kapalıdır.
pub fn read_shared(home: &Path, path: &Path) -> Result<Vec<u8>> {
    let closed = || StoreError::invalid("this place is not open to connected apps");
    let path = match path.strip_prefix("~") {
        Ok(rest) => home.join(rest),
        Err(_) => path.to_path_buf(),
    };
    if !path.is_absolute() {
        return Err(StoreError::invalid("a full path is needed"));
    }
    if !on_disk(&path) {
        return Err(closed());
    }
    let real = path
        .canonicalize()
        .map_err(|_| StoreError::invalid("no such file"))?;
    let home = home.canonicalize()?;
    let inside = real.strip_prefix(&home).map_err(|_| closed())?;
    let mut parts = inside.iter().map(|part| part.to_string_lossy());
    if parts.any(|part| part.starts_with('.'))
        || inside.iter().next().is_some_and(|first| {
            first.eq_ignore_ascii_case("library")
                || cfg!(windows) && first.eq_ignore_ascii_case("appdata")
        })
    {
        return Err(closed());
    }
    let name = real.file_name().unwrap_or_default().to_string_lossy();
    if !SHARED.contains(&extension(&name).as_str()) {
        return Err(StoreError::invalid("this kind of file is not supported"));
    }
    let about = fs::metadata(&real)?;
    if !about.is_file() || about.len() > SHARED_LIMIT {
        return Err(StoreError::invalid("not a file, or larger than 200 MB"));
    }
    Ok(fs::read(real)?)
}

const PAGE_LIMIT: u64 = 1024 * 1024;

/// Yer imi için sitenin başını okur: son adresi, içerik türü ve en çok 1 MB'ı.
pub fn read_site(url: &str) -> Result<(String, String, Vec<u8>)> {
    use ureq::ResponseExt;
    let failed = |error: ureq::Error| StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    };
    let uri = images::web_address(url)?;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .user_agent("Mozilla/5.0 (compatible)")
        .build()
        .into();
    let mut answer = agent
        .get(uri)
        .header("accept", "text/html")
        .call()
        .map_err(failed)?;
    let address = answer.get_uri().to_string();
    let kind = answer
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned();
    let mut bytes = Vec::new();
    if kind.contains("html") {
        // Uzun sayfanın kalanı okunmaz; başlık ve açıklama baştadır.
        answer
            .body_mut()
            .as_reader()
            .take(PAGE_LIMIT)
            .read_to_end(&mut bytes)?;
    }
    Ok((address, kind, bytes))
}
