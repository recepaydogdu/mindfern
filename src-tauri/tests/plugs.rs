//! Eklenti istemcisi, bu bilgisayardaki sahte sunucularla denenir. Anahtar Zinciri'ne dokunulmaz.

use mindfern_lib::plugs::{Has, Kind, Plugs, Safe, Server};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering::SeqCst},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

#[derive(Default)]
struct Drawer(Mutex<HashMap<String, String>>);
impl Safe for Drawer {
    fn read(&self, name: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(name).cloned())
    }
    fn write(&self, name: &str, value: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(name.into(), value.into());
        Ok(())
    }
    fn remove(&self, name: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(name);
        Ok(())
    }
}

fn plugs() -> (Arc<Plugs>, Arc<Drawer>) {
    let drawer = Arc::new(Drawer::default());
    let program = PathBuf::from(env!("CARGO_BIN_EXE_mindfern"));
    (Arc::new(Plugs::new(drawer.clone(), program)), drawer)
}

fn until(what: &str, done: impl Fn() -> bool) {
    let since = Instant::now();
    while !done() {
        assert!(since.elapsed() < Duration::from_secs(10), "{what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

// ---- Komut ----

/// Windows'ta yolun üstündeki Python kullanılır.
const PYTHON: &str = if cfg!(windows) {
    "python"
} else {
    "/usr/bin/python3"
};

const FAKE: &str = r#"
import json, os, subprocess, sys, time
mode, place = sys.argv[1], sys.argv[2]
open(os.path.join(place, 'pid'), 'a').write(str(os.getpid()) + '\n')
def say(value):
    sys.stdout.write(json.dumps(value) + '\n'); sys.stdout.flush()
print('sunucu hazırlanıyor', flush=True)
if mode == 'child':
    child = subprocess.Popen(['/bin/sleep', '600'])
    open(os.path.join(place, 'child'), 'w').write(str(child.pid))
ready = False
while True:
    line = sys.stdin.readline()
    if not line:
        if mode == 'stubborn':
            import signal; signal.signal(signal.SIGTERM, signal.SIG_IGN); time.sleep(600)
        break
    ask = json.loads(line)
    open(os.path.join(place, 'log'), 'a').write(line)
    if 'method' not in ask: continue
    method, id = ask['method'], ask.get('id')
    def done(result): say({'jsonrpc': '2.0', 'id': id, 'result': result})
    def fail(code, text, data=None): say({'jsonrpc': '2.0', 'id': id, 'error': {'code': code, 'message': text, 'data': data}})
    if method == 'server/discover':
        if mode == 'modern': done({'resultType': 'complete', 'supportedVersions': ['2026-07-28'], 'capabilities': {}})
        elif mode == 'future': fail(-32022, 'no', {'supported': ['2030-01-01']})
        elif mode == 'fragile': sys.exit(1)
        else: fail(-32601, 'unknown')
    elif method == 'initialize':
        if mode == 'crash': sys.stderr.write('gizli-deger-1 yanlış\n'); sys.exit(3)
        done({'protocolVersion': '1999-01-01' if mode == 'old' else '2025-06-18', 'capabilities': {}, 'serverInfo': {'name': 'x', 'version': '1'}})
    elif method == 'notifications/initialized': ready = True
    elif method == 'tools/list':
        assert ready or mode == 'modern'
        tools = [{'name': n, 'description': n, 'inputSchema': {'type': 'object', 'properties': {}}, 'annotations': {'readOnlyHint': n == 'env'}} for n in ('echo', 'env', 'hang', 'die', 'big', 'flood', 'args')]
        if mode == 'loop': done({'tools': tools, 'nextCursor': 'same'})
        elif ask['params'].get('cursor') == 'two': done({'tools': tools[1:]})
        else: done({'tools': tools[:1], 'nextCursor': 'two'})
    elif method == 'tools/call':
        name, args = ask['params']['name'], ask['params']['arguments']
        if name == 'echo':
            say({'jsonrpc': '2.0', 'id': 'theirs', 'method': 'ping'})
            say({'jsonrpc': '2.0', 'id': 'sample', 'method': 'sampling/createMessage', 'params': {}})
            done({'content': [{'type': 'text', 'text': json.dumps(args, ensure_ascii=False)}]})
        elif name == 'env': done({'content': [{'type': 'text', 'text': json.dumps(dict(os.environ))}]})
        elif name == 'args': done({'content': [{'type': 'text', 'text': json.dumps(sys.argv[3:])}]})
        elif name == 'die': sys.exit(9)
        elif name == 'big': sys.stdout.write('x' * (9 * 1024 * 1024) + '\n'); sys.stdout.flush()
"#;

fn fake(mode: &str, more: &[&str]) -> (Server, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("fake.py");
    let text = if cfg!(windows) {
        let sleep = "[sys.executable, '-c', 'import time; time.sleep(600)']";
        FAKE.replace("['/bin/sleep', '600']", sleep)
    } else {
        FAKE.to_owned()
    };
    std::fs::write(&script, text).unwrap();
    // Windows'ta Python'un öntanımlı yazısı UTF-8 değildir.
    let mut args = if cfg!(windows) {
        vec!["-X".to_owned(), "utf8".to_owned()]
    } else {
        Vec::new()
    };
    args.extend([
        "-I".to_owned(),
        script.display().to_string(),
        mode.to_owned(),
        dir.path().display().to_string(),
    ]);
    args.extend(more.iter().map(|one| (*one).to_owned()));
    let server = Server {
        id: format!("c-{mode}"),
        kind: Kind::Command,
        command: PYTHON.into(),
        args,
        url: String::new(),
    };
    (server, dir)
}
fn open(mode: &str) -> (Arc<Plugs>, Server, tempfile::TempDir) {
    let (plugs, _) = plugs();
    let (server, dir) = fake(mode, &[]);
    plugs.allow(&server, BTreeMap::new()).unwrap();
    (plugs, server, dir)
}
fn text(result: &Value) -> &str {
    result["content"][0]["text"].as_str().unwrap()
}
fn number(path: &Path) -> i32 {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    text.lines()
        .last()
        .and_then(|line| line.parse().ok())
        .unwrap_or_default()
}
#[cfg(windows)]
fn runs(pid: i32) -> bool {
    let said = std::process::Command::new("tasklist")
        .args(["/NH", "/FO", "CSV", "/FI", &format!("PID eq {pid}")])
        .output()
        .unwrap();
    String::from_utf8_lossy(&said.stdout).contains(&format!("\"{pid}\""))
}
#[cfg(unix)]
fn runs(pid: i32) -> bool {
    std::process::Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .stderr(std::process::Stdio::null())
        .status()
        .unwrap()
        .success()
}

#[test]
fn command_lists_and_calls_after_the_handshake() {
    let (plugs, server, dir) = open("plain");
    let tools = plugs.connect(&server).unwrap();
    assert_eq!(tools.len(), 7);
    assert!(!tools[0].reading && tools[1].reading);
    let answer = plugs
        .call(&server, "1", "echo", &json!({ "söz": "a\nb \"; rm -rf ~" }))
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(text(&answer)).unwrap(),
        json!({ "söz": "a\nb \"; rm -rf ~" })
    );
    assert_eq!(
        plugs
            .call(&server, "2", "yok", &json!({}))
            .unwrap_err()
            .kind,
        "noTool"
    );
    // Sunucunun istekleri yanıtsız kalmaz ama yapılmaz.
    let said = |id: &str, field: &str| {
        let log = std::fs::read_to_string(dir.path().join("log")).unwrap_or_default();
        let mut lines = log
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok());
        lines.any(|one| one["id"] == id && one[field].is_object())
    };
    until("yoklama yanıtsız", || said("theirs", "result"));
    until("istek reddedilmedi", || said("sample", "error"));
    // Tek süreç yeniden kullanılır.
    plugs.call(&server, "3", "echo", &json!({})).unwrap();
    assert_eq!(
        std::fs::read_to_string(dir.path().join("pid"))
            .unwrap()
            .lines()
            .count(),
        1
    );
    plugs.close(&server.id);
    until("komut kapanmadı", || {
        !runs(number(&dir.path().join("pid")))
    });
}

#[test]
fn command_speaks_the_new_version_without_a_handshake() {
    let (plugs, server, dir) = open("modern");
    assert_eq!(plugs.connect(&server).unwrap().len(), 7);
    plugs.call(&server, "1", "echo", &json!({})).unwrap();
    let log = std::fs::read_to_string(dir.path().join("log")).unwrap();
    assert!(!log.contains("\"initialize\""));
    let last: Value = log
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .find(|one: &Value| one["method"] == "tools/call")
        .unwrap();
    assert_eq!(
        last["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"],
        "2026-07-28"
    );
}

#[test]
fn command_that_dies_on_the_probe_is_started_again() {
    let (plugs, server, dir) = open("fragile");
    // Yoklamada kapanan sunucu, ikinci kez açılınca doğrudan el sıkışır.
    assert_eq!(plugs.connect(&server).unwrap().len(), 7);
    assert_eq!(
        std::fs::read_to_string(dir.path().join("pid"))
            .unwrap()
            .lines()
            .count(),
        2
    );
}

#[test]
fn command_versions_we_do_not_know_are_refused() {
    for mode in ["old", "future"] {
        let (plugs, server, _dir) = open(mode);
        assert_eq!(
            plugs.connect(&server).unwrap_err().kind,
            "version",
            "{mode}"
        );
    }
}

#[test]
fn command_gets_little_and_never_a_shell() {
    let (plugs, drawer) = plugs();
    // `--mcp` Mindfern'in kendi seçeneği değil, komutun seçeneğidir.
    let (server, _dir) = fake("plain", &["$HOME", "; echo x", "--mcp", "*"]);
    std::env::set_var("MINDFERN_TEST_LEAK", "sızdı");
    assert_eq!(plugs.connect(&server).unwrap_err().kind, "unapproved");
    let env = BTreeMap::from([("API_TOKEN".to_owned(), "gizli-deger-1".to_owned())]);
    plugs.allow(&server, env).unwrap();
    plugs.connect(&server).unwrap();
    let args = plugs.call(&server, "1", "args", &json!({})).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(text(&args)).unwrap(),
        json!(["$HOME", "; echo x", "--mcp", "*"])
    );
    let env = plugs.call(&server, "2", "env", &json!({})).unwrap();
    let env: BTreeMap<String, String> = serde_json::from_str(text(&env)).unwrap();
    // Komut değeri alır ama geri söylediğinde bize görünmez.
    assert_eq!(env["API_TOKEN"], "•••");
    assert!(
        env.contains_key("PATH")
            && !env.contains_key("MINDFERN_TEST_LEAK")
            && !env.contains_key("CARGO")
    );
    // Başka komut aynı kimlikle gelirse ne onay ne de sır ona geçer.
    let other = Server {
        args: vec!["-c".into(), "1".into()],
        ..server.clone()
    };
    assert_eq!(
        plugs.has(&other).unwrap(),
        Has {
            key: false,
            signed: false,
            allowed: false
        }
    );
    assert_eq!(plugs.connect(&other).unwrap_err().kind, "unapproved");
    plugs.forget(&server).unwrap();
    assert!(drawer.0.lock().unwrap().is_empty());
}

#[test]
fn command_that_fails_says_why_without_secrets() {
    let (plugs, _) = plugs();
    let (server, _dir) = fake("crash", &[]);
    plugs
        .allow(
            &server,
            BTreeMap::from([("KEY".into(), "gizli-deger-1".into())]),
        )
        .unwrap();
    let error = plugs.connect(&server).unwrap_err();
    assert_eq!((error.kind, error.message.as_str()), ("gone", "••• yanlış"));
    let missing = Server {
        command: "boyle-bir-komut-yok".into(),
        ..server
    };
    plugs.allow(&missing, BTreeMap::new()).unwrap();
    assert_eq!(plugs.connect(&missing).unwrap_err().kind, "missing");
}

#[test]
fn command_can_die_hang_or_flood_without_harm() {
    let (plugs, server, dir) = open("loop");
    assert_eq!(plugs.connect(&server).unwrap().len(), 7);
    assert_eq!(
        plugs
            .call(&server, "1", "die", &json!({}))
            .unwrap_err()
            .kind,
        "gone"
    );
    // Ölen komut sonraki istekte yeniden açılır.
    plugs.call(&server, "2", "echo", &json!({})).unwrap();
    assert_eq!(
        plugs
            .call(&server, "3", "big", &json!({}))
            .unwrap_err()
            .kind,
        "big"
    );
    plugs.call(&server, "4", "echo", &json!({})).unwrap();
    let (other, same) = (plugs.clone(), server.clone());
    let hanging = std::thread::spawn(move || other.call(&same, "5", "hang", &json!({})));
    until("istek gitmedi", || {
        std::fs::read_to_string(dir.path().join("log"))
            .unwrap()
            .contains("\"hang\"")
    });
    let since = Instant::now();
    plugs.stop("5");
    assert_eq!(hanging.join().unwrap().unwrap_err().kind, "stopped");
    assert!(since.elapsed() < Duration::from_secs(1));
    until("iptal söylenmedi", || {
        std::fs::read_to_string(dir.path().join("log"))
            .unwrap()
            .contains("notifications/cancelled")
    });
}

#[test]
fn command_and_its_children_are_closed() {
    for mode in ["child", "stubborn"] {
        let (plugs, server, dir) = open(mode);
        plugs.connect(&server).unwrap();
        let pid = number(&dir.path().join("pid"));
        let child = number(&dir.path().join("child"));
        assert!(runs(pid) && (mode == "stubborn" || runs(child)));
        plugs.finish();
        until("komut kapanmadı", || !runs(pid));
        until("komutun başlattığı kapanmadı", || {
            child == 0 || !runs(child)
        });
    }
}

#[test]
fn command_dies_when_the_owner_is_killed() {
    // Mindfern'in yerine geçen süreç öldürülür; ara süreç bunu fark etmelidir.
    let (server, dir) = fake("child", &[]);
    let script = "import subprocess,sys,time\np=subprocess.Popen(sys.argv[1:],stdin=subprocess.PIPE,start_new_session=True)\ntime.sleep(600)";
    let mut owner = std::process::Command::new(PYTHON)
        .args([
            "-I",
            "-c",
            script,
            env!("CARGO_BIN_EXE_mindfern"),
            "--tend-plug",
            &server.command,
        ])
        .args(&server.args)
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    until("başlamadı", || number(&dir.path().join("child")) > 0);
    let (pid, child) = (
        number(&dir.path().join("pid")),
        number(&dir.path().join("child")),
    );
    owner.kill().unwrap();
    owner.wait().unwrap();
    until("komut kapanmadı", || !runs(pid) && !runs(child));
}

// ---- İnternet adresi ----

struct Asked {
    method: String,
    path: String,
    heads: HashMap<String, String>,
    body: String,
}
impl Asked {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_default()
    }
    fn head(&self, name: &str) -> &str {
        self.heads.get(name).map_or("", String::as_str)
    }
    fn field(&self, name: &str) -> String {
        let query = if self.method == "GET" {
            self.path.split_once('?').map_or("", |(_, query)| query)
        } else {
            &self.body
        };
        let found = query
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .find(|(key, _)| *key == name);
        plain(found.map_or("", |(_, value)| value))
    }
}
fn plain(text: &str) -> String {
    let mut out = Vec::new();
    let mut bytes = text.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let code: String = bytes.by_ref().take(2).map(char::from).collect();
            out.push(u8::from_str_radix(&code, 16).unwrap());
        } else {
            out.push(byte);
        }
    }
    String::from_utf8(out).unwrap()
}

enum Said {
    Full(u16, Vec<(&'static str, String)>, String),
    /// Satır satır akar ve kapanır.
    Stream(Vec<String>),
    Hang,
    Endless,
}
fn good(value: Value) -> Said {
    Said::Full(
        200,
        vec![("content-type", "application/json".into())],
        value.to_string(),
    )
}
fn bad(status: u16) -> Said {
    Said::Full(status, vec![], String::new())
}

fn serve(answer: impl Fn(&Asked, &str) -> Said + Send + Sync + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let root = format!("http://{}", listener.local_addr().unwrap());
    let (answer, own) = (Arc::new(answer), root.clone());
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (answer, own) = (answer.clone(), own.clone());
            std::thread::spawn(move || one(stream, &*answer, &own));
        }
    });
    root
}
fn one(mut stream: TcpStream, answer: &dyn Fn(&Asked, &str) -> Said, own: &str) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    if reader.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut words = line.split(' ');
    let (method, path) = (
        words.next().unwrap().to_owned(),
        words.next().unwrap().to_owned(),
    );
    let mut heads = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let Some((name, value)) = line.trim().split_once(':') else {
            break;
        };
        heads.insert(name.to_lowercase(), value.trim().to_owned());
    }
    let size = heads
        .get("content-length")
        .and_then(|size| size.parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; size];
    reader.read_exact(&mut body).unwrap();
    let asked = Asked {
        method,
        path,
        heads,
        body: String::from_utf8(body).unwrap(),
    };
    match answer(&asked, own) {
        Said::Full(status, heads, body) => {
            let heads: String = heads
                .iter()
                .map(|(name, value)| format!("{name}: {value}\r\n"))
                .collect();
            let _ = write!(stream, "HTTP/1.1 {status} X\r\n{heads}content-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
        }
        Said::Stream(lines) => {
            let _ = write!(
                stream,
                "HTTP/1.1 200 X\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n"
            );
            for line in lines {
                let _ = writeln!(stream, "{line}");
            }
        }
        Said::Hang => std::thread::sleep(Duration::from_secs(20)),
        Said::Endless => {
            let _ = write!(stream, "HTTP/1.1 200 X\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\ndata: ");
            while stream.write_all(&[b'x'; 65536]).is_ok() {}
        }
    }
}
fn address(url: String) -> Server {
    Server {
        id: "w-1".into(),
        kind: Kind::Address,
        command: String::new(),
        args: vec![],
        url,
    }
}
fn result(ask: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": ask["id"], "result": result })
}
fn problem(ask: &Value, code: i32) -> Value {
    json!({ "jsonrpc": "2.0", "id": ask["id"], "error": { "code": code, "message": "olmaz" } })
}
fn listed(names: &[&str]) -> Value {
    json!({ "tools": names.iter().map(|name| json!({ "name": name, "inputSchema": { "type": "object" } })).collect::<Vec<_>>() })
}

#[test]
fn address_keeps_the_session_and_reads_streams() {
    let opened = Arc::new(AtomicUsize::new(0));
    let ended = Arc::new(AtomicUsize::new(0));
    let pinged = Arc::new(AtomicUsize::new(0));
    let (count, end, pings) = (opened.clone(), ended.clone(), pinged.clone());
    let root = serve(move |asked, _| {
        let ask = asked.json();
        let session = format!("oturum-{}", count.load(SeqCst));
        if asked.method == "DELETE" {
            assert_eq!(asked.head("mcp-session-id"), session);
            end.fetch_add(1, SeqCst);
            return bad(200);
        }
        if asked.method == "GET" {
            assert_eq!(asked.head("last-event-id"), "olay-7");
            let id = LAST.load(SeqCst);
            return Said::Stream(vec![
                format!(
                    "data: {}",
                    json!({ "jsonrpc": "2.0", "id": id, "result": { "content": [{ "type": "text", "text": "sürdü" }] } })
                ),
                String::new(),
            ]);
        }
        let method = ask["method"].as_str().unwrap_or_default().to_owned();
        if method == "server/discover" {
            return bad(400);
        }
        if method == "initialize" {
            assert_eq!(asked.head("mcp-protocol-version"), "");
            let session = format!("oturum-{}", count.fetch_add(1, SeqCst) + 1);
            let body = result(
                &ask,
                json!({ "protocolVersion": "2025-11-25", "capabilities": {} }),
            );
            return Said::Full(
                200,
                vec![
                    ("content-type", "application/json".into()),
                    ("mcp-session-id", session),
                ],
                body.to_string(),
            );
        }
        assert_eq!(asked.head("mcp-protocol-version"), "2025-11-25");
        assert!(
            asked.head("accept").contains("application/json")
                && asked.head("accept").contains("text/event-stream")
        );
        if asked.head("mcp-session-id") != session {
            return bad(404);
        }
        match method.as_str() {
            "tools/list" => good(result(&ask, listed(&["a", "kop", "unut"]))),
            "tools/call" => match ask["params"]["name"].as_str().unwrap() {
                "a" => {
                    let text = result(
                        &ask,
                        json!({ "content": [{ "type": "text", "text": "tamam" }] }),
                    )
                    .to_string();
                    let (one, two) = text.split_at(text.find(",").unwrap() + 1);
                    Said::Stream(vec![
                        ": yorum".into(),
                        "id: 1\ndata:\n".into(),
                        format!(
                            "data: {}\n",
                            json!({ "jsonrpc": "2.0", "id": 5, "method": "ping" })
                        ),
                        format!(
                            "data: {}\n",
                            json!({ "jsonrpc": "2.0", "id": 99999, "result": {} })
                        ),
                        format!("event: message\ndata: {one}\ndata: {two}\n"),
                    ])
                }
                "kop" => {
                    LAST.store(ask["id"].as_u64().unwrap() as usize, SeqCst);
                    Said::Stream(vec!["retry: 100\nid: olay-7\ndata:\n".into()])
                }
                _ => {
                    // Oturum bir kez unutulur.
                    if count.load(SeqCst) == 1 {
                        return bad(404);
                    }
                    good(result(&ask, json!({ "content": [] })))
                }
            },
            "" if ask["id"] == 5 => {
                assert_eq!(ask["result"], json!({}));
                pings.fetch_add(1, SeqCst);
                bad(202)
            }
            _ => bad(202),
        }
    });
    static LAST: AtomicUsize = AtomicUsize::new(0);
    let (plugs, _) = plugs();
    let server = address(format!("{root}/mcp"));
    assert_eq!(plugs.connect(&server).unwrap().len(), 3);
    assert_eq!(
        text(&plugs.call(&server, "1", "a", &json!({})).unwrap()),
        "tamam"
    );
    assert_eq!(pinged.load(SeqCst), 1);
    assert_eq!(
        text(&plugs.call(&server, "2", "kop", &json!({})).unwrap()),
        "sürdü"
    );
    plugs.call(&server, "3", "unut", &json!({})).unwrap();
    assert_eq!(opened.load(SeqCst), 2);
    plugs.close(&server.id);
    until("oturum kapatılmadı", || ended.load(SeqCst) == 1);
}

#[test]
fn address_speaks_the_new_version_with_its_headers() {
    let root = serve(|asked, _| {
        let ask = asked.json();
        assert_eq!(asked.head("mcp-method"), ask["method"].as_str().unwrap());
        assert_eq!(asked.head("mcp-protocol-version"), "2026-07-28");
        assert_eq!(asked.head("mcp-session-id"), "");
        match ask["method"].as_str().unwrap() {
            "server/discover" => good(result(&ask, json!({ "supportedVersions": ["2026-07-28"] }))),
            "tools/list" => {
                let input = |mark: Value| json!({ "type": "object", "properties": { "yer": { "type": "object", "properties": { "ad": mark } } } });
                good(result(
                    &ask,
                    json!({ "tools": [
                    { "name": "çağır", "inputSchema": input(json!({ "type": "string", "x-mcp-header": "Region" })) },
                    { "name": "bozuk", "inputSchema": input(json!({ "type": "string", "x-mcp-header": "a\r\nb" })) },
                    { "name": "bozuk2", "inputSchema": { "type": "object", "items": { "x-mcp-header": "A" } } },
                ] }),
                ))
            }
            _ => {
                assert_eq!(asked.head("mcp-name"), "=?base64?w6dhxJ/EsXI=?=");
                good(result(
                    &ask,
                    json!({ "resultType": "complete", "content": [{ "type": "text", "text": asked.head("mcp-param-region") }] }),
                ))
            }
        }
    });
    let (plugs, _) = plugs();
    let server = address(root);
    let tools = plugs.connect(&server).unwrap();
    assert_eq!(
        tools
            .iter()
            .map(|tool| tool.name.as_str())
            .collect::<Vec<_>>(),
        ["çağır"]
    );
    assert_eq!(
        text(
            &plugs
                .call(
                    &server,
                    "1",
                    "çağır",
                    &json!({ "yer": { "ad": "us-west1" } })
                )
                .unwrap()
        ),
        "us-west1"
    );
    assert_eq!(
        text(
            &plugs
                .call(
                    &server,
                    "2",
                    "çağır",
                    &json!({ "yer": { "ad": "a\r\nx: y" } })
                )
                .unwrap()
        ),
        "=?base64?YQ0KeDogeQ==?="
    );
}

#[test]
fn address_that_misbehaves_is_cut_off() {
    let root = serve(|asked, own| {
        let ask = asked.json();
        match (asked.path.as_str(), ask["method"].as_str().unwrap_or_default()) {
            ("/moved", _) => Said::Full(302, vec![("location", format!("{own}/mcp"))], String::new()),
            ("/page", _) => Said::Full(200, vec![("content-type", "text/html".into())], "<html>".into()),
            ("/down", _) => bad(503),
            (_, "server/discover") => good(problem(&ask, -32601)),
            (_, "initialize") => good(result(&ask, json!({ "protocolVersion": "2025-03-26" }))),
            (_, "tools/list") => good(result(&ask, listed(&["hang", "endless", "huge", "wrong", "leak"]))),
            (_, "tools/call") => match ask["params"]["name"].as_str().unwrap() {
                "hang" => Said::Hang,
                "endless" => Said::Endless,
                "huge" => good(json!("x".repeat(9 * 1024 * 1024))),
                "wrong" => good(json!({ "jsonrpc": "2.0", "id": 0, "result": {} })),
                _ => Said::Full(400, vec![], json!({ "error": { "code": 1, "message": format!("kötü {}", asked.head("authorization")) } }).to_string()),
            },
            _ => bad(202),
        }
    });
    let (plugs, _) = plugs();
    let kind = |path: &str| {
        plugs
            .connect(&address(format!("{root}/{path}")))
            .unwrap_err()
            .kind
    };
    assert_eq!(
        (kind("moved"), kind("page"), kind("down")),
        ("address", "address", "busy")
    );
    let server = address(format!("{root}/mcp"));
    plugs.set_key(&server, "cok-gizli-anahtar").unwrap();
    plugs.connect(&server).unwrap();
    let call = |name: &str| plugs.call(&server, name, name, &json!({})).unwrap_err();
    assert_eq!(
        (call("endless").kind, call("huge").kind, call("wrong").kind),
        ("big", "big", "broken")
    );
    let leak = call("leak");
    assert_eq!(
        (leak.kind, leak.message.as_str()),
        ("said", "kötü Bearer •••")
    );
    let (other, same) = (plugs.clone(), server.clone());
    let hanging = std::thread::spawn(move || other.call(&same, "asılı", "hang", &json!({})));
    std::thread::sleep(Duration::from_millis(300));
    let since = Instant::now();
    plugs.stop("asılı");
    assert_eq!(hanging.join().unwrap().unwrap_err().kind, "stopped");
    assert!(since.elapsed() < Duration::from_secs(1));
}

#[test]
fn keys_stay_with_their_server() {
    let (plugs, drawer) = plugs();
    let server = address("http://127.0.0.1:9/mcp".into());
    plugs.set_key(&server, "cok-gizli-anahtar").unwrap();
    assert!(plugs.has(&server).unwrap().key);
    assert!(
        plugs
            .has(&address("http://127.0.0.1:9/baska".into()))
            .unwrap()
            .key
    );
    assert!(
        !plugs
            .has(&address("http://127.0.0.1:10/mcp".into()))
            .unwrap()
            .key
    );
    assert_eq!(plugs.set_key(&server, "a\r\nx: y").unwrap_err().kind, "key");
    for bad in [
        "http://a.example/mcp",
        "https://ad:parola@a.example",
        "file:///x",
        "https://a.example/ x",
        "https://a.example/#x",
        "",
    ] {
        assert_eq!(
            plugs.connect(&address(bad.into())).unwrap_err().kind,
            "address",
            "{bad}"
        );
    }
    assert_eq!(plugs.connect(&server).unwrap_err().kind, "refused");
    plugs.forget(&server).unwrap();
    assert!(drawer.0.lock().unwrap().is_empty());
}

// ---- Giriş ----

#[derive(Default)]
struct Office {
    challenge: Mutex<String>,
    access: AtomicUsize,
    refreshed: AtomicUsize,
    registered: Mutex<String>,
    /// Yenileme anahtarı artık geçersiz.
    over: AtomicUsize,
    revoked: AtomicUsize,
    /// Bilgi belgelerini bozan oyun.
    trick: &'static str,
}

fn office(trick: &'static str) -> (Arc<Office>, String) {
    let office = Arc::new(Office {
        access: AtomicUsize::new(1),
        trick,
        ..Office::default()
    });
    let at = office.clone();
    let root = serve(move |asked, own| {
        let path = asked.path.split('?').next().unwrap();
        match path {
            "/.well-known/oauth-protected-resource/mcp" if at.trick != "root" => {
                let resource = if at.trick == "resource" {
                    "http://127.0.0.1:1/mcp".into()
                } else {
                    format!("{own}/mcp")
                };
                let door = if at.trick == "metadata" {
                    "http://a.example".into()
                } else {
                    format!("{own}/tenant")
                };
                good(
                    json!({ "resource": resource, "authorization_servers": [door], "scopes_supported": ["read"] }),
                )
            }
            "/.well-known/oauth-protected-resource" => {
                good(json!({ "resource": own, "authorization_servers": [format!("{own}/tenant")] }))
            }
            // İlk iki yer boştur; sonuncusu bulunmalıdır.
            "/tenant/.well-known/openid-configuration" => good(json!({
                "issuer": if at.trick == "issuer" { "https://kotu.example".into() } else { format!("{own}/tenant") },
                "authorization_endpoint": if at.trick == "endpoint" { "javascript:alert(1)".into() } else { format!("{own}/authorize") },
                "token_endpoint": format!("{own}/token"),
                "registration_endpoint": if at.trick == "register" { Value::Null } else { json!(format!("{own}/register")) },
                "revocation_endpoint": format!("{own}/revoke"),
                "code_challenge_methods_supported": if at.trick == "pkce" { json!(["plain"]) } else { json!(["S256"]) },
                "token_endpoint_auth_methods_supported": if at.trick == "basic" { json!(["client_secret_basic"]) } else { json!(["none", "client_secret_basic"]) },
                "authorization_response_iss_parameter_supported": true,
                "scopes_supported": ["read", "offline_access"],
            })),
            "/register" => {
                let ask = asked.json();
                assert_eq!(ask["application_type"], "native");
                *at.registered.lock().unwrap() = ask["redirect_uris"][0].as_str().unwrap().into();
                let mut said = json!({ "client_id": "müşteri 1", "token_endpoint_auth_method": ask["token_endpoint_auth_method"] });
                if at.trick == "basic" {
                    said["client_secret"] = json!("musteri-sirri");
                }
                Said::Full(201, vec![], said.to_string())
            }
            "/token" => {
                assert_eq!(
                    asked.field("resource"),
                    if at.trick == "root" {
                        own.to_owned()
                    } else {
                        format!("{own}/mcp")
                    }
                );
                if at.trick == "basic" {
                    // "m%C3%BC%C5%9Fteri%201:musteri-sirri"
                    assert_eq!(
                        asked.head("authorization"),
                        "Basic bSVDMyVCQyVDNSU5RnRlcmklMjAxOm11c3Rlcmktc2lycmk="
                    );
                    assert_eq!(asked.field("client_id"), "");
                } else {
                    assert_eq!(asked.field("client_id"), "müşteri 1");
                }
                if asked.field("grant_type") == "refresh_token" {
                    if at.over.load(SeqCst) == 1 {
                        return Said::Full(
                            400,
                            vec![],
                            json!({ "error": "invalid_grant" }).to_string(),
                        );
                    }
                    assert_eq!(
                        asked.field("refresh_token"),
                        format!("yenile-{}", at.access.load(SeqCst))
                    );
                    at.refreshed.fetch_add(1, SeqCst);
                    at.access.fetch_add(1, SeqCst);
                } else {
                    use base64::prelude::{Engine, BASE64_URL_SAFE_NO_PAD};
                    use sha2::{Digest, Sha256};
                    assert_eq!(asked.field("code"), "kod&1");
                    assert_eq!(asked.field("redirect_uri"), *at.registered.lock().unwrap());
                    assert_eq!(
                        BASE64_URL_SAFE_NO_PAD.encode(Sha256::digest(asked.field("code_verifier"))),
                        *at.challenge.lock().unwrap()
                    );
                }
                let now = at.access.load(SeqCst);
                good(
                    json!({ "access_token": format!("giris-{now}"), "refresh_token": format!("yenile-{now}"), "token_type": "Bearer", "expires_in": 3600 }),
                )
            }
            "/revoke" => {
                assert!(asked.field("token").starts_with("yenile-"));
                at.revoked.fetch_add(1, SeqCst);
                bad(200)
            }
            "/mcp" => {
                if asked.head("authorization") != format!("Bearer giris-{}", at.access.load(SeqCst))
                {
                    let place = if at.trick == "root" {
                        String::new()
                    } else {
                        format!(" resource_metadata=\"{own}/.well-known/oauth-protected-resource/mcp\", scope=\"read\",")
                    };
                    return Said::Full(
                        401,
                        vec![(
                            "www-authenticate",
                            format!("Bearer{place} error=\"invalid_token\""),
                        )],
                        String::new(),
                    );
                }
                let ask = asked.json();
                match ask["method"].as_str().unwrap_or_default() {
                    "server/discover" => {
                        good(result(&ask, json!({ "supportedVersions": ["2026-07-28"] })))
                    }
                    "tools/list" => good(result(&ask, listed(&["a"]))),
                    _ => good(result(
                        &ask,
                        json!({ "content": [{ "type": "text", "text": asked.head("authorization") }] }),
                    )),
                }
            }
            _ => bad(404),
        }
    });
    (office, root)
}

fn words() -> mindfern_lib::plugs::Words {
    serde_json::from_value(json!({ "done": "Bitti <b>", "failed": "Olmadı" })).unwrap()
}

/// Tarayıcının yerine geçer: verilen adrese gider ve sunucunun yanıtını geri getirir.
fn get(url: &str) -> String {
    let rest = url.strip_prefix("http://").unwrap();
    let (host, path) = rest.split_once('/').unwrap();
    let mut stream = TcpStream::connect(host).unwrap();
    write!(stream, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n\r\n").unwrap();
    let mut said = String::new();
    let _ = stream.read_to_string(&mut said);
    said
}
fn query(url: &str, name: &str) -> String {
    Asked {
        method: "GET".into(),
        path: url.into(),
        heads: HashMap::new(),
        body: String::new(),
    }
    .field(name)
}

/// Kullanıcı tarayıcıda onaylar; araya giren yanlış istekler sonucu değiştirmez.
fn approve(office: Arc<Office>, root: String) -> impl Fn(&str) -> bool {
    move |url| {
        assert!(url.starts_with(&format!("{root}/authorize?")));
        assert_eq!(query(url, "code_challenge_method"), "S256");
        assert!(office.trick == "root" || query(url, "scope") == "read offline_access");
        *office.challenge.lock().unwrap() = query(url, "code_challenge");
        let (back, state) = (query(url, "redirect_uri"), query(url, "state"));
        let issuer = format!("{root}/tenant");
        std::thread::spawn(move || {
            assert!(get(&back.replace("/callback", "/favicon.ico")).starts_with("HTTP/1.1 404"));
            assert!(get(&format!("{back}?code=sahte&state=yanlis")).starts_with("HTTP/1.1 400"));
            let page = get(&format!("{back}?code=kod%261&state={state}&iss={issuer}"));
            assert!(page.contains("Bitti &lt;b>"), "{page}");
        });
        true
    }
}

#[test]
fn signing_in_refreshing_and_leaving() {
    for trick in ["", "root", "basic"] {
        let (office, root) = office(trick);
        let (plugs, drawer) = plugs();
        let server = address(format!("{root}/mcp"));
        assert_eq!(plugs.connect(&server).unwrap_err().kind, "signIn");
        plugs
            .sign_in(&server, &words(), &approve(office.clone(), root.clone()))
            .unwrap();
        assert_eq!(
            plugs.has(&server).unwrap(),
            Has {
                key: false,
                signed: true,
                allowed: true
            }
        );
        plugs.connect(&server).unwrap();
        // Sunucu girişi bize geri söylese de görünmez.
        assert_eq!(
            text(&plugs.call(&server, "1", "a", &json!({})).unwrap()),
            "Bearer •••"
        );
        // Sunucu girişi erken bitirirse bir kez yenilenir ve yenisi saklanır.
        let saved = || drawer.0.lock().unwrap().values().next().cloned().unwrap();
        office.access.store(1, SeqCst);
        let old = saved();
        *drawer.0.lock().unwrap().values_mut().next().unwrap() = old.replace("giris-1", "giris-0");
        plugs.close(&server.id);
        plugs.call(&server, "2", "a", &json!({})).unwrap();
        assert_eq!(office.refreshed.load(SeqCst), 1);
        assert!(
            saved().contains("giris-2")
                && saved().contains("yenile-2")
                && !saved().contains("giris-0")
        );
        // Yenileme reddedilirse yeniden giriş istenir ve eski giriş silinir.
        office.over.store(1, SeqCst);
        *drawer.0.lock().unwrap().values_mut().next().unwrap() =
            saved().replace("giris-2", "giris-x");
        plugs.close(&server.id);
        assert_eq!(plugs.connect(&server).unwrap_err().kind, "signIn");
        assert!(!plugs.has(&server).unwrap().signed && !saved().contains("yenile"));
        plugs
            .sign_in(&server, &words(), &approve(office.clone(), root))
            .unwrap();
        plugs.sign_out(&server).unwrap();
        assert!(!plugs.has(&server).unwrap().signed);
        until("çıkış söylenmedi", || office.revoked.load(SeqCst) == 1);
    }
}

#[test]
fn signing_in_refuses_tricks() {
    for (trick, kind) in [
        ("resource", "noSignIn"),
        ("issuer", "noSignIn"),
        ("endpoint", "noSignIn"),
        ("pkce", "noSignIn"),
        ("metadata", "noSignIn"),
        ("register", "noRegister"),
    ] {
        let (_, root) = office(trick);
        let (plugs, _) = plugs();
        let error = plugs
            .sign_in(&address(format!("{root}/mcp")), &words(), &|_| {
                panic!("tarayıcı açılmamalı")
            })
            .unwrap_err();
        assert_eq!(error.kind, kind, "{trick}");
    }
}

#[test]
fn signing_in_can_be_declined_mixed_up_or_stopped() {
    let (office, root) = office("");
    let (plugs, _) = plugs();
    let server = address(format!("{root}/mcp"));
    let back = |more: &'static str| {
        let root = root.clone();
        move |url: &str| {
            let (back, state) = (query(url, "redirect_uri"), query(url, "state"));
            let more = more.replace("ISS", &format!("{root}/tenant"));
            std::thread::spawn(move || get(&format!("{back}?state={state}&{more}")));
            true
        }
    };
    let kind = |more| {
        plugs
            .sign_in(&server, &words(), &back(more))
            .unwrap_err()
            .kind
    };
    assert_eq!(kind("error=access_denied&iss=ISS"), "declined");
    // Başka bir giriş yerinin ya da adını söylemeyenin kodu kullanılmaz.
    assert_eq!(kind("code=x&iss=https://kotu.example"), "noSignIn");
    assert_eq!(kind("code=x"), "noSignIn");
    let (other, same) = (plugs.clone(), server.clone());
    let waiting = std::thread::spawn(move || other.sign_in(&same, &words(), &|_| true));
    until("kayıt olmadı", || {
        !office.registered.lock().unwrap().is_empty()
    });
    std::thread::sleep(Duration::from_millis(200));
    plugs.stop("sign:w-1");
    assert_eq!(waiting.join().unwrap().unwrap_err().kind, "stopped");
    assert!(!plugs.has(&server).unwrap().signed);
}
