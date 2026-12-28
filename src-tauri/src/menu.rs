//! Yerel menü çubuğu. Komutları, adlarını ve tuşlarını arayüz bildirir; burada yalnız çizilir.

use serde::Deserialize;
#[cfg(not(windows))]
use tauri::{
    menu::{AboutMetadata, IsMenuItem, Submenu},
    Wry,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    AppHandle, Emitter, Manager,
};

#[derive(Deserialize)]
#[cfg_attr(windows, allow(dead_code))]
pub struct MenuSpec {
    title: String,
    items: Vec<ItemSpec>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[cfg_attr(windows, allow(dead_code))]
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
#[cfg_attr(windows, allow(dead_code))]
struct Shortcut {
    key: String,
    cmd: bool,
    ctrl: bool,
    alt: bool,
    shift: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(windows, allow(dead_code))]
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

#[cfg(not(windows))]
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
    #[cfg(windows)]
    press(match action.as_str() {
        "cut" => 'X',
        "copy" => 'C',
        "paste" => 'V',
        _ => return,
    });
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = action;
}

/// Klavyeden Ctrl ile o harfe basılmış gibi yapar; iş, odaktaki yazının kendi yolundan geçer.
#[cfg(windows)]
fn press(letter: char) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP,
        VIRTUAL_KEY, VK_CONTROL,
    };
    let letter = VIRTUAL_KEY(letter as u16);
    let down = KEYBD_EVENT_FLAGS(0);
    let keys = [
        (VK_CONTROL, down),
        (letter, down),
        (letter, KEYEVENTF_KEYUP),
        (VK_CONTROL, KEYEVENTF_KEYUP),
    ]
    .map(|(key, flags)| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            },
        },
    });
    // SAFETY: dizi çağrı boyunca yaşar, öğenin boyu doğrudur.
    unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
}

#[tauri::command]
pub fn set_menu(app: AppHandle, menus: Vec<MenuSpec>) -> Result<(), String> {
    build(&app, &menus).map_err(|e| e.to_string())
}

/// Windows'ta menü çubuğu yoktur; komutlar uygulamanın içinde ve tuşlardadır. Adları dile göre
/// değiştiği için saatin yanındaki simgenin menüsü de buradan kurulur.
#[cfg(windows)]
fn build(app: &AppHandle, menus: &[MenuSpec]) -> tauri::Result<()> {
    let Some(tray) = app.tray_by_id(TRAY) else {
        return Ok(());
    };
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(
        app,
        OPEN,
        "Mindfern",
        true,
        None::<&str>,
    )?)?;
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let known = menus.iter().flat_map(|menu| &menu.items);
    for wanted in ["newPage", "quickNote", "today", "quit"] {
        let Some(label) = known.clone().find_map(|item| match item {
            ItemSpec::Command { id, label, .. } if id == wanted => Some(label),
            _ => None,
        }) else {
            continue;
        };
        if wanted == "quit" {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        menu.append(&MenuItem::with_id(app, wanted, label, true, None::<&str>)?)?;
    }
    tray.set_menu(Some(menu))
}

#[cfg(windows)]
const TRAY: &str = "mindfern";
#[cfg(windows)]
const OPEN: &str = "open";

/// Saatin yanındaki simge: pencere kapanınca uygulama buradan geri açılır.
#[cfg(windows)]
pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let mut tray = TrayIconBuilder::with_id(TRAY)
        .tooltip("Mindfern")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(not(windows))]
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
    #[cfg(windows)]
    match id {
        OPEN => return show_window(app),
        // Küçük pencere açılırken asıl pencere öne gelmesin.
        "quickNote" => {
            let _ = crate::quick::switch(app);
            return;
        }
        _ => {}
    }
    if crate::sample::menu(app, id) {
        return;
    }
    // Pencere gizliyken seçilen komutun sonucu görünsün.
    if !matches!(id, "quit" | "closeWindow") {
        show_window(app);
    }
    let _ = app.emit("menu", id);
}

pub fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let shown = window.is_visible().unwrap_or(false);
        if !shown {
            let _ = window.show();
        }
        // Mac'te açık pencereyi sistem öne getirir; Windows'ta küçültülmüş ya da arkada kalmış olabilir.
        if cfg!(windows) && window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        if !shown || cfg!(windows) {
            let _ = window.set_focus();
        }
    }
}
