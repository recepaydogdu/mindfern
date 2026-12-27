//! Klasör aynasının diskteki işleri. Neyin değişeceğine arayüz karar verir; burası yalnız
//! seçilen klasörün içinde okur ve yazar.

use super::{Result, StoreError};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};
use unicode_normalization::UnicodeNormalization;

/// Eşitlemenin kaydı; veri klasörüyle birlikte taşınır.
pub const STATE: &str = "mirror.json";
const MOST_FILES: usize = 20_000;
const LARGEST_NOTE: u64 = 20 * 1024 * 1024;
pub const LARGEST_FILE: u64 = 25 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq)]
pub struct Entry {
    /// Klasöre göre yeri; ayraç hep `/`.
    pub path: String,
    /// Son değişme anı, milisaniye.
    pub changed: f64,
    pub size: u64,
}

pub fn load(dir: &Path) -> Result<Option<Value>> {
    match fs::read(dir.join(STATE)) {
        // Bozulmuş kayıt yok sayılmaz; yoksa bütün dosyalar yeni sanılırdı.
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|_| StoreError::invalid("eşitleme kaydı okunamadı")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub fn save(dir: &Path, state: Option<&Value>) -> Result<()> {
    let path = dir.join(STATE);
    match state {
        Some(state) => replace(&path, state.to_string().as_bytes(), true),
        None => match fs::remove_file(path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        },
    }
}

/// Notların durduğu klasör ya da onun içi ayna olamaz.
pub fn fits(dir: &Path, folder: &Path) -> bool {
    let real = |path: &Path| fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
    let (dir, folder) = (real(dir), real(folder));
    folder.is_absolute()
        && folder.is_dir()
        && !folder.starts_with(&dir)
        && !dir.starts_with(&folder)
}

/// Dolu klasör seçilirse içinde `Mindfern` adında ayrı bir klasör kullanılır.
pub fn target(chosen: &Path) -> Result<PathBuf> {
    let full = fs::read_dir(chosen)?
        .flatten()
        .any(|entry| !entry.file_name().to_string_lossy().starts_with('.'));
    if !full {
        return Ok(chosen.to_owned());
    }
    let inside = chosen.join("Mindfern");
    fs::create_dir_all(&inside)?;
    Ok(inside)
}

/// Klasördeki Markdown dosyaları. Gizli dosyalara ve kısayolların gösterdiği yerlere bakılmaz.
pub fn list(folder: &Path) -> Result<Vec<Entry>> {
    let mut found = Vec::new();
    let mut waiting = vec![(folder.to_owned(), String::new())];
    while let Some((dir, prefix)) = waiting.pop() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') || kind.is_symlink() {
                continue;
            }
            let path = format!("{prefix}{}", name.nfc());
            if kind.is_dir() {
                waiting.push((entry.path(), format!("{path}/")));
            } else if name.to_lowercase().ends_with(".md") {
                let about = entry.metadata()?;
                let changed = about.modified()?.duration_since(UNIX_EPOCH);
                found.push(Entry {
                    path,
                    changed: changed
                        .map(|time| time.as_secs_f64() * 1000.0)
                        .unwrap_or(0.0)
                        .floor(),
                    size: about.len(),
                });
                if found.len() > MOST_FILES {
                    return Err(StoreError::invalid("klasörde çok fazla dosya var"));
                }
            }
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(found)
}

/// Klasörün içindeki yer. Dışarı çıkan ya da kısayol üzerinden giden yol kabul edilmez.
fn inside(folder: &Path, path: &str) -> Result<PathBuf> {
    let parts = Path::new(path);
    let plain = parts
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    if !folder.is_absolute() || path.is_empty() || !plain {
        return Err(StoreError::invalid("dosyanın yeri uygun değil"));
    }
    let mut full = folder.to_owned();
    for part in parts.components() {
        full.push(part);
        if fs::symlink_metadata(&full).is_ok_and(|about| about.file_type().is_symlink()) {
            return Err(StoreError::invalid("kısayolların içine yazılmaz"));
        }
    }
    Ok(full)
}

pub fn read(folder: &Path, path: &str, most: u64) -> Result<Vec<u8>> {
    let path = inside(folder, path)?;
    if fs::metadata(&path)?.len() > most {
        return Err(StoreError::invalid("dosya çok büyük"));
    }
    Ok(fs::read(path)?)
}

pub fn read_text(folder: &Path, path: &str) -> Result<String> {
    Ok(String::from_utf8_lossy(&read(folder, path, LARGEST_NOTE)?).into_owned())
}

/// Dosya yarım yazılmış hâliyle hiçbir an görünmez.
fn replace(path: &Path, bytes: &[u8], sure: bool) -> Result<()> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temp = path.with_file_name(format!(".{name}.mindfern"));
    let written = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        // Binlerce dosyanın her birini diske zorlamak dakikalar sürer; not zaten veri dosyasında.
        if sure {
            file.sync_all()?;
        }
        fs::rename(&temp, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(written?)
}

/// Yazar ve yeni hâlinin değişme anını döndürür. Klasörün kendisi yoksa yeniden yaratılmaz.
pub fn write(folder: &Path, path: &str, text: &str) -> Result<Entry> {
    let full = inside(folder, path)?;
    if !folder.is_dir() {
        return Err(StoreError::invalid("klasör bulunamadı"));
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    replace(&full, text.as_bytes(), false)?;
    let about = fs::metadata(&full)?;
    let changed = about.modified()?.duration_since(UNIX_EPOCH);
    Ok(Entry {
        path: path.to_owned(),
        changed: changed
            .map(|time| time.as_secs_f64() * 1000.0)
            .unwrap_or(0.0)
            .floor(),
        size: about.len(),
    })
}

/// Eki, orada yoksa kopyalar.
pub fn attach(folder: &Path, path: &str, from: &Path) -> Result<()> {
    let full = inside(folder, path)?;
    if full.exists() || !folder.is_dir() {
        return Ok(());
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(from, &full)?;
    crate::files::mark_outside(&full)
}

/// Dosyayı `discard` ile (Çöp Sepeti'ne) atar; boş kalan klasörleri siler.
pub fn remove(folder: &Path, path: &str, discard: &dyn Fn(&Path) -> bool) -> Result<bool> {
    let full = inside(folder, path)?;
    if !full.exists() {
        return Ok(true);
    }
    if !discard(&full) {
        return Ok(false);
    }
    let mut parent = full.parent();
    while let Some(dir) = parent.filter(|dir| *dir != folder && dir.starts_with(folder)) {
        // İçinde bir şey olan klasör silinemez; orada durulur.
        if fs::remove_dir(dir).is_err() {
            break;
        }
        parent = dir.parent();
    }
    Ok(true)
}
