mod commands;
pub mod store;

use commands::Data;
use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Denemelerde asıl notlardan ayrı bir klasör kullanılabilir.
            let dir = match std::env::var_os("MINDFERN_DATA").filter(|_| cfg!(debug_assertions)) {
                Some(dir) => dir.into(),
                None => app.path().app_data_dir()?,
            };
            app.manage(Data {
                dir,
                store: Mutex::new(None),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::store_open,
            commands::store_start_fresh,
            commands::store_apply,
            commands::page_content,
            commands::page_records,
        ])
        .run(tauri::generate_context!())
        .expect("Mindfern başlatılamadı");
}
