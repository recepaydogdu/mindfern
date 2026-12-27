//! Anlamına göre arama: küçük bir modeli indirme, sayfaları arkada hazırlama ve yakınları bulma.
//! Her şey bu bilgisayarda olur; yalnız modelin kendisi internetten iner.
//!
//! Hazırlananlar notların veri dosyasında değil, modelin yanındaki ayrı bir dosyada durur:
//! yedeğe, aynaya ve taşınan klasöre girmez, silinirse baştan yapılır.

use crate::assistant::{hold, launch, Running, Trouble};
use crate::commands::Data;
use crate::fetch::Remote;
use crate::place::run;
use crate::speech::folder;
use crate::store::{Hit, Store, StoreError};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

type Result<T> = std::result::Result<T, Trouble>;

/// multilingual-e5-small, 8 bit. MIT lisanslı. Adres tek bir sürüme sabitlidir.
const MODEL: Remote = Remote {
    address: "https://huggingface.co/janusz-bit/multilingual-e5-small-gguf/resolve/57c0a8f1481a66ca991375e4f87311c9e4bd0cc5/multilingual-e5-small-q8_0.gguf",
    name: "multilingual-e5-small-q8_0.gguf",
    size: 132_440_544,
    digest: "3a98dd889ee152d923991c60df2fad21e39f7441a5ee302a0a050d5137993b60",
};
/// Çalışırken kapladığı bellek.
const NEEDS: u64 = 300_000_000;
const OPTIONS: [&str; 14] = [
    "--embeddings",
    "--pooling",
    "mean",
    "--ctx-size",
    "2048",
    "--parallel",
    "4",
    "--batch-size",
    "2048",
    "--ubatch-size",
    "2048",
    "--threads",
    "2",
    "--no-warmup",
];
/// Bu kadar süre iş gelmezse model kapanır.
const IDLE: Duration = Duration::from_secs(120);
/// Açılamayan model bu süre dolmadan yeniden denenmez.
const RETRY: Duration = Duration::from_secs(30);

/// Modelin verdiği sayı dizisinin boyu.
const WIDTH: usize = 384;
/// Bir seferde modele verilen parça.
const BATCH: usize = 32;
/// Sayfa bu boyda parçalara bölünür; uzun sayfada parçalar büyür.
const PIECE: usize = 80;
const LONG_PIECE: usize = 240;
const MOST_PIECES: usize = 120;
const OPENING: usize = 360;
const TITLE: usize = 80;

/// Bundan az yakın sayfa gösterilmez. Türkçe ve İngilizce örneklerle ölçülerek seçildi.
const NEAR: f32 = 2.6;
/// En yakın sayfanın bu kadar gerisinde kalan gösterilmez.
const GAP: f32 = 1.0;
/// Arayüz şablonları da eledikten sonra ilk altısını gösterir.
const MOST: usize = 20;
const SHORTEST: usize = 3;
/// Yazısı bundan az olan sayfa hazırlanmaz: model yalnız addan (“Defter 12”) anlam uydurur,
/// adlar da zaten sözcük aramasında bulunur.
const LEAST_TEXT: usize = 15;

/// Model ilgisiz yazılara da yüksek benzerlik verir. Her soru ve parça önce bu sıradan
/// yazılara benzerliğiyle ölçülür; yakınlık, bu sıradanlığın ne kadar üstünde olduğudur.
const PLAIN_QUERIES: [&str; 40] = [
    "hava durumu",
    "ekonomi haberleri",
    "bilgisayar",
    "aile",
    "müzik",
    "çalışma",
    "sağlıklı yaşam",
    "tarihi yerler",
    "matematik",
    "alınacaklar",
    "fikirler",
    "kitap özeti",
    "proje",
    "para",
    "okul",
    "ev işleri",
    "yolculuk",
    "arkadaşlar",
    "hayvanlar",
    "şiir",
    "weather forecast",
    "software",
    "family",
    "music",
    "meeting notes",
    "healthy food",
    "ancient history",
    "mathematics",
    "shopping",
    "ideas",
    "book summary",
    "project",
    "money",
    "school",
    "housework",
    "travel",
    "friends",
    "animals",
    "poetry",
    "law",
];
const PLAIN_TEXTS: [&str; 30] = [
    "Bugün hava parçalı bulutlu, akşama doğru yağmur bekleniyor.",
    "Şirketin yıllık raporu yayımlandı, gelirler geçen yıla göre arttı.",
    "Bilgisayarı yeniden başlatınca sorun düzeldi, güncelleme kuruldu.",
    "Ailece akşam yemeği yedik, sonra oyun oynadık.",
    "Konserde üç yeni parça çaldılar, salon doluydu.",
    "Çalışma saatleri dokuz ile altı arasında, öğle arası bir saat.",
    "Bol su içmek ve sebze yemek öneriliyor.",
    "Kalenin duvarları yüzyıllar önce yapılmış, bugün müze olarak kullanılıyor.",
    "Üçgenin iç açılarının toplamı yüz seksen derecedir.",
    "Kâğıt, kalem, pil ve ampul alınacak.",
    "Aklıma gelen fikirleri buraya yazıyorum, sonra ayıklarım.",
    "Yazar üçüncü bölümde kahramanın çocukluğunu anlatıyor.",
    "Projenin ilk aşaması bitti, ikinci aşama gelecek hafta başlıyor.",
    "Dolabı topladım, çamaşırları astım, yerleri sildim.",
    "Otobüs saat sekizde kalkıyor, yol dört saat sürüyor.",
    "The sky will be cloudy with some rain in the evening.",
    "The company published its annual report and revenue went up.",
    "Restarting the computer solved the issue after the update.",
    "We had dinner with the family and played a board game.",
    "The band played three new songs in a full hall.",
    "Working hours are nine to six with a one hour lunch break.",
    "Drink plenty of water and eat vegetables.",
    "The castle walls were built centuries ago and now house a museum.",
    "The angles of a triangle add up to one hundred eighty degrees.",
    "Buy paper, pens, batteries and a light bulb.",
    "I write down ideas here and sort them later.",
    "In the third chapter the author describes the hero's childhood.",
    "The first phase of the project is done, the second starts next week.",
    "Tidied the closet, hung the laundry and mopped the floor.",
    "The bus leaves at eight and the ride takes four hours.",
];

impl From<rusqlite::Error> for Trouble {
    fn from(error: rusqlite::Error) -> Self {
        StoreError::from(error).into()
    }
}

/// Sayfanın modele verilen bir parçası.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piece {
    /// Yazının kaçıncı satırında başladığı; sayfanın bütününü anlatan parçada boştur.
    pub line: Option<u32>,
    pub text: String,
}

fn first(text: &str, most: usize) -> &str {
    text.char_indices()
        .nth(most)
        .map_or(text, |(at, _)| &text[..at])
}

/// Satırın cümleleri; çok uzun cümle sözcük arasından kesilir.
fn sentences(line: &str) -> impl Iterator<Item = &str> {
    let mut rest = line.trim();
    std::iter::from_fn(move || {
        if rest.is_empty() {
            return None;
        }
        // Kitap boyunda bir satırda da yalnız önündeki kısma bakılır.
        let near = first(rest, LONG_PIECE);
        let end = near
            .char_indices()
            .zip(rest.chars().skip(1))
            .find(|((_, c), next)| matches!(c, '.' | '!' | '?' | '…') && next.is_whitespace())
            .map(|((at, c), _)| at + c.len_utf8());
        let part = match end {
            Some(end) => &near[..end],
            None if near.len() == rest.len() => near,
            None => near
                .rfind(' ')
                .filter(|at| *at > 0)
                .map_or(near, |at| &near[..at]),
        };
        rest = rest[part.len()..].trim_start();
        Some(part)
    })
}

/// Sayfayı parçalar: bütünü, başlığı ve yazısının küçük bölümleri. Her parça başlığı taşır.
pub fn pieces(title: &str, text: &str) -> Vec<Piece> {
    if text.chars().filter(|c| c.is_alphabetic()).count() < LEAST_TEXT {
        return Vec::new();
    }
    let title = first(title.trim(), TITLE);
    let named = |line, part: &str| Piece {
        line,
        text: if title.is_empty() {
            part.to_owned()
        } else {
            format!("{title}: {part}")
        },
    };
    let mut found = Vec::new();
    if !title.is_empty() {
        found.push(named(None, title));
    }
    let start = first(text.trim(), OPENING);
    if !start.is_empty() {
        found.push(Piece {
            line: None,
            text: format!("{title}\n{start}").trim_start().to_owned(),
        });
    }
    let size = (text.chars().count() / MOST_PIECES).clamp(PIECE, LONG_PIECE);
    let mut part = String::new();
    let mut from = 0;
    let mut close = |from: u32, part: &mut String| {
        // Yalnız sayı ve işaret olan yerlerin anlamı yoktur.
        if part.chars().filter(|c| c.is_alphabetic()).count() >= SHORTEST {
            found.push(named(Some(from), part));
        }
        part.clear();
        found.len() >= MOST_PIECES
    };
    for (n, line) in (0_u32..).zip(text.lines()) {
        for sentence in sentences(line) {
            if !part.is_empty()
                && part.chars().count() + sentence.chars().count() >= size
                && close(from, &mut part)
            {
                return found;
            }
            if part.is_empty() {
                from = n;
            } else {
                part.push(' ');
            }
            part.push_str(sentence);
        }
    }
    close(from, &mut part);
    found
}

/// Tamamı büyük harfle yazılan soruyu model tanımaz.
pub fn calm(query: &str) -> String {
    let query = first(query.trim(), LONG_PIECE);
    if !query.chars().any(char::is_uppercase) || query.chars().any(char::is_lowercase) {
        return query.to_owned();
    }
    let turkish = query.chars().any(|c| "ÇĞİÖŞÜ".contains(c));
    query
        .chars()
        .flat_map(|c| match c {
            'I' if turkish => vec!['ı'],
            'İ' => vec!['i'],
            c => c.to_lowercase().collect(),
        })
        .collect()
}

type Vector = Vec<f32>;
/// Yazıları sayı dizilerine çevirir. Gerçeği modeldir, sınamalarda sahtesi konur.
pub type Embed<'a> = dyn FnMut(&[String]) -> Result<Vec<Vector>> + 'a;

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

/// Sıradan yazılara benzerliğin ortalaması ve dağılımı.
fn level(vector: &[f32], plain: &[Vector]) -> (f32, f32) {
    let all: Vec<f32> = plain.iter().map(|one| dot(vector, one)).collect();
    let count = all.len().max(1) as f32;
    let mean = all.iter().sum::<f32>() / count;
    let spread = all.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / count;
    (mean, spread.sqrt().max(1e-4))
}

/// Dosyadaki parça: özet, satır, ortalama, dağılım, ölçek ve 8 bitlik sayılar.
const HEAD: usize = 24;
const PART: usize = HEAD + WIDTH;
const WHOLE: u32 = u32::MAX;

fn mark(text: &str) -> [u8; 8] {
    let sum = Sha256::digest(text.as_bytes());
    std::array::from_fn(|i| sum[i])
}

fn pack(vector: &[f32], plain: &[Vector]) -> [u8; PART - 12] {
    let (mean, spread) = level(vector, plain);
    let most = vector.iter().fold(1e-9_f32, |most, v| most.max(v.abs()));
    let mut out = [0; PART - 12];
    out[..4].copy_from_slice(&mean.to_le_bytes());
    out[4..8].copy_from_slice(&spread.to_le_bytes());
    out[8..12].copy_from_slice(&(most / 127.0).to_le_bytes());
    for (to, v) in out[12..].iter_mut().zip(vector) {
        *to = (v / most * 127.0).round() as i8 as u8;
    }
    out
}

fn four(bytes: &[u8], at: usize) -> [u8; 4] {
    std::array::from_fn(|i| bytes[at + i])
}

/// Sorunun, parçalarla tam sayıyla çarpılabilen hâli.
struct Asked {
    values: Vec<i16>,
    scale: f32,
    mean: f32,
    spread: f32,
}
impl Asked {
    fn new(vector: &[f32], plain: &[Vector]) -> Self {
        let (mean, spread) = level(vector, plain);
        let most = vector.iter().fold(1e-9_f32, |most, v| most.max(v.abs()));
        Self {
            values: vector
                .iter()
                .map(|v| (v / most * 32_767.0) as i16)
                .collect(),
            scale: most / 32_767.0,
            mean,
            spread,
        }
    }

    fn nearness(&self, part: &[u8]) -> f32 {
        let sum: i32 = part[HEAD..]
            .iter()
            .zip(&self.values)
            .map(|(a, b)| i32::from(*a as i8) * i32::from(*b))
            .sum();
        let read = |at| f32::from_le_bytes(four(part, at));
        let like = sum as f32 * read(20) * self.scale;
        0.7 * (like - read(12)) / read(16) + 0.3 * (like - self.mean) / self.spread
    }
}

fn to_bytes(vectors: &[Vector]) -> Vec<u8> {
    vectors
        .iter()
        .flatten()
        .flat_map(|v| v.to_le_bytes())
        .collect()
}
fn from_bytes(bytes: &[u8]) -> Vec<Vector> {
    bytes
        .as_chunks::<{ WIDTH * 4 }>()
        .0
        .iter()
        .map(|one| {
            (0..WIDTH)
                .map(|i| f32::from_le_bytes(four(one, i * 4)))
                .collect()
        })
        .collect()
}

/// Model, parçalama ya da sıradan yazılar değişirse eski dizin kullanılamaz.
fn recipe() -> String {
    let plain = PLAIN_QUERIES.join("\n") + &PLAIN_TEXTS.join("\n");
    format!("2 {} {:?}", MODEL.digest, mark(&plain))
}

/// Hazırlanan sayfaların durduğu dosya. İçinde yazı değil, yalnız sayılar ve kimlikler vardır.
pub struct Index {
    db: Connection,
}

impl Index {
    /// Açar; bozuksa ya da eski yöntemle hazırlandıysa boş bir dosyayla başlar.
    pub fn open(path: &Path) -> Result<Self> {
        match Self::look(path) {
            Ok(Some(index)) => return Ok(index),
            Err(error) if error.kind != "broken" => return Err(error),
            _ => {}
        }
        Self::forget(path)?;
        Self::look(path)?.ok_or_else(|| Trouble::new("other", "dizin açılamadı"))
    }

    fn look(path: &Path) -> Result<Option<Self>> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS about (key TEXT PRIMARY KEY, value BLOB NOT NULL) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS ready (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, changed INTEGER NOT NULL, parts BLOB NOT NULL);",
        )?;
        let wanted = recipe();
        db.execute(
            "INSERT OR IGNORE INTO about VALUES ('recipe', ?1)",
            [&wanted],
        )?;
        let found: String =
            db.query_row("SELECT value FROM about WHERE key = 'recipe'", [], |r| {
                r.get(0)
            })?;
        Ok((found == wanted).then_some(Self { db }))
    }

    pub fn forget(path: &Path) -> std::result::Result<(), StoreError> {
        for end in ["", "-wal", "-shm"] {
            let mut name = path.as_os_str().to_owned();
            name.push(end);
            match fs::remove_file(PathBuf::from(name)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into())
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn plain(&self, key: &str) -> Result<Option<Vec<Vector>>> {
        let bytes: Option<Vec<u8>> = self
            .db
            .query_row("SELECT value FROM about WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(bytes.map(|bytes| from_bytes(&bytes)))
    }

    /// Sıradan yazıların karşılıkları bir kez hazırlanır.
    fn plain_or_make(
        &self,
        key: &str,
        kind: &str,
        texts: &[&str],
        embed: &mut Embed,
    ) -> Result<Vec<Vector>> {
        if let Some(found) = self.plain(key)? {
            return Ok(found);
        }
        let texts: Vec<String> = texts.iter().map(|text| format!("{kind}: {text}")).collect();
        let mut made = Vec::new();
        for some in texts.chunks(BATCH) {
            made.extend(embed(some)?);
        }
        self.db.execute(
            "INSERT OR REPLACE INTO about VALUES (?1, ?2)",
            params![key, to_bytes(&made)],
        )?;
        Ok(made)
    }

    /// Dizini notlarla eşitler: gidenler çıkar, yalnız değişen parçalar yeniden hazırlanır.
    /// Yarıda durdurulursa `false` döner; hazırlananlar kalır.
    pub fn sync(
        &mut self,
        store: &Store,
        embed: &mut Embed,
        stop: &dyn Fn() -> bool,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Result<bool> {
        let wanted = store.sources()?;
        let mut known: HashMap<String, [i64; 2]> = self
            .db
            .prepare("SELECT id, rev, changed FROM ready")?
            .query_map([], |r| Ok((r.get(0)?, [r.get(1)?, r.get(2)?])))?
            .collect::<rusqlite::Result<_>>()?;
        let changed: Vec<_> = wanted
            .into_iter()
            .filter(|(id, state)| known.remove(id) != Some(*state))
            .collect();
        let tx = self.db.transaction()?;
        for id in known.keys() {
            tx.execute("DELETE FROM ready WHERE id = ?1", [id])?;
        }
        tx.commit()?;
        if changed.is_empty() {
            return Ok(true);
        }
        let plain = self.plain_or_make("queries", "query", &PLAIN_QUERIES, embed)?;
        self.plain_or_make("texts", "passage", &PLAIN_TEXTS, embed)?;

        let all = changed.len();
        let mut waiting: Vec<(String, [i64; 2], Vec<Piece>)> = Vec::new();
        let mut made: HashMap<[u8; 8], [u8; PART - 12]> = HashMap::new();
        let mut texts: Vec<([u8; 8], String)> = Vec::new();
        let mut asked: HashSet<[u8; 8]> = HashSet::new();
        for (n, (id, state)) in changed.into_iter().enumerate() {
            let (title, text) = store.title_and_text(&id)?;
            let found = pieces(&title, &text);
            let old: Option<Vec<u8>> = self
                .db
                .query_row("SELECT parts FROM ready WHERE id = ?1", [&id], |r| r.get(0))
                .optional()?;
            for part in old.iter().flat_map(|old| old.as_chunks::<PART>().0) {
                made.insert(
                    std::array::from_fn(|i| part[i]),
                    std::array::from_fn(|i| part[12 + i]),
                );
            }
            for piece in &found {
                let mark = mark(&piece.text);
                if !made.contains_key(&mark) && asked.insert(mark) {
                    texts.push((mark, format!("passage: {}", piece.text)));
                }
            }
            waiting.push((id, state, found));
            // Çok sayıda boş sayfa da ara ara yazılsın.
            if texts.len() < BATCH && waiting.len() < 500 && n + 1 < all {
                continue;
            }
            for some in texts.chunks(BATCH) {
                if stop() {
                    return Ok(false);
                }
                let only: Vec<String> = some.iter().map(|(_, text)| text.clone()).collect();
                for ((mark, _), vector) in some.iter().zip(embed(&only)?) {
                    made.insert(*mark, pack(&vector, &plain));
                }
            }
            let tx = self.db.transaction()?;
            for (id, state, found) in waiting.drain(..) {
                let mut parts = Vec::with_capacity(found.len() * PART);
                for piece in found {
                    let mark = mark(&piece.text);
                    let Some(rest) = made.get(&mark) else {
                        continue;
                    };
                    parts.extend(mark);
                    parts.extend(piece.line.unwrap_or(WHOLE).to_le_bytes());
                    parts.extend(rest);
                }
                tx.execute(
                    "INSERT OR REPLACE INTO ready VALUES (?1, ?2, ?3, ?4)",
                    params![id, state[0], state[1], parts],
                )?;
            }
            tx.commit()?;
            made.clear();
            texts.clear();
            asked.clear();
            progress(n + 1, all);
        }
        Ok(true)
    }

    /// Soruya anlamca yakın sayfalar, en yakını başta. `skip` içindekiler atlanır.
    pub fn find(
        &self,
        store: &Store,
        query: &[f32],
        skip: &[String],
        stop: &dyn Fn() -> bool,
    ) -> Result<Vec<Hit>> {
        let Some(plain) = self.plain("texts")? else {
            return Ok(vec![]);
        };
        let asked = Asked::new(query, &plain);
        let mut near: Vec<(f32, u32, String)> = Vec::new();
        let mut read = self.db.prepare("SELECT id, parts FROM ready")?;
        let mut rows = read.query([])?;
        let mut seen = 0;
        while let Some(row) = rows.next()? {
            seen += 1;
            if seen % 256 == 0 && stop() {
                return Ok(vec![]);
            }
            let parts = row.get_ref(1)?.as_blob().map_err(rusqlite::Error::from)?;
            let best = parts
                .as_chunks::<PART>()
                .0
                .iter()
                .map(|part| (asked.nearness(part), u32::from_le_bytes(four(part, 8))))
                .max_by(|a, b| a.0.total_cmp(&b.0));
            if let Some((score, line)) = best.filter(|(score, _)| *score >= NEAR) {
                near.push((score, line, row.get(0)?));
            }
        }
        near.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.2.cmp(&b.2)));
        let mut found: Vec<Hit> = Vec::new();
        let mut top = None;
        for (score, line, source) in near {
            if score < top.unwrap_or(score) - GAP {
                break;
            }
            for host in store.hosts_of(&source)? {
                if skip.contains(&host) || found.iter().any(|hit| hit.id == host) {
                    continue;
                }
                top.get_or_insert(score);
                found.push(if line == WHOLE {
                    Hit {
                        lines: store.page_start(&source)?,
                        id: host,
                        cut: false,
                        inside: false,
                    }
                } else {
                    store.lines_from(host, &source, line as usize)?
                });
                if found.len() == MOST {
                    return Ok(found);
                }
            }
        }
        Ok(found)
    }
}

#[derive(Default)]
pub struct Meaning {
    loading: Mutex<()>,
    stop_loading: AtomicBool,
    engine: Mutex<Option<Engine>>,
    /// Son açma ya da hazırlama başarısızsa ne zaman ve neden.
    failed: Mutex<Option<(Instant, Trouble)>>,
    /// Sayfalar hazırlanırken tutulur.
    working: Mutex<()>,
    again: AtomicBool,
    /// Hazırlığın yüzdesi.
    percent: Mutex<Option<usize>>,
    /// Hazırlanan son hâl; notlar değişmediyse yeniden bakılmaz.
    done: Mutex<Option<(PathBuf, i64)>>,
    /// Çıkılırken ya da model kaldırılırken süren iş bırakılır.
    halt: AtomicBool,
    /// Son sorunun sırası; öncekiler yanıtlanmaz.
    latest: AtomicU64,
    asked_at: Mutex<Option<Instant>>,
}

struct Engine {
    running: Running,
    used: Instant,
}

#[derive(Serialize)]
pub struct State {
    ready: bool,
    size: u64,
    /// Sayfalar hazırlanıyorsa yüzdesi.
    preparing: Option<usize>,
    /// Model açılamadıysa nedeni.
    problem: Option<&'static str>,
}

/// Her alanın hazırlığı kendi klasöründedir; ilk alanınki modelin yanında durur.
fn index_path(data: &Data, dir: &Path) -> PathBuf {
    index_in(data, &data.root(), dir)
}

fn index_in(data: &Data, root: &Path, dir: &Path) -> PathBuf {
    if dir == root {
        folder(data).join("meaning.db")
    } else {
        dir.join("meaning.db")
    }
}

/// Silinen ilk alanın hazırlığı modelin yanında kalmasın; öbürlerininki klasörleriyle gider.
pub fn forget(data: &Data, root: &Path, dir: &Path) -> std::result::Result<(), StoreError> {
    if dir == root {
        Index::forget(&index_in(data, root, dir))?;
    }
    Ok(())
}

impl Meaning {
    /// Uygulama kapanırken süren işleri ve modeli durdurur.
    pub fn finish(&self) {
        self.halt.store(true, SeqCst);
        self.stop_loading.store(true, SeqCst);
        drop(hold(&self.engine).take());
    }

    /// Kapanış yarıda kaldı; `finish` ile duran iş yeniden yapılabilir.
    #[cfg(windows)]
    pub fn resume(&self) {
        self.halt.store(false, SeqCst);
    }

    /// Az önceki başarısızlığın nedeni; süresi dolunca yeniden denenir.
    fn trouble(&self) -> Option<Trouble> {
        let failed = hold(&self.failed).clone();
        failed
            .filter(|(at, _)| at.elapsed() < RETRY)
            .map(|(_, trouble)| trouble)
    }

    /// Modelin adresini ve anahtarını verir; kapalıysa açar.
    fn reach(&self, app: &AppHandle, data: &Data) -> Result<(String, String)> {
        let mut engine = hold(&self.engine);
        if self.halt.load(SeqCst) {
            return Err(Trouble::new("stopped", ""));
        }
        if !engine.as_mut().is_some_and(|one| one.running.is_alive()) {
            *engine = None;
            // Kilit burada bırakılır: model açılırken durum sorulabilmeli.
            if let Some(trouble) = self.trouble() {
                return Err(trouble);
            }
            match launch(
                "meaning",
                &MODEL,
                &folder(data),
                NEEDS,
                &OPTIONS,
                &self.halt,
            ) {
                Ok(running) => {
                    *hold(&self.failed) = None;
                    *engine = Some(Engine {
                        running,
                        used: Instant::now(),
                    });
                    let app = app.clone();
                    std::thread::spawn(move || app.state::<Meaning>().rest());
                }
                Err(trouble) => {
                    if trouble.kind != "stopped" {
                        *hold(&self.failed) = Some((Instant::now(), trouble.clone()));
                    }
                    return Err(trouble);
                }
            }
        }
        let one = engine.as_mut().expect("az önce kondu");
        one.used = Instant::now();
        Ok((one.running.base(), one.running.key.clone()))
    }

    /// İş gelmeyince modeli kapatır.
    fn rest(&self) {
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let mut engine = hold(&self.engine);
            match engine.as_ref() {
                None => return,
                Some(one) if one.used.elapsed() > IDLE => {
                    *engine = None;
                    return;
                }
                _ => {}
            }
        }
    }

    fn embed(&self, app: &AppHandle, data: &Data, texts: &[String]) -> Result<Vec<Vector>> {
        let (base, key) = self.reach(app, data)?;
        let made = ask(&base, &key, texts);
        match made {
            // Biri okunamadıysa öbürleri boşa gitmesin; okunamayan hiçbir soruya yakın çıkmaz.
            Err(error) if error.kind == "refused" && texts.len() > 1 => texts
                .iter()
                .map(|text| match ask(&base, &key, std::slice::from_ref(text)) {
                    Ok(mut one) => Ok(one.remove(0)),
                    Err(error) if error.kind == "refused" => Ok(vec![0.0; WIDTH]),
                    Err(error) => Err(error),
                })
                .collect(),
            made => made,
        }
    }

    /// Arkada hazırlığı başlatır; zaten sürüyorsa bittiğinde bir kez daha bakılır.
    fn prepare(&self, app: &AppHandle) {
        self.again.store(true, SeqCst);
        let app = app.clone();
        std::thread::spawn(move || {
            calm_thread();
            let (meaning, data) = (app.state::<Meaning>(), app.state::<Data>());
            while meaning.again.load(SeqCst) {
                let Ok(_busy) = meaning.working.try_lock() else {
                    return;
                };
                while meaning.again.swap(false, SeqCst) {
                    if let Err(error) = meaning.work(&app, &data) {
                        if error.kind != "stopped" {
                            eprintln!("Anlamına göre arama hazırlanamadı: {error:?}");
                            *hold(&meaning.failed) = Some((Instant::now(), error));
                        }
                    }
                    if hold(&meaning.percent).take().is_some() {
                        let _ = app.emit_to("main", "meaning-prepare", None::<usize>);
                    }
                }
            }
        });
    }

    fn work(&self, app: &AppHandle, data: &Data) -> Result<()> {
        // Başarısız iş art arda denenip bilgisayarı yormasın.
        if self.halt.load(SeqCst) || self.trouble().is_some() || !MODEL.is_ready(&folder(data)) {
            return Ok(());
        }
        let dir = data.dir();
        // Yalnız okuyan ayrı bir bağlantı: not yazmak hiç beklemez.
        let store = Store::reader(&dir)?;
        let path = index_path(data, &dir);
        let now = (dir, store.rev()?);
        if hold(&self.done).as_ref() == Some(&now) {
            return Ok(());
        }
        let mut index = Index::open(&path)?;
        let stop = || self.halt.load(SeqCst);
        let say = |percent: usize| {
            let mut shown = hold(&self.percent);
            if *shown != Some(percent) {
                *shown = Some(percent);
                let _ = app.emit_to("main", "meaning-prepare", percent);
            }
        };
        let mut embed = |texts: &[String]| {
            if hold(&self.percent).is_none() {
                say(0);
            }
            // Kullanıcı ararken sıra onundur.
            while !stop()
                && hold(&self.asked_at).is_some_and(|at| at.elapsed() < Duration::from_millis(600))
            {
                std::thread::sleep(Duration::from_millis(50));
            }
            let begun = Instant::now();
            let made = self.embed(app, data, texts);
            // Bilgisayar soluk alsın: çalıştığı kadar dinlenir.
            std::thread::sleep(begun.elapsed().min(Duration::from_millis(250)));
            made
        };
        let whole = index.sync(&store, &mut embed, &stop, &mut |done, all| {
            say(done * 100 / all)
        })?;
        if whole {
            *hold(&self.failed) = None;
            *hold(&self.done) = Some(now);
        }
        Ok(())
    }
}

/// Hazırlık düşük öncelikle yürür.
fn calm_thread() {
    #[cfg(target_os = "macos")]
    // SAFETY: yalnız bu iş parçacığının önceliğini değiştirir.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
    #[cfg(windows)]
    // SAFETY: yalnız bu iş parçacığının önceliğini değiştirir.
    unsafe {
        use windows::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL,
        };
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    }
}

#[derive(Deserialize)]
struct Answer {
    data: Vec<Made>,
}
#[derive(Deserialize)]
struct Made {
    index: usize,
    embedding: Vector,
}

pub fn ask(base: &str, key: &str, texts: &[String]) -> Result<Vec<Vector>> {
    let other = |error: String| Trouble::new("other", error);
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .max_redirects(0)
        // Yazılar hiçbir ara sunucuya uğramasın.
        .proxy(None)
        .build()
        .into();
    let mut answer = agent
        .post(format!("{base}/embeddings"))
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {key}"))
        .send(serde_json::json!({ "input": texts }).to_string())
        .map_err(|error| other(error.to_string()))?;
    let status = answer.status().as_u16();
    let said = answer
        .body_mut()
        .read_to_string()
        .map_err(|error| other(error.to_string()))?;
    if status != 200 {
        return Err(Trouble::new("refused", status));
    }
    let mut made = serde_json::from_str::<Answer>(&said)
        .map_err(|error| other(error.to_string()))?
        .data;
    made.sort_by_key(|one| one.index);
    if made.len() != texts.len() || made.iter().any(|one| one.embedding.len() != WIDTH) {
        return Err(other("beklenmeyen yanıt".into()));
    }
    Ok(made
        .into_iter()
        .map(|Made { mut embedding, .. }| {
            let length = dot(&embedding, &embedding).sqrt().max(1e-9);
            embedding.iter_mut().for_each(|v| *v /= length);
            embedding
        })
        .collect())
}

/// Modelin ve hazırlığın durumu. Model varsa yeni yazılanları da hazırlamaya başlar.
#[tauri::command]
pub async fn meaning_state(app: AppHandle) -> Result<State> {
    run(app, |app, data| {
        let meaning = app.state::<Meaning>();
        let ready = MODEL.is_ready(&folder(data));
        if ready {
            meaning.prepare(app);
        }
        let problem = meaning.trouble().map(|one| one.kind);
        let preparing = *hold(&meaning.percent);
        Ok(State {
            ready,
            size: MODEL.size,
            preparing,
            problem,
        })
    })
    .await
    .map_err(Trouble::from)
}

/// Modeli indirir; yarım kalan sürer. Durdurulduysa `false` döner.
#[tauri::command]
pub async fn meaning_load(app: AppHandle) -> Result<bool> {
    run(app, |app, data| {
        let meaning = app.state::<Meaning>();
        let Ok(_busy) = meaning.loading.try_lock() else {
            return Err(StoreError::invalid("model zaten iniyor"));
        };
        meaning.stop_loading.store(false, SeqCst);
        let mut shown = 101;
        let done = MODEL.load(&folder(data), &meaning.stop_loading, &mut |done| {
            let percent = done * 100 / MODEL.size;
            if percent != shown {
                shown = percent;
                let _ = app.emit_to("main", "meaning-load", percent);
            }
        })?;
        if done {
            meaning.prepare(app);
        }
        Ok(done)
    })
    .await
    .map_err(Trouble::from)
}

#[tauri::command]
pub fn meaning_load_stop(meaning: tauri::State<Meaning>) {
    meaning.stop_loading.store(true, SeqCst);
}

/// Modeli ve onunla hazırlanan her şeyi siler.
#[tauri::command]
pub async fn meaning_remove(app: AppHandle) -> Result<()> {
    run(app, |app, data| {
        let meaning = app.state::<Meaning>();
        let Ok(_loading) = meaning.loading.try_lock() else {
            return Err(StoreError::invalid("model iniyor"));
        };
        meaning.halt.store(true, SeqCst);
        let result = {
            let _working = hold(&meaning.working);
            *hold(&meaning.engine) = None;
            *hold(&meaning.done) = None;
            *hold(&meaning.failed) = None;
            MODEL.remove(&folder(data)).and_then(|()| {
                data.space_dirs()
                    .iter()
                    .try_for_each(|dir| Index::forget(&index_path(data, dir)))
            })
        };
        meaning.halt.store(false, SeqCst);
        result
    })
    .await
    .map_err(Trouble::from)
}

/// Anlamca yakın sayfalar. Yeni bir soru gelince eskisi bırakılır ve boş döner.
#[tauri::command]
pub async fn meaning_search(app: AppHandle, query: String, skip: Vec<String>) -> Result<Vec<Hit>> {
    let turn = {
        let meaning = app.state::<Meaning>();
        *hold(&meaning.asked_at) = Some(Instant::now());
        meaning.latest.fetch_add(1, SeqCst) + 1
    };
    run(app, move |app, data| {
        Ok((|| {
            let meaning = app.state::<Meaning>();
            let old = || meaning.latest.load(SeqCst) != turn || meaning.halt.load(SeqCst);
            let query = calm(&query);
            let dir = data.dir();
            let path = index_path(data, &dir);
            if query.chars().count() < SHORTEST || !MODEL.is_ready(&folder(data)) {
                return Ok(vec![]);
            }
            // Bu arada yazılanlar da hazırlansın; soru yine önce yanıtlanır.
            meaning.prepare(app);
            if old() || !path.exists() {
                return Ok(vec![]);
            }
            let vector = meaning.embed(app, data, &[format!("query: {query}")])?;
            if old() {
                return Ok(vec![]);
            }
            Index::open(&path)?.find(&Store::reader(&dir)?, &vector[0], &skip, &old)
        })())
    })
    .await?
}
