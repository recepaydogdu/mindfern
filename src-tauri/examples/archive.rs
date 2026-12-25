//! Hız ölçümü için uydurma notlardan büyük bir arşiv kurar ve deponun sürelerini yazar.
//!
//! ```sh
//! cargo run --release --example archive -- <boş klasör> [sayfa sayısı] [satır sayısı]
//! cargo run --release --example archive -- <arşiv klasörü>   # yalnız ölçer
//! ```

use mindfern_lib::store::{Op, Store, Table, Task};
use serde_json::{json, Value};
use std::{path::Path, time::Instant};

const WORDS: &[&str] = &[
    "ışık",
    "toplantı",
    "bahçe",
    "İstanbul",
    "çalışma",
    "proje",
    "kitap",
    "yağmur",
    "öğrenci",
    "bütçe",
    "yolculuk",
    "akşam",
    "düşünce",
    "mektup",
    "deniz",
    "sınav",
    "tarif",
    "müzik",
    "plan",
    "görev",
    "haftalık",
    "rapor",
    "ağaç",
    "kahve",
    "pencere",
    "şehir",
    "güneş",
    "not",
    "defter",
    "arkadaş",
    "ölçüm",
    "liste",
    "zaman",
    "renk",
    "soru",
    "cevap",
    "yol",
    "ev",
];

/// Her çalışmada aynı arşiv çıksın diye sabit tohumlu basit sayı üreteci.
struct Dice(u64);

impl Dice {
    fn next(&mut self, below: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % below as u64) as usize
    }
    fn words(&mut self, count: usize) -> String {
        let words: Vec<_> = (0..count).map(|_| WORDS[self.next(WORDS.len())]).collect();
        words.join(" ")
    }
}

fn put(id: &str, set: Value) -> Op {
    let Value::Object(set) = set else {
        unreachable!()
    };
    Op::Put {
        table: Table::Pages,
        id: id.into(),
        set,
    }
}

fn write_page(dice: &mut Dice, id: &str, blocks: usize, links: Vec<String>) -> Op {
    let (mut content, mut text, mut tasks) = (Vec::new(), Vec::new(), Vec::new());
    for n in 0..blocks {
        let block = format!("{id}-{n}");
        let count = 8 + dice.next(30);
        let line = dice.words(count);
        let kind = ["text", "text", "text", "bullet", "heading", "todo"][dice.next(6)];
        let mut value = json!({ "id": block, "type": kind, "content": [{ "text": line }] });
        if kind == "heading" {
            value["props"] = json!({ "level": 2 });
        }
        if kind == "todo" {
            let done = dice.next(4) > 0;
            if done {
                value["props"] = json!({ "done": true });
            }
            tasks.push(Task {
                block,
                text: line.clone(),
                done,
            });
        }
        content.push(value);
        text.push(line);
    }
    for (n, target) in links.iter().enumerate() {
        content.push(
            json!({ "id": format!("{id}-l{n}"), "type": "text", "content": [{ "page": target }] }),
        );
        text.push(String::new());
    }
    Op::Content {
        id: id.into(),
        content: json!({ "v": 1, "blocks": content }),
        text: text.join("\n"),
        links,
        tasks,
    }
}

fn build(dir: &Path, pages: usize, rows: usize) {
    let mut store = Store::open(dir).expect("arşiv açılamadı");
    let mut dice = Dice(0x4d69_6e64_6665_726e);
    let start = 1_735_000_000_000_i64;
    let mut ops = vec![Op::Put {
        table: Table::Settings,
        id: "welcomed".into(),
        set: json!({ "value": true }).as_object().unwrap().clone(),
    }];
    let fields = json!([
        { "id": "durum", "name": "Durum", "type": "select", "options": [
            { "id": "a", "name": "Bekliyor", "color": "gray" },
            { "id": "b", "name": "Sürüyor", "color": "blue" },
            { "id": "c", "name": "Bitti", "color": "green" }] },
        { "id": "tutar", "name": "Tutar", "type": "number" },
        { "id": "gun", "name": "Gün", "type": "date" },
        { "id": "yazi", "name": "Açıklama", "type": "text" }
    ]);
    let view = |id: &str, kind: &str| json!({ "id": id, "type": kind, "name": "", "filters": [], "match": "all", "sorts": [], "hidden": [], "widths": {}, "sums": {}, "by": "durum" });
    ops.push(put("liste", json!({
        "title": "Büyük liste", "kind": "database", "position": "a0", "fields": fields,
        "views": [view("t", "table"), view("p", "board")], "created_at": start, "edited_at": start
    })));
    for n in 0..pages {
        let id = format!("s{n}");
        // Otuz sayfada biri en üsttedir; kalanlar daha öncekilerin altına girer.
        let parent = (n % 30 != 0).then(|| format!("s{}", dice.next(n)));
        let title = format!("{} {n}", dice.words(3));
        ops.push(put(&id, json!({ "title": title, "parent": parent, "position": format!("a1{n:06}V"), "created_at": start + n as i64, "edited_at": start + n as i64 })));
        let links = (0..dice.next(4))
            .map(|_| format!("s{}", dice.next(pages)))
            .collect();
        let blocks = 5 + dice.next(26);
        ops.push(write_page(&mut dice, &id, blocks, links));
        if ops.len() > 1000 {
            store.apply(&std::mem::take(&mut ops)).unwrap();
        }
    }
    for n in 0..rows {
        let id = format!("r{n}");
        let state = ["a", "b", "c"][dice.next(3)];
        let props = json!({
            "durum": state, "tutar": dice.next(10_000),
            "gun": format!("2026-{:02}-{:02}", 1 + dice.next(12), 1 + dice.next(28)), "yazi": dice.words(6)
        });
        ops.push(put(&id, json!({ "title": format!("{} {n}", dice.words(3)), "parent": "liste", "position": format!("a1{n:06}V"), "props": props, "created_at": start, "edited_at": start })));
        if ops.len() > 1000 {
            store.apply(&std::mem::take(&mut ops)).unwrap();
        }
    }
    store.apply(&ops).unwrap();

    // Ellide bir sayfada resim, yüzde birinde eşzamanlı blok; hepsi temizliğin baktığı kadar eski.
    let mut ops = Vec::new();
    for n in 0..pages / 100 {
        let (shared, host) = (format!("e{n}"), format!("s{}", n * 100));
        ops.push(put(
            &shared,
            json!({ "kind": "synced", "created_at": start, "edited_at": start }),
        ));
        ops.push(write_page(&mut dice, &shared, 3, vec![]));
        let mut blocks = vec![
            json!({ "id": format!("{host}-e"), "type": "synced", "props": { "page": shared } }),
        ];
        for part in 0..2 {
            let file = store
                .add_file(
                    "resim.bin",
                    "image/png",
                    format!("resim {n} {part}").as_bytes(),
                )
                .unwrap();
            blocks.push(json!({ "id": format!("{host}-r{part}"), "type": "image", "props": { "file": file.id } }));
        }
        ops.push(Op::Content {
            id: host,
            content: json!({ "v": 1, "blocks": blocks }),
            text: String::new(),
            links: vec![shared],
            tasks: vec![],
        });
    }
    store.apply(&ops).unwrap();
    store.connection().execute_batch("UPDATE files SET created_at = 1; UPDATE pages SET changed_at = 1 WHERE kind = 'synced'").unwrap();
}

/// İşi beş kez yapar; ilk ve ortanca süreyi yazar.
fn time<T>(name: &str, mut work: impl FnMut() -> T) -> T {
    let mut spent = Vec::new();
    let mut result = None;
    for _ in 0..5 {
        let start = Instant::now();
        result = Some(work());
        spent.push(start.elapsed().as_secs_f64() * 1000.0);
    }
    let first = spent[0];
    spent.sort_by(f64::total_cmp);
    println!(
        "{name:<28} ilk {first:>8.1} ms   ortanca {:>8.1} ms",
        spent[2]
    );
    result.unwrap()
}

fn measure(dir: &Path) {
    drop(time("depoyu açma", || Store::open(dir).unwrap()));
    let mut store = Store::open(dir).unwrap();
    let snapshot = time("sayfa listesi", || store.snapshot().unwrap());
    let sent = time("arayüze çevirme", || {
        serde_json::to_string(&snapshot).unwrap()
    });
    println!(
        "{:<28} {} kayıt, {:.1} MB",
        "",
        snapshot.pages.len(),
        sent.len() as f64 / 1e6
    );
    for query in ["istanbul", "ev", "isik toplanti", "bulunmayansozcuk", "a"] {
        let found = time(&format!("arama: {query}"), || store.search(query).unwrap());
        println!("{:<28} {} sonuç", "", found.len());
    }
    time("bekleyen işler", || store.open_tasks().unwrap());
    time("harita bağlantıları", || store.graph().unwrap());
    time("geri bağlantılar", || store.links_to("s1").unwrap());
    time("adı geçen sayfalar", || store.mentions_of("s1").unwrap());
    time("sayfa içeriği", || store.content("s1").unwrap());
    time("temizlik gerekiyor mu", || {
        assert!(!store.needs_clean().unwrap())
    });
    time("arama dizini denetimi", || {
        assert!(store.search_is_sound().unwrap())
    });
    let mut dice = Dice(7);
    time("bir sayfayı kaydetme", || {
        let op = write_page(&mut dice, "s1", 20, vec![]);
        store.apply(&[op]).unwrap();
    });
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = Path::new(args.first().expect("klasör yolu gerekli"));
    if !dir.join("mindfern.db").exists() {
        let number = |at: usize, usual| {
            args.get(at)
                .map_or(usual, |n| n.parse().expect("sayı gerekli"))
        };
        let start = Instant::now();
        build(dir, number(1, 10_000), number(2, 5_000));
        println!("arşiv {:.1} sn'de kuruldu", start.elapsed().as_secs_f64());
    }
    measure(dir);
}
