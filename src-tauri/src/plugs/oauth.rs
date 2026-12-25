//! Tarayıcıdan giriş (OAuth 2.1). Sunucu, giriş yerini kendi bildirir; her giriş için Mindfern
//! yeniden kaydolur, bu bilgisayarda rastgele bir kapıda yanıtı bekler ve PKCE kullanır.

use super::{
    hold,
    web::{agent, lost},
    Result, Trouble, Vault,
};
use crate::assistant::{custom, secret as random};
use base64::prelude::{Engine, BASE64_STANDARD, BASE64_URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const PATIENCE: Duration = Duration::from_secs(20);
/// Kullanıcının tarayıcıda işini bitirmesi için beklenen süre.
const SIGNING: Duration = Duration::from_secs(300);
/// Süresi bu kadar kalan giriş önceden yenilenir.
const EARLY: u64 = 120;

/// Alınmış giriş ve onu yenilemek için gerekenler.
#[derive(Clone, Serialize, Deserialize)]
pub struct Grant {
    /// Yalnız bu giriş yerinde geçerlidir.
    issuer: String,
    token_url: String,
    revoke_url: Option<String>,
    resource: String,
    client: String,
    client_secret: Option<String>,
    method: String,
    access: String,
    refresh: Option<String>,
    until: Option<u64>,
    pub scope: Option<String>,
}

impl Grant {
    pub fn words(&self) -> impl Iterator<Item = String> + '_ {
        [
            Some(&self.access),
            self.refresh.as_ref(),
            self.client_secret.as_ref(),
        ]
        .into_iter()
        .flatten()
        .cloned()
    }
}

/// Giriş bitince tarayıcıda görünen yazılar.
#[derive(Clone, Deserialize)]
pub struct Words {
    pub done: String,
    pub failed: String,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// `WWW-Authenticate` başlığındaki bir değer.
pub fn part(text: &str, name: &str) -> Option<String> {
    let mut at = 0;
    while let Some(found) = text[at..].find(name) {
        let start = at + found;
        at = start + name.len();
        let before = text[..start].chars().next_back();
        if before.is_some_and(|one| one.is_ascii_alphanumeric() || one == '_' || one == '-') {
            continue;
        }
        let Some(rest) = text[at..].trim_start().strip_prefix('=') else {
            continue;
        };
        let rest = rest.trim_start();
        return Some(match rest.strip_prefix('"') {
            Some(quoted) => quoted.split('"').next().unwrap_or_default().to_owned(),
            None => rest.split([',', ' ']).next().unwrap_or_default().to_owned(),
        });
    }
    None
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let code = (bytes[at] == b'%')
            .then(|| text.get(at + 1..at + 3))
            .flatten()
            .and_then(|code| u8::from_str_radix(code, 16).ok());
        out.push(match (code, bytes[at]) {
            (Some(code), _) => code,
            (None, b'+') => b' ',
            (None, byte) => byte,
        });
        at += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn form(fields: &[(&str, &str)]) -> String {
    let all: Vec<_> = fields
        .iter()
        .map(|(name, value)| format!("{name}={}", encode(value)))
        .collect();
    all.join("&")
}

/// Şifresiz de ulaşılabilen, yani yakındaki bir adres mi?
fn is_near(url: &str) -> bool {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    custom(&format!("http://{rest}")).is_ok()
}

/// Sunucunun gösterdiği adres. İnternetteki sunucu bizi ev ağındaki bir yere yollayamaz.
fn allowed(url: &str, near: bool) -> Result<()> {
    let plain = url.is_ascii()
        && !url.contains(|one: char| one.is_control() || one.is_whitespace() || one == '#');
    if plain && custom(url).is_ok() && (near || !is_near(url)) {
        Ok(())
    } else {
        Err(Trouble::new("noSignIn", url))
    }
}

/// Adresin sunucusu ve yolu.
fn split(url: &str) -> (String, String) {
    let Ok(uri) = url.parse::<ureq::http::Uri>() else {
        return Default::default();
    };
    let host = uri
        .authority()
        .map_or("", |one| one.as_str())
        .to_lowercase();
    let root = format!("{}://{host}", uri.scheme_str().unwrap_or_default());
    (root, uri.path().trim_end_matches('/').to_owned())
}

/// Bilgi belgesi. Yoksa ya da okunamıyorsa boş döner; sıradaki yere bakılır.
fn document(url: &str, near: bool) -> Result<Option<Value>> {
    allowed(url, near)?;
    let request = agent().get(url).header("accept", "application/json");
    let answer = request
        .config()
        .timeout_global(Some(PATIENCE))
        .build()
        .call();
    let mut answer = answer.map_err(|error| lost(&error))?;
    if answer.status().as_u16() != 200 {
        return Ok(None);
    }
    let body = answer
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_vec();
    Ok(body
        .ok()
        .and_then(|body| serde_json::from_slice(&body).ok()))
}

fn first(urls: &[String], near: bool, fits: impl Fn(&Value) -> bool) -> Result<Option<Value>> {
    for url in urls {
        if let Some(found) = document(url, near)?.filter(&fits) {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

/// Giriş yerinin adresleri ve sunucunun tam adı.
struct Door {
    issuer: String,
    must_say_issuer: bool,
    authorize: String,
    token: String,
    register: String,
    revoke: Option<String>,
    methods: Vec<String>,
    resource: String,
    scope: Option<String>,
}

fn texts(value: &Value) -> Option<Vec<String>> {
    let list = value.as_array()?.iter();
    Some(list.filter_map(Value::as_str).map(str::to_owned).collect())
}

fn discover(url: &str, challenge: Option<&str>, near: bool) -> Result<Door> {
    let none = || Trouble::bare("noSignIn");
    let (root, path) = split(url);
    let pointed = challenge.and_then(|text| part(text, "resource_metadata"));
    let places = match pointed {
        Some(place) => vec![place],
        None if path.is_empty() => vec![format!("{root}/.well-known/oauth-protected-resource")],
        None => vec![
            format!("{root}/.well-known/oauth-protected-resource{path}"),
            format!("{root}/.well-known/oauth-protected-resource"),
        ],
    };
    let about =
        first(&places, near, |one| one["authorization_servers"].is_array())?.ok_or_else(none)?;
    // Belge başka bir sunucuyu anlatıyorsa alınan giriş oraya ait olurdu.
    let resource = about["resource"].as_str().ok_or_else(none)?.to_owned();
    let (its_root, its_path) = split(&resource);
    let inside = path == its_path || path.starts_with(&format!("{its_path}/"));
    if its_root != root || !inside {
        return Err(Trouble::new("noSignIn", resource));
    }
    let issuer = about["authorization_servers"][0]
        .as_str()
        .ok_or_else(none)?;
    allowed(issuer, near)?;
    let (host, tenant) = split(issuer);
    let mut places = vec![
        format!("{host}/.well-known/oauth-authorization-server{tenant}"),
        format!("{host}/.well-known/openid-configuration{tenant}"),
    ];
    if !tenant.is_empty() {
        places.push(format!("{host}{tenant}/.well-known/openid-configuration"));
    }
    let same = |one: &Value| {
        let said = one["issuer"].as_str().unwrap_or_default();
        said.trim_end_matches('/') == issuer.trim_end_matches('/')
    };
    let door = first(&places, near, same)?.ok_or_else(none)?;
    let challenges = texts(&door["code_challenge_methods_supported"]).unwrap_or_default();
    if !challenges.iter().any(|one| one == "S256") {
        return Err(Trouble::new("noSignIn", "PKCE S256"));
    }
    let place = |name: &str| -> Result<Option<String>> {
        let Some(url) = door[name].as_str() else {
            return Ok(None);
        };
        allowed(url, near)?;
        Ok(Some(url.to_owned()))
    };
    let asked = challenge.and_then(|text| part(text, "scope"));
    let mut scope: Vec<String> = match asked {
        Some(asked) => asked.split(' ').map(str::to_owned).collect(),
        None => texts(&about["scopes_supported"]).unwrap_or_default(),
    };
    let known = texts(&door["scopes_supported"]).unwrap_or_default();
    // Yenileme anahtarı için; yoksa kullanıcı sık sık yeniden giriş yapar.
    if !scope.is_empty()
        && known.iter().any(|one| one == "offline_access")
        && !scope.iter().any(|one| one == "offline_access")
    {
        scope.push("offline_access".into());
    }
    Ok(Door {
        issuer: door["issuer"].as_str().unwrap_or_default().to_owned(),
        must_say_issuer: door["authorization_response_iss_parameter_supported"] == json!(true),
        authorize: place("authorization_endpoint")?.ok_or_else(none)?,
        token: place("token_endpoint")?.ok_or_else(none)?,
        register: place("registration_endpoint")?.ok_or_else(|| Trouble::bare("noRegister"))?,
        revoke: place("revocation_endpoint").unwrap_or_default(),
        methods: texts(&door["token_endpoint_auth_methods_supported"]).unwrap_or_default(),
        resource,
        scope: (!scope.is_empty()).then(|| scope.join(" ")),
    })
}

struct Client {
    id: String,
    secret: Option<String>,
    method: String,
}

fn register(door: &Door, back: &str) -> Result<Client> {
    let wanted = ["none", "client_secret_post", "client_secret_basic"]
        .into_iter()
        .find(|one| door.methods.iter().any(|known| known == one))
        .unwrap_or("none");
    let mut body = json!({
        "client_name": "Mindfern",
        "redirect_uris": [back],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": wanted,
        "application_type": "native",
    });
    if let Some(scope) = &door.scope {
        body["scope"] = json!(scope);
    }
    let request = agent()
        .post(&door.register)
        .header("content-type", "application/json")
        .header("accept", "application/json");
    let answer = request
        .config()
        .timeout_global(Some(PATIENCE))
        .build()
        .send(body.to_string());
    let mut answer = answer.map_err(|error| lost(&error))?;
    let read = answer
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_vec();
    let said: Value = read
        .ok()
        .and_then(|body| serde_json::from_slice(&body).ok())
        .unwrap_or_default();
    match said["client_id"].as_str() {
        Some(id) if answer.status().is_success() => Ok(Client {
            id: id.to_owned(),
            secret: said["client_secret"].as_str().map(str::to_owned),
            method: said["token_endpoint_auth_method"]
                .as_str()
                .unwrap_or(wanted)
                .to_owned(),
        }),
        _ => Err(Trouble::new(
            "noRegister",
            said["error_description"].as_str().unwrap_or_default(),
        )),
    }
}

/// Belirteç adresine sorar. Reddin nedeni `error` alanından okunur.
fn tokens(url: &str, client: &Client, fields: &[(&str, &str)]) -> Result<Value> {
    let mut fields = fields.to_vec();
    let mut request = agent()
        .post(url)
        .header("content-type", "application/x-www-form-urlencoded")
        .header("accept", "application/json");
    match (client.method.as_str(), &client.secret) {
        ("client_secret_basic", Some(secret)) => {
            let pair = format!("{}:{}", encode(&client.id), encode(secret));
            request = request.header(
                "authorization",
                format!("Basic {}", BASE64_STANDARD.encode(pair)),
            );
        }
        ("client_secret_post", Some(secret)) => {
            fields.extend([("client_id", client.id.as_str()), ("client_secret", secret)])
        }
        _ => fields.push(("client_id", &client.id)),
    }
    let answer = request
        .config()
        .timeout_global(Some(PATIENCE))
        .build()
        .send(form(&fields));
    let mut answer = answer.map_err(|error| lost(&error))?;
    let read = answer
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_vec();
    let said: Value = read
        .ok()
        .and_then(|body| serde_json::from_slice(&body).ok())
        .unwrap_or_default();
    let status = answer.status().as_u16();
    if status == 200 {
        return Ok(said);
    }
    // Yanıtın geri kalanı sır taşıyabilir; yalnız bilinen hata adı alınır.
    let error = said["error"].as_str().unwrap_or_default();
    let kind = match error {
        "invalid_grant" | "invalid_client" | "unauthorized_client" => "signIn",
        _ if status == 429 || status >= 500 => "busy",
        _ => "said",
    };
    Err(Trouble::new(kind, error))
}

/// Yanıttaki belirteci girişe yazar.
fn fill(grant: &mut Grant, said: &Value) -> Result<()> {
    let plain = |text: &&str| !text.is_empty() && text.chars().all(|one| one.is_ascii_graphic());
    let kind = said["token_type"].as_str().unwrap_or("bearer");
    let access = said["access_token"].as_str().filter(plain);
    let access = access
        .filter(|_| kind.eq_ignore_ascii_case("bearer"))
        .ok_or_else(|| Trouble::bare("broken"))?;
    grant.access = access.to_owned();
    // Yenileme anahtarı her seferinde değişebilir; gelmediyse eskisi geçerlidir.
    if let Some(refresh) = said["refresh_token"].as_str() {
        grant.refresh = Some(refresh.to_owned());
    }
    grant.until = said["expires_in"]
        .as_u64()
        .map(|time| now().saturating_add(time));
    if let Some(scope) = said["scope"].as_str() {
        grant.scope = Some(scope.to_owned());
    }
    Ok(())
}

/// Saklı anahtar; ağa çıkmaz.
pub fn known(vault: &Vault) -> Result<Option<String>> {
    let secret = hold(&vault.secret);
    Ok(secret
        .key
        .clone()
        .or_else(|| secret.grant.as_ref().map(|grant| grant.access.clone())))
}

/// İstekle gidecek anahtar. `refused` geri çevrilmiş olandır; süresi dolan giriş yenilenir.
pub fn bearer(vault: &Vault, refused: Option<&str>) -> Result<Option<String>> {
    // Kilit yenileme bitene kadar tutulur: aynı yenileme anahtarı iki kez kullanılmaz.
    let mut secret = hold(&vault.secret);
    if let Some(key) = &secret.key {
        return Ok(Some(key.clone()));
    }
    let Some(grant) = &secret.grant else {
        return Ok(None);
    };
    let old = grant.until.is_some_and(|until| until <= now() + EARLY)
        || refused == Some(grant.access.as_str());
    let Some(refresh) = grant.refresh.clone().filter(|_| old) else {
        return Ok(Some(grant.access.clone()));
    };
    let client = Client {
        id: grant.client.clone(),
        secret: grant.client_secret.clone(),
        method: grant.method.clone(),
    };
    let fields = [
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh.as_str()),
        ("resource", grant.resource.as_str()),
    ];
    let mut next = secret.clone();
    let said = match tokens(&grant.token_url, &client, &fields) {
        Err(error) if error.kind == "signIn" => {
            next.grant = None;
            vault.save(&next)?;
            *secret = next;
            return Err(Trouble::bare("signIn"));
        }
        // Erken yenileme olmadıysa eski giriş hâlâ geçerlidir.
        Err(_) if refused.is_none() && grant.until.is_some_and(|until| until > now()) => {
            return Ok(Some(grant.access.clone()));
        }
        said => said?,
    };
    let fresh = next.grant.as_mut().expect("az önce okundu");
    fill(fresh, &said)?;
    let access = fresh.access.clone();
    let saved = vault.save(&next);
    *secret = next;
    saved.map(|()| Some(access))
}

/// Tarayıcıdan girişin tamamı. `open` yalnız kullanıcı düğmeye bastığı için çağrılır.
pub fn sign_in(
    url: &str,
    challenge: Option<&str>,
    before: Option<&str>,
    words: &Words,
    open: &dyn Fn(&str) -> bool,
    stop: &AtomicBool,
) -> Result<Grant> {
    let mut door = discover(url, challenge, is_near(url))?;
    // Önceden verilmiş yetkiler, yenisi istenirken kaybolmasın.
    if let (Some(scope), Some(before)) = (&mut door.scope, before) {
        for one in before.split(' ').filter(|one| !one.is_empty()) {
            if !scope.split(' ').any(|known| known == one) {
                *scope = format!("{scope} {one}");
            }
        }
    }
    let other = |error: &dyn std::fmt::Display| Trouble::new("other", error);
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| other(&error))?;
    listener
        .set_nonblocking(true)
        .map_err(|error| other(&error))?;
    let host = listener
        .local_addr()
        .map_err(|error| other(&error))?
        .to_string();
    let back = format!("http://{host}/callback");
    let client = register(&door, &back)?;
    if stop.load(SeqCst) {
        return Err(Trouble::bare("stopped"));
    }
    let (state, verifier) = match (random(), random()) {
        (Ok(state), Ok(verifier)) => (state, verifier),
        _ => return Err(Trouble::bare("other")),
    };
    let proof = BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
    let mut fields = vec![
        ("response_type", "code"),
        ("client_id", client.id.as_str()),
        ("redirect_uri", back.as_str()),
        ("code_challenge", proof.as_str()),
        ("code_challenge_method", "S256"),
        ("state", state.as_str()),
        ("resource", door.resource.as_str()),
    ];
    if let Some(scope) = &door.scope {
        fields.push(("scope", scope));
    }
    let joint = if door.authorize.contains('?') {
        '&'
    } else {
        '?'
    };
    if !open(&format!("{}{joint}{}", door.authorize, form(&fields))) {
        return Err(Trouble::bare("other"));
    }
    let code = catch(&listener, &host, &state, &door, words, stop)?;
    let fields = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", back.as_str()),
        ("code_verifier", verifier.as_str()),
        ("resource", door.resource.as_str()),
    ];
    let said = tokens(&door.token, &client, &fields).map_err(|error| match error.kind {
        "signIn" => Trouble {
            kind: "said",
            ..error
        },
        _ => error,
    })?;
    let mut grant = Grant {
        issuer: door.issuer,
        token_url: door.token,
        revoke_url: door.revoke,
        resource: door.resource,
        client: client.id,
        client_secret: client.secret,
        method: client.method,
        access: String::new(),
        refresh: None,
        until: None,
        scope: door.scope,
    };
    fill(&mut grant, &said)?;
    Ok(grant)
}

/// Tarayıcının geri getirdiği kodu bekler. Başka istekler beklemeyi bozmaz.
fn catch(
    listener: &TcpListener,
    host: &str,
    state: &str,
    door: &Door,
    words: &Words,
    stop: &AtomicBool,
) -> Result<String> {
    let end = Instant::now() + SIGNING;
    loop {
        if stop.load(SeqCst) {
            return Err(Trouble::bare("stopped"));
        }
        if Instant::now() >= end {
            return Err(Trouble::bare("slow"));
        }
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(50));
            continue;
        };
        let Some(query) = asked(&mut stream, host) else {
            answer(&mut stream, "404 Not Found", "");
            continue;
        };
        let value = |name: &str| {
            let mut pairs = query.split('&').filter_map(|pair| pair.split_once('='));
            pairs
                .find(|(key, _)| *key == name)
                .map(|(_, value)| decode(value))
        };
        if value("state").as_deref() != Some(state) {
            answer(&mut stream, "400 Bad Request", &words.failed);
            continue;
        }
        let issuer = value("iss");
        let right = match &issuer {
            Some(issuer) => *issuer == door.issuer,
            None => !door.must_say_issuer,
        };
        let code = value("code").filter(|code| !code.is_empty());
        let result = match code {
            _ if !right => Err(Trouble::new("noSignIn", "iss")),
            Some(code) => Ok(code),
            None if value("error").as_deref() == Some("access_denied") => {
                Err(Trouble::bare("declined"))
            }
            None => Err(Trouble::new(
                "said",
                value("error_description")
                    .or(value("error"))
                    .unwrap_or_default(),
            )),
        };
        let said = if result.is_ok() {
            &words.done
        } else {
            &words.failed
        };
        answer(&mut stream, "200 OK", said);
        return result;
    }
}

/// Beklenen adrese gelen isteğin soru kısmı.
fn asked(stream: &mut TcpStream, host: &str) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let since = Instant::now();
    let mut head = Vec::new();
    let mut part = [0; 2048];
    while !head.windows(4).any(|end| end == b"\r\n\r\n") {
        let count = stream.read(&mut part).ok()?;
        head.extend(&part[..count]);
        if count == 0 || head.len() > 16 * 1024 || since.elapsed() > Duration::from_secs(5) {
            return None;
        }
    }
    let head = String::from_utf8(head).ok()?;
    let mut lines = head.split("\r\n");
    let target = lines.next()?.strip_prefix("GET ")?.split(' ').next()?;
    let ours = lines.any(|line| {
        line.split_once(':')
            .is_some_and(|(name, value)| name.eq_ignore_ascii_case("host") && value.trim() == host)
    });
    let query = target.strip_prefix("/callback?")?;
    ours.then(|| query.to_owned())
}

fn answer(stream: &mut TcpStream, status: &str, said: &str) {
    let said = said.replace('&', "&amp;").replace('<', "&lt;");
    let body = format!("<!doctype html><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"light dark\"><title>Mindfern</title><p style=\"font:18px system-ui;margin:20vh auto;max-width:30em;text-align:center\">{said}</p>");
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\ncontent-security-policy: default-src 'none'; style-src 'unsafe-inline'\r\nconnection: close\r\n\r\n{body}",
        body.len()
    );
}

/// Çıkışta sunucuya girişin bittiği söylenir; söylenemezse de yerelde silinmiştir.
pub fn revoke(grant: Grant) {
    let Some(url) = grant.revoke_url else { return };
    let client = Client {
        id: grant.client,
        secret: grant.client_secret,
        method: grant.method,
    };
    let token = grant.refresh.unwrap_or(grant.access);
    std::thread::spawn(move || {
        let _ = tokens(&url, &client, &[("token", token.as_str())]);
    });
}
