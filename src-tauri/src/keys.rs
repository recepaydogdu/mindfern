//! Kullanıcının kendi API anahtarları. Yalnız macOS Anahtar Zinciri'nde durur; arayüze,
//! nota, yedeğe ve günlüğe yazılmaz. Arayüz yalnız anahtarın olup olmadığını öğrenir.

use crate::place::other;
use crate::store::Result;

/// Denemeler, asıl anahtarların durduğu yere dokunmaz.
#[cfg(target_os = "macos")]
fn service() -> &'static str {
    if cfg!(debug_assertions) && std::env::var_os("MINDFERN_DATA").is_some() {
        "app.mindfern.desktop.deneme"
    } else {
        "app.mindfern.desktop"
    }
}

#[cfg(target_os = "macos")]
mod chain {
    use super::*;
    use security_framework::passwords;

    /// Anahtar Zinciri'nde böyle bir kayıt yok.
    const NONE: i32 = -25300;

    pub fn read(name: &str) -> Result<Option<String>> {
        match passwords::get_generic_password(service(), name) {
            Ok(bytes) => Ok(String::from_utf8(bytes).ok()),
            Err(error) if error.code() == NONE => Ok(None),
            Err(error) => Err(other(error)),
        }
    }
    pub fn write(name: &str, key: &str) -> Result<()> {
        passwords::set_generic_password(service(), name, key.as_bytes()).map_err(other)
    }
    pub fn remove(name: &str) -> Result<()> {
        match passwords::delete_generic_password(service(), name) {
            Err(error) if error.code() != NONE => Err(other(error)),
            _ => Ok(()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod chain {
    use super::*;
    pub fn read(_: &str) -> Result<Option<String>> {
        Ok(None)
    }
    pub fn write(_: &str, _: &str) -> Result<()> {
        Err(other("anahtar bu sistemde saklanamıyor"))
    }
    pub fn remove(_: &str) -> Result<()> {
        Ok(())
    }
}

pub use chain::{read, remove, write};
