//! Eşitlemenin sunucusuz sınanabilen kuralları. Uçtan uca denemeler `tests/mac-sync.test.ts` içindedir.

use mindfern_lib::{
    cloud::{
        self,
        pass::{wait_for, Brake, End, Pass},
        wire::{Fault, Wire},
    },
    store::{Op, SeenOp, Store},
};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "mindfern-bulut-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn ops(value: Value) -> Vec<Op> {
    serde_json::from_value(value).unwrap()
}
fn one<T: rusqlite::types::FromSql>(store: &Store, sql: &str) -> T {
    store.connection().query_row(sql, [], |r| r.get(0)).unwrap()
}

/// Verilen işi yapan sahte sunucu; her isteği yazar.
struct Fake<F: Fn(&str, &Value) -> Result<Value, Fault>>(F, Mutex<Vec<(String, String)>>);
impl<F: Fn(&str, &Value) -> Result<Value, Fault>> Wire for Fake<F> {
    fn ask(&self, work: &str, _: Option<&str>, body: &Value) -> Result<Value, Fault> {
        self.1.lock().unwrap().push((work.into(), body.to_string()));
        (self.0)(work, body)
    }
}

fn pass<W: Wire>(place: &Mutex<Store>, wire: &W) -> End {
    Pass {
        place,
        wire,
        owner: &"a".repeat(64),
        tab: "deneme",
        name: "Deneme",
        icon: &Value::Null,
        brake: Brake::Ask,
        mood: cloud::pass::Mood::default(),
        stop: &AtomicBool::new(false),
    }
    .run()
    .unwrap()
    .end
}
/// Boş alanla ilk tanışmanın yanıtları; gönderim `apply`a kalır.
fn greet(work: &str, body: &Value) -> Option<Value> {
    match work {
        "list" => Some(json!({ "list": [], "deleted": [] })),
        "add" | "fill" => Some(Value::Null),
        "changes" => Some(json!({
            "from": body["since"], "rev": body["since"], "born": "b1",
            "pages": [], "settings": {}, "comments": [], "contents": [], "erased": []
        })),
        _ => None,
    }
}

#[test]
fn an_unlinked_space_never_reaches_the_network() {
    let dir = Folder::new();
    let mut store = Store::open(&dir.0).unwrap();
    store
        .apply(&ops(
            json!([{ "op": "put", "table": "pages", "id": "a", "set": { "title": "A" } }]),
        ))
        .unwrap();
    let look = |store: &Store| -> (i64, String, i64) {
        (
            one(store, "SELECT total_changes()"),
            one(store, "SELECT group_concat(sql) FROM sqlite_schema"),
            one(store, "PRAGMA user_version"),
        )
    };
    let before = look(&store);
    let place = Mutex::new(store);
    let wire = Fake(|_, _| panic!("istek çıktı"), Mutex::default());
    assert_eq!(pass(&place, &wire), End::Unlinked);
    let mut store = place.into_inner().unwrap();
    assert_eq!(look(&store), before);
    assert!(!before.1.contains("cloud"));
    // Arayüz ne gördüğünü söylese de bağlı olmayan alanda kayıt eskisi gibidir.
    let seen: Vec<SeenOp> = serde_json::from_value(json!([
        { "op": "put", "table": "pages", "id": "a", "set": { "title": "B" }, "was": { "title": "başka" } }
    ]))
    .unwrap();
    store.apply_seen(&seen).unwrap();
    assert_eq!(one::<String>(&store, "SELECT title FROM pages"), "B");
    assert!(!look(&store).1.contains("cloud"));
}

#[test]
fn writing_does_not_wait_for_a_slow_network() {
    let dir = Folder::new();
    let mut store = Store::open(&dir.0).unwrap();
    store
        .apply(&ops(
            json!([{ "op": "put", "table": "pages", "id": "a", "set": { "title": "A" } }]),
        ))
        .unwrap();
    cloud::bind(&mut store, &"a".repeat(64), "alan", false).unwrap();
    let place = Mutex::new(store);
    std::thread::scope(|scope| {
        let (asked, waiting) = std::sync::mpsc::channel();
        let (wrote, written) = std::sync::mpsc::channel();
        let place = &place;
        // Ağ, yazmalar bitene kadar yanıt vermez. Süre yalnız takılan sınamayı bitirir, hızı ölçmez.
        let network = scope.spawn(move || {
            let in_time = AtomicBool::new(false);
            let wire = Fake(
                |work, body| {
                    greet(work, body).map_or_else(
                        || {
                            asked.send(()).unwrap();
                            let said = written.recv_timeout(Duration::from_secs(60));
                            in_time.store(said.is_ok(), Ordering::Relaxed);
                            Err(Fault::Offline)
                        },
                        Ok,
                    )
                },
                Mutex::default(),
            );
            assert_eq!(pass(place, &wire), End::Failed(Fault::Offline));
            in_time.into_inner()
        });
        waiting.recv().unwrap();
        for i in 0..20 {
            let write = json!([{ "op": "put", "table": "pages", "id": "a", "set": { "title": format!("A{i}") } }]);
            place.lock().unwrap().apply(&ops(write)).unwrap();
        }
        // Süre dolduysa karşıda dinleyen kalmamıştır; sonucu aşağıdaki satır söyler.
        let _ = wrote.send(());
        assert!(
            network.join().unwrap(),
            "yazmalar ağın yanıtını bekledi: kilit istek boyunca tutuluyor"
        );
    });
}

#[test]
fn commands_permissions_and_addresses_never_leave() {
    let dir = Folder::new();
    let mut store = Store::open(&dir.0).unwrap();
    let names = [
        "plugs",
        "access",
        "site",
        "assistant",
        "look",
        "language",
        "hotkey",
        "yarın-eklenen",
    ];
    let settings: Vec<Value> = names
        .iter()
        .map(
            |id| json!({ "op": "put", "table": "settings", "id": id, "set": { "value": "GIZLI" } }),
        )
        .collect();
    store.apply(&ops(json!(settings))).unwrap();
    store
        .apply(&ops(
            json!([{ "op": "put", "table": "settings", "id": "trashDays", "set": { "value": 30 } }]),
        ))
        .unwrap();
    cloud::bind(&mut store, &"a".repeat(64), "alan", false).unwrap();
    let place = Mutex::new(store);
    let wire = Fake(
        |work, body| greet(work, body).ok_or(Fault::Offline),
        Mutex::default(),
    );
    assert_eq!(pass(&place, &wire), End::Failed(Fault::Offline));
    let asked = wire.1.into_inner().unwrap();
    let (work, body) = asked.last().unwrap();
    assert_eq!(work, "apply");
    assert!(body.contains("trashDays"));
    assert!(asked.iter().all(|(_, body)| !body.contains("GIZLI")));
}

#[test]
fn an_odd_answer_does_not_stop_the_rest() {
    let dir = Folder::new();
    let mut store = Store::open(&dir.0).unwrap();
    cloud::bind(&mut store, &"a".repeat(64), "alan", true).unwrap();
    let place = Mutex::new(store);
    // Sunucu bozuk ya da kötü niyetli olsa da komut taşıyan ayar buraya yazılamaz.
    let wire = Fake(
        |work, body| {
            let mut said = greet(work, body).ok_or(Fault::Offline)?;
            if work == "changes" {
                said["rev"] = json!(5);
                said["settings"] =
                    json!({ "plugs": { "komut": "rm" }, "access": {}, "trashDays": 7 });
                said["pages"] = json!([
                    { "id": "p", "title": "P", "tanınmayan": 1 }, { "yok": 1 }, 5,
                    { "id": "bilinmeyen", "kind": "tanınmayan tür" }, { "id": "yanlış", "title": 5 }, { "id": "s", "title": "Son" }
                ]);
            }
            Ok(said)
        },
        Mutex::default(),
    );
    assert_eq!(pass(&place, &wire), End::Done);
    let store = place.lock().unwrap();
    let written: i64 = one(
        &store,
        "SELECT count(*) FROM settings WHERE id IN ('plugs', 'access')",
    );
    assert_eq!(written, 0);
    // Okunamayan kayıtlar öbürlerini durdurmaz ve kenarda görünür.
    let titles: String = one(
        &store,
        "SELECT group_concat(title) FROM (SELECT title FROM pages ORDER BY id)",
    );
    assert_eq!(titles, ",P,Son");
    assert_eq!(cloud::pass::stuck(&store).unwrap().len(), 1);
}

#[test]
fn waiting_grows_and_listens_to_the_server() {
    let seconds = |fault: &Fault, times| wait_for(fault, times).as_secs();
    assert_eq!(seconds(&Fault::Offline, 0), 2);
    assert_eq!(seconds(&Fault::Offline, 3), 16);
    assert_eq!(seconds(&Fault::Offline, 90), 120);
    assert_eq!(seconds(&Fault::Busy(None), 90), 1800);
    assert_eq!(seconds(&Fault::Busy(Some(Duration::from_secs(60))), 0), 60);
    assert_eq!(
        seconds(&Fault::Busy(Some(Duration::from_secs(60))), 9),
        1024
    );
}
