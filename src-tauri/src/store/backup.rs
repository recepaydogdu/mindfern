//! Yedek alma ve geri yükleme.
//!
//! Yedek, içinde `mindfern.json` bulunan bir zip'tir. "Hepsini dışa aktar" da aynı
//! dosyayı verir; yanına okunabilir Markdown sayfaları ve ekler eklenir.
//! Geri yükleme hiçbir şeyi ezmez: eksik sayfalar geri gelir, değişmiş sayfaların
//! yedekteki hâli geçmişlerine eklenir.

use super::*;
use base64::Engine;
use rusqlite::OpenFlags;
use serde_json::json;
use std::{
    collections::{BTreeMap, HashMap},
    io::{BufReader, BufWriter, Read, Seek},
};
use zip::{write::SimpleFileOptions, CompressionMethod, DateTime, ZipArchive, ZipWriter};

const DATA: &str = "mindfern.json";
const FORMAT: u32 = 1;
/// Alanın kendi türü, görünümü ve kenar çubuğu (`src/spaces/own.ts`); `server/src/backup.ts` ile aynı.
const OWN_LOOK: [&str; 3] = ["spaceKind", "spaceLook", "spaceSidebar"];
/// Türlerden önce görünüm ve kenar çubuğu yalnız burada, ortak ayarlardaydı. Alandaki kopyaları eskimiş olabilir;
/// yedeğe ekranda geçerli olanlar yazılır.
const SHARED_LOOK: [&str; 2] = ["look", "sidebarHidden"];
/// Kişi bu alanda bir şey yazmış, eklemiş ya da değiştirmiş mi? Örneğin işareti `style`dadır (`src/samples`); başlangıç işareti
/// sayfanın kendi kimliğini taşır. Dokunulmamış başlangıç örneğinin düzenlenme anı oluşturulduğu andır (`Writer::is_planted`).
const USED: &str = "SELECT EXISTS (SELECT 1 FROM pages WHERE json_extract(style, '$.sample') IS NOT 1 AND (json_extract(style, '$.starter.id') IS NOT id OR edited_at <> created_at OR trashed_at IS NOT NULL)) OR EXISTS (SELECT 1 FROM comments) OR EXISTS (SELECT 1 FROM chats)";
const DAYS_KEPT: usize = 14;
/// Sayfadan çıkarılmış dosya bu süre dolmadan silinmez.
const LOOSE_AGE: i64 = 24 * 60 * 60 * 1000;

type Record = Map<String, Value>;

#[derive(Debug, Serialize, Deserialize)]
struct Backup {
    app: String,
    v: u32,
    created_at: i64,
    /// Alanın adı ve simgesi; eski yedekte yoktur, eski sürüm okumadan geçer.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    space: Value,
    pages: Vec<Record>,
    contents: Vec<Content>,
    #[serde(default)]
    comments: Vec<Record>,
    #[serde(default)]
    versions: Vec<Record>,
    #[serde(default)]
    chats: Vec<Record>,
    #[serde(default)]
    settings: Record,
    #[serde(default)]
    files: Vec<FileRow>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Content {
    page: String,
    content: Value,
    text: String,
    links: Vec<String>,
    tasks: Vec<Task>,
}

#[derive(Debug, Serialize, Deserialize)]
struct FileRow {
    id: String,
    name: String,
    mime: String,
    size: u64,
    /// Zip içindeki yeri; günlük yedekte yoktur, dosyalar yedek klasöründe durur.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Day {
    pub day: String,
    pub size: u64,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize)]
pub struct Restored {
    /// Geri gelen sayfalar.
    pub pages: usize,
    /// Şu anki hâli korunan, yedekteki hâli geçmişine eklenen sayfalar.
    pub kept: usize,
    pub missing_files: usize,
    /// Yedek kullanılmamış bir alana geldiyse adı, simgesi ve türlerden önceki ortak görünümü. Bunları arayüz koyar
    /// (`src/spaces/spaces.ts`, `takeBack`): ad alan listesinde durur, görünüm bu alanın kendi ayarı olur.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space: Option<Value>,
}

/// Dışa aktarılan bir metin dosyası.
#[derive(Debug, Deserialize)]
pub struct TextFile {
    pub path: String,
    pub text: String,
    /// Yazı, base64 ile taşınan ikili bir parçadır.
    #[serde(default)]
    pub base64: bool,
}

impl TextFile {
    fn bytes(&self) -> Result<std::borrow::Cow<'_, [u8]>> {
        if !self.base64 {
            return Ok(self.text.as_bytes().into());
        }
        base64::engine::general_purpose::STANDARD
            .decode(&self.text)
            .map(Into::into)
            .map_err(|_| StoreError::invalid("parça okunamadı"))
    }
}

/// Metinlerin yanına konacak ek.
#[derive(Debug, Deserialize)]
pub struct Attachment {
    pub path: String,
    pub id: String,
}

fn broken(error: impl std::fmt::Display) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    }
}

fn not_a_backup() -> StoreError {
    StoreError::invalid("dosya bir Mindfern yedeği değil")
}

impl Store {
    /// Yalnız okuyan ikinci bağlantı: yedek alınırken yazmak beklemez.
    pub fn reader(dir: &Path) -> Result<Self> {
        let db = Connection::open_with_flags(dir.join(DB_NAME), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        Ok(Self {
            db,
            dir: dir.to_owned(),
        })
    }

    fn collect(&self) -> Result<Backup> {
        // Bütün tablolar aynı andan okunur.
        let _moment = self.db.unchecked_transaction()?;
        let Snapshot {
            pages,
            mut settings,
            ..
        } = self.snapshot()?;
        let (space, mut shared) = spaces::about(&self.dir);
        for id in SHARED_LOOK {
            if let Some(value) = shared.remove(id) {
                settings.insert(id.into(), value);
            }
        }
        let mut links: HashMap<String, Vec<String>> = HashMap::new();
        let mut query = self.db.prepare("SELECT source, target FROM links")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            links.entry(row.get(0)?).or_default().push(row.get(1)?);
        }
        let mut tasks: HashMap<String, Vec<Task>> = HashMap::new();
        let mut query = self
            .db
            .prepare("SELECT page, block, text, done FROM tasks")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            tasks.entry(row.get(0)?).or_default().push(Task {
                block: row.get(1)?,
                text: row.get(2)?,
                done: row.get(3)?,
            });
        }
        let mut contents = Vec::new();
        let mut query = self
            .db
            .prepare("SELECT page, content, text FROM contents")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let page: String = row.get(0)?;
            contents.push(Content {
                content: parse(row.get(1)?)?,
                text: row.get(2)?,
                links: links.remove(&page).unwrap_or_default(),
                tasks: tasks.remove(&page).unwrap_or_default(),
                page,
            });
        }
        let mut query = self
            .db
            .prepare("SELECT id, name, mime, size FROM files ORDER BY id")?;
        let files = query
            .query_map([], |r| {
                Ok(FileRow {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    mime: r.get(2)?,
                    size: r.get::<_, i64>(3)? as u64,
                    path: None,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Backup {
            app: "mindfern".into(),
            v: FORMAT,
            created_at: now(),
            space: space.filter(|space| !space.name.is_empty()).map_or(
                Value::Null,
                |space| json!({ "name": space.name, "icon": space.icon }),
            ),
            pages,
            contents,
            comments: self.records(Table::Comments, None)?,
            versions: self.records(Table::Versions, None)?,
            chats: self.records(Table::Chats, None)?,
            settings,
            files,
        })
    }

    /// Bugünün yedeği yoksa alır. Bütün sayfalar silinmişse eski yedekleri iteleyecek
    /// boş bir yedek alınmaz.
    pub fn back_up_today(&self) -> Result<bool> {
        let folder = self.dir.join("backups");
        let day: String = self
            .db
            .query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?;
        let path = folder.join(format!("{day}.zip"));
        if path.exists() {
            return Ok(false);
        }
        let backup = self.collect()?;
        if backup.pages.is_empty() {
            return Ok(false);
        }
        let files = folder.join("files");
        fs::create_dir_all(&files)?;
        for file in &backup.files {
            let (from, to) = (self.file_path(&file.id)?, files.join(&file.id));
            // Aynı dosyaya ikinci bir ad verilir; diskte ayrıca yer kaplamaz.
            if from.exists() && !to.exists() && fs::hard_link(&from, &to).is_err() {
                fs::copy(&from, &to)?;
            }
        }
        let at = local_time(&self.db)?;
        write_zip(&path, |zip| write_data(zip, &backup, at))?;
        self.prune(&folder)?;
        Ok(true)
    }

    /// En yeni günler kalır; hiçbir yedekte geçmeyen dosyalar da silinir.
    fn prune(&self, folder: &Path) -> Result<()> {
        let days = days(&self.dir)?;
        let (kept, old) = days.split_at(days.len().min(DAYS_KEPT));
        if old.is_empty() {
            return Ok(());
        }
        for day in old {
            fs::remove_file(folder.join(format!("{}.zip", day.day)))?;
        }
        let mut used = BTreeSet::new();
        for day in kept {
            match read(File::open(folder.join(format!("{}.zip", day.day)))?) {
                Ok((backup, _)) => used.extend(backup.files.into_iter().map(|file| file.id)),
                // Okunamayan bir yedek varken hangi dosyanın gereksiz olduğu bilinemez.
                Err(_) => return Ok(()),
            }
        }
        for entry in fs::read_dir(folder.join("files"))? {
            let entry = entry?;
            if !used.contains(entry.file_name().to_string_lossy().as_ref()) {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(())
    }

    /// Her şeyi tek dosyada verir: okunabilir metinler, ekler ve geri yüklenebilir veri.
    pub fn export_all(
        &self,
        path: &Path,
        texts: &[TextFile],
        attachments: &[Attachment],
    ) -> Result<()> {
        let mut backup = self.collect()?;
        let places: BTreeMap<&str, &str> = attachments
            .iter()
            .map(|a| (a.id.as_str(), a.path.as_str()))
            .collect();
        for file in &mut backup.files {
            if self.file_path(&file.id)?.exists() {
                let place = places.get(file.id.as_str()).map(|path| (*path).to_owned());
                file.path = Some(place.unwrap_or_else(|| format!("mindfern-files/{}", file.id)));
            }
        }
        let at = local_time(&self.db)?;
        write_zip(path, |zip| {
            for text in texts {
                zip.start_file(text.path.as_str(), squeezed(at))
                    .map_err(broken)?;
                zip.write_all(&text.bytes()?)?;
            }
            for file in &backup.files {
                if let Some(place) = &file.path {
                    self.write_file(zip, &file.id, place, at)?;
                }
            }
            write_data(zip, &backup, at)
        })
    }

    /// Geri dönülemeyecek bir işten önceki kopya, dosyalarla birlikte `backups/<ad>-<zaman>.zip` olarak.
    /// Diskten yeniden okunup karşılaştırılır; eksikse hata verir. Günlük temizlik bunlara dokunmaz.
    pub fn safe_copy(&self, name: &str) -> Result<PathBuf> {
        let stamp: String = self.db.query_row(
            "SELECT strftime('%Y-%m-%d-%H%M%f', 'now', 'localtime')",
            [],
            |r| r.get(0),
        )?;
        let path = self
            .dir
            .join("backups")
            .join(format!("{name}-{}.zip", stamp.replace('.', "")));
        let mut backup = self.collect()?;
        for file in &mut backup.files {
            if self.file_path(&file.id)?.exists() {
                file.path = Some(format!("mindfern-files/{}", file.id));
            }
        }
        let at = local_time(&self.db)?;
        write_zip(&path, |zip| {
            for file in &backup.files {
                if let Some(place) = &file.path {
                    self.write_file(zip, &file.id, place, at)?;
                }
            }
            write_data(zip, &backup, at)
        })?;
        let sound = (|| {
            let (copy, zip) = read(File::open(&path)?)?;
            let mut zip = zip.ok_or_else(not_a_backup)?;
            for file in backup.files.iter().filter(|file| file.path.is_some()) {
                let place = file.path.as_deref().unwrap_or_default();
                let mut inside = zip.by_name(place).map_err(broken)?;
                std::io::copy(&mut inside, &mut std::io::sink())?;
            }
            // Ondalık sayılar metinden bir kıl payı farklı okunabilir; kimlikler ve yazılar karşılaştırılır.
            let ids = |all: &[Record]| -> Vec<Value> {
                all.iter()
                    .map(|one| json!([one.get("id"), one.get("title"), one.get("text")]))
                    .collect()
            };
            let texts = |all: &[Content]| -> Vec<Value> {
                all.iter()
                    .map(|one| json!([one.page, one.text, one.content.is_null()]))
                    .collect()
            };
            Ok::<bool, StoreError>(
                ids(&copy.pages) == ids(&backup.pages)
                    && texts(&copy.contents) == texts(&backup.contents)
                    && ids(&copy.comments) == ids(&backup.comments)
                    && copy.versions.len() == backup.versions.len(),
            )
        })();
        match sound {
            Ok(true) => Ok(path),
            wrong => {
                let _ = fs::remove_file(&path);
                Err(wrong.err().unwrap_or_else(not_a_backup))
            }
        }
    }

    /// Ekleri olan tek bir sayfa.
    pub fn export_some(
        &self,
        path: &Path,
        texts: &[TextFile],
        attachments: &[Attachment],
    ) -> Result<()> {
        let at = local_time(&self.db)?;
        write_zip(path, |zip| {
            for text in texts {
                zip.start_file(text.path.as_str(), squeezed(at))
                    .map_err(broken)?;
                zip.write_all(&text.bytes()?)?;
            }
            for file in attachments {
                if self.file_path(&file.id)?.exists() {
                    self.write_file(zip, &file.id, &file.path, at)?;
                }
            }
            Ok(())
        })
    }

    fn write_file(
        &self,
        zip: &mut ZipWriter<BufWriter<File>>,
        id: &str,
        place: &str,
        at: DateTime,
    ) -> Result<()> {
        // Resim ve video zaten sıkıştırılmıştır.
        let plain = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .last_modified_time(at);
        zip.start_file(place, plain).map_err(broken)?;
        std::io::copy(&mut File::open(self.file_path(id)?)?, zip)?;
        Ok(())
    }

    pub fn restore_day(&mut self, day: &str) -> Result<Restored> {
        if !is_day(day) {
            return Err(StoreError::invalid("geçersiz gün"));
        }
        let path = self.dir.join("backups").join(format!("{day}.zip"));
        self.restore(&path)
    }

    /// Yedekteki eksikleri geri getirir; var olan hiçbir şeyi ezmez.
    pub fn restore(&mut self, path: &Path) -> Result<Restored> {
        let (backup, mut zip) = read(File::open(path)?)?;
        let mut done = Restored::default();
        for file in &backup.files {
            if self.file_path(&file.id)?.exists() {
                self.know_file(file)?;
                continue;
            }
            match self.file_from(file, zip.as_mut()) {
                Some(bytes) => {
                    self.add_file(&file.name, &file.mime, &bytes)?;
                }
                None => done.missing_files += 1,
            }
        }

        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let device: String =
            tx.query_row("SELECT value FROM meta WHERE key = 'device'", [], |r| {
                r.get(0)
            })?;
        let rev: i64 = tx.query_row(
            "SELECT CAST(value AS INTEGER) + 1 FROM meta WHERE key = 'rev'",
            [],
            |r| r.get(0),
        )?;
        let write = Writer {
            tx: &tx,
            rev,
            time: now(),
            device: &device,
        };
        let contents: HashMap<&str, &Content> = backup
            .contents
            .iter()
            .map(|c| (c.page.as_str(), c))
            .collect();
        // Kullanılan alan yedek açılınca birden renk ya da düzen değiştirmesin. Boş ya da yalnız dokunulmamış
        // örnekleri olan alan ise yedektekini alır, yeni seçilmiş olanın yerine de.
        let used: bool = tx.query_row(USED, [], |r| r.get(0))?;
        let keeps_home = used && exists(&tx, "settings", "spaceKind")?;
        let mut new = BTreeSet::new();
        let mut homes = Vec::new();
        for page in &backup.pages {
            let id = text_of(page, "id")?;
            let live = page.get("trashed_at").is_none_or(Value::is_null);
            let visible = page.get("kind").and_then(Value::as_str) != Some("synced");
            let known: Option<(bool, Option<String>)> = tx
                .query_row(
                    "SELECT trashed_at IS NULL, content FROM pages
                     LEFT JOIN contents ON page = id WHERE id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let Some((now_live, now_content)) = known else {
                write.put(Table::Pages, id, &without(page, &["id", "parent"]))?;
                if let Some(c) = contents.get(id) {
                    write.content(id, &c.content, &c.text, &c.links, &c.tasks)?;
                }
                // İçerik yazılınca düzenlenme zamanı bugün olur; eskisine döner.
                write.put(Table::Pages, id, &only(page, &["edited_at"]))?;
                homes.push((id, page));
                new.insert(id);
                done.pages += usize::from(visible);
                continue;
            };
            if live && !now_live {
                write.put(Table::Pages, id, &only(page, &["trashed_at", "position"]))?;
                homes.push((id, page));
                done.pages += usize::from(visible);
            }
            if let Some(c) = contents.get(id) {
                let same = match now_content {
                    Some(text) => parse(text)? == c.content,
                    None => false,
                };
                if !same {
                    let title = page.get("title").and_then(Value::as_str).unwrap_or("");
                    let time = page.get("edited_at").and_then(Value::as_i64).unwrap_or(0);
                    // Aynı yedek ikinci kez yüklenince geçmişte ikinci bir kopya oluşmaz.
                    let version = format!("backup-{id}-{time}");
                    write.add_version(&version, id, title, &c.content.to_string(), time)?;
                    done.kept += usize::from(visible && now_live);
                }
            }
        }
        for (id, page) in homes {
            // Üst sayfası bugün onun altına taşınmışsa en üst düzeye konur.
            if write
                .put(Table::Pages, id, &only(page, &["parent"]))
                .is_err()
            {
                let top = Map::from_iter([("parent".to_owned(), Value::Null)]);
                write.put(Table::Pages, id, &top)?;
            }
        }
        for (table, records) in [
            (Table::Comments, &backup.comments),
            (Table::Versions, &backup.versions),
        ] {
            for record in records {
                if new.contains(text_of(record, "page")?) {
                    write.put(table, text_of(record, "id")?, &without(record, &["id"]))?;
                }
            }
        }
        for record in &backup.chats {
            let id = text_of(record, "id")?;
            if !exists(&tx, "chats", id)? {
                write.put(Table::Chats, id, &without(record, &["id"]))?;
            }
        }
        for (id, value) in &backup.settings {
            let own = OWN_LOOK.contains(&id.as_str());
            if used && own || keeps_home && id == "homeHidden" {
                continue;
            }
            let Some(value) = harmless(id, value) else {
                continue;
            };
            if own || !exists(&tx, "settings", id)? {
                let set = Map::from_iter([("value".to_owned(), value)]);
                write.put(Table::Settings, id, &set)?;
            }
        }
        if !used {
            done.space = brought(&tx, &backup)?;
        }
        tx.execute(
            "UPDATE meta SET value = ?1 WHERE key = 'rev'",
            [rev.to_string()],
        )?;
        tx.commit()?;
        Ok(done)
    }

    /// Dosya diskte duruyor; kaydı silinmişse yeniden yazılır.
    fn know_file(&self, file: &FileRow) -> Result<()> {
        self.db.execute(
            "INSERT OR IGNORE INTO files VALUES (?1, ?2, ?3, ?4, ?5)",
            params![file.id, file.name, file.mime, file.size as i64, now()],
        )?;
        Ok(())
    }

    fn file_from(
        &self,
        file: &FileRow,
        zip: Option<&mut ZipArchive<BufReader<File>>>,
    ) -> Option<Vec<u8>> {
        let mut bytes = Vec::new();
        match (&file.path, zip) {
            (Some(path), Some(zip)) => zip
                .by_name(path)
                .ok()?
                .take(MAX_FILE_SIZE as u64 + 1)
                .read_to_end(&mut bytes)
                .ok()?,
            _ => File::open(self.dir.join("backups/files").join(&file.id))
                .ok()?
                .read_to_end(&mut bytes)
                .ok()?,
        };
        // Bozulmuş ya da değiştirilmiş dosya, asıl dosyanın yerine geçmesin.
        (digest(&bytes) == file.id).then_some(bytes)
    }

    /// Bir günden eski olup hiçbir sayfada, geçmişte ve çöpte geçmeyen eşzamanlı içerikler.
    fn loose_synced(&self) -> Result<Vec<String>> {
        // Web'den daha inmemiş bir yazıda geçiyor olabilir; hepsi inmeden hiçbiri boşta sayılmaz.
        // Daha yeni sürümün kayıtlarında bu anlaşılamaz.
        if tables::is_newer(&self.db)? {
            return Ok(vec![]);
        }
        if tables::is_linked(&self.db)?
            && self.db.query_row(
                "SELECT EXISTS (SELECT 1 FROM cloud_contents WHERE wanted > 0)",
                [],
                |r| r.get(0),
            )?
        {
            return Ok(vec![]);
        }
        // Bağlantı tablosu çoğunu hemen eler; yalnız kalanlar için bütün yazılara bakılır.
        let mut query = self.db.prepare(
            "SELECT id FROM pages p WHERE kind = 'synced' AND changed_at < ?1
             AND NOT EXISTS (SELECT 1 FROM links l WHERE l.target = p.id AND l.source <> p.id)
             AND NOT EXISTS (SELECT 1 FROM contents c WHERE c.page <> p.id AND instr(c.content, p.id))
             AND NOT EXISTS (SELECT 1 FROM versions v WHERE v.page <> p.id AND instr(v.content, p.id))",
        )?;
        let ids = query.query_map([now() - LOOSE_AGE], |r| r.get(0))?;
        Ok(ids.collect::<rusqlite::Result<_>>()?)
    }

    /// Temizlenecek bir şey var mı? Bütün yazıları okur ama yazmayı bekletmez.
    pub fn needs_clean(&self) -> Result<bool> {
        if !self.loose_synced()?.is_empty() {
            return Ok(true);
        }
        let tx = self.db.unchecked_transaction()?;
        Ok(!loose_files(&tx)?.is_empty())
    }

    /// Hiçbir sayfada, geçmişte ve çöpte kalmamış eşzamanlı içerikleri ve dosyaları siler.
    /// Yalnız açılışta çağrılır: açık oturumda geri alma onları yeniden isteyebilir.
    pub fn clean(&mut self) -> Result<()> {
        let synced = self.loose_synced()?;
        if !synced.is_empty() {
            self.apply(&[Op::Erase {
                table: Table::Pages,
                ids: synced,
            }])?;
        }
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let loose = loose_files(&tx)?;
        for id in &loose {
            tx.execute("DELETE FROM files WHERE id = ?1", [id])?;
        }
        tx.commit()?;
        for id in loose {
            let _ = fs::remove_file(self.file_path(&id)?);
        }
        Ok(())
    }
}

/// Bir günden eski olup hiçbir yerde geçmeyen dosyalar.
fn loose_files(tx: &rusqlite::Transaction) -> Result<Vec<String>> {
    let mut loose: Vec<String> = {
        let mut query = tx.prepare("SELECT id FROM files WHERE created_at < ?1")?;
        let ids = query.query_map([now() - LOOSE_AGE], |r| r.get(0))?;
        ids.collect::<rusqlite::Result<_>>()?
    };
    if !loose.is_empty() {
        let mut used = BTreeSet::new();
        used_files(tx, None, &mut used)?;
        loose.retain(|id| !used.contains(id));
    }
    Ok(loose)
}

/// Alınmış günlük yedekler, en yenisi başta.
pub fn days(dir: &Path) -> Result<Vec<Day>> {
    let folder = dir.join("backups");
    if !folder.exists() {
        return Ok(vec![]);
    }
    let mut days = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let name = entry.file_name();
        if let Some(day) = name.to_str().and_then(|name| name.strip_suffix(".zip")) {
            if is_day(day) {
                days.push(Day {
                    day: day.into(),
                    size: entry.metadata()?.len(),
                });
            }
        }
    }
    days.sort_by(|a, b| b.day.cmp(&a.day));
    Ok(days)
}

fn is_day(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

/// Zip'in içindeki dosyalara yazılacak yerel saat.
fn local_time(db: &Connection) -> Result<DateTime> {
    let part = |format: &str| -> rusqlite::Result<u16> {
        db.query_row(
            "SELECT CAST(strftime(?1, 'now', 'localtime') AS INTEGER)",
            [format],
            |r| r.get(0),
        )
    };
    let [month, day, hour, minute, second] = ["%m", "%d", "%H", "%M", "%S"].map(part);
    Ok(DateTime::from_date_and_time(
        part("%Y")?,
        month? as u8,
        day? as u8,
        hour? as u8,
        minute? as u8,
        second? as u8,
    )
    .unwrap_or_default())
}

fn squeezed(at: DateTime) -> SimpleFileOptions {
    SimpleFileOptions::default()
        .last_modified_time(at)
        .compression_method(CompressionMethod::Deflated)
        .large_file(true)
}

fn write_data(zip: &mut ZipWriter<BufWriter<File>>, backup: &Backup, at: DateTime) -> Result<()> {
    zip.start_file(DATA, squeezed(at)).map_err(broken)?;
    serde_json::to_writer(&mut *zip, backup).map_err(broken)
}

/// Önce yanına yazar; yarım kalan yedek, sağlam bir yedek gibi görünmez.
fn write_zip(
    path: &Path,
    fill: impl FnOnce(&mut ZipWriter<BufWriter<File>>) -> Result<()>,
) -> Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let part = path.with_extension("yaziliyor");
    let written = (|| {
        let mut zip = ZipWriter::new(BufWriter::new(File::create(&part)?));
        fill(&mut zip)?;
        let file = zip
            .finish()
            .map_err(broken)?
            .into_inner()
            .map_err(|e| broken(e.error()))?;
        file.sync_all()?;
        fs::rename(&part, path)?;
        Ok(())
    })();
    if written.is_err() {
        let _ = fs::remove_file(&part);
    }
    written
}

type Zip = ZipArchive<BufReader<File>>;

/// Zip'i ya da içinden çıkarılmış `mindfern.json` dosyasını okur.
fn read(file: File) -> Result<(Backup, Option<Zip>)> {
    let mut file = BufReader::new(file);
    let mut start = [0; 2];
    let zipped = file.read_exact(&mut start).is_ok() && &start == b"PK";
    file.rewind()?;
    let (backup, zip): (Backup, _) = if zipped {
        let mut zip = ZipArchive::new(file).map_err(|_| not_a_backup())?;
        // Zip'i elle açıp yeniden sıkıştıran biri dosyaları bir klasörün içine koyabilir.
        let name = zip
            .file_names()
            .flatten()
            .map(|name| name.into_owned())
            .find(|name| name == DATA || name.ends_with(&format!("/{DATA}")))
            .ok_or_else(not_a_backup)?;
        let mut backup: Backup = {
            let data = zip.by_name(&name).map_err(|_| not_a_backup())?;
            serde_json::from_reader(BufReader::new(data)).map_err(|_| not_a_backup())?
        };
        let folder = name.strip_suffix(DATA).unwrap_or_default();
        for path in backup.files.iter_mut().filter_map(|f| f.path.as_mut()) {
            path.insert_str(0, folder);
        }
        (backup, Some(zip))
    } else {
        let backup = serde_json::from_reader(file).map_err(|_| not_a_backup())?;
        (backup, None)
    };
    if backup.app != "mindfern" {
        return Err(not_a_backup());
    }
    if backup.v > FORMAT {
        return Err(StoreError {
            kind: ErrorKind::TooNew,
            message: "yedek daha yeni bir sürümle alınmış".into(),
        });
    }
    Ok((backup, zip))
}

/// Yedekte olup bu alanın ayarlarına yazılamayanlar. Alanın kendi görünümü ya da türü varsa ortak olan zaten görünmezdi.
/// `server/src/backup.ts` ile aynıdır.
fn brought(tx: &rusqlite::Transaction, backup: &Backup) -> Result<Option<Value>> {
    let now = |id: &str| -> Result<Value> {
        let text: Option<String> = tx
            .query_row("SELECT value FROM settings WHERE id = ?1", [id], |r| {
                r.get(0)
            })
            .optional()?;
        text.map_or(Ok(Value::Null), parse)
    };
    let kind = backup.settings.get("spaceKind");
    let mut found = Map::new();
    for key in ["name", "icon"] {
        if let Some(value) = backup.space.get(key) {
            found.insert(key.into(), value.clone());
        }
    }
    // "Boş" türünün kendi rengi yoktur, menüsü vardır.
    let plain = kind.is_none_or(|kind| kind["kind"] == json!("blank"));
    let own = now("spaceLook")?;
    let bare = own.as_object().is_none_or(Map::is_empty);
    for (id, wanted) in [
        ("look", plain && bare),
        (
            "sidebarHidden",
            kind.is_none() && !now("spaceSidebar")?.is_array(),
        ),
    ] {
        if let Some(value) = backup.settings.get(id).filter(|_| wanted) {
            found.insert(id.into(), value.clone());
        }
    }
    Ok((!found.is_empty()).then_some(Value::Object(found)))
}

/// Yedek başkasından gelmiş olabilir: bağlı uygulamaların izinleri alınmaz, eklentiler kapalı ve
/// "her seferinde sor" olarak, asistanın kendiliğinden yaptığı işler kapalı gelir.
/// `server/src/backup.ts` ile aynıdır.
fn harmless(id: &str, value: &Value) -> Option<Value> {
    match id {
        "access" => None,
        "routines" => {
            let list = value.as_array()?.iter().filter_map(Value::as_object);
            Some(list.map(switched_off).collect())
        }
        "brain" => value.as_object().map(switched_off),
        "plugs" => {
            let mut plugs = value.as_object()?.clone();
            let servers = plugs.get("servers")?.as_array()?.iter();
            let servers = servers
                .filter_map(Value::as_object)
                .cloned()
                .map(|mut one| {
                    one.insert("on".into(), false.into());
                    one.insert("ask".into(), "always".into());
                    Value::Object(one)
                });
            let servers = servers.collect();
            plugs.insert("servers".into(), servers);
            Some(Value::Object(plugs))
        }
        _ => Some(value.clone()),
    }
}

fn switched_off(record: &Record) -> Value {
    let mut record = record.clone();
    record.insert("on".into(), false.into());
    Value::Object(record)
}

fn text_of<'a>(record: &'a Record, key: &str) -> Result<&'a str> {
    record
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(not_a_backup)
}

fn only(record: &Record, keys: &[&str]) -> Record {
    keys.iter()
        .filter_map(|key| Some(((*key).to_owned(), record.get(*key)?.clone())))
        .collect()
}

fn without(record: &Record, keys: &[&str]) -> Record {
    record
        .iter()
        .filter(|(key, _)| !keys.contains(&key.as_str()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect()
}

fn exists(tx: &Transaction, table: &str, id: &str) -> Result<bool> {
    Ok(tx.query_row(
        &format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?1)"),
        [id],
        |r| r.get(0),
    )?)
}
