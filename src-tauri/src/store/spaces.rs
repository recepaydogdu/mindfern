//! Çalışma alanları: her alanın notları kendi klasöründe, kendi veritabanındadır.
//!
//! İlk alan notların klasörünün kendisinde durur; böylece alanlar gelmeden önce yazılanlar
//! hiç taşınmaz. Sonradan açılanlar `alanlar/<kimlik>` altındadır. Silinen alan 30 gün
//! `silinen-alanlar/` altında bekler.

use super::{now, write_whole, ErrorKind, Op, Result, Store, StoreError, Table, DB_NAME};
use crate::cloud::tables;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    fs::{self, File},
    path::{Path, PathBuf},
};

pub const LIST: &str = "alanlar.json";
/// Bütün alanlarda aynı olan ayarlar.
pub const SHARED: &str = "ortak.json";
pub const FOLDER: &str = "alanlar";
pub const DELETED: &str = "silinen-alanlar";
/// Alanlardan önceki hâlin tam kopyası.
pub const BEFORE: &str = "alanlardan-once";
/// Alan doldurulurken klasöründe durur; listeye girince kalkar.
pub const UNFINISHED: &str = ".yarim";
/// Yarım kalmış alanların klasörleri buraya taşınır. Kendiliğinden silinmez.
pub const ASIDE: &str = "yarim-alanlar";
const LOCK: &str = ".kilit";
const FIRST: &str = "ilk";
const KEPT_FOR: i64 = 30 * 24 * 60 * 60 * 1000;
const LONGEST_NAME: usize = 60;
/// İlk alanın klasörden ayrılırken yanında götürdükleri. Veritabanı en sona kalır.
const MOVED: [&str; 8] = [
    "files",
    "backups",
    "calendars",
    super::mirror::STATE,
    "recording.part",
    "recording.json",
    "mindfern.db-wal",
    DB_NAME,
];

/// Listede olmayan ayar yalnız kendi alanında geçerlidir.
const SHARED_SETTINGS: [&str; 34] = [
    "language",
    "clock",
    "week",
    "mode",
    "look",
    "mascots",
    "zoom",
    "shortcuts",
    "spellcheck",
    "profile",
    "mail",
    "notices",
    "speechLanguage",
    "assistant",
    "assistantWide",
    "assistantUsage",
    "ink",
    "prompter",
    "wordCount",
    "sidebar",
    "sidebarWidth",
    "sidebarView",
    "sidebarHidden",
    "opening",
    "newPage",
    "rowsOpen",
    "backup",
    "welcomed",
    "samples",
    "updates",
    "seenVersion",
    "peekWidth",
    "panelWidth",
    "sideWidth",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Space {
    pub id: String,
    /// Boşsa arayüz kendi dilinde bir ad gösterir.
    pub name: String,
    #[serde(default)]
    pub icon: Value,
    /// Notların klasörünün kendisinde duran ilk alan.
    #[serde(default)]
    pub first: bool,
    /// Silindiği an.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Spaces {
    v: u32,
    pub open: String,
    pub list: Vec<Space>,
    #[serde(default)]
    pub deleted: Vec<Space>,
}

fn other(message: impl Into<String>) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: message.into(),
    }
}

fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn name_of(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > LONGEST_NAME {
        return Err(StoreError::invalid("alanın adı boş ya da çok uzun"));
    }
    Ok(name.to_owned())
}

/// Aynı notları iki Mindfern birlikte açıp birbirinin yazdığını ezmesin. Dosya açık kaldıkça sürer.
pub fn lock(base: &Path) -> Result<File> {
    fs::create_dir_all(base)?;
    let file = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(base.join(LOCK))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(fs::TryLockError::WouldBlock) => Err(StoreError {
            kind: ErrorKind::Busy,
            message: "notlar başka bir Mindfern'de açık".into(),
        }),
        Err(fs::TryLockError::Error(error)) => Err(error.into()),
    }
}

impl Spaces {
    fn single() -> Self {
        Self {
            v: 1,
            open: FIRST.into(),
            list: vec![Space {
                id: FIRST.into(),
                name: String::new(),
                icon: Value::Null,
                first: true,
                deleted_at: None,
            }],
            deleted: vec![],
        }
    }

    /// Listeyi okur; yoksa alanlara geçer. Geçişten önce eski notların tam kopyası alınır,
    /// kopya alınamaz ya da açılamazsa hiçbir şey değişmez.
    pub fn load(root: &Path) -> Result<Self> {
        let path = root.join(LIST);
        if path.exists() {
            let mut spaces = match Self::read(&path) {
                Err(error) if error.kind == ErrorKind::Corrupt => Self::found(root)?,
                read => read?,
            };
            spaces.settle(root)?;
            return Ok(spaces);
        }
        let spaces = Self::single();
        match spaces.write(root) {
            // Yer yoksa kopya da alınamaz; notlar yine açılır, geçiş sonraya kalır.
            Err(error) if error.kind == ErrorKind::Full => Ok(spaces),
            done => done.map(|()| spaces),
        }
    }

    /// Okunamayan listeyi saklar ve klasörlere bakarak yenisini kurar. Yalnız adlar yitirilir.
    fn found(root: &Path) -> Result<Self> {
        let stamp = now();
        fs::rename(
            root.join(LIST),
            root.join(format!("alanlar-okunamayan-{stamp}.json")),
        )?;
        let inside = |name: &str| -> Vec<Space> {
            let mut ids: Vec<_> = fs::read_dir(root.join(name))
                .into_iter()
                .flatten()
                .flatten()
                .filter(|entry| entry.path().join(DB_NAME).exists())
                .filter_map(|entry| entry.file_name().into_string().ok())
                .filter(|id| is_id(id))
                .collect();
            ids.sort();
            ids.into_iter()
                .map(|id| Space {
                    name: id.chars().take(8).collect(),
                    id,
                    icon: Value::Null,
                    first: false,
                    deleted_at: None,
                })
                .collect()
        };
        let mut spaces = Self::single();
        let others = inside(FOLDER);
        if !root.join(DB_NAME).exists() && !others.is_empty() {
            spaces.list.clear();
        }
        spaces.list.extend(others);
        spaces.deleted = inside(DELETED)
            .into_iter()
            .filter(|space| spaces.list.iter().all(|other| other.id != space.id))
            .map(|space| Space {
                deleted_at: Some(stamp),
                ..space
            })
            .collect();
        spaces.open = spaces.list[0].id.clone();
        spaces.write(root)?;
        Ok(spaces)
    }

    fn read(path: &Path) -> Result<Self> {
        let corrupt = |message: String| StoreError {
            kind: ErrorKind::Corrupt,
            message,
        };
        let mut spaces: Self =
            serde_json::from_slice(&fs::read(path)?).map_err(|e| corrupt(e.to_string()))?;
        if spaces.v > 1 {
            return Err(StoreError {
                kind: ErrorKind::TooNew,
                message: "alan listesi daha yeni bir sürümden".into(),
            });
        }
        let all = || spaces.list.iter().chain(&spaces.deleted);
        if spaces.list.is_empty()
            || all().any(|space| !is_id(&space.id))
            || spaces.list.iter().filter(|space| space.first).count() > 1
        {
            return Err(corrupt("alan listesi bozuk".into()));
        }
        if !spaces.list.iter().any(|space| space.id == spaces.open) {
            spaces.open = spaces.list[0].id.clone();
        }
        Ok(spaces)
    }

    fn write(&self, root: &Path) -> Result<()> {
        if !root.join(LIST).exists() && root.join(DB_NAME).exists() {
            copy_before(root)?;
        }
        let bytes = serde_json::to_vec_pretty(self).map_err(|e| other(e.to_string()))?;
        write_whole(&root.join(LIST), &bytes)
    }

    /// Yarıda kalmış silme ya da geri getirmeyi klasörlerin durumuna bakarak bitirir.
    fn settle(&mut self, root: &Path) -> Result<()> {
        let old = self.clone();
        for space in self.list.iter_mut().filter(|space| space.first) {
            // İlk alan ayrılmaya başlamışsa kalanı da gider.
            if root.join(FOLDER).join(&space.id).exists() {
                move_first(root, &space.id)?;
                space.first = false;
            }
        }
        let (gone, list) = std::mem::take(&mut self.list)
            .into_iter()
            .partition::<Vec<_>, _>(|space| {
                !space.first
                    && !root.join(FOLDER).join(&space.id).exists()
                    && root.join(DELETED).join(&space.id).exists()
            });
        let (back, deleted) = std::mem::take(&mut self.deleted)
            .into_iter()
            .partition::<Vec<_>, _>(|space| root.join(FOLDER).join(&space.id).exists());
        self.list = list;
        self.deleted = deleted;
        self.deleted.extend(gone.into_iter().map(|space| Space {
            deleted_at: Some(space.deleted_at.unwrap_or_else(now)),
            ..space
        }));
        self.list.extend(back.into_iter().map(|space| Space {
            deleted_at: None,
            ..space
        }));
        if self.list.is_empty() {
            return Err(StoreError {
                kind: ErrorKind::Corrupt,
                message: "açılacak alan yok".into(),
            });
        }
        if !self.list.iter().any(|space| space.id == self.open) {
            self.open = self.list[0].id.clone();
        }
        if *self != old {
            self.write(root)?;
        }
        self.clear_unfinished(root);
        Ok(())
    }

    /// Uygulama yeni alanı açarken öldüyse kalan klasörü kenara taşır. Silmez: işaret kaldırılamamış ve liste eski bir
    /// hâline dönmüşse içinde kişinin notları olabilir. İşaretsiz ve dolu klasöre dokunulmaz.
    fn clear_unfinished(&self, root: &Path) {
        for entry in fs::read_dir(root.join(FOLDER))
            .into_iter()
            .flatten()
            .flatten()
        {
            let (dir, id) = (entry.path(), entry.file_name());
            let mark = dir.join(UNFINISHED);
            if self.list.iter().any(|space| *space.id == *id) {
                let _ = fs::remove_file(mark);
            } else if mark.exists() {
                let aside = root.join(ASIDE);
                let _ = fs::create_dir_all(&aside);
                let _ = fs::rename(
                    dir,
                    aside.join(format!("{}-{}", id.to_string_lossy(), now())),
                );
            } else {
                // Yalnız boşsa silinir.
                let _ = fs::remove_dir(dir);
            }
        }
    }

    fn at(&self, id: &str) -> Result<usize> {
        self.list
            .iter()
            .position(|space| space.id == id)
            .ok_or_else(|| StoreError::invalid("böyle bir alan yok"))
    }

    /// Alanın klasörü.
    pub fn dir(&self, root: &Path, id: &str) -> Result<PathBuf> {
        let space = &self.list[self.at(id)?];
        Ok(if space.first {
            root.to_owned()
        } else {
            root.join(FOLDER).join(&space.id)
        })
    }

    /// Bütün alanların klasörleri.
    pub fn dirs(&self, root: &Path) -> Vec<PathBuf> {
        self.list
            .iter()
            .filter_map(|space| self.dir(root, &space.id).ok())
            .collect()
    }

    /// Yeni alanı boş veritabanıyla kurar.
    pub fn add(&mut self, root: &Path, id: &str, name: &str, icon: Value) -> Result<()> {
        self.add_filled(root, id, name, icon, &[])
    }

    /// Yeni alanı hazır sayfalarıyla kurar. Listeye en son yazılır: uygulama arada ölürse alan hiç görünmez.
    pub fn add_filled(
        &mut self,
        root: &Path,
        id: &str,
        name: &str,
        icon: Value,
        ops: &[Op],
    ) -> Result<()> {
        let name = name_of(name)?;
        if !is_id(id) || self.list.iter().chain(&self.deleted).any(|s| s.id == id) {
            return Err(StoreError::invalid("alanın kimliği uygun değil"));
        }
        let dir = root.join(FOLDER).join(id);
        if dir.exists() {
            return Err(StoreError::invalid("alanın klasörü dolu"));
        }
        let mut next = self.clone();
        next.list.push(Space {
            id: id.into(),
            name,
            icon,
            first: false,
            deleted_at: None,
        });
        let fill = || {
            fs::create_dir_all(&dir)?;
            File::create(dir.join(UNFINISHED))?;
            Store::open(&dir)?.apply(ops)?;
            next.write(root)
        };
        if let Err(error) = fill() {
            let _ = fs::remove_dir_all(&dir);
            return Err(error);
        }
        let _ = fs::remove_file(dir.join(UNFINISHED));
        *self = next;
        Ok(())
    }

    pub fn change(
        &mut self,
        root: &Path,
        id: &str,
        name: Option<&str>,
        icon: Option<Value>,
    ) -> Result<()> {
        let mut next = self.clone();
        let at = next.at(id)?;
        if let Some(name) = name {
            next.list[at].name = name_of(name)?;
        }
        if let Some(icon) = icon {
            next.list[at].icon = icon;
        }
        next.write(root)?;
        *self = next;
        Ok(())
    }

    pub fn open(&mut self, root: &Path, id: &str) -> Result<()> {
        let mut next = self.clone();
        next.at(id)?;
        next.open = id.into();
        next.write(root)?;
        *self = next;
        Ok(())
    }

    /// Alanı silinenlerin arasına koyar. Açık alan silinemez; önce başka birine geçilir.
    pub fn delete(&mut self, root: &Path, id: &str) -> Result<()> {
        let at = self.at(id)?;
        if self.open == id || self.list.len() < 2 {
            return Err(StoreError::invalid("açık alan silinemez"));
        }
        if self.list[at].first {
            move_first(root, id)?;
            self.list[at].first = false;
            self.write(root)?;
        }
        fs::create_dir_all(root.join(DELETED))?;
        fs::rename(root.join(FOLDER).join(id), root.join(DELETED).join(id))?;
        let mut space = self.list.remove(at);
        space.deleted_at = Some(now());
        self.deleted.push(space);
        self.write(root)
    }

    pub fn restore(&mut self, root: &Path, id: &str) -> Result<()> {
        let at = self.deleted_at(id)?;
        let dir = root.join(DELETED).join(id);
        if let Err(error) = hold(&dir) {
            // Kişi alanı geri istedi: sorun çözülene kadar süresi dolmasın.
            self.deleted[at].deleted_at = Some(now());
            let _ = self.write(root);
            return Err(error);
        }
        fs::create_dir_all(root.join(FOLDER))?;
        fs::rename(dir, root.join(FOLDER).join(id))?;
        let mut space = self.deleted.remove(at);
        space.deleted_at = None;
        self.list.push(space);
        self.write(root)
    }

    /// Silinmiş alanı `discard` ile kalıcı kaldırır.
    pub fn erase(&mut self, root: &Path, id: &str, discard: &dyn Fn(&Path) -> bool) -> Result<()> {
        let at = self.deleted_at(id)?;
        let dir = root.join(DELETED).join(id);
        if dir.exists() && !discard(&dir) {
            return Err(other("alan kaldırılamadı"));
        }
        self.deleted.remove(at);
        self.write(root)
    }

    /// Süresi dolan silinmiş alanlar.
    pub fn expired(&self, now: i64) -> Vec<String> {
        self.deleted
            .iter()
            .filter(|space| space.deleted_at.is_some_and(|at| now - at > KEPT_FOR))
            .map(|space| space.id.clone())
            .collect()
    }

    fn deleted_at(&self, id: &str) -> Result<usize> {
        self.deleted
            .iter()
            .position(|space| space.id == id)
            .ok_or_else(|| StoreError::invalid("böyle bir silinmiş alan yok"))
    }
}

/// İlk alanı kendi klasörüne taşır. Yarıda kesilirse yeniden çağrılınca kaldığı yerden sürer.
/// Geri getirilen alanın eşitlemesini durdurur. Bozuk ya da daha yeni sürümün alanı eşitlenemez;
/// notlarının geri gelmesini engellemez.
fn hold(dir: &Path) -> Result<()> {
    if !dir.join(DB_NAME).exists() {
        return Ok(());
    }
    let done = Store::reader(dir)
        .and_then(|store| tables::link(&store))
        .and_then(|link| match link {
            Some(_) => tables::hold_restored(&Store::open(dir)?),
            None => Ok(()),
        });
    match done {
        Err(error) if matches!(error.kind, ErrorKind::Corrupt | ErrorKind::TooNew) => Ok(()),
        done => done,
    }
}

fn move_first(root: &Path, id: &str) -> Result<()> {
    let to = root.join(FOLDER).join(id);
    if root.join(DB_NAME).exists() {
        // Günlükte bekleyen yazılar asıl dosyaya geçsin.
        let db = Connection::open(root.join(DB_NAME))?;
        let busy: i64 = db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0))?;
        if busy != 0 {
            return Err(other("depo meşgul"));
        }
    }
    fs::create_dir_all(&to)?;
    for name in MOVED {
        let from = root.join(name);
        if from.exists() {
            fs::rename(from, to.join(name))?;
        }
    }
    let _ = fs::remove_file(root.join(format!("{DB_NAME}-shm")));
    Ok(())
}

/// Alanlardan önceki notların kopyası. Yarım kopya geçerli sayılmaz.
fn copy_before(root: &Path) -> Result<()> {
    let done = root.join(BEFORE);
    if done.exists() {
        return Ok(());
    }
    let part = root.join(format!("{BEFORE}.yarim"));
    if part.exists() {
        fs::remove_dir_all(&part)?;
    }
    fs::create_dir_all(part.join("files"))?;
    let copy = part.join(DB_NAME);
    let db = Connection::open(root.join(DB_NAME))?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
    let fresh = Connection::open_with_flags(&copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let state: String = fresh.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if state != "ok" {
        return Err(other("kopya açılamadı"));
    }
    let tables = "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'pages'";
    if fresh.query_row(tables, [], |row| row.get::<_, i64>(0))? > 0 {
        for table in [
            "pages", "contents", "settings", "comments", "versions", "chats",
        ] {
            let count = format!("SELECT count(*) FROM {table}");
            let of = |db: &Connection| db.query_row(&count, [], |row| row.get::<_, i64>(0));
            if of(&db)? != of(&fresh)? {
                return Err(other("kopya eksik"));
            }
        }
    }
    drop(fresh);
    if root.join("files").is_dir() {
        for entry in fs::read_dir(root.join("files"))? {
            let entry = entry?;
            let to = part.join("files").join(entry.file_name());
            // Ekler değişmez; ikinci bir ad yer kaplamadan yeter.
            if entry.file_type()?.is_file() && fs::hard_link(entry.path(), &to).is_err() {
                fs::copy(entry.path(), &to)?;
            }
        }
    }
    super::settle(&copy)?;
    fs::rename(part, done)?;
    Ok(())
}

/// Klasörü `dir` olan alanın listedeki kaydı ve ortak ayarlar; yedeğe girer. Liste yoksa ya da okunamıyorsa boştur.
pub fn about(dir: &Path) -> (Option<Space>, Map<String, Value>) {
    let first = dir.join(LIST).exists();
    let root = if first {
        Some(dir)
    } else {
        dir.parent()
            .filter(|up| up.ends_with(FOLDER))
            .and_then(Path::parent)
    };
    let Some(root) = root else {
        return Default::default();
    };
    let space = Spaces::read(&root.join(LIST)).ok().and_then(|spaces| {
        spaces.list.into_iter().find(|space| match first {
            true => space.first,
            false => dir.ends_with(&space.id),
        })
    });
    (space, shared(root))
}

pub fn is_shared(setting: &str) -> bool {
    SHARED_SETTINGS.contains(&setting)
}

/// Ortak ayarlar. Dosya okunamıyorsa alanın kendi kaydı geçerli kalır.
pub fn shared(root: &Path) -> Map<String, Value> {
    fs::read(root.join(SHARED))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Alanın ayarlarının üstüne ortak olanları koyar. İlk açılışta ortaklar bu alandan alınır.
pub fn share(root: &Path, settings: &mut Map<String, Value>) -> Result<()> {
    if !root.join(SHARED).exists() {
        let first: Map<String, Value> = settings
            .iter()
            .filter(|(id, _)| is_shared(id))
            .map(|(id, value)| (id.clone(), value.clone()))
            .collect();
        return write_shared(root, &first);
    }
    settings.retain(|id, _| !is_shared(id));
    settings.extend(shared(root));
    Ok(())
}

fn write_shared(root: &Path, all: &Map<String, Value>) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(all).map_err(|e| other(e.to_string()))?;
    write_whole(&root.join(SHARED), &bytes)
}

/// Yazılan ortak ayarları öbür alanların da göreceği yere geçirir.
pub fn keep_shared<'a>(root: &Path, ops: impl IntoIterator<Item = &'a Op>) -> Result<()> {
    let mut all = shared(root);
    let old = all.clone();
    for op in ops {
        if let Op::Put {
            table: Table::Settings,
            id,
            set,
        } = op
        {
            if let Some(value) = set.get("value").filter(|_| is_shared(id)) {
                all.insert(id.clone(), value.clone());
            }
        }
    }
    if all == old {
        return Ok(());
    }
    write_shared(root, &all)
}
