//! Yazdırma ve PDF: sayfanın hazırlanmış HTML'i görünmeyen bir pencerede açılıp macOS'in yazdırma işine verilir.

use crate::store::{ErrorKind, Result, StoreError};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{channel, RecvTimeoutError},
        Mutex, PoisonError,
    },
    time::Duration,
};
use tauri::{
    http::{header, Request, Response, StatusCode},
    webview::PageLoadEvent,
    AppHandle, Manager, UriSchemeContext, WebviewUrl, WebviewWindowBuilder, Wry,
};

pub const SCHEME: &str = "mindfern-paper";
const LOAD: Duration = Duration::from_secs(60);

/// Yazdırılmayı bekleyen sayfalar.
#[derive(Default)]
pub struct Papers(Mutex<HashMap<String, Vec<u8>>>);

pub fn serve(ctx: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let papers = ctx.app_handle().state::<Papers>();
    // Her pencere yalnız kendi sayfasını görür.
    let own = request.uri().path().trim_start_matches('/') == ctx.webview_label();
    let found = own
        .then(|| {
            let papers = papers.0.lock().unwrap_or_else(PoisonError::into_inner);
            papers.get(ctx.webview_label()).cloned()
        })
        .flatten();
    let status = if found.is_some() {
        StatusCode::OK
    } else {
        StatusCode::NOT_FOUND
    };
    let mut response = Response::new(found.unwrap_or_default());
    *response.status_mut() = status;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("text/html; charset=utf-8"),
    );
    response
}

/// Windows'ta uygulamanın kendi adresleri `http://ad.localhost` biçimini alır.
fn is_own(url: &tauri::Url) -> bool {
    url.scheme() == SCHEME
        || cfg!(windows)
            && url
                .host_str()
                .and_then(|host| host.strip_suffix(".localhost"))
                == Some(SCHEME)
}

fn failed(message: impl ToString) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: message.to_string(),
    }
}

/// Gövdedeki HTML'i yazdırır. `save` verilirse o dosyaya PDF yazar, verilmezse macOS'in yazdırma
/// penceresini açar. Kullanıcı vazgeçerse `false` döner.
pub fn run(app: &AppHandle, html: Vec<u8>, save: Option<PathBuf>) -> Result<bool> {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let label = format!("paper-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let papers = app.state::<Papers>();
    let waiting = || papers.0.lock().unwrap_or_else(PoisonError::into_inner);
    waiting().insert(label.clone(), html);
    let result = print(app, &label, save);
    waiting().remove(&label);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.destroy();
    }
    result
}

fn print(app: &AppHandle, label: &str, save: Option<PathBuf>) -> Result<bool> {
    let (ready, loaded) = channel();
    let address = format!("{SCHEME}://localhost/{label}")
        .parse()
        .map_err(failed)?;
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::CustomProtocol(address))
        .inner_size(794.0, 1123.0)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .on_page_load(move |_, load| {
            if load.event() == PageLoadEvent::Finished {
                let _ = ready.send(());
            }
        })
        // Hazırlanan sayfadan başka hiçbir yere gidilmez.
        .on_navigation(is_own)
        .build()
        .map_err(failed)?;
    loaded
        .recv_timeout(LOAD)
        .map_err(|_| failed("sayfa hazırlanamadı"))?;
    let (send, done) = channel();
    let parent = app.get_webview_window("main");
    let dialog = save.is_none();
    window
        .with_webview(move |webview| {
            native::start(webview, parent.as_ref(), save, move |ok| {
                let _ = send.send(ok);
            });
        })
        .map_err(failed)?;
    if dialog {
        return done.recv().map_err(failed);
    }
    match done.recv_timeout(LOAD * 2) {
        Ok(true) => Ok(true),
        Ok(false) => Err(failed("PDF yazılamadı")),
        Err(RecvTimeoutError::Timeout) => Err(failed("PDF zamanında yazılamadı")),
        Err(error) => Err(failed(error)),
    }
}

#[cfg(target_os = "macos")]
mod native {
    use objc2::{
        define_class, msg_send, rc::Retained, runtime::AnyObject, sel, AnyThread, DefinedClass,
        MainThreadMarker,
    };
    use objc2_app_kit::{
        NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob,
        NSPrintingPaginationMode, NSWindow,
    };
    use objc2_foundation::{NSCopying, NSObject, NSPoint, NSRect, NSString, NSURL};
    use std::{cell::RefCell, ffi::c_void, path::PathBuf};
    use tauri::{webview::PlatformWebview, WebviewWindow};

    /// Kâğıdın kenar boşluğu, 1/72 inç olarak.
    const MARGIN: f64 = 50.0;

    type Done = Box<dyn FnOnce(bool)>;
    define_class!(
        // SAFETY: NSObject'in alt sınıflar için özel bir koşulu yok; `Drop` tanımlanmıyor.
        #[unsafe(super(NSObject))]
        #[name = "MindfernPrintListener"]
        #[ivars = RefCell<Option<Done>>]
        struct Listener;

        impl Listener {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _operation: &NSPrintOperation, ok: bool, _context: *mut c_void) {
                if let Some(done) = self.ivars().borrow_mut().take() {
                    done(ok);
                }
                // Bu nesne hâlâ kullanımda; ancak iş bittikten sonra bırakılabilir.
                KEPT.with_borrow_mut(|kept| kept.retain(|one| one.ivars().borrow().is_some()));
            }
        }
    );
    thread_local! {
        /// Yazdırma işi dinleyicisini kendisi tutmaz.
        static KEPT: RefCell<Vec<Retained<Listener>>> = const { RefCell::new(Vec::new()) };
    }

    pub fn start(
        webview: PlatformWebview,
        parent: Option<&WebviewWindow>,
        save: Option<PathBuf>,
        done: impl FnOnce(bool) + 'static,
    ) {
        let Some(_main) = MainThreadMarker::new() else {
            return done(false);
        };
        let info: Retained<NSPrintInfo> = NSPrintInfo::sharedPrintInfo().copy();
        info.setTopMargin(MARGIN);
        info.setBottomMargin(MARGIN);
        info.setLeftMargin(MARGIN);
        info.setRightMargin(MARGIN);
        info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
        info.setHorizontallyCentered(false);
        info.setVerticallyCentered(false);
        let dialog = save.is_none();
        if let Some(path) = save {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            // SAFETY: anahtar bir dosya adresi bekler.
            unsafe {
                info.setJobDisposition(NSPrintSaveJob);
                let options = info.dictionary();
                let () = msg_send![&options, setObject: &*url, forKey: NSPrintJobSavingURL];
            }
        }
        // SAFETY: Tauri buradaki WKWebView ve NSWindow'u iş bitene kadar yaşatır; ana iş parçacığındayız.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let operation: Retained<NSPrintOperation> =
                msg_send![view, printOperationWithPrintInfo: &*info];
            operation.setShowsPrintPanel(dialog);
            operation.setShowsProgressPanel(dialog);
            // Boyutu olmayan görünüm boş kâğıt basıyor.
            if let Some(view) = operation.view() {
                view.setFrame(NSRect::new(NSPoint::ZERO, info.paperSize()));
            }
            let own = webview.ns_window().cast::<NSWindow>();
            let window = match parent.filter(|_| dialog).map(WebviewWindow::ns_window) {
                Some(Ok(window)) => window.cast::<NSWindow>(),
                _ => own,
            };
            let listener = Listener::alloc().set_ivars(RefCell::new(Some(Box::new(done))));
            let listener: Retained<Listener> = msg_send![super(listener), init];
            KEPT.with_borrow_mut(|kept| kept.push(listener.clone()));
            operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                &*window,
                Some(&listener),
                Some(sel!(printOperationDidRun:success:contextInfo:)),
                std::ptr::null_mut(),
            );
        }
    }
}

/// PDF'i sistemin web görünümü yazar. Yazdırma penceresini arayüz kendisi açar (`src/store/paper.ts`).
#[cfg(windows)]
mod native {
    use std::path::PathBuf;
    use tauri::{webview::PlatformWebview, WebviewWindow};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7},
        PrintToPdfCompletedHandler,
    };
    use windows::core::{Interface, Result, HSTRING};

    /// Kâğıt A4; ölçüler inç.
    const PAPER: (f64, f64) = (8.27, 11.69);
    const MARGIN: f64 = 50.0 / 72.0;

    pub fn start(
        webview: PlatformWebview,
        _parent: Option<&WebviewWindow>,
        save: Option<PathBuf>,
        done: impl FnOnce(bool) + 'static,
    ) {
        let Some(path) = save else {
            return done(false);
        };
        // İşin sonucu tek yerden bildirilir: başlatılamazsa burada, başladıysa bitince.
        let done = std::rc::Rc::new(std::cell::Cell::new(Some(done)));
        let later = done.clone();
        let say = move |ok| {
            if let Some(done) = later.take() {
                done(ok);
            }
        };
        if let Err(error) = write(&webview, &path, say) {
            eprintln!("PDF yazılamadı: {error}");
            if let Some(done) = done.take() {
                done(false);
            }
        }
    }

    fn write(
        webview: &PlatformWebview,
        path: &std::path::Path,
        say: impl FnOnce(bool) + 'static,
    ) -> Result<()> {
        // SAFETY: ana iş parçacığındayız; nesneleri Tauri iş bitene kadar yaşatır.
        unsafe {
            let settings = webview
                .environment()
                .cast::<ICoreWebView2Environment6>()?
                .CreatePrintSettings()?;
            settings.SetPageWidth(PAPER.0)?;
            settings.SetPageHeight(PAPER.1)?;
            settings.SetMarginTop(MARGIN)?;
            settings.SetMarginBottom(MARGIN)?;
            settings.SetMarginLeft(MARGIN)?;
            settings.SetMarginRight(MARGIN)?;
            settings.SetShouldPrintBackgrounds(true)?;
            settings.SetShouldPrintHeaderAndFooter(false)?;
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                say(result.is_ok() && ok);
                Ok(())
            }));
            webview
                .controller()
                .CoreWebView2()?
                .cast::<ICoreWebView2_7>()?
                .PrintToPdf(&HSTRING::from(path), &settings, &handler)
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod native {
    use std::path::PathBuf;
    use tauri::{webview::PlatformWebview, WebviewWindow};

    pub fn start(
        _webview: PlatformWebview,
        _parent: Option<&WebviewWindow>,
        _save: Option<PathBuf>,
        done: impl FnOnce(bool) + 'static,
    ) {
        done(false);
    }
}
