//! Eklentiler: kullanıcının eklediği MCP sunucularına bağlanan taraf.
//!
//! İki tür sunucu vardır: bu bilgisayarda çalışan bir komut ya da bir internet adresi. Komut
//! kabuktan geçmeden, ayrı bir ara süreçle başlar; Mindfern kapanınca ya da çökünce o da kapanır.
//! Anahtarlar yalnız Anahtar Zinciri'nde durur ve sunucunun kendisine bağlıdır; arayüz yalnız var
//! olup olmadıklarını öğrenir. Sunucudan gelen her şeyin boyu ve süresi sınırlıdır.

use crate::assistant::custom;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{
            AtomicBool, AtomicU64,
            Ordering::{Relaxed, SeqCst},
        },
        mpsc::{self, RecvTimeoutError},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    time::{Duration, Instant},
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

mod oauth;
mod pipe;
mod web;
pub use crate::loopback::Words;
use oauth::Grant;
use pipe::Pipe;
pub use pipe::{tend, TEND};
use web::Web;

/// El sıkışmasız yeni sürüm.
const MODERN: &str = "2026-07-28";
/// `initialize` ile başlayan sürümler, yeniden eskiye.
const LEGACY: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// Tek bir iletinin en büyük boyu.
const MOST_BYTES: u64 = 8 * 1024 * 1024;
/// Bir yanıt akışının toplamı.
const MOST_STREAM: u64 = 32 * 1024 * 1024;
const MOST_TOOLS: usize = 500;
const MOST_PAGES: usize = 50;
const MOST_SCHEMA: usize = 64 * 1024;

const PROBE: Duration = Duration::from_secs(5);
/// `npx` gibi komutlar ilk açılışta önce programı indirir.
const FIRST_COMMAND: Duration = Duration::from_secs(120);
const FIRST_ADDRESS: Duration = Duration::from_secs(30);
const LISTING: Duration = Duration::from_secs(60);
const CALLING: Duration = Duration::from_secs(180);
/// Araç listesi bu süreden sonra yeniden sorulur.
const FRESH: Duration = Duration::from_secs(600);

/// Arayüzün ne yapılacağını söyleyebilmesi için ayrılmış hatalar.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Trouble {
    pub kind: &'static str,
    /// Sunucunun kendi sözü; anahtarlar ayıklanmıştır.
    pub message: String,
    #[serde(skip)]
    code: i64,
    #[serde(skip)]
    data: Value,
    #[serde(skip)]
    status: u16,
}
type Result<T> = std::result::Result<T, Trouble>;

impl Trouble {
    fn new(kind: &'static str, message: impl ToString) -> Self {
        Self {
            kind,
            message: message.to_string().chars().take(400).collect(),
            ..Self::default()
        }
    }
    fn bare(kind: &'static str) -> Self {
        Self::new(kind, "")
    }
}

fn hold<T: ?Sized>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Command,
    Address,
}

/// Sunucunun gizli olmayan tanımı.
#[derive(Clone, PartialEq, Deserialize)]
pub struct Server {
    pub id: String,
    pub kind: Kind,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub url: String,
}

impl Server {
    /// Sırların saklandığı ad. Adres ya da komut değişirse eski sırlar yenisine gitmez.
    fn place(&self) -> Result<String> {
        let plain = |one: char| one.is_ascii_alphanumeric() || one == '-';
        if self.id.is_empty() || self.id.len() > 64 || !self.id.chars().all(plain) {
            return Err(Trouble::bare("other"));
        }
        Ok(match self.kind {
            Kind::Address => format!("plug:{}:{}", self.id, origin(&self.url)?),
            Kind::Command => {
                let text = json!([self.command, self.args]).to_string();
                format!("plug:{}:command:{}", self.id, hex(&Sha256::digest(text)))
            }
        })
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Adresin sunucusu. Şifresiz adres yalnız bu bilgisayarda ya da ev ağında kabul edilir.
fn origin(url: &str) -> Result<String> {
    let bad = || Trouble::bare("address");
    if url.contains('#')
        || url
            .chars()
            .any(|one| one.is_whitespace() || one.is_control())
    {
        return Err(bad());
    }
    let uri = custom(url).map_err(|_| bad())?;
    let host = uri.authority().ok_or_else(bad)?.as_str().to_lowercase();
    Ok(format!("{}://{host}", uri.scheme_str().unwrap_or_default()))
}

/// Sunucuya ait sırlar. Hiçbir zaman arayüze, ayara ya da hataya yazılmaz.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Secret {
    #[serde(default)]
    env: BTreeMap<String, String>,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    grant: Option<Grant>,
}

impl Secret {
    fn words(&self) -> Vec<String> {
        let grant = self.grant.iter().flat_map(Grant::words);
        let all = self.env.values().chain(&self.key).cloned().chain(grant);
        // Çok kısa değerler sıradan yazıları da bozardı.
        let mut words: Vec<_> = all.filter(|word| word.len() >= 6).collect();
        words.sort_by_key(|word| std::cmp::Reverse(word.len()));
        words
    }
}

fn hide(text: &str, words: &[String]) -> String {
    words
        .iter()
        .fold(text.to_owned(), |text, word| text.replace(word, "•••"))
}

/// Sunucu kendi aldığı anahtarı geri söylerse, o söz arayüze ve modele gitmez.
fn hide_all(value: &mut Value, words: &[String]) {
    match value {
        Value::String(text) if words.iter().any(|word| text.contains(word)) => {
            *text = hide(text, words);
        }
        Value::Array(list) => list.iter_mut().for_each(|one| hide_all(one, words)),
        Value::Object(fields) => {
            if fields
                .keys()
                .any(|key| words.iter().any(|word| key.contains(word)))
            {
                *fields = std::mem::take(fields)
                    .into_iter()
                    .map(|(key, value)| (hide(&key, words), value))
                    .collect();
            }
            fields.values_mut().for_each(|one| hide_all(one, words));
        }
        _ => {}
    }
}

/// Sırların durduğu yer. Denemeler asıl Anahtar Zinciri'ne dokunmaz.
pub trait Safe: Send + Sync {
    fn read(&self, name: &str) -> std::result::Result<Option<String>, String>;
    fn write(&self, name: &str, value: &str) -> std::result::Result<(), String>;
    fn remove(&self, name: &str) -> std::result::Result<(), String>;
}

/// Asıl Anahtar Zinciri.
pub(crate) struct Chain;
impl Safe for Chain {
    fn read(&self, name: &str) -> std::result::Result<Option<String>, String> {
        crate::keys::read(name).map_err(|error| error.message)
    }
    fn write(&self, name: &str, value: &str) -> std::result::Result<(), String> {
        crate::keys::write(name, value).map_err(|error| error.message)
    }
    fn remove(&self, name: &str) -> std::result::Result<(), String> {
        crate::keys::remove(name).map_err(|error| error.message)
    }
}

/// Bir sunucunun sırları ve durdukları yer.
struct Vault {
    safe: Arc<dyn Safe>,
    place: String,
    secret: Mutex<Secret>,
}

impl Vault {
    fn open(safe: &Arc<dyn Safe>, server: &Server) -> Result<Option<Self>> {
        let place = server.place()?;
        let text = safe
            .read(&place)
            .map_err(|error| Trouble::new("chain", error))?;
        let secret = text
            .as_ref()
            .map(|text| serde_json::from_str(text).unwrap_or_default());
        Ok(secret.map(|secret| Self {
            safe: safe.clone(),
            place,
            secret: Mutex::new(secret),
        }))
    }
    fn save(&self, secret: &Secret) -> Result<()> {
        let text = serde_json::to_string(secret).map_err(|_| Trouble::bare("chain"))?;
        self.safe
            .write(&self.place, &text)
            .map_err(|error| Trouble::new("chain", error))
    }
    fn words(&self) -> Vec<String> {
        hold(&self.secret).words()
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Tool {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input: Value,
    /// Sunucunun "yalnız okur" sözü; doğru olduğu bilinmez.
    pub reading: bool,
    /// Başlıkta da yollanması istenen girdiler ve yerleri.
    #[serde(skip)]
    heads: Vec<(String, Vec<String>)>,
}

/// Kuralına uymayan `x-mcp-header` varsa araç hiç kullanılmaz.
fn heads(schema: &Value) -> Option<Vec<(String, Vec<String>)>> {
    const MARK: &str = "x-mcp-header";
    fn marked(value: &Value) -> bool {
        match value {
            Value::Object(fields) => fields.contains_key(MARK) || fields.values().any(marked),
            Value::Array(list) => list.iter().any(marked),
            _ => false,
        }
    }
    fn walk(
        schema: &Value,
        path: &mut Vec<String>,
        found: &mut Vec<(String, Vec<String>)>,
    ) -> bool {
        let Some(fields) = schema.as_object() else {
            return true;
        };
        for (key, value) in fields {
            let fine = match key.as_str() {
                MARK => {
                    let name = value.as_str().unwrap_or_default();
                    let token =
                        |one: char| one.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(one);
                    let plain = matches!(
                        fields.get("type").and_then(Value::as_str),
                        Some("string" | "integer" | "boolean")
                    );
                    let fresh = !found
                        .iter()
                        .any(|(known, _)| known.eq_ignore_ascii_case(name));
                    found.push((name.to_owned(), path.clone()));
                    plain
                        && fresh
                        && !path.is_empty()
                        && !name.is_empty()
                        && name.chars().all(token)
                }
                "properties" => value.as_object().is_none_or(|inner| {
                    inner.iter().all(|(name, schema)| {
                        path.push(name.clone());
                        let fine = walk(schema, path, found);
                        path.pop();
                        fine
                    })
                }),
                _ => !marked(value),
            };
            if !fine {
                return false;
            }
        }
        true
    }
    let mut found = Vec::new();
    walk(schema, &mut Vec::new(), &mut found).then_some(found)
}

/// Değeri başlığa sığacak biçime çevirir.
fn head_text(text: &str) -> String {
    use base64::prelude::{Engine, BASE64_STANDARD};
    let plain = text.chars().all(|one| matches!(one, ' '..='~'))
        && text.trim() == text
        && !(text.starts_with("=?base64?") && text.ends_with("?="));
    if plain {
        text.to_owned()
    } else {
        format!("=?base64?{}?=", BASE64_STANDARD.encode(text))
    }
}

fn read_tool(value: &Value) -> Option<Tool> {
    let name = value["name"]
        .as_str()
        .filter(|name| !name.is_empty() && name.len() <= 256)?;
    let schema = &value["inputSchema"];
    let input = if schema.is_object() {
        schema.clone()
    } else {
        json!({ "type": "object" })
    };
    if input.to_string().len() > MOST_SCHEMA {
        return None;
    }
    let notes = &value["annotations"];
    let title = value["title"].as_str().or(notes["title"].as_str());
    let cut = |text: &str, most| text.chars().take(most).collect::<String>();
    Some(Tool {
        name: name.to_owned(),
        title: cut(title.unwrap_or_default(), 200),
        description: cut(value["description"].as_str().unwrap_or_default(), 4000),
        reading: notes["readOnlyHint"] == json!(true),
        heads: heads(&input)?,
        input,
    })
}

fn next_id() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Relaxed)
}

/// Yanıtın içinden sonucu ya da sunucunun hatasını çıkarır.
fn outcome(mut message: Value) -> Result<Value> {
    let error = &message["error"];
    if error.is_object() {
        return Err(Trouble {
            code: error["code"].as_i64().unwrap_or_default(),
            data: error["data"].clone(),
            ..Trouble::new("said", error["message"].as_str().unwrap_or_default())
        });
    }
    let result = message["result"].take();
    if result["resultType"] == json!("input_required") {
        return Err(Trouble::bare("input"));
    }
    Ok(result)
}

/// Sunucunun bizden istediği iş. Yalnız yoklamaya olumlu yanıt verilir.
fn reply(message: &Value) -> Option<Value> {
    let id = message.get("id").filter(|id| !id.is_null())?;
    let method = message["method"].as_str()?;
    Some(if method == "ping" {
        json!({ "jsonrpc": "2.0", "id": id, "result": {} })
    } else {
        json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } })
    })
}

const CHANGED: &str = "notifications/tools/list_changed";

/// Yanıtı beklerken durdurulmayı ve süreyi de gözler.
fn wait<T>(from: &mpsc::Receiver<T>, patience: Duration, stop: &AtomicBool) -> Result<T> {
    let end = Instant::now() + patience;
    loop {
        match from.recv_timeout(Duration::from_millis(50)) {
            Ok(value) => return Ok(value),
            Err(RecvTimeoutError::Disconnected) => return Err(Trouble::bare("gone")),
            Err(RecvTimeoutError::Timeout) if stop.load(SeqCst) => {
                return Err(Trouble::bare("stopped"))
            }
            Err(RecvTimeoutError::Timeout) if Instant::now() >= end => {
                return Err(Trouble::bare("slow"))
            }
            Err(RecvTimeoutError::Timeout) => {}
        }
    }
}

// ---- Açık bağlantı ----

enum Way {
    Pipe(Pipe),
    Web(Arc<Web>),
}

/// Sunucuyla anlaşılmış, araçları bilinen bağlantı.
struct Link {
    server: Server,
    way: Way,
    vault: Arc<Vault>,
    version: Mutex<String>,
    tools: Mutex<(Vec<Tool>, Instant)>,
}

/// Başka yol denemenin anlamsız olduğu hatalar.
const FINAL: [&str; 9] = [
    "stopped", "signIn", "scope", "denied", "refused", "big", "busy", "chain", "input",
];

impl Link {
    fn open(server: &Server, vault: Vault, program: &Path, stop: &AtomicBool) -> Result<Self> {
        let vault = Arc::new(vault);
        let way = |vault: &Arc<Vault>| -> Result<Way> {
            Ok(match server.kind {
                Kind::Command => {
                    let env = hold(&vault.secret).env.clone();
                    Way::Pipe(Pipe::start(program, server, &env)?)
                }
                Kind::Address => Way::Web(Arc::new(Web::new(&server.url, vault.clone()))),
            })
        };
        let mut link = Self {
            server: server.clone(),
            way: way(&vault)?,
            vault,
            version: Mutex::default(),
            tools: Mutex::new((Vec::new(), Instant::now())),
        };
        let mut modern = link.discover(stop)?;
        // Bazı eski sunucular tanımadığı ilk istekte kapanır.
        if !modern && !link.alive() {
            link.way = way(&link.vault)?;
        }
        if !modern {
            if let Err(error) = link.initialize(stop) {
                // Yavaş açılan yeni sunucu ilk soruyu kaçırmış olabilir.
                let late = matches!(link.way, Way::Pipe(_)) && error.kind == "said";
                modern = late && link.discover(stop)?;
                if !modern {
                    return Err(error);
                }
            }
        }
        link.list(stop)?;
        Ok(link)
    }

    fn alive(&self) -> bool {
        match &self.way {
            Way::Pipe(pipe) => pipe.alive(),
            Way::Web(_) => true,
        }
    }

    /// Yeni sürümü konuşuyor mu? Eskiyse `false`.
    fn discover(&self, stop: &AtomicBool) -> Result<bool> {
        let patience = if matches!(self.way, Way::Pipe(_)) {
            PROBE
        } else {
            PROBE * 3
        };
        let known = match self.ask(
            Some(MODERN),
            "server/discover",
            json!({}),
            Vec::new(),
            patience,
            stop,
        ) {
            Ok(about) => about["supportedVersions"].clone(),
            Err(error) if error.code == -32022 => error.data["supported"].clone(),
            Err(error) if matches!(error.code, -32021 | -32020) => return Err(error),
            Err(error) if FINAL.contains(&error.kind) => return Err(error),
            Err(_) => return Ok(false),
        };
        let speaks = |version: &str| {
            known
                .as_array()
                .is_some_and(|all| all.iter().any(|one| one == version))
        };
        if speaks(MODERN) {
            *hold(&self.version) = MODERN.into();
            return Ok(true);
        }
        if known.is_array() && !LEGACY.iter().any(|version| speaks(version)) {
            return Err(Trouble::bare("version"));
        }
        Ok(false)
    }

    fn initialize(&self, stop: &AtomicBool) -> Result<()> {
        let patience = if matches!(self.way, Way::Pipe(_)) {
            FIRST_COMMAND
        } else {
            FIRST_ADDRESS
        };
        let params =
            json!({ "protocolVersion": LEGACY[0], "capabilities": {}, "clientInfo": about() });
        let said = self.ask(None, "initialize", params, Vec::new(), patience, stop)?;
        let version = said["protocolVersion"].as_str().unwrap_or_default();
        if !LEGACY.contains(&version) {
            return Err(Trouble::new("version", version));
        }
        version.clone_into(&mut hold(&self.version));
        let ready = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" });
        match &self.way {
            Way::Pipe(pipe) => pipe.tell(&ready),
            Way::Web(web) => web.tell(&ready, Some(version), FIRST_ADDRESS)?,
        }
        Ok(())
    }

    fn ask(
        &self,
        version: Option<&str>,
        method: &str,
        mut params: Value,
        mut heads: Vec<(String, String)>,
        patience: Duration,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let id = next_id();
        if version == Some(MODERN) {
            params["_meta"] = json!({
                "io.modelcontextprotocol/protocolVersion": MODERN,
                "io.modelcontextprotocol/clientInfo": about(),
                "io.modelcontextprotocol/clientCapabilities": {},
            });
            heads.push(("mcp-method".into(), method.into()));
        }
        let message = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        match &self.way {
            Way::Pipe(pipe) => pipe.ask(id, &message, patience, stop).and_then(outcome),
            Way::Web(web) => {
                let version = version.map(str::to_owned);
                web.ask(
                    &web::Post {
                        id,
                        message,
                        version,
                        heads,
                    },
                    patience,
                    stop,
                )
            }
        }
    }

    /// Anlaşılmış sürümle sorar. Sunucu oturumu unuttuysa bir kez yenisi açılır.
    fn speak(
        &self,
        method: &str,
        params: &Value,
        heads: &[(String, String)],
        patience: Duration,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let go = || {
            let version = hold(&self.version).clone();
            let heads = if version == MODERN {
                heads.to_vec()
            } else {
                Vec::new()
            };
            self.ask(
                Some(&version),
                method,
                params.clone(),
                heads,
                patience,
                stop,
            )
        };
        let lost = |error: &Trouble| {
            error.status == 404 && matches!(&self.way, Way::Web(web) if web.forget_session())
        };
        match go() {
            Err(error) if lost(&error) => {
                self.initialize(stop)?;
                go()
            }
            result => result,
        }
    }

    fn list(&self, stop: &AtomicBool) -> Result<()> {
        let end = Instant::now() + LISTING;
        let mut tools: Vec<Tool> = Vec::new();
        let mut names = HashSet::new();
        let mut cursors = HashSet::new();
        let mut params = json!({});
        for _ in 0..MOST_PAGES {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(Trouble::bare("slow"));
            }
            let mut page = match self.speak("tools/list", &params, &[], left, stop) {
                // Aracı olmayan sunucu bu soruyu tanımaz.
                Err(error) if error.code == -32601 => break,
                page => page?,
            };
            hide_all(&mut page, &self.vault.words());
            let found = page["tools"]
                .as_array()
                .ok_or_else(|| Trouble::bare("broken"))?;
            for tool in found.iter().filter_map(read_tool) {
                if tools.len() < MOST_TOOLS && names.insert(tool.name.clone()) {
                    tools.push(tool);
                }
            }
            match page["nextCursor"].as_str() {
                // Aynı yeri gösteren sunucu bizi döndürüp durmasın.
                Some(next) if tools.len() < MOST_TOOLS && cursors.insert(next.to_owned()) => {
                    params = json!({ "cursor": next })
                }
                _ => break,
            }
        }
        *hold(&self.tools) = (tools, Instant::now());
        Ok(())
    }

    fn is_stale(&self) -> bool {
        let changed = match &self.way {
            Way::Pipe(pipe) => pipe.changed(),
            Way::Web(web) => web.changed(),
        };
        changed || hold(&self.tools).1.elapsed() > FRESH
    }

    fn call(&self, name: &str, args: &Value, stop: &AtomicBool) -> Result<Value> {
        let found = hold(&self.tools)
            .0
            .iter()
            .find(|tool| tool.name == name)
            .cloned();
        let tool = found.ok_or_else(|| Trouble::bare("noTool"))?;
        let mut heads = vec![("mcp-name".to_owned(), head_text(name))];
        for (head, path) in &tool.heads {
            let value = path.iter().try_fold(args, |value, key| value.get(key));
            let text = match value {
                Some(Value::String(text)) => text.clone(),
                Some(value @ (Value::Bool(_) | Value::Number(_))) => value.to_string(),
                _ => continue,
            };
            heads.push((format!("mcp-param-{head}"), head_text(&text)));
        }
        let params = json!({ "name": name, "arguments": args });
        let mut result = self.speak("tools/call", &params, &heads, CALLING, stop)?;
        hide_all(&mut result, &self.vault.words());
        Ok(result)
    }
}

fn about() -> Value {
    json!({ "name": "mindfern", "title": "Mindfern", "version": env!("CARGO_PKG_VERSION") })
}

// ---- Bütün eklentiler ----

type Slot = Arc<Mutex<Option<Arc<Link>>>>;

pub struct Plugs {
    safe: Arc<dyn Safe>,
    /// Komutların başında bekleyen ara süreç.
    program: PathBuf,
    slots: Mutex<HashMap<String, Slot>>,
    /// Süren işler: sunucusu ve durdurma işareti.
    stops: Mutex<HashMap<String, (String, Arc<AtomicBool>)>>,
    /// Sunucunun en son istediği yetkiler.
    wanted: Mutex<HashMap<String, String>>,
}

impl Default for Plugs {
    fn default() -> Self {
        Self::new(Arc::new(Chain), std::env::current_exe().unwrap_or_default())
    }
}

/// Bir sunucunun neyi hazır?
#[derive(Debug, Serialize, PartialEq)]
pub struct Has {
    pub key: bool,
    pub signed: bool,
    /// Komut bu bilgisayarda onaylandı mı? Adreslerde hep `true`.
    pub allowed: bool,
}

impl Plugs {
    pub fn new(safe: Arc<dyn Safe>, program: PathBuf) -> Self {
        Self {
            safe,
            program,
            slots: Mutex::default(),
            stops: Mutex::default(),
            wanted: Mutex::default(),
        }
    }

    /// Uygulama kapanırken; ara süreçler giriş kapanınca komutları kendileri kapatır.
    pub fn finish(&self) {
        for (_, stop) in hold(&self.stops).values() {
            stop.store(true, SeqCst);
        }
        for slot in hold(&self.slots).values() {
            if let Ok(mut link) = slot.try_lock() {
                link.take();
            }
        }
    }

    /// İşi durdurulabilir yapar. Hatalardaki sırlar burada ayıklanır.
    fn work<T>(
        &self,
        job: &str,
        server: &Server,
        run: impl FnOnce(&AtomicBool) -> Result<T>,
    ) -> Result<T> {
        let stop = Arc::new(AtomicBool::new(false));
        hold(&self.stops).insert(job.to_owned(), (server.id.clone(), stop.clone()));
        let result = run(&stop);
        hold(&self.stops).remove(job);
        result.map_err(|error| {
            let words = Vault::open(&self.safe, server)
                .ok()
                .flatten()
                .map(|vault| vault.words());
            let message = hide(&error.message, &words.unwrap_or_default());
            Trouble { message, ..error }
        })
    }

    fn link(&self, server: &Server, stop: &AtomicBool) -> Result<Arc<Link>> {
        let slot = hold(&self.slots)
            .entry(server.id.clone())
            .or_default()
            .clone();
        let mut open = hold(&slot);
        if let Some(link) = &*open {
            if link.server == *server && link.alive() {
                return Ok(link.clone());
            }
        }
        *open = None;
        if stop.load(SeqCst) {
            return Err(Trouble::bare("stopped"));
        }
        let vault = match (Vault::open(&self.safe, server)?, server.kind) {
            (Some(vault), _) => vault,
            // Yedekten ya da başka bilgisayardan gelen komut, kullanıcı onaylamadan çalışmaz.
            (None, Kind::Command) => return Err(Trouble::bare("unapproved")),
            (None, Kind::Address) => Vault {
                safe: self.safe.clone(),
                place: server.place()?,
                secret: Mutex::default(),
            },
        };
        let link = Arc::new(Link::open(server, vault, &self.program, stop)?);
        *open = Some(link.clone());
        Ok(link)
    }

    /// Bağlanır ve araçları söyler. Açık bağlantı yeniden kullanılır.
    pub fn connect(&self, server: &Server) -> Result<Vec<Tool>> {
        self.work(&format!("open:{}", server.id), server, |stop| {
            let link = self.link(server, stop)?;
            if link.is_stale() {
                link.list(stop)?;
            }
            let tools = hold(&link.tools).0.clone();
            Ok(tools)
        })
    }

    pub fn call(&self, server: &Server, job: &str, name: &str, args: &Value) -> Result<Value> {
        self.work(job, server, |stop| {
            let link = self.link(server, stop)?;
            let result = link.call(name, args, stop);
            if let (Err(error), Way::Web(web)) = (&result, &link.way) {
                if error.kind == "scope" {
                    let scope = web.challenge().and_then(|text| oauth::part(&text, "scope"));
                    hold(&self.wanted).insert(server.id.clone(), scope.unwrap_or_default());
                }
            }
            result
        })
    }

    pub fn stop(&self, job: &str) {
        if let Some((_, stop)) = hold(&self.stops).get(job) {
            stop.store(true, SeqCst);
        }
    }

    /// Bağlantıyı ve üzerindeki işleri kapatır.
    pub fn close(&self, id: &str) {
        for (owner, stop) in hold(&self.stops).values() {
            if owner == id {
                stop.store(true, SeqCst);
            }
        }
        let slot = hold(&self.slots).remove(id);
        if let Some(slot) = slot {
            hold(&slot).take();
        }
    }

    fn change(&self, server: &Server, change: impl FnOnce(&mut Secret)) -> Result<()> {
        self.close(&server.id);
        let vault = Vault::open(&self.safe, server)?;
        let place = server.place()?;
        let mut secret = vault
            .map(|vault| hold(&vault.secret).clone())
            .unwrap_or_default();
        change(&mut secret);
        let vault = Vault {
            safe: self.safe.clone(),
            place,
            secret: Mutex::default(),
        };
        vault.save(&secret)
    }

    /// Kullanıcının onayladığı komut ve gizli değerleri.
    pub fn allow(&self, server: &Server, env: BTreeMap<String, String>) -> Result<()> {
        let named = |name: &String| {
            let mut chars = name.chars();
            chars
                .next()
                .is_some_and(|one| one.is_ascii_alphabetic() || one == '_')
                && chars.all(|one| one.is_ascii_alphanumeric() || one == '_')
        };
        let whole = |text: &String| !text.contains('\0');
        if server.kind != Kind::Command
            || !env.keys().all(named)
            || !env.values().chain(&server.args).all(whole)
        {
            return Err(Trouble::bare("env"));
        }
        self.change(server, |secret| secret.env = env)
    }

    /// Kullanıcının yazdığı anahtar; boşsa silinir.
    pub fn set_key(&self, server: &Server, key: &str) -> Result<()> {
        let key = key.trim();
        if server.kind != Kind::Address || !key.chars().all(|one| one.is_ascii_graphic()) {
            return Err(Trouble::bare("key"));
        }
        self.change(server, |secret| {
            secret.key = (!key.is_empty()).then(|| key.to_owned())
        })
    }

    pub fn has(&self, server: &Server) -> Result<Has> {
        let vault = Vault::open(&self.safe, server)?;
        let allowed = vault.is_some() || server.kind == Kind::Address;
        let secret = vault
            .map(|vault| hold(&vault.secret).clone())
            .unwrap_or_default();
        Ok(Has {
            key: secret.key.is_some(),
            signed: secret.grant.is_some(),
            allowed,
        })
    }

    pub fn sign_in(
        &self,
        server: &Server,
        words: &Words,
        open: &dyn Fn(&str) -> bool,
    ) -> Result<()> {
        if server.kind != Kind::Address {
            return Err(Trouble::bare("noSignIn"));
        }
        let place = server.place()?;
        self.close(&server.id);
        self.work(&format!("sign:{}", server.id), server, |stop| {
            // Anahtarsız sorulur ki sunucu nereden giriş yapılacağını söylesin.
            let blank = Vault {
                safe: self.safe.clone(),
                place,
                secret: Mutex::default(),
            };
            let blank = Link {
                server: server.clone(),
                way: Way::Web(Arc::new(Web::new(&server.url, Arc::new(blank)))),
                vault: Arc::new(Vault {
                    safe: self.safe.clone(),
                    place: String::new(),
                    secret: Mutex::default(),
                }),
                version: Mutex::default(),
                tools: Mutex::new((Vec::new(), Instant::now())),
            };
            match blank.discover(stop) {
                Err(error) if matches!(error.kind, "stopped" | "refused") => return Err(error),
                Ok(false) => match blank.initialize(stop) {
                    Err(error) if error.kind == "stopped" => return Err(error),
                    _ => {}
                },
                _ => {}
            }
            let Way::Web(web) = &blank.way else {
                return Err(Trouble::bare("other"));
            };
            let old = Vault::open(&self.safe, server)?;
            let old = old.and_then(|vault| hold(&vault.secret).grant.clone()?.scope);
            let wanted = hold(&self.wanted).get(&server.id).cloned();
            let before = wanted.map(|wanted| format!("{wanted} {}", old.unwrap_or_default()));
            let grant = oauth::sign_in(
                &server.url,
                web.challenge().as_deref(),
                before.as_deref(),
                words,
                open,
                stop,
            )?;
            self.change(server, |secret| secret.grant = Some(grant))?;
            hold(&self.wanted).remove(&server.id);
            Ok(())
        })
    }

    pub fn sign_out(&self, server: &Server) -> Result<()> {
        let mut old = None;
        self.change(server, |secret| old = secret.grant.take())?;
        if let Some(grant) = old {
            oauth::revoke(grant);
        }
        Ok(())
    }

    /// Sunucu kaldırılınca bütün sırları silinir.
    pub fn forget(&self, server: &Server) -> Result<()> {
        self.close(&server.id);
        hold(&self.wanted).remove(&server.id);
        let old =
            Vault::open(&self.safe, server)?.and_then(|vault| hold(&vault.secret).grant.clone());
        self.safe
            .remove(&server.place()?)
            .map_err(|error| Trouble::new("chain", error))?;
        if let Some(grant) = old {
            oauth::revoke(grant);
        }
        Ok(())
    }
}

// ---- Arayüzün çağırdığı işler ----

async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Plugs) -> Result<T> + Send + 'static,
) -> Result<T> {
    spawn_blocking(move || work(&app.state::<Plugs>()))
        .await
        .map_err(|_| Trouble::bare("other"))?
}

#[tauri::command]
pub async fn plug_connect(app: AppHandle, server: Server) -> Result<Vec<Tool>> {
    run(app, move |plugs| plugs.connect(&server)).await
}

#[tauri::command]
pub async fn plug_call(
    app: AppHandle,
    server: Server,
    job: String,
    name: String,
    args: Map<String, Value>,
) -> Result<Value> {
    run(app, move |plugs| {
        plugs.call(&server, &job, &name, &Value::Object(args))
    })
    .await
}

#[tauri::command]
pub fn plug_stop(plugs: State<Plugs>, job: String) {
    plugs.stop(&job);
}

#[tauri::command]
pub async fn plug_close(app: AppHandle, id: String) -> Result<()> {
    run(app, move |plugs| {
        plugs.close(&id);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn plug_allow(
    app: AppHandle,
    server: Server,
    env: BTreeMap<String, String>,
) -> Result<()> {
    run(app, move |plugs| plugs.allow(&server, env)).await
}

#[tauri::command]
pub async fn plug_key(app: AppHandle, server: Server, key: String) -> Result<()> {
    run(app, move |plugs| plugs.set_key(&server, &key)).await
}

#[tauri::command]
pub async fn plug_has(app: AppHandle, server: Server) -> Result<Has> {
    run(app, move |plugs| plugs.has(&server)).await
}

/// Tarayıcıyı açar; yalnız kullanıcı "Giriş yap"a basınca çağrılır.
#[tauri::command]
pub async fn plug_sign_in(app: AppHandle, server: Server, words: Words) -> Result<()> {
    run(app, move |plugs| {
        plugs.sign_in(&server, &words, &|url| {
            tauri_plugin_opener::open_url(url, None::<&str>).is_ok()
        })
    })
    .await
}

#[tauri::command]
pub async fn plug_sign_out(app: AppHandle, server: Server) -> Result<()> {
    run(app, move |plugs| plugs.sign_out(&server)).await
}

#[tauri::command]
pub async fn plug_forget(app: AppHandle, server: Server) -> Result<()> {
    run(app, move |plugs| plugs.forget(&server)).await
}
