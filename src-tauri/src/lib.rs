pub mod assistant;
mod calendars;
mod chance;
pub mod cloud;
mod commands;
pub mod connect;
mod fetch;
pub mod files;
mod fit;
pub mod images;
mod keyboard;
mod keys;
mod leaving;
mod links;
mod login;
mod loopback;
pub mod mcp;
pub mod meaning;
mod menu;
mod mirror;
mod notices;
mod place;
pub mod player;
pub mod plugs;
mod print;
mod quick;
mod sample;
pub mod speech;
pub mod store;

mod updates;
#[cfg(windows)]
mod win;
pub mod words;

use commands::Data;
use tauri::{Manager, RunEvent, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Windows'ta her tıklama yeni bir kopya başlatır; açık olan varsa iş ona geçer.
    #[cfg(windows)]
    if win::hand_over() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
        .manage(quick::Before::default())
        .manage(notices::Answers::default())
        .manage(print::Papers::default())
        .manage(speech::Speech::default())
        .manage(assistant::Assistant::default())
        .manage(meaning::Meaning::default())
        .manage(plugs::Plugs::default())
        .manage(mcp::Calls::default())
        .register_asynchronous_uri_scheme_protocol(files::SCHEME, files::serve)
        .register_uri_scheme_protocol(print::SCHEME, print::serve)
        .register_uri_scheme_protocol(sample::SCHEME, sample::serve)
        .setup(|app| {
            #[cfg(windows)]
            menu::tray(app.handle())?;
            notices::listen(app.handle());
            leaving::listen(app.handle());
            // Denemelerde asıl notlardan ayrı bir klasör kullanılabilir.
            let dir = match std::env::var_os("MINDFERN_DATA").filter(|_| cfg!(debug_assertions)) {
                Some(dir) => dir.into(),
                None => app.path().app_data_dir()?,
            };
            // Önceki oturumda başka uygulamada açılan dosyaların geçici kopyaları.
            if let Ok(cache) = app.path().app_cache_dir() {
                let _ = std::fs::remove_dir_all(cache.join("opened"));
            }
            mcp::listen(app.handle(), &dir);
            app.manage(cloud::account::Cloud::for_app(app.handle(), &dir));
            app.manage(Data::new(dir));
            cloud::host::start(app.handle());
            #[cfg(windows)]
            if let Some(window) = app.get_webview_window("main") {
                fit::to_screen(&window);
            }
            // Pencere ayar dosyasında gizli kurulur; istekle açılan Mindfern öne çıkmaz.
            if words::asked() != words::Job::Quiet {
                menu::show_window(app.handle());
            }
            Ok(())
        })
        .invoke_handler(sample::only_notes(tauri::generate_handler![
            commands::store_open,
            commands::store_start_fresh,
            commands::store_apply,
            commands::space_list,
            commands::space_add,
            commands::space_change,
            commands::space_open,
            commands::space_look,
            commands::space_apply,
            commands::space_delete,
            commands::space_restore,
            commands::space_erase,
            commands::page_seen,
            commands::page_records,
            commands::chat_list,
            commands::page_search,
            commands::page_held,
            commands::page_start,
            commands::page_links,
            commands::page_mentions,
            commands::page_graph,
            commands::open_tasks,
            commands::recent_notes,
            quick::quick_key,
            quick::quick_toggle,
            quick::quick_hide,
            commands::image_add,
            commands::image_fetch,
            commands::file_add,
            commands::file_exists,
            commands::file_open,
            commands::path_read,
            commands::file_save,
            commands::file_reveal,
            commands::site_read,
            commands::player_address,
            commands::store_clean,
            commands::backup_today,
            commands::backup_days,
            commands::backup_restore,
            commands::backup_upload,
            commands::export_text,
            commands::export_zip,
            commands::paper_print,
            mirror::mirror_load,
            mirror::mirror_save,
            mirror::mirror_target,
            mirror::mirror_list,
            mirror::mirror_read,
            mirror::mirror_file,
            mirror::mirror_write,
            mirror::mirror_attach,
            mirror::mirror_remove,
            mirror::mirror_reveal,
            calendars::calendar_fetch,
            calendars::calendar_read,
            calendars::calendar_forget,
            notices::notice_allowed,
            notices::notice_ask,
            notices::notice_plan,
            notices::notice_show,
            notices::notice_answers,
            notices::notice_settings,
            login::login_state,
            login::login_set,
            login::login_settings,
            place::place_info,
            place::place_choose,
            place::place_check,
            place::place_move,
            place::place_reveal,
            speech::speech_model,
            speech::speech_load,
            speech::speech_load_stop,
            speech::speech_remove,
            speech::speech_write,
            speech::speech_stop,
            speech::voice_keep,
            speech::voice_left,
            speech::voice_take,
            speech::voice_drop,
            speech::voice_settings,
            assistant::assistant_sizes,
            assistant::assistant_load,
            assistant::assistant_load_stop,
            assistant::assistant_remove,
            assistant::assistant_ask,
            assistant::assistant_stop,
            assistant::assistant_models,
            assistant::assistant_has_key,
            assistant::assistant_set_key,
            plugs::plug_connect,
            plugs::plug_call,
            plugs::plug_stop,
            plugs::plug_close,
            plugs::plug_allow,
            plugs::plug_key,
            plugs::plug_has,
            plugs::plug_sign_in,
            plugs::plug_sign_out,
            plugs::plug_forget,
            cloud::account::cloud_state,
            cloud::account::cloud_connect,
            cloud::account::cloud_stop,
            cloud::account::cloud_leave,
            cloud::account::cloud_check,
            cloud::host::cloud_spaces,
            cloud::host::cloud_preview,
            cloud::host::cloud_bind,
            cloud::host::cloud_unbind,
            cloud::host::cloud_answer,
            cloud::host::cloud_retry,
            cloud::host::cloud_fresh,
            meaning::meaning_state,
            meaning::meaning_load,
            meaning::meaning_load_stop,
            meaning::meaning_remove,
            meaning::meaning_search,
            links::connect_list,
            links::connect_add,
            links::connect_remove,
            links::connect_file,
            links::connect_snippet,
            mcp::mcp_calls,
            mcp::mcp_answer,
            mcp::mcp_publish,
            keyboard::keymap,
            menu::set_menu,
            open_url,
            window_show,
            window_fullscreen,
            window_hide,
            updates::update_check,
            updates::update_load,
            updates::update_install,
            leaving::quit,
            leaving::quit_stay,
            menu::edit_action,
            sample::sample_open,
        ]))
        .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if window.label() == quick::LABEL {
                quick::on_window(window, event);
                return;
            }
            // Yazdırma pencereleri görünmez, işleri bitince kapatılır; örnek defter kapanınca gerçekten kapanır.
            if window.label() != "main" {
                return;
            }
            // Pencere kapanınca uygulama çalışmayı sürdürür; Dock'tan geri açılır.
            if let WindowEvent::Focused(on) = event {
                window.state::<cloud::host::Sync>().front(*on);
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                hide(window);
            }
        })
        .build(tauri::generate_context!())
        .expect("Mindfern başlatılamadı")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                menu::show_window(app);
            }
            if let RunEvent::Exit = event {
                finish(app);
            }
        });
}

/// Çıkarken arkada çalışan süreçler kapatılır.
fn finish(app: &tauri::AppHandle) {
    app.state::<cloud::host::Sync>().stop();
    app.state::<speech::Speech>().finish();
    app.state::<assistant::Assistant>().finish();
    app.state::<meaning::Meaning>().finish();
    app.state::<plugs::Plugs>().finish();
    app.state::<cloud::account::Cloud>().stop();
}

fn hide(window: &tauri::Window) {
    if window.is_fullscreen().unwrap_or(false) {
        // Tam ekran pencere doğrudan gizlenirse geride boş bir masaüstü kalıyor.
        let _ = window.set_fullscreen(false);
        let window = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(900));
            let _ = window.hide();
        });
    } else {
        let _ = window.hide();
    }
}

/// Notlardaki bağlantı varsayılan tarayıcıda açılır; başka tür adres kabul edilmez.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let scheme = url.split_once(':').map(|(scheme, _)| scheme.to_lowercase());
    if !matches!(scheme.as_deref(), Some("http" | "https" | "mailto" | "tel")) {
        return Err("Bu adres türü açılamaz".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|error| error.to_string())
}

#[tauri::command]
fn window_hide(window: tauri::Window) {
    hide(&window);
}

/// Sunumun tam ekran düğmesi. Değer verilmezse yalnız şu anki hâli söyler.
#[tauri::command]
fn window_fullscreen(window: tauri::Window, on: Option<bool>) -> Result<bool, String> {
    if let Some(on) = on {
        window
            .set_fullscreen(on)
            .map_err(|error| error.to_string())?;
        return Ok(on);
    }
    window.is_fullscreen().map_err(|error| error.to_string())
}

#[tauri::command]
fn window_show(app: tauri::AppHandle) {
    quick::leave(&app);
    menu::show_window(&app);
}
