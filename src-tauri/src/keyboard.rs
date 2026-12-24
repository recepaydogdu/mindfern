//! Kullanıcının klavye düzeni: hangi tuş, ⌘ basılıyken hangi harfi verir.
//! Kısayollar bununla gösterilir; Türkçe klavyede `[` yerine `ğ` görünür.

use std::collections::BTreeMap;

pub type Keymap = BTreeMap<&'static str, String>;

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        static kTISPropertyUnicodeKeyLayoutData: *const c_void;
        fn TISCopyCurrentKeyboardLayoutInputSource() -> *const c_void;
        fn TISGetInputSourceProperty(source: *const c_void, key: *const c_void) -> *const c_void;
        fn LMGetKbdType() -> u8;
        fn UCKeyTranslate(
            layout: *const u8,
            key: u16,
            action: u16,
            modifiers: u32,
            keyboard: u32,
            options: u32,
            dead: *mut u32,
            max: usize,
            length: *mut usize,
            out: *mut u16,
        ) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFDataGetBytePtr(data: *const c_void) -> *const u8;
        fn CFRelease(value: *const c_void);
    }

    const DISPLAY: u16 = 3;
    const COMMAND: u32 = 1;
    const NO_DEAD_KEYS: u32 = 1;

    /// Ana iş parçacığında çağrılmalıdır.
    pub fn read(keys: &[(&'static str, u16)]) -> super::Keymap {
        let mut map = super::Keymap::new();
        // SAFETY: Kaynak, düzen verisi kullanılırken elde tutulur ve bir kez bırakılır;
        // UCKeyTranslate en çok `out` kadar yazar.
        unsafe {
            let source = TISCopyCurrentKeyboardLayoutInputSource();
            if source.is_null() {
                return map;
            }
            let data = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData);
            if !data.is_null() {
                let layout = CFDataGetBytePtr(data);
                for (name, key) in keys {
                    let (mut dead, mut length, mut out) = (0, 0, [0u16; 4]);
                    let status = UCKeyTranslate(
                        layout,
                        *key,
                        DISPLAY,
                        COMMAND,
                        u32::from(LMGetKbdType()),
                        NO_DEAD_KEYS,
                        &mut dead,
                        out.len(),
                        &mut length,
                        out.as_mut_ptr(),
                    );
                    let text = String::from_utf16_lossy(&out[..length.min(out.len())]);
                    if status == 0 && !text.trim().is_empty() && !text.contains(char::is_control) {
                        map.insert(name, text);
                    }
                }
            }
            CFRelease(source);
        }
        map
    }
}

/// Tuşun web'deki adı ve Mac'teki numarası.
#[cfg(target_os = "macos")]
#[rustfmt::skip]
const KEYS: &[(&str, u16)] = &[
    ("KeyA", 0), ("KeyS", 1), ("KeyD", 2), ("KeyF", 3), ("KeyH", 4), ("KeyG", 5), ("KeyZ", 6), ("KeyX", 7),
    ("KeyC", 8), ("KeyV", 9), ("KeyB", 11), ("KeyQ", 12), ("KeyW", 13), ("KeyE", 14), ("KeyR", 15), ("KeyY", 16),
    ("KeyT", 17), ("Digit1", 18), ("Digit2", 19), ("Digit3", 20), ("Digit4", 21), ("Digit6", 22), ("Digit5", 23),
    ("Equal", 24), ("Digit9", 25), ("Digit7", 26), ("Minus", 27), ("Digit8", 28), ("Digit0", 29),
    ("BracketRight", 30), ("KeyO", 31), ("KeyU", 32), ("BracketLeft", 33), ("KeyI", 34), ("KeyP", 35), ("KeyL", 37),
    ("KeyJ", 38), ("Quote", 39), ("KeyK", 40), ("Semicolon", 41), ("Backslash", 42), ("Comma", 43), ("Slash", 44),
    ("KeyN", 45), ("KeyM", 46), ("Period", 47), ("Backquote", 50),
];

/// Boş dönerse arayüz ABD düzenini varsayar.
#[tauri::command]
pub fn keymap() -> Keymap {
    #[cfg(target_os = "macos")]
    return mac::read(KEYS);
    #[cfg(not(target_os = "macos"))]
    Keymap::new()
}
