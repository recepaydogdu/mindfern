//! Kullanıcının kendi API anahtarları. Yalnız macOS Anahtar Zinciri'nde ya da Windows Kimlik Bilgileri'nde durur; arayüze,
//! nota, yedeğe ve günlüğe yazılmaz. Arayüz yalnız anahtarın olup olmadığını öğrenir.

use crate::place::other;
use crate::store::Result;

/// Denemeler, asıl anahtarların durduğu yere dokunmaz.
#[cfg(any(target_os = "macos", windows))]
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

/// Windows bir kayda en çok 2560 bayt alır; uzun değer (hesap belirteci gibi) parçalara bölünür.
#[cfg(windows)]
mod chain {
    use super::*;
    use windows::{
        core::{HRESULT, HSTRING, PWSTR},
        Win32::{
            Foundation::ERROR_NOT_FOUND,
            Security::Credentials::{
                CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW,
                CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
            },
        },
    };

    /// Baştaki bayt kaç parça olduğunu söyler.
    const PART: usize = CRED_MAX_CREDENTIAL_BLOB_SIZE as usize - 1;

    fn target(name: &str, part: usize) -> HSTRING {
        let base = format!("{}/{name}", service());
        HSTRING::from(if part == 0 {
            base
        } else {
            format!("{base}#{part}")
        })
    }
    fn missing(error: &windows::core::Error) -> bool {
        error.code() == HRESULT::from(ERROR_NOT_FOUND)
    }

    fn get(name: &str, part: usize) -> Result<Option<Vec<u8>>> {
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: sistemin verdiği kayıt okunup kopyalanır ve bir kez bırakılır.
        unsafe {
            match CredReadW(&target(name, part), CRED_TYPE_GENERIC, None, &mut found) {
                Err(error) if missing(&error) => return Ok(None),
                Err(error) => return Err(other(error)),
                Ok(()) => {}
            }
            let one = &*found;
            let bytes = if one.CredentialBlobSize == 0 || one.CredentialBlob.is_null() {
                vec![]
            } else {
                std::slice::from_raw_parts(one.CredentialBlob, one.CredentialBlobSize as usize)
                    .to_vec()
            };
            CredFree(found.cast());
            Ok(Some(bytes))
        }
    }
    fn put(name: &str, part: usize, mut bytes: Vec<u8>) -> Result<()> {
        let mut place: Vec<u16> = target(name, part).iter().copied().chain([0]).collect();
        let mut user: Vec<u16> = "Mindfern".encode_utf16().chain([0]).collect();
        let one = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(place.as_mut_ptr()),
            UserName: PWSTR(user.as_mut_ptr()),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: gösterilen yazılar ve baytlar çağrı bitene dek yaşar.
        unsafe { CredWriteW(&one, 0) }.map_err(other)
    }
    fn drop_part(name: &str, part: usize) -> Result<()> {
        // SAFETY: yazı çağrı boyunca yaşar.
        match unsafe { CredDeleteW(&target(name, part), CRED_TYPE_GENERIC, None) } {
            Err(error) if !missing(&error) => Err(other(error)),
            _ => Ok(()),
        }
    }

    pub fn read(name: &str) -> Result<Option<String>> {
        let Some(first) = get(name, 0)? else {
            return Ok(None);
        };
        let Some((count, first)) = first.split_first() else {
            return Ok(None);
        };
        let mut all = first.to_vec();
        for part in 1..usize::from(*count) {
            match get(name, part)? {
                Some(more) => all.extend(more),
                // Yarım kalmış yazma; eksik anahtar kullanılmaz.
                None => return Ok(None),
            }
        }
        Ok(String::from_utf8(all).ok())
    }
    pub fn write(name: &str, key: &str) -> Result<()> {
        let parts: Vec<&[u8]> = key.as_bytes().chunks(PART).collect();
        let count = u8::try_from(parts.len().max(1)).map_err(|_| other("değer çok uzun"))?;
        remove(name)?;
        // Kaç parça olduğunu söyleyen kayıt en son yazılır.
        for (at, part) in parts.iter().enumerate().skip(1) {
            put(name, at, part.to_vec())?;
        }
        let mut first = vec![count];
        first.extend(parts.first().copied().unwrap_or_default());
        put(name, 0, first)
    }
    pub fn remove(name: &str) -> Result<()> {
        let count = get(name, 0)?
            .and_then(|first| first.first().copied())
            .unwrap_or(1);
        for part in (0..usize::from(count)).rev() {
            drop_part(name, part)?;
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn long_values_come_back_whole() {
            let name = format!("deneme:{}", std::process::id());
            for key in ["kısa", "", &"uzun değer ".repeat(900)] {
                super::write(&name, key).unwrap();
                assert_eq!(super::read(&name).unwrap().as_deref(), Some(key));
            }
            super::remove(&name).unwrap();
            assert_eq!(super::read(&name).unwrap(), None);
            assert_eq!(super::get(&name, 1).unwrap(), None);
            super::remove(&name).unwrap();
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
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
