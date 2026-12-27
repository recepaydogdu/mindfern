//! Yeni sürüm: GitHub'daki yayın sayfasından sorulur, istenince indirilir, ayrıca onaylanınca kurulur.
//! İmzası tutmayan ya da başka sürüm için imzalanmış dosya kurulmaz.

use serde::{Serialize, Serializer};
use serde_json::Value;
#[cfg(not(windows))]
use std::process::Command;
use std::{path::Path, sync::Mutex, time::Duration};
#[cfg(windows)]
use tauri::Manager;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// Yanıt vermeyen bağlantı bu kadar beklenir; süren indirmenin toplam süresine sınır konmaz.
const PATIENCE: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Problem {
    /// İnternete ya da sunucuya ulaşılamadı.
    Offline,
    /// Yayımlanmış sürüm bilgisi yok.
    Missing,
    /// Uygulama yazılamayan bir yerden açılmış.
    Place,
    /// Dosya bozuk ya da imzası tutmuyor.
    Unsafe,
    Other,
}

impl Serialize for Problem {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(match self {
            Problem::Offline => "offline",
            Problem::Missing => "missing",
            Problem::Place => "place",
            Problem::Unsafe => "unsafe",
            Problem::Other => "other",
        })
    }
}

impl From<Error> for Problem {
    fn from(error: Error) -> Self {
        eprintln!("Güncelleme: {error}");
        match error {
            Error::Reqwest(_) | Error::Network(_) => Problem::Offline,
            Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
                Problem::Missing
            }
            Error::TempDirNotOnSameMountPoint => Problem::Place,
            Error::Io(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::ReadOnlyFilesystem
                ) =>
            {
                Problem::Place
            }
            Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => Problem::Unsafe,
            error if error.to_string().contains("signed") => Problem::Unsafe,
            _ => Problem::Other,
        }
    }
}

#[derive(Serialize)]
pub struct Fresh {
    version: String,
    /// Yayındaki "changes" alanı: dile göre yenilik satırları. Arayüz biçimini denetler.
    changes: Value,
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<Option<Fresh>, Problem> {
    let builder = app
        .updater_builder()
        .configure_client(|client| client.connect_timeout(PATIENCE).read_timeout(PATIENCE));
    // Denemelerde bu bilgisayardaki sahte bir yayın sorulur.
    #[cfg(debug_assertions)]
    let builder = match (
        std::env::var("MINDFERN_UPDATES"),
        std::env::var("MINDFERN_UPDATES_KEY"),
    ) {
        (Ok(address), Ok(key)) => builder
            .pubkey(key)
            .endpoints(vec![address.parse().map_err(Error::from)?])?,
        _ => builder,
    };
    // Windows'ta kurulum programı başlayınca Mindfern çıkış olayı beklenmeden kapanır; arka süreçler,
    // dosyaları tutmasınlar diye kurulumdan hemen önce kapatılır.
    #[cfg(windows)]
    let builder = {
        let app = app.clone();
        builder.on_before_exit(move || crate::finish(&app))
    };
    let found = builder.build()?.check().await?;
    let fresh = found.as_ref().map(|update| Fresh {
        version: update.version.clone(),
        changes: update.raw_json.get("changes").cloned().unwrap_or_default(),
    });
    *updates.found.lock().unwrap() = found;
    Ok(fresh)
}

/// İndirir ve imzasını denetler; uygulamaya henüz dokunmaz.
#[tauri::command]
pub async fn update_load(
    updates: State<'_, Updates>,
    progress: Channel<u8>,
) -> Result<(), Problem> {
    let here = std::env::current_exe().map_err(Error::from)?;
    if !is_settled(&here) {
        return Err(Problem::Place);
    }
    let update = updates.found.lock().unwrap().clone();
    let update = update.ok_or(Problem::Missing)?;
    let (mut done, mut told) = (0_u64, 0);
    let bytes = update
        .download(
            |size, whole| {
                done += size as u64;
                let percent = whole.map_or(0, |whole| (done * 100 / whole.max(1)).min(100) as u8);
                if percent != told {
                    told = percent;
                    let _ = progress.send(percent);
                }
            },
            || {},
        )
        .await?;
    *updates.ready.lock().unwrap() = Some((update, bytes));
    Ok(())
}

/// Uygulamayı yenisiyle değiştirir, kapanır ve yenisini açar. Notlara dokunmaz.
#[tauri::command]
pub async fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<(), Problem> {
    let ready = updates.ready.lock().unwrap().take();
    let (update, bytes) = ready.ok_or(Problem::Missing)?;
    // Kilit açık kalırken beklenmez; kurulum olmazsa indirilen yeniden denenebilsin.
    let done = tauri::async_runtime::spawn_blocking(move || {
        let done = update.install(&bytes);
        (done, update, bytes)
    })
    .await
    .map_err(|_| Problem::Other)?;
    if let (Err(error), update, bytes) = done {
        *updates.ready.lock().unwrap() = Some((update, bytes));
        // Kurulum başlamadıysa Mindfern açık kalır; kapatılanlar istenince yeniden açılabilsin.
        #[cfg(windows)]
        app.state::<crate::meaning::Meaning>().resume();
        return Err(error.into());
    }
    // Windows'ta buraya gelinmez: kurulum programı Mindfern'i kapatır, bitince kendisi açar.
    #[cfg(not(windows))]
    reopen();
    app.exit(0);
    Ok(())
}

/// Diskteki kurulum penceresinden ya da macOS'in geçici, salt okunur kopyasından açılmamış mı?
/// Windows'ta böyle bir yer yoktur; kurulum programı her zaman kendi yerine kurar.
fn is_settled(program: &Path) -> bool {
    cfg!(windows)
        || !program.starts_with("/Volumes")
            && !program.to_string_lossy().contains("/AppTranslocation/")
}

/// Bu süreç bitince yeni uygulama Finder'dan açılmış gibi başlar; böylece macOS izinleri ona yazılır.
#[cfg(not(windows))]
fn reopen() {
    let Some(bundle) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.ancestors().nth(3).map(Path::to_path_buf))
    else {
        return;
    };
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg("old=$1; shift; while kill -0 \"$old\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open \"$@\"")
        .arg("sh")
        .arg(std::process::id().to_string())
        .arg(bundle);
    #[cfg(debug_assertions)]
    for name in ["MINDFERN_DATA", "MINDFERN_HOME"] {
        if let Ok(value) = std::env::var(name) {
            command.arg("--env").arg(format!("{name}={value}"));
        }
    }
    if let Err(error) = command.spawn() {
        eprintln!("Yeni sürüm açılamadı: {error}");
    }
}

#[cfg(test)]
mod tests {
    #[cfg(not(windows))]
    use super::*;

    #[cfg(not(windows))]
    #[test]
    fn yalniz_yerlesmis_uygulama_guncellenir() {
        let inside = "Mindfern.app/Contents/MacOS/mindfern";
        assert!(is_settled(&Path::new("/Applications").join(inside)));
        assert!(!is_settled(&Path::new("/Volumes/Mindfern").join(inside)));
        assert!(!is_settled(
            &Path::new("/private/var/folders/x/AppTranslocation/1/d").join(inside)
        ));
    }
}
