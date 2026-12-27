//! Asistanın bilgisayar tarafı: yerel modeli indirme ve çalıştırma, yanıtı akarken arayüze
//! iletme. Konuşmanın kendisi ve araçlar arayüzdedir (`src/assistant/`).

use crate::commands::Data;
use crate::fetch::Remote;
use crate::keys;
use crate::place::run;
use crate::speech::folder;
use crate::store::{ErrorKind, StoreError};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Arc, Mutex, PoisonError,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, AppHandle, Emitter, Manager};

/// Seçilebilen yerel model. Hepsi Qwen3.5 ailesindendir (Apache 2.0).
struct Size {
    id: &'static str,
    file: Remote,
    /// Çalışırken kapladığı bellek.
    needs: u64,
}

const GB: u64 = 1_000_000_000;
/// Modelden sonra bilgisayara kalması gereken en az boş bellek.
const SPARE: u64 = 700_000_000;

const SIZES: [Size; 3] = [
    Size {
        id: "small",
        file: Remote {
            address: "https://huggingface.co/unsloth/Qwen3.5-2B-GGUF/resolve/f6d5376be1edb4d416d56da11e5397a961aca8ae/Qwen3.5-2B-Q4_K_M.gguf",
            name: "Qwen3.5-2B-Q4_K_M.gguf",
            size: 1_280_835_840,
            digest: "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
        },
        needs: 2 * GB,
    },
    Size {
        id: "medium",
        file: Remote {
            address: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf",
            name: "Qwen3.5-4B-Q4_K_M.gguf",
            size: 2_740_937_888,
            digest: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
        },
        needs: 4 * GB,
    },
    Size {
        id: "large",
        file: Remote {
            address: "https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf",
            name: "Qwen3.5-9B-Q4_K_M.gguf",
            size: 5_680_522_464,
            digest: "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
        },
        needs: 7_500_000_000,
    },
];

fn size_of(id: &str) -> Result<&'static Size> {
    SIZES
        .iter()
        .find(|size| size.id == id)
        .ok_or_else(|| Trouble::new("noModel", id))
}

/// Arayüzün ne yapılacağını söyleyebilmesi için ayrılmış hatalar.
#[derive(Debug, Clone, Serialize)]
pub struct Trouble {
    pub kind: &'static str,
    message: String,
    /// Hizmet yeniden denemek için kaç saniye beklenmesini istedi?
    #[serde(skip_serializing_if = "Option::is_none")]
    wait: Option<u64>,
}
type Result<T> = std::result::Result<T, Trouble>;

impl Trouble {
    pub fn new(kind: &'static str, message: impl ToString) -> Self {
        Self {
            kind,
            message: message.to_string(),
            wait: None,
        }
    }
}
impl From<StoreError> for Trouble {
    fn from(error: StoreError) -> Self {
        let kind = match error.kind {
            ErrorKind::Full => "full",
            ErrorKind::Corrupt => "broken",
            _ => "other",
        };
        Self::new(kind, error.message)
    }
}
impl From<std::io::Error> for Trouble {
    fn from(error: std::io::Error) -> Self {
        StoreError::from(error).into()
    }
}

#[derive(Default)]
pub struct Assistant {
    loading: Mutex<Option<&'static str>>,
    stop_loading: AtomicBool,
    running: Mutex<Option<Running>>,
    /// Süren yanıtların durdurma işaretleri.
    asked: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

pub struct Running {
    /// Boruyu tutan ara süreç. Mindfern çökse bile boru kapanır ve model de kapanır.
    child: Child,
    size: &'static str,
    port: u16,
    pub key: String,
}
impl Running {
    pub fn is_alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
    pub fn base(&self) -> String {
        format!("http://127.0.0.1:{}/v1", self.port)
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        drop(self.child.stdin.take());
        let _ = self.child.wait();
    }
}

pub fn hold<T>(lock: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Assistant {
    /// Yanıtı süren soruları bırakır.
    pub fn stop_asked(&self) {
        for stop in hold(&self.asked).values() {
            stop.store(true, SeqCst);
        }
    }

    /// Uygulama kapanırken süren işleri ve modeli durdurur.
    pub fn finish(&self) {
        self.stop_loading.store(true, SeqCst);
        self.stop_asked();
        drop(hold(&self.running).take());
    }
}

#[derive(Serialize)]
pub struct Model {
    id: &'static str,
    size: u64,
    ready: bool,
    loading: bool,
    /// Yarım kalmış indirmenin yüzdesi.
    part: u64,
    fits: bool,
    /// Çalışırken kapladığı bellek ve bilgisayarın belleği.
    needs: u64,
    memory: u64,
}

#[tauri::command]
pub async fn assistant_sizes(app: AppHandle) -> Result<Vec<Model>> {
    run(app, |app, data| {
        let loading = *hold(&app.state::<Assistant>().loading);
        let memory = total_memory();
        Ok(SIZES
            .iter()
            .map(|size| Model {
                id: size.id,
                size: size.file.size,
                ready: size.file.is_ready(&folder(data)),
                loading: loading == Some(size.id),
                part: size.file.part(&folder(data)) * 100 / size.file.size,
                // Bilgisayarın yarısından çoğunu tek başına kaplayan model her şeyi yavaşlatır.
                fits: size.needs * 2 <= memory,
                needs: size.needs,
                memory,
            })
            .collect())
    })
    .await
    .map_err(Trouble::from)
}

/// Modeli indirir; yarım kalan sürer. Durdurulduysa `false` döner.
#[tauri::command]
pub async fn assistant_load(app: AppHandle, size: String) -> Result<bool> {
    let size = size_of(&size)?;
    run(app, move |app, data| {
        let state = app.state::<Assistant>();
        {
            let mut loading = hold(&state.loading);
            if loading.is_some() {
                return Err(StoreError::invalid("başka bir model iniyor"));
            }
            *loading = Some(size.id);
            state.stop_loading.store(false, SeqCst);
        }
        let mut shown = 101;
        let result = size
            .file
            .load(&folder(data), &state.stop_loading, &mut |done| {
                let percent = done * 100 / size.file.size;
                if percent != shown {
                    shown = percent;
                    let _ = app.emit_to("main", "assistant-load", percent);
                }
            });
        *hold(&state.loading) = None;
        result
    })
    .await
    .map_err(Trouble::from)
}

#[tauri::command]
pub fn assistant_load_stop(state: tauri::State<Assistant>) {
    state.stop_loading.store(true, SeqCst);
}

#[tauri::command]
pub async fn assistant_remove(app: AppHandle, size: String) -> Result<()> {
    let size = size_of(&size)?;
    run(app, move |app, data| {
        let state = app.state::<Assistant>();
        if *hold(&state.loading) == Some(size.id) {
            return Err(StoreError::invalid("model iniyor"));
        }
        let mut running = hold(&state.running);
        if running.as_ref().is_some_and(|one| one.size == size.id) {
            *running = None;
        }
        size.file.remove(&folder(data))
    })
    .await
    .map_err(Trouble::from)
}

#[cfg(target_os = "macos")]
#[allow(deprecated)]
fn memory() -> (u64, u64) {
    let mut total = 0_u64;
    let mut length = std::mem::size_of::<u64>();
    // SAFETY: adlar sabittir, tamponlar istenen boydadır.
    unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            std::ptr::from_mut(&mut total).cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        );
        let mut about: libc::vm_statistics64 = std::mem::zeroed();
        let mut count = libc::HOST_VM_INFO64_COUNT;
        let read = libc::host_statistics64(
            libc::mach_host_self(),
            libc::HOST_VM_INFO64,
            std::ptr::from_mut(&mut about).cast(),
            &mut count,
        );
        if read != 0 {
            return (total, total);
        }
        // Dosya önbelleği ve bir süredir kullanılmayan sayfalar istenince boşalır.
        let pages = u64::from(about.free_count)
            + u64::from(about.inactive_count)
            + u64::from(about.purgeable_count);
        (total, pages * libc::sysconf(libc::_SC_PAGESIZE) as u64)
    }
}
#[cfg(windows)]
fn memory() -> (u64, u64) {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut about = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: yapının boyu içinde yazılıdır.
    match unsafe { GlobalMemoryStatusEx(&mut about) } {
        Ok(()) => (about.ullTotalPhys, about.ullAvailPhys),
        Err(_) => (u64::MAX, u64::MAX),
    }
}
#[cfg(not(any(target_os = "macos", windows)))]
fn memory() -> (u64, u64) {
    (u64::MAX, u64::MAX)
}
fn total_memory() -> u64 {
    memory().0
}

/// Çalıştırıcı, uygulamanın yanında gelir (`scripts/llama.sh` ile derlenir).
fn runner() -> Result<PathBuf> {
    let path = std::env::current_exe()?.with_file_name(if cfg!(windows) {
        "mindfern-llama.exe"
    } else {
        "mindfern-llama"
    });
    if path.is_file() {
        Ok(path)
    } else {
        Err(Trouble::new("noRunner", path.display()))
    }
}

pub(crate) fn secret() -> Result<String> {
    let mut bytes = [0_u8; 24];
    crate::chance::fill(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Aynı Mindfern dosyasının ara süreç hâli: modeli başlatır, giriş borusu kapanınca kapatır.
pub fn tend() {
    let mut words = std::env::args_os().skip_while(|word| word != TEND).skip(1);
    let Some(path) = words.next() else { return };
    let mut command = Command::new(path);
    #[cfg(windows)]
    {
        crate::win::die_together();
        crate::win::quiet(&mut command);
    }
    let Ok(mut child) = command.args(words).stdin(Stdio::null()).spawn() else {
        std::process::exit(1);
    };
    std::thread::spawn(|| {
        let _ = std::io::copy(&mut std::io::stdin(), &mut std::io::sink());
        END.store(true, SeqCst);
    });
    loop {
        if END.load(SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return;
        }
        if let Ok(Some(status)) = child.try_wait() {
            std::process::exit(status.code().unwrap_or(1));
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}
static END: AtomicBool = AtomicBool::new(false);
pub const TEND: &str = "--tend";

fn start(size: &'static Size, dir: &Path, stop: &AtomicBool) -> Result<Running> {
    let options = [
        "--ctx-size",
        "16384",
        "--parallel",
        "1",
        // Bir süre soru gelmezse bellekten çıkar, sıradaki soruda geri gelir.
        "--sleep-idle-seconds",
        "600",
    ];
    launch(size.id, &size.file, dir, size.needs, &options, stop)
}

/// Modeli başlatır ve hazır olmasını bekler. Kapı ve anahtar her açılışta değişir;
/// yalnız bu bilgisayardan ve anahtarı bilenden istek alır.
pub fn launch(
    name: &'static str,
    file: &Remote,
    dir: &Path,
    needs: u64,
    options: &[&str],
    stop: &AtomicBool,
) -> Result<Running> {
    if !file.is_ready(dir) {
        return Err(Trouble::new("noModel", name));
    }
    let free = memory().1;
    if free < needs + SPARE {
        return Err(Trouble::new("memory", free));
    }
    let runner = runner()?;
    let port = TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
    let key = secret()?;
    let child = Command::new(std::env::current_exe()?)
        .arg(TEND)
        .arg(runner)
        .arg("--model")
        .arg(dir.join(file.name))
        .args(["--host", "127.0.0.1", "--port", &port.to_string()])
        .args(options)
        .args(["--n-gpu-layers", "all"])
        .args(["--no-ui", "--no-slots", "--offline", "--log-disable"])
        .env("LLAMA_API_KEY", &key)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let mut running = Running {
        child,
        size: name,
        port,
        key,
    };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(2)))
        .build()
        .into();
    let health = format!("http://127.0.0.1:{port}/health");
    let begun = Instant::now();
    while begun.elapsed() < Duration::from_secs(120) {
        if stop.load(SeqCst) {
            return Err(Trouble::new("stopped", ""));
        }
        if let Some(status) = running.child.try_wait()? {
            return Err(Trouble::new("start", status));
        }
        if agent.get(&health).call().is_ok() {
            return Ok(running);
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    Err(Trouble::new("start", "zaman aşımı"))
}

/// Sorunun gideceği yer.
#[derive(Clone, Deserialize)]
pub struct Target {
    kind: String,
    /// Yalnız `address` için; kullanıcının yazdığı kök adres.
    #[serde(default)]
    url: String,
    /// Yerel modelin boyu.
    #[serde(default)]
    size: String,
}

/// Kendi anahtarıyla kullanılan hizmetler ve kök adresleri.
const CLOUDS: [(&str, &str); 9] = [
    ("anthropic", "https://api.anthropic.com/v1"),
    ("openai", "https://api.openai.com/v1"),
    (
        "google",
        "https://generativelanguage.googleapis.com/v1beta/openai",
    ),
    ("openrouter", "https://openrouter.ai/api/v1"),
    ("groq", "https://api.groq.com/openai/v1"),
    ("mistral", "https://api.mistral.ai/v1"),
    ("deepseek", "https://api.deepseek.com/v1"),
    ("xai", "https://api.x.ai/v1"),
    ("together", "https://api.together.xyz/v1"),
];

/// Anahtarın saklandığı ad. Kendi yazılan adreste anahtar o sunucuya bağlıdır; adres
/// değişince eski anahtar yeni yere gitmez.
fn key_name(target: &Target) -> Result<Option<String>> {
    Ok(match target.kind.as_str() {
        "address" => {
            let uri = custom(&target.url)?;
            Some(format!(
                "address:{}://{}",
                uri.scheme_str().unwrap_or_default(),
                uri.authority().map_or("", |one| one.as_str())
            ))
        }
        kind if CLOUDS.iter().any(|(name, _)| *name == kind) => Some(kind.to_owned()),
        _ => None,
    })
}

/// Kendi yazılan adres. Şifresiz adres yalnız bu bilgisayarda ya da ev ağında kabul edilir.
pub(crate) fn custom(url: &str) -> Result<ureq::http::Uri> {
    let bad = || Trouble::new("address", url);
    let uri: ureq::http::Uri = url
        .trim()
        .trim_end_matches('/')
        .parse()
        .map_err(|_| bad())?;
    let host = uri.host().ok_or_else(bad)?;
    if uri
        .authority()
        .is_some_and(|one| one.as_str().contains('@'))
    {
        return Err(bad());
    }
    let near = host == "localhost"
        || host.ends_with(".local")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| match ip {
                std::net::IpAddr::V4(ip) => ip.is_loopback() || ip.is_private(),
                std::net::IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
            });
    match uri.scheme_str() {
        Some("https") => Ok(uri),
        Some("http") if near => Ok(uri),
        _ => Err(bad()),
    }
}

struct Reach {
    base: String,
    key: Option<String>,
}

/// Adresi ve anahtarı bulur; yerel model kapalıysa açar.
fn reach(app: &AppHandle, data: &Data, target: &Target, stop: &AtomicBool) -> Result<Reach> {
    match target.kind.as_str() {
        "local" => {
            let size = size_of(&target.size)?;
            let state = app.state::<Assistant>();
            let mut running = hold(&state.running);
            let alive = running
                .as_mut()
                .is_some_and(|one| one.size == size.id && one.is_alive());
            if !alive {
                // İki model birden bellekte durmasın.
                *running = None;
                *running = Some(start(size, &folder(data), stop)?);
            }
            let one = running.as_ref().expect("az önce kondu");
            Ok(Reach {
                base: one.base(),
                key: Some(one.key.clone()),
            })
        }
        "ollama" => Ok(Reach {
            base: "http://127.0.0.1:11434/v1".into(),
            key: None,
        }),
        "lmstudio" => Ok(Reach {
            base: "http://127.0.0.1:1234/v1".into(),
            key: None,
        }),
        kind => {
            let name = key_name(target)?.ok_or_else(|| Trouble::new("address", kind))?;
            let key = keys::read(&name)?;
            let base = match CLOUDS.iter().find(|(name, _)| *name == kind) {
                Some(_) if key.is_none() => return Err(Trouble::new("noKey", kind)),
                // Denemede bulut yerine sahte bir sunucu konabilir.
                Some((_, base)) => match std::env::var("MINDFERN_CLOUD") {
                    Ok(fake) if cfg!(debug_assertions) => fake,
                    _ => (*base).to_owned(),
                },
                None => custom(&target.url)?
                    .to_string()
                    .trim_end_matches('/')
                    .to_owned(),
            };
            Ok(Reach { base, key })
        }
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        // Uzun yazıyı okuyan yerel model ilk sözcüğe dakikalar sonra gelebilir.
        .timeout_recv_response(Some(Duration::from_secs(600)))
        .http_status_as_error(false)
        // Anahtar başka bir adrese taşınmasın.
        .max_redirects(0)
        .build()
        .into()
}

fn sign<Any>(
    request: ureq::RequestBuilder<Any>,
    kind: &str,
    key: Option<&str>,
) -> ureq::RequestBuilder<Any> {
    match (kind, key) {
        ("anthropic", Some(key)) => request
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01"),
        (_, Some(key)) => request.header("authorization", format!("Bearer {key}")),
        _ => request,
    }
}

fn lost(error: ureq::Error) -> Trouble {
    let kind = match &error {
        ureq::Error::ConnectionFailed | ureq::Error::HostNotFound => "refused",
        ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::ConnectionRefused => "refused",
        ureq::Error::Timeout(_) => "slow",
        _ => "other",
    };
    Trouble::new(kind, error)
}

/// Sunucunun reddi; nedeni metnin içinden kısa yazılır.
fn refusal(status: u16, body: &str) -> Trouble {
    let said = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| {
            let error = value.get("error")?;
            let text = error.get("message").unwrap_or(error).as_str()?;
            Some(text.to_owned())
        })
        .unwrap_or_else(|| body.to_owned());
    let low = body.to_lowercase();
    let kind = match status {
        401 | 403 => "key",
        // Google ve xAI geçersiz anahtara 400 der.
        400 if low.contains("api key") => "key",
        402 => "money",
        404 => "noModel",
        429 if low.contains("insufficient_quota") => "money",
        // Beklemekle hemen açılmayan günlük hak.
        429 if low.contains("per day") || low.contains("per-day") || low.contains("perday") => {
            "used"
        }
        429 | 529 => "busy",
        413 => "long",
        400 if low.contains("context") || low.contains("too long") => "long",
        _ => "other",
    };
    Trouble::new(kind, said.chars().take(400).collect::<String>())
}

/// "2m59.56s", "7.66s", "120ms" gibi bir süreyi saniyeye çevirir.
fn seconds(text: &str) -> Option<u64> {
    let mut total = 0.0;
    let mut rest = text.trim();
    while !rest.is_empty() {
        let end = rest.find(|one: char| !one.is_ascii_digit() && one != '.')?;
        let number: f64 = rest[..end].parse().ok()?;
        rest = &rest[end..];
        let end = rest
            .find(|one: char| one.is_ascii_digit())
            .unwrap_or(rest.len());
        total += number
            * match &rest[..end] {
                "d" => 86_400.0,
                "h" => 3600.0,
                "m" => 60.0,
                "s" => 1.0,
                "ms" => 0.001,
                _ => return None,
            };
        rest = &rest[end..];
    }
    Some(total.ceil() as u64)
}

/// Hizmetin bildirdiği günlük hak. Öbür hizmetlerde aynı adlı başlık dakikalık sınırdır.
fn allowance(kind: &str, headers: &ureq::http::HeaderMap) -> Option<String> {
    if kind != "groq" {
        return None;
    }
    let read = |name: &str| headers.get(name)?.to_str().ok();
    let limit: u64 = read("x-ratelimit-limit-requests")?.parse().ok()?;
    let left: u64 = read("x-ratelimit-remaining-requests")?.parse().ok()?;
    let reset = read("x-ratelimit-reset-requests")
        .and_then(seconds)
        .unwrap_or(0);
    Some(
        serde_json::json!({ "allowance": { "limit": limit, "left": left, "reset": reset } })
            .to_string(),
    )
}

/// Soruyu gönderir. Yanıt geldikçe her `data:` satırı olduğu gibi `on` ile iletilir.
#[tauri::command]
pub async fn assistant_ask(
    app: AppHandle,
    id: String,
    target: Target,
    body: String,
    on: Channel<String>,
) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    hold(&app.state::<Assistant>().asked).insert(id.clone(), stop.clone());
    let owner = app.clone();
    let result = run(app, move |app, data| {
        Ok(ask(app, data, &target, body, &stop, &mut |line| {
            on.send(line.to_owned()).is_ok()
        }))
    })
    .await;
    hold(&owner.state::<Assistant>().asked).remove(&id);
    result?
}

fn ask(
    app: &AppHandle,
    data: &Data,
    target: &Target,
    body: String,
    stop: &AtomicBool,
    on: &mut dyn FnMut(&str) -> bool,
) -> Result<()> {
    let Reach { base, key } = reach(app, data, target, stop)?;
    let path = if target.kind == "anthropic" {
        "messages"
    } else {
        "chat/completions"
    };
    let request = agent()
        .post(format!("{base}/{path}"))
        .header("content-type", "application/json");
    let mut answer = sign(request, &target.kind, key.as_deref())
        .send(body)
        .map_err(lost)?;
    let status = answer.status().as_u16();
    if let Some(line) = allowance(&target.kind, answer.headers()) {
        on(&line);
    }
    if status != 200 {
        let wait = answer
            .headers()
            .get("retry-after")
            .and_then(|one| one.to_str().ok()?.trim().parse::<f64>().ok())
            .map(|one| one.max(0.0).ceil() as u64);
        let said = answer
            .body_mut()
            .with_config()
            .limit(64 * 1024)
            .read_to_string()
            .unwrap_or_default();
        return Err(Trouble {
            wait,
            ..refusal(status, &said)
        });
    }
    stream(answer.body_mut().as_reader(), stop, on)
}

/// Olay akışının `data:` satırlarını ayırır.
pub fn stream(body: impl Read, stop: &AtomicBool, on: &mut dyn FnMut(&str) -> bool) -> Result<()> {
    let mut reader = BufReader::new(body);
    let mut line = Vec::new();
    loop {
        line.clear();
        // Satır sonu hiç gelmeyen bir yanıt belleği doldurmasın.
        let read = reader
            .by_ref()
            .take(8 * 1024 * 1024)
            .read_until(b'\n', &mut line)
            .map_err(|error| Trouble::new("cut", error))?;
        if stop.load(SeqCst) {
            return Err(Trouble::new("stopped", ""));
        }
        if read == 0 {
            return Ok(());
        }
        let text = String::from_utf8_lossy(&line);
        let Some(data) = text.strip_prefix("data:") else {
            continue;
        };
        let data = data.trim();
        if data == "[DONE]" {
            return Ok(());
        }
        if !data.is_empty() && !on(data) {
            return Ok(());
        }
    }
}

#[tauri::command]
pub fn assistant_stop(state: tauri::State<Assistant>, id: String) {
    if let Some(stop) = hold(&state.asked).get(&id) {
        stop.store(true, SeqCst);
    }
}

/// Hizmetin sunduğu modellerin adları.
#[tauri::command]
pub async fn assistant_models(app: AppHandle, target: Target) -> Result<Vec<String>> {
    run(app, move |app, data| {
        Ok((|| {
            let Reach { base, key } = reach(app, data, &target, &AtomicBool::new(false))?;
            let get = |path: &str| -> Result<String> {
                let request = agent().get(format!("{base}/{path}"));
                let mut answer = sign(request, &target.kind, key.as_deref())
                    .config()
                    .timeout_global(Some(Duration::from_secs(20)))
                    .build()
                    .call()
                    .map_err(lost)?;
                let status = answer.status().as_u16();
                let said = answer.body_mut().read_to_string().map_err(lost)?;
                if status == 200 {
                    Ok(said)
                } else {
                    Err(refusal(status, &said))
                }
            };
            // OpenRouter model listesini herkese verir; anahtar ayrıca sorulur.
            if target.kind == "openrouter" {
                get("key")?;
            }
            let value: serde_json::Value = serde_json::from_str(&get("models")?)
                .map_err(|error| Trouble::new("address", error))?;
            let list = value["data"]
                .as_array()
                .or_else(|| value.as_array())
                .ok_or_else(|| Trouble::new("address", "model listesi yok"))?;
            Ok(list
                .iter()
                // Together resim ve ses modellerini de aynı listede verir.
                .filter(|one| {
                    target.kind != "together"
                        || one["type"].as_str().is_none_or(|kind| kind == "chat")
                })
                .filter_map(|one| one["id"].as_str())
                .map(|name| name.trim_start_matches("models/").to_owned())
                .collect())
        })())
    })
    .await?
}

/// Bu hizmet için saklı anahtar var mı?
#[tauri::command]
pub async fn assistant_has_key(app: AppHandle, target: Target) -> Result<bool> {
    run(app, move |_, _| {
        Ok((|| match key_name(&target)? {
            Some(name) => Ok(keys::read(&name)?.is_some()),
            None => Ok(false),
        })())
    })
    .await?
}

/// Anahtarı saklar; boş anahtar siler.
#[tauri::command]
pub async fn assistant_set_key(app: AppHandle, target: Target, key: String) -> Result<()> {
    run(app, move |_, _| {
        Ok((|| {
            let name = key_name(&target)?.ok_or_else(|| Trouble::new("address", ""))?;
            let key = key.trim();
            if key.is_empty() {
                keys::remove(&name)?;
            } else if key
                .chars()
                .any(|one| one.is_whitespace() || one.is_control())
            {
                return Err(Trouble::new("key", ""));
            } else {
                keys::write(&name, key)?;
            }
            Ok(())
        })())
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(kind: &str, url: &str) -> Target {
        Target {
            kind: kind.into(),
            url: url.into(),
            size: String::new(),
        }
    }

    #[test]
    fn keys_belong_to_one_server() {
        let name = |url| key_name(&target("address", url)).ok().flatten();
        assert_eq!(
            name("https://a.example/v1/"),
            Some("address:https://a.example".into())
        );
        assert_ne!(name("https://a.example/v1"), name("https://b.example/v1"));
        assert_ne!(
            name("http://192.168.1.4:8080/v1"),
            name("http://192.168.1.4:9090/v1")
        );
        for bad in [
            "http://a.example/v1",
            "ftp://localhost",
            "https://ad:parola@a.example",
            "http://localhost@kötü.example",
            "yok",
        ] {
            assert!(custom(bad).is_err(), "{bad}");
        }
        assert!(custom("http://localhost:1234/v1").is_ok());
        assert_eq!(
            key_name(&target("openai", "")).unwrap(),
            Some("openai".into())
        );
        assert_eq!(key_name(&target("ollama", "")).unwrap(), None);
    }

    #[test]
    fn answers_flow_line_by_line_until_stopped() {
        let body = ": yorum\n\ndata: {\"a\":1}\r\n\ndata:{\"b\":\"ş\"}\nevent: x\ndata: [DONE]\ndata: sonra\n";
        let mut lines = Vec::new();
        let stop = AtomicBool::new(false);
        stream(body.as_bytes(), &stop, &mut |line| {
            lines.push(line.to_owned());
            true
        })
        .unwrap();
        assert_eq!(lines, ["{\"a\":1}", "{\"b\":\"ş\"}"]);
        let result = stream(body.as_bytes(), &stop, &mut |_| {
            stop.store(true, SeqCst);
            true
        });
        assert_eq!(result.unwrap_err().kind, "stopped");
    }

    #[test]
    fn refusals_are_told_apart() {
        let long =
            r#"{"error":{"message":"request exceeds the available context size","code":400}}"#;
        assert_eq!(refusal(400, long).kind, "long");
        assert_eq!(refusal(401, "{}").kind, "key");
        assert_eq!(refusal(429, "").kind, "busy");
        assert_eq!(refusal(500, "düz yazı").message, "düz yazı");
        assert_eq!(
            refusal(
                400,
                r#"{"code":"invalid-argument","error":"Incorrect API key provided."}"#
            )
            .kind,
            "key"
        );
        let daily = r#"{"error":{"message":"Rate limit reached for model on requests per day (RPD): Limit 100"}}"#;
        assert_eq!(refusal(429, daily).kind, "used");
        let minute = r#"{"error":{"message":"Rate limit reached for model on tokens per minute (TPM): Limit 8000"}}"#;
        assert_eq!(refusal(429, minute).kind, "busy");
        assert_eq!(
            refusal(429, r#"{"error":{"code":"insufficient_quota"}}"#).kind,
            "money"
        );
    }

    #[test]
    fn daily_allowance_is_read_from_headers() {
        assert_eq!(seconds("2m59.56s"), Some(180));
        assert_eq!(seconds("120ms"), Some(1));
        assert_eq!(seconds("1h2m3s"), Some(3723));
        assert_eq!(seconds("yarın"), None);
        let mut headers = ureq::http::HeaderMap::new();
        assert_eq!(allowance("groq", &headers), None);
        for (name, value) in [
            ("x-ratelimit-limit-requests", "100"),
            ("x-ratelimit-remaining-requests", "97"),
            ("x-ratelimit-reset-requests", "43m12s"),
        ] {
            headers.insert(name, value.parse().unwrap());
        }
        assert_eq!(
            allowance("groq", &headers).unwrap(),
            r#"{"allowance":{"left":97,"limit":100,"reset":2592}}"#
        );
        assert_eq!(allowance("openai", &headers), None);
    }

    #[test]
    fn memory_is_read() {
        let (total, free) = memory();
        assert!(total > GB && free > 0 && free <= total);
    }
}
