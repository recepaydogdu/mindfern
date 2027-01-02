//! Bir eşitleme turu: önce yereldekiler gider, sonra web'dekiler alınır. Ağ beklenirken hiçbir kilit
//! tutulmaz; her adımın sonucu tek işlemle yazılır, tur nerede kesilirse kesilsin oradan sürer.

use super::diff::{self, Memory, Next};
use super::tables::{self, Link};
use super::take::{is_damaged, repair, undo_erased, Take};
use super::wire::{Fault, Wire};
use crate::store::{now, ErrorKind, Result, Store, StoreError, Table};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::Duration,
};

pub use super::take::{Brake, News};

/// Bir istekte istenen en çok içerik (`server/src/store.ts`).
const PAGES_AT_ONCE: usize = 50;
/// İlk yüklemenin günde yazabileceği satır. Sunucu hesaba günde 20.000 verir (`server/src/limits.ts`); kalanı
/// o gün web'de ve burada yazılacaklar içindir.
const ROWS_A_DAY: i64 = 15_000;
/// Bir kaydın yaklaşık yazdığı satır.
const ROWS_PER_STEP: i64 = 5;
/// Not yeri doluysa bu arayla yeniden denenir.
const NO_ROOM: Duration = Duration::from_secs(30 * 60);
const DAY: i64 = 24 * 60 * 60 * 1000;
/// Bir turdaki en çok istek; yazmaya hiç ara verilmezse tur yine de biter.
const LONGEST: usize = 5000;
/// Sunucu aynı sayfayı bu kadar kez "yok" derse o kayıt bir kenara konur.
const PATIENCE: u32 = 3;

/// Alanın deposu. Her çağrı kendi kilidini alıp bırakır; arada başkaları yazabilir.
pub trait Place {
    fn with<T>(&self, work: impl FnOnce(&mut Store) -> Result<T>) -> Result<T>;
}
impl Place for std::sync::Mutex<Store> {
    fn with<T>(&self, work: impl FnOnce(&mut Store) -> Result<T>) -> Result<T> {
        work(
            &mut self
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        )
    }
}

/// Tur nasıl bitti?
#[derive(Debug, Clone, PartialEq)]
pub enum End {
    /// Alan bağlı değil; hiçbir istek çıkmadı.
    Unlinked,
    /// İki yan da eşit.
    Done,
    /// Daha iş var; hemen yeni tur başlayabilir.
    More,
    /// Bugünün yükleme payı bitti; yarın sürer.
    Tomorrow,
    /// Durdu; kişi bir şey seçmeden sürmez. Nedenleri [`Link::why`]da, `owner` ve `off` ayrıca.
    Stopped(String),
    /// Silinecek sayfa çok; kişiye sorulur. `true`: web'de silinmişler.
    Asking(usize, bool),
    /// Web'den gelenler alındı ama buradakiler şimdi gidemiyor: günlük hak ya da not yeri dolu.
    Held(Fault),
    /// Şimdi olmadı; [`wait_for`] kadar beklenip yeniden denenir.
    Failed(Fault),
}

#[derive(Debug)]
pub struct Outcome {
    pub end: End,
    pub news: News,
}

/// Tur ne gönderebilir?
#[derive(Debug, Default, Clone, PartialEq)]
pub enum Mood {
    #[default]
    Free,
    /// Not yeri dolmuştu; açılmış mı diye az az denenir.
    Careful,
    /// Not yeri dolu: yalnız silinenler gider, onlar yer açar.
    Erasing,
    /// Günlük hak dolu: yalnız web'den gelenler alınır.
    Quiet(Fault),
}

pub struct Pass<'a, P: Place, W: Wire> {
    pub place: &'a P,
    pub wire: &'a W,
    /// Şu an girilmiş hesap.
    pub owner: &'a str,
    /// Motorun her başlayışında yeniden üretilir. Kalıcı olsaydı veritabanı kopyalanmış iki Mac birbirini görmezdi.
    pub tab: &'a str,
    /// Web'de alan açılırken verilecek ad ve simge.
    pub name: &'a str,
    pub icon: &'a Value,
    pub brake: Brake,
    pub mood: Mood,
    pub stop: &'a AtomicBool,
}

/// Turun içinde ne yapılacağı.
enum Step {
    Go,
    /// Şimdi gönderilemiyor; web'den gelenler yine alınır.
    Held(Fault),
    End(End),
}
struct Parcel {
    id: String,
    tab: String,
    ops: Vec<Value>,
    upto: i64,
    /// Önceki bir denemeden kaldı; sunucuya ulaşıp ulaşmadığı bilinmiyor.
    old: bool,
}

fn broken(message: &str) -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: message.into(),
    }
}
fn random(store: &Store) -> Result<String> {
    Ok(store
        .connection()
        .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?)
}

/// Art arda `failures` kez olmadıysa sonraki denemeye kadar geçecek süre. Sunucunun istediği daha uzunsa o geçerlidir.
pub fn wait_for(fault: &Fault, failures: u32) -> Duration {
    match fault {
        // Hak herkese aynı anda yenilenir; bütün Mac'ler o anda birden yüklenmesin.
        Fault::Limit { wait, .. } => {
            let spread = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |now| u64::from(now.subsec_nanos()));
            let most = (wait.as_secs() / 10).min(5 * 60);
            return *wait + Duration::from_secs(1 + spread % (most + 1));
        }
        Fault::NoRoom | Fault::NoSpaces => return NO_ROOM,
        _ => {}
    }
    let most = Duration::from_secs(match fault {
        Fault::Busy(_) => 30 * 60,
        _ => 2 * 60,
    });
    let grown = Duration::from_secs(2_u64.saturating_mul(1 << failures.min(12))).min(most);
    match fault {
        Fault::Busy(Some(asked)) => grown.max(*asked),
        _ => grown,
    }
}

impl<P: Place, W: Wire> Pass<'_, P, W> {
    pub fn run(&self) -> Result<Outcome> {
        let mut news = News::default();
        let end = self.go(&mut news)?;
        Ok(Outcome { end, news })
    }

    fn link(&self) -> Result<Option<Link>> {
        self.place.with(|store| tables::link(store))
    }

    /// `run` gibi; yarıda hata çıksa da o ana kadar yazılanlar `news`te kalır.
    pub fn go(&self, news: &mut News) -> Result<End> {
        let mut memory = Memory::new(self.brake == Brake::Erase);
        memory.tight = matches!(self.mood, Mood::Careful | Mood::Erasing);
        memory.erasing = self.mood == Mood::Erasing;
        if memory.tight {
            memory.most = 1;
        }
        // Buradakiler neden gidemiyor? Doluysa tur yalnız dinler.
        let mut held = match &self.mood {
            Mood::Quiet(fault) => Some(fault.clone()),
            Mood::Erasing => Some(Fault::NoRoom),
            _ => None,
        };
        let mut mute = matches!(self.mood, Mood::Quiet(_));
        let mut misses: HashMap<String, u32> = HashMap::new();
        // Bu turda sunucudan bir kez haber alındı mı, ilk yükleme denetlendi mi?
        let (mut heard, mut checks) = (false, 0);
        for round in 0..LONGEST {
            if self.stop.load(SeqCst) {
                return Ok(End::More);
            }
            let Some(link) = self.link()? else {
                return Ok(End::Unlinked);
            };
            if link.state == "off" || link.state == "paused" {
                let why = if link.state == "off" {
                    "off"
                } else {
                    &link.why
                };
                return Ok(End::Stopped(why.into()));
            }
            // Başka hesapla girildiyse bu alandan hiçbir şey çıkmaz.
            if link.owner != self.owner {
                return Ok(End::Stopped("owner".into()));
            }
            if link.born.is_empty() {
                match self.meet(&link)? {
                    Step::Go | Step::Held(_) => continue,
                    Step::End(end) => return Ok(end),
                }
            }
            if round == 0 {
                self.mend(&link, news)?;
            }
            if let (true, 0, Mood::Quiet(fault)) = (mute, round, &self.mood) {
                if self.is_sending()? {
                    return Ok(End::Failed(fault.clone()));
                }
            }
            if link.state != "taking" && !mute {
                if link.state == "filling" && link.day == now() / DAY && link.rows >= ROWS_A_DAY {
                    return Ok(End::Tomorrow);
                }
                match self.parcel(&link, &mut memory, news)? {
                    Prepared::Brake(count) => return self.pause_for(count, false),
                    Prepared::Parcel(parcel) => {
                        // Silmek bile sığmıyorsa denenecek başka bir şey yoktur.
                        let is_erase =
                            matches!(&parcel.ops[..], [op] if op["op"] == json!("erase"));
                        match self.send(&link, parcel, &mut memory, &mut misses, news)? {
                            Step::Go => {
                                heard = true;
                                // Silinenler yer açmış olabilir; kalanlar yeni turda denenir.
                                if memory.erasing {
                                    return Ok(End::More);
                                }
                                continue;
                            }
                            Step::Held(fault) => {
                                mute = fault != Fault::NoRoom || is_erase;
                                held = Some(fault);
                                continue;
                            }
                            Step::End(end) => return Ok(end),
                        }
                    }
                    // Büyük bir kayıt sığmamıştı ama küçük küçük hepsi gitti.
                    Prepared::Nothing if memory.heavy.is_empty() && !memory.erasing => held = None,
                    Prepared::Nothing => {}
                }
            }
            if !heard {
                match self.hear(&link, news)? {
                    Step::Go | Step::Held(_) => {
                        heard = true;
                        memory.doubt();
                        continue;
                    }
                    Step::End(end) => return Ok(end),
                }
            }
            if let Some(step) = self.catch_up(&link, news)? {
                match step {
                    Step::Go | Step::Held(_) => {
                        memory.doubt();
                        continue;
                    }
                    Step::End(end) => return Ok(end),
                }
            }
            if let Some(ids) = self.wanted()? {
                match self.fetch(&link, &ids, news)? {
                    Step::Go | Step::Held(_) => continue,
                    Step::End(end) => return Ok(end),
                }
            }
            if let Some(fault) = held {
                return Ok(End::Held(fault));
            }
            if link.state == "filling" {
                checks += 1;
                match self.finish(&link)? {
                    Checked::Even => {}
                    Checked::Behind => heard = false,
                    Checked::End(end) => return Ok(end),
                }
                memory.doubt();
                if checks > PATIENCE {
                    return Ok(End::More);
                }
                continue;
            }
            self.place.with(|store| {
                let db = store.connection();
                db.execute(
                    "UPDATE cloud SET last = ?1, state = CASE state WHEN 'taking' THEN 'on' ELSE state END
                     WHERE state = 'taking' OR abs(?1 - last) > 60000",
                    [now()],
                )?;
                Ok(())
            })?;
            return Ok(End::Done);
        }
        Ok(End::More)
    }

    /// Ağdan sonra: alan bu arada ayrılmış ya da başka yere bağlanmış olabilir; o zaman yanıt atılır.
    fn after<T>(
        &self,
        link: &Link,
        work: impl FnOnce(&mut Store) -> Result<T>,
    ) -> Result<Option<T>> {
        self.place.with(|store| {
            let still = tables::link(store)?.is_some_and(|now| {
                (&now.owner, &now.space, &now.state) == (&link.owner, &link.space, &link.state)
            });
            still.then(|| work(store)).transpose()
        })
    }

    fn pause(&self, why: &str) -> Result<End> {
        self.place
            .with(|store| tables::stop(store.connection(), "paused", why))?;
        Ok(End::Stopped(why.into()))
    }
    fn pause_for(&self, count: usize, theirs: bool) -> Result<End> {
        self.pause(if theirs { "brake-in" } else { "brake-out" })?;
        Ok(End::Asking(count, theirs))
    }

    /// İstek bütünüyle geri çevrildi.
    fn failed(&self, link: &Link, fault: Fault) -> Result<Step> {
        if fault != Fault::Missing {
            return Ok(Step::End(End::Failed(fault)));
        }
        // Alan silinmiş mi, yerine başkası mı var, yoksa sunucu eski bir hâline mi dönmüş?
        let why = match self.wire.ask(
            "changes",
            Some(&link.space),
            &json!({ "since": link.since }),
        ) {
            Err(Fault::Missing) => "gone",
            Err(fault) => return Ok(Step::End(End::Failed(fault))),
            Ok(said) if said["born"] != json!(link.born) => "other",
            Ok(_) => "behind",
        };
        self.pause(why).map(Step::End)
    }

    /// Web'deki alanla ilk karşılaşma. Alanın kimliği bağlanırken yazılmıştır: yanıt kaybolursa ikincisi açılmaz.
    fn meet(&self, link: &Link) -> Result<Step> {
        let ask = |work: &str, space: Option<&str>, body: Value| self.wire.ask(work, space, &body);
        let filling = link.state == "filling";
        if filling {
            let all = match ask("list", None, json!({})) {
                Ok(all) => all,
                Err(fault) => return Ok(Step::End(End::Failed(fault))),
            };
            let has = |name: &str| {
                all[name]
                    .as_array()
                    .is_some_and(|all| all.iter().any(|one| one["id"] == json!(link.space)))
            };
            if has("deleted") {
                return self.pause("gone").map(Step::End);
            }
            if !has("list") {
                let new = json!({ "id": link.space, "name": self.name, "icon": self.icon });
                if let Err(fault) = ask("add", None, new) {
                    return Ok(Step::End(End::Failed(fault)));
                }
            }
            if let Err(fault) = ask("fill", Some(&link.space), json!({ "on": true })) {
                return self.failed(link, fault);
            }
        }
        // İndirilen alanda sayfalar bu yanıtla gelir; kimlik onlarla aynı işlemde yazılır.
        let said = match ask("changes", Some(&link.space), json!({ "since": 0 })) {
            Ok(said) => said,
            Err(Fault::Missing) => return self.pause("gone").map(Step::End),
            Err(fault) => return Ok(Step::End(End::Failed(fault))),
        };
        let Some(born) = said["born"].as_str().filter(|born| !born.is_empty()) else {
            return Ok(Step::End(End::Failed(Fault::OldApp)));
        };
        self.after(link, |store| {
            store.transact(|write| {
                write.tx.execute("UPDATE cloud SET born = ?1", [born])?;
                tables::set_once(write.tx, "late", born)?;
                let mut unused = News::default();
                let mut take = Take {
                    write,
                    news: &mut unused,
                };
                take.news(&said, &[], "", Brake::Erase).map(|_| ())
            })
        })?;
        Ok(Step::Go)
    }

    /// Frene verilen "bende kalsın" yanıtı ve izsiz eksilmiş kayıtlar.
    fn mend(&self, link: &Link, news: &mut News) -> Result<()> {
        self.place.with(|store| {
            if self.brake == Brake::Keep {
                store.transact(|write| undo_erased(write, news, link))?;
            }
            let tx = store.connection().unchecked_transaction()?;
            tables::try_late(&tx, now() / DAY)?;
            tx.commit()?;
            if is_damaged(store.connection())? {
                store.transact(|write| repair(write, news))?;
            }
            Ok(())
        })
    }

    /// Yanıtı gelmemiş kayıt varsa odur; yoksa değişenlerden yenisi hazırlanır ve göndermeden önce yazılır.
    fn parcel(&self, link: &Link, memory: &mut Memory, news: &mut News) -> Result<Prepared> {
        self.place.with(|store| {
            let old: Option<(String, i64, String)> = store
                .connection()
                .query_row("SELECT id, upto, body FROM cloud_sending", [], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })
                .optional()?;
            if let Some((id, upto, body)) = old {
                let mut body = crate::store::parse(body)?;
                let ops = body["ops"].as_array_mut().map(std::mem::take);
                return Ok(Prepared::Parcel(Parcel {
                    id,
                    upto,
                    tab: body["tab"].as_str().unwrap_or_default().into(),
                    ops: ops.unwrap_or_default(),
                    old: true,
                }));
            }
            let unseen: bool = store.connection().query_row(
                "SELECT EXISTS (SELECT 1 FROM cloud_unseen)",
                [],
                |r| r.get(0),
            )?;
            if unseen {
                store.transact(|write| Take { write, news }.review())?;
            }
            let id = random(store)?;
            let db = store.connection();
            let tx = db.unchecked_transaction()?;
            let current = tables::read(&tx)?.unwrap_or_else(|| link.clone());
            let prepared = match diff::next(&tx, &current, memory)? {
                Next::Brake(count) => Prepared::Brake(count),
                Next::Nothing(upto) => {
                    if upto > current.seen {
                        tx.execute("UPDATE cloud SET seen = ?1", [upto])?;
                    }
                    Prepared::Nothing
                }
                Next::Send { ops, upto } => {
                    let body = json!({ "tab": self.tab, "ops": ops });
                    tx.execute(
                        "INSERT INTO cloud_sending VALUES (?1, ?2, ?3, ?4)",
                        params![id, now(), upto, body.to_string()],
                    )?;
                    Prepared::Parcel(Parcel {
                        id,
                        upto,
                        tab: self.tab.into(),
                        ops,
                        old: false,
                    })
                }
            };
            tx.commit()?;
            Ok(prepared)
        })
    }

    fn send(
        &self,
        link: &Link,
        parcel: Parcel,
        memory: &mut Memory,
        misses: &mut HashMap<String, u32>,
        news: &mut News,
    ) -> Result<Step> {
        let body = json!({
            "via": self.tab, "since": link.since, "keep": true, "born": link.born,
            "batches": [{ "id": parcel.id, "tab": parcel.tab, "ops": parcel.ops }],
        });
        let said = match self.wire.ask("apply", Some(&link.space), &body) {
            Ok(said) => said,
            Err(Fault::Invalid(why)) => {
                self.after(link, |store| {
                    self.refuse(store, &parcel, &why, memory, news)
                })?;
                return Ok(Step::Go);
            }
            // Bu yanıtta kayda hiç bakılmamıştır. İlk kez gidiyorsa bırakılır: hak yenilenince yenisi hazırlanır, o
            // zamana kadar web dinlenir. Önceki denemesi yolda kaybolduysa sunucuda yazılmış olabilir; ne olduğu
            // öğrenilmeden gelenler alınırsa sıra karışır ve silinen sayfa gitmiş sanılır. O yüzden hepsi bekler.
            Err(fault @ Fault::Limit { .. }) if !parcel.old => {
                self.drop_parcel(link)?;
                return Ok(Step::Held(fault));
            }
            Err(fault) => return self.failed(link, fault),
        };
        let result = &said["results"][0];
        if result["id"] != json!(parcel.id) || !said["rev"].is_i64() {
            return Ok(Step::End(End::Failed(Fault::Offline)));
        }
        let problem = &result["problem"];
        let kind = problem["kind"].as_str().unwrap_or_default();
        if kind == "notesFull" {
            // Sunucu kaydın hiçbir işlemini yazmadı: bırakılır, daha küçüğü hazırlanır. Yazılanlar burada durur.
            memory.no_room(&parcel.ops);
            self.drop_parcel(link)?;
            return Ok(Step::Held(Fault::NoRoom));
        }
        if !problem.is_null() && kind != "invalid" && kind != "missing" {
            return Ok(Step::End(End::Failed(Fault::Busy(None))));
        }
        let done = self.after(link, |store| {
            let ops: &[Value] = if problem.is_null() { &parcel.ops } else { &[] };
            let given = &said["news"];
            let mut asking = None;
            store.transact(|write| {
                let db = write.tx;
                let mut take = Take { write, news };
                if problem.is_null() {
                    db.execute("UPDATE cloud SET seen = max(seen, ?1)", [parcel.upto])?;
                    db.execute("DELETE FROM cloud_sending", [])?;
                }
                // Öğrenirken yeniden bakılması gereken çıkarsa `seen` geri çekilir; bu yüzden sonra gelir.
                take.learn(ops, &said["written"])?;
                if given.is_object() {
                    asking = take.news(given, ops, &parcel.tab, self.brake)?;
                } else {
                    db.execute("UPDATE cloud SET since = ?1", [said["rev"].as_i64()])?;
                }
                take.learn_erased(ops, given)?;
                take.kept(&said["kept"])?;
                for page in said["conflicts"].as_array().into_iter().flatten() {
                    news.conflicts.extend(page.as_str().map(str::to_owned));
                }
                for file in said["lacking"].as_array().into_iter().flatten() {
                    db.execute(
                        "INSERT INTO cloud_files (id, state) VALUES (?1, 'send') ON CONFLICT (id) DO UPDATE SET state = 'send'",
                        [file.as_str()],
                    )?;
                }
                db.execute(
                    "UPDATE cloud SET rows = CASE day WHEN ?1 THEN rows ELSE 0 END + ?2, day = ?1",
                    params![now() / DAY, said["rows"].as_i64().unwrap_or(0)],
                )?;
                Ok(())
            })?;
            if problem.is_null() {
                memory.grow();
                return Ok(asking);
            }
            // Sunucuda bu arada başka bir şey değiştiyse kayıt yeni hâle göre baştan hazırlanır.
            memory.doubt();
            let moved = given.is_object() && said["rev"].as_i64() > Some(link.since) && asking.is_none();
            let page = problem["page"].as_str().unwrap_or_default();
            let times = misses.entry(page.to_owned()).or_default();
            if kind == "missing" && !page.is_empty() {
                *times += 1;
            }
            let known = tables::base(store.connection(), Table::Pages, page)?.is_some();
            let gone = !page.is_empty() && tables::local(store.connection(), Table::Pages, page)?.is_none();
            if kind == "missing" && (known || gone) && *times <= PATIENCE {
                // Web'de kalıcı silinmiş sayfaya burada yazılmış: sayfa bütünüyle yeniden gönderilir.
                let tx = store.connection().unchecked_transaction()?;
                if !gone {
                    tables::forget(&tx, Table::Pages, page)?;
                    news.revived.insert(page.to_owned());
                }
                tx.execute("DELETE FROM cloud_sending", [])?;
                tx.commit()?;
            } else if moved {
                store.connection().execute("DELETE FROM cloud_sending", [])?;
            } else {
                let why = problem["message"].as_str().unwrap_or_default();
                self.refuse(store, &parcel, why, memory, news)?;
            }
            Ok(asking)
        })?;
        match done.flatten() {
            Some(count) => self.pause_for(count, true).map(Step::End),
            None => Ok(Step::Go),
        }
    }

    fn is_sending(&self) -> Result<bool> {
        self.place.with(|store| {
            Ok(store.connection().query_row(
                "SELECT EXISTS (SELECT 1 FROM cloud_sending)",
                [],
                |r| r.get(0),
            )?)
        })
    }
    fn drop_parcel(&self, link: &Link) -> Result<()> {
        self.after(link, |store| {
            store
                .connection()
                .execute("DELETE FROM cloud_sending", [])?;
            Ok(())
        })
        .map(|_| ())
    }

    /// Kayıt kurala uymuyor. Sorun tek bir işlemdedir: kayıt yarılanarak aranır, bulununca yalnız o kenara konur.
    fn refuse(
        &self,
        store: &mut Store,
        parcel: &Parcel,
        why: &str,
        memory: &mut Memory,
        news: &mut News,
    ) -> Result<()> {
        memory.doubt();
        store.transact(|write| {
            write.tx.execute("DELETE FROM cloud_sending", [])?;
            let [op] = &parcel.ops[..] else {
                memory.most = (parcel.ops.len() / 2).max(1);
                return Ok(());
            };
            memory.most = 1;
            let erasing = op["op"] == json!("erase");
            let id = op["id"]
                .as_str()
                .or(op["ids"][0].as_str())
                .unwrap_or_default();
            let set = op["set"].as_object();
            let moves = set.is_some_and(|set| set.get("parent").is_some_and(|up| !up.is_null()));
            if moves && op["table"] == json!("pages") {
                if set.is_some_and(|set| set.len() > 1) && memory.careful.insert(id.into()) {
                    return Ok(());
                }
                if set.is_some_and(|set| set.len() == 1) {
                    return Take { write, news }.move_back(id);
                }
            }
            let kind = match op["op"].as_str() {
                Some("content") => "contents",
                _ => op["table"].as_str().unwrap_or("pages"),
            };
            let table = if kind == "contents" { "pages" } else { kind };
            let sql = if erasing {
                format!("SELECT rev FROM erased WHERE kind = '{table}' AND id = ?1")
            } else {
                format!("SELECT rev FROM {table} WHERE id = ?1")
            };
            let rev: Option<i64> = write.tx.query_row(&sql, [id], |r| r.get(0)).optional()?;
            diff::stick(write.tx, kind, id, rev.unwrap_or(0), why)
        })
    }

    /// Web'de ne değişti?
    fn hear(&self, link: &Link, news: &mut News) -> Result<Step> {
        let said = match self.wire.ask(
            "changes",
            Some(&link.space),
            &json!({ "since": link.since }),
        ) {
            Ok(said) => said,
            Err(Fault::Missing) => return self.pause("gone").map(Step::End),
            Err(fault) => return Ok(Step::End(End::Failed(fault))),
        };
        let Some(rev) = said["rev"].as_i64() else {
            return Ok(Step::End(End::Failed(Fault::Offline)));
        };
        if said["born"] != json!(link.born) {
            return self.pause("other").map(Step::End);
        }
        if rev < link.since {
            return self.pause("behind").map(Step::End);
        }
        if rev == link.since {
            return Ok(Step::Go);
        }
        let asking = self.after(link, |store| {
            store.transact(|write| {
                let mut take = Take { write, news };
                let asking = take.news(&said, &[], "", self.brake)?;
                if asking.is_none() {
                    // Web'de ezilen yazı buranın yazısı olabilir; yenisi inmeden geçmişe girer. Eski sunucu söylemez.
                    take.kept(&said["kept"])?;
                }
                Ok(asking)
            })
        })?;
        match asking.flatten() {
            Some(count) => self.pause_for(count, true).map(Step::End),
            None => Ok(Step::Go),
        }
    }

    /// Bağı eski sürüm kurduysa, onun atladığı ayarlar bu bağda bir kez sorulur. Sorulacak bir şey yoksa `None`.
    fn catch_up(&self, link: &Link, news: &mut News) -> Result<Option<Step>> {
        let today = (now() / DAY).to_string();
        let done = self.place.with(|store| {
            let db = store.connection();
            Ok(tables::once(db, "late")?.as_ref() == Some(&link.born)
                || tables::once(db, "tried")?.as_ref() == Some(&today))
        })?;
        if done {
            return Ok(None);
        }
        let asked = self
            .wire
            .ask("changes", Some(&link.space), &json!({ "since": 0 }));
        match asked {
            Ok(said) if said["born"] == json!(link.born) => self.after(link, |store| {
                store.transact(|write| {
                    Take { write, news }.late(&said)?;
                    tables::set_once(write.tx, "late", &link.born)
                })
            })?,
            Err(Fault::Offline) => return Ok(Some(Step::End(End::Failed(Fault::Offline)))),
            // Bütün alan istenir; sunucu bunu yanıtlayamıyorsa olağan eşitleme durmaz, yarın yeniden sorulur.
            _ => self.after(link, |store| {
                tables::set_once(store.connection(), "tried", &today)
            })?,
        };
        Ok(Some(Step::Go))
    }

    fn wanted(&self) -> Result<Option<Vec<String>>> {
        self.place.with(|store| {
            let ids: Vec<String> = store
                .connection()
                .prepare(
                    "SELECT c.page FROM cloud_contents c JOIN pages p ON p.id = c.page WHERE c.wanted > 0
                     ORDER BY p.edited_at DESC, c.page LIMIT ?1",
                )?
                .query_map([PAGES_AT_ONCE as i64], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            Ok((!ids.is_empty()).then_some(ids))
        })
    }

    fn fetch(&self, link: &Link, ids: &[String], news: &mut News) -> Result<Step> {
        let said = match self
            .wire
            .ask("contents", Some(&link.space), &json!({ "ids": ids }))
        {
            Ok(said) => said,
            Err(fault) => return self.failed(link, fault),
        };
        // Hiçbirine yanıt vermeyen sunucuya aynı şey sonsuza dek sorulmaz.
        let answered = |name: &str| said[name].as_array().is_some_and(|all| !all.is_empty());
        if !answered("pages") && !answered("none") {
            return Ok(Step::End(End::Failed(Fault::Offline)));
        }
        self.after(link, |store| {
            store.transact(|write| Take { write, news }.contents(&said))
        })?;
        Ok(Step::Go)
    }

    /// İlk yükleme bitti mi? İki yandaki sayfalar ve yazıların numaraları karşılaştırılır.
    fn finish(&self, link: &Link) -> Result<Checked> {
        let said = match self
            .wire
            .ask("changes", Some(&link.space), &json!({ "since": 0 }))
        {
            Ok(said) => said,
            Err(fault) => {
                return Ok(match self.failed(link, fault)? {
                    Step::End(end) => Checked::End(end),
                    Step::Go | Step::Held(_) => Checked::Behind,
                })
            }
        };
        if said["rev"] != json!(link.since) {
            return Ok(Checked::Behind);
        }
        let there: HashSet<&str> = said["pages"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|page| page["id"].as_str())
            .collect();
        let revs: HashMap<&str, i64> = said["contents"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|each| Some((each[0].as_str()?, each[1].as_i64()?)))
            .collect();
        let even = self.after(link, |store| {
            let db = store.connection();
            let tx = db.unchecked_transaction()?;
            let pages: Vec<(String, String)> = tx
                .prepare(
                    "SELECT b.id, coalesce(c.digest, '') FROM cloud_base b LEFT JOIN cloud_contents c ON c.page = b.id
                     WHERE b.kind = 'pages'",
                )?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            let mut even = pages.len() == there.len();
            for (id, digest) in &pages {
                let rev = tables::known(&tx, id)?.rev;
                if there.contains(id.as_str())
                    && (digest.is_empty() || revs.get(id.as_str()) == Some(&rev))
                {
                    continue;
                }
                even = false;
                tables::forget(&tx, Table::Pages, id)?;
            }
            tx.commit()?;
            Ok(even)
        })?;
        if even != Some(true) {
            return Ok(Checked::Even);
        }
        if let Err(fault) = self
            .wire
            .ask("fill", Some(&link.space), &json!({ "on": false }))
        {
            return Ok(Checked::End(End::Failed(fault)));
        }
        self.after(link, |store| {
            store.connection().execute(
                "UPDATE cloud SET state = 'on', was = 'on' WHERE state = 'filling'",
                [],
            )?;
            Ok(())
        })?;
        Ok(Checked::Even)
    }
}

/// İlk yükleme yaklaşık kaç gün sürer? Bağlanmadan önce söylenir.
pub fn days_to_fill(store: &Store) -> Result<i64> {
    let steps: i64 = store.connection().query_row(
        "SELECT (SELECT count(*) FROM pages) + (SELECT count(*) FROM contents) + (SELECT count(*) FROM links)
              + (SELECT count(*) FROM tasks) + (SELECT count(*) FROM comments)",
        [],
        |r| r.get(0),
    )?;
    Ok((steps * ROWS_PER_STEP + ROWS_A_DAY - 1) / ROWS_A_DAY)
}
/// Yazıların web'de yaklaşık kaplayacağı yer: kendisi, düz metni ve aramadaki kopyası.
pub fn weigh(store: &Store) -> Result<i64> {
    Ok(store.connection().query_row(
        "SELECT coalesce(sum(length(CAST(content AS BLOB)) + 2 * length(CAST(text AS BLOB))), 0) FROM contents",
        [],
        |r| r.get(0),
    )?)
}

enum Prepared {
    Nothing,
    Brake(usize),
    Parcel(Parcel),
}
enum Checked {
    /// Denetlendi; eksik varsa yeniden gönderilecek duruma getirildi.
    Even,
    /// Bu arada web'de bir şey değişti; önce o alınır.
    Behind,
    End(End),
}

/// Bir turda hata olduysa ne yazdığı: denemelerde ve kayıtta kullanılır, not içeriği taşımaz.
impl End {
    pub fn name(&self) -> String {
        match self {
            End::Unlinked => "unlinked".into(),
            End::Done => "done".into(),
            End::More => "more".into(),
            End::Tomorrow => "tomorrow".into(),
            End::Stopped(why) => format!("stopped:{why}"),
            End::Asking(count, theirs) => {
                format!("asking:{}:{count}", if *theirs { "in" } else { "out" })
            }
            End::Held(fault) => format!("held:{}", fault.name()),
            End::Failed(fault) => format!("failed:{}", fault.name()),
        }
    }
}

/// Bekleyen değişiklik sayısı ve sunucunun almadıkları; ekranda gösterilir.
pub fn stuck(store: &Store) -> Result<Vec<(String, String, String)>> {
    if !tables::is_linked(store.connection())? {
        return Err(broken("alan bağlı değil"));
    }
    let mut query = store
        .connection()
        .prepare("SELECT kind, id, why FROM cloud_stuck ORDER BY kind, id")?;
    let found = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(found.collect::<rusqlite::Result<_>>()?)
}
