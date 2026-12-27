//! Sunucuyla konuşma. Eşitleme yalnız [`Wire`]ı görür; sınamada yerine sahtesi geçer.

use serde_json::{json, Value};
use std::time::Duration;

/// Sunucuyla konuşmanın sürümü (`server/src/door.ts`).
pub(super) const VERSION: &str = "1";
/// Bir içerik en çok 7,5 MB'tır; yanıta birkaçı birden girebilir.
const LONGEST: u64 = 64 * 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(120);
/// Sunucunun istediği bekleme bundan uzunsa buna indirilir; saçma bir başlık eşitlemeyi günlerce durdurmasın.
const LONGEST_WAIT: u64 = 60 * 60;

/// İstek neden olmadı?
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fault {
    /// Sunucuya ulaşılamadı ya da yanıt sunucunun değildi (otel ağının giriş sayfası gibi).
    Offline,
    /// Sunucu şimdi yapamıyor: 429, 409, 5xx. Beklenecek süreyi söylemiş olabilir.
    Busy(Option<Duration>),
    /// Oturum kapanmış.
    SignedOut,
    /// Sunucu bu sürümle konuşmuyor ya da bu işi tanımıyor.
    OldApp,
    /// Alan yok ya da tanınan alan değil.
    Missing,
    /// İstek kurala uymuyor; aynısı yeniden denenmez.
    Invalid(String),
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
        let wait = answer
            .headers()
            .get("retry-after")
            .and_then(|wait| wait.to_str().ok()?.parse().ok())
            .map(|seconds: u64| Duration::from_secs(seconds.min(LONGEST_WAIT)));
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
    if status == 429 || status == 409 || status >= 500 {
        return Err(Fault::Busy(wait));
    }
    let said = said.unwrap_or_default();
    let is = |kind: &str| said["kind"] == json!(kind);
    Err(match status {
        401 if is("signedOut") => Fault::SignedOut,
        400 if is("oldApp") => Fault::OldApp,
        404 if is("other") => Fault::OldApp,
        413 => Fault::Invalid("çok büyük".into()),
        422 if is("missing") => Fault::Missing,
        422 if is("invalid") => {
            Fault::Invalid(said["message"].as_str().unwrap_or_default().into())
        }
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
        assert_eq!(no(422, r#"{"kind":"full"}"#), Fault::Busy(None));
        for status in [409, 429, 500, 502, 503, 520] {
            assert_eq!(no(status, r#"{"kind":"signedOut"}"#), Fault::Busy(None));
        }
    }

    #[test]
    fn half_letters_do_not_stop_the_rest() {
        let text = r#"{"a":"x\ud83dy","b":"\ud83d\ude00","c":"\\ud83d","d":"\udc00\ud83d\ude00\ud83d"}"#;
        assert_eq!(
            read(text.as_bytes()).unwrap(),
            json!({ "a": "x\u{fffd}y", "b": "😀", "c": "\\ud83d", "d": "\u{fffd}😀\u{fffd}" })
        );
        assert_eq!(read(b"bozuk \\"), None);
    }
}
