//! Yerelde değişenlerden gönderilecek kaydı hazırlar. Yerel `rev` yalnız "bak" der; neyin gideceğine
//! sunucunun bilinen son hâliyle karşılaştırarak karar verilir, böylece web'den gelen geri gönderilmez.

use super::merge::same;
use super::tables::{self, changed, is_synced, Link, Written};
use crate::store::{now, Result, Table};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// Bir istekteki en çok işlem ve yaklaşık yazı; sunucu 4.000 adım ve 16 MB alır.
pub const MOST: usize = 1000;
const LOAD: usize = 4_000_000;
/// Yer dolmuşken bir istekteki en çok işlem ve sığmadığı görülecek en çok yazı: geri alınan yazma da günlük haktan yer.
const MOST_TIGHT: usize = 16;
const MOST_HEAVY: usize = 5;
/// Yüklü kayda bundan ağır bir ek yapılmaz.
const FULL: usize = 8_000_000;
/// Sunucunun bir sayfada aldığı en çok yazı (`MAX_ROW`).
const LONGEST_PAGE: usize = 7_500_000;
/// Silinenler frene takılmadan bir turda en çok bu kadar ya da alanın onda biri olabilir.
const FEW: usize = 50;
/// İçerik yazılınca sunucu kendi saatini koyar; bundan eski düzenlenme zamanı ayrıca gönderilir.
const RECENT: i64 = 10 * 60 * 1000;
/// Uzun kuyrukta yeni yazılanlar öne geçer.
const LONG_QUEUE: usize = 200;
const JUST_NOW: i64 = 5 * 60 * 1000;

/// Bir turun aklında tuttukları; tur bitince unutulur.
pub struct Memory {
    /// Sunucunun almadığı kaydı bulmak için küçülür, geçince büyür.
    pub most: usize,
    /// Taşınması ayrı işlemle gönderilecek sayfalar.
    pub careful: HashSet<String>,
    /// Kişi toplu silmeyi onayladı.
    pub allowed: bool,
    /// Web'deki not yeri dolu: kayıtlar küçük gider, sığmayan tek başına bulunur.
    pub tight: bool,
    /// Sığmayan yazılar; bu turda yeniden denenmez, "bakıldı" da sayılmaz.
    pub heavy: HashSet<String>,
    /// Yalnız silinenler gönderilir.
    pub erasing: bool,
    /// Bu numarayla eşit bulunanlar; aynı turda yeniden okunmaz.
    even: HashMap<(Table, String), i64>,
}
impl Default for Memory {
    fn default() -> Self {
        Self {
            most: MOST,
            careful: HashSet::new(),
            allowed: false,
            tight: false,
            heavy: HashSet::new(),
            erasing: false,
            even: HashMap::new(),
        }
    }
}
impl Memory {
    pub fn new(allowed: bool) -> Self {
        Self {
            allowed,
            ..Self::default()
        }
    }
    /// Kayıt geçti; sıradaki daha büyük olabilir.
    pub fn grow(&mut self) {
        self.most = (self.most * 2).min(if self.tight { MOST_TIGHT } else { MOST });
    }
    /// Kayıt web'deki yere sığmadı. Tek işlem değilse küçültülür; tek yazıysa o kenarda bekler.
    /// Yazı olmayan küçük bir kayıt da sığmıyorsa yalnız silinenler denenir.
    pub fn no_room(&mut self, ops: &[Value]) {
        self.doubt();
        self.tight = true;
        self.most = 1;
        let [op] = ops else { return };
        match op["id"].as_str() {
            Some(id) if op["op"] == json!("content") => {
                self.heavy.insert(id.into());
                self.erasing |= self.heavy.len() >= MOST_HEAVY;
            }
            _ => self.erasing = true,
        }
    }
    /// Bilinen hâller değişti.
    pub fn doubt(&mut self) {
        self.even.clear();
    }
}

pub enum Next {
    /// Gönderilecek bir şey yok; bu numaraya kadar bakıldı.
    Nothing(i64),
    /// Çok fazla sayfa silinecek; kişiye sorulur.
    Brake(usize),
    Send {
        ops: Vec<Value>,
        upto: i64,
    },
}

/// Silinecek olan, alanın çoğu mu?
pub fn is_many(erased: usize, all: usize) -> bool {
    erased > FEW && erased * 10 > all
}

#[derive(Clone, Copy, PartialEq)]
enum What {
    Written,
    Erased,
}

struct Builder<'a> {
    db: &'a Connection,
    memory: &'a mut Memory,
    since: i64,
    ops: Vec<Value>,
    weight: usize,
    steps: usize,
    /// Bu kayda giren ya da eşit bulunan sayfalar ve içerikler.
    pages: HashSet<String>,
    contents: HashSet<String>,
    /// Kaydı bu istekle gidenler.
    sent: HashSet<String>,
    /// Şimdi gönderilmeyen en eski değişiklik; ondan öncesine kadar bakılmış sayılır.
    skipped: Option<i64>,
}

pub fn next(db: &Connection, link: &Link, memory: &mut Memory) -> Result<Next> {
    let rev: i64 = db.query_row(
        "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'",
        [],
        |r| r.get(0),
    )?;
    if rev <= link.seen {
        return Ok(Next::Nothing(link.seen));
    }
    let mut queue = queue(db, link.seen)?;
    if !memory.allowed {
        let erased = queue.iter().filter(|each| each.what == What::Erased);
        let mut lost = 0;
        for each in erased.filter(|each| each.table == Table::Pages) {
            lost += usize::from(
                tables::base(db, Table::Pages, &each.id)?.is_some_and(|base| is_live(&base)),
            );
        }
        // Alanın büyüklüğü: hâlâ duranlar ve silinecek olanlar.
        if is_many(lost, lost + count_live(db)?) {
            return Ok(Next::Brake(lost));
        }
    }
    let mut skipped = None;
    if memory.erasing {
        queue.retain(|each| {
            let stays = each.what == What::Erased;
            if !stays {
                skipped = Some(skipped.map_or(each.rev, |rev: i64| rev.min(each.rev)));
            }
            stays
        });
    }
    let mut build = Builder {
        db,
        memory,
        since: link.since,
        ops: vec![],
        weight: 0,
        steps: 0,
        pages: HashSet::new(),
        contents: HashSet::new(),
        sent: HashSet::new(),
        skipped,
    };
    let mut left = None;
    let all = queue.len();
    for (at, each) in queue.iter_mut().enumerate() {
        if build.is_full() || !build.add(each)? {
            left = Some(at);
            break;
        }
    }
    // Bakılmayanların en eskisinden öncesine kadar bakılmış sayılır.
    let mut upto = left.map_or(rev, |at| {
        queue[at..all]
            .iter()
            .map(|each| each.rev)
            .min()
            .unwrap_or(rev)
            - 1
    });
    if let Some(skipped) = build.skipped {
        upto = upto.min(skipped - 1);
    }
    if build.ops.is_empty() {
        // Tek başına bile sığmayan `add`de takılanlara yazılır; burada kalan yalnız atlananlardır.
        return Ok(Next::Nothing(upto.max(link.seen)));
    }
    let most = build.memory.most;
    if build.ops.len() > most {
        build.ops.truncate(most);
        upto = link.seen;
    }
    Ok(Next::Send {
        ops: build.ops,
        upto: upto.max(link.seen),
    })
}

/// Çöpte olmayan, kendi başına görünen sayfa mı?
pub fn is_live(page: &Map<String, Value>) -> bool {
    page.get("trashed_at").is_none_or(Value::is_null) && page.get("kind") != Some(&json!("synced"))
}
pub fn count_live(db: &Connection) -> Result<usize> {
    let count: i64 = db.query_row(
        "SELECT count(*) FROM pages WHERE trashed_at IS NULL AND kind <> 'synced'",
        [],
        |r| r.get(0),
    )?;
    Ok(count as usize)
}

struct Each {
    table: Table,
    id: String,
    rev: i64,
    what: What,
}

/// Son bakıştan sonra dokunulanlar, eskiden yeniye. Silinenler, sunucuda olduğu bilinenlerdir ve en sondadır.
fn queue(db: &Connection, seen: i64) -> Result<Vec<Each>> {
    let mut found = Vec::new();
    for table in [Table::Pages, Table::Comments, Table::Settings] {
        let name = table.name();
        let mut query = db.prepare(&format!(
            "SELECT id, rev FROM {name} WHERE rev > ?1 ORDER BY rev"
        ))?;
        let rows = query.query_map([seen], |r| {
            Ok(Each {
                table,
                id: r.get(0)?,
                rev: r.get(1)?,
                what: What::Written,
            })
        })?;
        for each in rows {
            let each = each?;
            if table != Table::Settings || is_synced(&each.id) {
                found.push(each);
            }
        }
    }
    if found.len() > LONG_QUEUE {
        let mut query =
            db.prepare("SELECT id FROM pages WHERE rev > ?1 AND edited_at BETWEEN ?2 AND ?3")?;
        let new: HashSet<String> = query
            .query_map([seen, now() - JUST_NOW, now()], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        // İçe aktarmada hepsi yenidir; o zaman öne alınacak bir şey yoktur.
        if new.len() <= LONG_QUEUE {
            found.sort_by_key(|each| !(each.table == Table::Pages && new.contains(&each.id)));
        }
    }
    for table in [Table::Comments, Table::Pages, Table::Settings] {
        let mut query = db.prepare(
            "SELECT e.id, e.rev FROM erased e JOIN cloud_base b ON b.kind = e.kind AND b.id = e.id
             WHERE e.kind = ?1 AND e.rev > ?2 ORDER BY e.rev",
        )?;
        let rows = query.query_map(rusqlite::params![table.name(), seen], |r| {
            Ok(Each {
                table,
                id: r.get(0)?,
                rev: r.get(1)?,
                what: What::Erased,
            })
        })?;
        for each in rows {
            found.push(each?);
        }
    }
    Ok(found)
}

impl Builder<'_> {
    fn is_full(&self) -> bool {
        self.weight >= LOAD || self.steps >= MOST || self.ops.len() >= self.memory.most
    }
    fn push(&mut self, op: Value, steps: usize) {
        self.weight += op.to_string().len();
        self.steps += steps;
        self.ops.push(op);
    }

    /// Kaydı ekler. Bu isteğe sığmıyorsa `false`.
    fn add(&mut self, each: &Each) -> Result<bool> {
        let key = (each.table, each.id.clone());
        if self.memory.even.get(&key) == Some(&each.rev) || self.is_stuck(each)? {
            return Ok(true);
        }
        let before = self.ops.len();
        if each.what == What::Erased {
            // Web'de bundan sonra değişmişse silinmez, buraya geri gelir.
            let seen = match tables::is_unseen(self.db, each.table, &each.id)? {
                true => 0,
                false => self.since,
            };
            self.push(
                json!({ "op": "erase", "table": each.table.name(), "ids": [each.id], "seen": seen }),
                2,
            );
            return Ok(true);
        }
        let heavy = each.table == Table::Pages && self.memory.heavy.contains(&each.id);
        if heavy {
            self.skipped = Some(self.skipped.map_or(each.rev, |rev| rev.min(each.rev)));
        }
        match each.table {
            Table::Pages => {
                self.page(&each.id)?;
                if !self.content(&each.id, true)? {
                    // Kaydın kendisi gitse de içerik sonraki isteğe kalır.
                    return Ok(false);
                }
            }
            table => self.small(table, &each.id)?,
        }
        if self.ops.len() == before && !heavy {
            self.memory.even.insert(key, each.rev);
        }
        Ok(true)
    }

    fn stuck_at(&self, kind: &str, id: &str) -> Result<Option<i64>> {
        Ok(self
            .db
            .prepare_cached("SELECT rev FROM cloud_stuck WHERE kind = ?1 AND id = ?2")?
            .query_row([kind, id], |r| r.get(0))
            .optional()?)
    }
    /// Sunucunun almadığı kayıt, burada değişene dek yeniden gönderilmez.
    fn is_stuck(&self, each: &Each) -> Result<bool> {
        Ok(each.table != Table::Pages
            && self.stuck_at(each.table.name(), &each.id)? == Some(each.rev))
    }
    fn rev_of(&self, page: &str) -> Result<i64> {
        Ok(self
            .db
            .prepare_cached("SELECT rev FROM pages WHERE id = ?1")?
            .query_row([page], |r| r.get(0))?)
    }

    /// Sayfanın kaydı. Önce üst sayfaları girer: böylece ağaç hiçbir adımda döngü gibi görünmez.
    fn page(&mut self, id: &str) -> Result<()> {
        let mut chain = vec![];
        let mut at = Some(id.to_owned());
        while let Some(id) = at.take() {
            if !self.pages.insert(id.clone()) {
                break;
            }
            let Some(page) = tables::local(self.db, Table::Pages, &id)? else {
                break;
            };
            let base = tables::base(self.db, Table::Pages, &id)?;
            let moved = base.as_ref().is_none_or(|base| {
                !same(&page["parent"], base.get("parent").unwrap_or(&Value::Null))
            });
            if moved {
                at = page["parent"].as_str().map(str::to_owned);
            }
            chain.push((id, page, base));
        }
        for (id, page, base) in chain.into_iter().rev() {
            if self.stuck_at("pages", &id)? == Some(self.rev_of(&id)?) {
                continue;
            }
            self.sent.insert(id.clone());
            let Some(base) = base else {
                let mut set = without_id(page);
                if self.memory.careful.contains(&id) {
                    set.remove("parent");
                }
                self.push(
                    json!({ "op": "put", "table": "pages", "id": id, "set": set, "fresh": true }),
                    1,
                );
                continue;
            };
            if let Some((mut set, was)) = difference(&page, &base) {
                if self.memory.careful.contains(&id) && set.len() > 1 {
                    set.remove("parent");
                }
                self.push(
                    json!({ "op": "put", "table": "pages", "id": id, "set": set, "was": was }),
                    1,
                );
            }
        }
        Ok(())
    }

    /// Sayfanın yazısı; içinde gösterilen eşzamanlı içeriklerle birlikte gider. Sığmıyorsa `false`.
    fn content(&mut self, id: &str, whole: bool) -> Result<bool> {
        if self.contents.contains(id) || self.memory.heavy.contains(id) {
            return Ok(true);
        }
        let Some(written) = Written::read(self.db, id)? else {
            return Ok(true);
        };
        let known = tables::known(self.db, id)?;
        if known.digest == written.digest()
            || self.stuck_at("contents", id)? == Some(self.rev_of(id)?)
        {
            self.contents.insert(id.into());
            return Ok(true);
        }
        // Sayfanın kendisi sunucuya gidemiyorsa yazısı da gidemez.
        if !self.sent.contains(id) && tables::base(self.db, Table::Pages, id)?.is_none() {
            return Ok(true);
        }
        let size = written.content.to_string().len() + written.text.len();
        if size > LONGEST_PAGE {
            stick(self.db, "contents", id, self.rev_of(id)?, "çok büyük")?;
            return Ok(true);
        }
        if self.weight + size > FULL && self.weight > 0 {
            return Ok(false);
        }
        self.contents.insert(id.into());
        if whole {
            for target in &written.links {
                let synced: bool = self
                    .db
                    .prepare_cached(
                        "SELECT EXISTS (SELECT 1 FROM pages WHERE id = ?1 AND kind = 'synced')",
                    )?
                    .query_row([target], |r| r.get(0))?;
                if synced {
                    self.page(target)?;
                    self.content(target, false)?;
                }
            }
        }
        let steps = 1 + written.links.len() + written.tasks.len();
        self.push(
            json!({
                "op": "content", "id": id, "content": written.content, "text": written.text,
                "links": written.links, "tasks": written.tasks, "base": known.rev,
            }),
            steps,
        );
        // Dokunulmuş başlangıç örneği web'e ilk kez giderken de dokunulmuş kalsın (`Writer::is_planted`).
        let (edited, touched): (i64, bool) = self
            .db
            .prepare_cached("SELECT edited_at, json_extract(style, '$.starter.id') IS id AND edited_at <> created_at FROM pages WHERE id = ?1")?
            .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        if touched || (now() - edited).abs() > RECENT {
            self.push(
                json!({ "op": "put", "table": "pages", "id": id, "set": { "edited_at": edited } }),
                1,
            );
        }
        Ok(true)
    }

    /// Kenar notu ya da ayar.
    fn small(&mut self, table: Table, id: &str) -> Result<()> {
        let Some(here) = tables::local(self.db, table, id)? else {
            return Ok(());
        };
        if table == Table::Comments {
            let page = here["page"].as_str().unwrap_or_default().to_owned();
            self.page(&page)?;
            if !self.sent.contains(&page) && tables::base(self.db, Table::Pages, &page)?.is_none() {
                return Ok(());
            }
        }
        let op = match tables::base(self.db, table, id)? {
            None => {
                json!({ "op": "put", "table": table.name(), "id": id, "set": without_id(here), "fresh": true })
            }
            Some(base) if !changed(&here, &base) => return Ok(()),
            // Not bütünüyle gider: web'de silinmişse geri gelebilsin. Değişmeyen alanları `was` korur.
            Some(base) => {
                json!({ "op": "put", "table": table.name(), "id": id, "set": without_id(here), "was": without_id(base) })
            }
        };
        self.push(op, 1);
        Ok(())
    }
}

fn without_id(mut record: Map<String, Value>) -> Map<String, Value> {
    record.remove("id");
    record
}

/// Değişen alanlar ve sunucudaki bilinen hâlleri.
fn difference(
    here: &Map<String, Value>,
    base: &Map<String, Value>,
) -> Option<(Map<String, Value>, Map<String, Value>)> {
    if !changed(here, base) {
        return None;
    }
    let (mut set, mut was) = (Map::new(), Map::new());
    for (name, value) in here {
        let old = base.get(name).unwrap_or(&Value::Null);
        if name != "id" && !same(value, old) {
            set.insert(name.clone(), value.clone());
            was.insert(name.clone(), old.clone());
        }
    }
    Some((set, was))
}

/// Sunucunun almadığı kaydı bir kenara yazar.
pub fn stick(db: &Connection, kind: &str, id: &str, rev: i64, why: &str) -> Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO cloud_stuck VALUES (?1, ?2, ?3, ?4)",
        rusqlite::params![kind, id, rev, why],
    )?;
    Ok(())
}
