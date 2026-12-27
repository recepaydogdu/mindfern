//! Hesaba bağlanma. Kişi tarayıcıda onaylar, kod `loopback` kapısına döner, burada oturuma çevrilir.
//! Oturumun belirteci yalnız Anahtar Zinciri'nde durur: arayüze, diske ve hatalara yazılmaz.
//! Diskteki `hesap.json` gizli bir şey taşımaz; bağlı değilken zincire hiç bakılmaması içindir.

use crate::{
    loopback::{Ended, Gate, Words},
    plugs::{Chain, Safe},
};
use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Arc, Mutex, MutexGuard, PoisonError,
    },
    time::Duration,
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Emitter, Manager};

const ROOT: &str = "https://app.mindfern.app";
/// Sunucuyla konuşmanın sürümü (`server/src/door.ts`).
const VERSION: &str = "1";
/// Belirtecin Anahtar Zinciri'ndeki adı.
const PLACE: &str = "cloud:session";
const FILE: &str = "hesap.json";
const PATIENCE: Duration = Duration::from_secs(20);

/// Bağlı hesap; gizli değildir.
#[derive(Clone, Serialize, Deserialize)]
struct Person {
    owner: String,
    email: String,
    /// Oturum başka yerden kapatıldı ya da süresi doldu; kişi yeniden bağlanabilir.
    #[serde(default)]
    out: bool,
}

/// Arayüzün gördüğü her şey.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct State {
    /// `off`, `waiting`, `on` ya da `out`.
    pub state: &'static str,
    pub email: Option<String>,
    /// Beklerken tarayıcıda da görünmesi gereken sayı.
    pub code: Option<String>,
    /// Son denemede ne ters gitti?
    pub problem: Option<&'static str>,
}

#[derive(Default)]
struct Now {
    person: Option<Person>,
    waiting: Option<(Arc<AtomicBool>, String)>,
    problem: Option<&'static str>,
    /// Hesap her değiştiğinde artar; geç gelen yanıt yeni oturuma dokunmaz.
    turn: u64,
}

pub struct Cloud {
    safe: Arc<dyn Safe>,
    root: String,
    file: PathBuf,
    now: Mutex<Now>,
    tell: Box<dyn Fn(&State) + Send + Sync>,
}

/// Yalnız arayüzün bildiği adlar; sunucunun sözü ve belirteç buraya girmez.
struct Problem(&'static str);
type Result<T> = std::result::Result<T, Problem>;

impl From<Ended> for Problem {
    fn from(ended: Ended) -> Self {
        Self(match ended {
            Ended::Stopped => "stopped",
            Ended::Slow => "slow",
        })
    }
}

fn random() -> Result<String> {
    let mut bytes = [0_u8; 32];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut bytes))
        .map_err(|_| Problem("other"))?;
    Ok(BASE64_URL_SAFE_NO_PAD.encode(bytes))
}

/// Onay sayfasında da görünen dört hane; `server/src/connect.ts`te aynısı vardır.
fn number(challenge: &[u8]) -> String {
    let value = challenge
        .iter()
        .take(4)
        .fold(0_u64, |sum, byte| sum * 256 + u64::from(*byte));
    format!("{:04}", value % 10_000)
}

fn is_owner(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|one| matches!(one, b'0'..=b'9' | b'a'..=b'f'))
}
/// Belirteç bu hesabın mı ve başlığa konabilecek biçimde mi?
fn is_token(text: &str, owner: &str) -> bool {
    text.split_once('.').is_some_and(|(before, secret)| {
        before == owner
            && secret.len() == 43
            && secret
                .bytes()
                .all(|one| one.is_ascii_alphanumeric() || matches!(one, b'-' | b'_'))
    })
}

/// Denemede bu bilgisayardaki sunucu kullanılabilir; başka adres kabul edilmez.
fn root() -> String {
    let trial = cfg!(debug_assertions) && std::env::var_os("MINDFERN_DATA").is_some();
    std::env::var("MINDFERN_CLOUD")
        .ok()
        .filter(|url| trial && is_near(url))
        .unwrap_or_else(|| ROOT.into())
}
fn is_near(url: &str) -> bool {
    url.strip_prefix("http://127.0.0.1:").is_some_and(|port| {
        port.bytes().all(|one| one.is_ascii_digit()) && port.parse::<u16>().is_ok()
    })
}

impl Cloud {
    pub fn new(
        safe: Arc<dyn Safe>,
        root: String,
        dir: &Path,
        tell: impl Fn(&State) + Send + Sync + 'static,
    ) -> Self {
        let file = dir.join(FILE);
        let person = std::fs::read(&file)
            .ok()
            .and_then(|text| serde_json::from_slice::<Person>(&text).ok())
            .filter(|person| is_owner(&person.owner));
        Self {
            safe,
            root,
            file,
            now: Mutex::new(Now {
                person,
                ..Now::default()
            }),
            tell: Box::new(tell),
        }
    }
    pub fn for_app(app: &AppHandle, dir: &Path) -> Self {
        let app = app.clone();
        Self::new(Arc::new(Chain), root(), dir, move |state| {
            let _ = app.emit("cloud-account", state);
            // Eşitleme de yeni oturumla sürer ya da durur.
            if let Some(sync) = app.try_state::<super::host::Sync>() {
                sync.account();
            }
        })
    }

    fn hold(&self) -> MutexGuard<'_, Now> {
        self.now.lock().unwrap_or_else(PoisonError::into_inner)
    }
    pub fn state(&self) -> State {
        let now = self.hold();
        State {
            state: match (&now.waiting, &now.person) {
                (Some(_), _) => "waiting",
                (None, Some(person)) if person.out => "out",
                (None, Some(_)) => "on",
                (None, None) => "off",
            },
            email: now.person.as_ref().map(|person| person.email.clone()),
            code: now.waiting.as_ref().map(|(_, code)| code.clone()),
            problem: now.problem,
        }
    }
    fn changed(&self) -> State {
        let state = self.state();
        (self.tell)(&state);
        state
    }

    /// Tarayıcıyı açar ve bağlanmanın bitmesini bekler. `open` yalnız kişi düğmeye bastığı için çağrılır.
    pub fn connect(&self, words: &Words, open: &dyn Fn(&str) -> bool) -> State {
        let result = self.link(words, open);
        let mut now = self.hold();
        match result {
            // Zaten bağlı ya da başka bir deneme sürüyor.
            Ok(None) => {}
            Ok(Some(person)) => {
                now.waiting = None;
                now.person = Some(person);
                now.turn += 1;
            }
            Err(Problem(kind)) => {
                now.waiting = None;
                now.problem = (kind != "stopped").then_some(kind);
            }
        }
        drop(now);
        self.changed()
    }

    fn is_taken(&self, now: &Now) -> bool {
        now.waiting.is_some() || now.person.as_ref().is_some_and(|person| !person.out)
    }

    fn link(&self, words: &Words, open: &dyn Fn(&str) -> bool) -> Result<Option<Person>> {
        // Süren denemeye ve açık oturuma dokunulmaz.
        if self.is_taken(&self.hold()) {
            return Ok(None);
        }
        let (state, verifier) = (random()?, random()?);
        let proof = Sha256::digest(&verifier);
        let challenge = BASE64_URL_SAFE_NO_PAD.encode(proof);
        let gate = Gate::open().map_err(|_| Problem("other"))?;
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut now = self.hold();
            if self.is_taken(&now) {
                return Ok(None);
            }
            now.waiting = Some((stop.clone(), number(&proof)));
            now.problem = None;
            now.turn += 1;
        }
        self.changed();
        let url = format!(
            "{}/auth/app?port={}&challenge={challenge}&state={state}",
            self.root,
            gate.port()
        );
        if !open(&url) {
            return Err(Problem("other"));
        }
        gate.wait(&state, words, &stop, |value| {
            let Some(code) = value("code") else {
                return Err(Problem(match value("error").as_deref() {
                    Some("access_denied") => "declined",
                    Some("not_allowed") => "denied",
                    _ => "other",
                }));
            };
            let (person, token) = self.exchange(&code, &verifier)?;
            // Bu arada vazgeçildiyse ya da saklanamadıysa oturum açık kalmaz.
            let kept = if stop.load(SeqCst) {
                Err(Problem("stopped"))
            } else {
                self.keep(&person, &token)
            };
            if kept.is_err() {
                let _ = self.give_back(&person.owner, &token);
            }
            kept.map(|()| Some(person))
        })
    }

    fn exchange(&self, code: &str, verifier: &str) -> Result<(Person, String)> {
        let body = json!({ "code": code, "verifier": verifier, "name": "Mac" });
        let (status, said) = self.post("/auth/token", None, &body)?;
        if said["kind"] == json!("oldApp") {
            return Err(Problem("oldApp"));
        }
        let text = |name: &str| said[name].as_str().unwrap_or_default().to_owned();
        let (owner, email, token) = (text("who"), text("email"), text("token"));
        let right = status == 200
            && is_owner(&owner)
            && is_token(&token, &owner)
            && !email.is_empty()
            && email.len() <= 320;
        if !right {
            return Err(Problem("other"));
        }
        let person = Person {
            owner,
            email,
            out: false,
        };
        Ok((person, token))
    }

    /// Önce zincir: diskteki kayıt varsa belirteç de vardır.
    fn keep(&self, person: &Person, token: &str) -> Result<()> {
        self.safe
            .write(PLACE, token)
            .map_err(|_| Problem("chain"))?;
        self.write(person).inspect_err(|_| {
            let _ = self.safe.remove(PLACE);
        })
    }
    fn write(&self, person: &Person) -> Result<()> {
        let fresh = self.file.with_extension("yeni");
        let save = || {
            let mut options = std::fs::File::options();
            options.create(true).write(true).truncate(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
            options
                .open(&fresh)?
                .write_all(&serde_json::to_vec(person)?)?;
            std::fs::rename(&fresh, &self.file)
        };
        save().map_err(|_| Problem("other"))
    }

    /// Bekleyen bağlanmayı durdurur.
    pub fn stop(&self) {
        if let Some((stop, _)) = &self.hold().waiting {
            stop.store(true, SeqCst);
        }
    }

    /// Çıkar. Bu bilgisayardaki oturum her durumda silinir; sunucuya söylenemezse kişiye bildirilir.
    pub fn leave(&self) -> State {
        self.stop();
        let person = {
            let mut now = self.hold();
            now.turn += 1;
            now.problem = None;
            now.person.take()
        };
        if let Some(person) = person {
            let token = self.safe.read(PLACE);
            let removed = self.safe.remove(PLACE);
            let _ = std::fs::remove_file(&self.file);
            let told = match token {
                Ok(Some(token)) => self.give_back(&person.owner, &token),
                // Oturum zaten kapanmıştı.
                Ok(None) => true,
                Err(_) => false,
            };
            if !told {
                self.hold().problem = Some("left");
            } else if removed.is_err() {
                self.hold().problem = Some("chain");
            }
        }
        self.changed()
    }

    /// Sunucuya oturumun bittiğini söyler; bittiği kesinse `true`.
    fn give_back(&self, owner: &str, token: &str) -> bool {
        self.post("/api/signOut", Some((owner, token)), &json!({}))
            .is_ok_and(|(status, said)| status == 200 || is_over(status, &said))
    }

    /// Oturum web'den kapatılmış mı? Ağ ve sunucu hatası çıkış sayılmaz.
    pub fn check(&self) -> State {
        let (person, turn) = {
            let now = self.hold();
            let person = now.person.clone().filter(|person| !person.out);
            let Some(person) = person.filter(|_| now.waiting.is_none()) else {
                drop(now);
                return self.state();
            };
            (person, now.turn)
        };
        let Ok(token) = self.safe.read(PLACE) else {
            self.hold().problem = Some("chain");
            return self.changed();
        };
        let answer = match token.filter(|token| is_token(token, &person.owner)) {
            Some(token) => self.post("/api/me", Some((&person.owner, &token)), &json!({})),
            None => Ok((401, json!({ "kind": "signedOut" }))),
        };
        let Ok((status, said)) = answer else {
            return self.state();
        };
        let mut now = self.hold();
        if now.turn != turn {
            drop(now);
            return self.state();
        }
        if is_over(status, &said) {
            let person = Person {
                out: true,
                ..person
            };
            let _ = self.safe.remove(PLACE);
            let _ = self.write(&person);
            now.person = Some(person);
            now.turn += 1;
        }
        now.problem = (said["kind"] == json!("oldApp")).then_some("oldApp");
        drop(now);
        self.changed()
    }

    /// Hesap her değiştiğinde artan sayı ve oturumun açık olup olmadığı; Anahtar Zinciri okunmaz.
    pub fn session(&self) -> (u64, bool) {
        let now = self.hold();
        (
            now.turn,
            now.person.as_ref().is_some_and(|person| !person.out),
        )
    }

    /// Eşitlemenin sunucuyla konuşacağı yol ve girilmiş hesap; bağlı değilse `signedOut`, zincir okunamazsa `locked`. Zincir
    /// okunduğu için yalnız eşitlenen bir alan varken ve oturum değişince çağrılır.
    pub fn wire(&self) -> std::result::Result<(String, super::wire::Http), &'static str> {
        let person = self.hold().person.clone().filter(|person| !person.out);
        let person = person.ok_or("signedOut")?;
        let token = self.safe.read(PLACE).map_err(|_| "locked")?;
        let token = token.filter(|token| is_token(token, &person.owner));
        let http = super::wire::Http::new(&self.root, &person.owner, &token.ok_or("signedOut")?);
        Ok((person.owner, http))
    }

    fn post(&self, path: &str, as_: Option<(&str, &str)>, body: &Value) -> Result<(u16, Value)> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_global(Some(PATIENCE))
            .http_status_as_error(false)
            // Belirteç başka bir adrese taşınmasın.
            .max_redirects(0)
            .user_agent("Mindfern")
            .build()
            .into();
        let mut request = agent
            .post(format!("{}{path}", self.root))
            .header("content-type", "application/json")
            .header("x-app", VERSION);
        if let Some((owner, token)) = as_ {
            request = request
                .header("authorization", format!("Bearer {token}"))
                .header("x-person", owner);
        }
        let mut answer = request
            .send(body.to_string())
            .map_err(|_| Problem("offline"))?;
        let said = answer
            .body_mut()
            .with_config()
            .limit(64 * 1024)
            .read_to_vec()
            .map_err(|_| Problem("offline"))?;
        let said = serde_json::from_slice(&said).unwrap_or_default();
        Ok((answer.status().as_u16(), said))
    }
}

/// Araya giren bir ağ kapısının 401'i çıkış sayılmaz; sunucunun kendi sözü aranır.
fn is_over(status: u16, said: &Value) -> bool {
    status == 401 && said["kind"] == json!("signedOut")
}

// ---- Arayüzün çağırdığı işler ----

async fn run(app: AppHandle, work: impl FnOnce(&Cloud) -> State + Send + 'static) -> Option<State> {
    spawn_blocking(move || work(&app.state::<Cloud>()))
        .await
        .ok()
}

#[tauri::command]
pub async fn cloud_state(app: AppHandle) -> Option<State> {
    run(app, Cloud::state).await
}
#[tauri::command]
pub async fn cloud_connect(app: AppHandle, words: Words) -> Option<State> {
    run(app, move |cloud| {
        cloud.connect(&words, &|url| {
            tauri_plugin_opener::open_url(url, None::<&str>).is_ok()
        })
    })
    .await
}
#[tauri::command]
pub async fn cloud_stop(app: AppHandle) -> Option<State> {
    run(app, |cloud| {
        cloud.stop();
        cloud.state()
    })
    .await
}
#[tauri::command]
pub async fn cloud_leave(app: AppHandle) -> Option<State> {
    run(app, Cloud::leave).await
}
#[tauri::command]
pub async fn cloud_check(app: AppHandle) -> Option<State> {
    run(app, Cloud::check).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_number_is_the_same_on_both_sides() {
        // RFC 7636'daki örnek; `tests/connect.test.ts` de bunu bekler.
        let proof = Sha256::digest("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
        assert_eq!(
            BASE64_URL_SAFE_NO_PAD.encode(proof),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
        assert_eq!(number(&proof), "3030");
    }

    #[test]
    fn only_this_computer_can_stand_in_for_the_server() {
        assert!(is_near("http://127.0.0.1:8811"));
        for bad in [
            "http://127.0.0.1:8811/x",
            "http://127.0.0.1:1@kotu.test",
            "http://127.0.0.1:",
            "http://127.0.0.1:99999",
            "http://127.0.0.1.kotu.test:80",
            "https://kotu.test",
            "",
        ] {
            assert!(!is_near(bad), "{bad}");
        }
        assert!(ROOT.starts_with("https://"));
    }
}
