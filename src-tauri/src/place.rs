//! Notların yeri: bilgisi, klasör seçme ve taşıma.

use crate::commands::Data;
use crate::store::place::{self, Fit, Sizes};
use crate::store::{ErrorKind, Result, StoreError};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use tauri::{async_runtime::spawn_blocking, AppHandle, Emitter, Manager};

#[derive(Serialize)]
pub struct Info {
    path: String,
    /// Asıl klasörün dışında mı?
    moved: bool,
    #[serde(flatten)]
    sizes: Sizes,
}

#[derive(Serialize)]
pub struct Check {
    /// Notların duracağı klasör.
    path: String,
    fit: Fit,
}

pub fn other(error: impl std::fmt::Display) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    }
}

pub async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppHandle, &Data) -> Result<T> + Send + 'static,
) -> Result<T> {
    spawn_blocking(move || work(&app, &app.state::<Data>()))
        .await
        .map_err(other)?
}

#[tauri::command]
pub async fn place_info(app: AppHandle) -> Result<Info> {
    run(app, |_, data| {
        let dir = data.root();
        Ok(Info {
            path: dir.to_string_lossy().into_owned(),
            moved: dir != data.base,
            sizes: place::sizes(&dir)?,
        })
    })
    .await
}

/// Klasörü Finder'da gösterir.
#[tauri::command]
pub async fn place_reveal(app: AppHandle) -> Result<()> {
    run(app, |_, data| {
        tauri_plugin_opener::open_path(data.root(), None::<&str>).map_err(other)
    })
    .await
}

/// Sistemin klasör penceresi. Vazgeçilirse boş döner.
#[tauri::command]
pub async fn place_choose(app: AppHandle, action: String) -> Result<Option<String>> {
    ask(&app, action, true).await
}

/// Klasör ya da dosya seçtirir.
pub async fn ask(app: &AppHandle, action: String, folders: bool) -> Result<Option<String>> {
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = send.send(choose(&action, folders));
    })
    .map_err(other)?;
    spawn_blocking(move || receive.recv())
        .await
        .map_err(other)?
        .map_err(other)
}

#[cfg(target_os = "macos")]
fn choose(action: &str, folders: bool) -> Option<String> {
    use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
    use objc2_foundation::{MainThreadMarker, NSString};

    let panel = NSOpenPanel::openPanel(MainThreadMarker::new()?);
    panel.setCanChooseDirectories(folders);
    panel.setCanChooseFiles(!folders);
    panel.setCanCreateDirectories(folders);
    // `.cursor` gibi gizli klasörlerdeki ayar dosyaları da seçilebilsin.
    panel.setShowsHiddenFiles(!folders);
    panel.setPrompt(Some(&NSString::from_str(action)));
    if panel.runModal() != NSModalResponseOK {
        return None;
    }
    Some(panel.URLs().firstObject()?.path()?.to_string())
}

#[cfg(not(target_os = "macos"))]
fn choose(_: &str, _: bool) -> Option<String> {
    None
}

/// Seçilen klasör uygun mu? `chosen` verilmezse asıl klasöre bakılır.
#[tauri::command]
pub async fn place_check(app: AppHandle, chosen: Option<String>) -> Result<Check> {
    run(app, move |_, data| {
        let to = place::target(&data.base, chosen.as_deref().map(Path::new));
        Ok(Check {
            fit: place::fit(&data.base, &data.root(), &to),
            path: to.to_string_lossy().into_owned(),
        })
    })
    .await
}

/// Notları taşır. Eskiler Çöp Sepeti'ne gider; gidemezse `false` döner.
#[tauri::command]
pub async fn place_move(app: AppHandle, chosen: Option<String>) -> Result<bool> {
    run(app, move |app, data| {
        let to: PathBuf = place::target(&data.base, chosen.as_deref().map(Path::new));
        if !to.is_absolute() {
            return Err(StoreError::invalid("klasör adresi eksik"));
        }
        // Taşınırken hiçbir şey yazılmasın diye kilit iş bitene kadar tutulur.
        let mut store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
        let root = data.root();
        if place::fit(&data.base, &root, &to) != Fit::Good {
            return Err(StoreError::invalid("klasör uygun değil"));
        }
        let old = store.take().ok_or_else(|| other("depo açık değil"))?;
        let mut shown = 101;
        let mut progress = |done: u64, all: u64| {
            let percent = (done * 100).checked_div(all).unwrap_or(100);
            if percent != shown {
                shown = percent;
                let _ = app.emit("place-progress", percent);
            }
        };
        let (now, done) = place::relocate(&data.base, &root, old, &to, &mut progress, &discard);
        *store = now;
        if done.is_ok() {
            data.set_root(to);
        }
        done
    })
    .await
}

#[cfg(target_os = "macos")]
pub fn discard(path: &Path) -> bool {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, None)
        .is_ok()
}

#[cfg(not(target_os = "macos"))]
pub fn discard(_: &Path) -> bool {
    false
}
