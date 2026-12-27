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
        pass::{stuck, wait_for, Brake, Outcome, Pass},
        wire::Http,
    },
    store::{Op, SeenOp, Store},
};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::BufRead,
    path::Path,
    sync::{atomic::AtomicBool, Mutex},
};

struct Mac {
    store: Mutex<Store>,
    tab: String,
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
        let store = Mutex::new(store);
        macs.insert(name, Mac { store, tab });
        return Ok(Value::Null);
    }
    if ask["do"] == json!("close") {
        macs.remove(&name);
        return Ok(Value::Null);
    }
    let mac = macs.get(&name).ok_or("böyle bir Mac yok")?;
    let store = || mac.store.lock().unwrap();
    match ask["do"].as_str().unwrap_or_default() {
        "bind" => {
            let down = ask["down"] == json!(true);
            cloud::bind(&mut store(), &text("owner"), &text("space"), down).map_err(said)?;
            Ok(Value::Null)
        }
        "resume" => cloud::resume(&store()).map(|()| Value::Null).map_err(said),
        "unlink" => cloud::unlink(&store()).map(|()| Value::Null).map_err(said),
        "apply" => {
            let ops: Vec<SeenOp> =
                serde_json::from_value(ask["ops"].clone()).map_err(|e| e.to_string())?;
            store()
                .apply_seen(&ops)
                .map(|()| Value::Null)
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
                place: &mac.store,
                wire: &wire,
                owner: &text("owner"),
                tab: &mac.tab,
                name: "Deneme",
                icon: &Value::Null,
                brake,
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
