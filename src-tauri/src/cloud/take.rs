//! Sunucunun yanıtını yerele yazar. Kural tektir: burada değişmiş ve daha gönderilmemiş alana
//! dokunulmaz, bilinen hâli de eski kalır. Sonraki gönderimde çakışmayı sunucu görür, ezileni kendi
//! geçmişine koyar ve geri bildirir; ikinci bir hakem yoktur.

use super::diff::{count_live, is_live, is_many};
use super::merge::same;
use super::tables::{self, changed, is_synced, Known, Link, Written};
use crate::store::{ErrorKind, Result, Table, Task, Writer};
use rusqlite::params;
use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet};

/// Arayüze söylenecekler.
#[derive(Debug, Default, Clone, PartialEq, serde::Serialize)]
pub struct News {
    pub pages: BTreeSet<String>,
    pub contents: BTreeSet<String>,
    /// Kenar notları değişen sayfalar.
    pub comments: BTreeSet<String>,
    pub settings: BTreeSet<String>,
    pub erased: BTreeSet<String>,
    /// Üstüne yazılan hâli geçmişe girenler.
    pub conflicts: BTreeSet<String>,
    /// Bir yanda silinmişken öbür yanda değiştiği için geri gelenler.
    pub revived: BTreeSet<String>,
    /// Döngü oluştuğu için yeri web'deki gibi bırakılanlar.
    pub moved: BTreeSet<String>,
}
impl News {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

/// Toplu silme frenine verilen yanıt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Brake {
    /// Çoksa dur ve sor.
    Ask,
    /// Burada da silinsin.
    Erase,
    /// Bende kalsın; silinenler yeniden gönderilir.
    Keep,
}

fn text<'a>(value: &'a Value, name: &str) -> &'a str {
    value[name].as_str().unwrap_or_default()
}
fn list<'a>(value: &'a Value, name: &str) -> &'a [Value] {
    value[name].as_array().map_or(&[], Vec::as_slice)
}
fn ids_of(ops: &[Value], table: &str) -> HashSet<String> {
    ops.iter()
        .filter(|op| op["op"] == json!("erase") && op["table"] == json!(table))
        .flat_map(|op| list(op, "ids"))
        .filter_map(|id| id.as_str().map(str::to_owned))
        .collect()
}
fn table_of(name: &str) -> Option<Table> {
    match name {
        "pages" => Some(Table::Pages),
        "comments" => Some(Table::Comments),
        "settings" => Some(Table::Settings),
        _ => None,
    }
}

pub struct Take<'a> {
    pub write: &'a Writer<'a>,
    pub news: &'a mut News,
}

impl Take<'_> {
    /// Gönderilen kayıt sunucuya yazıldı: bilinen hâl **gönderilen** değerdir, şimdiki değil.
    pub fn learn(&mut self, ops: &[Value], written: &Value) -> Result<()> {
        let db = self.write.tx;
        let revs: HashMap<&str, i64> = written
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|each| Some((each[0].as_str()?, each[1].as_i64()?)))
            .collect();
        for op in ops {
            let id = text(op, "id");
            match text(op, "op") {
                "put" => {
                    let Some(table) = table_of(text(op, "table")) else {
                        continue;
                    };
                    let mut base = tables::base(db, table, id)?.unwrap_or_else(|| {
                        Map::from_iter([("id".to_owned(), Value::String(id.into()))])
                    });
                    for (name, value) in op["set"].as_object().into_iter().flatten() {
                        base.insert(name.clone(), value.clone());
                    }
                    tables::set_base(db, table, id, &base)?;
                    tables::set_unseen(db, table.name(), id, None)?;
                    let freed = db.execute(
                        "DELETE FROM cloud_stuck WHERE kind = ?1 AND id = ?2",
                        [table.name(), id],
                    )?;
                    if freed > 0 && table == Table::Pages {
                        // Sayfası gidemediği için bekleyen notlar.
                        db.execute(
                            "UPDATE cloud SET seen = min(seen, coalesce((SELECT min(rev) - 1 FROM comments WHERE page = ?1), seen))",
                            [id],
                        )?;
                    }
                }
                "content" => {
                    let mut known = tables::known(db, id)?;
                    known.digest = written_in(op).digest();
                    if let Some(rev) = revs.get(id) {
                        known.rev = *rev;
                    }
                    tables::set_known(db, id, &known)?;
                    tables::set_unseen(db, "contents", id, None)?;
                    db.execute(
                        "DELETE FROM cloud_stuck WHERE kind = 'contents' AND id = ?1",
                        [id],
                    )?;
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Silmeler sunucuda oldu. Sunucunun silmeyip geri verdikleri bu listede değildir.
    pub fn learn_erased(&mut self, ops: &[Value], news: &Value) -> Result<()> {
        let db = self.write.tx;
        for table in [Table::Comments, Table::Pages, Table::Settings] {
            let given: HashSet<&str> = match table {
                Table::Settings => news["settings"]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .map(|(id, _)| id.as_str())
                    .collect(),
                _ => list(news, table.name())
                    .iter()
                    .map(|each| text(each, "id"))
                    .collect(),
            };
            for id in ids_of(ops, table.name()) {
                if !given.contains(id.as_str()) {
                    tables::drop_base(db, table, &id)?;
                } else if tables::local(db, table, &id)?.is_none() {
                    // Sunucu silmedi ama geri gelen, bildiğimizin aynısı: yeni numarayla yeniden istenir.
                    tables::look_again(db, table, &id)?;
                }
            }
        }
        Ok(())
    }

    /// Web'de değişenleri yazar. Fren tutarsa hiçbirini yazmaz ve silinecek sayfa sayısını verir.
    /// `ops`: bu yanıtın karşıladığı kayıt; `tab`: onu yazan.
    pub fn news(
        &mut self,
        news: &Value,
        ops: &[Value],
        tab: &str,
        brake: Brake,
    ) -> Result<Option<usize>> {
        let db = self.write.tx;
        let pages = list(news, "pages");
        let here: HashSet<&str> = pages.iter().map(|page| text(page, "id")).collect();
        let erased: Vec<(Table, &str)> = list(news, "erased")
            .iter()
            .filter_map(|each| Some((table_of(each[0].as_str()?)?, each[1].as_str()?)))
            .collect();
        let gone: Vec<&str> = erased
            .iter()
            .filter(|(table, id)| *table == Table::Pages && !here.contains(id))
            .map(|(_, id)| *id)
            .collect();
        // Bu kayıtla çöpten çıkarılmış ama sunucuda çoktan silinmiş sayfa istenmeyen bir sayfa değildir.
        let wished: HashSet<&str> = ops
            .iter()
            .filter(|op| {
                op["table"] == json!("pages")
                    && op["set"].get("trashed_at") == Some(&Value::Null)
                    && op["was"]
                        .get("trashed_at")
                        .is_some_and(|was| !was.is_null())
            })
            .map(|op| text(op, "id"))
            .collect();
        let mut going = Vec::new();
        for id in gone {
            if let Some(page) = tables::local(db, Table::Pages, id)? {
                let kept = wished.contains(id) || self.is_needed(id, &page)?;
                going.push((id, kept, is_live(&page)));
            } else {
                tables::drop_base(db, Table::Pages, id)?;
            }
        }
        if brake == Brake::Ask {
            let lost = going
                .iter()
                .filter(|(_, kept, live)| !kept && *live)
                .count();
            if is_many(lost, count_live(db)?) {
                return Ok(Some(lost));
            }
        }

        let foreign: HashSet<&str> = list(news, "contents")
            .iter()
            .filter_map(|each| {
                let (page, rev) = (each[0].as_str()?, each[1].as_i64()?);
                let known = tables::known(db, page).ok()?;
                (rev > known.rev && each[2] != json!(tab)).then_some(page)
            })
            .collect();
        // Silmesini istediğimiz sayfa yanıtta duruyorsa sunucu silmemiştir: orada görmediğimiz bir şey vardır.
        let refused = ids_of(ops, "pages");
        for page in pages {
            let id = text(page, "id");
            let foreign = foreign.contains(id) || refused.contains(id);
            self.tried(Table::Pages, id, page, |take| take.page(page, foreign))?;
        }
        self.untangle(pages)?;
        self.contents_named(list(news, "contents"), ops, tab)?;
        for note in list(news, "comments") {
            self.tried(Table::Comments, text(note, "id"), note, |take| {
                take.note(note)
            })?;
        }
        for (id, value) in news["settings"].as_object().into_iter().flatten() {
            // Sunucu göndermese de burada yeniden bakılır: komut ya da izin taşıyan ayar hiç yazılmaz.
            if is_synced(id) {
                let given = Map::from_iter([
                    ("id".to_owned(), json!(id)),
                    ("value".to_owned(), value.clone()),
                ]);
                if self.small(Table::Settings, id, &given)? {
                    self.news.settings.insert(id.clone());
                }
            }
        }
        for (id, kept, _) in going {
            if kept || brake == Brake::Keep {
                tables::forget(db, Table::Pages, id)?;
                self.news.revived.insert(id.into());
            } else {
                self.write.erase(Table::Pages, id)?;
                tables::drop_base(db, Table::Pages, id)?;
                self.news.erased.insert(id.into());
            }
        }
        for (table, id) in erased {
            if table == Table::Pages || (table == Table::Settings && !is_synced(id)) {
                continue;
            }
            self.small_gone(table, id, news)?;
        }
        for each in list(news, "erased") {
            // Sayfa silinip başka yerden yazısız geri gelmiş; yazısı burada duruyorsa yeniden gönderilir.
            let (kind, page) = (&each[0], each[1].as_str().unwrap_or_default());
            if *kind == json!("contents") && tables::local(db, Table::Pages, page)?.is_some() {
                tables::set_known(db, page, &Known::default())?;
                tables::look_again(db, Table::Pages, page)?;
            }
        }
        db.execute(
            "UPDATE cloud SET since = ?1",
            [news["rev"].as_i64().unwrap_or(0)],
        )?;
        Ok(None)
    }

    /// Web'de kalıcı silinen sayfa burada hâlâ gerekli mi? Gönderilmemiş bir değişikliği, yazısı ya da notu vardır;
    /// ya da eşzamanlı içeriktir ve bir sayfada gösteriliyordur.
    fn is_needed(&self, id: &str, page: &Map<String, Value>) -> Result<bool> {
        let db = self.write.tx;
        let Some(base) = tables::base(db, Table::Pages, id)? else {
            return Ok(true);
        };
        if changed(page, &base) {
            return Ok(true);
        }
        let known = tables::known(db, id)?;
        if tables::digest_of(db, id)? != known.digest {
            return Ok(true);
        }
        for note in crate::store::records(db, Table::Comments, Some(("page", id)))? {
            let note_id = note["id"].as_str().unwrap_or_default();
            let base = tables::base(db, Table::Comments, note_id)?;
            if base.is_none_or(|base| changed(&note, &base)) {
                return Ok(true);
            }
        }
        if page["kind"] == json!("synced") {
            return Ok(db.query_row(
                "SELECT EXISTS (SELECT 1 FROM links WHERE target = ?1 AND source <> ?1)
                     OR EXISTS (SELECT 1 FROM contents WHERE page <> ?1 AND instr(content, ?1))",
                [id],
                |r| r.get(0),
            )?);
        }
        Ok(false)
    }

    /// Sayfayı web'deki hâliyle açar. Üst sayfası en sonda, hepsi yazıldıktan sonra konur.
    fn open(&mut self, id: &str, page: &Map<String, Value>) -> Result<()> {
        let mut set = page.clone();
        // Boş alanlar zaten öntanımlıdır; bilinen hâlde boş, "ortak eski hâl yok" da demek olabilir.
        set.retain(|name, value| name != "id" && name != "parent" && !value.is_null());
        self.write.put(Table::Pages, id, &set)?;
        self.set_parent(id, page.get("parent").unwrap_or(&Value::Null))
    }
    fn set_parent(&self, id: &str, parent: &Value) -> Result<()> {
        self.write.tx.execute(
            "UPDATE pages SET parent = ?2, rev = ?3 WHERE id = ?1",
            params![id, parent.as_str(), self.write.rev],
        )?;
        Ok(())
    }
    /// Burada silinmiş ama web'de değişmiş sayfa, bilinen notlarıyla geri gelir. Yazısı yeniden istenir.
    fn revive(&mut self, id: &str, page: &Map<String, Value>) -> Result<()> {
        let db = self.write.tx;
        tables::set_unseen(db, "pages", id, None)?;
        self.open(id, page)?;
        for note in tables::notes_known(db, id)? {
            // Not ayrıca silindiyse o silme gönderilecektir.
            let erased: bool = db.query_row(
                "SELECT EXISTS (SELECT 1 FROM erased WHERE kind = 'comments' AND id = ?1)",
                [&note],
                |r| r.get(0),
            )?;
            if let (Some(mut value), false) = (tables::base(db, Table::Comments, &note)?, erased) {
                value.retain(|name, value| name != "id" && !value.is_null());
                self.write.put(Table::Comments, &note, &value)?;
            }
        }
        let mut known = tables::known(db, id)?;
        known.wanted = known.rev.max(1);
        known.digest.clear();
        tables::set_known(db, id, &known)?;
        tables::set_unseen(db, "contents", id, None)?;
        self.news.pages.insert(id.into());
        self.news.revived.insert(id.into());
        Ok(())
    }

    /// Tek kaydı yazar. Bu sürümün yazamadığı bir kayıt (yeni bir sayfa türü gibi) kenara konur, öbürlerini durdurmaz.
    fn tried(
        &mut self,
        table: Table,
        id: &str,
        given: &Value,
        work: impl FnOnce(&mut Self) -> Result<()>,
    ) -> Result<()> {
        let db = self.write.tx;
        db.execute_batch("SAVEPOINT tried")?;
        let done = work(self);
        match done {
            Err(error) if matches!(error.kind, ErrorKind::Invalid | ErrorKind::Other) => {
                db.execute_batch("ROLLBACK TO tried; RELEASE tried")?;
                super::diff::stick(db, table.name(), id, 0, "bu sürüm okuyamadı")?;
                tables::set_unseen(db, table.name(), id, Some(given))
            }
            done => {
                db.execute_batch("RELEASE tried")?;
                db.execute(
                    "DELETE FROM cloud_stuck WHERE kind = ?1 AND id = ?2 AND rev = 0",
                    [table.name(), id],
                )?;
                done
            }
        }
    }

    fn page(&mut self, given: &Value, foreign: bool) -> Result<()> {
        let db = self.write.tx;
        let id = text(given, "id");
        let Some(given) = &fields_of(Table::Pages, given) else {
            return Ok(());
        };
        let base = tables::base(db, Table::Pages, id)?;
        let Some(here) = tables::local(db, Table::Pages, id)? else {
            match &base {
                None => {
                    self.open(id, given)?;
                    self.news.pages.insert(id.into());
                }
                // Kendi gönderdiğimiz geri geldi; bu sırada burada silinmiş.
                Some(base) if !foreign && !changed(given, base) => {}
                Some(_) => self.revive(id, given)?,
            }
            return tables::set_base(db, Table::Pages, id, given);
        };
        let written = tables::digest_of(db, id)? != tables::known(db, id)?.digest;
        let (set, mut base) = settle(&here, base.as_ref(), given);
        let mut set = set;
        if written {
            // Burada yazılan daha gitmedi; düzenlenme zamanı da burasınındır.
            set.remove("edited_at");
        }
        base.insert(
            "edited_at".into(),
            given.get("edited_at").cloned().unwrap_or_default(),
        );
        tables::set_base(db, Table::Pages, id, &base)?;
        self.mark(Table::Pages, id, &base, given)?;
        if let Some(parent) = set.remove("parent") {
            self.set_parent(id, &parent)?;
            self.news.pages.insert(id.into());
        }
        if !set.is_empty() {
            self.write.put(Table::Pages, id, &set)?;
            self.news.pages.insert(id.into());
        }
        Ok(())
    }

    /// Burada değiştiği için alınmayan bir alan kaldıysa web'deki hâl bir kenara yazılır.
    fn mark(
        &self,
        table: Table,
        id: &str,
        base: &Map<String, Value>,
        given: &Map<String, Value>,
    ) -> Result<()> {
        let left = changed(given, base).then(|| json!(given));
        tables::set_unseen(self.write.tx, table.name(), id, left.as_ref())
    }
    /// Alınmamış hâllere yeniden bakar: buradaki değişiklikten vazgeçildiyse web'deki alınır.
    /// Yoksa iki yan ayrı kalırdı; web o hâli bir daha göndermez.
    pub fn review(&mut self) -> Result<()> {
        let db = self.write.tx;
        let rows: Vec<(String, String, String)> = db
            .prepare("SELECT kind, id, value FROM cloud_unseen")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (kind, id, value) in rows {
            let value = crate::store::parse(value)?;
            let page = if kind == "contents" { "pages" } else { &kind };
            let Some(table) = table_of(page) else {
                continue;
            };
            let Some(here) = tables::local(db, table, &id)? else {
                continue;
            };
            if kind == "contents" {
                let mut known = tables::known(db, &id)?;
                if tables::digest_of(db, &id)? == known.digest {
                    known.wanted = value.as_i64().unwrap_or(1).max(1);
                    tables::set_known(db, &id, &known)?;
                    tables::set_unseen(db, "contents", &id, None)?;
                }
            } else if let Some(given) = value.as_object() {
                let base = tables::base(db, table, &id)?;
                if settle(&here, base.as_ref(), given).0.is_empty() {
                    continue;
                }
                match table {
                    Table::Pages => {
                        self.tried(table, &id, &value, |take| take.page(&value, false))?;
                        self.straighten(vec![id], &HashMap::new())?;
                    }
                    Table::Comments => {
                        self.tried(table, &id, &value, |take| take.note(&value))?;
                    }
                    _ => {
                        if self.small(table, &id, given)? {
                            self.news.settings.insert(id);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// Taşımalar birleşince sayfa kendi altına düşebilir. O sayfalar sunucudaki yerlerini alır; oradaki ağaç döngüsüzdür.
    fn untangle(&mut self, pages: &[Value]) -> Result<()> {
        let theirs: HashMap<&str, &Value> = pages
            .iter()
            .map(|page| (text(page, "id"), &page["parent"]))
            .collect();
        let start: Vec<String> = theirs.keys().map(|id| (*id).to_owned()).collect();
        self.straighten(start, &theirs)
    }
    /// Gönderilen taşıma sunucuda döngü yaptı: sayfa oradaki yerine döner.
    pub fn move_back(&mut self, id: &str) -> Result<()> {
        let base = tables::base(self.write.tx, Table::Pages, id)?.unwrap_or_default();
        self.set_parent(id, base.get("parent").unwrap_or(&Value::Null))?;
        self.news.pages.insert(id.into());
        self.news.moved.insert(id.into());
        self.straighten(vec![id.into()], &HashMap::new())
    }
    fn straighten(&mut self, start: Vec<String>, theirs: &HashMap<&str, &Value>) -> Result<()> {
        let db = self.write.tx;
        for id in start {
            // İlk turda sunucudaki yerlere, o da yetmezse en üste konur.
            for last in [false, true] {
                let mut round = Vec::new();
                let mut at = Some(id.clone());
                while let Some(id) = at {
                    if round.contains(&id) {
                        round.drain(..round.iter().position(|each| *each == id).unwrap_or(0));
                        break;
                    }
                    let up: Option<Option<String>> = rusqlite::OptionalExtension::optional(
                        db.prepare_cached("SELECT parent FROM pages WHERE id = ?1")?
                            .query_row([&id], |r| r.get(0)),
                    )?;
                    round.push(id);
                    at = up.flatten();
                    if at.is_none() {
                        round.clear();
                    }
                }
                if round.is_empty() {
                    break;
                }
                for id in round {
                    let mut base = tables::base(db, Table::Pages, &id)?.unwrap_or_default();
                    let known = theirs.get(id.as_str()).map(|parent| (*parent).clone());
                    let parent = known
                        .or_else(|| base.get("parent").cloned())
                        .filter(|_| !last)
                        .unwrap_or_default();
                    self.set_parent(&id, &parent)?;
                    if !base.is_empty() && !last {
                        base.insert("parent".into(), parent);
                        tables::set_base(db, Table::Pages, &id, &base)?;
                    }
                    self.news.pages.insert(id.clone());
                    self.news.moved.insert(id);
                }
            }
        }
        Ok(())
    }

    /// Hangi sayfaların yazısı web'de yenilendi? Burada yazılmışsa alınmaz: `base` eski kalır, sunucu çakışmayı görür.
    fn contents_named(&mut self, contents: &[Value], ops: &[Value], tab: &str) -> Result<()> {
        let db = self.write.tx;
        let sent: HashSet<&str> = ops
            .iter()
            .filter(|op| op["op"] == json!("content"))
            .map(|op| text(op, "id"))
            .collect();
        for each in contents {
            let (Some(page), Some(rev)) = (each[0].as_str(), each[1].as_i64()) else {
                continue;
            };
            let mut known = tables::known(db, page)?;
            if rev <= known.rev && known.wanted == 0 {
                continue;
            }
            if tables::local(db, Table::Pages, page)?.is_none() {
                continue;
            }
            if each[2] == json!(tab) && sent.contains(page) {
                // Yanıtı kaybolmuş kendi yazımız; sunucuda duran odur.
                known.rev = rev;
            } else if tables::digest_of(db, page)? == known.digest {
                known.wanted = rev;
            } else {
                tables::set_unseen(db, "contents", page, Some(&json!(rev)))?;
                continue;
            }
            tables::set_known(db, page, &known)?;
        }
        Ok(())
    }

    /// İstenen içerikler geldi.
    pub fn contents(&mut self, answer: &Value) -> Result<()> {
        let db = self.write.tx;
        for page in list(answer, "none") {
            if let Some(page) = page.as_str() {
                let known = Known {
                    wanted: 0,
                    ..tables::known(db, page)?
                };
                tables::set_known(db, page, &known)?;
            }
        }
        for each in list(answer, "pages") {
            let page = text(each, "page");
            let mut known = tables::known(db, page)?;
            if known.wanted == 0 || tables::local(db, Table::Pages, page)?.is_none() {
                continue;
            }
            known.wanted = 0;
            if tables::digest_of(db, page)? != known.digest {
                // İnerken burada yazıldı; sonraki gönderimde çakışma olarak çözülür.
                tables::set_known(db, page, &known)?;
                tables::set_unseen(db, "contents", page, Some(&each["rev"]))?;
                continue;
            }
            let Some(content) = super::wire::read(text(each, "content").as_bytes()) else {
                tables::set_known(db, page, &known)?;
                super::diff::stick(db, "contents", page, 0, "okunamadı")?;
                continue;
            };
            let written = Written {
                content,
                ..written_in(each)
            };
            self.write.content(
                page,
                &written.content,
                &written.text,
                &written.links,
                &written.tasks,
            )?;
            // İçerik yazılınca düzenlenme zamanı şimdi olur; web'dekine döner.
            if let Some(edited) = tables::base(db, Table::Pages, page)?
                .and_then(|base| base.get("edited_at")?.as_i64())
            {
                db.execute(
                    "UPDATE pages SET edited_at = ?2 WHERE id = ?1",
                    params![page, edited],
                )?;
            }
            known.rev = each["rev"].as_i64().unwrap_or(0);
            known.taken = known.rev;
            known.digest = tables::digest_of(db, page)?;
            tables::set_known(db, page, &known)?;
            self.news.contents.insert(page.into());
        }
        Ok(())
    }

    fn note(&mut self, given: &Value) -> Result<()> {
        let db = self.write.tx;
        let (id, page) = (text(given, "id"), text(given, "page"));
        let Some(record) = &fields_of(Table::Comments, given) else {
            return Ok(());
        };
        if tables::local(db, Table::Pages, page)?.is_none() {
            // Not, burada silinip silmesi daha gitmemiş sayfaya yazılmış: sayfa geri gelir.
            let base = tables::base(db, Table::Comments, id)?;
            let Some(up) = tables::base(db, Table::Pages, page)? else {
                return Ok(());
            };
            if base.is_some_and(|base| !changed(record, &base)) {
                return Ok(());
            }
            self.revive(page, &up)?;
            self.set_parent(page, up.get("parent").unwrap_or(&Value::Null))?;
        }
        if self.small(Table::Comments, id, record)? {
            self.news.comments.insert(page.into());
        }
        Ok(())
    }

    /// Kenar notu ya da ayar. Bir şey yazıldıysa `true`.
    fn small(&mut self, table: Table, id: &str, given: &Map<String, Value>) -> Result<bool> {
        let db = self.write.tx;
        let base = tables::base(db, table, id)?;
        let Some(here) = tables::local(db, table, id)? else {
            let echo = base.is_some_and(|base| !changed(given, &base));
            tables::set_base(db, table, id, given)?;
            if echo {
                return Ok(false);
            }
            let mut set = given.clone();
            set.remove("id");
            self.write.put(table, id, &set)?;
            return Ok(true);
        };
        let (set, base) = settle(&here, base.as_ref(), given);
        tables::set_base(db, table, id, &base)?;
        if !set.is_empty() {
            self.write.put(table, id, &set)?;
        }
        self.mark(table, id, &base, given)?;
        Ok(!set.is_empty())
    }

    /// Eski sürümün alıp attığı ayarlar. Burada değiştirilmiş olan kalır ve gönderilir; web'de olmayana dokunulmaz.
    pub fn late(&mut self, said: &Value) -> Result<()> {
        let db = self.write.tx;
        for id in tables::LATE {
            if tables::local(db, Table::Settings, id)?.is_some() {
                tables::look_again(db, Table::Settings, id)?;
            }
            let Some(value) = said["settings"].get(id) else {
                continue;
            };
            let given = Map::from_iter([
                ("id".to_owned(), json!(id)),
                ("value".to_owned(), value.clone()),
            ]);
            if self.small(Table::Settings, id, &given)? {
                self.news.settings.insert(id.into());
            }
        }
        Ok(())
    }

    /// Web'de silinen kenar notu ya da ayar; burada değişmişse kalır ve yeniden gönderilir.
    fn small_gone(&mut self, table: Table, id: &str, news: &Value) -> Result<()> {
        let db = self.write.tx;
        let again = match table {
            Table::Settings => news["settings"].get(id).is_some(),
            _ => list(news, "comments")
                .iter()
                .any(|note| text(note, "id") == id),
        };
        if again {
            return Ok(());
        }
        let Some(here) = tables::local(db, table, id)? else {
            return tables::drop_base(db, table, id);
        };
        let base = tables::base(db, table, id)?;
        if base.is_none_or(|base| changed(&here, &base)) {
            return tables::forget(db, table, id);
        }
        self.write.erase(table, id)?;
        tables::drop_base(db, table, id)?;
        match table {
            Table::Comments => self
                .news
                .comments
                .insert(here["page"].as_str().unwrap_or_default().into()),
            _ => self.news.settings.insert(id.into()),
        };
        Ok(())
    }

    /// Çakışmada, gönderirken burada ya da arada web'de, üstüne yazılan hâller; bu yanın geçmişine de girer.
    pub fn kept(&mut self, kept: &Value) -> Result<()> {
        let db = self.write.tx;
        for each in kept.as_array().into_iter().flatten() {
            let page = text(each, "page");
            let Some(content) = super::wire::read(text(each, "content").as_bytes()) else {
                continue;
            };
            if tables::local(db, Table::Pages, page)?.is_none() {
                // Yanıt gelmeden burada silinmiş. Ezilen yazı görülmediği için silme sunucuda geri çevrilsin.
                if let Some(base) = tables::base(db, Table::Pages, page)? {
                    tables::set_unseen(db, "pages", page, Some(&json!(base)))?;
                }
                continue;
            }
            let title = text(each, "title");
            let content = content.to_string();
            let known: bool = db.query_row(
                "SELECT EXISTS (SELECT 1 FROM versions WHERE page = ?1 AND title = ?2 AND content = ?3)",
                [page, title, &content],
                |r| r.get(0),
            )?;
            if !known {
                let id: String =
                    db.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
                let time = each["created_at"].as_i64().unwrap_or(0);
                self.write.add_version(&id, page, title, &content, time)?;
                self.news.conflicts.insert(page.into());
            }
        }
        Ok(())
    }
}

/// Bu sürümün bildiği alanlar; sunucu yarın yeni bir alan eklerse eski uygulama durmaz.
fn fields_of(table: Table, given: &Value) -> Option<Map<String, Value>> {
    let mut fields = given.as_object().cloned()?;
    fields.get("id")?.as_str()?;
    fields.retain(|name, _| name == "id" || table.knows(name));
    Some(fields)
}

/// Gelen hâlden yazılacak alanlar ve yeni bilinen hâl. Burada değişmiş alana dokunulmaz.
fn settle(
    here: &Map<String, Value>,
    base: Option<&Map<String, Value>>,
    given: &Map<String, Value>,
) -> (Map<String, Value>, Map<String, Value>) {
    let (mut set, mut next) = (Map::new(), given.clone());
    for (name, theirs) in given {
        let Some(mine) = here.get(name).filter(|_| name != "id") else {
            continue;
        };
        if same(mine, theirs) {
            continue;
        }
        // Sunucuda olduğu bilinmiyordu: ortak bir eski hâl yoktur, ayrı olan her alan burada yazılmış sayılır.
        let old = base.map_or(&Value::Null, |base| base.get(name).unwrap_or(&Value::Null));
        if name == "edited_at" || same(mine, old) {
            set.insert(name.clone(), theirs.clone());
        } else {
            next.insert(name.clone(), old.clone());
        }
    }
    (set, next)
}

/// İşlemdeki ya da yanıttaki yazı.
fn written_in(value: &Value) -> Written {
    Written {
        content: value["content"].clone(),
        text: text(value, "text").into(),
        links: list(value, "links")
            .iter()
            .filter_map(|link| link.as_str().map(str::to_owned))
            .collect(),
        tasks: list(value, "tasks")
            .iter()
            .filter_map(|task| serde_json::from_value::<Task>(task.clone()).ok())
            .collect(),
    }
}

/// Elle ya da eski bir kopyayla eksilmiş kayıtlar. Silindiğine dair iz yoksa bu bir silme değildir:
/// web'e gönderilmez, bilinen hâlinden geri konur, yazısı yeniden istenir.
pub fn repair(write: &Writer, news: &mut News) -> Result<()> {
    let db = write.tx;
    let mut take = Take { write, news };
    for table in [Table::Pages, Table::Comments, Table::Settings] {
        for id in lost(db, table)? {
            let Some(mut value) = tables::base(db, table, &id)? else {
                continue;
            };
            match table {
                Table::Pages => {
                    take.revive(&id, &value)?;
                    take.straighten(vec![id], &HashMap::new())?;
                }
                _ => {
                    value.retain(|name, value| name != "id" && !value.is_null());
                    write.put(table, &id, &value)?;
                }
            }
        }
    }
    let fix = "UPDATE cloud_contents SET wanted = max(rev, 1), digest = '' WHERE";
    db.execute(&format!("{fix} {LOST_CONTENTS}"), [])?;
    Ok(())
}
/// Bir zamanlar burada duran ama satırı kaybolmuş yazılar.
const LOST_CONTENTS: &str = "digest <> '' AND wanted = 0 AND page IN (SELECT id FROM pages) AND page NOT IN (SELECT page FROM contents)";

fn lost(db: &rusqlite::Connection, table: Table) -> Result<Vec<String>> {
    let name = table.name();
    // Sayfası olmayan notun yokluğu olağandır; sayfayla birlikte silinmiştir.
    let more = match table {
        Table::Comments => "AND json_extract(b.value, '$.page') IN (SELECT id FROM pages)",
        _ => "",
    };
    let mut query = db.prepare(&format!(
        "SELECT b.id FROM cloud_base b WHERE b.kind = '{name}' AND b.id NOT IN (SELECT id FROM {name})
         AND NOT EXISTS (SELECT 1 FROM erased e WHERE e.kind = '{name}' AND e.id = b.id) {more}"
    ))?;
    let ids = query.query_map([], |r| r.get(0))?;
    Ok(ids.collect::<rusqlite::Result<_>>()?)
}
/// Onarılacak bir şey var mı? Her turda bakılır, yalnız okur.
pub fn is_damaged(db: &rusqlite::Connection) -> Result<bool> {
    for table in [Table::Pages, Table::Comments, Table::Settings] {
        if !lost(db, table)?.is_empty() {
            return Ok(true);
        }
    }
    let sql = format!("SELECT EXISTS (SELECT 1 FROM cloud_contents WHERE {LOST_CONTENTS})");
    Ok(db.query_row(&sql, [], |r| r.get(0))?)
}

/// Silinmek üzereyken "bende kalsın" denen sayfalar: silme gönderilmez, bilinen hâlleri geri konur.
pub fn undo_erased(write: &Writer, news: &mut News, link: &Link) -> Result<()> {
    let ids: Vec<String> = write
        .tx
        .prepare(
            "SELECT e.id FROM erased e JOIN cloud_base b ON b.kind = e.kind AND b.id = e.id WHERE e.kind = 'pages' AND e.rev > ?1",
        )?
        .query_map([link.seen], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    // Yanıt yalnız fren tuttuysa geçerlidir; birkaç sayfanın olağan silinmesi geri alınmaz.
    if !is_many(ids.len(), ids.len() + count_live(write.tx)?) {
        return Ok(());
    }
    let mut take = Take { write, news };
    for id in &ids {
        if let Some(page) = tables::base(write.tx, Table::Pages, id)? {
            take.revive(id, &page)?;
        }
    }
    take.straighten(ids, &HashMap::new())
}
