//! Hesaba bağlanmayı gerçek sunucu koduyla denemek için: Anahtar Zinciri yerine bellek kullanır.
//!
//! ```sh
//! cargo run --example account -- http://127.0.0.1:<kapı> <boş klasör>
//! ```
//!
//! Açılacak adresi `open <adres>`, hesabın her hâlini `state <json>` diye yazar; girişten
//! `connect`, `stop`, `check` ve `leave` satırlarını okur.

use mindfern_lib::{cloud::account::Cloud, plugs::Safe};
use std::{
    collections::HashMap,
    io::BufRead,
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Default)]
struct Memory(Mutex<HashMap<String, String>>);
impl Safe for Memory {
    fn read(&self, name: &str) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().get(name).cloned())
    }
    fn write(&self, name: &str, value: &str) -> Result<(), String> {
        self.0.lock().unwrap().insert(name.into(), value.into());
        Ok(())
    }
    fn remove(&self, name: &str) -> Result<(), String> {
        self.0.lock().unwrap().remove(name);
        Ok(())
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let [_, root, dir] = &args[..] else {
        panic!("sunucunun adresi ve boş bir klasör gerekir");
    };
    assert!(
        root.starts_with("http://127.0.0.1:"),
        "yalnız bu bilgisayardaki sunucu"
    );
    let safe = Arc::new(Memory::default());
    let cloud = Arc::new(Cloud::new(safe, root.clone(), Path::new(dir), |state| {
        println!("state {}", serde_json::to_string(state).unwrap())
    }));
    let words = serde_json::json!({ "done": "Bağlandı.", "failed": "Bağlanılamadı." });
    for line in std::io::stdin().lock().lines().map_while(Result::ok) {
        let (cloud, words) = (cloud.clone(), words.clone());
        std::thread::spawn(move || match line.as_str() {
            "connect" => {
                let words = serde_json::from_value(words).unwrap();
                cloud.connect(&words, &|url| {
                    println!("open {url}");
                    true
                });
            }
            "stop" => cloud.stop(),
            "check" => drop(cloud.check()),
            "leave" => drop(cloud.leave()),
            _ => {}
        });
    }
}
