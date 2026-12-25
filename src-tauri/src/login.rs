//! Bilgisayar açılınca Mindfern'i başlatma. macOS'in kendi oturum açma listesi kullanılır.

use serde::Serialize;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Login {
    Off,
    On,
    /// Sistem Ayarları'nda kullanıcının onayını bekliyor.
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

#[cfg(not(target_os = "macos"))]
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
