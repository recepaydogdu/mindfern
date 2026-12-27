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

#[cfg(windows)]
fn choose(action: &str, folders: bool) -> Option<String> {
    use windows::{
        core::HSTRING,
        Win32::{
            System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
            UI::{
                Shell::{
                    FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_FORCESHOWHIDDEN,
                    FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
                },
                WindowsAndMessaging::GetForegroundWindow,
            },
        },
    };
    // SAFETY: ana iş parçacığındayız ve pencere kitaplığı COM'u orada açtı; yol bir kez bırakılır.
    unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let kind = if folders {
            FOS_PICKFOLDERS
        } else {
            FOS_FORCESHOWHIDDEN
        };
        dialog
            .SetOptions(dialog.GetOptions().ok()? | FOS_FORCEFILESYSTEM | kind)
            .ok()?;
        dialog.SetOkButtonLabel(&HSTRING::from(action)).ok()?;
        // Vazgeçilince hata döner.
        dialog.Show(Some(GetForegroundWindow())).ok()?;
        let path = dialog
            .GetResult()
            .ok()?
            .GetDisplayName(SIGDN_FILESYSPATH)
            .ok()?;
        let text = path.to_string().ok();
        CoTaskMemFree(Some(path.0.cast()));
        text
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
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

#[cfg(windows)]
pub fn discard(path: &Path) -> bool {
    let path = path.to_owned();
    // Kabuk kendi iş parçacığını ister; komutların çalıştığı iş parçacığının ayarı bilinmez.
    std::thread::spawn(move || bin::send(&path).is_ok() && !path.exists())
        .join()
        .unwrap_or(false)
}

/// Geri Dönüşüm Kutusu. Kutuya sığmayan ya da kutusu olmayan bir diskteki dosya, Windows'a kalsa
/// geri dönülmez biçimde silinirdi; böyle olacaksa iş durdurulur ve dosya yerinde kalır.
#[cfg(windows)]
mod bin {
    use std::path::Path;
    use windows::{
        core::{implement, Ref, Result, HRESULT, HSTRING, PCWSTR},
        Win32::{
            Foundation::E_ABORT,
            System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_APARTMENTTHREADED},
            UI::Shell::{
                FileOperation, IFileOperation, IFileOperationProgressSink,
                IFileOperationProgressSink_Impl, IShellItem, SHCreateItemFromParsingName,
                FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FOF_ALLOWUNDO, FOF_NO_UI,
                TSF_DELETE_RECYCLE_IF_POSSIBLE,
            },
        },
    };

    #[implement(IFileOperationProgressSink)]
    struct OnlyBin;

    type Item<'a> = Ref<'a, IShellItem>;
    #[allow(non_snake_case)]
    impl IFileOperationProgressSink_Impl for OnlyBin_Impl {
        fn PreDeleteItem(&self, flags: u32, _: Item) -> Result<()> {
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
                return Err(E_ABORT.into());
            }
            Ok(())
        }
        fn StartOperations(&self) -> Result<()> {
            Ok(())
        }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> {
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostRenameItem(&self, _: u32, _: Item, _: &PCWSTR, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreMoveItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostMoveItem(
            &self,
            _: u32,
            _: Item,
            _: Item,
            _: &PCWSTR,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn PreCopyItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostCopyItem(
            &self,
            _: u32,
            _: Item,
            _: Item,
            _: &PCWSTR,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn PostDeleteItem(&self, _: u32, _: Item, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostNewItem(
            &self,
            _: u32,
            _: Item,
            _: &PCWSTR,
            _: &PCWSTR,
            _: u32,
            _: HRESULT,
            _: Item,
        ) -> Result<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> Result<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> Result<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> Result<()> {
            Ok(())
        }
    }

    pub fn send(path: &Path) -> Result<()> {
        // Kabuk `/` ayracını tanımaz.
        let path = path.to_string_lossy().replace('/', "\\");
        // SAFETY: iş parçacığı yalnız bu iş için açıldı; bitince COM da onunla kapanır.
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            let work: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
            work.SetOperationFlags(
                FOF_ALLOWUNDO | FOF_NO_UI | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE,
            )?;
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
            let watch: IFileOperationProgressSink = OnlyBin.into();
            work.DeleteItem(&item, &watch)?;
            work.PerformOperations()?;
            if work.GetAnyOperationsAborted()?.as_bool() {
                return Err(E_ABORT.into());
            }
            Ok(())
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn discard(_: &Path) -> bool {
    false
}
