//! Dock'tan ya da bilgisayar kapanırken gelen çıkış isteği. Menüdeki "Çık" ile aynı yoldan geçer:
//! önce arayüz bekleyen kaydı ve süren sesi yazar, sonra uygulama kapanır.

use std::sync::atomic::{AtomicU32, Ordering};
use tauri::AppHandle;

/// Bekleyen isteğin numarası; istek yoksa sıfır.
static WAITING: AtomicU32 = AtomicU32::new(0);

/// Çıkılabilir. Bekleyen istek varsa yanıtlanır, yoksa uygulama doğrudan kapatılır. `saved`, yazılanların
/// diske indiğini söyler; inmediyse Windows'a "kaydettim" denmez, karar kapanış ekranındaki kullanıcınındır.
#[tauri::command]
pub fn quit(app: AppHandle, saved: Option<bool>) {
    let saved = saved.unwrap_or(false);
    if answer(&app, saved || !cfg!(windows)) {
        return;
    }
    #[cfg(windows)]
    if session::was_late() && !saved {
        return;
    }
    app.exit(0);
}

/// Kayıt yazılamadı; uygulama açık kalır ve arayüz uyarısını gösterir.
#[tauri::command]
pub fn quit_stay(app: AppHandle) {
    answer(&app, false);
    #[cfg(windows)]
    session::was_late();
}

fn answer(app: &AppHandle, leave: bool) -> bool {
    if WAITING.swap(0, Ordering::SeqCst) == 0 {
        return false;
    }
    #[cfg(target_os = "macos")]
    mac::reply(app, leave);
    #[cfg(windows)]
    session::reply(leave);
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = (app, leave);
    #[cfg(windows)]
    let _ = app;
    true
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn listen(_app: &AppHandle) {}

#[cfg(target_os = "macos")]
pub use mac::listen;
#[cfg(windows)]
pub use session::listen;

/// Windows kapanırken, oturum kapatılırken ya da kurulum uygulamayı kapatırken pencereye sorar.
/// Yanıt verilmeden önce yazılanlar diske iner.
#[cfg(windows)]
mod session {
    use super::WAITING;
    use std::{
        sync::{
            atomic::{AtomicBool, Ordering::SeqCst},
            OnceLock,
        },
        time::{Duration, Instant},
    };
    use tauri::{AppHandle, Emitter, Manager};
    use windows::{
        core::w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            System::{
                Shutdown::{ShutdownBlockReasonCreate, ShutdownBlockReasonDestroy},
                Threading::SetProcessShutdownParameters,
            },
            UI::{
                Shell::{DefSubclassProc, SetWindowSubclass},
                WindowsAndMessaging::{
                    DispatchMessageW, PeekMessageW, TranslateMessage, MSG, PM_REMOVE,
                    WM_ENDSESSION, WM_QUERYENDSESSION,
                },
            },
        },
    };

    /// Windows yanıt vermeyen uygulamayı beş saniyede kapatır.
    const PATIENCE: Duration = Duration::from_millis(4500);

    /// Uygulamalara ayrılan aralığın en önü. Arayüz WebView2'nin ayrı süreçlerinde çalışır; Windows
    /// önce onları kapatırsa kaydedecek kimse kalmaz.
    const FIRST: u32 = 0x3FF;

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static KEPT: AtomicBool = AtomicBool::new(false);
    /// Süresi dolan isteğin yanıtı daha gelmedi.
    static LATE: AtomicBool = AtomicBool::new(false);

    pub fn listen(app: &AppHandle) {
        let _ = APP.set(app.clone());
        // SAFETY: yalnız bu sürecin kapanış sırasını değiştirir.
        if let Err(error) = unsafe { SetProcessShutdownParameters(FIRST, 0) } {
            eprintln!("Kapanış sırası istenemedi: {error}");
        }
        if let Some(Ok(window)) = app.get_webview_window("main").map(|window| window.hwnd()) {
            // SAFETY: pencere uygulama boyunca yaşar; işlev yalnız iki iletiye bakar.
            let _ = unsafe { SetWindowSubclass(window, Some(hear), 1, 0) };
        }
    }

    pub fn reply(leave: bool) {
        KEPT.store(leave, SeqCst);
    }

    /// Gelen yanıt, süresi dolmuş bir isteğin mi? Bir kez söylenir.
    pub fn was_late() -> bool {
        LATE.swap(false, SeqCst)
    }

    unsafe extern "system" fn hear(
        window: HWND,
        message: u32,
        one: WPARAM,
        two: LPARAM,
        _: usize,
        _: usize,
    ) -> LRESULT {
        match message {
            WM_QUERYENDSESSION => {
                // SAFETY: pencere bizimdir; açıklama kapanış ekranında görünür.
                unsafe {
                    let _ =
                        ShutdownBlockReasonCreate(window, w!("Mindfern kaydediyor / is saving"));
                    let kept = save();
                    if kept {
                        let _ = ShutdownBlockReasonDestroy(window);
                    }
                    LRESULT(isize::from(kept))
                }
            }
            WM_ENDSESSION => {
                // SAFETY: yukarıdaki açıklama kaldırılır, kalanını pencere kitaplığı yapar.
                unsafe {
                    let _ = ShutdownBlockReasonDestroy(window);
                    DefSubclassProc(window, message, one, two)
                }
            }
            // SAFETY: bakmadığımız ileti olduğu gibi geçer.
            _ => unsafe { DefSubclassProc(window, message, one, two) },
        }
    }

    /// Arayüz kaydedene kadar bekler. Kayıt da bu iş parçacığından geçtiği için iletiler işlenmeyi
    /// sürdürür. Yalnız arayüz kaydettiğini söylerse `true` döner; yanıt gelmezse de kapanış durur ve
    /// Windows kullanıcıya sorar.
    unsafe fn save() -> bool {
        let Some(app) = APP.get() else { return false };
        if WAITING.swap(1, SeqCst) != 0 {
            // Zaten soruldu; iki kez beklenmez.
            return false;
        }
        KEPT.store(false, SeqCst);
        LATE.store(false, SeqCst);
        if app.emit("menu", "quit").is_err() {
            WAITING.store(0, SeqCst);
            return false;
        }
        let since = Instant::now();
        let mut message = MSG::default();
        while WAITING.load(SeqCst) != 0 && since.elapsed() < PATIENCE {
            // SAFETY: ileti yapısı bizimdir; bu, olağan ileti döngüsünün aynısıdır.
            unsafe {
                if PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                } else {
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
        if WAITING.swap(0, SeqCst) != 0 {
            LATE.store(true, SeqCst);
            return false;
        }
        KEPT.load(SeqCst)
    }
}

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
