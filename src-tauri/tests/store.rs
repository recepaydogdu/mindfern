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

#[test]
fn files_of_an_erased_page_leave_the_disk_unless_used_elsewhere() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let mut add = |name: &str| {
        store
            .add_file(name, "image/png", name.as_bytes())
            .unwrap()
            .id
    };
    let (own, shared, icon, old) = (add("own"), add("shared"), add("icon"), add("old"));
    let shows = |id: &str, files: &[&String]| Op::Content {
        id: id.into(),
        content: json!({ "blocks": files }),
        text: String::new(),
        links: vec![],
        tasks: vec![],
    };
    store
        .apply(&[
            put(Table::Pages, "a", json!({ "icon": { "file": icon } })),
            put(Table::Pages, "b", json!({})),
            shows("a", &[&own, &shared]),
            shows("b", &[&shared]),
            put(
                Table::Versions,
                "v",
                json!({ "page": "b", "content": { "file": old } }),
            ),
        ])
        .unwrap();
    let erase = |id: &str| Op::Erase {
        table: Table::Pages,
        ids: vec![id.into()],
    };
    store.apply(&[erase("a")]).unwrap();
    let left = |store: &Store, id: &str| store.file_path(id).unwrap().is_file();
    assert!(!left(&store, &own) && !left(&store, &icon));
    assert!(left(&store, &shared) && left(&store, &old));
    assert_eq!(count(&store, "SELECT count(*) FROM files"), 2);
    store.apply(&[erase("b")]).unwrap();
    assert!(!left(&store, &shared) && !left(&store, &old));
}

#[test]
fn file_kinds_ranges_and_names_are_safe() {
    use mindfern_lib::files::{can_open, copy_to, mime, range, safe_name, PLAIN};
    assert_eq!(mime("a.MP4", b"x"), "video/mp4");
    assert_eq!(mime("a.txt", b"\x89PNG\r\n\x1a\n"), "image/png");
    assert_eq!(mime("a.svg", b"<svg/>"), PLAIN);
    assert_eq!(mime("a.html", b"<script>"), PLAIN);
    assert_eq!(mime("mp4", b""), PLAIN);

    assert_eq!(range("bytes=0-1", 10), Some((0, 1)));
    assert_eq!(range("bytes=4-", 10), Some((4, 9)));
    assert_eq!(range("bytes=4-99", 10), Some((4, 9)));
    assert_eq!(range("bytes=-3", 10), Some((7, 9)));
    for bad in ["bytes=10-", "bytes=5-2", "bytes=-0", "bytes=", "x"] {
        assert_eq!(range(bad, 10), None, "{bad}");
    }
    assert_eq!(range("bytes=0-", 0), None);

    assert_eq!(safe_name("../../.gizli/şarkı: 1.mp3"), "gizlişarkı 1.mp3");
    assert_eq!(safe_name("fatura\u{202e}fdp.app"), "faturafdp.app");
    assert_eq!(safe_name(" .. "), "dosya");
    assert!(can_open("rapor.PDF") && can_open("a.docx"));
    assert!(!can_open("kur.command") && !can_open("a.App") && !can_open("uzantısız"));

    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("kaynak");
    fs::write(&source, "veri").unwrap();
    let to = dir.path().join("indir");
    let first = copy_to(&to, "not.txt", &source).unwrap();
    fs::write(&first, "kullanıcı değiştirdi").unwrap();
    let second = copy_to(&to, "not.txt", &source).unwrap();
    assert_eq!(second.file_name().unwrap(), "not 2.txt");
    assert_eq!(fs::read_to_string(first).unwrap(), "kullanıcı değiştirdi");
}

#[test]
fn a_site_is_read_for_its_bookmark() {
    use mindfern_lib::files::read_site;
    use std::io::{Read, Write};
    let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", server.local_addr().unwrap());
    std::thread::spawn(move || {
        for client in server.incoming() {
            let mut client = client.unwrap();
            let mut request = [0; 2048];
            let n = client.read(&mut request).unwrap();
            let moved = request[..n].starts_with(b"GET /eski");
            let (head, body) = if moved {
                ("302 Found\r\nLocation: /yeni", String::new())
            } else {
                (
                    "200 OK\r\nContent-Type: text/html; charset=utf-8",
                    "ş".repeat(1024 * 1024),
                )
            };
            let size = body.len();
            let answer = format!(
                "HTTP/1.1 {head}\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n{body}"
            );
            let _ = client.write_all(answer.as_bytes());
        }
    });
    let (last, kind, bytes) = read_site(&format!("{address}/eski")).unwrap();
    assert_eq!(last, format!("{address}/yeni"));
    assert!(kind.starts_with("text/html"));
    assert_eq!(bytes.len(), 1024 * 1024);
    assert_eq!(
        read_site("file:///etc/hosts").unwrap_err().kind,
        ErrorKind::Invalid
    );
}

#[test]
fn oynatici_sayfasi_yalniz_bilinen_istege_yanit_verir() {
    use mindfern_lib::player::{address, page};
    use std::io::{Read, Write};

    let good = page("GET /youtube/dQw4w9WgXcQ?enablejsapi=1&start=42 HTTP/1.1").unwrap();
    assert!(good.contains("/embed/dQw4w9WgXcQ?enablejsapi=1&amp;start=42"));
    for bad in [
        "GET / HTTP/1.1",
        "POST /youtube/dQw4w9WgXcQ HTTP/1.1",
        "GET /youtube/\"><script>x HTTP/1.1",
        "GET /youtube/dQw4w9WgXcQ/../x HTTP/1.1",
        "",
    ] {
        assert!(page(bad).is_none(), "{bad}");
    }

    let address = address().unwrap();
    assert_eq!(address, mindfern_lib::player::address().unwrap());
    let host = address.strip_prefix("http://").unwrap();
    let ask = |name: &str| {
        let mut client = std::net::TcpStream::connect(host).unwrap();
        write!(
            client,
            "GET /youtube/dQw4w9WgXcQ HTTP/1.1\r\nHost: {name}\r\n\r\n"
        )
        .unwrap();
        let mut answer = String::new();
        client.read_to_string(&mut answer).unwrap();
        answer
    };
    assert!(ask(host).starts_with("HTTP/1.1 200"));
    assert!(ask("kotu.example").starts_with("HTTP/1.1 404"));
}
