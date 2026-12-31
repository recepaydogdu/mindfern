//! Bağlı alanın eşitleme kayıtları. Notların kendi veritabanındadır: alınan yazı ile "sunucuda da
//! böyle" kaydı aynı işlemde yazılır, eski bir kopya geri konursa ikisi birlikte geri gider.
//! Tablolar yalnız alan bağlanırken kurulur; veri sürümü artmaz, eski Mindfern onları görmez.

use super::merge::{merge, same};
use crate::store::{digest, records, ErrorKind, Result, Store, StoreError, Table, Task, Writer};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

/// Bu tabloların sürümü. Büyüğü görülürse eşitleme çalışmaz, notlar açılır.
const VERSION: i64 = 1;
const TABLES: &str = "
CREATE TABLE cloud (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  v INTEGER NOT NULL,
  owner TEXT NOT NULL,
  space TEXT NOT NULL,             -- web'deki alan
  born TEXT NOT NULL DEFAULT '',   -- web'deki defterin kendi kimliği; boşsa daha görülmedi
  state TEXT NOT NULL CHECK (state IN ('filling', 'taking', 'on', 'paused', 'off')),
  was TEXT NOT NULL DEFAULT 'on',  -- durmadan önceki hâl
  why TEXT NOT NULL DEFAULT '',
  since INTEGER NOT NULL DEFAULT 0, -- görülen son sunucu numarası
  seen INTEGER NOT NULL DEFAULT 0,  -- incelenen son yerel numara
  last INTEGER NOT NULL DEFAULT 0,  -- son başarılı eşitleme; yalnız gösterilir
  day INTEGER NOT NULL DEFAULT 0,   -- toplu yüklemenin günlük payı
  rows INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
-- Kayıtların sunucudaki bilinen son hâli; `was` buradan gelir.
CREATE TABLE cloud_base (
  kind TEXT NOT NULL CHECK (kind IN ('pages', 'comments', 'settings')),
  id TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
CREATE TABLE cloud_contents (
  page TEXT PRIMARY KEY,
  rev INTEGER NOT NULL DEFAULT 0,   -- bir sonraki gönderimin `base`i
  digest TEXT NOT NULL DEFAULT '',  -- o hâlin yereldeki özeti
  taken INTEGER NOT NULL DEFAULT 0, -- web'den en son alınan içeriğin numarası
  wanted INTEGER NOT NULL DEFAULT 0 -- sunucuda var, daha inmedi
) WITHOUT ROWID;
-- Web'de yenilenmiş ama burada değişmiş olduğu için alınmamış kayıtlar ve web'deki hâlleri (yazıda numarası).
-- Buradaki değişiklik gönderilince düşer; vazgeçilirse web'deki alınır; bunlar görülmeden silinemez.
CREATE TABLE cloud_unseen (
  kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
-- Yanıtı gelmemiş kayıt; aynı kimlikle yeniden gider.
CREATE TABLE cloud_sending (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, upto INTEGER NOT NULL, body TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE cloud_files (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('send', 'take', 'there', 'full', 'big', 'missing')),
  tried INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
-- Sunucunun almadığı tek kayıtlar; değişene dek yeniden denenmez, öbürlerini durdurmaz.
CREATE TABLE cloud_stuck (
  kind TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, why TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
";
/// Bir kez ya da günde bir kez yapılanlar. Eski sürümün kurduğu bağda yoktur; ilk gerektiğinde kurulur.
const ONCE: &str = "CREATE TABLE IF NOT EXISTS cloud_once (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID";
const NAMES: [&str; 8] = [
    "cloud",
    "cloud_once",
    "cloud_unseen",
    "cloud_base",
    "cloud_contents",
    "cloud_sending",
    "cloud_files",
    "cloud_stuck",
];

/// Eşitlenen ayarlar; iki yönde de yalnız bunlar geçer (`src/store/sync.ts`). Komut, izin ve adres
/// taşıyan ayarlar burada yoktur; yarın eklenen bir ayar da kendiliğinden gitmez.
const SETTINGS: [&str; 8] = [
    "homes",
    "dailyParent",
    "pageTemplate",
    "dailyTemplate",
    "study",
    "trashDays",
    "spaceKind",
    "spaceLook",
];
pub fn is_synced(setting: &str) -> bool {
    SETTINGS.contains(&setting)
}

/// Eşitlenenler arasına sonradan girenler. Bir yan eski sürümdeyken yazılmışsa öbür yana geçmemiştir:
/// eski Mac tanımadığını atar, eski web geri çevirir (`Pass::catch_up`).
pub const LATE: [&str; 2] = ["spaceKind", "spaceLook"];

pub fn once(db: &Connection, name: &str) -> Result<Option<String>> {
    let sql =
        "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cloud_once')";
    if !db.prepare_cached(sql)?.query_row([], |r| r.get(0))? {
        return Ok(None);
    }
    Ok(db
        .prepare_cached("SELECT value FROM cloud_once WHERE name = ?1")?
        .query_row([name], |r| r.get(0))
        .optional()?)
}
pub fn set_once(db: &Connection, name: &str, value: &str) -> Result<()> {
    db.execute_batch(ONCE)?;
    db.execute(
        "INSERT OR REPLACE INTO cloud_once VALUES (?1, ?2)",
        [name, value],
    )?;
    Ok(())
}
/// Eski web'in geri çevirdiği [`LATE`] ayarları günde bir kez yeniden denenir; web yenilenmiş olabilir.
pub fn try_late(db: &Connection, today: i64) -> Result<()> {
    let today = today.to_string();
    let mut stuck = Vec::new();
    for id in LATE {
        let sql = "SELECT EXISTS (SELECT 1 FROM cloud_stuck WHERE kind = 'settings' AND id = ?1)";
        if db.prepare_cached(sql)?.query_row([id], |r| r.get(0))? {
            stuck.push(id);
        }
    }
    if stuck.is_empty() || once(db, "again")? == Some(today.clone()) {
        return Ok(());
    }
    for id in stuck {
        db.execute(
            "DELETE FROM cloud_stuck WHERE kind = 'settings' AND id = ?1",
            [id],
        )?;
        look_again(db, Table::Settings, id)?;
    }
    set_once(db, "again", &today)
}

/// Alanın web'deki eşi ve eşitlemenin nerede kaldığı.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub owner: String,
    pub space: String,
    pub born: String,
    /// `filling`: ilk yükleme, `taking`: ilk indirme, `on`, `paused`, `off`.
    pub state: String,
    /// Durduysa neden: `gone`, `other`, `behind`, `brake-in`, `brake-out`, `restored`.
    pub why: String,
    pub since: i64,
    pub seen: i64,
    pub last: i64,
    pub day: i64,
    pub rows: i64,
}

pub fn is_linked(db: &Connection) -> Result<bool> {
    let sql = "SELECT EXISTS (SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'cloud')";
    Ok(db.prepare_cached(sql)?.query_row([], |r| r.get(0))?)
}

/// Eşitleme kayıtları daha yeni bir sürümün mü? Notlar yine okunur ve yazılır, yalnız eşitleme durur.
pub fn is_newer(db: &Connection) -> Result<bool> {
    // Sürümü bile okunamayan tablo tanınmıyor demektir.
    Ok(is_linked(db)?
        && db
            .query_row("SELECT v FROM cloud", [], |r| r.get::<_, i64>(0))
            .optional()
            .map_or(true, |v| v.is_some_and(|v| v > VERSION)))
}
/// Web defterinin kimliği; daha yeni sürümün kayıtlarında da okunur.
fn born(db: &Connection) -> Result<String> {
    let sql = "SELECT born FROM cloud";
    let born = db.query_row(sql, [], |r| r.get(0)).optional()?;
    Ok(born.unwrap_or_default())
}

/// Alan bağlı değilse `None`.
pub fn link(store: &Store) -> Result<Option<Link>> {
    read(store.connection())
}
pub fn read(db: &Connection) -> Result<Option<Link>> {
    if !is_linked(db)? {
        return Ok(None);
    }
    let found = db
        .query_row(
            "SELECT v, owner, space, born, state, why, since, seen, last, day, rows FROM cloud",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    Link {
                        owner: r.get(1)?,
                        space: r.get(2)?,
                        born: r.get(3)?,
                        state: r.get(4)?,
                        why: r.get(5)?,
                        since: r.get(6)?,
                        seen: r.get(7)?,
                        last: r.get(8)?,
                        day: r.get(9)?,
                        rows: r.get(10)?,
                    },
                ))
            },
        )
        .optional()?;
    match found {
        Some((v, _)) if v > VERSION => Err(StoreError {
            kind: ErrorKind::TooNew,
            message: "eşitleme kayıtları daha yeni bir sürümden".into(),
        }),
        found => Ok(found.map(|(_, link)| link)),
    }
}

/// Alanı web'deki eşine bağlar; hiçbir şey göndermez. `down`: alan web'den indirilecek.
/// `space` her zaman yeni üretilmiş ya da web'den seçilmiş kimliktir, yerel kimlikle ilgisi yoktur.
pub fn bind(store: &mut Store, owner: &str, space: &str, down: bool) -> Result<()> {
    if let Some(old) = link(store)? {
        if old.state != "off" {
            return Err(StoreError::invalid("alan zaten bağlı"));
        }
        // Web'den inip ekranın daha göstermediği yazı olabilir. Numaralar gidince bu anlaşılmaz; önce geçmişe girer.
        store.transact(|write| {
            let mut find = write
                .tx
                .prepare("SELECT page FROM cloud_contents WHERE taken > 0")?;
            let pages = find
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<String>>>()?;
            pages.iter().try_for_each(|page| write.keep(page, None))
        })?;
    }
    let state = if down { "taking" } else { "filling" };
    let tx = store.connection().unchecked_transaction()?;
    for name in NAMES {
        tx.execute_batch(&format!("DROP TABLE IF EXISTS {name}"))?;
    }
    tx.execute_batch(TABLES)?;
    tx.execute(
        "INSERT INTO cloud (one, v, owner, space, state, was) VALUES (1, ?1, ?2, ?3, ?4, ?4)",
        params![VERSION, owner, space, state],
    )?;
    tx.commit()?;
    Ok(())
}

/// Eşitlemeyi durdurur. Yereldeki hiçbir not değişmez; `resume` kaldığı yerden sürdürür.
pub fn unlink(store: &Store) -> Result<()> {
    stop(store.connection(), "off", "")
}
/// Web'de olup burada daha görülmemiş bir şey var mı?
pub fn has_unseen(db: &Connection) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS (SELECT 1 FROM cloud_unseen)
             OR EXISTS (SELECT 1 FROM cloud_contents c JOIN pages p ON p.id = c.page WHERE c.wanted > 0)",
        [],
        |r| r.get(0),
    )?)
}
/// Durmuş eşitlemeyi sürdürür. Fren durdurduysa yanıtı `pass`a ayrıca verilir.
pub fn resume(store: &Store) -> Result<()> {
    if is_linked(store.connection())? {
        store.connection().execute(
            "UPDATE cloud SET state = was, why = '' WHERE state IN ('paused', 'off')",
            [],
        )?;
    }
    Ok(())
}
/// Silinip geri getirilen alan kendiliğinden eşitlenmez; kişi sürdürür. Zaten durmuşsa nedeni değişmez.
pub fn hold_restored(store: &Store) -> Result<()> {
    match link(store)? {
        Some(link) if link.state != "paused" && link.state != "off" => {
            stop(store.connection(), "paused", "restored")
        }
        _ => Ok(()),
    }
}
pub fn stop(db: &Connection, state: &str, why: &str) -> Result<()> {
    if is_linked(db)? {
        db.execute(
            "UPDATE cloud SET was = CASE WHEN state IN ('paused', 'off') THEN was ELSE state END, state = ?1, why = ?2",
            [state, why],
        )?;
    }
    Ok(())
}

// ---- Bilinen son hâller ----

pub fn base(db: &Connection, table: Table, id: &str) -> Result<Option<Map<String, Value>>> {
    let text: Option<String> = db
        .prepare_cached("SELECT value FROM cloud_base WHERE kind = ?1 AND id = ?2")?
        .query_row([table.name(), id], |r| r.get(0))
        .optional()?;
    Ok(match text {
        Some(text) => crate::store::parse(text)?.as_object().cloned(),
        None => None,
    })
}
pub fn set_base(db: &Connection, table: Table, id: &str, value: &Map<String, Value>) -> Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO cloud_base VALUES (?1, ?2, ?3)")?
        .execute(params![table.name(), id, json!(value).to_string()])?;
    Ok(())
}
pub fn drop_base(db: &Connection, table: Table, id: &str) -> Result<()> {
    db.execute(
        "DELETE FROM cloud_base WHERE kind = ?1 AND id = ?2",
        [table.name(), id],
    )?;
    set_unseen(db, table.name(), id, None)?;
    if table == Table::Pages {
        set_unseen(db, "contents", id, None)?;
        db.execute("DELETE FROM cloud_contents WHERE page = ?1", [id])?;
        for note in notes_known(db, id)? {
            db.execute(
                "DELETE FROM cloud_base WHERE kind = 'comments' AND id = ?1",
                [&note],
            )?;
            set_unseen(db, "comments", &note, None)?;
        }
    }
    Ok(())
}
/// Web'deki alınmamış hâli yazar ya da (`None`) siler.
pub fn set_unseen(db: &Connection, kind: &str, id: &str, value: Option<&Value>) -> Result<()> {
    match value {
        Some(value) => db
            .prepare_cached("INSERT OR REPLACE INTO cloud_unseen VALUES (?1, ?2, ?3)")?
            .execute(params![kind, id, value.to_string()])?,
        None => db
            .prepare_cached("DELETE FROM cloud_unseen WHERE kind = ?1 AND id = ?2")?
            .execute([kind, id])?,
    };
    Ok(())
}
/// Silinecek kaydın ya da sayfanın yazısının, notlarının web'de görülmemiş bir hâli var mı?
pub fn is_unseen(db: &Connection, table: Table, id: &str) -> Result<bool> {
    let has = |kind: &str, id: &str| -> Result<bool> {
        Ok(db
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM cloud_unseen WHERE kind = ?1 AND id = ?2)",
            )?
            .query_row([kind, id], |r| r.get(0))?)
    };
    if has(table.name(), id)? {
        return Ok(true);
    }
    if table != Table::Pages {
        return Ok(false);
    }
    if has("contents", id)? || known(db, id)?.wanted > 0 {
        return Ok(true);
    }
    for note in notes_known(db, id)? {
        if has("comments", &note)? {
            return Ok(true);
        }
    }
    Ok(false)
}
/// Sayfanın sunucuda olduğu bilinen kenar notları.
pub fn notes_known(db: &Connection, page: &str) -> Result<Vec<String>> {
    let mut query = db.prepare_cached(
        "SELECT id FROM cloud_base WHERE kind = 'comments' AND json_extract(value, '$.page') = ?1",
    )?;
    let ids = query.query_map([page], |r| r.get(0))?;
    Ok(ids.collect::<rusqlite::Result<_>>()?)
}

/// Sunucuda yok sayılır: yereldeki hâli baştan gönderilir. Hiçbir şey silinmez.
pub fn forget(db: &Connection, table: Table, id: &str) -> Result<()> {
    drop_base(db, table, id)?;
    db.execute(
        "DELETE FROM cloud_stuck WHERE id = ?1 AND kind IN (?2, 'contents')",
        [id, table.name()],
    )?;
    look_again(db, table, id)?;
    if table == Table::Pages {
        db.execute(
            "UPDATE cloud SET seen = min(seen, coalesce((SELECT min(rev) - 1 FROM comments WHERE page = ?1), seen))",
            [id],
        )?;
    }
    Ok(())
}
/// Kayıt, daha önce incelenmiş olsa da yeniden incelensin.
pub fn look_again(db: &Connection, table: Table, id: &str) -> Result<()> {
    let name = table.name();
    db.execute(
        &format!(
            "UPDATE cloud SET seen = min(seen,
               coalesce((SELECT rev - 1 FROM {name} WHERE id = ?1), seen),
               coalesce((SELECT rev - 1 FROM erased WHERE kind = '{name}' AND id = ?1), seen))"
        ),
        [id],
    )?;
    Ok(())
}

pub fn local(db: &Connection, table: Table, id: &str) -> Result<Option<Map<String, Value>>> {
    Ok(records(db, table, Some(("id", id)))?.pop())
}

/// Yerelde değişen alanlar. `edited_at` tek başına değişiklik değildir: içerik yazılınca iki yan da kendi saatini koyar.
pub fn changed(local: &Map<String, Value>, base: &Map<String, Value>) -> bool {
    local.iter().any(|(name, value)| {
        name != "edited_at" && !same(value, base.get(name).unwrap_or(&Value::Null))
    })
}

// ---- İçerik ----

#[derive(Debug, Clone, Default)]
pub struct Known {
    pub rev: i64,
    pub digest: String,
    pub taken: i64,
    pub wanted: i64,
}
pub fn known(db: &Connection, page: &str) -> Result<Known> {
    let found = db
        .prepare_cached("SELECT rev, digest, taken, wanted FROM cloud_contents WHERE page = ?1")?
        .query_row([page], |r| {
            Ok(Known {
                rev: r.get(0)?,
                digest: r.get(1)?,
                taken: r.get(2)?,
                wanted: r.get(3)?,
            })
        })
        .optional()?;
    Ok(found.unwrap_or_default())
}
pub fn set_known(db: &Connection, page: &str, known: &Known) -> Result<()> {
    db.prepare_cached("INSERT OR REPLACE INTO cloud_contents VALUES (?1, ?2, ?3, ?4, ?5)")?
        .execute(params![
            page,
            known.rev,
            known.digest,
            known.taken,
            known.wanted
        ])?;
    Ok(())
}

/// Sayfanın yazısı ve ondan çıkarılmış olanlar.
pub struct Written {
    pub content: Value,
    pub text: String,
    pub links: Vec<String>,
    pub tasks: Vec<Task>,
}
impl Written {
    pub fn digest(&self) -> String {
        let (mut links, mut tasks) = (self.links.clone(), self.tasks.clone());
        links.sort();
        links.dedup();
        tasks.sort_by(|a, b| a.block.cmp(&b.block));
        digest(
            json!([self.content, self.text, links, tasks])
                .to_string()
                .as_bytes(),
        )
    }
    pub fn read(db: &Connection, page: &str) -> Result<Option<Self>> {
        let found: Option<(String, String)> = db
            .prepare_cached("SELECT content, text FROM contents WHERE page = ?1")?
            .query_row([page], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let Some((content, text)) = found else {
            return Ok(None);
        };
        let links = db
            .prepare_cached("SELECT target FROM links WHERE source = ?1 ORDER BY target")?
            .query_map([page], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let tasks = db
            .prepare_cached("SELECT block, text, done FROM tasks WHERE page = ?1 ORDER BY block")?
            .query_map([page], |r| {
                Ok(Task {
                    block: r.get(0)?,
                    text: r.get(1)?,
                    done: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Some(Self {
            content: crate::store::parse(content)?,
            text,
            links,
            tasks,
        }))
    }
}
/// Yereldeki yazının özeti; yazı yoksa boştur.
pub fn digest_of(db: &Connection, page: &str) -> Result<String> {
    Ok(Written::read(db, page)?.map_or(String::new(), |written| written.digest()))
}

// ---- Arayüzün yazdıkları ----

/// Sayfanın yazısı web'de var ama daha inmedi mi?
pub fn is_awaited(db: &Connection, page: &str) -> Result<bool> {
    Ok(known(db, page)?.wanted > 0)
}
pub fn awaited() -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: "sayfanın yazısı daha inmedi".into(),
    }
}
/// Yazının web'den alınan son numarası ve onu veren defter; bağlı değilse sıfır.
pub fn seen(db: &Connection, page: &str) -> Result<(i64, String)> {
    if !is_linked(db)? {
        return Ok((0, String::new()));
    }
    match known(db, page).and_then(|known| Ok((known.taken, born(db)?))) {
        Err(_) if is_newer(db)? => Ok((0, String::new())),
        found => found,
    }
}
/// Yazmadan önceki koruma, daha yeni sürümün tanımadığımız kayıtlarına takılırsa yazmayı durdurmaz.
pub fn or_plain<T>(db: &Connection, done: Result<T>, plain: impl FnOnce() -> T) -> Result<T> {
    match done {
        Err(error) if error.message != awaited().message && is_newer(db)? => Ok(plain()),
        done => done,
    }
}

/// Yazan, web'den son gelen yazıyı görmeden mi yazıyor? Öyleyse diskteki hâl hemen geçmişe girer ve
/// sonraki gönderimin `base`i geri çekilir: çakışmayı sunucu da görür, yazıyı kendi geçmişine de koyar.
pub fn before_content(
    write: &Writer,
    page: &str,
    content: &Value,
    base: Option<(i64, &str)>,
) -> Result<()> {
    let db = write.tx;
    let mut known = known(db, page)?;
    let here = Written::read(db, page)?;
    if known.wanted > 0 && here.is_none() {
        return Err(awaited());
    }
    if known.taken == 0 {
        return Ok(());
    }
    // Numara başka bir deftere aitse yazan bu defterden hiçbir şey görmemiştir.
    let born = born(db)?;
    let base = base.filter(|(_, of)| *of == born).map(|(base, _)| base);
    if base.unwrap_or(0) >= known.taken {
        return Ok(());
    }
    if here.is_some_and(|here| !same(&here.content, content)) {
        write.keep(page, None)?;
        set_unseen(db, "contents", page, Some(&json!(known.rev)))?;
        known.rev = known.rev.min(base.unwrap_or(known.taken - 1));
    }
    // Görülmeyen yazı artık geçmiştedir; sonraki kayıtlar kişinin kendi yazısının üstünedir.
    known.taken = 0;
    set_known(db, page, &known)
}

/// Yazanın gördüğü hâl (`was`) diskteki değilse ikisi birleşir. Üstüne yazılan sunucudan geldiyse
/// bilinen hâl geri çekilir: sunucu çakışmayı görür, ezileni saklar ve geri bildirir.
pub fn before_put(
    write: &Writer,
    table: Table,
    id: &str,
    set: &Map<String, Value>,
    was: Option<&Map<String, Value>>,
) -> Result<Map<String, Value>> {
    let mut set = set.clone();
    let Some(was) =
        was.filter(|_| matches!(table, Table::Pages | Table::Settings | Table::Comments))
    else {
        return Ok(set);
    };
    let Some(here) = local(write.tx, table, id)? else {
        return Ok(set);
    };
    let mut base = base(write.tx, table, id)?;
    let theirs = json!(base);
    let mut moved = false;
    for (name, mine) in &mut set {
        let (Some(was), Some(here)) = (was.get(name), here.get(name)) else {
            continue;
        };
        if same(was, here) {
            continue;
        }
        let next = merge(Some(was), here, mine, &mut Vec::new());
        if let Some(base) = base.as_mut().and_then(|base| base.get_mut(name)) {
            if same(base, here) && !same(&next, here) {
                *base = was.clone();
                moved = true;
            }
        }
        *mine = next;
    }
    if let Some(base) = base.filter(|_| moved) {
        set_base(write.tx, table, id, &base)?;
        set_unseen(write.tx, table.name(), id, Some(&theirs))?;
    }
    Ok(set)
}
