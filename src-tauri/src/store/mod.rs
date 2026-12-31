//! Notların durduğu SQLite dosyası ve ek dosyaları.
//! Her değişiklik [`Store::apply`] ile, ya bütünüyle ya da hiç yazılmaz.

pub mod backup;
mod error;
mod fold;
pub mod mirror;
pub mod place;
mod search;
pub mod spaces;

use crate::cloud::tables;
use rusqlite::{params, types::Value as Sql, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub use error::{ErrorKind, Result, StoreError};
pub use fold::fold;
pub use search::{Hit, Mention, Narrow, OpenTask, RecentNote, What};

const DB_NAME: &str = "mindfern.db";
/// Yeni bir sürüm gerektiğinde sona eklenir; eski satırlar değişmez.
const MIGRATIONS: &[&str] = &[include_str!("schema.sql")];
/// Sayfanın eski hâli en çok bu sıklıkta kendiliğinden saklanır.
const VERSION_GAP: i64 = 10 * 60 * 1000;
const VERSIONS_KEPT: i64 = 40;
pub const MAX_FILE_SIZE: usize = 25 * 1024 * 1024;

pub struct Store {
    db: Connection,
    dir: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Table {
    Pages,
    Comments,
    Versions,
    Chats,
    Settings,
}

#[derive(Clone, Copy)]
enum Column {
    Text,
    OptionalText,
    Json,
    Flag,
    Time,
    OptionalTime,
}

impl Table {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Table::Pages => "pages",
            Table::Comments => "comments",
            Table::Versions => "versions",
            Table::Chats => "chats",
            Table::Settings => "settings",
        }
    }

    pub(crate) fn knows(self, column: &str) -> bool {
        self.columns().iter().any(|known| known.0 == column)
    }
    /// Dışarıdan değiştirilebilen sütunlar. Listede olmayan ad reddedilir.
    fn columns(self) -> &'static [(&'static str, Column)] {
        use Column::*;
        match self {
            Table::Pages => &[
                ("kind", Text),
                ("title", Text),
                ("icon", Json),
                ("cover", Json),
                ("parent", OptionalText),
                ("position", Text),
                ("props", Json),
                ("fields", Json),
                ("views", Json),
                ("style", Json),
                ("pinned", Flag),
                ("locked", Flag),
                ("template", Flag),
                ("created_at", Time),
                ("edited_at", Time),
                ("trashed_at", OptionalTime),
            ],
            Table::Comments => &[
                ("page", Text),
                ("parent", OptionalText),
                ("anchor", Json),
                ("text", Text),
                ("created_at", Time),
                ("resolved_at", OptionalTime),
            ],
            Table::Versions => &[
                ("page", Text),
                ("title", Text),
                ("content", Json),
                ("created_at", Time),
            ],
            Table::Chats => &[
                ("title", Text),
                ("page", OptionalText),
                ("messages", Json),
                ("created_at", Time),
                ("edited_at", Time),
            ],
            Table::Settings => &[("value", Json)],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub block: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Op {
    /// Kaydı oluşturur veya yalnız verilen alanlarını değiştirir.
    Put {
        table: Table,
        id: String,
        set: Map<String, Value>,
    },
    /// Sayfanın içeriğini ve ondan çıkarılan bağlantı, iş ve arama bilgisini birlikte yazar.
    Content {
        id: String,
        content: Value,
        text: String,
        links: Vec<String>,
        tasks: Vec<Task>,
    },
    /// Sayfanın şu anki hâlini, süreye bakmadan geçmişine ekler.
    Keep { id: String },
    /// Kalıcı siler.
    Erase { table: Table, ids: Vec<String> },
}

/// Arayüzden gelen işlem. Hesaba bağlı alanda, yazanın üstüne yazdığını sandığı hâli de söyler.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeenOp {
    #[serde(flatten)]
    pub op: Op,
    /// Değişen alanların yazandaki eski değerleri.
    #[serde(default)]
    pub was: Option<Map<String, Value>>,
    /// Yazanın okuduğu içeriğin numarası ([`Store::content_seen`]).
    #[serde(default)]
    pub base: Option<i64>,
    /// O numarayı veren web defterinin kimliği; başka deftere bağlanınca eski numara sayılmaz.
    #[serde(default)]
    pub born: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Snapshot {
    pub pages: Vec<Map<String, Value>>,
    pub settings: Map<String, Value>,
    /// Hangi alanın notları olduğu; yazarken geri verilir.
    pub space: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileInfo {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: usize,
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

impl Store {
    pub fn open(dir: &Path) -> Result<Self> {
        fs::create_dir_all(dir.join("files"))?;
        let path = dir.join(DB_NAME);
        let mut db = Connection::open(&path)?;
        db.busy_timeout(std::time::Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "FULL")?;
        db.pragma_update(None, "foreign_keys", true)?;

        check(&db)?;
        migrate(&mut db, dir)?;
        Ok(Self {
            db,
            dir: dir.to_owned(),
        })
    }

    /// Okunamayan veri dosyasını silmeden kenara koyar ve boş bir depo açar.
    pub fn start_fresh(dir: &Path) -> Result<Self> {
        let stamp = now();
        for suffix in ["", "-wal", "-shm"] {
            let from = dir.join(format!("{DB_NAME}{suffix}"));
            if from.exists() {
                fs::rename(
                    from,
                    dir.join(format!("mindfern-okunamayan-{stamp}.db{suffix}")),
                )?;
            }
        }
        Self::open(dir)
    }

    /// Sayfa içerikleri dışında, arayüzün açılışta gerek duyduğu her şey.
    pub fn snapshot(&self) -> Result<Snapshot> {
        let mut settings = Map::new();
        let mut query = self.db.prepare("SELECT id, value FROM settings")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            settings.insert(row.get(0)?, parse(row.get(1)?)?);
        }
        Ok(Snapshot {
            pages: self.records(Table::Pages, None)?,
            settings,
            space: String::new(),
        })
    }

    pub fn page_records(&self, table: Table, page: &str) -> Result<Vec<Map<String, Value>>> {
        if !matches!(table, Table::Comments | Table::Versions | Table::Chats) {
            return Err(StoreError::invalid("bu tablo sayfaya göre okunmaz"));
        }
        self.records(table, Some(page))
    }

    /// Asistanla yapılan bütün sohbetler.
    pub fn chats(&self) -> Result<Vec<Map<String, Value>>> {
        self.records(Table::Chats, None)
    }

    fn records(&self, table: Table, page: Option<&str>) -> Result<Vec<Map<String, Value>>> {
        records(&self.db, table, page.map(|page| ("page", page)))
    }

    pub fn content(&self, page: &str) -> Result<Option<Value>> {
        let text: Option<String> = self
            .db
            .query_row(
                "SELECT content FROM contents WHERE page = ?1",
                [page],
                |r| r.get(0),
            )
            .optional()?;
        // Web'de yazısı olan ama daha inmemiş sayfa boş gösterilmez: boş hâli kaydedilip asıl yazının üstüne giderdi.
        if text.is_none()
            && tables::is_linked(&self.db)?
            && tables::or_plain(&self.db, tables::is_awaited(&self.db, page), || false)?
        {
            return Err(tables::awaited());
        }
        text.map(parse).transpose()
    }

    /// İçerik ve web'den en son alınan hâlinin numarası; yazarken `base` olarak geri verilir.
    pub fn content_seen(&self, page: &str) -> Result<(Option<Value>, i64, String)> {
        let content = self.content(page)?;
        let (taken, born) = tables::seen(&self.db, page)?;
        Ok((content, taken, born))
    }

    /// Bütün işlemleri tek seferde yazar. Biri bile olmazsa hiçbiri yazılmaz.
    pub fn apply(&mut self, ops: &[Op]) -> Result<()> {
        self.write_all(ops.iter().map(|op| (op, None, None)))
    }

    /// `apply` gibi; hesaba bağlı alanda, yazanın görmediği bir hâlin üstüne yazılırsa o hâl saklanır.
    pub fn apply_seen(&mut self, ops: &[SeenOp]) -> Result<()> {
        self.write_all(
            ops.iter()
                .map(|one| (&one.op, one.was.as_ref(), one.base.zip(one.born.as_deref()))),
        )
    }

    fn write_all<'a>(
        &mut self,
        ops: impl Iterator<
                Item = (
                    &'a Op,
                    Option<&'a Map<String, Value>>,
                    Option<(i64, &'a str)>,
                ),
            > + Clone,
    ) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let device: String =
            tx.query_row("SELECT value FROM meta WHERE key = 'device'", [], |r| {
                r.get(0)
            })?;
        let mut rev: i64 = tx.query_row(
            "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'",
            [],
            |r| r.get(0),
        )?;
        let erased: Vec<&String> = ops
            .clone()
            .filter_map(|(op, ..)| match op {
                Op::Erase {
                    table: Table::Pages,
                    ids,
                } => Some(ids),
                _ => None,
            })
            .flatten()
            .collect();
        let mut loose = BTreeSet::new();
        for page in erased {
            used_files(&tx, Some(page), &mut loose)?;
        }
        let linked = tables::is_linked(&tx)?;
        for (op, was, base) in ops {
            rev += 1;
            let writer = Writer {
                tx: &tx,
                rev,
                time: now(),
                device: &device,
            };
            match (linked, op) {
                (true, Op::Content { id, content, .. }) => {
                    let done = tables::before_content(&writer, id, content, base);
                    tables::or_plain(&tx, done, || ())?;
                    writer.write(op)?;
                }
                (true, Op::Put { table, id, set }) => {
                    let done = tables::before_put(&writer, *table, id, set, was);
                    let set = tables::or_plain(&tx, done, || set.clone())?;
                    writer.put(*table, id, &set)?;
                }
                _ => writer.write(op)?,
            }
        }
        tx.execute(
            "UPDATE meta SET value = ?1 WHERE key = 'rev'",
            [rev.to_string()],
        )?;
        if !loose.is_empty() {
            let mut used = BTreeSet::new();
            used_files(&tx, None, &mut used)?;
            loose.retain(|id| !used.contains(id));
            for id in &loose {
                tx.execute("DELETE FROM files WHERE id = ?1", [id])?;
            }
        }
        tx.commit()?;
        // Kalıcı silinen sayfanın, başka yerde geçmeyen dosyaları diskten de gider.
        for id in loose {
            let _ = fs::remove_file(self.file_path(&id)?);
        }
        Ok(())
    }

    /// Eşitlemenin yazdıkları: hepsi tek numarayla, ya bütünüyle ya da hiç.
    pub(crate) fn transact<T>(&mut self, work: impl FnOnce(&Writer) -> Result<T>) -> Result<T> {
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let (device, rev): (String, i64) = tx.query_row(
            "SELECT d.value, CAST(r.value AS INTEGER) + 1 FROM meta d, meta r WHERE d.key = 'device' AND r.key = 'rev'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let done = work(&Writer {
            tx: &tx,
            rev,
            time: now(),
            device: &device,
        })?;
        tx.execute(
            "UPDATE meta SET value = ?1 WHERE key = 'rev'",
            [rev.to_string()],
        )?;
        tx.commit()?;
        Ok(done)
    }

    /// Dosyayı içeriğinin özetiyle saklar; aynı dosya ikinci kez yer kaplamaz.
    pub fn add_file(&mut self, name: &str, mime: &str, bytes: &[u8]) -> Result<FileInfo> {
        if bytes.len() > MAX_FILE_SIZE {
            return Err(StoreError::invalid("dosya 25 MB sınırını aşıyor"));
        }
        let id = digest(bytes);
        let path = self.file_path(&id)?;
        if fs::metadata(&path).map_or(true, |m| m.len() != bytes.len() as u64) {
            write_whole(&path, bytes)?;
        }
        self.db.execute(
            "INSERT INTO files VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (id) DO UPDATE SET created_at = excluded.created_at",
            params![id, name, mime, bytes.len() as i64, now()],
        )?;
        Ok(FileInfo {
            id,
            name: name.into(),
            mime: mime.into(),
            size: bytes.len(),
        })
    }

    /// Dosyanın diskteki yeri ve türü.
    pub fn file(&self, id: &str) -> Result<Option<(PathBuf, String)>> {
        let path = self.file_path(id)?;
        let mime = self
            .db
            .query_row("SELECT mime FROM files WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        Ok(mime.map(|mime| (path, mime)))
    }

    pub fn file_path(&self, id: &str) -> Result<PathBuf> {
        if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(StoreError::invalid("geçersiz dosya kimliği"));
        }
        Ok(self.dir.join("files").join(id))
    }

    #[doc(hidden)]
    pub fn connection(&self) -> &Connection {
        &self.db
    }
}

/// Bir sayfada veya bütün depoda adı geçen dosyalar. Yeni bir yerde dosya kullanılırsa
/// buraya da eklenmeli; yoksa kullanılan dosya silinebilir.
fn used_files(tx: &Transaction, page: Option<&str>, found: &mut BTreeSet<String>) -> Result<()> {
    let sources: &[(&str, &str)] = &[
        ("SELECT coalesce(icon, '') || ' ' || coalesce(cover, '') || ' ' || coalesce(props, '') || ' ' || coalesce(fields, '') || ' ' || coalesce(views, '') || ' ' || coalesce(style, '') FROM pages", "id"),
        ("SELECT content FROM contents", "page"),
        ("SELECT content FROM versions", "page"),
        ("SELECT coalesce(anchor, '') || ' ' || text FROM comments", "page"),
        ("SELECT messages FROM chats", ""),
        ("SELECT value FROM settings", ""),
    ];
    for (sql, column) in sources {
        let sql = match page {
            Some(_) if column.is_empty() => continue,
            Some(_) => format!("{sql} WHERE {column} = ?1"),
            None => (*sql).to_owned(),
        };
        let mut query = tx.prepare(&sql)?;
        let mut rows = query.query(rusqlite::params_from_iter(page))?;
        while let Some(row) = rows.next()? {
            let text: String = row.get(0)?;
            found.extend(
                text.split(|c: char| !c.is_ascii_alphanumeric())
                    .filter(|word| word.len() == 64 && word.bytes().all(|b| b.is_ascii_hexdigit()))
                    .map(str::to_owned),
            );
        }
    }
    Ok(())
}

/// Tablonun bütün kayıtları ya da verilen sütunu verilen değerde olanlar.
pub(crate) fn records(
    db: &Connection,
    table: Table,
    only: Option<(&'static str, &str)>,
) -> Result<Vec<Map<String, Value>>> {
    let columns = table.columns();
    let names: Vec<_> = columns.iter().map(|c| c.0).collect();
    let filter = only.map_or(String::new(), |(column, _)| format!("WHERE {column} = ?1"));
    let order = match table {
        Table::Pages => "position, id",
        Table::Settings => "id",
        _ => "created_at, id",
    };
    let sql = format!(
        "SELECT id, {} FROM {} {filter} ORDER BY {order}",
        names.join(", "),
        table.name()
    );
    let mut query = db.prepare(&sql)?;
    let mut rows = query.query(rusqlite::params_from_iter(only.map(|(_, value)| value)))?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut record = Map::new();
        record.insert("id".into(), Value::String(row.get(0)?));
        for (i, (name, column)) in columns.iter().enumerate() {
            let value = match (row.get::<_, Sql>(i + 1)?, column) {
                (Sql::Null, _) => Value::Null,
                (Sql::Text(text), Column::Json) => parse(text)?,
                (Sql::Text(text), _) => Value::String(text),
                (Sql::Integer(n), Column::Flag) => Value::Bool(n != 0),
                (Sql::Integer(n), _) => n.into(),
                _ => {
                    return Err(StoreError {
                        kind: ErrorKind::Corrupt,
                        message: format!("{name} okunamadı"),
                    })
                }
            };
            record.insert((*name).into(), value);
        }
        out.push(record);
    }
    Ok(out)
}

pub(crate) struct Writer<'a> {
    pub tx: &'a Transaction<'a>,
    pub rev: i64,
    pub time: i64,
    pub device: &'a str,
}

impl Writer<'_> {
    fn write(&self, op: &Op) -> Result<()> {
        match op {
            Op::Put { table, id, set } => self.put(*table, id, set),
            Op::Content {
                id,
                content,
                text,
                links,
                tasks,
            } => self.content(id, content, text, links, tasks),
            Op::Keep { id } => self.keep(id, None),
            Op::Erase { table, ids } => ids.iter().try_for_each(|id| self.erase(*table, id)),
        }
    }

    pub(crate) fn put(&self, table: Table, id: &str, set: &Map<String, Value>) -> Result<()> {
        if id.is_empty() {
            return Err(StoreError::invalid("kimlik boş olamaz"));
        }
        let name = table.name();
        let mut assigned = vec![
            "rev = ?2".to_string(),
            "changed_at = ?3".into(),
            "device = ?4".into(),
        ];
        let mut values = vec![
            Sql::Text(id.into()),
            Sql::Integer(self.rev),
            Sql::Integer(self.time),
            Sql::Text(self.device.into()),
        ];
        for (key, value) in set {
            let column =
                table.columns().iter().find(|c| c.0 == key).ok_or_else(|| {
                    StoreError::invalid(format!("{name} tablosunda {key} alanı yok"))
                })?;
            values.push(
                to_sql(column.1, value)
                    .ok_or_else(|| StoreError::invalid(format!("{key} değeri uygun değil")))?,
            );
            assigned.push(format!("{key} = ?{}", values.len()));
        }
        self.tx.execute(
            &format!("INSERT INTO {name} (id) VALUES (?1) ON CONFLICT (id) DO NOTHING"),
            [id],
        )?;
        self.tx.execute(
            &format!("UPDATE {name} SET {} WHERE id = ?1", assigned.join(", ")),
            rusqlite::params_from_iter(values),
        )?;
        self.tx
            .execute("DELETE FROM erased WHERE kind = ?1 AND id = ?2", [name, id])?;

        if table == Table::Pages {
            if set.get("parent").is_some_and(|p| !p.is_null()) {
                self.reject_loop(id)?;
            }
            if set.contains_key("title") {
                self.index(id)?;
            }
        }
        Ok(())
    }

    /// Sayfa kendi alt sayfasının içine taşınamaz; yoksa ağaçtan kaybolur.
    fn reject_loop(&self, id: &str) -> Result<()> {
        let looped: bool = self.tx.query_row(
            "WITH RECURSIVE up (id) AS (
               SELECT parent FROM pages WHERE id = ?1
               UNION SELECT p.parent FROM pages p JOIN up ON p.id = up.id
             ) SELECT EXISTS (SELECT 1 FROM up WHERE id = ?1)",
            [id],
            |r| r.get(0),
        )?;
        if looped {
            return Err(StoreError::invalid("sayfa kendi içine taşınamaz"));
        }
        Ok(())
    }

    pub(crate) fn content(
        &self,
        id: &str,
        content: &Value,
        text: &str,
        links: &[String],
        tasks: &[Task],
    ) -> Result<()> {
        let next = content.to_string();
        let planted = self.is_planted(id, &next)?;
        self.keep(id, Some(content))?;
        self.tx.execute(
            "INSERT INTO contents VALUES (?1, ?2, ?3)
             ON CONFLICT (page) DO UPDATE SET content = excluded.content, text = excluded.text",
            params![id, next, text],
        )?;
        self.tx
            .execute("DELETE FROM links WHERE source = ?1", [id])?;
        for target in links {
            self.tx
                .execute("INSERT OR IGNORE INTO links VALUES (?1, ?2)", [id, target])?;
        }
        self.tx.execute("DELETE FROM tasks WHERE page = ?1", [id])?;
        for task in tasks {
            self.tx.execute(
                "INSERT INTO tasks VALUES (?1, ?2, ?3, ?4)",
                params![id, task.block, task.text, task.done],
            )?;
        }
        self.tx.execute(
            "UPDATE pages SET edited_at = iif(?5, edited_at, ?2), changed_at = ?2, rev = ?3, device = ?4 WHERE id = ?1",
            params![id, self.time, self.rev, self.device, planted],
        )?;
        self.index(id)
    }

    /// Yazılan, başlangıç örneğinin kendi yazısı mı? Alanla ilk kez gelir ya da yeniden denenince aynısı gelir; kişi yazmış
    /// sayılmaz, düzenlenme anı değişmez. `text`: örnek yazısıyla geldi (`src/samples/starter.ts`). `server/src/store.ts` ile aynı.
    fn is_planted(&self, id: &str, next: &str) -> Result<bool> {
        let found = self.tx.query_row(
            "SELECT coalesce(content = ?2, 1) FROM pages LEFT JOIN contents ON page = id
             WHERE id = ?1 AND json_extract(style, '$.starter.id') = id AND json_extract(style, '$.starter.text') = 1",
            [id, next],
            |r| r.get(0),
        );
        Ok(found.optional()?.unwrap_or(false))
    }

    /// Yerine `next` gelecek içeriği geçmişe ekler. `next` yoksa son sürümün zamanına bakılmaz.
    pub(crate) fn keep(&self, id: &str, next: Option<&Value>) -> Result<()> {
        let old: Option<(String, String, i64, bool)> = self
            .tx
            .query_row(
                "SELECT title, content, edited_at, text = '' AND length(content) < 200
                 FROM contents JOIN pages ON id = page WHERE page = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((title, content, edited_at, wordless)) = old else {
            return Ok(());
        };
        // Yeni açılmış boş sayfanın saklanacak bir hâli yok.
        if wordless && serde_json::from_str(&content).is_ok_and(|content| is_blank(&content)) {
            return Ok(());
        }
        let last: Option<(String, i64)> = self
            .tx
            .query_row(
                "SELECT content, changed_at FROM versions WHERE page = ?1
                 ORDER BY changed_at DESC, rev DESC LIMIT 1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((known, time)) = &last {
            // Saat geri alınmışsa aradaki süre eksi çıkar; o zaman da saklanır.
            let soon = (0..VERSION_GAP).contains(&(self.time - time));
            if *known == content || (next.is_some() && soon) {
                return Ok(());
            }
        }
        // Yazıya çevrilmiş hâller karşılaştırılır; değerin kendisi yazıyla hiç eşit çıkmaz.
        if next
            .map(ToString::to_string)
            .is_some_and(|next| next == content)
        {
            return Ok(());
        }
        let version: String = self
            .tx
            .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
        self.add_version(&version, id, &title, &content, edited_at)
    }

    pub(crate) fn add_version(
        &self,
        id: &str,
        page: &str,
        title: &str,
        content: &str,
        time: i64,
    ) -> Result<()> {
        self.tx.execute(
            "INSERT OR IGNORE INTO versions (id, page, title, content, created_at, rev, changed_at, device)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![id, page, title, content, time, self.rev, self.time, self.device],
        )?;
        // Eklenme sırasına bakılır: yedekten gelen çok eski bir hâl hemen silinmesin.
        self.tx.execute(
            "DELETE FROM versions WHERE page = ?1 AND id NOT IN (
               SELECT id FROM versions WHERE page = ?1 ORDER BY changed_at DESC, rev DESC LIMIT ?2)",
            params![page, VERSIONS_KEPT],
        )?;
        Ok(())
    }

    fn index(&self, id: &str) -> Result<()> {
        let (n, title, text): (i64, String, String) = self.tx.query_row(
            "SELECT n, title, coalesce(text, '') FROM pages LEFT JOIN contents ON page = id WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        self.tx
            .execute("DELETE FROM search WHERE rowid = ?1", [n])?;
        self.tx.execute(
            "INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)",
            params![n, fold(&title), fold(&text)],
        )?;
        Ok(())
    }

    pub(crate) fn erase(&self, table: Table, id: &str) -> Result<()> {
        let name = table.name();
        if table == Table::Pages {
            self.tx.execute(
                "DELETE FROM search WHERE rowid = (SELECT n FROM pages WHERE id = ?1)",
                [id],
            )?;
        }
        self.tx
            .execute(&format!("DELETE FROM {name} WHERE id = ?1"), [id])?;
        self.tx.execute(
            "INSERT OR REPLACE INTO erased VALUES (?1, ?2, ?3, ?4, ?5)",
            params![name, id, self.rev, self.time, self.device],
        )?;
        Ok(())
    }
}

fn to_sql(column: Column, value: &Value) -> Option<Sql> {
    Some(match (column, value) {
        (Column::Json, Value::Null) => Sql::Null,
        (Column::Json, value) => Sql::Text(value.to_string()),
        (Column::OptionalText | Column::OptionalTime, Value::Null) => Sql::Null,
        (Column::Text | Column::OptionalText, Value::String(text)) => Sql::Text(text.clone()),
        (Column::Flag, Value::Bool(flag)) => Sql::Integer(i64::from(*flag)),
        (Column::Time | Column::OptionalTime, Value::Number(n)) => Sql::Integer(n.as_i64()?),
        _ => return None,
    })
}

/// Sayfada hiçbir şey yok mu? Resim, bağlantı, çizim gibi yazısız içerik boş değildir;
/// tanınmayan her şey de dolu sayılır. `server/src/store.ts` içindeki `isBlank` ile aynıdır.
fn is_blank(content: &Value) -> bool {
    let Some(content) = content.as_object() else {
        return content.is_null();
    };
    content.get("v").and_then(Value::as_f64) == Some(1.0)
        && content.iter().all(|(key, value)| match key.as_str() {
            "v" | "paper" | "height" => true,
            "blocks" => all_of(value, is_blank_block),
            "items" | "strokes" => all_of(value, |_| false),
            "sheets" => all_of(value, |sheet| {
                sheet["cells"].as_object().is_some_and(Map::is_empty)
            }),
            _ => false,
        })
}

fn is_blank_block(block: &Value) -> bool {
    const WRITTEN: [&str; 8] = [
        "text", "heading", "bullet", "number", "todo", "toggle", "quote", "code",
    ];
    const LOOKS: [&str; 7] = [
        "color",
        "background",
        "align",
        "level",
        "done",
        "start",
        "language",
    ];
    block.as_object().is_some_and(|block| {
        block.iter().all(|(key, value)| match key.as_str() {
            "id" => true,
            "type" => value.as_str().is_some_and(|kind| WRITTEN.contains(&kind)),
            "props" => value
                .as_object()
                .is_some_and(|props| props.keys().all(|name| LOOKS.contains(&name.as_str()))),
            "content" => all_of(value, |piece| {
                piece["text"]
                    .as_str()
                    .is_some_and(|text| text.bytes().all(|b| b == b' '))
            }),
            "children" => all_of(value, is_blank_block),
            _ => false,
        })
    })
}

fn all_of(list: &Value, test: impl Fn(&Value) -> bool) -> bool {
    list.as_array().is_some_and(|list| list.iter().all(test))
}

pub(crate) fn parse(text: String) -> Result<Value> {
    serde_json::from_str(&text).map_err(|e| StoreError {
        kind: ErrorKind::Corrupt,
        message: e.to_string(),
    })
}

/// Notların durduğu tablolar okunabiliyor mu? Arama dizininin iç tutarlılığına burada
/// bakılmaz: büyük arşivde açılışı bir saniye uzatır, dizin de notlardan yeniden kurulabilir.
/// Ona açılıştan sonra [`Store::search_is_sound`] bakar.
fn check(db: &Connection) -> Result<()> {
    let tables: Vec<String> = db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for table in tables {
        let health: String =
            db.query_row(&format!("PRAGMA quick_check(\"{table}\")"), [], |r| {
                r.get(0)
            })?;
        if health != "ok" {
            return Err(StoreError {
                kind: ErrorKind::Corrupt,
                message: health,
            });
        }
    }
    Ok(())
}

fn migrate(db: &mut Connection, dir: &Path) -> Result<()> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    let version = usize::try_from(version).unwrap_or(usize::MAX);
    if version > MIGRATIONS.len() {
        return Err(StoreError {
            kind: ErrorKind::TooNew,
            message: format!(
                "veri sürümü {version}, bu uygulama en çok {} açabilir",
                MIGRATIONS.len()
            ),
        });
    }
    if version == MIGRATIONS.len() {
        return Ok(());
    }
    if version > 0 {
        let copy = dir.join(format!("mindfern-surum{version}-{}.db", now()));
        db.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
    }
    let tx = db.transaction()?;
    for sql in &MIGRATIONS[version..] {
        tx.execute_batch(sql)?;
    }
    tx.pragma_update(None, "user_version", MIGRATIONS.len() as i64)?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn digest(bytes: &[u8]) -> String {
    let sum = Sha256::digest(bytes);
    sum.iter().map(|b| format!("{b:02x}")).collect()
}

fn digest_file(path: &Path) -> Result<String> {
    let mut sum = Sha256::new();
    let mut file = File::open(path)?;
    let mut part = vec![0; 1 << 20];
    loop {
        match std::io::Read::read(&mut file, &mut part)? {
            0 => break,
            size => sum.update(&part[..size]),
        }
    }
    Ok(sum.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Dosyayı diske indirir. Windows bunu yalnız yazmaya açılmış dosyada yapar.
fn settle(path: &Path) -> std::io::Result<()> {
    File::options()
        .read(true)
        .write(cfg!(windows))
        .open(path)?
        .sync_all()
}

/// Önce yanına yazar, sonra yerine koyar; yarım dosya kalmaz.
pub fn write_whole(path: &Path, bytes: &[u8]) -> Result<()> {
    let part = path.with_extension("yaziliyor");
    let mut file = File::create(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&part, path)?;
    Ok(())
}
