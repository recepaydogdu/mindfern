//! Örnek defter: uygulamanın kendisi, uydurma notlarla ve yalnız belleğinde, ayrı bir pencerede.
//!
//! Sayfası `npm run build` ile `dist/ornek` altına konan web örneğidir. Asıl arayüzden üç şeyle ayrılır: adresi başkadır
//! (depoları ortak değildir), hiçbir izni yoktur (`capabilities`) ve `only_notes` ondan gelen her komutu geri çevirir.

use std::{path::PathBuf, sync::Mutex};
use tauri::{
    http::{header, Request, Response, StatusCode},
    ipc::Invoke,
    webview::{DownloadEvent, NewWindowResponse},
    AppHandle, Manager, Runtime, UriSchemeContext, Url, WebviewUrl, WebviewWindowBuilder,
};

pub const LABEL: &str = "ornek";
pub const SCHEME: &str = "mindfern-ornek";

/// Şeritteki "Örneği kapat" bu adrese gider; pencerenin çağırabildiği bir komut yoktur.
const CLOSE: &str = "/kapat";

/// Sitedeki kuralın aynısı (`site/public/_headers`). SQLite için gereken 'wasm-unsafe-eval' yalnız bu pencerede açıktır.
const POLICY: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src blob:; connect-src 'self' blob:; frame-src 'none'; worker-src 'none'; manifest-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/// Notlara ulaşan pencereler.
pub fn has_notes(label: &str) -> bool {
    matches!(label, "main" | crate::quick::LABEL)
}

/// Uygulamanın kendi adresinden açılan her pencere bütün komutları çağırabilir; Tauri'nin izin dosyası yalnız
/// eklentilerinkini tutar. Bu yüzden komutlar burada, çağıran pencerenin adına göre süzülür.
pub fn only_notes<R: Runtime>(
    run: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        if has_notes(invoke.message.webview_ref().label()) {
            return run(invoke);
        }
        invoke.resolver.reject("bu pencere notlara ulaşamaz");
        true
    }
}

pub fn serve<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let asset = (ctx.webview_label() == LABEL)
        .then(|| file_of(request.uri().path()))
        .flatten()
        .and_then(|path| ctx.app_handle().asset_resolver().get(path));
    let answer = Response::builder()
        .header(header::CONTENT_SECURITY_POLICY, POLICY)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-store");
    match asset {
        Some(asset) => answer
            .header(header::CONTENT_TYPE, asset.mime_type)
            .body(asset.bytes),
        None => answer.status(StatusCode::NOT_FOUND).body(Vec::new()),
    }
    .expect("başlıklar sabittir")
}

/// Yalnız örneğin dosyaları verilir, asıl arayüzünkiler değil.
fn file_of(path: &str) -> Option<String> {
    let inside = path.starts_with("/ornek/") || path == "/try/";
    let clean = inside && !path.split('/').any(|part| part == "..");
    clean.then(|| match path.strip_suffix('/') {
        Some(folder) => format!("{folder}/index.html"),
        None => path.into(),
    })
}

/// Windows'ta uygulamanın kendi adresleri `http://ad.localhost` biçimini alır.
fn is_own(url: &Url) -> bool {
    url.scheme() == SCHEME
        || cfg!(windows)
            && url
                .host_str()
                .and_then(|host| host.strip_suffix(".localhost"))
                == Some(SCHEME)
}

/// Örneğin alanları: gelen sözcük (İngilizce adresteki değer de odur) ve Türkçe adresteki değer. `src/sample/area.ts` ile aynı.
const AREAS: [(&str, &str); 4] = [
    ("work", "is"),
    ("study", "egitim"),
    ("teach", "egitim-ogretmen"),
    ("personal", "kisisel"),
];

/// Açılacak adres. Gelen yazı adrese hiç girmez, yalnız yukarıdaki sabitlerden biri seçilir; tanınmayan alan için `None`.
fn address(turkish: bool, area: Option<&str>) -> Option<String> {
    let (folder, name) = if turkish {
        ("ornek", "alan")
    } else {
        ("try", "space")
    };
    let base = format!("{SCHEME}://localhost/{folder}/?app");
    let Some(area) = area else {
        return Some(base);
    };
    let (english, own) = AREAS.iter().find(|(word, _)| *word == area)?;
    Some(format!(
        "{base}&{name}={}",
        if turkish { own } else { english }
    ))
}

/// Ayarlar'daki satır. Açıksa ikincisi kurulmaz, açık olan öne gelir; alan orada menüden değişir.
#[tauri::command(async)]
pub fn sample_open(app: AppHandle, language: String, area: Option<String>) -> Result<(), String> {
    let turkish = language == "tr";
    let address = address(turkish, area.as_deref()).ok_or("böyle bir alan yok")?;
    show(&app, turkish, &address).map_err(|error| error.to_string())
}

fn show(app: &AppHandle, turkish: bool, address: &str) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.unminimize();
        window.show()?;
        return window.set_focus();
    }
    let title = if turkish {
        "Mindfern: örnek defter"
    } else {
        "Mindfern: sample notebook"
    };
    let address = address.parse().expect("adres sabittir");
    let handle = app.clone();
    let saved = Mutex::new(PathBuf::new());
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(address))
        .title(title)
        .inner_size(1180.0, 780.0)
        // %150 büyütülmüş küçük ekranda 480 noktalık boş yer kalmaz; daha büyük alt sınır pencereyi yine taşırırdı.
        .min_inner_size(640.0, 400.0)
        .center()
        // Boyu ekrana göre düzeltilince görünür.
        .visible(false)
        // Tarayıcının bu pencereye ayırdığı yer de bellektedir.
        .incognito(true)
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            if url.scheme() == "about" || is_own(url) && url.path() != CLOSE {
                return true;
            }
            if is_own(url) {
                if let Some(window) = handle.get_webview_window(LABEL) {
                    let _ = window.close();
                }
            } else {
                let _ = crate::open_url(url.to_string());
            }
            false
        })
        .on_new_window(|url, _| {
            let _ = crate::open_url(url.to_string());
            NewWindowResponse::Deny
        })
        // Dışa aktarılan dosya İndirilenler'e iner; nereye indiği klasör açılarak gösterilir.
        .on_download(move |_, event| {
            match event {
                DownloadEvent::Requested { destination, .. } => {
                    *saved.lock().unwrap() = destination.clone();
                }
                DownloadEvent::Finished { success: true, .. } => {
                    let _ = tauri_plugin_opener::reveal_item_in_dir(&*saved.lock().unwrap());
                }
                _ => {}
            }
            true
        });
    #[cfg(windows)]
    let window = window.browser_accelerator_keys(false);
    let window = window.build()?;
    crate::fit::to_screen(&window);
    window.show()?;
    window.set_focus()
}

/// Örnekte karşılığı olmayan komutların ilk yarısı: uygulamanın kendi işleri. Örnek öndeyken de asıl pencere yapar.
const OF_THE_APP: [&str; 5] = ["quit", "updates", "quickNote", "assistant", "newVoice"];
/// Öbür yarısı: öndeki pencereye yapılan işler. Kişi örneğe bakarken arkadaki defter büyümesin, onun sayfası yazdırılmasın
/// diye hiçbir şey olmaz. İki liste birlikte `actions.ts`teki `NEEDS` ile sınanır.
const OF_THE_WINDOW: [&str; 4] = ["actualSize", "zoomIn", "zoomOut", "print"];

/// Menü çubuğu ortaktır. Örnek öndeyken seçilen komut asıl deftere değil örneğe gider; uygulamanın işleri dışında.
pub fn menu(app: &AppHandle, id: &str) -> bool {
    let Some(window) = app.get_webview_window(LABEL) else {
        return false;
    };
    if !window.is_focused().unwrap_or(false) {
        return false;
    }
    if OF_THE_APP.contains(&id) {
        // Sonucu asıl pencerede görünenler için o öne gelir; hızlı notun kendi penceresi var, çıkışta gerek yok.
        if !matches!(id, "quit" | "quickNote") {
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
        return false;
    }
    if OF_THE_WINDOW.contains(&id) {
        return true;
    }
    if id == "closeWindow" {
        let _ = window.close();
    } else if let Ok(detail) = serde_json::to_string(id) {
        let _ = window.eval(format!(
            "dispatchEvent(new CustomEvent('mindfern-menu', {{ detail: {detail} }}))"
        ));
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::{
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY},
        webview::InvokeRequest,
    };

    #[tauri::command]
    fn notes() -> &'static str {
        "gizli"
    }

    #[test]
    fn only_the_notes_windows_reach_the_commands() {
        let app = mock_builder()
            .register_uri_scheme_protocol(SCHEME, serve)
            .invoke_handler(only_notes(tauri::generate_handler![notes]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let ask = |label: &str, address: &str| {
            let window = app.get_webview_window(label).unwrap_or_else(|| {
                WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
                    .build()
                    .unwrap()
            });
            let request = InvokeRequest {
                cmd: "notes".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: address.parse().unwrap(),
                body: InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            };
            get_ipc_response(&window, request)
                .map(|body| body.deserialize::<String>().unwrap())
                .map_err(|error| error.to_string())
        };
        let home = if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        };
        let sample = if cfg!(windows) {
            "http://mindfern-ornek.localhost/ornek/"
        } else {
            "mindfern-ornek://localhost/ornek/"
        };
        assert_eq!(ask("main", home).unwrap(), "gizli");
        assert_eq!(ask("quick", home).unwrap(), "gizli");
        // Adresi ne olursa olsun; Tauri'nin kendisi bu adresi yerli sayar, engel bizimkidir.
        for (label, address) in [(LABEL, sample), (LABEL, home), ("paper-0", home)] {
            let refused = ask(label, address).unwrap_err();
            assert!(refused.contains("ulaşamaz"), "{label}: {refused}");
        }
    }

    #[test]
    fn the_window_has_no_permissions() {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities");
        for file in std::fs::read_dir(folder).unwrap() {
            let text = std::fs::read_to_string(file.unwrap().path()).unwrap();
            let rules: serde_json::Value = serde_json::from_str(&text).unwrap();
            assert_eq!(rules["windows"], serde_json::json!(["main", "quick"]));
            assert!(rules.get("webviews").is_none() && rules.get("remote").is_none());
        }
    }

    #[test]
    fn only_the_four_areas_open_and_the_text_never_enters_the_address() {
        let start = "mindfern-ornek://localhost";
        assert_eq!(address(true, None).unwrap(), format!("{start}/ornek/?app"));
        assert_eq!(address(false, None).unwrap(), format!("{start}/try/?app"));
        for (area, turkish) in AREAS {
            assert_eq!(
                address(true, Some(area)).unwrap(),
                format!("{start}/ornek/?app&alan={turkish}")
            );
            assert_eq!(
                address(false, Some(area)).unwrap(),
                format!("{start}/try/?app&space={area}")
            );
        }
        for other in [
            "",
            "Work",
            "is",
            "egitim-ogretmen",
            "work ",
            "work&x=1",
            "../",
            "https://example.com",
            "personal#a",
        ] {
            assert_eq!(address(true, Some(other)), None, "{other}");
            assert_eq!(address(false, Some(other)), None, "{other}");
        }
    }

    #[test]
    fn serves_only_its_own_files() {
        assert_eq!(file_of("/ornek/").unwrap(), "/ornek/index.html");
        assert_eq!(file_of("/try/").unwrap(), "/try/index.html");
        assert_eq!(file_of("/ornek/assets/a.js").unwrap(), "/ornek/assets/a.js");
        for other in [
            "/",
            "/index.html",
            "/assets/index.js",
            "/ornek/../index.html",
            "/ornek",
        ] {
            assert!(file_of(other).is_none(), "{other}");
        }
    }

    #[test]
    fn follows_the_same_rule_as_the_site() {
        let rules = include_str!("../../site/public/_headers");
        assert_eq!(rules.matches(POLICY).count(), 2);
        let main = include_str!("../tauri.conf.json");
        assert!(!main.contains("wasm-unsafe-eval"));
    }
}
