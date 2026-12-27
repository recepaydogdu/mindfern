//! Bilgisayar açılınca Mindfern'i başlatma. macOS'in kendi oturum açma listesi, Windows'ta
//! kullanıcının başlangıç listesi kullanılır.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Login {
    Off,
    On,
    /// Sistem Ayarları'nda kullanıcının onayını bekliyor.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Waiting,
    /// Paketlenmemiş çalışmada yok.
    Unsupported,
}

#[tauri::command]
pub async fn login_state() -> Login {
    system::state()
}

#[tauri::command]
pub async fn login_set(on: bool) -> Result<Login, String> {
    system::set(on)?;
    Ok(system::state())
}

#[tauri::command]
pub async fn login_settings() {
    system::settings();
}

#[cfg(target_os = "macos")]
mod system {
    use super::Login;
    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject},
    };
    use objc2_foundation::{NSBundle, NSError};

    #[link(name = "ServiceManagement", kind = "framework")]
    extern "C" {}

    fn class() -> Option<&'static AnyClass> {
        NSBundle::mainBundle().bundleIdentifier()?;
        AnyClass::get(c"SMAppService")
    }

    fn service() -> Option<Retained<AnyObject>> {
        // SAFETY: `+mainAppService` değer almaz ve hep bir nesne döndürür (macOS 13+).
        class().map(|class| unsafe { msg_send![class, mainAppService] })
    }

    pub fn state() -> Login {
        let Some(service) = service() else {
            return Login::Unsupported;
        };
        // SAFETY: `status` bir NSInteger'dır.
        let status: isize = unsafe { msg_send![&*service, status] };
        match status {
            1 => Login::On,
            2 => Login::Waiting,
            // Hiç kaydedilmemiş uygulama için "bulunamadı" (3) da dönebiliyor.
            _ => Login::Off,
        }
    }

    pub fn set(on: bool) -> Result<(), String> {
        let service = service().ok_or("paketlenmemiş uygulama")?;
        // SAFETY: İkisi de yalnız hata göstergesi alır ve BOOL döndürür.
        let done: Result<(), Retained<NSError>> = unsafe {
            if on {
                msg_send![&*service, registerAndReturnError: _]
            } else {
                msg_send![&*service, unregisterAndReturnError: _]
            }
        };
        done.map_err(|error| error.localizedDescription().to_string())
    }

    pub fn settings() {
        if let Some(class) = class() {
            // SAFETY: Değer almaz, bir şey döndürmez.
            let () = unsafe { msg_send![class, openSystemSettingsLoginItems] };
        }
    }
}

#[cfg(windows)]
mod system {
    use super::Login;
    use windows::{
        core::{w, HSTRING, PCWSTR},
        Win32::{
            Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, WIN32_ERROR},
            System::Registry::{
                RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ,
                RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
            },
        },
    };

    const LIST: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    /// Görev Yöneticisi'nde kapatılanlar burada durur; ilk bayt tekse kapalıdır.
    const CHOICES: PCWSTR =
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run");
    const NAME: PCWSTR = w!("Mindfern");

    fn command() -> Result<String, String> {
        let program = std::env::current_exe().map_err(|error| error.to_string())?;
        Ok(format!("\"{}\"", program.display()))
    }

    pub fn state() -> Login {
        // Kurulmadan çalışan geliştirme kopyası başlangıca eklenmez.
        if cfg!(debug_assertions) {
            return Login::Unsupported;
        }
        let mut choice = [0_u8; 64];
        let mut size = choice.len() as u32;
        // SAFETY: tamponun boyu verilir; sistem ondan çoğunu yazmaz.
        let (listed, chosen) = unsafe {
            (
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    LIST,
                    NAME,
                    RRF_RT_REG_SZ,
                    None,
                    None,
                    None,
                ),
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    CHOICES,
                    NAME,
                    RRF_RT_REG_BINARY,
                    None,
                    Some(choice.as_mut_ptr().cast()),
                    Some(&mut size),
                ),
            )
        };
        let closed = chosen == ERROR_SUCCESS && size > 0 && choice[0] % 2 == 1;
        if listed == ERROR_SUCCESS && !closed {
            Login::On
        } else {
            Login::Off
        }
    }

    fn done(error: WIN32_ERROR) -> Result<(), String> {
        if error == ERROR_SUCCESS || error == ERROR_FILE_NOT_FOUND {
            Ok(())
        } else {
            Err(error.to_hresult().message())
        }
    }

    pub fn set(on: bool) -> Result<(), String> {
        // SAFETY: yazılar sıfırla biter ve çağrı boyunca yaşar; boy, sondaki sıfırla birliktedir.
        unsafe {
            // Kullanıcı şimdi seçiyor; Görev Yöneticisi'ndeki eski seçim kalkar.
            done(RegDeleteKeyValueW(HKEY_CURRENT_USER, CHOICES, NAME))?;
            if !on {
                return done(RegDeleteKeyValueW(HKEY_CURRENT_USER, LIST, NAME));
            }
            let text = HSTRING::from(command()?);
            done(RegSetKeyValueW(
                HKEY_CURRENT_USER,
                LIST,
                NAME,
                REG_SZ.0,
                Some(text.as_ptr().cast()),
                (text.len() as u32 + 1) * 2,
            ))
        }
    }

    pub fn settings() {
        let _ = tauri_plugin_opener::open_url("ms-settings:startupapps", None::<&str>);
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::Login;

    pub fn state() -> Login {
        Login::Unsupported
    }

    pub fn set(_: bool) -> Result<(), String> {
        Err("desteklenmiyor".into())
    }

    pub fn settings() {}
}
