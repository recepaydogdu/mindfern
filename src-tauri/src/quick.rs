//! Hızlı not penceresi: başka uygulamadayken de açılan küçük yazı kutusu.

use std::sync::Mutex;
use tauri::{
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const LABEL: &str = "quick";
const WIDTH: f64 = 580.0;
const HEIGHT: f64 = 212.0;

/// Pencere açılmadan önce öndeki uygulama; kapanınca ona dönülür.
#[derive(Default)]
pub struct Before(Mutex<Option<i32>>);

/// Her yerden çalışan tuşu değiştirir; `None` kaldırır. Yazılışı: `cmd+alt+KeyN`.
#[tauri::command]
pub fn quick_key(app: AppHandle, shortcut: Option<String>) -> Result<(), String> {
    let keys = app.global_shortcut();
    keys.unregister_all().map_err(|e| e.to_string())?;
    let Some(shortcut) = shortcut else {
        return Ok(());
    };
    keys.on_shortcut(system_keys(&shortcut).as_str(), |app, _, event| {
        if event.state == ShortcutState::Pressed {
            let _ = switch(app);
        }
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn quick_toggle(app: AppHandle) -> Result<(), String> {
    switch(&app).map_err(|e| e.to_string())
}

/// Arayüz komut tuşuna `cmd`, öbürüne `ctrl` der; Windows'ta bunlar Ctrl ve Windows tuşudur.
fn system_keys(shortcut: &str) -> String {
    if !cfg!(windows) {
        return shortcut.into();
    }
    let name = |part| match part {
        "cmd" => "ctrl",
        "ctrl" => "super",
        other => other,
    };
    shortcut.split('+').map(name).collect::<Vec<_>>().join("+")
}

#[cfg(not(windows))]
pub fn switch(app: &AppHandle) -> tauri::Result<()> {
    toggle(app)
}
/// Windows'ta pencere, olayların işlendiği iş parçacığından kurulursa ikisi birbirini bekler.
#[cfg(windows)]
pub fn switch(app: &AppHandle) -> tauri::Result<()> {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(error) = toggle(&app) {
            eprintln!("Hızlı not açılamadı: {error}");
        }
    });
    Ok(())
}

#[tauri::command]
pub fn quick_hide(app: AppHandle) {
    hide(&app);
}

pub fn on_window(window: &Window, event: &WindowEvent) {
    match event {
        // Başka yere tıklanınca da kapanır; yazılan taslak durur.
        WindowEvent::Focused(false) => {
            let _ = window.hide();
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(window.app_handle());
        }
        _ => {}
    }
}

fn toggle(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.is_visible()? {
            hide(app);
            return Ok(());
        }
        remember(app);
        return show(app, &window);
    }
    // Pencere kurulurken Mindfern öne geçer; önceki uygulama ondan önce sorulur.
    remember(app);
    let window = build(app)?;
    show(app, &window)
}

fn remember(app: &AppHandle) {
    *app.state::<Before>().0.lock().unwrap() = front_app();
}

fn build(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Mindfern")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .visible(false);
    #[cfg(target_os = "macos")]
    let window = window
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    #[cfg(windows)]
    let window = window.decorations(false).browser_accelerator_keys(false);
    let window = window.build()?;
    #[cfg(target_os = "macos")]
    hide_lights(&window);
    Ok(window)
}

fn show(app: &AppHandle, window: &WebviewWindow) -> tauri::Result<()> {
    // İmlecin olduğu ekranın üst ortası.
    let cursor = app.cursor_position()?;
    if let Some(screen) = app.monitor_from_point(cursor.x, cursor.y)? {
        let scale = screen.scale_factor();
        let (at, size) = (screen.position(), screen.size());
        let x = at.x as f64 + (size.width as f64 - WIDTH * scale) / 2.0;
        let y = at.y as f64 + size.height as f64 * 0.17;
        window.set_position(tauri::PhysicalPosition::new(x, y))?;
    }
    window.show()?;
    window.set_focus()
}

/// Ana pencereye geçilirken: gizlenir ama önceki uygulamaya dönülmez.
pub fn leave(app: &AppHandle) {
    app.state::<Before>().0.lock().unwrap().take();
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.hide();
    }
}

fn hide(app: &AppHandle) {
    let Some(window) = app.get_webview_window(LABEL) else {
        return;
    };
    let _ = window.hide();
    if let Some(before) = app.state::<Before>().0.lock().unwrap().take() {
        return_to(before);
    }
}

/// Öndeki uygulama; Mindfern'in kendisiyse `None`.
#[cfg(target_os = "macos")]
fn front_app() -> Option<i32> {
    let front = objc2_app_kit::NSWorkspace::sharedWorkspace().frontmostApplication()?;
    let id = front.processIdentifier();
    (id != std::process::id() as i32).then_some(id)
}

#[cfg(target_os = "macos")]
fn return_to(id: i32) {
    use objc2_app_kit::{NSApplication, NSApplicationActivationOptions, NSRunningApplication};
    let Some(main) = objc2_foundation::MainThreadMarker::new() else {
        return;
    };
    if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(id) {
        // Öne geçme hakkı devredilmezse sistem isteği duymazdan gelir.
        NSApplication::sharedApplication(main).yieldActivationToApplication(&app);
        app.activateFromApplication_options(
            &NSRunningApplication::currentApplication(),
            NSApplicationActivationOptions::empty(),
        );
    }
}

/// Öndeki pencere; Mindfern'inse `None`. Pencere numaraları 32 bite sığar.
#[cfg(windows)]
fn front_app() -> Option<i32> {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    // SAFETY: yalnız sorulur; dönen numara saklanır, içine bakılmaz.
    unsafe {
        let window = GetForegroundWindow();
        let mut owner = 0;
        GetWindowThreadProcessId(window, Some(&mut owner));
        (!window.is_invalid() && owner != std::process::id()).then_some(window.0 as isize as i32)
    }
}
#[cfg(windows)]
fn return_to(id: i32) {
    use windows::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{IsWindow, SetForegroundWindow},
    };
    let window = HWND(id as isize as *mut _);
    // SAFETY: pencere kapanmış olabilir; önce sorulur, olmayan pencereye geçme isteği de zararsızdır.
    unsafe {
        if IsWindow(Some(window)).as_bool() {
            let _ = SetForegroundWindow(window);
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn front_app() -> Option<i32> {
    None
}
#[cfg(not(any(target_os = "macos", windows)))]
fn return_to(_: i32) {}

/// Küçük pencerede kapat, küçült, büyüt düğmeleri görünmez.
#[cfg(target_os = "macos")]
fn hide_lights(window: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let Ok(handle) = window.ns_window() else {
        return;
    };
    // Tauri pencerenin yaşayan NSWindow nesnesini verir; ana iş parçacığındayız.
    let window = unsafe { &*handle.cast::<NSWindow>() };
    for button in [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ] {
        if let Some(button) = window.standardWindowButton(button) {
            button.setHidden(true);
        }
    }
}
