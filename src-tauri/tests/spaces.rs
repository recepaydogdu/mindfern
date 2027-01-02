//! Çalışma alanları: eski notlardan geçiş, ayrılık, silme ve yarıda kesilme.

use mindfern_lib::cloud;
use mindfern_lib::store::{
    place,
    spaces::{self, Spaces, ASIDE, BEFORE, DELETED, FOLDER, LIST, SHARED, UNFINISHED},
    ErrorKind, Op, Store, Table,
};
use serde_json::{json, Map, Value};
use std::{fs, path::Path};

fn page(id: &str, title: &str) -> Vec<Op> {
    vec![
        Op::Put {
            table: Table::Pages,
            id: id.into(),
            set: json!({ "title": title, "position": "a0", "created_at": 1, "edited_at": 1 })
                .as_object()
                .unwrap()
                .clone(),
        },
        Op::Content {
            id: id.into(),
            content: json!([{ "text": title }]),
            text: format!("{title} gövdesi"),
            links: vec![],
            tasks: vec![],
        },
    ]
}

fn setting(id: &str, value: Value) -> Op {
    Op::Put {
        table: Table::Settings,
        id: id.into(),
        set: Map::from_iter([("value".to_owned(), value)]),
    }
}

fn titles(dir: &Path) -> Vec<String> {
    let pages = Store::open(dir).unwrap().snapshot().unwrap().pages;
    let mut titles: Vec<_> = pages
        .iter()
        .map(|page| page["title"].as_str().unwrap().to_owned())
        .collect();
    titles.sort();
    titles
}

/// Alanlardan önceki sürümün bıraktığı klasör.
fn old_notes(root: &Path) -> String {
    let mut store = Store::open(root).unwrap();
    store.apply(&page("a", "Işık")).unwrap();
    store.apply(&page("b", "Çay")).unwrap();
    store
        .apply(&[
            setting("look", json!("shade")),
            setting("tabs", json!(["a"])),
        ])
        .unwrap();
    store
        .add_file("ek.txt", "text/plain", b"merhaba")
        .unwrap()
        .id
}

fn trash(path: &Path) -> bool {
    fs::remove_dir_all(path).is_ok()
}

#[test]
fn old_notes_become_the_first_space_after_a_full_copy() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let file = old_notes(root);
    let spaces = Spaces::load(root).unwrap();
    assert_eq!(spaces.list.len(), 1);
    assert!(spaces.list[0].first);
    // Notlar yerinden oynamaz; eski sürüm de açabilir.
    assert_eq!(spaces.dir(root, &spaces.open).unwrap(), root);
    assert_eq!(titles(root), ["Işık", "Çay"]);
    let copy = root.join(BEFORE);
    assert_eq!(titles(&copy), ["Işık", "Çay"]);
    let store = Store::open(&copy).unwrap();
    assert_eq!(
        fs::read(store.file_path(&file).unwrap()).unwrap(),
        b"merhaba"
    );
    assert_eq!(
        store.content("a").unwrap(),
        Some(json!([{ "text": "Işık" }]))
    );
    // İkinci açılış kopyayı da listeyi de değiştirmez.
    let mut store = Store::open(root).unwrap();
    store.apply(&page("c", "Yeni")).unwrap();
    drop(store);
    assert_eq!(Spaces::load(root).unwrap(), spaces);
    assert_eq!(titles(&copy), ["Işık", "Çay"]);
}

#[test]
fn a_half_made_copy_is_made_again() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let part = root.join(format!("{BEFORE}.yarim"));
    fs::create_dir_all(&part).unwrap();
    fs::write(part.join("mindfern.db"), b"yarim").unwrap();
    Spaces::load(root).unwrap();
    assert!(!part.exists());
    assert_eq!(titles(&root.join(BEFORE)), ["Işık", "Çay"]);
}

#[test]
fn unreadable_notes_are_not_touched_by_the_change() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    fs::write(
        root.join("mindfern.db"),
        b"bu bir veritabani degil, uzunca bir yazi",
    )
    .unwrap();
    let error = Spaces::load(root).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Corrupt);
    assert!(!root.join(LIST).exists() && !root.join(BEFORE).exists());
    assert_eq!(
        fs::read(root.join("mindfern.db")).unwrap(),
        b"bu bir veritabani degil, uzunca bir yazi"
    );
}

#[test]
fn an_empty_start_needs_no_copy() {
    let root = tempfile::tempdir().unwrap();
    Spaces::load(root.path()).unwrap();
    assert!(root.path().join(LIST).exists() && !root.path().join(BEFORE).exists());
}

#[test]
fn spaces_do_not_see_each_other() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    spaces
        .add(root, "is", "  İş  ", json!("briefcase"))
        .unwrap();
    let dir = spaces.dir(root, "is").unwrap();
    assert_eq!(spaces.list[1].name, "İş");
    let mut store = Store::open(&dir).unwrap();
    store.apply(&page("a", "Toplantı")).unwrap();
    assert!(store.search("Işık").unwrap().is_empty());
    assert_eq!(store.search("Toplantı").unwrap().len(), 1);
    drop(store);
    assert!(Store::open(root)
        .unwrap()
        .search("Toplantı")
        .unwrap()
        .is_empty());
    assert_eq!(titles(&dir), ["Toplantı"]);
    assert_eq!(titles(root), ["Işık", "Çay"]);

    for (id, name) in [
        ("is", "Aynı"),
        ("../x", "Kaçak"),
        ("bos", "  "),
        ("", "Adsız"),
    ] {
        assert_eq!(
            spaces.add(root, id, name, Value::Null).unwrap_err().kind,
            ErrorKind::Invalid
        );
    }
    assert!(!root.join("x").exists() && !root.join(FOLDER).join("bos").exists());

    spaces.change(root, "is", Some("Okul"), None).unwrap();
    spaces.open(root, "is").unwrap();
    let again = Spaces::load(root).unwrap();
    assert_eq!(again, spaces);
    assert_eq!((&*again.open, &*again.list[1].name), ("is", "Okul"));
    assert_eq!(again.list[1].icon, json!("briefcase"));
}

/// Ayarı ve sayfasıyla gelen hazır takım.
fn ready() -> Vec<Op> {
    let mut ops = vec![setting("spaceKind", json!({ "v": 1, "kind": "work" }))];
    ops.extend(page("a", "Toplantı"));
    ops
}

#[test]
fn a_new_space_appears_with_its_pages_or_not_at_all() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    let before = spaces.clone();
    let mut bad = ready();
    bad.push(Op::Put {
        table: Table::Pages,
        id: "x".into(),
        set: Map::from_iter([("olmayan".to_owned(), json!(1))]),
    });
    assert!(spaces
        .add_filled(root, "is", "İş", Value::Null, &bad)
        .is_err());
    assert_eq!((&spaces, &Spaces::load(root).unwrap()), (&before, &before));
    assert!(!root.join(FOLDER).join("is").exists());

    // Aynı kimlikle yeniden denenir.
    spaces
        .add_filled(root, "is", "İş", Value::Null, &ready())
        .unwrap();
    let dir = spaces.dir(root, "is").unwrap();
    assert_eq!(titles(&dir), ["Toplantı"]);
    assert!(!dir.join(UNFINISHED).exists());
    assert_eq!(Spaces::load(root).unwrap(), spaces);
}

/// Uygulama alan açarken ölmüş: listeye girmeyenin klasörü sonraki açılışta kenara taşınır, girenin sayfaları durur.
#[test]
fn a_space_left_half_made_is_cleared_on_the_next_start() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    for id in ["is", "okul"] {
        spaces
            .add_filled(root, id, id, Value::Null, &ready())
            .unwrap();
    }
    let dir = |id: &str| root.join(FOLDER).join(id);
    // Liste yazılmış, işaret kaldırılamamış.
    fs::write(dir("is").join(UNFINISHED), []).unwrap();
    // Dolu ama listede yok.
    fs::create_dir_all(dir("yarim")).unwrap();
    fs::write(dir("yarim").join(UNFINISHED), []).unwrap();
    // İşareti kalkmamış ve listesi eskiye dönmüş alan da böyle görünür: yazılanlar yitmemeli.
    Store::open(&dir("yarim"))
        .unwrap()
        .apply(&page("not", "Notum"))
        .unwrap();
    // Klasör açılır açılmaz ölmüş.
    fs::create_dir_all(dir("bos")).unwrap();
    // Listede olmayan ama işaretsiz klasör kişinin olabilir; dokunulmaz.
    drop(Store::open(&dir("yabanci")).unwrap());

    assert_eq!(Spaces::load(root).unwrap(), spaces);
    assert!(!dir("yarim").exists() && !dir("bos").exists() && dir("yabanci").exists());
    let aside: Vec<_> = fs::read_dir(root.join(ASIDE))
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    assert_eq!(aside.len(), 1);
    assert_eq!(titles(&aside[0]), ["Notum"]);
    assert!(!dir("is").join(UNFINISHED).exists());
    assert_eq!(
        (titles(&dir("is")), titles(&dir("okul"))),
        (vec!["Toplantı".to_owned()], vec!["Toplantı".to_owned()])
    );
}

#[test]
fn a_deleted_space_waits_and_comes_back() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    let first = spaces.open.clone();
    // Tek alan ve açık alan silinemez.
    assert!(spaces.delete(root, &first).is_err());
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    assert!(spaces.delete(root, &first).is_err());
    assert_eq!(titles(root), ["Işık", "Çay"]);

    // İlk alan da silinip geri getirilebilir.
    spaces.open(root, "is").unwrap();
    spaces.delete(root, &first).unwrap();
    assert!(!root.join("mindfern.db").exists() && !root.join("files").exists());
    let mut spaces = Spaces::load(root).unwrap();
    assert_eq!((spaces.list.len(), spaces.deleted.len()), (1, 1));
    let at = spaces.deleted[0].deleted_at.unwrap();
    let day = 24 * 60 * 60 * 1000;
    assert!(spaces.expired(at + 29 * day).is_empty());
    assert_eq!(spaces.expired(at + 31 * day), [first.as_str()]);
    spaces.restore(root, &first).unwrap();
    let spaces = Spaces::load(root).unwrap();
    let dir = spaces.dir(root, &first).unwrap();
    assert_eq!(titles(&dir), ["Işık", "Çay"]);
    assert_eq!(fs::read_dir(dir.join("files")).unwrap().count(), 1);

    let mut spaces = spaces;
    spaces.delete(root, &first).unwrap();
    assert!(spaces.erase(root, &first, &|_| false).is_err());
    assert_eq!(spaces.deleted.len(), 1);
    spaces.erase(root, &first, &trash).unwrap();
    assert!(spaces.deleted.is_empty() && !root.join(DELETED).join(&first).exists());
}

#[test]
fn a_restored_space_waits_before_syncing_again() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    let first = spaces.open.clone();
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    spaces.open(root, "is").unwrap();
    let dir = |spaces: &Spaces| spaces.dir(root, &first).unwrap();
    let why = |spaces: &Spaces| {
        let link = cloud::link(&Store::open(&dir(spaces)).unwrap()).unwrap();
        link.map(|link| (link.state, link.why))
    };
    let turn = |spaces: &mut Spaces| {
        spaces.delete(root, &first).unwrap();
        spaces.restore(root, &first).unwrap();
    };
    // Bağlı olmayan alanda eşitleme tablosu bile açılmaz.
    turn(&mut spaces);
    assert_eq!(why(&spaces), None);

    cloud::bind(&mut Store::open(&dir(&spaces)).unwrap(), "o", "s", false).unwrap();
    turn(&mut spaces);
    let paused = |why: &str| Some(("paused".to_owned(), why.to_owned()));
    assert_eq!(why(&spaces), paused("restored"));

    // Başka bir nedenle zaten durmuşsa o neden kalır.
    let store = Store::open(&dir(&spaces)).unwrap();
    cloud::stop(store.connection(), "paused", "gone").unwrap();
    drop(store);
    turn(&mut spaces);
    assert_eq!(why(&spaces), paused("gone"));
}

/// Bağlı ya da bağlı olmayan, silinmiş bir alan.
fn deleted_space(root: &Path, linked: bool) -> (Spaces, String) {
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    let first = spaces.open.clone();
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    spaces.open(root, "is").unwrap();
    if linked {
        let dir = spaces.dir(root, &first).unwrap();
        cloud::bind(&mut Store::open(&dir).unwrap(), "o", "s", false).unwrap();
    }
    spaces.delete(root, &first).unwrap();
    let gone = Store::open(&root.join(DELETED).join(&first)).unwrap();
    let sql = "PRAGMA wal_checkpoint(TRUNCATE)";
    gone.connection().query_row(sql, [], |_| Ok(())).unwrap();
    (spaces, first)
}

#[test]
fn a_space_that_cannot_sync_is_still_restored() {
    for (kind, linked) in [
        ("bozuk", true),
        ("bozuk", false),
        ("yeni", true),
        ("yok", false),
    ] {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let (mut spaces, first) = deleted_space(root, linked);
        let file = root.join(DELETED).join(&first).join("mindfern.db");
        match kind {
            "bozuk" => fs::write(&file, vec![0xAB; 8192]).unwrap(),
            "yeni" => {
                let store = Store::open(file.parent().unwrap()).unwrap();
                store
                    .connection()
                    .execute("UPDATE cloud SET v = 99", [])
                    .unwrap();
            }
            _ => fs::remove_file(&file).unwrap(),
        }
        spaces.restore(root, &first).unwrap();
        assert!(spaces.deleted.is_empty(), "{kind}");
        if kind == "yeni" {
            assert_eq!(titles(&spaces.dir(root, &first).unwrap()), ["Işık", "Çay"]);
        }
    }
}

#[test]
fn a_space_that_cannot_be_held_waits_another_month() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    let (mut spaces, first) = deleted_space(root, true);
    let old = 1_000;
    spaces.deleted[0].deleted_at = Some(old);
    let dir = root.join(DELETED).join(&first);
    // Başka bir program yazıyor: eşitlemeyi durdurmak şimdilik olmuyor.
    let busy = Store::open(&dir).unwrap();
    busy.connection().execute_batch("BEGIN IMMEDIATE").unwrap();
    assert!(spaces.restore(root, &first).is_err());
    assert!(dir.exists());
    let again = Spaces::load(root).unwrap();
    assert!(again.deleted[0].deleted_at.unwrap() > old);
    let day = 24 * 60 * 60 * 1000;
    let at = again.deleted[0].deleted_at.unwrap();
    assert!(again.expired(at + 29 * day).is_empty());
    busy.connection().execute_batch("ROLLBACK").unwrap();
    drop(busy);
    spaces.restore(root, &first).unwrap();
    assert_eq!(titles(&spaces.dir(root, &first).unwrap()), ["Işık", "Çay"]);
}

#[test]
fn an_interrupted_delete_is_finished_at_the_next_start() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    let first = spaces.open.clone();
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    spaces.open(root, "is").unwrap();

    // İlk alan ayrılırken: ekler gitmiş, veritabanı henüz yerinde.
    fs::create_dir_all(root.join(FOLDER).join(&first)).unwrap();
    fs::rename(
        root.join("files"),
        root.join(FOLDER).join(&first).join("files"),
    )
    .unwrap();
    let spaces = Spaces::load(root).unwrap();
    let dir = spaces.dir(root, &first).unwrap();
    assert_ne!(dir, root);
    assert_eq!(titles(&dir), ["Işık", "Çay"]);
    assert_eq!(fs::read_dir(dir.join("files")).unwrap().count(), 1);

    // Klasör silinenlere gitmiş, liste yazılamamış.
    fs::create_dir_all(root.join(DELETED)).unwrap();
    fs::rename(&dir, root.join(DELETED).join(&first)).unwrap();
    let spaces = Spaces::load(root).unwrap();
    assert_eq!((spaces.list.len(), spaces.deleted.len()), (1, 1));
    // Geri gelirken de aynısı.
    fs::rename(root.join(DELETED).join(&first), &dir).unwrap();
    let spaces = Spaces::load(root).unwrap();
    assert_eq!((spaces.list.len(), spaces.deleted.len()), (2, 0));
    assert_eq!(titles(&dir), ["Işık", "Çay"]);
}

#[test]
fn a_broken_list_is_rebuilt_from_the_folders() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    fs::write(root.join(LIST), b"{ yarim").unwrap();
    let spaces = Spaces::load(root).unwrap();
    assert_eq!(spaces.list.len(), 2);
    assert_eq!(
        titles(&spaces.dir(root, &spaces.open).unwrap()),
        ["Işık", "Çay"]
    );
    fs::write(root.join(LIST), br#"{"v":2,"open":"x","list":[]}"#).unwrap();
    assert_eq!(Spaces::load(root).unwrap_err().kind, ErrorKind::TooNew);
}

#[test]
fn shared_settings_follow_and_the_rest_stays() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut mine = Store::open(root).unwrap().snapshot().unwrap().settings;
    spaces::share(root, &mut mine).unwrap();
    let kept: Map<String, Value> =
        serde_json::from_slice(&fs::read(root.join(SHARED)).unwrap()).unwrap();
    assert_eq!(Value::Object(kept), json!({ "look": "shade" }));

    let ops = [
        setting("mode", json!("dark")),
        setting("pinned", json!(["b"])),
    ];
    spaces::keep_shared(root, &ops).unwrap();
    let mut other = json!({ "look": "old", "tabs": ["z"] })
        .as_object()
        .unwrap()
        .clone();
    spaces::share(root, &mut other).unwrap();
    assert_eq!(
        Value::Object(other),
        json!({ "look": "shade", "mode": "dark", "tabs": ["z"] })
    );
}

/// 0.6.0'dan kalan iki alan: içlerindeki eskimiş renk ortaktakinden farklıdır.
#[test]
fn opening_older_spaces_changes_no_setting() {
    let root = tempfile::tempdir().unwrap();
    let root = root.path();
    old_notes(root);
    let mut spaces = Spaces::load(root).unwrap();
    spaces.add(root, "is", "İş", Value::Null).unwrap();
    let dirs = ["ilk", "is"].map(|id| spaces.dir(root, id).unwrap());
    for (dir, paper) in dirs.iter().zip(["moss", "clay"]) {
        let ops = [
            setting("look", json!({ "paper": paper })),
            setting("sidebarHidden", json!([paper])),
        ];
        Store::open(dir).unwrap().apply(&ops).unwrap();
    }
    let ops = [
        setting("look", json!({ "paper": "berry" })),
        setting("sidebarHidden", json!(["map"])),
    ];
    spaces::keep_shared(root, &ops).unwrap();
    let rows = |dir: &Path| Store::open(dir).unwrap().snapshot().unwrap().settings;
    let all = || {
        (
            fs::read(root.join(SHARED)).unwrap(),
            dirs.each_ref().map(|dir| json!(rows(dir)).to_string()),
        )
    };
    let before = all();
    assert!(before.1[1].contains("clay"));
    Spaces::load(root).unwrap();
    for dir in &dirs {
        let mut seen = rows(dir);
        spaces::share(root, &mut seen).unwrap();
        assert_eq!(seen["look"], json!({ "paper": "berry" }));
        assert_eq!(seen["sidebarHidden"], json!(["map"]));
        assert!(!seen.keys().any(|id| id.starts_with("space")));
    }
    assert_eq!(all(), before);
    // Alanın kendi ayarı ortak kayda geçmez.
    spaces::keep_shared(root, &[setting("spaceLook", json!({ "paper": "lake" }))]).unwrap();
    assert_eq!(all(), before);
}

#[test]
fn only_one_mindfern_opens_the_notes() {
    let root = tempfile::tempdir().unwrap();
    let first = spaces::lock(root.path()).unwrap();
    assert_eq!(spaces::lock(root.path()).unwrap_err().kind, ErrorKind::Busy);
    drop(first);
    spaces::lock(root.path()).unwrap();
}

#[test]
fn every_space_moves_with_the_notes() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asil");
    let to = root.path().join("disk/Mindfern");
    let _lock = spaces::lock(&base).unwrap();
    old_notes(&base);
    let mut spaces = Spaces::load(&base).unwrap();
    spaces.add(&base, "is", "İş", Value::Null).unwrap();
    let dir = spaces.dir(&base, "is").unwrap();
    let mut store = Store::open(&dir).unwrap();
    store.apply(&page("t", "Toplantı")).unwrap();
    let delete = |path: &Path| trash(path) || fs::remove_file(path).is_ok();
    let (store, done) = place::relocate(&base, &base, store, &to, &mut |_, _| {}, &delete);
    assert!(done.unwrap());
    drop(store.unwrap());
    assert_eq!(Spaces::load(&to).unwrap(), spaces);
    assert_eq!(titles(&to), ["Işık", "Çay"]);
    assert_eq!(titles(&spaces.dir(&to, "is").unwrap()), ["Toplantı"]);
    assert!(!base.join(LIST).exists() && !base.join(FOLDER).exists());

    // Asıl klasöre dönüş.
    let store = Store::open(&spaces.dir(&to, "is").unwrap()).unwrap();
    assert_eq!(place::fit(&base, &to, &base), place::Fit::Good);
    let (store, done) = place::relocate(&base, &to, store, &base, &mut |_, _| {}, &delete);
    assert!(done.unwrap());
    assert_eq!(store.unwrap().search("Toplantı").unwrap().len(), 1);
    assert_eq!(titles(&base), ["Işık", "Çay"]);
}

#[test]
fn a_space_set_aside_moves_with_its_last_words() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asil");
    let to = root.path().join("disk/Mindfern");
    old_notes(&base);
    let spaces = Spaces::load(&base).unwrap();
    // Uygulama yazarken ölmüş: son yazılan yalnız günlükte durur, dosyaları açık tutan da kalmamıştır.
    let aside = base.join(ASIDE).join("yarim-1");
    let alive = root.path().join("yazan");
    let mut half = Store::open(&alive).unwrap();
    half.apply(&page("not", "Notum")).unwrap();
    fs::create_dir_all(&aside).unwrap();
    for name in ["mindfern.db", "mindfern.db-wal"] {
        fs::copy(alive.join(name), aside.join(name)).unwrap();
    }
    drop(half);
    let log = |dir: &Path| fs::metadata(dir.join("mindfern.db-wal")).map_or(0, |data| data.len());
    assert!(log(&aside) > 0);

    let store = Store::open(&spaces.dir(&base, &spaces.open).unwrap()).unwrap();
    let delete = |path: &Path| trash(path) || fs::remove_file(path).is_ok();
    let (store, done) = place::relocate(&base, &base, store, &to, &mut |_, _| {}, &delete);
    assert!(done.unwrap());
    drop(store.unwrap());
    assert!(!base.join(ASIDE).exists());
    assert_eq!(titles(&to.join(ASIDE).join("yarim-1")), ["Notum"]);
    // Açık alanın günlüğü eskisi gibi taşınmaz.
    assert_eq!(
        (titles(&to), log(&to)),
        (vec!["Işık".into(), "Çay".into()], 0)
    );
}

#[test]
fn a_backup_carries_the_name_and_the_look_on_screen() {
    let root = tempfile::tempdir().unwrap();
    let base = root.path().join("asil");
    old_notes(&base);
    let mut spaces = Spaces::load(&base).unwrap();
    let first = spaces.open.clone();
    let backup = |id: &str, spaces: &Spaces| {
        let out = root.path().join("yedek.zip");
        let store = Store::open(&spaces.dir(&base, id).unwrap()).unwrap();
        store.export_all(&out, &[], &[]).unwrap();
        let other = tempfile::tempdir().unwrap();
        let mut empty = Store::open(other.path()).unwrap();
        serde_json::to_value(empty.restore(&out).unwrap()).unwrap()["space"].clone()
    };
    // Adsız alanın adı uydurulmaz. Alandaki eski kopya değil, ekrandaki ortak renk gider.
    fs::write(
        base.join("ortak.json"),
        json!({ "look": { "paper": "berry" } }).to_string(),
    )
    .unwrap();
    assert_eq!(
        backup(&first, &spaces),
        json!({ "look": { "paper": "berry" } })
    );
    spaces
        .change(&base, &first, Some("Ev".into()), Some(json!("leaf")))
        .unwrap();
    assert_eq!(
        backup(&first, &spaces),
        json!({ "name": "Ev", "icon": "leaf", "look": { "paper": "berry" } })
    );
    spaces.add(&base, "is", "İş", Value::Null).unwrap();
    assert_eq!(
        backup("is", &spaces),
        json!({ "name": "İş", "icon": null, "look": { "paper": "berry" } })
    );
}
