//! Sunucuyla konuşma. Eşitleme yalnız [`Wire`]ı görür; sınamada yerine sahtesi geçer.

use super::files::{refusal, Refusal};
use serde_json::{json, Value};
use std::time::Duration;

/// Sunucuyla konuşmanın sürümü (`server/src/door.ts`).
pub(super) const VERSION: &str = "1";
/// Bir içerik en çok 7,5 MB'tır; yanıta birkaçı birden girebilir.
const LONGEST: u64 = 64 * 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(120);
/// Sunucunun istediği bekleme bundan uzunsa buna indirilir; saçma bir başlık eşitlemeyi günlerce durdurmasın.
const LONGEST_WAIT: Duration = Duration::from_secs(60 * 60);
/// Günlük hak en geç bir gün sonra yenilenir.
const LONGEST_DAY: Duration = Duration::from_secs(25 * 60 * 60);

/// İstek neden olmadı?
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fault {
    /// Sunucuya ulaşılamadı ya da yanıt sunucunun değildi (otel ağının giriş sayfası gibi).
    Offline,
    /// Sunucu şimdi yapamıyor: 429, 409, 5xx. Beklenecek süreyi söylemiş olabilir.
    Busy(Option<Duration>),
    /// Günlük hak bitti: `everyone` ise sunucunun bütün hakkı, değilse bu hesabınki. Bu kadar sonra yenilenir.
    Limit { everyone: bool, wait: Duration },
    /// Hesabın not yeri dolu; yer açılana kadar büyüyen yazı alınmaz.
    NoRoom,
    /// Hesapta olabilecek en çok alan var.
    NoSpaces,
    /// Oturum kapanmış.
    SignedOut,
    /// Sunucu bu sürümle konuşmuyor ya da bu işi tanımıyor.
    OldApp,
    /// Alan yok ya da tanınan alan değil.
    Missing,
    /// İstek kurala uymuyor; aynısı yeniden denenmez.
    Invalid(String),
}

impl Fault {
    pub fn name(&self) -> &'static str {
        match self {
            Fault::Offline => "offline",
            Fault::Busy(_) => "busy",
            Fault::Limit {
                everyone: false, ..
            } => "dayLimit",
            Fault::Limit { everyone: true, .. } => "dayFull",
            Fault::NoRoom => "notesFull",
            Fault::NoSpaces => "spaces",
            Fault::SignedOut => "signedOut",
            Fault::OldApp => "oldApp",
            Fault::Missing => "missing",
            Fault::Invalid(_) => "invalid",
        }
    }
}

pub trait Wire {
    fn ask(&self, work: &str, space: Option<&str>, body: &Value) -> Result<Value, Fault>;
}

/// Asıl sunucu. Belirteç yalnız başlıkta gider; hatalara yazılmaz, yazdırılamaz.
pub struct Http {
    root: String,
    owner: String,
    token: String,
    agent: ureq::Agent,
}

impl Http {
    pub fn new(root: &str, owner: &str, token: &str) -> Self {
        Self {
            root: root.into(),
            owner: owner.into(),
            token: token.into(),
            agent: ureq::Agent::config_builder()
                .timeout_connect(Some(Duration::from_secs(15)))
                .timeout_global(Some(PATIENCE))
                .http_status_as_error(false)
                // Notlar ve belirteç başka bir adrese taşınmasın.
                .max_redirects(0)
                .user_agent("Mindfern")
                .build()
                .into(),
        }
    }
}

/// Büyük dosya yavaş bağlantıda iki dakikaya sığmaz. Sunucu saniyede en az 100 KB bekler (`server/src/body.ts`).
fn patience_for(bytes: usize) -> Duration {
    PATIENCE.max(Duration::from_secs(60 + bytes as u64 / 100_000))
}

/// Başlıkta yalnız sade harf geçer; dosyanın adı bu yüzden kodlanır.
fn encoded(name: &str) -> String {
    name.bytes()
        .map(|b| match b {
            b'0'..=b'9' | b'a'..=b'z' | b'A'..=b'Z' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}
fn asked_wait(headers: &ureq::http::HeaderMap) -> Option<Duration> {
    headers
        .get("retry-after")
        .and_then(|wait| wait.to_str().ok()?.parse().ok())
        .map(Duration::from_secs)
}

impl Http {
    /// Dosyayı olduğu gibi gönderir. Sunucu, özeti kimliğe uymayanı almaz.
    pub(super) fn put_file(
        &self,
        space: &str,
        id: &str,
        name: &str,
        bytes: &[u8],
    ) -> Result<(), Refusal> {
        // Sunucu adın en çok 300 harfini saklar.
        let name: String = name.chars().take(200).collect();
        let mut answer = self
            .agent
            .post(format!("{}/api/addFile?space={space}", self.root))
            .config()
            .timeout_global(Some(patience_for(bytes.len())))
            .build()
            .header("content-type", "application/octet-stream")
            .header("x-digest", id)
            .header("x-name", encoded(&name))
            .header("x-app", VERSION)
            .header("x-person", &self.owner)
            .header("authorization", format!("Bearer {}", self.token))
            .send(bytes)
            .map_err(|_| Refusal::Fault(Fault::Offline))?;
        let (status, wait) = (answer.status().as_u16(), asked_wait(answer.headers()));
        let said = answer
            .body_mut()
            .with_config()
            .limit(64 * 1024)
            .read_to_vec()
            .map_err(|_| Refusal::Fault(Fault::Offline))?;
        match judge(status, wait, &said) {
            Ok(_) => Ok(()),
            Err(fault) => Err(refusal(status, &said, fault)),
        }
    }

    pub(super) fn get_file(&self, space: &str, id: &str) -> Result<(String, Vec<u8>), Refusal> {
        let mut answer = self
            .agent
            .get(format!("{}/api/file/{id}?space={space}", self.root))
            .header("x-app", VERSION)
            .header("x-person", &self.owner)
            .header("authorization", format!("Bearer {}", self.token))
            .call()
            .map_err(|_| Refusal::Fault(Fault::Offline))?;
        let (status, wait) = (answer.status().as_u16(), asked_wait(answer.headers()));
        let mime = answer
            .headers()
            .get("content-type")
            .and_then(|mime| mime.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        let said = answer
            .body_mut()
            .with_config()
            .limit(LONGEST)
            .read_to_vec()
            .map_err(|_| Refusal::Fault(Fault::Offline))?;
        match status {
            200 => Ok((mime, said)),
            // Gövdesiz 404 sunucunun "böyle bir dosya yok" sözüdür; araya giren ağın sayfası yazı taşır.
            404 if said.is_empty() => Err(Refusal::Missing),
            _ => Err(refusal(
                status,
                &said,
                judge(status, wait, &said).err().unwrap_or(Fault::Offline),
            )),
        }
    }
}

impl Wire for Http {
    fn ask(&self, work: &str, space: Option<&str>, body: &Value) -> Result<Value, Fault> {
        let space = space.map_or(String::new(), |space| format!("?space={space}"));
        let mut answer = self
            .agent
            .post(format!("{}/api/{work}{space}", self.root))
            .header("content-type", "application/json")
            .header("x-app", VERSION)
            .header("x-person", &self.owner)
            .header("authorization", format!("Bearer {}", self.token))
            .send(body.to_string())
            .map_err(|_| Fault::Offline)?;
        let status = answer.status().as_u16();
        let wait = asked_wait(answer.headers());
        let said = answer
            .body_mut()
            .with_config()
            .limit(LONGEST)
            .read_to_vec()
            .map_err(|_| Fault::Offline)?;
        judge(status, wait, &said)
    }
}

/// Yanıtın anlamı. Yalnız sunucunun kendi sözü "oturum kapandı" ya da "alan yok" sayılır;
/// araya giren bir ağın 401'i ya da 404'ü eşitlemeyi bitirmez.
fn judge(status: u16, wait: Option<Duration>, said: &[u8]) -> Result<Value, Fault> {
    let said = read(said);
    if status == 200 {
        return said.ok_or(Fault::Offline);
    }
    let said = said.unwrap_or_default();
    let is = |kind: &str| said["kind"] == json!(kind);
    let everyone = is("dayFull");
    if status == 429 && (everyone || is("dayLimit")) {
        let wait = wait.unwrap_or(LONGEST_WAIT).min(LONGEST_DAY);
        return Err(Fault::Limit { everyone, wait });
    }
    let wait = wait.map(|wait| wait.min(LONGEST_WAIT));
    if status == 429 || status == 409 || status >= 500 {
        return Err(Fault::Busy(wait));
    }
    Err(match status {
        401 if is("signedOut") => Fault::SignedOut,
        400 if is("oldApp") => Fault::OldApp,
        404 if is("other") => Fault::OldApp,
        413 => Fault::Invalid("çok büyük".into()),
        422 if is("missing") => Fault::Missing,
        422 if is("invalid") => Fault::Invalid(said["message"].as_str().unwrap_or_default().into()),
        422 if is("notesFull") => Fault::NoRoom,
        422 if is("full") => Fault::NoSpaces,
        422 => Fault::Busy(wait),
        _ => Fault::Offline,
    })
}

/// Tarayıcının yazabildiği yarım emoji gibi tek kalmış yarımlar JSON'da geçer, burada okunamaz.
/// Bir sayfadaki böyle bir harf bütün alanın eşitlenmesini durdurmasın diye yerine `U+FFFD` konur.
pub fn read(text: &[u8]) -> Option<Value> {
    serde_json::from_slice(text)
        .ok()
        .or_else(|| serde_json::from_str(&whole(std::str::from_utf8(text).ok()?)).ok())
}

fn whole(text: &str) -> String {
    let half = |at: usize| -> Option<u32> {
        let four = text.get(at..at + 6)?.strip_prefix("\\u")?;
        u32::from_str_radix(four, 16)
            .ok()
            .filter(|code| (0xD800..0xE000).contains(code))
    };
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(found) = text[at..].find('\\') {
        let start = at + found;
        out.push_str(&text[at..start]);
        at = start;
        let taken = match (half(at), half(at + 6)) {
            (Some(first), Some(second)) if first < 0xDC00 && second >= 0xDC00 => 12,
            (Some(_), _) => {
                out.push_str("\\ufffd");
                at += 6;
                continue;
            }
            // `\\` ve öbür kaçışlar iki harftir; ikincisi yeni bir kaçışın başı sayılmaz.
            _ => 1 + text[at + 1..].chars().next().map_or(0, char::len_utf8),
        };
        out.push_str(&text[at..at + taken]);
        at += taken;
    }
    out.push_str(&text[at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_file_gets_through_a_slow_line() {
        assert_eq!(patience_for(1_000_000), PATIENCE);
        // Saniyede 125 KB (1 Mbit) yükleyen evde 25 MB.
        assert!(patience_for(25_000_000) > Duration::from_secs(25_000_000 / 125_000 + 60));
    }

    #[test]
    fn only_the_servers_own_word_ends_the_session() {
        let no = |status, said: &str| judge(status, None, said.as_bytes()).unwrap_err();
        assert_eq!(no(401, r#"{"kind":"signedOut"}"#), Fault::SignedOut);
        assert_eq!(no(401, "<html>Giriş yapın</html>"), Fault::Offline);
        assert_eq!(no(200, "<html>Otel ağı</html>"), Fault::Offline);
        assert_eq!(no(302, ""), Fault::Offline);
        assert_eq!(no(404, "<html>yok</html>"), Fault::Offline);
        assert_eq!(no(404, r#"{"kind":"other"}"#), Fault::OldApp);
        assert_eq!(no(400, r#"{"kind":"oldApp"}"#), Fault::OldApp);
        assert_eq!(no(422, r#"{"kind":"missing"}"#), Fault::Missing);
        assert_eq!(no(422, r#"{"kind":"accountFull"}"#), Fault::Busy(None));
        assert_eq!(no(422, r#"{"kind":"notesFull"}"#), Fault::NoRoom);
        assert_eq!(no(422, r#"{"kind":"full"}"#), Fault::NoSpaces);
        for status in [409, 429, 500, 502, 503, 520] {
            assert_eq!(no(status, r#"{"kind":"signedOut"}"#), Fault::Busy(None));
        }
    }

    #[test]
    fn a_finished_day_is_not_a_busy_server() {
        let hours = |count: u64| Some(Duration::from_secs(count * 60 * 60));
        let no = |wait, said: &str| judge(429, wait, said.as_bytes()).unwrap_err();
        let limit = |everyone, count| Fault::Limit {
            everyone,
            wait: hours(count).unwrap(),
        };
        assert_eq!(no(hours(9), r#"{"kind":"dayLimit"}"#), limit(false, 9));
        assert_eq!(no(hours(9), r#"{"kind":"dayFull"}"#), limit(true, 9));
        // Saçma ya da hiç söylenmemiş bekleme eşitlemeyi günlerce durdurmaz.
        assert_eq!(no(hours(900), r#"{"kind":"dayLimit"}"#), limit(false, 25));
        assert_eq!(no(None, r#"{"kind":"dayLimit"}"#), limit(false, 1));
        // Araya giren başka bir ağın 429'u günlük hak sayılmaz.
        assert_eq!(no(hours(9), "<html>yavaş</html>"), Fault::Busy(hours(1)));
    }

    #[test]
    fn half_letters_do_not_stop_the_rest() {
        let text =
            r#"{"a":"x\ud83dy","b":"\ud83d\ude00","c":"\\ud83d","d":"\udc00\ud83d\ude00\ud83d"}"#;
        assert_eq!(
            read(text.as_bytes()).unwrap(),
            json!({ "a": "x\u{fffd}y", "b": "😀", "c": "\\ud83d", "d": "\u{fffd}😀\u{fffd}" })
        );
        assert_eq!(read(b"bozuk \\"), None);
    }
}
