use mindfern_lib::store::{fold, ErrorKind, Op, Store, Table, Task, MAX_FILE_SIZE};
use serde_json::{json, Value};
use std::{
    fs,
    process::Command,
    time::{Duration, Instant},
};

fn put(table: Table, id: &str, set: Value) -> Op {
    Op::Put {
        table,
        id: id.into(),
        set: set.as_object().unwrap().clone(),
    }
}

fn content(id: &str, text: &str) -> Op {
    Op::Content {
        id: id.into(),
        content: json!([{ "text": text }]),
        text: text.into(),
        links: vec![],
        tasks: vec![],
    }
}

fn count(store: &Store, sql: &str) -> i64 {
    store.connection().query_row(sql, [], |r| r.get(0)).unwrap()
}

fn hits(store: &Store, query: &str) -> i64 {
    let sql = "SELECT count(*) FROM search WHERE search MATCH ?1";
    store
        .connection()
        .query_row(sql, [format!("\"{}\"", fold(query))], |r| r.get(0))
        .unwrap()
}

#[test]
fn everything_returns_after_reopening() {
    let dir = tempfile::tempdir().unwrap();
    let icon = json!({ "name": "leaf", "color": "green" });
    {
        let mut store = Store::open(dir.path()).unwrap();
        store
            .apply(&[
                put(
                    Table::Pages,
                    "a",
                    json!({ "title": "Işıklar", "icon": icon, "pinned": true, "position": "a1" }),
                ),
                put(
                    Table::Pages,
                    "b",
                    json!({ "parent": "a", "kind": "database", "trashed_at": 5 }),
                ),
                Op::Content {
                    id: "a".into(),
                    content: json!([{ "type": "paragraph" }]),
                    text: "İstanbul gezisi".into(),
                    links: vec!["b".into(), "b".into()],
                    tasks: vec![Task {
                        block: "t".into(),
                        text: "bilet al".into(),
                        done: false,
                    }],
                },
                put(Table::Comments, "c", json!({ "page": "a", "text": "not" })),
                put(Table::Versions, "v", json!({ "page": "a", "content": [1] })),
                put(
                    Table::Chats,
                    "s",
                    json!({ "messages": [{ "role": "user" }] }),
                ),
                put(Table::Settings, "theme", json!({ "value": "dark" })),
            ])
            .unwrap();
    }
    let store = Store::open(dir.path()).unwrap();
    let snapshot = store.snapshot().unwrap();
    assert_eq!(snapshot.settings["theme"], json!("dark"));
    let a = snapshot.pages.iter().find(|p| p["id"] == "a").unwrap();
    assert_eq!(
        (&a["title"], &a["icon"], &a["pinned"]),
        (&json!("Işıklar"), &icon, &json!(true))
    );
    let b = snapshot.pages.iter().find(|p| p["id"] == "b").unwrap();
    assert_eq!(
        (&b["parent"], &b["kind"], &b["trashed_at"]),
        (&json!("a"), &json!("database"), &json!(5))
    );
    assert_eq!(
        store.content("a").unwrap(),
        Some(json!([{ "type": "paragraph" }]))
    );
    assert_eq!(store.content("b").unwrap(), None);
    assert_eq!(
        store.page_records(Table::Comments, "a").unwrap()[0]["text"],
        "not"
    );
    assert_eq!(
        store.page_records(Table::Versions, "a").unwrap()[0]["content"],
        json!([1])
    );
    assert_eq!(count(&store, "SELECT count(*) FROM links"), 1);
    assert_eq!(
        count(&store, "SELECT count(*) FROM tasks WHERE done = 0"),
        1
    );
    assert_eq!(
        (
            hits(&store, "isiklar"),
            hits(&store, "istanbul"),
            hits(&store, "yok")
        ),
        (1, 1, 0)
    );
}

#[test]
fn patch_changes_only_given_fields_and_grows_revision() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[put(
            Table::Pages,
            "a",
            json!({ "title": "Eski", "position": "a5" }),
        )])
        .unwrap();
    store
        .apply(&[put(Table::Pages, "a", json!({ "title": "Yeni ad" }))])
        .unwrap();
    let page = &store.snapshot().unwrap().pages[0];
    assert_eq!(
        (&page["title"], &page["position"]),
        (&json!("Yeni ad"), &json!("a5"))
    );
    assert_eq!((hits(&store, "eski"), hits(&store, "yeni")), (0, 1));
    assert_eq!(count(&store, "SELECT rev FROM pages"), 2);
    assert_eq!(count(&store, "SELECT length(device) FROM pages"), 16);
}

#[test]
fn a_bad_operation_cancels_the_whole_batch() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let good = put(Table::Pages, "a", json!({ "title": "A" }));
    for bad in [
        put(Table::Pages, "b", json!({ "rev = 0; --": 1 })),
        put(Table::Pages, "b", json!({ "title": 5 })),
        put(Table::Pages, "b", json!({ "title": null })),
        put(Table::Comments, "c", json!({ "page": "yok" })),
        content("yok", "x"),
    ] {
        let error = store.apply(&[good.clone(), bad]).unwrap_err();
        assert_eq!(error.kind, ErrorKind::Invalid, "{error}");
        assert_eq!(count(&store, "SELECT count(*) FROM pages"), 0);
    }
}

#[test]
fn a_page_cannot_move_into_itself() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[
            put(Table::Pages, "a", json!({})),
            put(Table::Pages, "b", json!({ "parent": "a" })),
            put(Table::Pages, "c", json!({ "parent": "b" })),
        ])
        .unwrap();
    for parent in ["a", "c"] {
        let error = store
            .apply(&[put(Table::Pages, "a", json!({ "parent": parent }))])
            .unwrap_err();
        assert_eq!(error.kind, ErrorKind::Invalid);
    }
    store
        .apply(&[put(Table::Pages, "c", json!({ "parent": "a" }))])
        .unwrap();
}

#[test]
fn erasing_removes_every_trace_and_leaves_a_mark() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[
            put(Table::Pages, "a", json!({ "title": "gizli" })),
            content("a", "metin"),
            put(Table::Comments, "c", json!({ "page": "a" })),
        ])
        .unwrap();
    store
        .apply(&[Op::Erase {
            table: Table::Pages,
            ids: vec!["a".into()],
        }])
        .unwrap();
    for table in ["pages", "contents", "comments", "search"] {
        assert_eq!(
            count(&store, &format!("SELECT count(*) FROM {table}")),
            0,
            "{table}"
        );
    }
    assert_eq!(count(&store, "SELECT count(*) FROM erased"), 1);
    store.apply(&[put(Table::Pages, "a", json!({}))]).unwrap();
    assert_eq!(count(&store, "SELECT count(*) FROM erased"), 0);
}

#[test]
fn unreadable_data_is_reported_and_kept() {
    let dir = tempfile::tempdir().unwrap();
    let garbage = b"bu bir veritabani degil".repeat(400);
    fs::write(dir.path().join("mindfern.db"), &garbage).unwrap();
    assert_eq!(
        Store::open(dir.path()).err().unwrap().kind,
        ErrorKind::Corrupt
    );
    assert_eq!(fs::read(dir.path().join("mindfern.db")).unwrap(), garbage);

    let store = Store::start_fresh(dir.path()).unwrap();
    assert!(store.snapshot().unwrap().pages.is_empty());
    let kept = fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.to_string_lossy().contains("okunamayan"))
        .unwrap();
    assert_eq!(fs::read(kept).unwrap(), garbage);
}

#[test]
fn newer_data_is_not_touched() {
    let dir = tempfile::tempdir().unwrap();
    Store::open(dir.path())
        .unwrap()
        .connection()
        .pragma_update(None, "user_version", 999)
        .unwrap();
    assert_eq!(
        Store::open(dir.path()).err().unwrap().kind,
        ErrorKind::TooNew
    );
}

#[test]
fn a_full_disk_is_reported_and_older_data_stays() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[put(Table::Pages, "a", json!({ "title": "duruyor" }))])
        .unwrap();
    let pages = count(&store, "PRAGMA page_count");
    store
        .connection()
        .pragma_update(None, "max_page_count", pages + 2)
        .unwrap();
    let error = store
        .apply(&[content("a", &"uzun metin ".repeat(50_000))])
        .unwrap_err();
    assert_eq!(error.kind, ErrorKind::Full);
    assert_eq!(store.snapshot().unwrap().pages[0]["title"], "duruyor");
    assert_eq!(store.content("a").unwrap(), None);
}

#[test]
fn files_are_stored_once_and_whole() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let first = store.add_file("a.txt", "text/plain", b"merhaba").unwrap();
    let second = store.add_file("b.txt", "text/plain", b"merhaba").unwrap();
    assert_eq!(first.id, second.id);
    assert_eq!(
        fs::read(store.file_path(&first.id).unwrap()).unwrap(),
        b"merhaba"
    );
    assert_eq!(fs::read_dir(dir.path().join("files")).unwrap().count(), 1);
    assert!(store
        .add_file("c", "x", &vec![0; MAX_FILE_SIZE + 1])
        .is_err());
    assert!(store.file_path("../../mindfern.db").is_err());
}

/// Yazarken öldürülen bir süreç: her parti ya bütün ya hiç yazılmış olmalı.
#[test]
fn killing_the_app_while_writing_never_breaks_data() {
    if let Some(dir) = std::env::var_os("MINDFERN_CRASH_DIR") {
        let mut store = Store::open(dir.as_ref()).unwrap();
        let mut i = count(&store, "SELECT count(*) FROM pages");
        loop {
            let id = format!("p{i}");
            let text = format!("sayfa{i} ").repeat(400);
            store
                .apply(&[
                    put(Table::Pages, &id, json!({ "title": id })),
                    content(&id, &text),
                ])
                .unwrap();
            i += 1;
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let mut last = 0;
    for round in 0..12 {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "killing_the_app_while_writing_never_breaks_data"])
            .env("MINDFERN_CRASH_DIR", dir.path())
            .spawn()
            .unwrap();
        std::thread::sleep(Duration::from_millis(150 + round * 23));
        child.kill().unwrap();
        child.wait().unwrap();

        let store = Store::open(dir.path()).unwrap();
        let pages = count(&store, "SELECT count(*) FROM pages");
        assert!(pages >= last, "yazılmış sayfa kayboldu");
        for table in ["contents", "search"] {
            assert_eq!(
                count(&store, &format!("SELECT count(*) FROM {table}")),
                pages,
                "{table}"
            );
        }
        assert_eq!(
            count(
                &store,
                "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'"
            ),
            pages * 2
        );
        last = pages;
    }
    assert!(last > 12, "deneme yeterince yazmadı: {last}");
    println!("12 kez öldürüldü, {last} sayfa sağlam");
}

#[test]
fn ten_thousand_pages_open_quickly() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut store = Store::open(dir.path()).unwrap();
        let ops: Vec<Op> = (0..10_000)
            .flat_map(|i| {
                let id = format!("p{i}");
                let parent = if i % 10 == 0 {
                    Value::Null
                } else {
                    json!(format!("p{}", i - i % 10))
                };
                let set = json!({ "title": format!("Sayfa {i}"), "parent": parent });
                [
                    put(Table::Pages, &id, set),
                    content(&id, &format!("örnek ışık metni {i} ").repeat(20)),
                ]
            })
            .collect();
        store.apply(&ops).unwrap();
    }
    let start = Instant::now();
    let store = Store::open(dir.path()).unwrap();
    let pages = serde_json::to_vec(&store.snapshot().unwrap()).unwrap();
    let time = start.elapsed();
    println!(
        "10.000 sayfa {time:?} içinde açıldı ({} KB)",
        pages.len() / 1024
    );
    assert_eq!(count(&store, "SELECT count(*) FROM pages"), 10_000);
    assert!(time < Duration::from_secs(2), "{time:?}");
}

#[test]
fn only_real_images_are_recognised() {
    use mindfern_lib::images::mime;
    assert_eq!(mime(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
    assert_eq!(mime(b"\xff\xd8\xff\xe0"), Some("image/jpeg"));
    assert_eq!(mime(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
    assert_eq!(mime(b"\0\0\0\x1cftypheic"), Some("image/heic"));
    assert_eq!(mime(b"RIFF\0\0\0\0WAVE"), None);
    assert_eq!(mime(b"<svg onload=alert(1)>"), None);
    assert_eq!(mime(b""), None);
}

#[test]
fn an_image_is_downloaded_once_and_bad_addresses_are_refused() {
    use mindfern_lib::images::fetch;
    use std::io::{Read, Write};
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", server.local_addr().unwrap());
    std::thread::spawn(move || {
        for client in server.incoming() {
            let mut client = client.unwrap();
            let mut request = [0; 2048];
            let n = client.read(&mut request).unwrap();
            let found = request[..n].starts_with(b"GET /resim%20bir.png");
            let status = if found { "200 OK" } else { "404 Not Found" };
            let head =
                format!("HTTP/1.1 {status}\r\nContent-Length: 4\r\nConnection: close\r\n\r\n");
            client.write_all(head.as_bytes()).unwrap();
            client.write_all(b"veri").unwrap();
        }
    });
    let (name, bytes) = fetch(&format!("{address}/resim%20bir.png?x=1")).unwrap();
    assert_eq!(
        (name.as_str(), bytes.as_slice()),
        ("resim%20bir.png", &b"veri"[..])
    );
    assert_eq!(
        fetch(&format!("{address}/yok")).unwrap_err().kind,
        ErrorKind::Other
    );
    assert_eq!(
        fetch("file:///etc/hosts").unwrap_err().kind,
        ErrorKind::Invalid
    );
    assert_eq!(fetch("ornek").unwrap_err().kind, ErrorKind::Invalid);
}
