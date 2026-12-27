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

    /// Baştaki bayt kaç parça olduğunu ve öbür parçaların hangi takımda durduğunu söyler.
    const PART: usize = CRED_MAX_CREDENTIAL_BLOB_SIZE as usize - 1;
    /// Yeni değer hep boş takıma yazılır; yazma yarım kalırsa eskisi bozulmaz.
    const OTHER: u8 = 0x80;

    fn target(name: &str, set: u8, part: usize) -> HSTRING {
        let base = format!("{}/{name}", service());
        HSTRING::from(match (part, set) {
            (0, _) => base,
            (_, 0) => format!("{base}#{part}"),
            _ => format!("{base}##{part}"),
        })
    }
    fn missing(error: &windows::core::Error) -> bool {
        error.code() == HRESULT::from(ERROR_NOT_FOUND)
    }

    fn get(name: &str, set: u8, part: usize) -> Result<Option<Vec<u8>>> {
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: sistemin verdiği kayıt okunup kopyalanır ve bir kez bırakılır.
        unsafe {
            match CredReadW(
                &target(name, set, part),
                CRED_TYPE_GENERIC,
                None,
                &mut found,
            ) {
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
    fn put(name: &str, set: u8, part: usize, mut bytes: Vec<u8>) -> Result<()> {
        let mut place: Vec<u16> = target(name, set, part).iter().copied().chain([0]).collect();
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
    fn drop_part(name: &str, set: u8, part: usize) -> Result<()> {
        // SAFETY: yazı çağrı boyunca yaşar.
        match unsafe { CredDeleteW(&target(name, set, part), CRED_TYPE_GENERIC, None) } {
            Err(error) if !missing(&error) => Err(other(error)),
            _ => Ok(()),
        }
    }

    /// Şimdiki değerin takımı ve parça sayısı.
    fn about(first: &[u8]) -> (u8, usize) {
        let mark = first.first().copied().unwrap_or(1);
        (mark & OTHER, usize::from(mark & !OTHER))
    }

    pub fn read(name: &str) -> Result<Option<String>> {
        let Some(first) = get(name, 0, 0)?.filter(|first| !first.is_empty()) else {
            return Ok(None);
        };
        let (set, count) = about(&first);
        let mut all = first[1..].to_vec();
        for part in 1..count {
            match get(name, set, part)? {
                Some(more) => all.extend(more),
                // Eksik anahtar kullanılmaz.
                None => return Ok(None),
            }
        }
        Ok(String::from_utf8(all).ok())
    }
    pub fn write(name: &str, key: &str) -> Result<()> {
        let parts: Vec<&[u8]> = key.as_bytes().chunks(PART).collect();
        let count = u8::try_from(parts.len().max(1))
            .ok()
            .filter(|count| *count < OTHER)
            .ok_or_else(|| other("değer çok uzun"))?;
        let old = get(name, 0, 0)?.map(|first| about(&first));
        let set = match old {
            Some((0, _)) => OTHER,
            _ => 0,
        };
        for (at, part) in parts.iter().enumerate().skip(1) {
            put(name, set, at, part.to_vec())?;
        }
        // İlk kayıt tek hamlede değişir: o ana dek eski değer, o andan sonra yenisi okunur.
        let mut first = vec![set | count];
        first.extend(parts.first().copied().unwrap_or_default());
        put(name, 0, 0, first)?;
        if let Some((set, count)) = old {
            for part in 1..count {
                // Artık okunmayan eski parça; silinemezse yeni değer yine geçerlidir.
                let _ = drop_part(name, set, part);
            }
        }
        Ok(())
    }
    pub fn remove(name: &str) -> Result<()> {
        let (set, count) = get(name, 0, 0)?.map_or((0, 1), |first| about(&first));
        drop_part(name, 0, 0)?;
        for part in 1..count {
            drop_part(name, set, part)?;
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn long_values_come_back_whole() {
            let name = format!("deneme:{}", std::process::id());
            for key in [
                "kısa",
                "",
                &"uzun değer ".repeat(900),
                &"başka ".repeat(900),
            ] {
                write(&name, key).unwrap();
                assert_eq!(read(&name).unwrap().as_deref(), Some(key));
            }
            remove(&name).unwrap();
            assert_eq!(read(&name).unwrap(), None);
            for set in [0, OTHER] {
                assert_eq!(get(&name, set, 1).unwrap(), None);
            }
            remove(&name).unwrap();
        }

        #[test]
        fn a_failed_write_keeps_the_old_value() {
            let name = format!("deneme-eski:{}", std::process::id());
            let old = "eski değer ".repeat(600);
            write(&name, &old).unwrap();
            assert!(write(&name, &"x".repeat(PART * 200)).is_err());
            assert_eq!(read(&name).unwrap().as_deref(), Some(old.as_str()));
            // Parçaları yazılıp ilk kaydı yazılamadan kesilen yazma.
            put(&name, OTHER, 1, b"yeni".to_vec()).unwrap();
            assert_eq!(read(&name).unwrap().as_deref(), Some(old.as_str()));
            write(&name, "yeni").unwrap();
            assert_eq!(read(&name).unwrap().as_deref(), Some("yeni"));
            drop_part(&name, OTHER, 1).unwrap();
            remove(&name).unwrap();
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
