//! İnternetteki sunucu: Streamable HTTP. Yanıt tek parça ya da olay akışı olabilir.

use super::{
    hold, oauth, outcome, reply, wait, Result, Trouble, Vault, CHANGED, MODERN, MOST_BYTES,
    MOST_STREAM,
};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant},
};

/// Gönderilecek ileti ve onunla giden başlıklar.
#[derive(Clone)]
pub struct Post {
    pub id: u64,
    pub message: Value,
    /// Anlaşılan sürüm; `initialize` sırasında yoktur.
    pub version: Option<String>,
    pub heads: Vec<(String, String)>,
}

pub struct Web {
    agent: ureq::Agent,
    pub url: String,
    vault: Arc<Vault>,
    session: Mutex<Option<String>>,
    /// Sunucunun giriş isterken söyledikleri.
    challenge: Mutex<Option<String>>,
    changed: AtomicBool,
}

pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .http_status_as_error(false)
        // Anahtar başka bir adrese taşınmasın.
        .max_redirects(0)
        .user_agent("Mindfern")
        .build()
        .into()
}

pub fn lost(error: &ureq::Error) -> Trouble {
    use std::io::ErrorKind::{ConnectionRefused, NotFound};
    match error {
        ureq::Error::ConnectionFailed | ureq::Error::HostNotFound => Trouble::bare("refused"),
        ureq::Error::Io(io) if matches!(io.kind(), ConnectionRefused | NotFound) => {
            Trouble::bare("refused")
        }
        ureq::Error::Io(io) => torn(io),
        ureq::Error::Timeout(_) => Trouble::bare("slow"),
        ureq::Error::BodyExceedsLimit(_) => Trouble::bare("big"),
        _ => Trouble::new("cut", error),
    }
}

/// Yanıt okunurken çıkan hata.
fn torn(error: &std::io::Error) -> Trouble {
    match error
        .get_ref()
        .and_then(|inner| inner.downcast_ref::<ureq::Error>())
    {
        Some(ureq::Error::Io(_)) | None => Trouble::bare("cut"),
        Some(inner) => lost(inner),
    }
}

/// Akıştan çıkan sonuç ya da akışın nerede koptuğu.
enum Flow {
    Answer(Value),
    Cut {
        last: Option<String>,
        retry: Duration,
    },
}

impl Web {
    pub fn new(url: &str, vault: Arc<Vault>) -> Self {
        Self {
            agent: agent(),
            url: url.to_owned(),
            vault,
            session: Mutex::default(),
            challenge: Mutex::default(),
            changed: AtomicBool::new(false),
        }
    }
    pub fn changed(&self) -> bool {
        self.changed.swap(false, SeqCst)
    }
    pub fn challenge(&self) -> Option<String> {
        hold(&self.challenge).clone()
    }
    /// Süresi dolan oturumu bırakır; yoksa `false` döner.
    pub fn forget_session(&self) -> bool {
        hold(&self.session).take().is_some()
    }

    fn sign<Any>(
        &self,
        request: ureq::RequestBuilder<Any>,
        version: Option<&str>,
        bearer: Option<&str>,
    ) -> ureq::RequestBuilder<Any> {
        let mut request = request;
        if let Some(version) = version {
            request = request.header("mcp-protocol-version", version);
        }
        if version != Some(MODERN) {
            if let Some(session) = &*hold(&self.session) {
                request = request.header("mcp-session-id", session);
            }
        }
        if let Some(bearer) = bearer {
            request = request.header("authorization", format!("Bearer {bearer}"));
        }
        request
    }

    /// Yanıtı beklenmeyen ileti.
    pub fn tell(&self, message: &Value, version: Option<&str>, patience: Duration) -> Result<()> {
        let bearer = oauth::bearer(&self.vault, None)?;
        let request = self
            .agent
            .post(&self.url)
            .header("content-type", "application/json")
            .header("accept", "application/json, text/event-stream");
        self.sign(request, version, bearer.as_deref())
            .config()
            .timeout_global(Some(patience))
            .build()
            .send(message.to_string())
            .map(|_| ())
            .map_err(|error| lost(&error))
    }

    /// Ağ beklenirken de durdurulabilsin diye istek ayrı iş parçacığında yapılır.
    pub fn ask(
        self: &Arc<Self>,
        post: &Post,
        patience: Duration,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let (send, answer) = mpsc::channel();
        let quit = Arc::new(AtomicBool::new(false));
        {
            let (web, post, quit) = (self.clone(), post.clone(), quit.clone());
            std::thread::spawn(move || {
                let _ = send.send(web.exchange(&post, Instant::now() + patience, &quit));
            });
        }
        let result =
            wait(&answer, patience + Duration::from_secs(1), stop).and_then(|result| result);
        if let Err(error) = &result {
            quit.store(true, SeqCst);
            let legacy = post
                .version
                .as_deref()
                .is_some_and(|version| version != MODERN);
            if legacy && matches!(error.kind, "stopped" | "slow") {
                let (web, version) = (self.clone(), post.version.clone());
                let message = json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": post.id, "reason": error.kind } });
                std::thread::spawn(move || {
                    let _ = web.tell(&message, version.as_deref(), Duration::from_secs(5));
                });
            }
        }
        result
    }

    fn exchange(&self, post: &Post, end: Instant, quit: &AtomicBool) -> Result<Value> {
        let left = || {
            end.saturating_duration_since(Instant::now())
                .max(Duration::from_millis(1))
        };
        let mut bearer = oauth::bearer(&self.vault, None)?;
        let mut again = true;
        let answer = loop {
            let mut request = self
                .agent
                .post(&self.url)
                .header("content-type", "application/json")
                .header("accept", "application/json, text/event-stream");
            for (name, value) in &post.heads {
                request = request.header(name, value);
            }
            let answer = self
                .sign(request, post.version.as_deref(), bearer.as_deref())
                .config()
                .timeout_global(Some(left()))
                .build()
                .send(post.message.to_string())
                .map_err(|error| lost(&error))?;
            if answer.status().as_u16() == 401 && again {
                again = false;
                // Süresi dolmuş giriş bir kez yenilenir.
                let fresh = oauth::bearer(&self.vault, bearer.as_deref())?;
                if fresh.is_some() && fresh != bearer {
                    bearer = fresh;
                    continue;
                }
            }
            break answer;
        };
        let status = answer.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(self.refusal(status, answer));
        }
        if post.version.is_none() {
            let given = answer
                .headers()
                .get("mcp-session-id")
                .and_then(|id| id.to_str().ok());
            let given =
                given.filter(|id| id.len() <= 1024 && id.chars().all(|one| one.is_ascii_graphic()));
            *hold(&self.session) = given.map(str::to_owned);
        }
        let mut answer = answer;
        if !is_stream(&answer) {
            let read = answer
                .body_mut()
                .with_config()
                .limit(MOST_BYTES)
                .read_to_vec();
            let body = read.map_err(|error| lost(&error))?;
            let value: Value =
                serde_json::from_slice(&body).map_err(|_| Trouble::bare("address"))?;
            return pick(value, post.id).map_or_else(|| Err(Trouble::bare("broken")), outcome);
        }
        // Kopan akış, sunucu izin veriyorsa kaldığı yerden sürer.
        for _ in 0..20 {
            let (last, retry) = match self.flow(answer, post, quit)? {
                Flow::Answer(value) => return outcome(value),
                Flow::Cut {
                    last: Some(last),
                    retry,
                } if post.version.as_deref() != Some(MODERN) => (last, retry),
                Flow::Cut { .. } => break,
            };
            let since = Instant::now();
            while since.elapsed() < retry {
                if quit.load(SeqCst) {
                    return Err(Trouble::bare("stopped"));
                }
                if Instant::now() >= end {
                    return Err(Trouble::bare("slow"));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let request = self
                .agent
                .get(&self.url)
                .header("accept", "text/event-stream")
                .header("last-event-id", last);
            answer = self
                .sign(request, post.version.as_deref(), bearer.as_deref())
                .config()
                .timeout_global(Some(left()))
                .build()
                .call()
                .map_err(|error| lost(&error))?;
            if answer.status().as_u16() != 200 || !is_stream(&answer) {
                break;
            }
        }
        Err(Trouble::bare("cut"))
    }

    fn refusal(&self, status: u16, mut answer: ureq::http::Response<ureq::Body>) -> Trouble {
        let heads = answer.headers().get_all("www-authenticate");
        let challenge: Vec<&str> = heads.iter().filter_map(|one| one.to_str().ok()).collect();
        let challenge = challenge.join(", ");
        let scope = oauth::part(&challenge, "error").as_deref() == Some("insufficient_scope");
        if status == 401 || scope {
            *hold(&self.challenge) = Some(challenge);
        }
        let read = answer
            .body_mut()
            .with_config()
            .limit(64 * 1024)
            .read_to_vec();
        let body: Value = read
            .ok()
            .and_then(|body| serde_json::from_slice(&body).ok())
            .unwrap_or_default();
        let kind = match status {
            401 => "signIn",
            403 if scope => "scope",
            403 => "denied",
            300..=399 | 404 | 405 => "address",
            429 | 502..=504 => "busy",
            _ => "said",
        };
        let error = &body["error"];
        let said = error["message"].as_str().or(error.as_str());
        Trouble {
            status,
            code: error["code"].as_i64().unwrap_or_default(),
            data: error["data"].clone(),
            ..Trouble::new(
                kind,
                said.map_or_else(|| format!("HTTP {status}"), str::to_owned),
            )
        }
    }

    /// Olay akışında kendi yanıtımızı arar.
    fn flow(
        &self,
        answer: ureq::http::Response<ureq::Body>,
        post: &Post,
        quit: &AtomicBool,
    ) -> Result<Flow> {
        let mut reader = BufReader::new(
            answer
                .into_body()
                .into_with_config()
                .limit(MOST_STREAM)
                .reader(),
        );
        let (mut line, mut data) = (Vec::new(), String::new());
        let mut last = None;
        let mut retry = Duration::from_secs(1);
        let mut replies = 0;
        loop {
            line.clear();
            let read = reader
                .by_ref()
                .take(MOST_BYTES + 1)
                .read_until(b'\n', &mut line);
            if quit.load(SeqCst) {
                return Err(Trouble::bare("stopped"));
            }
            match read {
                Ok(0) => return Ok(Flow::Cut { last, retry }),
                Ok(_) if (line.len() + data.len()) as u64 > MOST_BYTES => {
                    return Err(Trouble::bare("big"))
                }
                Ok(_) => {}
                Err(error) => {
                    let error = torn(&error);
                    return if error.kind == "cut" {
                        Ok(Flow::Cut { last, retry })
                    } else {
                        Err(error)
                    };
                }
            }
            let text = String::from_utf8_lossy(&line);
            let text = text.trim_end_matches(['\r', '\n']);
            if !text.is_empty() {
                let (name, value) = text.split_once(':').unwrap_or((text, ""));
                let value = value.strip_prefix(' ').unwrap_or(value);
                match name {
                    "data" => {
                        if !data.is_empty() {
                            data.push('\n');
                        }
                        data.push_str(value);
                    }
                    "id" if value.len() <= 1024
                        && value.chars().all(|one| matches!(one, ' '..='~')) =>
                    {
                        last = Some(value.to_owned()).filter(|id| !id.is_empty());
                    }
                    "retry" => {
                        if let Ok(time) = value.parse::<u64>() {
                            retry = Duration::from_millis(time);
                        }
                    }
                    _ => {}
                }
                continue;
            }
            let Ok(message) = serde_json::from_str::<Value>(&std::mem::take(&mut data)) else {
                continue;
            };
            if message["method"] == json!(CHANGED) {
                self.changed.store(true, SeqCst);
            }
            if let Some(answer) = reply(&message).filter(|_| replies < 20) {
                replies += 1;
                let _ = self.tell(&answer, post.version.as_deref(), Duration::from_secs(10));
            }
            if let Some(answer) = pick(message, post.id) {
                return Ok(Flow::Answer(answer));
            }
        }
    }
}

impl Drop for Web {
    /// Oturum açıldıysa sunucuya bittiği söylenir; yanıtı beklenmez.
    fn drop(&mut self) {
        let Some(session) = hold(&self.session).take() else {
            return;
        };
        let Ok(bearer) = oauth::known(&self.vault) else {
            return;
        };
        let mut request = self
            .agent
            .delete(&self.url)
            .header("mcp-session-id", session);
        if let Some(bearer) = bearer {
            request = request.header("authorization", format!("Bearer {bearer}"));
        }
        std::thread::spawn(move || {
            let _ = request
                .config()
                .timeout_global(Some(Duration::from_secs(5)))
                .build()
                .call();
        });
    }
}

fn is_stream(answer: &ureq::http::Response<ureq::Body>) -> bool {
    answer
        .body()
        .mime_type()
        .is_some_and(|kind| kind.eq_ignore_ascii_case("text/event-stream"))
}

/// Eski sunucular birkaç iletiyi tek listede yollayabilir.
fn pick(value: Value, id: u64) -> Option<Value> {
    let ours = |one: &Value| one["id"].as_u64() == Some(id) && one["method"].is_null();
    match value {
        Value::Array(list) => list.into_iter().find(ours),
        // Kimliksiz hata, isteğin hiç anlaşılmadığını söyler.
        one if ours(&one) || (one["id"].is_null() && one["error"].is_object()) => Some(one),
        _ => None,
    }
}
