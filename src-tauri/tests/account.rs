//! Hesaba bağlanma, sahte sunucu ve sahte Anahtar Zinciri'yle. Gerçek sunucu kodu `tests/connect.test.ts`te denenir.

use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
use mindfern_lib::{
    cloud::account::{Cloud, State},
    plugs::{Safe, Words},
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const SECRET: &str = "GIZLIGIZLIGIZLIGIZLIGIZLIGIZLIGIZLIGIZLI-_x";
fn owner() -> String {
    "a1".repeat(32)
}
fn token() -> String {
    format!("{}.{SECRET}", owner())
}

#[derive(Default)]
struct Drawer {
    kept: Mutex<HashMap<String, String>>,
    /// "read", "write" ya da "remove": o iş olmaz.
    broken: Mutex<&'static str>,
    reads: Mutex<usize>,
}
impl Drawer {
    fn can(&self, work: &str) -> Result<(), String> {
        (*self.broken.lock().unwrap() != work)
            .then_some(())
            .ok_or_else(|| "zincir kapalı".into())
    }
}
impl Safe for Drawer {
    fn read(&self, name: &str) -> Result<Option<String>, String> {
        *self.reads.lock().unwrap() += 1;
        self.can("read")?;
        Ok(self.kept.lock().unwrap().get(name).cloned())
    }
    fn write(&self, name: &str, value: &str) -> Result<(), String> {
        self.can("write")?;
        self.kept.lock().unwrap().insert(name.into(), value.into());
        Ok(())
    }
    fn remove(&self, name: &str) -> Result<(), String> {
        self.can("remove")?;
        self.kept.lock().unwrap().remove(name);
        Ok(())
    }
}

/// Bir isteğe verilecek yanıt; `None` bağlantıyı yanıtsız kapatır.
type Reply = Option<(u16, Value)>;
type Seen = Arc<Mutex<Vec<(String, HashMap<String, String>, Value)>>>;
struct Server {
    root: String,
    seen: Seen,
    replies: Arc<Mutex<HashMap<&'static str, Reply>>>,
    /// İstek geldikten sonra, yanıttan önce çalışır.
    pause: Pause,
}
type Pause = Arc<Mutex<Option<Box<dyn Fn() + Send>>>>;
impl Server {
    fn open() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let root = format!("http://{}", listener.local_addr().unwrap());
        let seen = Seen::default();
        let good = json!({ "who": owner(), "email": "ayse@ornek.test", "token": token() });
        let replies = Arc::new(Mutex::new(HashMap::from([
            ("/auth/token", Some((200, good))),
            ("/api/me", Some((200, json!({ "who": owner() })))),
            ("/api/signOut", Some((200, Value::Null))),
        ])));
        let server = Self {
            root,
            seen: seen.clone(),
            replies: replies.clone(),
            pause: Pause::default(),
        };
        let pause = server.pause.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                serve(stream, &seen, &replies, &pause);
            }
        });
        server
    }
    fn say(&self, path: &'static str, reply: Reply) {
        self.replies.lock().unwrap().insert(path, reply);
    }
    fn paths(&self) -> Vec<String> {
        self.seen
            .lock()
            .unwrap()
            .iter()
            .map(|(path, ..)| path.clone())
            .collect()
    }
}
fn serve(
    mut stream: TcpStream,
    seen: &Seen,
    replies: &Mutex<HashMap<&'static str, Reply>>,
    pause: &Pause,
) {
    let mut bytes = Vec::new();
    let mut part = [0; 4096];
    let (head, body) = loop {
        let Ok(count @ 1..) = stream.read(&mut part) else {
            return;
        };
        bytes.extend(&part[..count]);
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let Some((head, body)) = text.split_once("\r\n\r\n") else {
            continue;
        };
        let length = head
            .lines()
            .find_map(|line| {
                line.to_lowercase()
                    .strip_prefix("content-length: ")?
                    .parse()
                    .ok()
            })
            .unwrap_or(0);
        if body.len() >= length {
            break (head.to_owned(), body.to_owned());
        }
    };
    let path = head.split(' ').nth(1).unwrap().to_owned();
    let heads = head
        .lines()
        .skip(1)
        .filter_map(|line| line.split_once(": "))
        .map(|(name, value)| (name.to_lowercase(), value.to_owned()))
        .collect();
    seen.lock()
        .unwrap()
        .push((path.clone(), heads, serde_json::from_str(&body).unwrap()));
    if let Some(pause) = &*pause.lock().unwrap() {
        pause();
    }
    let Some((status, said)) = replies
        .lock()
        .unwrap()
        .get(path.as_str())
        .cloned()
        .flatten()
    else {
        return;
    };
    let said = said.to_string();
    let _ = write!(
        stream,
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{said}",
        said.len()
    );
}

struct World {
    server: Server,
    drawer: Arc<Drawer>,
    dir: tempfile::TempDir,
    told: Arc<Mutex<Vec<State>>>,
    cloud: Arc<Cloud>,
}
fn made(dir: &Path, server: &Server, drawer: &Arc<Drawer>, told: &Arc<Mutex<Vec<State>>>) -> Cloud {
    let told = told.clone();
    Cloud::new(drawer.clone(), server.root.clone(), dir, move |state| {
        told.lock().unwrap().push(state.clone())
    })
}
fn world() -> World {
    let (server, drawer) = (Server::open(), Arc::new(Drawer::default()));
    let (dir, told) = (tempfile::tempdir().unwrap(), Arc::default());
    let cloud = Arc::new(made(dir.path(), &server, &drawer, &told));
    World {
        server,
        drawer,
        dir,
        told,
        cloud,
    }
}
impl World {
    /// Uygulama kapanıp yeniden açılmış gibi.
    fn again(&self) -> Cloud {
        made(self.dir.path(), &self.server, &self.drawer, &self.told)
    }
    fn connect(&self, said: &'static str) -> State {
        self.cloud.connect(&words(), &|url| {
            let (back, state) = back(url);
            std::thread::spawn(move || get(&format!("{back}?{said}&state={state}")));
            true
        })
    }
    fn kept(&self) -> usize {
        self.drawer.kept.lock().unwrap().len()
    }
    /// Klasördeki her dosyanın içi.
    fn disk(&self) -> String {
        std::fs::read_dir(self.dir.path())
            .unwrap()
            .map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap())
            .collect()
    }
}
fn words() -> Words {
    serde_json::from_value(json!({ "done": "Bitti", "failed": "Olmadı" })).unwrap()
}
fn field(url: &str, name: &str) -> String {
    let query = url.split_once('?').unwrap().1;
    let mut pairs = query.split('&').filter_map(|pair| pair.split_once('='));
    pairs.find(|(key, _)| *key == name).unwrap().1.to_owned()
}
fn back(url: &str) -> (String, String) {
    let port = field(url, "port");
    (
        format!("http://127.0.0.1:{port}/callback"),
        field(url, "state"),
    )
}
fn get(url: &str) -> String {
    get_as(url, None)
}
/// `host`: tarayıcının gittiğini sandığı ad.
fn get_as(url: &str, name: Option<&str>) -> String {
    let (host, path) = url
        .strip_prefix("http://")
        .unwrap()
        .split_once('/')
        .unwrap();
    let mut stream = TcpStream::connect(host).unwrap();
    let name = name.unwrap_or(host);
    write!(stream, "GET /{path} HTTP/1.1\r\nHost: {name}\r\n\r\n").unwrap();
    let mut said = String::new();
    let _ = stream.read_to_string(&mut said);
    said
}

#[test]
fn connecting_and_leaving() {
    let world = world();
    assert_eq!(world.cloud.state().state, "off");
    let opened = Mutex::new(String::new());
    let browser = Mutex::new(None);
    let state = world.cloud.connect(&words(), &|url| {
        *opened.lock().unwrap() = url.to_owned();
        let (back, state) = back(url);
        *browser.lock().unwrap() = Some(std::thread::spawn(move || {
            assert!(get(&back.replace("/callback", "/favicon.ico")).starts_with("HTTP/1.1 404"));
            assert!(get(&format!("{back}?code=sahte&state=yanlis")).starts_with("HTTP/1.1 400"));
            // Adı bu bilgisayara yönlendirilmiş yabancı bir site.
            let right = format!("{back}?code=kod.1&state={state}");
            assert!(get_as(&right, Some("kotu.test")).starts_with("HTTP/1.1 404"));
            assert!(get(&right).contains("Bitti"));
        }));
        true
    });
    assert_eq!(
        (state.state, state.email.as_deref(), state.problem),
        ("on", Some("ayse@ornek.test"), None)
    );
    browser.into_inner().unwrap().unwrap().join().unwrap();
    let url = opened.into_inner().unwrap();
    assert!(url.starts_with(&format!("{}/auth/app?", world.server.root)));
    let told = world.told.lock().unwrap().clone();
    assert_eq!(told[0].state, "waiting");
    assert_eq!(told[0].code.as_ref().unwrap().len(), 4);
    {
        // Yanlış `state` ile gelen kod sunucuya hiç gitmedi; giden `verifier` sayfadaki sözü tutar.
        let seen = world.server.seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        let (_, heads, body) = &seen[0];
        assert_eq!(body["code"], "kod.1");
        let verifier = body["verifier"].as_str().unwrap();
        assert_eq!(
            BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(verifier)),
            field(&url, "challenge")
        );
        assert!(!url.contains(verifier));
        assert_eq!(heads["x-app"], "1");
        for name in ["origin", "cookie", "authorization"] {
            assert!(!heads.contains_key(name));
        }
    }
    // Belirteç yalnız Zincir'dedir.
    assert_eq!(world.drawer.kept.lock().unwrap()["cloud:session"], token());
    assert!(world.disk().contains("ayse@ornek.test") && !world.disk().contains(SECRET));
    // Bağlıyken yeniden bağlanılmaz.
    let again = world
        .cloud
        .connect(&words(), &|_| panic!("tarayıcı açılmamalı"));
    assert_eq!(again.state, "on");

    let reopened = world.again();
    assert_eq!(reopened.state().email.as_deref(), Some("ayse@ornek.test"));
    assert_eq!(reopened.leave().state, "off");
    assert_eq!(world.kept(), 0);
    assert_eq!(world.disk(), "");
    {
        let seen = world.server.seen.lock().unwrap();
        let (path, heads, _) = seen.last().unwrap();
        assert_eq!(path, "/api/signOut");
        assert_eq!(heads["authorization"], format!("Bearer {}", token()));
        assert_eq!(heads["x-person"], owner());
    }
    let all = format!("{:?}", world.told.lock().unwrap());
    assert!(!all.contains(SECRET) && !all.contains(&owner()));
}

#[test]
fn nothing_is_read_from_the_keychain_until_connected() {
    let world = world();
    world.cloud.check();
    world.cloud.leave();
    world.again().check();
    assert_eq!(*world.drawer.reads.lock().unwrap(), 0);
    assert!(world.server.paths().is_empty());
}

#[test]
fn a_failed_try_leaves_nothing_behind() {
    let world = world();
    for (said, problem) in [
        ("error=access_denied", "declined"),
        ("error=not_allowed", "denied"),
        ("error=failed", "other"),
    ] {
        let state = world.connect(said);
        assert_eq!((state.state, state.problem), ("off", Some(problem)));
    }
    assert!(world.server.paths().is_empty());
    let other = "b2".repeat(32);
    let good = json!({ "who": owner(), "email": "a@ornek.test", "token": token() });
    let with = |name: &str, value: Value| {
        let mut said = good.clone();
        said[name] = value;
        Some((200, said))
    };
    for (reply, problem) in [
        (Some((401, json!({ "kind": "signedOut" }))), "other"),
        (Some((400, json!({ "kind": "oldApp" }))), "oldApp"),
        (Some((500, Value::Null)), "other"),
        (None, "offline"),
        // Başka hesabın, bozuk ya da başlığa satır sokan belirteç.
        (with("who", json!(other)), "other"),
        (with("token", json!("x")), "other"),
        (
            with(
                "token",
                json!(format!("{}.{}\r\n", owner(), "A".repeat(41))),
            ),
            "other",
        ),
        (with("email", json!("")), "other"),
    ] {
        world.server.say("/auth/token", reply);
        let state = world.connect("code=k");
        assert_eq!((state.state, state.problem), ("off", Some(problem)));
        assert_eq!((world.kept(), world.disk()), (0, String::new()));
    }
    let state = world.cloud.connect(&words(), &|_| false);
    assert_eq!((state.state, state.problem), ("off", Some("other")));
}

#[test]
fn a_session_that_cannot_be_kept_is_given_back() {
    let world = world();
    *world.drawer.broken.lock().unwrap() = "write";
    let state = world.connect("code=k");
    assert_eq!((state.state, state.problem), ("off", Some("chain")));
    assert_eq!(world.server.paths(), ["/auth/token", "/api/signOut"]);
    assert_eq!(world.disk(), "");
    // Diske yazılamazsa Zincir'dekine de yer kalmaz.
    *world.drawer.broken.lock().unwrap() = "";
    std::fs::create_dir(world.dir.path().join("hesap.yeni")).unwrap();
    assert_eq!(world.connect("code=k").state, "off");
    assert_eq!(world.kept(), 0);
    assert_eq!(world.server.paths().last().unwrap(), "/api/signOut");
}

#[test]
fn waiting_can_be_stopped() {
    let world = world();
    let cloud = world.cloud.clone();
    let waiting = std::thread::spawn(move || cloud.connect(&words(), &|_| true));
    let since = Instant::now();
    while world.cloud.state().state != "waiting" {
        assert!(since.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(5));
    }
    // İkinci pencere ikinci bir deneme başlatmaz.
    let second = world
        .cloud
        .connect(&words(), &|_| panic!("tarayıcı açılmamalı"));
    assert_eq!(second.state, "waiting");
    world.cloud.stop();
    let state = waiting.join().unwrap();
    assert_eq!(
        (state.state, state.problem, state.code),
        ("off", None, None)
    );
    // Tam kod çevrilirken vazgeçilirse alınan oturum saklanmaz, geri verilir.
    assert!(world.server.paths().is_empty());
    let (cloud, seen) = (world.cloud.clone(), world.server.seen.clone());
    *world.server.pause.lock().unwrap() = Some(Box::new(move || {
        if seen.lock().unwrap().len() == 1 {
            cloud.stop();
        }
    }));
    let state = world.connect("code=k");
    assert_eq!(
        (state.state, state.problem, world.kept(), world.disk()),
        ("off", None, 0, String::new())
    );
    assert_eq!(world.server.paths(), ["/auth/token", "/api/signOut"]);
}

#[test]
fn signing_out_elsewhere_is_noticed_but_a_bad_network_is_not() {
    let world = world();
    world.connect("code=k");
    assert_eq!(world.cloud.check().state, "on");
    for reply in [
        None,
        Some((500, json!({ "kind": "other" }))),
        Some((503, Value::Null)),
        // Otel ağının giriş kapısı.
        Some((401, Value::Null)),
        Some((302, Value::Null)),
    ] {
        world.server.say("/api/me", reply);
        assert_eq!(world.cloud.check().state, "on");
        assert_eq!(world.kept(), 1);
    }
    world
        .server
        .say("/api/me", Some((400, json!({ "kind": "oldApp" }))));
    let state = world.cloud.check();
    assert_eq!((state.state, state.problem), ("on", Some("oldApp")));
    world
        .server
        .say("/api/me", Some((401, json!({ "kind": "signedOut" }))));
    let state = world.cloud.check();
    assert_eq!(
        (state.state, state.email.as_deref(), world.kept()),
        ("out", Some("ayse@ornek.test"), 0)
    );
    // Yeniden açılınca da bilinir; Zincir'e ve sunucuya sorulmaz.
    let count = world.server.paths().len();
    let reopened = world.again();
    assert_eq!(reopened.check().state, "out");
    assert_eq!(world.server.paths().len(), count);
    // Yeniden bağlanılır.
    assert_eq!(world.connect("code=k").state, "on");
    assert_eq!(world.kept(), 1);
    // Zincir'den elle silinmişse de yeniden bağlanması istenir.
    world.drawer.kept.lock().unwrap().clear();
    assert_eq!(world.cloud.check().state, "out");
    assert_eq!(world.cloud.leave().state, "off");
}

#[test]
fn leaving_offline_still_forgets_the_session_here() {
    let world = world();
    for (reply, broken, problem) in [
        (None, "", Some("left")),
        (Some((500, Value::Null)), "", Some("left")),
        (Some((401, json!({ "kind": "signedOut" }))), "", None),
        (Some((200, Value::Null)), "read", Some("left")),
    ] {
        world.connect("code=k");
        world.server.say("/api/signOut", reply);
        *world.drawer.broken.lock().unwrap() = broken;
        let state = world.cloud.leave();
        assert_eq!((state.state, state.problem), ("off", problem));
        assert_eq!((world.kept(), world.disk()), (0, String::new()));
        *world.drawer.broken.lock().unwrap() = "";
    }
}
