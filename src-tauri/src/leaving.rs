//! Dock'tan ya da Mac kapanırken gelen çıkış isteği. Menüdeki "Çık" ile aynı yoldan geçer:
//! önce arayüz bekleyen kaydı ve süren sesi yazar, sonra uygulama kapanır.

use std::sync::atomic::{AtomicU32, Ordering};
use tauri::AppHandle;

/// Bekleyen isteğin numarası; istek yoksa sıfır.
static WAITING: AtomicU32 = AtomicU32::new(0);

/// Kayıt yazıldı. Bekleyen istek varsa yanıtlanır, yoksa uygulama doğrudan kapatılır.
#[tauri::command]
pub fn quit(app: AppHandle) {
    if !answer(&app, true) {
        app.exit(0);
    }
}

/// Kayıt yazılamadı; uygulama açık kalır ve arayüz uyarısını gösterir.
#[tauri::command]
pub fn quit_stay(app: AppHandle) {
    answer(&app, false);
}

fn answer(app: &AppHandle, leave: bool) -> bool {
    if WAITING.swap(0, Ordering::SeqCst) == 0 {
        return false;
    }
    #[cfg(target_os = "macos")]
    mac::reply(app, leave);
    #[cfg(not(target_os = "macos"))]
    let _ = (app, leave);
    true
}

#[cfg(not(target_os = "macos"))]
pub fn listen(_app: &AppHandle) {}

#[cfg(target_os = "macos")]
pub use mac::listen;

#[cfg(target_os = "macos")]
mod mac {
    use super::WAITING;
    use objc2::{
        ffi::class_addMethod,
        runtime::{AnyClass, AnyObject, Imp, Sel},
        sel,
    };
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use objc2_foundation::MainThreadMarker;
    use std::{
        sync::{
            atomic::{AtomicU32, Ordering},
            OnceLock,
        },
        time::Duration,
    };
    use tauri::{AppHandle, Emitter};

    /// Arayüz bu sürede yanıt vermezse Mac'in kapanması engellenmez.
    const PATIENCE: Duration = Duration::from_secs(15);

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// Pencere kitaplığının temsilcisinde bu soru yok; sonradan eklenir.
    pub fn listen(app: &AppHandle) {
        let Some(main) = MainThreadMarker::new() else {
            return;
        };
        let _ = APP.set(app.clone());
        let Some(delegate) = NSApplication::sharedApplication(main).delegate() else {
            return;
        };
        let object: &AnyObject = (*delegate).as_ref();
        let class: *const AnyClass = object.class();
        // Güvenli: imza `NSApplicationTerminateReply (id, SEL, id)`, tür yazısı da onu söyler.
        unsafe {
            let ask: unsafe extern "C-unwind" fn(
                *mut AnyObject,
                Sel,
                *mut AnyObject,
            ) -> NSApplicationTerminateReply = should_terminate;
            let ask: Imp = std::mem::transmute(ask);
            class_addMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                ask,
                c"Q@:@".as_ptr(),
            );
        }
        // Temsilcinin neleri bildiği atandığı an ezberlenir; yeniden atanınca yenisi de görülür.
        let app = NSApplication::sharedApplication(main);
        app.setDelegate(None);
        app.setDelegate(Some(&delegate));
    }

    unsafe extern "C-unwind" fn should_terminate(
        _: *mut AnyObject,
        _: Sel,
        _: *mut AnyObject,
    ) -> NSApplicationTerminateReply {
        static LAST: AtomicU32 = AtomicU32::new(0);
        let Some(app) = APP.get() else {
            return NSApplicationTerminateReply::TerminateNow;
        };
        let turn = LAST.fetch_add(1, Ordering::SeqCst) + 1;
        WAITING.store(turn, Ordering::SeqCst);
        if app.emit("menu", "quit").is_err() {
            WAITING.store(0, Ordering::SeqCst);
            return NSApplicationTerminateReply::TerminateNow;
        }
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(PATIENCE);
            let mine = WAITING.compare_exchange(turn, 0, Ordering::SeqCst, Ordering::SeqCst);
            if mine.is_ok() {
                reply(&app, true);
            }
        });
        NSApplicationTerminateReply::TerminateLater
    }

    pub fn reply(app: &AppHandle, leave: bool) {
        let _ = app.run_on_main_thread(move || {
            if let Some(main) = MainThreadMarker::new() {
                NSApplication::sharedApplication(main).replyToApplicationShouldTerminate(leave);
            }
        });
    }
}
