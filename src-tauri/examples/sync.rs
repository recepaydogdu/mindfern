//! Eşitlemeyi gerçek sunucu koduyla denemek için (`tests/mac-sync.test.ts`). Yalnız verilen
//! klasördeki uydurma notlarla ve bu bilgisayardaki sunucuyla çalışır.
//!
//! ```sh
//! cargo run --example sync -- http://127.0.0.1:<kapı>
//! ```
//!
//! Girişten satır satır `{"do": ...}` okur, her birine tek satır JSON yanıt verir.

use mindfern_lib::{
    cloud::{
        self,
        engine::{Engine, Home, Named, Shut, Status},
        pass::{stuck, wait_for, Brake, News, Outcome, Pass},
        wire::Http,
    },
    store::{Op, Result as Done, SeenOp, Store},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::BufRead,
    path::Path,
    sync::{atomic::AtomicBool, Arc, Mutex},
    time::Duration,
};

struct Mac {
    store: Arc<Mutex<Store>>,
    tab: String,
    engine: Option<Arc<Engine<Desk>>>,
}

/// Tek alanlı bir uygulama: Anahtar Zinciri yerine verilen belirteç kullanılır, kaç kez okunduğu sayılır.
struct Desk {
    dir: std::path::PathBuf,
    root: String,
    store: Arc<Mutex<Store>>,
    said: Mutex<Said>,
}
#[derive(Default)]
struct Said {
    turn: u64,
    owner: String,
    token: String,
    reads: u32,
    news: Vec<News>,
    arrived: Vec<String>,
    /// Anahtar Zinciri okunamıyor.
    locked: bool,
    /// Kapalı alan gibi davransın.
    shut: bool,
}
impl Home for Desk {
    type Wire = Http;
    fn spaces(&self) -> Vec<Named> {
        vec![Named {
            id: "ilk".into(),
            name: String::new(),
            icon: Value::Null,
        }]
    }
    fn is_open(&self, _: &str) -> bool {
        !self.said.lock().unwrap().shut
    }
    fn with(
        &self,
        _: &str,
        _: &mut Shut,
        work: &mut dyn FnMut(&mut Store) -> Done<()>,
    ) -> Done<()> {
        work(&mut self.store.lock().unwrap())
    }
    fn reader(&self, _: &str) -> Done<Store> {
        Store::reader(&self.dir)
    }
    fn session(&self) -> (u64, bool) {
        let said = self.said.lock().unwrap();
        (said.turn, !said.token.is_empty())
    }
    fn wire(&self) -> Result<(String, Http), &'static str> {
        let mut said = self.said.lock().unwrap();
        said.reads += 1;
        if said.locked {
            return Err("locked");
        }
        Ok((
            said.owner.clone(),
            Http::new(&self.root, &said.owner, &said.token),
        ))
    }
    fn signed_out(&self) {
        let mut said = self.said.lock().unwrap();
        said.token.clear();
        said.turn += 1;
    }
    fn tell(&self, _: &[Status]) {}
    fn news(&self, _: &str, news: &News) {
        self.said.lock().unwrap().news.push(news.clone());
    }
    fn arrived(&self, _: &str, files: &[String]) {
        self.said.lock().unwrap().arrived.extend_from_slice(files);
    }
}
/// Bekleyen iş kalmayana kadar döner.
fn rounds(engine: &Engine<Desk>) -> Value {
    let mut wait = Some(Duration::ZERO);
    for _ in 0..500 {
        if wait != Some(Duration::ZERO) {
            break;
        }
        wait = engine.round();
    }
    let mut said = engine.home.said.lock().unwrap();
    json!({
        "status": engine.status().first(), "wait": wait.map(|wait| wait.as_secs()), "reads": said.reads,
        "news": std::mem::take(&mut said.news), "arrived": std::mem::take(&mut said.arrived),
    })
}

fn rows(store: &Store, sql: &str) -> Value {
    let mut query = store.connection().prepare(sql).unwrap();
    let width = query.column_count();
    let found = query
        .query_map([], |row| {
            (0..width)
                .map(|at| {
                    Ok(match row.get(at)? {
                        rusqlite::types::Value::Text(text) => Value::String(text),
                        rusqlite::types::Value::Integer(n) => n.into(),
                        _ => Value::Null,
                    })
                })
                .collect::<rusqlite::Result<Value>>()
        })
        .unwrap();
    found.collect::<rusqlite::Result<Value>>().unwrap()
}

fn answer(macs: &mut HashMap<String, Mac>, root: &str, ask: &Value) -> Result<Value, String> {
    let said = |error: mindfern_lib::store::StoreError| error.to_string();
    let text = |name: &str| ask[name].as_str().unwrap_or_default().to_owned();
    let name = text("mac");
    if ask["do"] == json!("open") {
        let mut store = Store::open(Path::new(&text("dir"))).map_err(said)?;
        if ask["fresh"] == json!(true) {
            drop(store);
            store = Store::start_fresh(Path::new(&text("dir"))).map_err(said)?;
        }
        let tab = rows(&store, "SELECT lower(hex(randomblob(16)))")[0][0]
            .as_str()
            .unwrap()
            .to_owned();
        let store = Arc::new(Mutex::new(store));
        let engine = None;
        macs.insert(name, Mac { store, tab, engine });
        return Ok(Value::Null);
    }
    if ask["do"] == json!("close") {
        macs.remove(&name);
        return Ok(Value::Null);
    }
    let mac = macs.get_mut(&name).ok_or("böyle bir Mac yok")?;
    if ask["do"] == json!("sign") {
        // Hesaba girer, çıkar (boş belirteç) ya da başka hesaba geçer.
        let engine = mac.engine.get_or_insert_with(|| {
            let home = Desk {
                dir: text("dir").into(),
                root: root.into(),
                store: mac.store.clone(),
                said: Mutex::default(),
            };
            Arc::new(Engine::new(home, mac.tab.clone()))
        });
        {
            let mut said = engine.home.said.lock().unwrap();
            said.turn += 1;
            (said.owner, said.token) = (text("owner"), text("token"));
            said.shut = ask["shut"] == json!(true);
        }
        engine.account();
        return Ok(Value::Null);
    }
    if let Some(engine) = &mac.engine {
        let erase = ask["erase"] == json!(true);
        let done =
            |done: Result<(), &'static str>| done.map(|()| Value::Null).map_err(str::to_owned);
        match ask["do"].as_str().unwrap_or_default() {
            "rounds" => return Ok(rounds(engine)),
            "preview" => {
                return engine
                    .preview("ilk")
                    .map(|found| json!(found))
                    .map_err(str::to_owned)
            }
            "link" => return done(engine.bind("ilk", "Kişisel")),
            "cut" => {
                return engine
                    .unbind("ilk", erase)
                    .map(|left| json!(left))
                    .map_err(str::to_owned)
            }
            "answer" => return done(engine.answer("ilk", erase)),
            // Anahtar Zinciri okunamıyor.
            "lock" => {
                engine.home.said.lock().unwrap().locked = ask["on"] == json!(true);
                return Ok(Value::Null);
            }
            "account" => {
                engine.account();
                return Ok(Value::Null);
            }
            "retry" => {
                engine.retry("ilk");
                return Ok(Value::Null);
            }
            "front" => {
                engine.front(ask["on"] == json!(true));
                return Ok(Value::Null);
            }
            "look" => {
                engine.look();
                return Ok(Value::Null);
            }
            // Uygulamadaki gibi kendi iş parçacığında, gerçek süreleriyle.
            "work" => {
                let engine = engine.clone();
                std::thread::spawn(move || engine.work());
                return Ok(Value::Null);
            }
            _ => {}
        }
    }
    let store = || mac.store.lock().unwrap();
    match ask["do"].as_str().unwrap_or_default() {
        "bind" => {
            let down = ask["down"] == json!(true);
            cloud::bind(&mut store(), &text("owner"), &text("space"), down).map_err(said)?;
            Ok(Value::Null)
        }
        "resume" => cloud::resume(&store()).map(|()| Value::Null).map_err(said),
        "hold" => cloud::hold_restored(&store())
            .map(|()| Value::Null)
            .map_err(said),
        "unlink" => cloud::unlink(&store()).map(|()| Value::Null).map_err(said),
        "apply" => {
            let ops: Vec<SeenOp> =
                serde_json::from_value(ask["ops"].clone()).map_err(|e| e.to_string())?;
            store().apply_seen(&ops).map(|()| Value::Null).map_err(said)
        }
        "file" => {
            let bytes = std::fs::read(text("path")).map_err(|e| e.to_string())?;
            store()
                .add_file(&text("name"), "application/octet-stream", &bytes)
                .map(|info| json!(info.id))
                .map_err(said)
        }
        "plain" => {
            let ops: Vec<Op> =
                serde_json::from_value(ask["ops"].clone()).map_err(|e| e.to_string())?;
            store().apply(&ops).map(|()| Value::Null).map_err(said)
        }
        "content" => store()
            .content_seen(&text("id"))
            .map(|found| json!(found))
            .map_err(said),
        "snapshot" => store().snapshot().map(|found| json!(found)).map_err(said),
        "fresh" => {
            let ids = |name: &str| -> Vec<String> {
                serde_json::from_value(ask[name].clone()).unwrap_or_default()
            };
            cloud::host::fresh(&store(), &ids("pages"), &ids("settings"), &ids("comments"))
                .map(|found| json!(found))
                .map_err(said)
        }
        "sql" => Ok(rows(&store(), &text("sql"))),
        "run" => {
            let store = store();
            store
                .connection()
                .execute_batch(&text("sql"))
                .map(|()| Value::Null)
                .map_err(|e| e.to_string())
        }
        "restore" => store()
            .restore(Path::new(&text("path")))
            .map(|done| json!(done))
            .map_err(said),
        "backup" => store()
            .export_all(Path::new(&text("path")), &[], &[])
            .map(|()| Value::Null)
            .map_err(said),
        "stuck" => stuck(&store()).map(|found| json!(found)).map_err(said),
        "pass" => {
            let wire = Http::new(root, &text("owner"), &text("token"));
            let brake = match ask["brake"].as_str() {
                Some("erase") => Brake::Erase,
                Some("keep") => Brake::Keep,
                _ => Brake::Ask,
            };
            let pass = Pass {
                place: &*mac.store,
                wire: &wire,
                owner: &text("owner"),
                tab: &mac.tab,
                name: "Deneme",
                icon: &Value::Null,
                brake,
                mood: match ask["mood"].as_str() {
                    Some("careful") => cloud::pass::Mood::Careful,
                    Some("erasing") => cloud::pass::Mood::Erasing,
                    _ => cloud::pass::Mood::Free,
                },
                stop: &AtomicBool::new(false),
            };
            let Outcome { end, news } = pass.run().map_err(said)?;
            let wait = match &end {
                cloud::pass::End::Failed(fault) => wait_for(fault, 0).as_secs(),
                _ => 0,
            };
            Ok(json!({ "end": end.name(), "news": news, "wait": wait }))
        }
        other => Err(format!("bilinmeyen iş: {other}")),
    }
}

fn main() {
    let root = std::env::args().nth(1).expect("sunucunun adresi gerekir");
    assert!(
        root.starts_with("http://127.0.0.1:"),
        "yalnız bu bilgisayardaki sunucu"
    );
    let mut macs = HashMap::new();
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let ask: Value = serde_json::from_str(&line).unwrap();
        let said = match answer(&mut macs, &root, &ask) {
            Ok(said) => json!({ "ok": said }),
            Err(error) => json!({ "error": error }),
        };
        println!("{said}");
    }
}
