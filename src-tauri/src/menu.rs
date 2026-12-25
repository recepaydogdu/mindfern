//! Yerel menü çubuğu. Komutları, adlarını ve tuşlarını arayüz bildirir; burada yalnız çizilir.

use serde::Deserialize;
use tauri::{
    menu::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Emitter, Manager, Wry,
};

#[derive(Deserialize)]
pub struct MenuSpec {
    title: String,
    items: Vec<ItemSpec>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ItemSpec {
    Separator,
    Command {
        id: String,
        label: String,
        enabled: bool,
        shortcut: Option<Shortcut>,
    },
    /// İşini sistemin yaptığı öğe.
    Native {
        name: Native,
        label: String,
    },
}

#[derive(Deserialize)]
struct Shortcut {
    key: String,
    cmd: bool,
    ctrl: bool,
    alt: bool,
    shift: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Native {
    About,
    Hide,
    HideOthers,
    ShowAll,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Maximize,
    Fullscreen,
}

fn native(app: &AppHandle, name: &Native, label: &str) -> tauri::Result<PredefinedMenuItem<Wry>> {
    let text = Some(label);
    match name {
        Native::About => {
            let about = AboutMetadata {
                name: Some("Mindfern".into()),
                version: Some(app.package_info().version.to_string()),
                ..Default::default()
            };
            PredefinedMenuItem::about(app, text, Some(about))
        }
        Native::Hide => PredefinedMenuItem::hide(app, text),
        Native::HideOthers => PredefinedMenuItem::hide_others(app, text),
        Native::ShowAll => PredefinedMenuItem::show_all(app, text),
        Native::Cut => PredefinedMenuItem::cut(app, text),
        Native::Copy => PredefinedMenuItem::copy(app, text),
        Native::Paste => PredefinedMenuItem::paste(app, text),
        Native::SelectAll => PredefinedMenuItem::select_all(app, text),
        Native::Minimize => PredefinedMenuItem::minimize(app, text),
        Native::Maximize => PredefinedMenuItem::maximize(app, text),
        Native::Fullscreen => PredefinedMenuItem::fullscreen(app, text),
    }
}

/// Ana iş parçacığında çalışır.
/// Uygulama içi menüden kes, kopyala, yapıştır; Düzen menüsündeki komutun aynısını gönderir.
#[tauri::command]
pub fn edit_action(action: String) {
    #[cfg(target_os = "macos")]
    {
        use objc2::sel;
        let selector = match action.as_str() {
            "cut" => sel!(cut:),
            "copy" => sel!(copy:),
            "paste" => sel!(paste:),
            _ => return,
        };
        if let Some(main) = objc2_foundation::MainThreadMarker::new() {
            let app = objc2_app_kit::NSApplication::sharedApplication(main);
            unsafe { app.sendAction_to_from(selector, None, None) };
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = action;
}

#[tauri::command]
pub fn set_menu(app: AppHandle, menus: Vec<MenuSpec>) -> Result<(), String> {
    build(&app, &menus).map_err(|e| e.to_string())
}

fn build(app: &AppHandle, menus: &[MenuSpec]) -> tauri::Result<()> {
    let bar = Menu::new(app)?;
    for spec in menus {
        let submenu = Submenu::new(app, &spec.title, true)?;
        for item in &spec.items {
            let item: Box<dyn IsMenuItem<Wry>> = match item {
                ItemSpec::Separator => Box::new(PredefinedMenuItem::separator(app)?),
                ItemSpec::Native { name, label } => Box::new(native(app, name, label)?),
                ItemSpec::Command {
                    id, label, enabled, ..
                } => Box::new(MenuItem::with_id(app, id, label, *enabled, None::<&str>)?),
            };
            submenu.append(item.as_ref())?;
        }
        bar.append(&submenu)?;
    }
    app.set_menu(bar)?;
    #[cfg(target_os = "macos")]
    set_keys(menus);
    Ok(())
}

/// Tuşları olduğu gibi yazar. macOS'in kendiliğinden çevirmesi kapatılır; yoksa Türkçe
/// klavyede iki ayrı komut aynı tuşa düşebiliyor ve ayarlardaki liste menüden farklı oluyor.
#[cfg(target_os = "macos")]
fn set_keys(menus: &[MenuSpec]) {
    use objc2_app_kit::{NSApplication, NSEventModifierFlags as Flags};
    use objc2_foundation::{MainThreadMarker, NSString};

    let Some(main) = MainThreadMarker::new() else {
        return;
    };
    let Some(bar) = NSApplication::sharedApplication(main).mainMenu() else {
        return;
    };
    for (i, menu) in menus.iter().enumerate() {
        let Some(submenu) = bar.itemAtIndex(i as isize).and_then(|item| item.submenu()) else {
            continue;
        };
        for (j, item) in menu.items.iter().enumerate() {
            let ItemSpec::Command {
                shortcut: Some(shortcut),
                ..
            } = item
            else {
                continue;
            };
            let Some(item) = submenu.itemAtIndex(j as isize) else {
                continue;
            };
            let mut flags = Flags::empty();
            for (on, flag) in [
                (shortcut.cmd, Flags::Command),
                (shortcut.ctrl, Flags::Control),
                (shortcut.alt, Flags::Option),
                (shortcut.shift, Flags::Shift),
            ] {
                if on {
                    flags |= flag;
                }
            }
            item.setAllowsAutomaticKeyEquivalentLocalization(false);
            item.setAllowsAutomaticKeyEquivalentMirroring(false);
            item.setKeyEquivalent(&NSString::from_str(&shortcut.key));
            item.setKeyEquivalentModifierMask(flags);
        }
    }
}

pub fn on_event(app: &AppHandle, id: &str) {
    // Pencere gizliyken seçilen komutun sonucu görünsün.
    if !matches!(id, "quit" | "closeWindow") {
        show_window(app);
    }
    let _ = app.emit("menu", id);
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if !window.is_visible().unwrap_or(false) {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}
