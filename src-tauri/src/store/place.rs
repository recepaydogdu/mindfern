//! Notların durduğu klasör ve başka bir klasöre taşınması.

use super::{digest_file, spaces, write_whole, ErrorKind, Result, Store, StoreError, DB_NAME};
use rusqlite::Connection;
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};

/// Notlar başka bir klasördeyse yerini söyleyen dosya; hep asıl klasörde durur.
const POINTER: &str = "konum.txt";
const FOLDER: &str = "Mindfern";
/// Taşınan her şey. Bunların dışındaki dosyalara dokunulmaz.
const KEPT: [&str; 7] = [
    "files",
    "backups",
    "calendars",
    spaces::FOLDER,
    spaces::DELETED,
    spaces::BEFORE,
    spaces::ASIDE,
];

/// Seçilen klasörün uygunluğu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Fit {
    Good,
    /// Zaten burada.
    Same,
    /// İçi dolu.
    Used,
    /// Eşitlenen klasörde veri dosyası bozulabilir.
    Cloud,
    /// Yazılamıyor.
    Closed,
}

#[derive(Debug, Default, Serialize)]
pub struct Sizes {
    pub database: u64,
    pub files: u64,
    pub file_count: u64,
    pub backups: u64,
}

/// Notların şu anki klasörü.
pub fn find(base: &Path) -> PathBuf {
    fs::read_to_string(base.join(POINTER))
        .ok()
        .map(|text| PathBuf::from(text.trim_end_matches('\n')))
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| base.to_owned())
}

/// Seçilen klasör yerinde değilse (disk takılı olmayabilir) boş bir depo açılmasın.
pub fn check_present(base: &Path, dir: &Path) -> Result<()> {
    if dir == base || dir.join(DB_NAME).exists() || dir.join(spaces::LIST).exists() {
        return Ok(());
    }
    Err(StoreError {
        kind: ErrorKind::Missing,
        message: "not klasörü bulunamadı".into(),
    })
}

/// Yeniden asıl klasöre bakılır; öbür klasördeki notlara dokunulmaz.
pub fn forget(base: &Path) -> Result<()> {
    match fs::remove_file(base.join(POINTER)) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

/// Seçilen klasörün içinde notların duracağı klasör. `None` asıl klasördür.
pub fn target(base: &Path, chosen: Option<&Path>) -> PathBuf {
    match chosen {
        None => base.to_owned(),
        Some(path) if path.file_name().is_some_and(|name| name == FOLDER) => path.to_owned(),
        Some(path) => path.join(FOLDER),
    }
}

fn is_cloud(path: &Path) -> bool {
    path.components().any(|part| {
        let name = part.as_os_str().to_string_lossy().to_lowercase();
        [
            "mobile documents",
            "cloudstorage",
            "dropbox",
            "google drive",
            "onedrive",
            "iclouddrive",
            "icloud drive",
            "my drive",
            "drive'ım",
            "drive’ım",
        ]
        .iter()
        .any(|cloud| name.starts_with(cloud))
    })
}

pub fn fit(base: &Path, now: &Path, to: &Path) -> Fit {
    if to == now {
        return Fit::Same;
    }
    if is_cloud(to) {
        return Fit::Cloud;
    }
    // Asıl klasörde başka dosyalar durabilir; notların yeri boş olmalı.
    let taken = |path: &Path| fs::read_dir(path).is_ok_and(|mut found| found.any(|_| true));
    let used = if to == base {
        to.join(DB_NAME).exists()
            || to.join(spaces::LIST).exists()
            || KEPT.iter().any(|name| taken(&to.join(name)))
    } else {
        to.starts_with(now) || taken(to)
    };
    if used {
        return Fit::Used;
    }
    let Some(home) = to.ancestors().find(|path| path.is_dir()) else {
        return Fit::Closed;
    };
    let probe = home.join(format!(".mindfern-{}", std::process::id()));
    if fs::write(&probe, b"").is_err() {
        return Fit::Closed;
    }
    let _ = fs::remove_file(probe);
    Fit::Good
}

fn list(folder: &Path, found: &mut Vec<(PathBuf, u64)>) -> Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            list(&entry.path(), found)?;
        } else if kind.is_file() {
            found.push((entry.path(), entry.metadata()?.len()));
        }
    }
    Ok(())
}

/// Veri klasöründe Mindfern'e ait olanlar.
fn owned(dir: &Path) -> Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(DB_NAME)
            || name.starts_with("mindfern-okunamayan-")
            || name == super::mirror::STATE
            || name == spaces::LIST
            || name == spaces::SHARED
            || KEPT.contains(&name.as_str())
        {
            found.push(entry.path());
        }
    }
    Ok(found)
}

pub fn sizes(root: &Path) -> Result<Sizes> {
    let mut all = Sizes::default();
    for dir in space_dirs(root) {
        let one = space_sizes(&dir)?;
        all.database += one.database;
        all.files += one.files;
        all.file_count += one.file_count;
        all.backups += one.backups;
    }
    Ok(all)
}

/// Açık, kapalı ve silinmiş bütün alanların klasörleri.
fn space_dirs(root: &Path) -> Vec<PathBuf> {
    let mut found = vec![root.to_owned()];
    for name in [spaces::FOLDER, spaces::DELETED] {
        if let Ok(entries) = fs::read_dir(root.join(name)) {
            found.extend(entries.flatten().map(|entry| entry.path()));
        }
    }
    found
}

fn space_sizes(dir: &Path) -> Result<Sizes> {
    let measure = |name: &str| -> Result<(u64, u64)> {
        let mut found = Vec::new();
        if dir.join(name).is_dir() {
            list(&dir.join(name), &mut found)?;
        }
        Ok((found.iter().map(|(_, size)| size).sum(), found.len() as u64))
    };
    let (files, file_count) = measure("files")?;
    Ok(Sizes {
        // Son yazılanlar bir süre yandaki günlükte durur.
        database: ["", "-wal"]
            .iter()
            .map(|end| {
                fs::metadata(dir.join(format!("{DB_NAME}{end}"))).map_or(0, |data| data.len())
            })
            .sum(),
        files,
        file_count,
        backups: measure("backups")?.0,
    })
}

/// Notları kopyalar, kopyayı denetler ve ancak ondan sonra yeni yere geçer.
/// Hep açık kalan depoyu, yanında da işin sonucunu verir.
/// `from` notların şu anki klasörüdür; açık alanınki onun içinde olabilir.
/// Eski klasördekiler `discard` ile kaldırılır; kaldırılamazsa yerinde kalır ve `false` döner.
/// Bir şey ters giderse eski klasör olduğu gibi durur.
pub fn relocate(
    base: &Path,
    from: &Path,
    old: Store,
    to: &Path,
    progress: &mut dyn FnMut(u64, u64),
    discard: &dyn Fn(&Path) -> bool,
) -> (Option<Store>, Result<bool>) {
    let Ok(inside) = old.dir.strip_prefix(from).map(Path::to_owned) else {
        return (
            Some(old),
            Err(StoreError::invalid("alan başka bir klasörde")),
        );
    };
    let fresh = !to.exists();
    let closed = old
        .db
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(StoreError::from)
        .and_then(|busy| match busy {
            0 => Ok(()),
            _ => Err(StoreError {
                kind: ErrorKind::Other,
                message: "depo meşgul".into(),
            }),
        });
    if let Err(error) = closed {
        return (Some(old), Err(error));
    }
    drop(old);
    let done = (|| {
        settle_others(from)?;
        copy(from, to, progress)?;
        let store = Store::open(&to.join(&inside))?;
        if to == base {
            forget(base)?;
        } else {
            write_whole(&base.join(POINTER), to.to_string_lossy().as_bytes())?;
        }
        Ok(store)
    })();
    match done {
        Ok(store) => {
            // Biri kaldırılamasa da öbürleri denenir.
            let left = owned(from).map_or(1, |items| {
                items
                    .iter()
                    .filter(|item| !discard(item) && item.exists())
                    .count()
            });
            let gone = left == 0;
            if from != base {
                // Yalnız boşsa silinir.
                let _ = fs::remove_dir(from);
            }
            (Some(store), Ok(gone))
        }
        Err(error) => {
            // Yalnız az önce kopyalananlar kaldırılır; hedef baştan boştu.
            for item in owned(to).unwrap_or_default() {
                let _ = if item.is_dir() {
                    fs::remove_dir_all(item)
                } else {
                    fs::remove_file(item)
                };
            }
            if fresh {
                let _ = fs::remove_dir(to);
            }
            (Store::open(&from.join(&inside)).ok(), Err(error))
        }
    }
}

/// Kapalı alanların günlüğünde kalmış yazılar da asıl dosyalarına geçsin; günlükler taşınmaz.
fn settle_others(root: &Path) -> Result<()> {
    for path in space_dirs(root).iter().map(|dir| dir.join(DB_NAME)) {
        if !path.exists() {
            continue;
        }
        let busy: i64 =
            Connection::open(path)?
                .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy != 0 {
            return Err(StoreError {
                kind: ErrorKind::Other,
                message: "depo meşgul".into(),
            });
        }
    }
    Ok(())
}

fn copy(from: &Path, to: &Path, progress: &mut dyn FnMut(u64, u64)) -> Result<()> {
    let mut files = Vec::new();
    for item in owned(from)? {
        if item.is_dir() {
            list(&item, &mut files)?;
        } else {
            let size = fs::metadata(&item)?.len();
            files.push((item, size));
        }
    }
    // Boş günlükler taşınmaz; SQLite yenisini açar. Yarım kalmış alanlarınki boşaltılmadı, son yazılanlar yalnız orada olabilir.
    let logs = [format!("{DB_NAME}-wal"), format!("{DB_NAME}-shm")];
    let aside = from.join(spaces::ASIDE);
    files.retain(|(path, _)| {
        path.starts_with(&aside)
            || !path
                .file_name()
                .is_some_and(|name| logs.iter().any(|log| name == log.as_str()))
    });
    let all: u64 = files.iter().map(|(_, size)| size).sum();
    let mut done = 0;
    progress(0, all);
    for (path, size) in files {
        let inside = path
            .strip_prefix(from)
            .map_err(|_| StoreError::invalid("yol"))?;
        let new = to.join(inside);
        if let Some(parent) = new.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(&path, &new)?;
        super::settle(&new)?;
        if digest_file(&path)? != digest_file(&new)? {
            return Err(StoreError {
                kind: ErrorKind::Other,
                message: "kopya aslıyla aynı değil".into(),
            });
        }
        done += size;
        progress(done, all);
    }
    Ok(())
}
