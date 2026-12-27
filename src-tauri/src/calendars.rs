//! Abone olunan takvimler. Yalnız okunur; hiçbir şey geri gönderilmez.
//!
//! Google ve Outlook'un verdiği adres, bilen herkesin takvimi okuyabildiği gizli bir adrestir.
//! Bu yüzden notların, yedeklerin ve dışa aktarmanın dışında, ayrı bir dosyada durur.

use crate::{
    commands::Data,
    images::web_address,
    store::{ErrorKind, Result, StoreError},
};
use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager};

const MOST: u64 = 20 * 1024 * 1024;

#[derive(Serialize)]
pub struct Feed {
    text: String,
    /// Son başarılı indirme.
    fetched_at: u128,
}

fn other(error: impl ToString) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    }
}

/// Kimlik dosya adında kullanılır; başka yere çıkamaz.
fn place(dir: &Path, id: &str) -> Result<PathBuf> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Err(StoreError::invalid("takvim kimliği geçersiz"));
    }
    Ok(dir.join("calendars").join(id))
}

/// Yarım kalan yazma eskisini bozmaz; dosyayı yalnız bu kullanıcı okur.
fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    fs::create_dir_all(path.parent().unwrap_or(path))?;
    let new = path.with_extension("yeni");
    let mut options = fs::File::options();
    options.create(true).write(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&new)?.write_all(bytes)?;
    fs::rename(new, path)?;
    Ok(())
}

fn read(path: &Path) -> Result<Feed> {
    let file = path.with_extension("ics");
    let fetched_at = fs::metadata(&file)?
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |time| time.as_millis());
    Ok(Feed {
        text: String::from_utf8_lossy(&fs::read(file)?).into_owned(),
        fetched_at,
    })
}

/// `webcal://`, takvim uygulamalarının https için kullandığı addır.
fn address(url: &str) -> String {
    let url = url.trim();
    match url.split_once("://") {
        Some((scheme, rest))
            if scheme.eq_ignore_ascii_case("webcal") || scheme.eq_ignore_ascii_case("webcals") =>
        {
            format!("https://{rest}")
        }
        _ => url.to_owned(),
    }
}

fn download(url: &str) -> Result<Vec<u8>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(45)))
        .build()
        .into();
    let bytes = agent
        .get(web_address(url)?)
        .header("accept", "text/calendar, */*;q=0.1")
        .call()
        .and_then(|mut answer| answer.body_mut().with_config().limit(MOST).read_to_vec())
        .map_err(|error| match error {
            ureq::Error::BodyExceedsLimit(_) => StoreError::invalid("takvim çok büyük"),
            ureq::Error::StatusCode(code @ 400..=499) => {
                StoreError::invalid(format!("adres kabul edilmedi ({code})"))
            }
            // Ayrıntıda gizli adres geçebilir; yalnız türü söylenir.
            _ => other("takvime ulaşılamadı"),
        })?;
    let start = String::from_utf8_lossy(&bytes[..bytes.len().min(400)]).to_uppercase();
    if !start
        .trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with("BEGIN:VCALENDAR")
    {
        return Err(StoreError::invalid("adres bir takvim vermiyor"));
    }
    Ok(bytes)
}

async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Path) -> Result<T> + Send + 'static,
) -> Result<T> {
    let dir = app.state::<Data>().dir();
    spawn_blocking(move || work(&dir)).await.map_err(other)?
}

/// Takvimi indirir ve saklar. Adres ilk seferde verilir, sonra saklanandan okunur.
#[tauri::command]
pub async fn calendar_fetch(app: AppHandle, id: String, url: Option<String>) -> Result<Feed> {
    run(app, move |dir| {
        let path = place(dir, &id)?;
        let link = path.with_extension("adres");
        let url = match &url {
            Some(url) => address(url),
            None => {
                fs::read_to_string(&link).map_err(|_| StoreError::invalid("takvimin adresi yok"))?
            }
        };
        let bytes = download(&url)?;
        write(&path.with_extension("ics"), &bytes)?;
        write(&link, url.as_bytes())?;
        read(&path)
    })
    .await
}

/// Son indirilen hâli; internete çıkmaz.
#[tauri::command]
pub async fn calendar_read(
    app: AppHandle,
    id: String,
    space: Option<String>,
) -> Result<Option<Feed>> {
    let handle = app.clone();
    run(app, move |open| {
        let other = space
            .map(|space| {
                handle
                    .state::<Data>()
                    .spaces(|root, all| all.dir(root, &space))
            })
            .transpose()?;
        let dir = other.as_deref().unwrap_or(open);
        let path = place(dir, &id)?;
        if !path.with_extension("ics").exists() {
            return Ok(None);
        }
        read(&path).map(Some)
    })
    .await
}

/// Takvimin adresini ve indirilen kopyasını siler.
#[tauri::command]
pub async fn calendar_forget(app: AppHandle, id: String) -> Result<()> {
    run(app, move |dir| {
        let path = place(dir, &id)?;
        for part in ["ics", "adres"] {
            match fs::remove_file(path.with_extension(part)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into())
                }
                _ => {}
            }
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webcal_is_https() {
        assert_eq!(address(" webcal://a.test/x.ics "), "https://a.test/x.ics");
        assert_eq!(address("https://a.test/x.ics"), "https://a.test/x.ics");
    }

    #[test]
    fn ids_stay_inside() {
        assert!(place(Path::new("/x"), "../a").is_err());
        assert!(place(Path::new("/x"), "").is_err());
        assert!(place(Path::new("/x"), "a1-b2").is_ok());
    }

    fn serve(answer: &'static str) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/gizli.ics", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            use std::io::Read;
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 2048]);
            let _ = stream.write_all(answer.as_bytes());
        });
        url
    }

    #[test]
    fn only_calendars_are_kept() {
        let good = "HTTP/1.1 200 OK\r\ncontent-length: 30\r\n\r\nBEGIN:VCALENDAR\r\nEND:VCALENDAR";
        assert_eq!(download(&serve(good)).unwrap().len(), 30);
        let page = "HTTP/1.1 200 OK\r\ncontent-length: 15\r\n\r\n<html>oops</html";
        assert!(matches!(
            download(&serve(page)).unwrap_err().kind,
            ErrorKind::Invalid
        ));
        let gone = "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n";
        assert!(matches!(
            download(&serve(gone)).unwrap_err().kind,
            ErrorKind::Invalid
        ));
        let closed = download("http://127.0.0.1:1/gizli.ics").unwrap_err();
        assert!(matches!(closed.kind, ErrorKind::Other));
        assert!(!closed.message.contains("gizli"));
    }

    // Windows'ta dosya, yalnız kullanıcıya açık olan klasörünün izinlerini alır.
    #[cfg(unix)]
    #[test]
    fn files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = place(dir.path(), "a1").unwrap().with_extension("adres");
        write(&path, b"x").unwrap();
        assert_eq!(
            fs::metadata(path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
