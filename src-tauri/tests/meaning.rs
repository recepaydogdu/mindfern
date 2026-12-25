//! Anlamına göre arama: parçalama, dizinin notlarla eşitlenmesi ve sıralama. Model yerine
//! sözcüklere bakan bir sahtesi kullanılır.

use mindfern_lib::assistant::Trouble;
use mindfern_lib::meaning::{calm, pieces, Index};
use mindfern_lib::store::{Op, Store, Table};
use serde_json::{json, Value};

const WIDTH: usize = 384;

fn put(id: &str, set: Value) -> Op {
    Op::Put {
        table: Table::Pages,
        id: id.into(),
        set: set.as_object().unwrap().clone(),
    }
}
fn write(id: &str, text: &str, links: &[&str]) -> Op {
    Op::Content {
        id: id.into(),
        content: json!([{ "text": text }]),
        text: text.into(),
        links: links.iter().map(|link| (*link).into()).collect(),
        tasks: vec![],
    }
}

/// Aynı konudan sözcükler aynı yöne bakar; başka her yazı kendine göre biraz dağılır.
fn vector(text: &str) -> Vec<f32> {
    const TOPICS: [&[&str]; 3] = [
        &["çorba", "yemek", "mercimek"],
        &["kedi", "köpek", "hayvan"],
        &["gezi", "uçak", "otel"],
    ];
    let text = text.to_lowercase();
    let mut out = vec![0.0; WIDTH];
    out[0] = 1.0;
    let sum = text
        .bytes()
        .fold(7_usize, |sum, b| sum.wrapping_mul(31) + b as usize);
    out[10 + sum % 300] = 0.3;
    for (i, topic) in TOPICS.iter().enumerate() {
        if topic.iter().any(|word| text.contains(word)) {
            out[1 + i] = 1.5;
        }
    }
    let length = out.iter().map(|v| v * v).sum::<f32>().sqrt();
    out.iter().map(|v| v / length).collect()
}

struct Trial {
    dir: tempfile::TempDir,
    store: Store,
    index: Index,
}
impl Trial {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        Self {
            store: Store::open(dir.path()).unwrap(),
            index: Index::open(&dir.path().join("models/meaning.db")).unwrap(),
            dir,
        }
    }
    /// Eşitler ve modele verilen yazıları döndürür.
    fn sync(&mut self) -> Vec<String> {
        let mut given = Vec::new();
        let mut embed = |texts: &[String]| {
            given.extend(texts.iter().cloned());
            Ok(texts.iter().map(|text| vector(text)).collect())
        };
        let done = self
            .index
            .sync(&self.store, &mut embed, &|| false, &mut |_, _| {})
            .unwrap();
        assert!(done);
        given
    }
    fn find(&self, query: &str, skip: &[&str]) -> Vec<String> {
        let skip: Vec<String> = skip.iter().map(|id| (*id).into()).collect();
        self.index
            .find(&self.store, &vector(query), &skip, &|| false)
            .unwrap()
            .into_iter()
            .map(|hit| hit.id)
            .collect()
    }
}

fn kitchen() -> Trial {
    let mut trial = Trial::new();
    trial
        .store
        .apply(&[
            put("a", json!({ "title": "Mercimek" })),
            write("a", "Soğanı kavur.\nSonra çorbayı yarım saat kaynat.", &[]),
            put("b", json!({ "title": "Pamuk" })),
            write("b", "Aşı günü yaklaştı.\nKedi maması bitti.", &[]),
            put("c", json!({ "title": "Fatura" })),
            write("c", "Elektrik ve su ödendi.", &[]),
        ])
        .unwrap();
    trial.sync();
    trial
}

#[test]
fn pages_are_cut_into_small_titled_pieces() {
    let found = pieces("Başlık", "Bir cümle. İkinci cümle!\n\n12 34\nSon satır");
    let texts: Vec<_> = found.iter().map(|one| one.text.as_str()).collect();
    assert_eq!(texts[0], "Başlık: Başlık");
    assert!(texts[1].starts_with("Başlık\nBir cümle."));
    assert_eq!(texts[2], "Başlık: Bir cümle. İkinci cümle! 12 34 Son satır");
    assert_eq!(found[2].line, Some(0));

    let long = format!("{}\nşimdi başka bir konu", "uzun söz ".repeat(60));
    let found = pieces("", &long);
    assert!(found.iter().all(|one| one.text.chars().count() <= 360));
    assert_eq!(found.last().unwrap().line, Some(1));
    // Boşluksuz ve çok uzun yazı da takılmadan biter; numaralar anlam taşımaz.
    assert!(pieces("", &"ğ".repeat(500_000)).len() <= 121);
    // Yazısı olmayan sayfa hazırlanmaz; yalnız addan anlam çıkarılmaz.
    assert!(pieces("Defter 2840", "1 2 3 4").is_empty());
    assert!(pieces("Defter 2840", "").is_empty());
    assert!(pieces(" ", "\n").is_empty());
}

#[test]
fn shouted_queries_are_lowered() {
    assert_eq!(calm(" IŞIK "), "ışık");
    assert_eq!(calm("TRAVEL IDEAS"), "travel ideas");
    assert_eq!(calm("İstanbul"), "İstanbul");
}

#[test]
fn near_pages_come_first_and_far_ones_do_not() {
    let trial = kitchen();
    assert_eq!(trial.find("yemek", &[]), ["a"]);
    assert_eq!(trial.find("hayvan", &[]), ["b"]);
    assert!(trial.find("volkan", &[]).is_empty());
    assert!(trial.find("yemek", &["a"]).is_empty());
    let hits = trial
        .index
        .find(&trial.store, &vector("hayvan"), &[], &|| false)
        .unwrap();
    assert!(hits[0]
        .lines
        .iter()
        .any(|line| line == "Kedi maması bitti."));
    // Yerini yeni soruya bırakan arama yarıda kesilebilir.
    assert!(trial
        .index
        .find(&trial.store, &vector("hayvan"), &["b".into()], &|| true)
        .unwrap()
        .is_empty());
}

#[test]
fn only_what_changed_is_read_again() {
    let mut trial = kitchen();
    assert!(trial.sync().is_empty());

    // Yazıyı değiştirmeyen kayıt modeli çalıştırmaz.
    trial
        .store
        .apply(&[put("a", json!({ "pinned": true }))])
        .unwrap();
    assert!(trial.sync().is_empty());

    let text = "Kedi maması bitti, yarın veterinere uğrayıp yeni bir paket almayı unutma lütfen.";
    let more =
        format!("{text}\nBahçedeki masayı boyadım, üstü iki günde kurudu ve rengi çok güzel oldu.");
    trial.store.apply(&[write("c", text, &[])]).unwrap();
    trial.sync();
    trial.store.apply(&[write("c", &more, &[])]).unwrap();
    let given = trial.sync();
    // Bütünü ve yeni cümle okunur; duran cümle ve başlık okunmaz.
    assert_eq!(given.len(), 2, "{given:?}");
    assert!(given.iter().all(|one| one.contains("Bahçedeki")));

    // Eski parçadan iz kalmaz.
    trial
        .store
        .apply(&[write("c", "Elektrik ödendi.", &[])])
        .unwrap();
    trial.sync();
    assert_eq!(trial.find("hayvan", &[]), ["b"]);
}

#[test]
fn trashed_and_erased_pages_leave() {
    let mut trial = kitchen();
    trial
        .store
        .apply(&[put("a", json!({ "trashed_at": 5 }))])
        .unwrap();
    // Eşitleme beklenmeden de gösterilmez.
    assert!(trial.find("yemek", &[]).is_empty());
    trial.sync();
    trial
        .store
        .apply(&[put("a", json!({ "trashed_at": null }))])
        .unwrap();
    assert!(!trial.sync().is_empty());
    assert_eq!(trial.find("yemek", &[]), ["a"]);
    trial
        .store
        .apply(&[Op::Erase {
            table: Table::Pages,
            ids: vec!["b".into()],
        }])
        .unwrap();
    assert!(trial.find("hayvan", &[]).is_empty());
    trial.sync();
    assert!(trial.find("hayvan", &[]).is_empty());
}

#[test]
fn synced_text_is_found_on_its_page() {
    let mut trial = kitchen();
    trial
        .store
        .apply(&[
            put("s", json!({ "kind": "synced" })),
            write("s", "Otel odası ayrıldı.", &[]),
            write("c", "Elektrik ve su ödendi.", &["s"]),
        ])
        .unwrap();
    trial.sync();
    assert_eq!(trial.find("uçak", &[]), ["c"]);
}

#[test]
fn stopped_work_continues_and_failure_is_told() {
    let mut trial = kitchen();
    trial
        .store
        .apply(&[
            put("d", json!({ "title": "Otel" })),
            write("d", "Oda iki gece ayrıldı.", &[]),
        ])
        .unwrap();
    let mut embed = |texts: &[String]| Ok(texts.iter().map(|text| vector(text)).collect());
    let done = trial
        .index
        .sync(&trial.store, &mut embed, &|| true, &mut |_, _| {});
    assert!(!done.unwrap());
    assert!(trial.find("gezi", &[]).is_empty());
    let mut broken = |_: &[String]| Err(Trouble::new("memory", ""));
    let failed = trial
        .index
        .sync(&trial.store, &mut broken, &|| false, &mut |_, _| {});
    assert_eq!(failed.unwrap_err().kind, "memory");
    assert!(!trial.sync().is_empty());
    assert_eq!(trial.find("gezi", &[]), ["d"]);
}

#[test]
fn broken_or_forgotten_index_starts_over() {
    let trial = kitchen();
    let path = trial.dir.path().join("models/meaning.db");
    drop(trial.index);
    Index::forget(&path).unwrap();
    assert!(!path.exists());
    std::fs::write(&path, "bu bir veri dosyası değil".repeat(200)).unwrap();
    let index = Index::open(&path).unwrap();
    assert!(index
        .find(&trial.store, &vector("yemek"), &[], &|| false)
        .unwrap()
        .is_empty());
}
