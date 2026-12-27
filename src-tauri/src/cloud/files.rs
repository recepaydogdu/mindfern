//! Bağlı alanda sayfalara eklenen dosyalar. Notlar eşitlendikten sonra gider ve gelir: dosya yeri dolsa da
//! yazılar eşitlenmeyi sürdürür. Buradaki hiçbir iş bu bilgisayardaki bir dosyayı silmez.

use super::pass::Place;
use super::tables;
use super::wire::{Fault, Http, Wire};
use crate::store::{digest, now, ErrorKind, Result, Store};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeSet, HashMap},
    sync::atomic::{AtomicBool, Ordering::SeqCst},
};

/// Yer dolduysa ya da dosya web'de yoksa yeniden denenmeden önce geçen süre.
const LATER: i64 = 60 * 60 * 1000;

/// Dosya yolunda ne ters gitti?
#[derive(Debug, Clone, PartialEq)]
pub enum Refusal {
    /// Hesabın ya da sunucunun dosya yeri doldu.
    Full,
    /// Web'de böyle bir dosya yok.
    Missing,
    /// Sunucu bu dosyayı hiç almıyor.
    Invalid,
    Fault(Fault),
}

/// Sunucuyla dosya alıp verme; sınamada yerine sahtesi geçebilir.
pub trait Carrier: Wire {
    fn put(
        &self,
        space: &str,
        id: &str,
        name: &str,
        bytes: &[u8],
    ) -> std::result::Result<(), Refusal>;
    /// Dosyanın türü ve kendisi.
    fn get(&self, space: &str, id: &str) -> std::result::Result<(String, Vec<u8>), Refusal>;
}
impl Carrier for Http {
    fn put(
        &self,
        space: &str,
        id: &str,
        name: &str,
        bytes: &[u8],
    ) -> std::result::Result<(), Refusal> {
        self.put_file(space, id, name, bytes)
    }
    fn get(&self, space: &str, id: &str) -> std::result::Result<(String, Vec<u8>), Refusal> {
        self.get_file(space, id)
    }
}

/// Sığmayan dosya; ekranda adıyla gösterilir.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Left {
    pub name: String,
    pub size: i64,
}
#[derive(Debug, Default, Clone, PartialEq, Serialize)]
pub struct Facts {
    /// Daha gönderilecek ya da indirilecek dosya sayısı.
    pub waiting: usize,
    /// Yer kalmadığı için yalnız bu Mac'te duranlar.
    pub full: Vec<Left>,
}

/// Sayfalarda geçen dosyalar; yeni düzenlenen sayfanınki önce. Geçmişteki sürümler web'e gitmediği için
/// yalnız onlarda geçenler de gitmez.
fn used(store: &Store) -> Result<Vec<String>> {
    let mut found = Vec::new();
    let mut had = BTreeSet::new();
    let mut query = store.connection().prepare(
        "SELECT coalesce(icon, '') || ' ' || coalesce(cover, '') || ' ' || coalesce(props, '') || ' ' || coalesce(fields, '') || ' ' || coalesce(views, '') || ' ' || coalesce(style, '')
           || ' ' || coalesce((SELECT content FROM contents WHERE page = p.id), '')
           || ' ' || coalesce((SELECT group_concat(coalesce(anchor, '') || ' ' || text, ' ') FROM comments WHERE page = p.id), '')
         FROM pages p ORDER BY edited_at DESC, id",
    )?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let text: String = row.get(0)?;
        for word in text.split(|c: char| !c.is_ascii_alphanumeric()) {
            let is_file = word.len() == 64 && word.bytes().all(|b| b.is_ascii_hexdigit());
            if is_file && had.insert(word.to_owned()) {
                found.push(word.to_owned());
            }
        }
    }
    Ok(found)
}

enum Job {
    Send { id: String, name: String, size: i64 },
    Take(String),
}

/// Yapılacaklar. Dosyanın nerede olduğu `cloud_files`ta tutulur; satırı olmayan daha denenmemiştir.
fn jobs(store: &Store, eager: bool) -> Result<Vec<Job>> {
    let known: HashMap<String, (String, i64)> = store
        .connection()
        .prepare("SELECT id, state, tried FROM cloud_files")?
        .query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?
        .collect::<rusqlite::Result<_>>()?;
    let mut all = Vec::new();
    for id in used(store)? {
        let (state, tried) = known
            .get(&id)
            .map_or(("", 0), |(state, tried)| (state.as_str(), *tried));
        let here = store.file_path(&id)?.is_file();
        let rested = eager || (now() - tried).abs() > LATER;
        if here {
            if state == "there" || state == "big" || (state == "full" && !rested) {
                continue;
            }
            let row: Option<(String, i64)> = store
                .connection()
                .query_row("SELECT name, size FROM files WHERE id = ?1", [&id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            // Kaydı olmayan 64 harf bir dosya değil, rastlantıdır.
            if let Some((name, size)) = row {
                all.push(Job::Send { id, name, size });
            }
        } else if state != "missing" || rested {
            all.push(Job::Take(id));
        }
    }
    Ok(all)
}

fn mark(store: &Store, id: &str, state: &str) -> Result<()> {
    store.connection().execute(
        "INSERT INTO cloud_files VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET state = excluded.state, tried = excluded.tried",
        params![id, state, now()],
    )?;
    Ok(())
}

#[derive(Debug)]
pub struct Moved {
    /// İnen dosyalar; ekrandaki boş yerleri dolar.
    pub taken: Vec<String>,
    /// Yarıda kaldıysa neden.
    pub fault: Option<Fault>,
}

/// Bekleyen dosyaları gönderir, eksikleri indirir. `eager`: kişi istedi, yer dolmuş olsa da yeniden denenir.
/// `sends` değilse yalnız indirir: günlük yükleme hakkı dolmuştur.
pub fn run(
    place: &impl Place,
    wire: &impl Carrier,
    space: &str,
    eager: bool,
    mut sends: bool,
    stop: &AtomicBool,
) -> Result<Moved> {
    let mut done = Moved {
        taken: vec![],
        fault: None,
    };
    // Alan bu arada ayrıldıysa ya da durduysa hiçbir şey yazılmaz.
    let write = |work: &mut dyn FnMut(&mut Store) -> Result<()>| {
        place.with(|store| {
            let on =
                tables::link(store)?.is_some_and(|link| link.state == "on" && link.space == space);
            if on {
                work(store)?;
            }
            Ok(on)
        })
    };
    let mut all = Vec::new();
    write(&mut |store| {
        all = jobs(store, eager)?;
        let tx = store.connection().unchecked_transaction()?;
        for job in &all {
            let (id, state) = match job {
                Job::Send { id, .. } => (id, "send"),
                Job::Take(id) => (id, "take"),
            };
            // Yer dolduğu için bekleyen, sığana kadar öyle görünür.
            tx.execute(
                "INSERT INTO cloud_files (id, state) VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET state = excluded.state WHERE state <> 'full'",
                [id.as_str(), state],
            )?;
        }
        tx.commit()?;
        Ok(())
    })?;
    let mut left: Option<i64> = None;
    for job in all {
        if stop.load(SeqCst) {
            break;
        }
        match job {
            Job::Send { .. } if !sends => {}
            Job::Send { id, name, size } => {
                if left.is_none() {
                    match wire.ask("room", None, &json!({})) {
                        Ok(room) => left = Some(room["left"].as_i64().unwrap_or(i64::MAX)),
                        Err(fault) => {
                            done.fault = Some(fault);
                            break;
                        }
                    }
                }
                let room = left.unwrap_or(i64::MAX);
                let mut bytes = None;
                if size <= room {
                    let on = write(&mut |store| {
                        bytes = std::fs::read(store.file_path(&id)?).ok();
                        Ok(())
                    })?;
                    if !on {
                        break;
                    }
                    // Diskte bozulmuş dosya gönderilmez; web'deki sağlamının yerine geçemez de.
                    let Some(bytes) = bytes.filter(|bytes| digest(bytes) == id) else {
                        continue;
                    };
                    match wire.put(space, &id, &name, &bytes) {
                        Ok(()) => {
                            left = Some(room - size);
                            write(&mut |store| mark(store, &id, "there"))?;
                            continue;
                        }
                        Err(Refusal::Full) => left = Some(0),
                        Err(Refusal::Invalid | Refusal::Missing) => {
                            write(&mut |store| mark(store, &id, "big"))?;
                            continue;
                        }
                        // Yükleme hakkı doldu; indirmek ondan yemez.
                        Err(Refusal::Fault(fault @ Fault::Limit { .. })) => {
                            done.fault = Some(fault);
                            sends = false;
                            continue;
                        }
                        Err(Refusal::Fault(fault)) => {
                            done.fault = Some(fault);
                            break;
                        }
                    }
                }
                write(&mut |store| mark(store, &id, "full"))?;
            }
            Job::Take(id) => match wire.get(space, &id) {
                // Yolda bozulan dosya atılır; sonra yeniden istenir.
                Ok((_, bytes)) if digest(&bytes) != id => {}
                Ok((mime, bytes)) => {
                    let mut full = None;
                    let on = write(&mut |store| {
                        let found = crate::files::mime("", &bytes);
                        let mime = if mime.is_empty() { found } else { &mime };
                        match store.add_file("", mime, &bytes) {
                            Ok(_) => mark(store, &id, "there"),
                            Err(error) if error.kind == ErrorKind::Full => {
                                full = Some(());
                                Ok(())
                            }
                            Err(error) => Err(error),
                        }
                    })?;
                    if !on || full.is_some() {
                        break;
                    }
                    done.taken.push(id);
                }
                Err(Refusal::Fault(fault)) => {
                    done.fault = Some(fault);
                    break;
                }
                Err(_) => {
                    write(&mut |store| mark(store, &id, "missing"))?;
                }
            },
        }
    }
    Ok(done)
}

/// Ekranda gösterilecekler. Yalnız bağlı alanda çağrılır.
pub fn facts(store: &Store) -> Result<Facts> {
    let db = store.connection();
    let full = db
        .prepare(
            "SELECT f.name, f.size FROM cloud_files c JOIN files f ON f.id = c.id
             WHERE c.state IN ('full', 'big') ORDER BY f.size DESC, f.id",
        )?
        .query_map([], |r| {
            Ok(Left {
                name: r.get(0)?,
                size: r.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let waiting: i64 = db.query_row(
        "SELECT count(*) FROM cloud_files WHERE state IN ('send', 'take')",
        [],
        |r| r.get(0),
    )?;
    Ok(Facts {
        waiting: waiting as usize,
        full,
    })
}

/// Bağlanmadan önce gösterilir: kaç dosya, toplam ne kadar?
pub fn weigh(store: &Store) -> Result<(usize, i64)> {
    let (mut count, mut bytes) = (0, 0);
    for id in used(store)? {
        if let Ok(about) = std::fs::metadata(store.file_path(&id)?) {
            count += 1;
            bytes += about.len() as i64;
        }
    }
    Ok((count, bytes))
}

/// Sunucunun dosya yolundaki yanıtı.
pub(super) fn refusal(status: u16, said: &[u8], otherwise: Fault) -> Refusal {
    let said: Value = super::wire::read(said).unwrap_or_default();
    match (status, said["kind"].as_str().unwrap_or_default()) {
        (422, "accountFull" | "serverFull") => Refusal::Full,
        (422, "invalid") | (413, _) => Refusal::Invalid,
        _ => Refusal::Fault(otherwise),
    }
}
