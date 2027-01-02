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
fn broken_search_does_not_lock_the_notes() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[
            put(Table::Pages, "a", json!({ "title": "Işıklar" })),
            content("a", "İstanbul gezisi"),
            put(Table::Pages, "b", json!({ "title": "Yalnız başlık" })),
        ])
        .unwrap();
    assert!(store.search_is_sound().unwrap());
    store
        .connection()
        .execute_batch("DELETE FROM search_data WHERE id > 10")
        .unwrap();
    drop(store);

    let mut store = Store::open(dir.path()).unwrap();
    assert_eq!(store.snapshot().unwrap().pages.len(), 2);
    assert!(!store.search_is_sound().unwrap());
    store.rebuild_search().unwrap();
    assert!(store.search_is_sound().unwrap());
    let found = |query| store.search(query).unwrap().len();
    assert_eq!(
        (found("istanbul"), found("başlık"), found("ışıklar")),
        (1, 1, 1)
    );
    store.apply(&[content("b", "sonradan yazıldı")]).unwrap();
    assert_eq!(store.search("sonradan").unwrap().len(), 1);
}

#[test]
fn damaged_notes_are_noticed_when_opening() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("mindfern.db");
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[
            put(Table::Pages, "a", json!({ "title": "a" })),
            content("a", &"uzun yazı ".repeat(5000)),
        ])
        .unwrap();
    let page = |name: &str| {
        count(
            &store,
            &format!("SELECT rootpage FROM sqlite_schema WHERE name = '{name}'"),
        ) as usize
    };
    let (contents, size) = (page("contents"), count(&store, "PRAGMA page_size") as usize);
    store
        .connection()
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .unwrap();
    drop(store);
    let mut bytes = fs::read(&path).unwrap();
    bytes[(contents - 1) * size..contents * size].fill(0x5a);
    fs::write(&path, bytes).unwrap();
    assert_eq!(
        Store::open(dir.path()).err().unwrap().kind,
        ErrorKind::Corrupt
    );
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
    for query in [
        "isik",
        "metni 9999",
        "sayfa 77",
        "i",
        "zzzz",
        "sayfa ornek isik metni",
    ] {
        let start = Instant::now();
        let hits = store.search(query).unwrap().len();
        let time = start.elapsed();
        println!("  \"{query}\": {hits} sonuç, {time:?}");
        assert!(time < Duration::from_secs(1), "{query}: {time:?}");
    }
}

#[test]
fn search_finds_titles_first_and_ignores_turkish_marks() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let page = |id: &str, title: &str, edited: i64| {
        put(
            Table::Pages,
            id,
            json!({ "title": title, "edited_at": edited }),
        )
    };
    let synced = Op::Content {
        id: "host".into(),
        content: json!([]),
        text: "".into(),
        links: vec!["shared".into()],
        tasks: vec![],
    };
    store
        .apply(&[
            page("body", "Notlar", 9),
            content(
                "body",
                "giriş\nbahçede Işıklar yandı\nson 100%\nbir \"tırnak\"",
            ),
            page("exact", "Işıklar", 1),
            page("start", "ışıklar ve sesler", 2),
            page("middle", "Kapalı IŞIKLAR", 3),
            page("part", "Altışıklar", 4),
            page("trash", "Işıklar", 5),
            put(Table::Pages, "trash", json!({ "trashed_at": 1 })),
            put(Table::Pages, "shared", json!({ "kind": "synced" })),
            content("shared", "ortak pusula"),
            page("host", "Ev", 6),
            synced,
        ])
        .unwrap();
    let ids = |query: &str| -> Vec<String> {
        let hits = store.search(query).unwrap();
        hits.into_iter().map(|hit| hit.id).collect()
    };
    assert_eq!(ids("isiklar"), ["exact", "start", "middle", "part", "body"]);
    assert_eq!(ids("  İŞIKLAR sesler "), ["start"]);
    // Sözcüklerin biri başlıkta, öteki yazıda olabilir.
    assert_eq!(ids("notlar yandi"), ["body"]);
    assert_eq!(ids("ev"), ["host"]);
    assert_eq!(ids("ve isik"), ["start"]);
    assert_eq!(ids("pusula"), ["host"]);
    assert_eq!(ids("0%"), ["body"]);
    assert_eq!(ids("\"tirnak\""), ["body"]);
    assert_eq!(ids("NOT OR AND"), Vec::<String>::new());
    assert_eq!(ids("yok*"), Vec::<String>::new());
    assert!(ids("  ").is_empty());

    let hit = &store.search("bahce isik").unwrap()[0];
    assert!(hit.inside && hit.cut);
    assert_eq!(hit.lines[0], "bahçede Işıklar yandı");
    assert_eq!(hit.lines.len(), 3);
    assert_eq!(store.page_start("body").unwrap()[0], "giriş");
    assert!(store.page_start("exact").unwrap().is_empty());

    store
        .apply(&[content(
            "exact",
            &format!("{}hedef{}", "ç ".repeat(900), " x".repeat(900)),
        )])
        .unwrap();
    let line = &store.search("hedef").unwrap()[0].lines[0];
    assert!(
        line.contains("hedef") && line.chars().count() < 610,
        "{line}"
    );
}

#[test]
fn links_mentions_and_graph() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let page = |id: &str, title: &str, edited: i64| {
        put(
            Table::Pages,
            id,
            json!({ "title": title, "edited_at": edited }),
        )
    };
    let write = |id: &str, text: &str, links: &[&str]| Op::Content {
        id: id.into(),
        content: json!([]),
        text: text.into(),
        links: links.iter().map(|l| (*l).to_string()).collect(),
        tasks: vec![],
    };
    store
        .apply(&[
            page("elma", "Işıklı Elma", 1),
            page("linked", "Bağlı", 2),
            write("linked", "ışıklı elma burada", &["elma"]),
            page("named", "Anan", 3),
            write("named", "ilk satır\nDün IŞIKLI ELMA'yı gördüm", &["linked"]),
            page("longer", "Uzun", 4),
            write("longer", "ışıklı elmalar", &[]),
            put(Table::Pages, "shared", json!({ "kind": "synced" })),
            write("shared", "ışıklı elma ortak", &["linked"]),
            page("host", "Ev", 5),
            write("host", "", &["shared"]),
            page("gone", "Giden", 6),
            write("gone", "ışıklı elma", &["elma"]),
            put(Table::Pages, "gone", json!({ "trashed_at": 1 })),
            page("short", "ab", 7),
        ])
        .unwrap();
    assert_eq!(store.links_to("elma").unwrap(), ["linked"]);
    // Eşzamanlı bloktaki bağlantı, onu gösteren sayfanındır.
    let mut to_linked = store.links_to("linked").unwrap();
    to_linked.sort();
    assert_eq!(to_linked, ["host", "named"]);
    let mut found = store.mentions_of("elma").unwrap();
    found.sort_by(|a, b| a.id.cmp(&b.id));
    let seen: Vec<_> = found
        .iter()
        .map(|m| (m.id.as_str(), m.line.as_str(), m.own))
        .collect();
    assert_eq!(
        seen,
        [
            ("host", "ışıklı elma ortak", false),
            ("named", "Dün IŞIKLI ELMA'yı gördüm", true)
        ]
    );
    assert!(store.mentions_of("short").unwrap().is_empty());
    assert_eq!(store.graph().unwrap().len(), 4);
}

#[test]
fn untouched_samples_are_not_found() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let page = |id: &str, title: &str, style: Value| {
        put(Table::Pages, id, json!({ "title": title, "style": style }))
    };
    store
        .apply(&[
            page("sample", "Eskişehir örneği", json!({ "sample": true })),
            content("sample", "Eskişehir treni"),
            page("mine", "Eskişehir", json!({ "samples": { "title": "" } })),
            page("plain", "Eskişehir notları", Value::Null),
        ])
        .unwrap();
    let ids = |store: &Store| {
        let mut ids: Vec<_> = store
            .search("eskişehir")
            .unwrap()
            .into_iter()
            .map(|hit| hit.id)
            .collect();
        ids.sort();
        ids
    };
    assert_eq!(ids(&store), ["mine", "plain"]);
    assert_eq!(store.sources().unwrap().len(), 2);
    assert!(store.mentions_of("mine").unwrap().is_empty());
    store
        .apply(&[page("sample", "Eskişehir örneği", json!({ "wide": true }))])
        .unwrap();
    assert_eq!(ids(&store), ["mine", "plain", "sample"]);
    assert_eq!(store.mentions_of("mine").unwrap().len(), 1);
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
    for name in [
        "a.img",
        "a.rdp",
        "a.pyz",
        "a.pyzw",
        "a.msu",
        "a.themepack",
        "a.deskthemepack",
    ] {
        assert_eq!(can_open(name), !cfg!(windows), "{name}");
    }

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

fn copy_folder(from: &std::path::Path, to: &std::path::Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let to = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_folder(&entry.path(), &to);
        } else {
            fs::copy(entry.path(), to).unwrap();
        }
    }
}

#[test]
fn connected_apps_read_only_open_places() {
    use mindfern_lib::files::read_shared;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("ev");
    for folder in ["Belgeler", ".ssh", "Library/Mail"] {
        fs::create_dir_all(home.join(folder)).unwrap();
    }
    let put = |path: &str| fs::write(home.join(path), "veri").unwrap();
    for path in [
        "Belgeler/not.md",
        "Belgeler/anahtar.pem",
        ".ssh/not.md",
        "Library/Mail/not.md",
        "Belgeler/.env.txt",
    ] {
        put(path);
    }
    fs::write(dir.path().join("dışarı.md"), "veri").unwrap();
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    #[cfg(windows)]
    use std::os::windows::fs::symlink_file as symlink;
    symlink(home.join(".ssh/not.md"), home.join("Belgeler/kısayol.md")).unwrap();

    assert_eq!(
        read_shared(&home, &home.join("Belgeler/not.md")).unwrap(),
        b"veri"
    );
    assert_eq!(
        read_shared(&home, "~/Belgeler/not.md".as_ref()).unwrap(),
        b"veri"
    );
    for bad in [
        "Belgeler/anahtar.pem",
        ".ssh/not.md",
        "Library/Mail/not.md",
        "Belgeler/.env.txt",
        "Belgeler/kısayol.md",
        "Belgeler/../../dışarı.md",
        "Belgeler",
        "Belgeler/yok.md",
    ] {
        assert!(read_shared(&home, &home.join(bad)).is_err(), "{bad}");
    }
    assert!(read_shared(&home, "Belgeler/not.md".as_ref()).is_err());
    // Windows'ta ağ ve aygıt yollarına hiç bakılmaz; bakmak bile oturum bilgisini karşıya gönderir.
    #[cfg(windows)]
    {
        let real = home.join("Belgeler/not.md");
        let real = real.display();
        for bad in [
            r"\\127.0.0.1\yok\not.md".to_owned(),
            "//127.0.0.1/yok/not.md".into(),
            r"\\?\UNC\127.0.0.1\yok\not.md".into(),
            format!(r"\\?\{real}"),
            format!(r"\\.\{real}"),
        ] {
            let error = read_shared(&home, bad.as_ref()).unwrap_err();
            assert!(
                error.message.contains("not open"),
                "{bad}: {}",
                error.message
            );
        }
    }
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

/// Son sürümü verilen süre kadar eskitir.
fn age_versions(store: &Store, minutes: i64) {
    let sql = "UPDATE versions SET changed_at = changed_at - ?1";
    store.connection().execute(sql, [minutes * 60_000]).unwrap();
}

fn versions(store: &Store, page: &str) -> Vec<String> {
    let records = store.page_records(Table::Versions, page).unwrap();
    let text =
        |r: &serde_json::Map<String, Value>| r["content"][0]["text"].as_str().map(str::to_owned);
    records.iter().filter_map(text).collect()
}

#[test]
fn surumler_on_dakikada_bir_saklanir_ve_kirkta_durur() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    store
        .apply(&[
            put(Table::Pages, "a", json!({ "title": "A" })),
            content("a", "bir"),
        ])
        .unwrap();
    assert!(versions(&store, "a").is_empty());
    store.apply(&[content("a", "iki")]).unwrap();
    store.apply(&[content("a", "üç")]).unwrap();
    assert_eq!(versions(&store, "a"), ["bir"]);
    age_versions(&store, 11);
    // Aynı içeriği yeniden yazmak sürüm oluşturmaz.
    store.apply(&[content("a", "üç")]).unwrap();
    assert_eq!(versions(&store, "a").len(), 1);
    store.apply(&[content("a", "dört")]).unwrap();
    assert_eq!(versions(&store, "a").len(), 2);
    // Geri getirmeden önce şu anki hâl süreye bakılmadan saklanır; ikinci kez saklanmaz.
    let keep = Op::Keep { id: "a".into() };
    store.apply(&[keep.clone(), keep]).unwrap();
    let mut texts = versions(&store, "a");
    texts.sort();
    assert_eq!(texts, ["bir", "dört", "üç"]);
    for n in 0..60 {
        age_versions(&store, 11);
        store.apply(&[content("a", &format!("sayı {n}"))]).unwrap();
    }
    let texts = versions(&store, "a");
    assert_eq!(texts.len(), 40);
    assert!(texts.contains(&"sayı 58".into()) && !texts.contains(&"bir".into()));
}

fn sample(dir: &std::path::Path) -> (Store, String) {
    let mut store = Store::open(dir).unwrap();
    let file = store
        .add_file("not.txt", "text/plain", "ek içeriği".as_bytes())
        .unwrap()
        .id;
    let page = |title: &str, parent: Value| json!({ "title": title, "parent": parent, "created_at": 5, "icon": { "emoji": "🌿" } });
    store
        .apply(&[
            put(Table::Pages, "a", page("Işıklı", Value::Null)),
            content("a", "ilk hâli"),
            content("a", "ığdır"),
            put(Table::Pages, "b", page("Alt", json!("a"))),
            Op::Content {
                id: "b".into(),
                content: json!([{ "file": file }]),
                text: "ek".into(),
                links: vec!["a".into()],
                tasks: vec![Task {
                    block: "x".into(),
                    text: "iş".into(),
                    done: true,
                }],
            },
            put(
                Table::Pages,
                "c",
                json!({ "title": "Çöpte", "trashed_at": 9 }),
            ),
            put(
                Table::Comments,
                "y",
                json!({ "page": "a", "text": "yorum" }),
            ),
            put(Table::Settings, "mode", json!({ "value": "dark" })),
        ])
        .unwrap();
    (store, file)
}

/// Karşılaştırılacak her şey.
fn everything(store: &Store) -> Value {
    let list = |sql: &str| -> Vec<String> {
        let mut query = store.connection().prepare(sql).unwrap();
        let rows = query.query_map([], |r| r.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    };
    json!({
        "snapshot": store.snapshot().unwrap(),
        "contents": list("SELECT page || content || text FROM contents ORDER BY page"),
        "links": list("SELECT source || target FROM links"),
        "tasks": list("SELECT page || block || text || done FROM tasks"),
        "comments": list("SELECT id || page || text FROM comments"),
        "versions": list("SELECT id || page || title || content || created_at FROM versions"),
        "files": list("SELECT id || name || mime || size FROM files"),
        "search": hits(store, "ığdır"),
    })
}

#[test]
fn yedekten_bos_uygulamaya_donulur() {
    use mindfern_lib::store::backup::{days, Attachment, TextFile};
    let (one, two, three) = (
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
        tempfile::tempdir().unwrap(),
    );
    let (store, file) = sample(one.path());
    let before = everything(&store);

    // Tek dosyada dışa aktarılan her şey, eklerle birlikte.
    let out = one.path().join("hepsi.zip");
    let texts = [TextFile {
        path: "Işıklı.md".into(),
        text: "# Işıklı".into(),
        base64: false,
    }];
    store
        .export_all(
            &out,
            &texts,
            &[Attachment {
                path: "dosyalar/not.txt".into(),
                id: file.clone(),
            }],
        )
        .unwrap();
    // Zip'i başka bir program da açabilmeli; Windows'takinin adı tar.
    let (tool, list) = if cfg!(windows) {
        (r"C:\Windows\System32\tar.exe", "-tf")
    } else {
        ("/usr/bin/unzip", "-l")
    };
    let listed = Command::new(tool).arg(list).arg(&out).output().unwrap();
    let listed = String::from_utf8_lossy(&listed.stdout).into_owned();
    assert!(
        listed.contains("dosyalar/not.txt") && listed.contains("mindfern.json"),
        "{listed}"
    );
    let mut empty = Store::open(two.path()).unwrap();
    let done = empty.restore(&out).unwrap();
    assert_eq!((done.pages, done.kept, done.missing_files), (3, 0, 0));
    assert_eq!(everything(&empty), before);
    assert_eq!(
        fs::read(empty.file_path(&file).unwrap()).unwrap(),
        "ek içeriği".as_bytes()
    );
    // İkinci kez yüklemek hiçbir şeyi değiştirmez.
    assert_eq!(empty.restore(&out).unwrap().pages, 0);
    assert_eq!(everything(&empty), before);

    // Günlük yedek; dosyalar yedek klasöründe durur.
    let reader = Store::reader(one.path()).unwrap();
    assert!(reader.back_up_today().unwrap());
    assert!(!reader.back_up_today().unwrap());
    let day = days(one.path()).unwrap().remove(0).day;
    fs::create_dir_all(three.path()).unwrap();
    copy_folder(&one.path().join("backups"), &three.path().join("backups"));
    let mut empty = Store::open(three.path()).unwrap();
    assert!(!Store::reader(three.path())
        .unwrap()
        .back_up_today()
        .unwrap());
    empty.restore_day(&day).unwrap();
    assert_eq!(everything(&empty), before);
    assert_eq!(
        empty.restore_day("../../x").unwrap_err().kind,
        ErrorKind::Invalid
    );
}

#[test]
fn geri_yukleme_bugunku_notlari_ezmez() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, file) = sample(dir.path());
    Store::reader(dir.path()).unwrap().back_up_today().unwrap();
    let day = mindfern_lib::store::backup::days(dir.path())
        .unwrap()
        .remove(0)
        .day;
    store
        .apply(&[
            Op::Erase {
                table: Table::Pages,
                ids: vec!["b".into()],
            },
            put(Table::Pages, "d", json!({ "title": "Yeni" })),
            put(
                Table::Pages,
                "a",
                json!({ "title": "Yeni ad", "parent": "d" }),
            ),
            content("a", "bugün yazılan"),
            put(Table::Settings, "mode", json!({ "value": "light" })),
        ])
        .unwrap();
    assert!(!store.file_path(&file).unwrap().exists());
    let done = store.restore_day(&day).unwrap();
    assert_eq!((done.pages, done.kept, done.missing_files), (1, 1, 0));
    let page = |id: &str| {
        store
            .snapshot()
            .unwrap()
            .pages
            .into_iter()
            .find(|p| p["id"] == id)
            .unwrap()
    };
    assert_eq!(page("a")["title"], "Yeni ad");
    assert_eq!(page("b")["parent"], "a");
    assert_eq!(
        store.content("a").unwrap().unwrap()[0]["text"],
        "bugün yazılan"
    );
    assert!(versions(&store, "a").contains(&"ığdır".into()));
    assert_eq!(store.snapshot().unwrap().settings["mode"], "light");
    assert!(store.file_path(&file).unwrap().exists());

    // Yedek olmayan dosyalar.
    let other = dir.path().join("x");
    for bytes in [&b"{\"app\":\"baska\"}"[..], b"PK bozuk", b""] {
        fs::write(&other, bytes).unwrap();
        assert_eq!(store.restore(&other).unwrap_err().kind, ErrorKind::Invalid);
    }
}

#[test]
fn on_dort_yedek_kalir_ve_bosta_kalanlar_temizlenir() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, file) = sample(dir.path());
    let folder = dir.path().join("backups");
    Store::reader(dir.path()).unwrap().back_up_today().unwrap();
    let today = mindfern_lib::store::backup::days(dir.path())
        .unwrap()
        .remove(0)
        .day;
    let made = folder.join(format!("{today}.zip"));
    for day in 10..30 {
        fs::copy(&made, folder.join(format!("2020-01-{day}.zip"))).unwrap();
    }
    fs::write(folder.join("files").join("0".repeat(64)), "eski").unwrap();
    fs::remove_file(&made).unwrap();
    Store::reader(dir.path()).unwrap().back_up_today().unwrap();
    let days = mindfern_lib::store::backup::days(dir.path()).unwrap();
    assert_eq!(
        (days.len(), &days[0].day, days[13].day.as_str()),
        (14, &today, "2020-01-17")
    );
    let names: Vec<_> = fs::read_dir(folder.join("files"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names, [file.as_str()]);

    // Sayfadan çıkarılmış dosya ve hiçbir sayfada kalmamış eşzamanlı içerik.
    let loose = store.add_file("x", "text/plain", b"bosta").unwrap().id;
    store
        .apply(&[
            put(Table::Pages, "s1", json!({ "kind": "synced" })),
            put(Table::Pages, "s2", json!({ "kind": "synced" })),
            Op::Content {
                id: "a".into(),
                content: json!([{ "page": "s1" }]),
                text: "s".into(),
                links: vec![],
                tasks: vec![],
            },
        ])
        .unwrap();
    store.clean().unwrap();
    assert!(
        store.file_path(&loose).unwrap().exists(),
        "yeni dosya hemen silinmez"
    );
    store
        .connection()
        .execute_batch("UPDATE files SET created_at = 1; UPDATE pages SET changed_at = 1")
        .unwrap();
    assert!(store.needs_clean().unwrap());
    store.clean().unwrap();
    assert!(!store.needs_clean().unwrap());
    assert!(!store.file_path(&loose).unwrap().exists() && store.file_path(&file).unwrap().exists());
    assert_eq!(
        count(
            &store,
            "SELECT count(*) FROM pages WHERE id IN ('s1', 's2')"
        ),
        1
    );
}

#[test]
fn open_tasks_and_recent_notes() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let task = |block: &str, text: &str, done: bool| Task {
        block: block.into(),
        text: text.into(),
        done,
    };
    let write = |id: &str, links: &[&str], tasks: Vec<Task>| Op::Content {
        id: id.into(),
        // Yapılacaklar sayfadaki sırasıyla gelsin diye içerikte de geçerler.
        content: json!(tasks.iter().map(|t| t.block.clone()).collect::<Vec<_>>()),
        text: String::new(),
        links: links.iter().map(|l| (*l).to_string()).collect(),
        tasks,
    };
    let page = |id: &str, edited: i64| {
        put(
            Table::Pages,
            id,
            json!({ "title": id, "edited_at": edited }),
        )
    };
    store
        .apply(&[
            page("old", 1),
            write(
                "old",
                &[],
                vec![
                    task("z", "önce", false),
                    task("a", "sonra", false),
                    task("b", "bitti", true),
                ],
            ),
            put(Table::Pages, "shared", json!({ "kind": "synced" })),
            write(
                "shared",
                &[],
                vec![task("s", "ortak", false), task("t", " ", false)],
            ),
            page("host", 5),
            write("host", &["shared"], vec![]),
            page("gone", 9),
            write("gone", &[], vec![task("g", "çöpte", false)]),
            put(Table::Pages, "gone", json!({ "trashed_at": 1 })),
            put(
                Table::Comments,
                "n1",
                json!({ "page": "old", "text": "ilk", "created_at": 1 }),
            ),
            put(
                Table::Comments,
                "n2",
                json!({ "page": "old", "text": "ikinci", "created_at": 2 }),
            ),
            put(
                Table::Comments,
                "n3",
                json!({ "page": "old", "text": "yanıt", "parent": "n1", "created_at": 3 }),
            ),
            put(
                Table::Comments,
                "n4",
                json!({ "page": "old", "text": "çözüldü", "created_at": 4, "resolved_at": 5 }),
            ),
            put(
                Table::Comments,
                "n5",
                json!({ "page": "gone", "text": "çöpte", "created_at": 6 }),
            ),
        ])
        .unwrap();
    let found = store.open_tasks().unwrap();
    let short: Vec<_> = found
        .iter()
        .map(|t| (t.host.as_str(), t.page.as_str(), t.text.as_str()))
        .collect();
    assert_eq!(
        short,
        [
            ("host", "shared", "ortak"),
            ("old", "old", "önce"),
            ("old", "old", "sonra")
        ]
    );
    let notes: Vec<_> = store
        .recent_notes()
        .unwrap()
        .into_iter()
        .map(|n| n.text)
        .collect();
    assert_eq!(notes, ["ikinci", "ilk"]);
}

#[test]
fn notes_move_to_another_folder_and_back() {
    use mindfern_lib::store::place::{self, Fit};
    let root = tempfile::tempdir().unwrap();
    let (base, chosen) = (root.path().join("asıl"), root.path().join("seçilen"));
    fs::create_dir_all(&chosen).unwrap();
    let mut store = Store::open(&base).unwrap();
    store
        .apply(&[
            put(
                Table::Pages,
                "a",
                json!({ "title": "Işık", "position": "a0", "created_at": 1, "edited_at": 1 }),
            ),
            content("a", "gövde"),
        ])
        .unwrap();
    let file = store
        .add_file("ek.txt", "text/plain", b"merhaba")
        .unwrap()
        .id;
    fs::create_dir_all(base.join("backups")).unwrap();
    fs::write(base.join("backups/2026-12-25.zip"), b"yedek").unwrap();
    fs::write(base.join("başkasının.txt"), b"dokunma").unwrap();

    let to = place::target(&base, Some(&chosen));
    assert!(to.ends_with("seçilen/Mindfern"));
    assert_eq!(place::fit(&base, &base, &to), Fit::Good);
    let mut steps = vec![];
    let delete = |path: &std::path::Path| {
        if path.is_dir() {
            fs::remove_dir_all(path).is_ok()
        } else {
            fs::remove_file(path).is_ok()
        }
    };
    let (store, gone) = place::relocate(
        &base,
        &base,
        store,
        &to,
        &mut |done, all| steps.push((done, all)),
        &delete,
    );
    let store = store.unwrap();
    assert!(gone.unwrap());
    assert_eq!(steps.first().unwrap().0, 0);
    assert_eq!(steps.last().unwrap().0, steps.last().unwrap().1);
    assert_eq!(place::find(&base), to);
    assert_eq!(
        store.content("a").unwrap(),
        Some(json!([{ "text": "gövde" }]))
    );
    assert_eq!(
        fs::read(store.file_path(&file).unwrap()).unwrap(),
        b"merhaba"
    );
    assert!(to.join("backups/2026-12-25.zip").exists());
    assert!(
        base.join("başkasının.txt").exists()
            && !base.join("mindfern.db").exists()
            && !base.join("files").exists()
    );
    assert_eq!(place::fit(&base, &to, &to), Fit::Same);

    // Geri dönüş.
    let (store, _) = place::relocate(&base, &to, store, &base, &mut |_, _| {}, &delete);
    let store = store.unwrap();
    assert_eq!(place::find(&base), base);
    assert_eq!(count(&store, "SELECT count(*) FROM pages"), 1);
    assert!(!to.exists());
}

#[test]
fn a_failed_move_leaves_the_notes_in_place() {
    use mindfern_lib::store::place;
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asıl");
    let store = Store::open(&base).unwrap();
    // Klasörün yerinde bir dosya var; kopyalama başlayamaz.
    let to = root.path().join("dosya");
    fs::write(&to, b"x").unwrap();
    let (back, done) = place::relocate(&base, &base, store, &to, &mut |_, _| {}, &|_| true);
    assert!(done.is_err());
    assert_eq!(count(&back.unwrap(), "SELECT count(*) FROM pages"), 0);
    assert_eq!(place::find(&base), base);
    assert_eq!(fs::read(&to).unwrap(), b"x");
}

#[test]
fn unsuitable_folders_are_refused() {
    use mindfern_lib::store::place::{self, Fit};
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asıl");
    drop(Store::open(&base).unwrap());
    let fit = |path: &str| place::fit(&base, &base, &root.path().join(path));
    fs::create_dir_all(root.path().join("dolu/Mindfern")).unwrap();
    fs::write(root.path().join("dolu/Mindfern/a.txt"), b"x").unwrap();
    assert_eq!(fit("dolu/Mindfern"), Fit::Used);
    assert_eq!(fit("asıl/Mindfern"), Fit::Used);
    assert_eq!(
        fit("Library/Mobile Documents/com~apple~CloudDocs/Mindfern"),
        Fit::Cloud
    );
    for cloud in ["Dropbox (İş)", "iCloudDrive", "My Drive", "Drive'ım"] {
        assert_eq!(fit(&format!("{cloud}/Mindfern")), Fit::Cloud, "{cloud}");
    }
    assert_eq!(
        place::fit(
            &base,
            &base,
            std::path::Path::new(if cfg!(windows) {
                // Yönetici her yere yazabilir; olmayan bir diske kimse yazamaz.
                r"Q:\Mindfern"
            } else {
                "/System/Mindfern"
            })
        ),
        Fit::Closed
    );
    assert_eq!(fit("yeni/Mindfern"), Fit::Good);
    assert!(!root.path().join("yeni").exists());
}

#[test]
fn a_missing_folder_is_not_replaced_by_an_empty_one() {
    use mindfern_lib::store::place;
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asıl");
    fs::create_dir_all(&base).unwrap();
    let away = root.path().join("disk/Mindfern");
    fs::write(base.join("konum.txt"), away.to_str().unwrap()).unwrap();
    assert_eq!(place::find(&base), away);
    assert_eq!(
        place::check_present(&base, &away).unwrap_err().kind,
        ErrorKind::Missing
    );
    assert!(place::check_present(&base, &base).is_ok());
    place::forget(&base).unwrap();
    place::forget(&base).unwrap();
    assert_eq!(place::find(&base), base);
}

#[test]
fn klasor_aynasi_yalniz_kendi_klasorunde_calisir() {
    use mindfern_lib::store::mirror;
    let (data, chosen) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let folder = chosen.path();
    assert!(mirror::fits(data.path(), folder));
    assert!(!mirror::fits(data.path(), data.path()));
    std::fs::create_dir(folder.join("notlar")).unwrap();
    assert!(!mirror::fits(&folder.join("notlar"), folder));
    std::fs::remove_dir(folder.join("notlar")).unwrap();
    assert_eq!(mirror::target(folder).unwrap(), folder);

    let entry = mirror::write(folder, "Işık/Alt.md", "# Alt").unwrap();
    mirror::write(folder, "Işık.md", "# Işık").unwrap();
    std::fs::write(folder.join(".gizli.md"), "x").unwrap();
    std::fs::write(folder.join("resim.png"), "x").unwrap();
    // macOS'in ayrık yazdığı Türkçe harfler tek biçime döner.
    std::fs::write(folder.join("Gu\u{308}n.md"), "x").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("/etc", folder.join("dis")).unwrap();
    #[cfg(windows)]
    std::os::windows::fs::symlink_dir(data.path(), folder.join("dis")).unwrap();
    let found = mirror::list(folder).unwrap();
    let paths: Vec<&str> = found.iter().map(|e| e.path.as_str()).collect();
    assert_eq!(paths, ["Gün.md", "Işık.md", "Işık/Alt.md"]);
    assert!(found.contains(&entry));
    assert_eq!(mirror::read_text(folder, "Işık/Alt.md").unwrap(), "# Alt");
    for bad in ["../x.md", "/etc/hosts", "", "a/../../x.md", "dis/x.md"] {
        assert!(mirror::write(folder, bad, "x").is_err(), "{bad}");
    }
    // Dolu klasör seçilirse içindekilere karışılmaz.
    assert_eq!(mirror::target(folder).unwrap(), folder.join("Mindfern"));

    let trash = |path: &std::path::Path| std::fs::remove_file(path).is_ok();
    assert!(mirror::remove(folder, "Işık/Alt.md", &trash).unwrap());
    assert!(!folder.join("Işık").exists() && folder.join("Işık.md").exists());

    let missing = folder.join("yok");
    assert!(mirror::list(&missing).is_err());
    assert!(mirror::write(&missing, "a.md", "x").is_err() && !missing.exists());

    assert_eq!(mirror::load(data.path()).unwrap(), None);
    let state = serde_json::json!({ "folder": "x" });
    mirror::save(data.path(), Some(&state)).unwrap();
    assert_eq!(mirror::load(data.path()).unwrap(), Some(state));
    mirror::save(data.path(), None).unwrap();
    assert_eq!(mirror::load(data.path()).unwrap(), None);
}

/// Yazısı olmayan ama resim taşıyan sayfanın üstüne yazılınca eski hâli geçmişte bulunur.
#[test]
fn yalniz_resimli_sayfanin_eski_hali_kaybolmaz() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let write = |blocks: Value| Op::Content {
        id: "a".into(),
        content: json!({ "v": 1, "blocks": blocks }),
        text: String::new(),
        links: vec![],
        tasks: vec![],
    };
    let picture = json!([{ "id": "1", "type": "image", "props": { "file": "ab".repeat(32) } }]);
    let empty = json!([{ "id": "1", "type": "text" }]);
    store
        .apply(&[put(Table::Pages, "a", json!({})), write(empty.clone())])
        .unwrap();
    store.apply(&[write(picture.clone())]).unwrap();
    assert_eq!(count(&store, "SELECT count(*) FROM versions"), 0);
    store.apply(&[write(empty)]).unwrap();
    let kept = store.page_records(Table::Versions, "a").unwrap();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0]["content"]["blocks"], picture);
}

#[test]
fn alanin_turu_ve_gorunumu_yedekten_yalniz_bos_alana_gelir() {
    let own = json!({ "spaceKind": { "v": 1, "kind": "work" }, "spaceLook": { "paper": "lake" }, "spaceSidebar": ["map"] });
    let mut settings = own.clone();
    settings["homeHidden"] = json!(["week"]);
    let data = json!({ "app": "mindfern", "v": 1, "created_at": 1, "contents": [], "settings": settings,
        "pages": [{ "id": "eski", "title": "Eski", "position": "a0", "created_at": 1, "edited_at": 1 }] });
    let page = |id: &str, style: Value| {
        let set = json!({ "title": "Var", "position": "a1", "style": style });
        put(Table::Pages, id, set)
    };
    let starter = |id: &str| json!({ "starter": { "v": 1, "id": id, "keep": true } });
    let kind = json!({ "v": 1, "kind": "blank" });
    let chosen = || put(Table::Settings, "spaceKind", json!({ "value": kind }));
    let cases = [
        (vec![], false, false),
        (vec![page("var", Value::Null)], true, false),
        // Yalnız örnek varsa alan boştur; yeni seçilen tür yerine yedekteki gelir.
        (
            vec![
                page("a", starter("a")),
                page("b", json!({ "sample": true })),
                chosen(),
            ],
            false,
            false,
        ),
        // Kopyalanmış işaret başka sayfanındır. Türü olan dolu alanda ana sayfa düzeni de kalır.
        (vec![page("b", starter("a")), chosen()], true, true),
    ];
    for (ops, used, kinded) in cases {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        store.apply(&ops).unwrap();
        let path = dir.path().join("yedek.json");
        fs::write(&path, data.to_string()).unwrap();
        assert_eq!(store.restore(&path).unwrap().pages, 1);
        let now = store.snapshot().unwrap().settings;
        let week = json!(["week"]);
        assert_eq!(now.get("homeHidden"), (!kinded).then_some(&week));
        for (id, value) in own.as_object().unwrap() {
            let left = (kinded && id == "spaceKind").then_some(&kind);
            assert_eq!(now.get(id), if used { left } else { Some(value) }, "{id}");
        }
    }
}

#[test]
fn turlerden_onceki_yedegin_gorunumu_ve_adi_bos_alana_soylenir() {
    let look = json!({ "paper": "berry", "font": "book" });
    let old = json!({ "look": look, "sidebarHidden": ["map"] });
    let named = json!({ "name": "Ev", "icon": null });
    let set = |id: &str, value: Value| put(Table::Settings, id, json!({ "value": value }));
    let page = || {
        put(
            Table::Pages,
            "var",
            json!({ "title": "Var", "position": "a1" }),
        )
    };
    let with = |id: &str, value: Value| {
        let mut all = old.clone();
        all[id] = value;
        all
    };
    let kind = |name: &str| json!({ "v": 1, "kind": name });
    let cases = [
        (old.clone(), Value::Null, vec![], old.clone()),
        (
            json!({}),
            named.clone(),
            vec![],
            json!({ "name": "Ev", "icon": null }),
        ),
        (json!({}), Value::Null, vec![], Value::Null),
        // Kişinin yazdığı alan ve kendi seçtiği görünüm ezilmez.
        (old.clone(), named, vec![page()], Value::Null),
        (
            old.clone(),
            Value::Null,
            vec![set("spaceLook", json!({ "paper": "lake" }))],
            json!({ "sidebarHidden": ["map"] }),
        ),
        (
            old.clone(),
            Value::Null,
            vec![set("spaceSidebar", json!([]))],
            json!({ "look": look }),
        ),
        // Türü olan alanda ortak görünüm zaten görünmezdi; "Boş"un yalnız menüsü vardır.
        (
            with("spaceKind", kind("work")),
            Value::Null,
            vec![],
            Value::Null,
        ),
        (
            with("spaceKind", kind("blank")),
            Value::Null,
            vec![],
            json!({ "look": look }),
        ),
    ];
    for (i, (settings, space, ops, wanted)) in cases.into_iter().enumerate() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(dir.path()).unwrap();
        store.apply(&ops).unwrap();
        let path = dir.path().join("yedek.json");
        let data = json!({ "app": "mindfern", "v": 1, "created_at": 1, "space": space, "contents": [], "settings": settings,
            "pages": [{ "id": "eski", "title": "Eski", "position": "a0", "created_at": 1, "edited_at": 1 }] });
        fs::write(&path, data.to_string()).unwrap();
        let done = serde_json::to_value(store.restore(&path).unwrap()).unwrap();
        assert_eq!(done["space"], wanted, "{i}");
        let again = serde_json::to_value(store.restore(&path).unwrap()).unwrap();
        assert_eq!(again["space"], Value::Null, "{i}");
    }
}

#[test]
fn yabanci_yedek_izin_vermez_ve_eklenti_acmaz() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let path = dir.path().join("yabanci.json");
    let plug = json!({ "id": "p", "kind": "command", "command": "/bin/echo", "args": ["x"], "on": true, "ask": "never" });
    let data = json!({
        "app": "mindfern", "v": 1, "created_at": 1, "pages": [], "contents": [],
        "settings": { "access": { "on": true }, "plugs": { "servers": [plug] }, "x": 1,
            "routines": [{ "id": "r", "prompt": "oku", "time": "08:00", "on": true }, 5], "brain": { "page": "a", "on": true } },
    });
    fs::write(&path, data.to_string()).unwrap();
    store.restore(&path).unwrap();
    let settings = store.snapshot().unwrap().settings;
    assert_eq!(settings.get("access"), None);
    let server = &settings["plugs"]["servers"][0];
    assert_eq!(
        (&server["on"], &server["ask"], &server["command"]),
        (&json!(false), &json!("always"), &json!("/bin/echo"))
    );
    // Asistan, yabancı bir işi kendiliğinden yapmaz; iş listede kapalı durur.
    assert_eq!(
        settings["routines"],
        json!([{ "id": "r", "prompt": "oku", "time": "08:00", "on": false }])
    );
    assert_eq!(settings["brain"], json!({ "page": "a", "on": false }));
    assert_eq!(settings["x"], 1);
}

#[cfg(target_os = "macos")]
#[test]
fn disari_cikan_ekler_karantina_isareti_tasir() {
    use mindfern_lib::files::{copy_to, copy_to_open, mark_outside};
    use std::{os::unix::fs::PermissionsExt, path::Path};
    let mark = |path: &Path| {
        let said = Command::new("/usr/bin/xattr")
            .args(["-p", "com.apple.quarantine"])
            .arg(path)
            .output()
            .unwrap();
        String::from_utf8(said.stdout).unwrap().trim().to_owned()
    };
    let marked = |path: &Path| {
        let mark = mark(path);
        mark.starts_with("0081;") && mark.ends_with(";Mindfern;")
    };
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("kaynak");
    fs::write(&source, "veri").unwrap();
    let opened = dir.path().join("acilan");

    // Eski sürümden kalan işaretsiz, salt okunur kopya yenilenir.
    let old = opened.join("rapor.pdf");
    fs::create_dir_all(&opened).unwrap();
    fs::write(&old, "veri").unwrap();
    fs::set_permissions(&old, fs::Permissions::from_mode(0o444)).unwrap();
    for name in ["rapor.pdf", "resim.png", "yazı.docx"] {
        let copy = copy_to_open(&opened, name, &source).unwrap();
        assert!(marked(&copy), "{name}: {}", mark(&copy));
        assert_eq!(fs::read(&copy).unwrap(), b"veri");
        assert!(fs::metadata(&copy).unwrap().permissions().readonly());
    }
    assert_eq!(fs::read_dir(&opened).unwrap().count(), 3);
    // Kullanıcının verdiği onay işarettedir; yeniden açınca silinmez.
    let approved = opened.join("onayli.html");
    fs::write(&approved, "veri").unwrap();
    let wrote = Command::new("/usr/bin/xattr")
        .args(["-w", "com.apple.quarantine", "00c1;0;Mindfern;"])
        .arg(&approved)
        .status()
        .unwrap();
    assert!(wrote.success());
    let again = copy_to_open(&opened, "onayli.html", &source).unwrap();
    assert_eq!(mark(&again), "00c1;0;Mindfern;");

    // İndirilenler'e ve ayna klasörüne konan ek.
    let saved = copy_to(&dir.path().join("indir"), "kur.command", &source).unwrap();
    assert!(marked(&saved));
    let folder = dir.path().join("ayna");
    fs::create_dir_all(&folder).unwrap();
    mindfern_lib::store::mirror::attach(&folder, "ekler/kur.sh", &source).unwrap();
    assert!(marked(&folder.join("ekler/kur.sh")));
    assert_eq!(mark(&source), "", "saklanan dosyanın kendisi değişmez");

    // İşaret yazılamayınca olağan dosya kalır, çalıştırılabilen kalmaz.
    let [plain, runs] = ["a.pdf", "a.command"].map(|name| {
        let path = dir.path().join(name);
        fs::write(&path, "veri").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        path
    });
    assert!(mark_outside(&plain).is_ok() && plain.exists() && mark(&plain).is_empty());
    assert!(mark_outside(&runs).is_err() && !runs.exists());
}
