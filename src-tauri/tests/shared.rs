//! Mac uygulamasının ve web sunucusunun deposu aynı işlemlerde aynı sonucu verir.
//! Öbür yarısı `tests/shared.test.ts`; açıklaması `tests/fixtures/shared/README.md`.

use mindfern_lib::store::{
    now,
    spaces::{is_shared, Spaces},
    Narrow, Op, Result, Store, Table,
};
use serde_json::{json, Value};
use std::{fs, io::Read, path::Path};

const FOLDER: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/shared");

fn read(name: &str) -> Value {
    serde_json::from_slice(&fs::read(Path::new(FOLDER).join(name)).unwrap()).unwrap()
}

/// Çalışınca değişen zaman ve kimlikler aynı sözcükle değişir.
fn steady(value: Value, start: i64) -> Value {
    match value {
        Value::Number(n) if n.as_i64().is_some_and(|n| n >= start) => json!("şimdi"),
        Value::String(text)
            if text.len() == 32 && text.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            json!("yeni")
        }
        Value::Array(all) => all.into_iter().map(|one| steady(one, start)).collect(),
        Value::Object(all) => all
            .into_iter()
            .map(|(key, one)| (key, steady(one, start)))
            .collect(),
        other => other,
    }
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

fn all(store: &Store) -> Value {
    let snapshot = store.snapshot().unwrap();
    let contents: serde_json::Map<String, Value> = snapshot
        .pages
        .iter()
        .map(|page| page["id"].as_str().unwrap())
        .filter_map(|id| Some((id.to_owned(), store.content(id).unwrap()?)))
        .collect();
    json!({
        "pages": snapshot.pages,
        "settings": snapshot.settings,
        "contents": contents,
        "links": rows(store, "SELECT source, target FROM links ORDER BY source, target"),
        "tasks": rows(store, "SELECT page, block, text, done FROM tasks ORDER BY page, block"),
        "search": rows(store, "SELECT p.id, s.title, s.body FROM search s JOIN pages p ON p.n = s.rowid ORDER BY p.id"),
        "comments": rows(store, "SELECT id, page, parent, text FROM comments ORDER BY id"),
        "versions": rows(store, "SELECT page, title, count(*) FROM versions GROUP BY page, title ORDER BY page, title"),
        "chats": store.chats().unwrap(),
        "erased": rows(store, "SELECT kind, id FROM erased ORDER BY kind, id"),
        "rev": store.rev().unwrap(),
    })
}

fn ask(store: &Store, what: &str, with: &str, narrow: Option<&Value>) -> Result<Value> {
    // Aynı anda yazılanların sırası rastgele kimliklerine göredir; yazılarına göre dizilir.
    let page = |table| {
        store.page_records(table, with).map(|found| {
            let mut found: Vec<Value> = found.into_iter().map(|one| json!(one)).collect();
            found.sort_by_key(|one| json!([one["title"], one["content"], one["text"]]).to_string());
            json!(found)
        })
    };
    match what {
        "all" => Ok(all(store)),
        "content" => store.content(with).map(|found| json!(found)),
        "search" => {
            let narrow: Option<Narrow> = narrow.map(|n| serde_json::from_value(n.clone()).unwrap());
            store.search_in(with, narrow.as_ref()).map(|found| json!(found))
        }
        "held" => store.held().map(|found| json!(found)),
        "pageStart" => store.page_start(with).map(|found| json!(found)),
        "linksTo" => store.links_to(with).map(|found| json!(found)),
        "mentionsOf" => store.mentions_of(with).map(|found| json!(found)),
        "graph" => store.graph().map(|found| json!(found)),
        "openTasks" => store.open_tasks().map(|found| json!(found)),
        "recentNotes" => store.recent_notes().map(|found| json!(found)),
        "notes" => page(Table::Comments),
        "versions" => page(Table::Versions),
        other => panic!("bilinmeyen soru: {other}"),
    }
}

/// "Her şeyi dışa aktar"ın içindeki geri yüklenebilir veri.
fn backup(store: &Store, dir: &Path) -> Value {
    let path = dir.join("hepsi.zip");
    store.export_all(&path, &[], &[]).unwrap();
    let mut zip = zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap();
    let mut text = String::new();
    zip.by_name("mindfern.json")
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    let mut data: Value = serde_json::from_str(&text).unwrap();
    for (list, key) in [("contents", "page"), ("pages", "id")] {
        data[list]
            .as_array_mut()
            .unwrap()
            .sort_by_key(|one| one[key].as_str().unwrap().to_owned());
    }
    data
}

fn said<T: serde::Serialize>(answer: Result<T>) -> Value {
    answer.map_or_else(|error| json!({ "error": error.kind }), |value| json!(value))
}

fn run_notes(case: &Value) -> Value {
    let dir = tempfile::tempdir().unwrap();
    let start = now();
    let mut store = Store::open(dir.path()).unwrap();
    let steps = case["steps"].as_array().unwrap().iter().map(|step| {
        let answer = if let Some(ops) = step.get("apply") {
            let ops: std::result::Result<Vec<Op>, _> = serde_json::from_value(ops.clone());
            // Biçimi tanınmayan işlem arayüzden Rust'a hiç geçemez.
            ops.map_or(json!({ "error": "invalid" }), |ops| said(store.apply(&ops)))
        } else if let Some(time) = step.get("wait") {
            store
                .connection()
                .execute(
                    "UPDATE versions SET changed_at = changed_at - ?1",
                    [time.as_i64().unwrap()],
                )
                .unwrap();
            Value::Null
        } else if let Some(data) = step.get("restore") {
            let path = dir.path().join("yedek.json");
            fs::write(&path, data.to_string()).unwrap();
            said(store.restore(&path))
        } else if step.get("backup").is_some() {
            backup(&store, dir.path())
        } else {
            let with = step.get("with").and_then(Value::as_str).unwrap_or_default();
            said(ask(&store, step["ask"].as_str().unwrap(), with, step.get("narrow")))
        };
        steady(answer, start)
    });
    steps.collect()
}

fn run_spaces(steps: &Value) -> Value {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let start = now();
    drop(Store::open(root).unwrap());
    let mut spaces = Spaces::load(root).unwrap();
    let answers = steps.as_array().unwrap().iter().map(|step| {
        let text = |at: usize| step[at].as_str();
        let id = text(1).unwrap();
        let icon = (!step[3].is_null()).then(|| step[3].clone());
        let done = match text(0).unwrap() {
            "add" => spaces.add(root, id, text(2).unwrap(), step[3].clone()),
            "change" => spaces.change(root, id, text(2), icon),
            "open" => spaces.open(root, id),
            "delete" => spaces.delete(root, id),
            "restore" => spaces.restore(root, id),
            "erase" => spaces.erase(root, id, &|path| fs::remove_dir_all(path).is_ok()),
            other => panic!("bilinmeyen iş: {other}"),
        };
        let mut list = json!(spaces);
        list.as_object_mut().unwrap().remove("v");
        steady(json!([said(done), list]), start)
    });
    answers.collect()
}

#[test]
fn the_same_work_gives_the_same_answers() {
    let cases = read("cases.json");
    let notes: serde_json::Map<String, Value> = cases["notes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|case| (case["name"].as_str().unwrap().to_owned(), run_notes(case)))
        .collect();
    let shared: Vec<_> = cases["shared"]
        .as_array()
        .unwrap()
        .iter()
        .map(|id| is_shared(id.as_str().unwrap()))
        .collect();
    let answers =
        json!({ "notes": notes, "spaces": run_spaces(&cases["spaces"]), "shared": shared });
    if std::env::var("MINDFERN_ANSWERS").is_ok_and(|mode| mode == "write") {
        let text = serde_json::to_string_pretty(&answers).unwrap() + "\n";
        fs::write(Path::new(FOLDER).join("answers.json"), text).unwrap();
        return;
    }
    let known = read("answers.json");
    for (name, answer) in answers["notes"].as_object().unwrap() {
        assert_eq!(&known["notes"][name], answer, "{name}");
    }
    assert_eq!(known, answers);
}
