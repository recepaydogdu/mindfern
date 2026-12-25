//! Claude gibi uygulamaların notlara ulaştığı yerel kapı (MCP).
//!
//! Bağlanan uygulama Mindfern'i `--mcp` ile başlatır ve onunla standart giriş çıkıştan konuşur.
//! Bu küçük süreç notlara dokunmaz; isteği yalnız aynı kullanıcıya açık bir soketten, açık olan
//! Mindfern'e iletir. Ağ kapısı açılmaz.

use crate::store::{ErrorKind, Result, StoreError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

const IDENTIFIER: &str = "app.mindfern.desktop";
/// Arayüzün yazdığı araç listesi ve izinler; Mindfern kapalıyken de okunur.
const LIST: &str = "access.json";
/// Yeniden eskiye. Karşı taraf bilmediğimiz bir sürüm isterse ilki söylenir.
const VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// Bir istekte resim de gelebilir.
const MOST_BYTES: u64 = 48 * 1024 * 1024;
/// Arayüz bekleyen onayı 45 saniyede söyler; uzun işlere de pay bırakılır.
const PATIENCE: Duration = Duration::from_secs(180);
/// Kapalı uygulamanın açılması için beklenen süre.
const WAKING: Duration = Duration::from_secs(25);

/// Bağlanan uygulamanın isteği.
#[derive(Serialize, Deserialize, Clone)]
pub struct Call {
    #[serde(default)]
    id: u64,
    /// Bağlantıyı kurarken yazdığımız kimlik (`claude-code` gibi).
    app: String,
    /// Uygulamanın kendi söylediği ad.
    client: String,
    name: String,
    args: Value,
}

fn failed(text: &str) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": true })
}

/// Soketin yeri klasöre göre değişir; deneme klasörüyle açılan Mindfern asıl notlara karışmaz.
/// Notların klasöründe durmaz, çünkü soket adresleri 104 harfi geçemez.
fn socket_path(base: &Path) -> PathBuf {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(base.to_string_lossy().as_bytes());
    let name: String = hash[..8].iter().map(|byte| format!("{byte:02x}")).collect();
    system::private_dir().join(format!("mindfern-{name}.sock"))
}

// ---- Uygulama tarafı ----

/// Arayüzün henüz almadığı istekler ve yanıt bekleyen bağlantılar.
#[derive(Default)]
pub struct Calls {
    queue: Mutex<Vec<Call>>,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
}

fn lock<T>(value: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Bekleyen istekleri verir ve listeden çıkarır.
#[tauri::command]
pub fn mcp_calls(calls: State<Calls>) -> Vec<Call> {
    std::mem::take(&mut lock(&calls.queue))
}

#[tauri::command]
pub fn mcp_answer(calls: State<Calls>, id: u64, answer: Value) {
    if let Some(send) = lock(&calls.waiting).remove(&id) {
        let _ = send.send(answer);
    }
}

/// Araç listesini ve izinleri, bağlanan süreçlerin okuyacağı yere yazar.
#[tauri::command]
pub async fn mcp_publish(app: AppHandle, list: Value) -> Result<()> {
    crate::place::run(app, move |_, data| {
        let text = list.to_string();
        let path = data.base.join(LIST);
        if std::fs::read_to_string(&path).is_ok_and(|old| old == text) {
            return Ok(());
        }
        let fresh = path.with_extension("tmp");
        std::fs::write(&fresh, text).map_err(crate::place::other)?;
        std::fs::rename(&fresh, &path).map_err(crate::place::other)
    })
    .await
}

/// Bağlantı ayarına yazılacak program: bu uygulamanın kendisi.
pub fn program() -> Result<String> {
    let path = std::env::current_exe().map_err(crate::place::other)?;
    path.into_os_string().into_string().map_err(|_| StoreError {
        kind: ErrorKind::Other,
        message: "uygulamanın yeri okunamadı".into(),
    })
}

pub fn listen(app: &AppHandle, base: &Path) {
    let app = app.clone();
    let listening = system::listen(&socket_path(base), move |stream| {
        let app = app.clone();
        std::thread::spawn(move || serve_one(&app, stream));
    });
    if let Err(error) = listening {
        eprintln!("Bağlantı kapısı açılamadı: {error}");
    }
}

fn serve_one(app: &AppHandle, mut stream: system::Stream) {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let mut line = String::new();
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    if BufReader::new((&stream).take(MOST_BYTES))
        .read_line(&mut line)
        .is_err()
    {
        return;
    }
    // Boş bağlantı yalnız "orada mısın" diye sorar.
    let Ok(mut call) = serde_json::from_str::<Call>(&line) else {
        return;
    };
    call.id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let id = call.id;
    let (send, receive) = mpsc::channel();
    let calls = app.state::<Calls>();
    lock(&calls.waiting).insert(id, send);
    lock(&calls.queue).push(call);
    let _ = app.emit_to("main", "mcp-call", ());
    let answer = receive.recv_timeout(PATIENCE).unwrap_or_else(|_| {
        lock(&calls.queue).retain(|call| call.id != id);
        failed("Mindfern did not answer in time. It may still be opening; try again.")
    });
    lock(&calls.waiting).remove(&id);
    let _ = writeln!(stream, "{answer}");
}

// ---- Bağlanan uygulamanın başlattığı süreç ----

struct Session {
    base: PathBuf,
    app: String,
    client: Mutex<String>,
}

/// Standart giriş kapanana kadar istekleri yanıtlar.
pub fn serve() {
    let mut args = std::env::args().skip_while(|arg| arg != "--for").skip(1);
    let app = args.next().unwrap_or_else(|| "other".into());
    let Some(base) = base() else {
        eprintln!("Mindfern klasörü bulunamadı");
        return;
    };
    let session = Arc::new(Session {
        base,
        app,
        client: Mutex::default(),
    });
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let say = {
        let out = out.clone();
        move |message: Value| {
            let mut out = lock(&out);
            let _ = writeln!(out, "{message}");
            let _ = out.flush();
        }
    };
    let mut watching = false;
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            say(problem(&Value::Null, -32700, "Parse error"));
            continue;
        };
        let (session, say) = (session.clone(), say.clone());
        match message["method"].as_str() {
            // İzin değişince araç listesi de değişir; karşı taraf yeniden sorsun.
            Some("notifications/initialized") if !watching => {
                watching = true;
                std::thread::spawn(move || watch(&session, &say));
            }
            // Uzun süren ya da onay bekleyen iş, öbür istekleri tutmasın.
            Some("tools/call") => {
                std::thread::spawn(move || {
                    if let Some(answer) = answer(&session, &message) {
                        say(answer);
                    }
                });
            }
            _ => {
                if let Some(answer) = answer(&session, &message) {
                    say(answer);
                }
            }
        }
    }
}

fn watch(session: &Session, say: &impl Fn(Value)) {
    let mut known = tools(session, &list(&session.base));
    loop {
        std::thread::sleep(Duration::from_secs(3));
        let now = tools(session, &list(&session.base));
        if now != known {
            known = now;
            say(json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" }));
        }
    }
}

fn problem(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn answer(session: &Session, message: &Value) -> Option<Value> {
    // Kimliği olmayan ileti bildirimdir, yanıt beklemez.
    let id = message.get("id")?;
    let method = message["method"].as_str()?;
    let params = &message["params"];
    let result = match method {
        "initialize" => {
            let about = &params["clientInfo"];
            let name = about["title"].as_str().or(about["name"].as_str());
            *lock(&session.client) = name.unwrap_or_default().chars().take(80).collect();
            let wanted = params["protocolVersion"].as_str().unwrap_or_default();
            let version = VERSIONS
                .iter()
                .find(|known| **known == wanted)
                .unwrap_or(&VERSIONS[0]);
            json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": true } },
                "serverInfo": { "name": "mindfern", "title": "Mindfern", "version": env!("CARGO_PKG_VERSION") },
                "instructions": list(&session.base)["instructions"].as_str().unwrap_or_default(),
            })
        }
        "ping" => json!({}),
        "tools/list" => {
            let mut known = list(&session.base);
            // Mindfern hiç açılmadıysa liste de yoktur.
            if known.is_null() && wake(&session.base).is_ok() {
                known = list(&session.base);
            }
            json!({ "tools": tools(session, &known) })
        }
        "tools/call" => call(session, params),
        _ => return Some(problem(id, -32601, "Method not found")),
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

fn list(base: &Path) -> Value {
    std::fs::read_to_string(base.join(LIST))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Bu uygulamaya açık olan araçlar. İzin, uygulamanın kendi ayarında yoksa genel ayardan okunur.
fn tools(session: &Session, list: &Value) -> Vec<Value> {
    if list["on"] != json!(true) {
        return vec![];
    }
    let own = &list["apps"][&session.app];
    let open = |group: &str| {
        let level = own[group].as_str().or(list["all"][group].as_str());
        matches!(level, Some("always" | "ask"))
    };
    let all = list["tools"].as_array().map(Vec::as_slice);
    all.unwrap_or_default()
        .iter()
        .filter(|tool| tool["group"].as_str().is_some_and(open))
        .map(|tool| {
            let mut tool = tool.clone();
            if let Some(fields) = tool.as_object_mut() {
                fields.remove("group");
            }
            tool
        })
        .collect()
}

fn call(session: &Session, params: &Value) -> Value {
    let known = list(&session.base);
    if known["on"] == json!(false) {
        return failed("The workspace that is open in Mindfern right now does not allow connected apps, so you cannot see anything in it. Tell the user plainly: either open a workspace that allows access, or allow it for this one in Mindfern under Settings > Connected apps. You can only ever see the workspace that is open.");
    }
    let request = Call {
        id: 0,
        app: session.app.clone(),
        client: lock(&session.client).clone(),
        name: params["name"].as_str().unwrap_or_default().into(),
        args: params.get("arguments").cloned().unwrap_or(json!({})),
    };
    let stream = match system::connect(&socket_path(&session.base)) {
        Ok(stream) => Ok(stream),
        Err(_) => wake(&session.base),
    };
    let Ok(mut stream) = stream else {
        return failed("Mindfern is not open and could not be started. Ask the user to open Mindfern and try again.");
    };
    let sent = serde_json::to_string(&request)
        .map_err(std::io::Error::from)
        .and_then(|text| writeln!(stream, "{text}"));
    let mut line = String::new();
    let _ = stream.set_read_timeout(Some(PATIENCE + Duration::from_secs(5)));
    let read = sent.and_then(|()| BufReader::new(stream).read_line(&mut line));
    match read.ok().and_then(|_| serde_json::from_str(&line).ok()) {
        Some(answer) => answer,
        None => failed("Mindfern closed before answering. Try again."),
    }
}

/// Mindfern'i öne getirmeden açar ve hazır olmasını bekler.
fn wake(base: &Path) -> std::io::Result<system::Stream> {
    system::launch()?;
    let started = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(200));
        // Kapı, arayüz araç listesini yazınca kullanılabilir.
        match system::connect(&socket_path(base)) {
            Ok(stream) if base.join(LIST).exists() => return Ok(stream),
            Err(error) if started.elapsed() > WAKING => return Err(error),
            _ if started.elapsed() > WAKING => {
                return Err(std::io::ErrorKind::TimedOut.into());
            }
            _ => {}
        }
    }
}

/// Uygulamanın asıl klasörü; `app_data_dir` ile aynı yer.
fn base() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("MINDFERN_DATA").filter(|_| cfg!(debug_assertions)) {
        return Some(dir.into());
    }
    system::data_dir().map(|dir| dir.join(IDENTIFIER))
}

#[cfg(target_os = "macos")]
mod system {
    use std::io::{Error, Result};
    use std::os::fd::AsRawFd;
    use std::os::unix::{ffi::OsStrExt, fs::PermissionsExt, net::UnixListener};
    use std::path::{Path, PathBuf};
    use std::process::Command;

    pub use std::os::unix::net::UnixStream as Stream;

    /// macOS'in her kullanıcıya ayırdığı, başkasına kapalı klasör. `TMPDIR` değişmiş olabileceği
    /// için ortamdan okunmaz.
    pub fn private_dir() -> PathBuf {
        let mut name = [0u8; 1024];
        // SAFETY: `confstr` en çok verilen uzunluk kadar yazar.
        let size = unsafe {
            libc::confstr(
                libc::_CS_DARWIN_USER_TEMP_DIR,
                name.as_mut_ptr().cast(),
                name.len(),
            )
        };
        if size == 0 || size > name.len() {
            return std::env::temp_dir();
        }
        std::ffi::OsStr::from_bytes(&name[..size - 1]).into()
    }

    pub fn data_dir() -> Option<PathBuf> {
        Some(PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support"))
    }

    pub fn connect(path: &Path) -> Result<Stream> {
        Stream::connect(path)
    }

    pub fn listen(path: &Path, serve: impl Fn(Stream) + Send + 'static) -> Result<()> {
        // Yanıt veren biri varsa başka bir Mindfern açıktır; kapısı elinden alınmaz.
        if Stream::connect(path).is_ok() {
            return Err(std::io::ErrorKind::AddrInUse.into());
        }
        let _ = std::fs::remove_file(path);
        let listener = UnixListener::bind(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                if same_user(&stream) {
                    serve(stream);
                }
            }
        });
        Ok(())
    }

    fn same_user(stream: &Stream) -> bool {
        let (mut user, mut group) = (0, 0);
        // SAFETY: Açık bir soket ve iki yerel değişken veriliyor.
        unsafe {
            libc::getpeereid(stream.as_raw_fd(), &mut user, &mut group) == 0
                && user == libc::geteuid()
        }
    }

    pub fn launch() -> Result<()> {
        let program = std::env::current_exe()?;
        let bundle = program
            .ancestors()
            .find(|path| path.extension().is_some_and(|end| end == "app"))
            .ok_or_else(|| Error::other("paketlenmemiş uygulama"))?;
        let mut open = Command::new("/usr/bin/open");
        // `-g` öne getirmez, `-j` gizli açar.
        open.args(["-g", "-j"]);
        if let Some(dir) = std::env::var_os("MINDFERN_DATA").filter(|_| cfg!(debug_assertions)) {
            let mut value = std::ffi::OsString::from("MINDFERN_DATA=");
            value.push(dir);
            open.arg("--env").arg(value);
        }
        // Standart çıkış istemciye ayrıldı; `open` oraya yazmasın.
        let done = open
            .arg(bundle)
            .args(["--args", super::QUIET])
            .stdout(std::process::Stdio::null())
            .status()?;
        if done.success() {
            Ok(())
        } else {
            Err(Error::other("uygulama açılamadı"))
        }
    }
}

/// Başka bir uygulamanın isteğiyle, penceresi gösterilmeden açıldı.
pub const QUIET: &str = "--quiet";

#[cfg(not(target_os = "macos"))]
mod system {
    use std::io::{Error, ErrorKind, Result};
    use std::path::{Path, PathBuf};

    pub use std::net::TcpStream as Stream;

    pub fn private_dir() -> PathBuf {
        std::env::temp_dir()
    }
    pub fn data_dir() -> Option<PathBuf> {
        None
    }
    pub fn connect(_: &Path) -> Result<Stream> {
        Err(Error::from(ErrorKind::Unsupported))
    }
    pub fn listen(_: &Path, _: impl Fn(Stream) + Send + 'static) -> Result<()> {
        Err(Error::from(ErrorKind::Unsupported))
    }
    pub fn launch() -> Result<()> {
        Err(Error::from(ErrorKind::Unsupported))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(app: &str) -> Session {
        Session {
            base: std::env::temp_dir().join("mindfern-yok"),
            app: app.into(),
            client: Mutex::default(),
        }
    }
    fn names(tools: &[Value]) -> Vec<&str> {
        tools
            .iter()
            .filter_map(|tool| tool["name"].as_str())
            .collect()
    }

    #[test]
    fn lists_only_allowed_tools() {
        let mut known = json!({
            "on": true,
            "all": { "read": "always", "edit": "off" },
            "apps": { "claude-code": { "edit": "ask" }, "codex": { "read": "off" } },
            "tools": [{ "name": "oku", "group": "read" }, { "name": "yaz", "group": "edit" }, { "name": "sil", "group": "erase" }],
        });
        assert_eq!(names(&tools(&session("cursor"), &known)), ["oku"]);
        assert_eq!(
            names(&tools(&session("claude-code"), &known)),
            ["oku", "yaz"]
        );
        assert!(tools(&session("codex"), &known).is_empty());
        assert!(tools(&session("cursor"), &known)[0].get("group").is_none());
        known["on"] = json!(false);
        assert!(tools(&session("cursor"), &known).is_empty());
        assert!(tools(&session("cursor"), &Value::Null).is_empty());
    }

    #[test]
    fn agrees_on_a_version() {
        let ask = |version: &str| {
            let message = json!({ "id": 1, "method": "initialize", "params": { "protocolVersion": version, "clientInfo": { "name": "deneme" } } });
            let session = session("x");
            let answer = answer(&session, &message).unwrap();
            assert_eq!(*lock(&session.client), "deneme");
            answer["result"]["protocolVersion"]
                .as_str()
                .unwrap()
                .to_owned()
        };
        assert_eq!(ask("2025-06-18"), "2025-06-18");
        assert_eq!(ask("2099-01-01"), VERSIONS[0]);
    }

    #[test]
    fn notifications_get_no_answer() {
        assert!(answer(
            &session("x"),
            &json!({ "method": "notifications/cancelled" })
        )
        .is_none());
        let unknown = answer(
            &session("x"),
            &json!({ "id": "a", "method": "resources/list" }),
        )
        .unwrap();
        assert_eq!(unknown["error"]["code"], -32601);
        assert_eq!(unknown["id"], "a");
    }

    #[test]
    fn socket_address_is_short() {
        let long = "/Users/biri/".to_owned() + &"uzun klasör/".repeat(40);
        assert!(socket_path(Path::new(&long)).as_os_str().len() < 104);
        assert_ne!(socket_path(Path::new("/a")), socket_path(Path::new("/b")));
    }
}
