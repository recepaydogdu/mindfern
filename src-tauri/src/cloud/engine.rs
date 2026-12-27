//! Eşitlemenin ne zaman çalışacağı ve ekranda ne görüneceği. Bağlı alan yoksa uyur: ne istek çıkar
//! ne Anahtar Zinciri okunur. Notlara ve hesaba [`Home`] üzerinden ulaşır; sınamada yerine başkası geçer.

use super::files::{self, Carrier, Facts};
use super::pass::{days_to_fill, wait_for, weigh, Brake, End, Mood, News, Pass, Place};
use super::tables::{self, Link};
use super::wire::{Fault, Wire as _};
use crate::store::{now, ErrorKind, Result, Store, StoreError};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Arc, Condvar, Mutex, MutexGuard, PoisonError,
    },
    time::{Duration, Instant},
};

/// Bu Mac'te değişen, yazmaya bu kadar ara verilince, hiç durulmazsa en geç bu kadar sonra gider.
const PAUSE: Duration = Duration::from_secs(3);
const LATEST: Duration = Duration::from_secs(20);
/// Web'de değişene ne sıklıkta bakılır: Mindfern öndeyken, arkadayken ve kapalı alanda.
const FRONT: Duration = Duration::from_secs(20);
const BACK: Duration = Duration::from_secs(2 * 60);
const SHUT: Duration = Duration::from_secs(10 * 60);
/// Kapalı alanda burada bir şey değişti mi diye ne sıklıkta bakılır.
const SHUT_LOOK: Duration = Duration::from_secs(60);
const HOUR: Duration = Duration::from_secs(60 * 60);
/// İlerleme bundan sık yenilenmez.
const STEP: Duration = Duration::from_millis(500);

#[derive(Debug, Clone)]
pub struct Named {
    pub id: String,
    pub name: String,
    pub icon: Value,
}
/// Kapalı alanın deposu; tur boyunca yeniden açılmasın diye elde tutulur.
pub type Shut = Option<(PathBuf, Store)>;

/// Uygulamanın motora açtıkları.
pub trait Home: Send + Sync {
    type Wire: Carrier + Send + Sync;
    /// Silinmemiş alanlar.
    fn spaces(&self) -> Vec<Named>;
    fn is_open(&self, space: &str) -> bool;
    /// Alanın deposuyla çalışır; alan artık yoksa hata verir. Kilit yalnız bu çağrı sürerken tutulur.
    fn with(
        &self,
        space: &str,
        shut: &mut Shut,
        work: &mut dyn FnMut(&mut Store) -> Result<()>,
    ) -> Result<()>;
    /// Yazmayı bekletmeyen, yalnız okuyan bağlantı.
    fn reader(&self, space: &str) -> Result<Store>;
    /// Hesap her değiştiğinde artan sayı ve oturumun açık olup olmadığı. Anahtar Zinciri'ni okumaz.
    fn session(&self) -> (u64, bool);
    /// Girilmiş hesap ve sunucunun yolu. Anahtar Zinciri'ni okur; okunamazsa `locked`, anahtar yoksa `signedOut`.
    fn wire(&self) -> Said<(String, Self::Wire)>;
    /// Sunucu "oturum kapandı" dedi; kesinse hesap kapalı sayılır.
    fn signed_out(&self);
    fn tell(&self, all: &[Status]);
    fn news(&self, space: &str, news: &News);
    /// İnen dosyalar.
    fn arrived(&self, space: &str, files: &[String]);
}

/// Sunucunun almadığı kayıt.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stuck {
    pub kind: String,
    /// Kaydın sayfası; ayarda boştur.
    pub page: Option<String>,
    pub title: String,
}

/// Bir alanın ekranda gösterilen hâli.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Status {
    pub id: String,
    /// `filling`, `taking`, `on` ya da `paused`.
    pub state: String,
    /// Durduysa neden: `gone`, `other`, `behind`, `brake-in`, `brake-out`, `restored`, `owner`.
    pub why: String,
    /// Şu an sunucuyla konuşuyor.
    pub working: bool,
    /// Son tur neden olmadı: `offline`, `busy`, `signedOut`, `locked`, `oldApp`, `tomorrow`, `other`,
    /// `dayLimit`, `dayFull`, `filesLimit`, `notesFull`, `spaces`.
    pub fault: Option<&'static str>,
    /// Günlük hak dolduysa ne zaman yenilenir?
    pub until: Option<i64>,
    /// Freni tutan silmenin sayısı.
    pub count: usize,
    pub done: i64,
    pub all: i64,
    /// Daha gönderilmemiş değişiklik var.
    pub waiting: bool,
    pub last: i64,
    pub stuck: Vec<Stuck>,
    pub files: Facts,
}

/// Günlük hak ya da not yeri doldu; ne zaman yeniden denenir? Duvar saatiyle tutulur: Mac uyurken `Instant` ilerlemez.
#[derive(Clone)]
struct Held {
    fault: Fault,
    /// Web'den gelenler de alınamıyor.
    all: bool,
    from: i64,
    until: i64,
    /// Ekranda söylenen an.
    renews: Option<i64>,
    /// Hak hesabındır; başka hesapla girilince geçersizdir.
    owner: String,
}
impl Held {
    fn new(fault: Fault, all: bool, owner: &str) -> Self {
        let from = now();
        let wait = wait_for(&fault, 0).as_millis() as i64;
        let renews = match &fault {
            Fault::Limit { wait, .. } => Some(from + wait.as_millis() as i64),
            _ => None,
        };
        Self {
            renews,
            fault,
            all,
            from,
            until: from + wait,
            owner: owner.into(),
        }
    }
    fn lasts(&self) -> bool {
        // Saat geri alındıysa beklenmez, yeniden sorulur.
        (self.from..self.until).contains(&now())
    }
}
struct Line {
    status: Status,
    /// Web'e bakılacak an.
    due: Instant,
    /// Hatadan sonra bundan önce denenmez.
    hold: Option<Instant>,
    /// Buradaki değişiklik ilk ve son ne zaman görüldü?
    changed: Option<(Instant, Instant)>,
    rev: i64,
    looked: Option<Instant>,
    failures: u32,
    /// Günlük hak ya da not yeri dolu.
    held: Option<Held>,
    /// Not yeri dolmuştu; açılana kadar az az denenir.
    careful: bool,
    /// Bugünkü dosya yükleme hakkı dolu.
    files_held: Option<Held>,
    brake: Brake,
    /// Dosyalara en son hangi yerel numarada ve ne zaman bakıldı? Her turda bütün yazılar yeniden taranmasın.
    filed: Option<(i64, Instant)>,
    /// Web'deki alan listesine en son ne zaman bakıldı?
    listed: Option<Instant>,
    /// Kişi istedi: dosyalar da yeniden denenir.
    eager: bool,
    /// Kişi bir şey seçmeden sürmez.
    stopped: bool,
}

/// Girilmiş hesap ve sunucunun yolu.
type Road<W> = (String, Arc<W>);

/// Anahtar Zinciri okunamadı. macOS parola sormuş olabilir: yeniden okumak yeni bir pencere açar.
#[derive(Default)]
struct Miss {
    times: u32,
    at: Option<Instant>,
    /// Kişi o zamandan beri Mindfern'den ayrıldı mı? Parola penceresinin kendisi ayrılmak sayılmaz.
    away: bool,
}

struct Now<W> {
    lines: BTreeMap<String, Line>,
    /// Alanlar yeniden sayılsın.
    look: bool,
    front: bool,
    wire: Option<(u64, Said<Road<W>>)>,
    miss: Miss,
    /// Ekrana en son söylenen; notlar daha açılmadıysa boştur.
    said: Option<Vec<Status>>,
    counted: bool,
    /// Çalışan turun durdurucusu.
    running: Option<(String, Arc<AtomicBool>)>,
    rung: bool,
    /// Adı boş ilk alanın web'deki adı.
    first: String,
}

pub struct Engine<H: Home> {
    pub home: H,
    tab: String,
    now: Mutex<Now<H::Wire>>,
    bell: Condvar,
    stop: AtomicBool,
    /// Aynı anda tek tur; alan silinirken de tutulur.
    alone: Mutex<()>,
}

/// Bağlanmadan önce gösterilenler.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Preview {
    pub pages: i64,
    pub files: usize,
    pub bytes: i64,
    /// Hesapta kalan dosya yeri.
    pub left: i64,
    /// Yazılar web'deki yere sığmayabilir.
    pub tight: bool,
    /// İlk yükleme yaklaşık kaç gün sürer?
    pub days: i64,
    /// Web'deki eski kopya duruyor; yeni alan açılmaz, ondan sürer.
    pub again: bool,
}

/// Arayüzün bildiği adlar.
pub type Said<T> = std::result::Result<T, &'static str>;
fn name_of(fault: &Fault) -> &'static str {
    match fault {
        Fault::Missing | Fault::Invalid(_) => "other",
        fault => fault.name(),
    }
}
fn problem(error: StoreError) -> &'static str {
    eprintln!("Eşitleme yapılamadı: {error}");
    if error.kind == ErrorKind::Full {
        "full"
    } else {
        "other"
    }
}
/// Web'deki alana verilen yeni kimlik; yerel kimlikle ilgisi yoktur.
fn new_id(store: &Store) -> Result<String> {
    Ok(store
        .connection()
        .query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?)
}

/// Turun gördüğü depo. Her adımda alan yeniden bulunur: tur sürerken kişi başka alana geçebilir.
struct Spot<'a, H: Home> {
    engine: &'a Engine<H>,
    id: &'a str,
    shut: Mutex<Shut>,
    told: Mutex<Instant>,
}
impl<H: Home> Place for Spot<'_, H> {
    fn with<T>(&self, work: impl FnOnce(&mut Store) -> Result<T>) -> Result<T> {
        let mut shut = self.shut.lock().unwrap_or_else(PoisonError::into_inner);
        let (mut work, mut found) = (Some(work), None);
        let mut told = self.told.lock().unwrap_or_else(PoisonError::into_inner);
        let mut facts = None;
        self.engine.home.with(self.id, &mut shut, &mut |store| {
            if let Some(work) = work.take() {
                found = Some(work(store));
            }
            if told.elapsed() > STEP {
                facts = tables::link(store)?
                    .map(|link| read_status(store, self.id, &link))
                    .transpose()?;
                *told = Instant::now();
            }
            Ok(())
        })?;
        if let Some(facts) = facts {
            self.engine.show(facts);
        }
        found.unwrap_or_else(|| Err(StoreError::invalid("alan bulunamadı")))
    }
}

fn read_status(store: &Store, id: &str, link: &Link) -> Result<Status> {
    let db = store.connection();
    let count = |sql: &str| -> Result<i64> { Ok(db.query_row(sql, [], |r| r.get(0))?) };
    let stuck = db
        .prepare(
            "SELECT s.kind, p.id, coalesce(p.title, '') FROM cloud_stuck s
             LEFT JOIN comments c ON s.kind = 'comments' AND c.id = s.id
             LEFT JOIN pages p ON p.id = CASE s.kind WHEN 'comments' THEN c.page WHEN 'settings' THEN NULL ELSE s.id END
             ORDER BY s.kind, s.id",
        )?
        .query_map([], |r| {
            Ok(Stuck {
                kind: r.get(0)?,
                page: r.get(1)?,
                title: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let rev = count("SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'")?;
    Ok(Status {
        id: id.into(),
        state: link.state.clone(),
        why: link.why.clone(),
        working: false,
        fault: None,
        until: None,
        count: 0,
        done: count(
            "SELECT count(*) FROM cloud_base b JOIN pages p ON p.id = b.id WHERE b.kind = 'pages'",
        )?,
        all: count("SELECT count(*) FROM pages")?,
        waiting: rev > link.seen,
        last: link.last,
        stuck,
        files: files::facts(store)?,
    })
}

impl<W> Now<W> {
    /// Okunamamış anahtar bir daha okunsun; okunmuşa dokunulmaz.
    fn retry_wire(&mut self) {
        self.wire.take_if(|(_, found)| found.is_err());
    }
}

impl<H: Home> Engine<H> {
    pub fn new(home: H, tab: String) -> Self {
        Self {
            home,
            tab,
            now: Mutex::new(Now {
                lines: BTreeMap::new(),
                look: true,
                front: true,
                wire: None,
                miss: Miss::default(),
                said: None,
                counted: false,
                running: None,
                rung: false,
                first: "Mindfern".into(),
            }),
            bell: Condvar::new(),
            stop: AtomicBool::new(false),
            alone: Mutex::new(()),
        }
    }

    fn hold(&self) -> MutexGuard<'_, Now<H::Wire>> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }
    fn ring(&self, work: impl FnOnce(&mut Now<H::Wire>)) {
        let mut now = self.hold();
        work(&mut now);
        now.rung = true;
        self.bell.notify_all();
    }

    // ---- Dışarıdan söylenenler ----

    /// Alanlar değişmiş olabilir: notlar açıldı, alan eklendi, silindi, yedekten dönüldü.
    pub fn look(&self) {
        self.ring(|now| now.look = true);
    }
    /// Hesap değişti.
    pub fn account(&self) {
        self.ring(|now| {
            // Süren tur eski oturumla sürmesin: çıkan kişiden veri gitmez. Hâlâ girişliyse sonraki tur kaldığı yerden sürer.
            if let Some((_, stop)) = &now.running {
                stop.store(true, SeqCst);
            }
            for line in now.lines.values_mut() {
                (line.hold, line.failures, line.due) = (None, 0, Instant::now());
                // Başka hesapla durmuş olabilir; o hesap geri geldiyse sürer.
                if line.status.why == "owner" {
                    line.stopped = false;
                }
            }
        });
    }
    /// Mindfern öne geldi ya da arkaya geçti.
    pub fn front(&self, on: bool) {
        self.ring(|now| {
            now.miss.away |= !on;
            if on && !now.front {
                // Dönünce bir kez kendiliğinden denenir; sürüyorsa pencere yağmasın diye seyrekleşir.
                let miss = &now.miss;
                if miss.away && (miss.times < 2 || miss.at.is_none_or(|at| at.elapsed() > SHUT)) {
                    now.retry_wire();
                }
                for line in now.lines.values_mut() {
                    (line.hold, line.due) = (None, Instant::now());
                }
            }
            now.front = on;
        });
    }
    /// Kişi "yeniden dene" dedi.
    pub fn retry(&self, id: &str) {
        self.ring(|now| {
            now.wire = None;
            if let Some(line) = now.lines.get_mut(id) {
                (line.hold, line.failures, line.eager) = (None, 0, true);
                (line.held, line.files_held) = (None, None);
                line.due = Instant::now();
            }
        });
    }
    pub fn stop(&self) {
        self.stop.store(true, SeqCst);
        self.ring(|now| {
            if let Some((_, stop)) = &now.running {
                stop.store(true, SeqCst);
            }
        });
    }
    pub fn status(&self) -> Vec<Status> {
        self.hold().said.clone().unwrap_or_default()
    }

    // ---- Döngü ----

    /// Uygulama kapanana kadar çalışır; kendi iş parçacığında çağrılır.
    pub fn work(&self) {
        while !self.stop.load(SeqCst) {
            let wait = self.round();
            let mut now = self.hold();
            if !now.rung && !self.stop.load(SeqCst) {
                now = match wait {
                    Some(wait) => {
                        self.bell
                            .wait_timeout(now, wait)
                            .unwrap_or_else(PoisonError::into_inner)
                            .0
                    }
                    None => self.bell.wait(now).unwrap_or_else(PoisonError::into_inner),
                };
            }
            now.rung = false;
        }
    }

    /// En çok bir tur atar. Dönen süre sonunda yeniden bakılır; `None` ise ancak zil çalınca.
    pub fn round(&self) -> Option<Duration> {
        if std::mem::take(&mut self.hold().look) {
            self.count();
        }
        if self.hold().lines.is_empty() {
            self.say();
            return None;
        }
        let (turn, on) = self.home.session();
        if !on {
            {
                let mut now = self.hold();
                now.wire = None;
                for line in now.lines.values_mut() {
                    line.status.fault = Some("signedOut");
                }
            }
            self.say();
            return None;
        }
        self.watch();
        let next = {
            let now = self.hold();
            let at = Instant::now();
            now.lines
                .iter()
                .filter(|(_, line)| is_due(line, at))
                // En uzun bekleyen önce; hata veren alan öbürlerinin önünü kesmesin.
                .min_by_key(|(_, line)| (line.failures, line.due))
                .map(|(id, _)| id.clone())
        };
        if let Some(id) = next {
            self.run(&id, turn);
            return Some(Duration::ZERO);
        }
        self.say();
        let now = self.hold();
        let near = now
            .lines
            .iter()
            .any(|(id, line)| !line.stopped && self.home.is_open(id));
        let live = now.lines.values().any(|line| !line.stopped);
        live.then_some(if near { PAUSE } else { SHUT_LOOK })
    }

    /// Hangi alanlar bağlı?
    fn count(&self) {
        let spaces = self.home.spaces();
        let mut found = Vec::new();
        for space in &spaces {
            let read = self.home.reader(&space.id).and_then(|store| {
                tables::link(&store)?
                    .map(|link| read_status(&store, &space.id, &link))
                    .transpose()
            });
            match read {
                Ok(Some(status)) if status.state != "off" => {
                    found.push((space.id.clone(), Some(status)))
                }
                Ok(_) => {}
                // Klasörü şu an yerinde olmayan alan bağlıysa bağlı kalır.
                Err(_) => found.push((space.id.clone(), None)),
            }
        }
        let mut now = self.hold();
        // En az bir alan hep vardır; hiç yoksa notlar daha açılmamıştır.
        now.counted |= !spaces.is_empty();
        let mut old = std::mem::take(&mut now.lines);
        for (id, status) in found {
            let line = match (old.remove(&id), status) {
                (Some(mut line), Some(status)) => {
                    line.stopped = status.state == "paused";
                    line.status = Status {
                        fault: line.status.fault,
                        until: line.status.until,
                        count: line.status.count,
                        ..status
                    };
                    line
                }
                (Some(line), None) => line,
                (None, Some(status)) => Line {
                    stopped: status.state == "paused",
                    status,
                    due: Instant::now(),
                    hold: None,
                    changed: None,
                    rev: 0,
                    looked: None,
                    failures: 0,
                    held: None,
                    careful: false,
                    files_held: None,
                    brake: Brake::Ask,
                    filed: None,
                    listed: None,
                    eager: false,
                },
                (None, None) => continue,
            };
            now.lines.insert(id, line);
        }
    }

    /// Burada bir şey değişti mi? Yalnız diskten okunur.
    fn watch(&self) {
        let at = Instant::now();
        let ids: Vec<String> = self
            .hold()
            .lines
            .iter()
            .filter(|(id, line)| {
                let every = if self.home.is_open(id) {
                    Duration::ZERO
                } else {
                    SHUT_LOOK
                };
                !line.stopped
                    && line
                        .looked
                        .is_none_or(|last| at.duration_since(last) >= every)
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let read = self.home.reader(&id).and_then(|store| {
                let rev: i64 = store.connection().query_row(
                    "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'",
                    [],
                    |r| r.get(0),
                )?;
                Ok((rev, tables::link(&store)?))
            });
            let mut now = self.hold();
            let Some(line) = now.lines.get_mut(&id) else {
                continue;
            };
            line.looked = Some(at);
            let Ok((rev, Some(link))) = read else {
                continue;
            };
            line.status.waiting = rev > link.seen;
            line.changed = match line.changed {
                _ if rev <= link.seen => None,
                None => Some((at, at)),
                Some((first, _)) if rev != line.rev => Some((first, at)),
                same => same,
            };
            line.rev = rev;
        }
    }

    /// Hesabın yolu; oturum değişene kadar Anahtar Zinciri bir kez okunur.
    fn wire(&self, turn: u64) -> Said<Road<H::Wire>> {
        if let Some((_, found)) = self.hold().wire.as_ref().filter(|(at, _)| *at == turn) {
            return found.clone();
        }
        let found = self
            .home
            .wire()
            .map(|(owner, wire)| (owner, Arc::new(wire)));
        self.ring(|now| {
            if found.is_ok() && now.miss.times > 0 {
                // Aynı anahtarı bekleyen öbür alanlar da sürer.
                for line in now.lines.values_mut() {
                    (line.hold, line.due) = (None, Instant::now());
                }
            }
            now.miss = match &found {
                Ok(_) => Miss::default(),
                Err(_) => Miss {
                    times: now.miss.times + 1,
                    at: Some(Instant::now()),
                    away: false,
                },
            };
            now.wire = Some((turn, found.clone()));
        });
        found
    }

    fn run(&self, id: &str, turn: u64) {
        let _alone = self.alone.lock().unwrap_or_else(PoisonError::into_inner);
        let stop = Arc::new(AtomicBool::new(self.stop.load(SeqCst)));
        let (owner, wire) = match self.wire(turn) {
            Ok(road) => road,
            // Kişi Mindfern'e dönene, yeniden bağlanana ya da deneyene kadar beklenir.
            Err(why) => {
                self.after(id, |line| {
                    line.status.fault = Some(why);
                    line.eager = false;
                    line.hold = Some(Instant::now() + HOUR);
                });
                return;
            }
        };
        let (brake, eager, filed, listed, mood, sends) = {
            let mut now = self.hold();
            now.running = Some((id.into(), stop.clone()));
            let Some(line) = now.lines.get_mut(id) else {
                now.running = None;
                return;
            };
            line.status.working = true;
            let filed = line.filed.filter(|(_, at)| at.elapsed() < HOUR);
            let listed = line.listed.is_none_or(|at| at.elapsed() > SHUT);
            let over = |held: &mut Held| !held.lasts() || held.owner != owner;
            line.held.take_if(over);
            // Hak yenilenince dosyalara yeniden bakılır.
            let renewed = line.files_held.take_if(over).is_some();
            let mood = match &line.held {
                Some(held) if held.fault == Fault::NoRoom => Mood::Erasing,
                Some(held) if !held.all => Mood::Quiet(held.fault.clone()),
                _ if line.careful => Mood::Careful,
                _ => Mood::Free,
            };
            let sends = line.files_held.is_none();
            let filed = filed.filter(|_| !renewed);
            (
                line.brake,
                std::mem::take(&mut line.eager),
                filed,
                listed,
                mood,
                sends,
            )
        };
        self.say();
        let space = self.home.spaces().into_iter().find(|space| space.id == id);
        let first = self.hold().first.clone();
        let (name, icon) = space.map_or((String::new(), Value::Null), |space| {
            (space.name, space.icon)
        });
        let spot = Spot {
            engine: self,
            id,
            shut: Mutex::new(None),
            told: Mutex::new(Instant::now()),
        };
        let pass = Pass {
            place: &spot,
            wire: &*wire,
            owner: &owner,
            tab: &self.tab,
            name: if name.is_empty() { &first } else { &name },
            icon: &icon,
            brake,
            mood,
            stop: &stop,
        };
        let mut news = News::default();
        let end = match self.is_deleted(&spot, &*wire, &owner, listed || eager) {
            Ok(true) => Ok(End::Stopped("gone".into())),
            Ok(false) => pass.go(&mut news),
            Err(error) => Err(error),
        };
        // Tur yarıda kalsa da diske yazılan ekranda görünmeli.
        if !news.is_empty() {
            self.home.news(id, &news);
        }
        let mut fault = None;
        // Yazısı gidememişken yalnız indirilir: web'de hiçbir sayfada geçmeyen dosya orada temizlenir.
        let sends = sends && matches!(end, Ok(End::Done));
        if matches!(end, Ok(End::Done | End::Held(_))) {
            let web =
                spot.with(|store| Ok(tables::link(store)?.map(|link| (link.space, link.seen))));
            // `seen` ilerlemediyse yazılarda geçen dosyalar da değişmemiştir.
            let web = web.ok().flatten().filter(|(_, seen)| {
                eager || !news.is_empty() || filed.is_none_or(|(at, _)| at != *seen)
            });
            if let Some((web, seen)) = web {
                match files::run(&spot, &*wire, &web, eager, sends, &stop) {
                    Ok(moved) => {
                        if !moved.taken.is_empty() {
                            self.home.arrived(id, &moved.taken);
                        }
                        fault = moved.fault;
                        if fault.is_none() && matches!(end, Ok(End::Done)) && !stop.load(SeqCst) {
                            self.after(id, |line| line.filed = Some((seen, Instant::now())));
                        }
                    }
                    Err(error) => eprintln!("Dosyalar eşitlenemedi: {error}"),
                }
            }
        }
        let status = spot.with(|store| {
            tables::link(store)?
                .map(|link| read_status(store, id, &link))
                .transpose()
        });
        let signed_out = matches!(&end, Ok(End::Failed(Fault::SignedOut)))
            || matches!(fault, Some(Fault::SignedOut));
        self.settle(id, &owner, end, fault, status.ok().flatten());
        self.hold().running = None;
        if signed_out {
            self.home.signed_out();
        }
        self.say();
    }

    /// Web'de silinen alan 30 gün geri getirilebilsin diye yazmayı da kabul eder; kişi kopyasının güncel
    /// kaldığını sanmasın diye listeye ara sıra bakılır. Sorulamadıysa silinmiş sayılmaz.
    fn is_deleted(&self, spot: &Spot<H>, wire: &H::Wire, owner: &str, ask: bool) -> Result<bool> {
        let link = spot.with(|store| tables::link(store))?;
        let Some(link) = link.filter(|link| {
            ask && link.state == "on" && link.owner == owner && !link.born.is_empty()
        }) else {
            return Ok(false);
        };
        let Ok(list) = wire.ask("list", None, &json!({})) else {
            return Ok(false);
        };
        let deleted = list["deleted"]
            .as_array()
            .is_some_and(|all| all.iter().any(|one| one["id"] == json!(link.space)));
        if deleted {
            spot.with(|store| tables::stop(store.connection(), "paused", "gone"))?;
        }
        self.after(spot.id, |line| line.listed = Some(Instant::now()));
        Ok(deleted)
    }

    /// Turun sonucuna göre bir sonrakinin zamanı.
    fn settle(
        &self,
        id: &str,
        owner: &str,
        end: Result<End>,
        fault: Option<Fault>,
        status: Option<Status>,
    ) {
        let open = self.home.is_open(id);
        let front = self.hold().front;
        let every = match (open, front) {
            (false, _) => SHUT,
            (true, true) => FRONT,
            (true, false) => BACK,
        };
        self.after(id, |line| {
            let at = Instant::now();
            let count = line.status.count;
            if let Some(status) = status {
                line.status = Status { count, ..status };
            }
            line.status.working = false;
            line.status.fault = None;
            (line.hold, line.changed, line.due) = (None, None, at + every);
            let end = match (end, fault) {
                // Yalnız dosya yükleme hakkı dolu; yazılar beklemez.
                (Ok(End::Done), Some(fault @ Fault::Limit { .. })) => {
                    line.files_held = Some(Held::new(fault, false, owner));
                    Ok(End::Done)
                }
                // Yazılar eşit; yalnız dosyalar yarıda kaldı.
                (Ok(End::Done), Some(fault)) => {
                    line.brake = Brake::Ask;
                    Ok(End::Failed(fault))
                }
                (end, _) => end,
            };
            match end {
                Ok(End::Done) => {
                    (line.failures, line.brake, line.status.count) = (0, Brake::Ask, 0);
                    (line.held, line.careful) = (None, false);
                    if let Some(held) = &line.files_held {
                        if line.status.files.waiting > 0 {
                            (line.status.fault, line.status.until) =
                                (Some("filesLimit"), held.renews);
                        }
                    }
                }
                Ok(End::Held(fault)) => {
                    line.failures = 0;
                    line.careful |= fault == Fault::NoRoom;
                    line.status.fault = Some(name_of(&fault));
                    // Yalnız dinleyen tur, beklemeyi baştan başlatmaz.
                    line.status.until = line
                        .held
                        .get_or_insert_with(|| Held::new(fault, false, owner))
                        .renews;
                }
                Ok(End::More) => {
                    line.failures = 0;
                    line.held = None;
                    line.due = at;
                }
                Ok(End::Tomorrow) => {
                    line.status.fault = Some("tomorrow");
                    line.hold = Some(at + SHUT);
                    line.due = at + SHUT;
                }
                Ok(End::Unlinked) => line.stopped = true,
                Ok(End::Stopped(why)) => {
                    line.stopped = true;
                    line.status.state = "paused".into();
                    line.status.why = why;
                }
                Ok(End::Asking(count, theirs)) => {
                    line.stopped = true;
                    line.status.count = count;
                    line.brake = Brake::Ask;
                    line.status.state = "paused".into();
                    line.status.why = if theirs { "brake-in" } else { "brake-out" }.into();
                }
                // Hiçbir şey sorulamıyor. Mindfern'in öne gelmesi hakkı yenilemez; o yüzden `hold`a yazılmaz.
                Ok(End::Failed(fault @ (Fault::Limit { .. } | Fault::NoSpaces))) => {
                    line.status.fault = Some(name_of(&fault));
                    let held = Held::new(fault, true, owner);
                    line.status.until = held.renews;
                    line.held = Some(held);
                }
                Ok(End::Failed(fault)) => {
                    line.status.fault = Some(name_of(&fault));
                    let wait = match fault {
                        // Hesabın durumu ayrıca sorulur; kapanmışsa zil çalar.
                        Fault::OldApp | Fault::SignedOut => HOUR,
                        ref fault => wait_for(fault, line.failures),
                    };
                    line.failures += 1;
                    line.hold = Some(at + wait);
                    line.due = at + wait;
                }
                Err(error) => {
                    eprintln!("Eşitleme durdu: {error}");
                    line.status.fault = Some("other");
                    line.failures += 1;
                    line.hold = Some(at + SHUT_LOOK);
                    line.due = at + SHUT_LOOK;
                }
            }
        });
    }
    fn after(&self, id: &str, work: impl FnOnce(&mut Line)) {
        if let Some(line) = self.hold().lines.get_mut(id) {
            work(line);
        }
    }

    fn show(&self, status: Status) {
        self.after(&status.id.clone(), |line| {
            line.status = Status {
                working: true,
                count: line.status.count,
                ..status
            };
        });
        self.say();
    }
    /// Değiştiyse ekrana söyler.
    fn say(&self) {
        let all: Vec<Status> = {
            let mut now = self.hold();
            let all: Vec<_> = now.lines.values().map(|line| line.status.clone()).collect();
            if !now.counted || now.said.as_ref() == Some(&all) {
                return;
            }
            now.said = Some(all.clone());
            all
        };
        self.home.tell(&all);
    }

    // ---- Kişinin istedikleri ----

    fn signed(&self) -> Said<Road<H::Wire>> {
        let (turn, on) = self.home.session();
        if !on {
            return Err("signedOut");
        }
        // Kişi istedi: okunamamışsa bir kez daha denenir.
        self.hold().retry_wire();
        self.wire(turn)
    }
    fn failed(&self, fault: Fault) -> &'static str {
        if fault == Fault::SignedOut {
            self.home.signed_out();
        }
        name_of(&fault)
    }

    /// Bağlanmadan önce ne gideceğini söyler. Hiçbir not gönderilmez.
    pub fn preview(&self, id: &str) -> Said<Preview> {
        let (owner, wire) = self.signed()?;
        let room = wire
            .ask("room", None, &json!({}))
            .map_err(|fault| self.failed(fault))?;
        let store = self.home.reader(id).map_err(problem)?;
        let old = tables::link(&store).map_err(problem)?;
        let again = match &old {
            Some(link) if is_left(link) => {
                let list = wire
                    .ask("list", None, &json!({}))
                    .map_err(|fault| self.failed(fault))?;
                stands(link, &owner, &list)
            }
            _ => false,
        };
        let (files, bytes) = files::weigh(&store).map_err(problem)?;
        let texts = weigh(&store).map_err(problem)?;
        let days = days_to_fill(&store).map_err(problem)?;
        let pages = store
            .connection()
            .query_row("SELECT count(*) FROM pages", [], |r| r.get(0))
            .map_err(|error| problem(error.into()))?;
        Ok(Preview {
            pages,
            files,
            bytes,
            left: room["left"].as_i64().unwrap_or(0),
            tight: room["notes"].as_i64().is_some_and(|room| texts > room),
            days,
            again,
        })
    }

    /// Alanı web'e bağlar. Önce yedek alınır, geri okunup karşılaştırılır; olmazsa bağlanmaz.
    /// Kapatılmış eşitleme, web'deki kopya duruyorsa ondan sürer; yoksa web'de yeni bir alan açılır.
    pub fn bind(&self, id: &str, name: &str) -> Said<()> {
        let (owner, wire) = self.signed()?;
        let list = wire
            .ask("list", None, &json!({}))
            .map_err(|fault| self.failed(fault))?;
        let _alone = self.alone.lock().unwrap_or_else(PoisonError::into_inner);
        let reader = self.home.reader(id).map_err(problem)?;
        let old = tables::link(&reader).map_err(problem)?;
        if old.as_ref().is_some_and(|link| link.state != "off") {
            // Web'deki alan silinmiş ya da değişmişse eski bağ bırakılıp yenisi kurulur.
            let lost = old.as_ref().is_some_and(|link| {
                ["gone", "other", "behind", "restored"].contains(&link.why.as_str())
            });
            if !lost {
                return Ok(());
            }
        }
        reader.safe_copy("baglamadan-once").map_err(|error| {
            if problem(error) == "full" {
                "full"
            } else {
                "backup"
            }
        })?;
        let fresh = new_id(&reader).map_err(problem)?;
        drop(reader);
        let stands = old.is_some_and(|link| stands(&link, &owner, &list));
        self.home
            .with(id, &mut None, &mut |store| {
                if stands {
                    return tables::resume(store);
                }
                tables::unlink(store)?;
                tables::bind(store, &owner, &fresh, false)
            })
            .map_err(problem)?;
        self.ring(|now| {
            now.look = true;
            now.first = name.into();
            now.lines.remove(id);
        });
        Ok(())
    }

    /// Alanı web'den ayırır. Bu bilgisayardaki hiçbir not değişmez. `erase` ise web'deki kopya silinir;
    /// orada 30 gün geri getirilebilir. Silinemediyse nedeni döner, alan yine de ayrılmıştır.
    /// Web'de olup buraya daha inmemiş yazı varken silinmez, alan da ayrılmaz: "unseen".
    pub fn unbind(&self, id: &str, erase: bool) -> Said<Option<&'static str>> {
        let (mut web, mut unseen) = (None, false);
        self.home
            .with(id, &mut None, &mut |store| {
                web = tables::link(store)?;
                unseen = erase && web.is_some() && tables::has_unseen(store.connection())?;
                if unseen {
                    return Ok(());
                }
                tables::unlink(store)
            })
            .map_err(problem)?;
        if unseen {
            return Err("unseen");
        }
        self.ring(|now| {
            if let Some((running, stop)) = &now.running {
                if running == id {
                    stop.store(true, SeqCst);
                }
            }
            now.lines.remove(id);
            now.look = true;
        });
        let Some(web) = web.filter(|_| erase) else {
            return Ok(None);
        };
        // Süren tur bitsin: arkadan gelen istek silinen alanı yeniden açmasın.
        let _alone = self.alone.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(self.erase(&web).err())
    }
    fn erase(&self, web: &Link) -> Said<()> {
        let (owner, wire) = self.signed()?;
        if owner != web.owner {
            return Err("owner");
        }
        let list = wire
            .ask("list", None, &json!({}))
            .map_err(|fault| self.failed(fault))?;
        let all = list["list"].as_array().cloned().unwrap_or_default();
        if !all.iter().any(|one| one["id"] == json!(web.space)) {
            return Ok(());
        }
        // Web'de açık alan silinemez; önce öbürüne geçilir.
        let from = all
            .iter()
            .map(|one| &one["id"])
            .find(|one| **one != json!(web.space))
            .ok_or("last")?;
        wire.ask("delete", None, &json!({ "id": web.space, "from": from }))
            .map(|_| ())
            .map_err(|fault| self.failed(fault))
    }

    /// Toplu silme sorusunun yanıtı. Silmeden önce yedek alınır; alınamazsa silinmez.
    pub fn answer(&self, id: &str, erase: bool) -> Said<()> {
        if erase {
            self.home
                .reader(id)
                .and_then(|store| store.safe_copy("silmeden-once"))
                .map_err(|error| {
                    if problem(error) == "full" {
                        "full"
                    } else {
                        "backup"
                    }
                })?;
        }
        let mut braked = false;
        self.home
            .with(id, &mut None, &mut |store| {
                braked = tables::link(store)?
                    .is_some_and(|link| link.state == "paused" && link.why.starts_with("brake"));
                if braked {
                    tables::resume(store)?;
                }
                Ok(())
            })
            .map_err(problem)?;
        if !braked {
            return Ok(());
        }
        self.ring(|now| {
            now.look = true;
            if let Some(line) = now.lines.get_mut(id) {
                line.brake = if erase { Brake::Erase } else { Brake::Keep };
                (line.stopped, line.hold, line.due) = (false, None, Instant::now());
            }
        });
        Ok(())
    }
}

/// Bırakılmış ama web'deki kopyasından sürebilecek bağ mı?
fn is_left(link: &Link) -> bool {
    link.state == "off" || link.why == "gone" || link.why == "restored"
}
/// O kopya hesapta duruyor mu?
fn stands(link: &Link, owner: &str, list: &Value) -> bool {
    is_left(link)
        && link.owner == owner
        && list["list"]
            .as_array()
            .is_some_and(|all| all.iter().any(|one| one["id"] == json!(link.space)))
}

fn is_due(line: &Line, at: Instant) -> bool {
    if line.stopped || line.hold.is_some_and(|hold| hold > at) {
        return false;
    }
    // Beklerken burada yazılan yeni bir denemeye yol açmaz; silinen açar, not yeri açılmış olabilir.
    let held = line.held.as_ref().filter(|held| held.lasts());
    if held.is_some_and(|held| held.all) && !line.eager {
        return false;
    }
    let quiet = held.is_none_or(|held| held.fault == Fault::NoRoom)
        && line.changed.is_some_and(|(first, last)| {
            at.duration_since(last) >= PAUSE || at.duration_since(first) >= LATEST
        });
    quiet || line.due <= at || line.eager
}
