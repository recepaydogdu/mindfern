//! Başka uygulamaların ayar dosyalarına ekleme ve çıkarma.
//! Hiçbir deneme gerçek ev klasörüne bakmaz.

use mindfern_lib::connect::{self, Problem, Status, APPS};
use serde_json::{json, Value};
#[cfg(unix)]
use std::io::Read;
#[cfg(unix)]
use std::os::unix::fs::{symlink, PermissionsExt};
#[cfg(windows)]
use std::os::windows::fs::symlink_file as symlink;
use std::{
    fs,
    io::Cursor,
    path::{Path, PathBuf},
};
use tempfile::TempDir;

const PROGRAM: &str = "/Applications/Mindfern.app/Contents/MacOS/mindfern";
const MOVED: &str = "/Users/ornek/Uygulamalar \"yeni\"/Mindfern.app/Contents/MacOS/mindfern";

/// Windows'ta dosya, kullanıcının klasöründeki izinleri alır; ayrı bir kip yoktur.
#[cfg(unix)]
fn mode(path: &Path) -> u32 {
    fs::metadata(path).unwrap().permissions().mode() & 0o777
}
#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

struct Room {
    dir: TempDir,
}

impl Room {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("home")).unwrap();
        fs::create_dir(dir.path().join("apps")).unwrap();
        Self { dir }
    }

    fn home(&self) -> PathBuf {
        self.dir.path().join("home")
    }

    fn apps(&self) -> PathBuf {
        self.dir.path().join("apps")
    }

    fn backups(&self) -> PathBuf {
        self.dir.path().join("yedekler")
    }

    fn state(&self, id: &str, program: &str) -> connect::State {
        connect::list(&self.home(), &self.apps(), program)
            .into_iter()
            .find(|state| state.id == id)
            .unwrap()
    }

    fn file(&self, id: &str) -> PathBuf {
        let shown = self.state(id, PROGRAM).file.unwrap();
        self.home().join(shown.strip_prefix("~/").unwrap())
    }

    fn put(&self, id: &str, text: &str) -> PathBuf {
        let file = self.file(id);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, text).unwrap();
        file
    }

    fn add(&self, id: &str, program: &str) -> Result<connect::Added, Problem> {
        connect::add(&self.home(), &self.apps(), id, program, &self.backups())
    }

    fn remove(&self, id: &str) -> Result<(), Problem> {
        connect::remove(&self.home(), id, &self.backups())
    }

    fn copies(&self, id: &str) -> Vec<PathBuf> {
        let mut found: Vec<_> = fs::read_dir(self.backups())
            .map(|all| all.map(|entry| entry.unwrap().path()).collect())
            .unwrap_or_default();
        found.retain(|path: &PathBuf| {
            let name = path.file_name().unwrap().to_str().unwrap();
            name.strip_prefix(&format!("{id}-"))
                .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
        });
        found.sort();
        found
    }
}

fn text(file: &Path) -> String {
    fs::read_to_string(file).unwrap()
}

/// Dosyayla bağlanan uygulamalar ve dış başlıkları.
fn json_apps() -> Vec<(&'static str, &'static str)> {
    APPS.iter()
        .filter(|app| !["claude", "codex"].contains(&app.id))
        .map(|app| {
            let key = match app.id {
                "vscode" => "servers",
                "zed" => "context_servers",
                "opencode" => "mcp",
                _ => "mcpServers",
            };
            (app.id, key)
        })
        .collect()
}

/// `KEY` uygulamanın başlığıyla değişir.
const JSON: &[&str] = &[
    "{}",
    "{}\n",
    "{ }",
    "{\n}",
    "{\n}\n",
    "{\r\n}\r\n",
    "{ /* boş */ }",
    "{\n  // henüz yok\n}\n",
    "",
    "\n",
    "  \r\n",
    "{\"KEY\":{}}",
    "{\"KEY\": { } }",
    "{\"KEY\":{/* x */}}",
    "{\n  \"KEY\": {}\n}\n",
    "{\n  \"KEY\": { }\n}",
    "{\n  \"KEY\": {\n  }\n}\n",
    "{\n\t\"KEY\": {\n\n\t}\n}\n",
    "{\n  \"KEY\": {\n    // sonra eklenecek\n  }\n}\n",
    "{\n  \"KEY\": { /* yok */ },\n  \"z\": 1\n}\n",
    "{\"a\":1,\"KEY\":{\"b\":{\"command\":\"x\",\"args\":[]}},\"c\":[1,2.50,1e3]}",
    "{\"a\": 1, \"b\": 2}",
    "{ \"a\": 1 }",
    "{\n  \"a\": 1\n}",
    "{\n  \"a\": 1,\n}\n",
    "{\n  \"a\": 1 // son\n}\n",
    "{\n  \"a\": 1, // son\n}\n",
    "{\"a\": 1 // son\n}",
    "{\n  \"a\": 1 /* bir */ , /* iki */\n  // üç\n}\n",
    "{\n    \"KEY\": {\n        \"b\": {\n            \"command\": \"x\"\n        }\n    },\n    \"z\": null\n}\n",
    "{\n\t\"KEY\": {\n\t\t\"b\": {\n\t\t\t\"command\": \"x\"\n\t\t}\n\t}\n}",
    "{\r\n  \"KEY\": {\r\n    \"b\": { \"url\": \"http://x//y\" }, // not\r\n    // son\r\n  },\r\n}\r\n",
    "{\r\n  \"KEY\": {\r\n    \"b\": {} // not\r\n  }\r\n}\r\n",
    "\u{feff}{\n  \"KEY\": {\n    \"b\": {}\n  }\n}\n",
    "\u{feff}{}",
    "// başlık\n// ikinci\n{\n  \"theme\": \"a\",\n  \"KEY\": { \"b\": {}, \"c\": {} },\n}\n// kuyruk",
    "{\n  \"not\": \"\\\"KEY\\\": { \\\"mindfern\\\": {} } // değil /* \\\\\",\n  \"KEY\": {\n    \"b\": { \"args\": [\"}\", \"mindfern\", \"{,\"] }\n  }\n}\n",
    "{\n  \"mindfern\": { \"KEY\": {} },\n  \"iç\": { \"KEY\": { \"mindfern\": 3 } }\n}\n",
    "{\n  \"a\": 1,\n  \"a\": 2,\n  \"büyük\": 123456789012345678901234567890\n}\n",
    "\n\n{\n\n  \"a\": 1\n\n\n}\n\n",
    "{\n\"KEY\": {\n\"b\": 1\n}\n}\n",
];

const TOML: &[&str] = &[
    "",
    "\n",
    "model = \"x\"",
    "model = \"x\"\n",
    "model = \"x\"\n\n\n",
    "# yalnız yorum\n",
    "# yalnız yorum",
    "model = \"x\" # son\r\n\r\n[a]\r\nb = 1\r\n",
    "model = \"x\"\r\n[a]\r\nb = 1",
    "[mcp_servers]\n",
    "[mcp_servers]",
    "[mcp_servers]\n# henüz yok\n\n[z]\na = 1979-05-27T07:32:00Z\nb = 1.50\n",
    "[mcp_servers.b]\ncommand = 'x' # neden\nargs = [\n  \"a\", # ilk\n  \"]\",\n]\n\n[mcp_servers.b.env]\nK = \"v\"\n",
    "mcp_servers.b.command = \"x\"\n",
    "mcp_servers = {}\n",
    "mcp_servers = { }\nz = 1\n",
    "mcp_servers = { b = { command = \"x\", args = [\",\"] } } # tek satır\n[z]\n",
    "s = \"\"\"\n[mcp_servers.mindfern]\ncommand = \"yok\"\n\"\"\"\nt = '''\n[mcp_servers.mindfern]\n'''\n",
    "\u{feff}a = 1\n",
    "[[liste]]\na = 1\n[[liste]]\na = 2\n\n# kuyruk\n",
    "[\"mcp_servers\".\"b.mindfern\"]\ncommand = \"x\"\n",
];

fn samples() -> Vec<(&'static str, String)> {
    let mut all = Vec::new();
    for (id, key) in json_apps() {
        all.extend(JSON.iter().map(|text| (id, text.replace("KEY", key))));
    }
    all.extend(TOML.iter().map(|text| ("codex", text.to_string())));
    all
}

#[test]
fn eklenip_cikarilan_dosya_bayti_baytina_ayni_kalir() {
    for (id, original) in samples() {
        let room = Room::new();
        let file = room.put(id, &original);
        let added = room
            .add(id, PROGRAM)
            .unwrap_or_else(|problem| panic!("{id} {original:?}: {problem:?}"));
        assert!(added.changed && added.backup.is_some());
        let new = text(&file);
        assert_eq!(
            room.state(id, PROGRAM).status,
            Status::On,
            "{id} {original:?} {new:?}"
        );
        assert!(!room.add(id, PROGRAM).unwrap().changed);
        if original.contains("\r\n") && !original.trim().is_empty() {
            assert_eq!(new.matches('\n').count(), new.matches("\r\n").count());
        }
        room.remove(id)
            .unwrap_or_else(|problem| panic!("{id} {original:?} {new:?}: {problem:?}"));
        assert_eq!(text(&file), original, "{id} {new:?}");
        assert_eq!(room.state(id, PROGRAM).status, Status::Off);
    }
}

#[test]
fn eskimis_kayit_yenilenip_cikarilinca_da_ayni_kalir() {
    // Biçimi farklı olan birer uygulama yeter.
    let some = ["kiro", "vscode", "opencode", "codex"];
    for (id, original) in samples().into_iter().filter(|(id, _)| some.contains(id)) {
        let room = Room::new();
        let file = room.put(id, &original);
        room.add(id, MOVED).unwrap();
        assert_eq!(room.state(id, PROGRAM).status, Status::Stale, "{original}");
        assert!(room.add(id, PROGRAM).unwrap().changed);
        assert_eq!(room.state(id, PROGRAM).status, Status::On, "{original}");
        room.remove(id).unwrap();
        assert_eq!(text(&file), original, "{id}");
    }
}

#[test]
fn dosya_yoksa_acilir_ve_cikarinca_silinir() {
    for app in APPS.iter().filter(|app| app.id != "claude") {
        let room = Room::new();
        let file = room.file(app.id);
        if app.id != "claude-code" {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
        }
        assert_eq!(connect_missing(&room, app.id), None, "{}", app.id);
        assert!(!file.exists());
    }
}

/// Uygulamayı kurulu gösterip ekler, çıkarır; sorun olursa verir.
fn connect_missing(room: &Room, id: &str) -> Option<Problem> {
    let signs = [
        ".claude",
        ".gemini/antigravity",
        ".gemini/oauth_creds.json",
        ".cline",
    ];
    for sign in signs {
        fs::create_dir_all(room.home().join(sign)).unwrap();
    }
    let added = match room.add(id, PROGRAM) {
        Ok(added) => added,
        Err(problem) => return Some(problem),
    };
    assert!(added.changed && added.backup.is_none());
    assert!(added.file.starts_with("~/"));
    #[cfg(unix)]
    assert_eq!(mode(&room.file(id)), 0o600);
    room.remove(id).err()
}

#[test]
fn kurulu_olmayan_uygulamaya_klasor_acilmaz() {
    for app in APPS.iter().filter(|app| app.id != "claude") {
        let room = Room::new();
        assert!(!room.state(app.id, PROGRAM).installed);
        assert_eq!(room.add(app.id, PROGRAM).unwrap_err(), Problem::Missing);
        assert_eq!(fs::read_dir(room.home()).unwrap().count(), 0);
        room.remove(app.id).unwrap();
    }
    let room = Room::new();
    let zed = if cfg!(windows) { "Zed" } else { "Zed.app" };
    fs::create_dir(room.apps().join(zed)).unwrap();
    assert!(room.state("zed", PROGRAM).installed);
    assert!(room.add("zed", PROGRAM).unwrap().changed);
}

#[test]
fn claude_dosyayla_baglanmaz() {
    let room = Room::new();
    if cfg!(windows) {
        let store = "AppData/Local/Packages/Claude_pzs8sxrjxfjjc";
        fs::create_dir_all(room.home().join(store)).unwrap();
    } else {
        fs::create_dir(room.apps().join("Claude.app")).unwrap();
    }
    let state = room.state("claude", PROGRAM);
    assert!(state.installed && state.file.is_none());
    assert_eq!(state.status, Status::Off);
    assert!(room.add("claude", PROGRAM).is_err());
    assert!(room.add("yok", PROGRAM).is_err());
}

#[test]
fn kayitlar_uygulamalarin_bekledigi_bicimde() {
    let args = |id: &str| json!(["--mcp", "--for", id]);
    let plain = |id: &str| json!({ "command": PROGRAM, "args": args(id) });
    for (id, key) in json_apps() {
        let room = Room::new();
        let file = room.put(id, "{}");
        room.add(id, PROGRAM).unwrap();
        let wanted = match id {
            "claude-code" | "cursor" | "vscode" => {
                json!({ "type": "stdio", "command": PROGRAM, "args": args(id) })
            }
            "copilot" => {
                json!({ "type": "local", "command": PROGRAM, "args": args(id), "tools": ["*"] })
            }
            "opencode" => {
                json!({ "type": "local", "command": [PROGRAM, "--mcp", "--for", id], "enabled": true })
            }
            "jan" => json!({ "command": PROGRAM, "args": args(id), "env": {}, "active": true }),
            _ => plain(id),
        };
        let found: Value = serde_json::from_str(&text(&file)).unwrap();
        assert_eq!(found, json!({ key: { "mindfern": wanted } }), "{id}");
    }

    let room = Room::new();
    let file = room.put("codex", "model = \"x\"\n");
    room.add("codex", PROGRAM).unwrap();
    assert_eq!(
        text(&file),
        format!(
            "model = \"x\"\n\n[mcp_servers.mindfern]\ncommand = \"{PROGRAM}\"\n\
             args = [\"--mcp\", \"--for\", \"codex\"]\n"
        )
    );
}

#[test]
fn eklenen_metin_dosyanin_girintisine_uyar() {
    let room = Room::new();
    let file = room.put(
        "kiro",
        "{\n\t\"mcpServers\": {\n\t\t\"b\": {} // not\n\t}\n}\n",
    );
    room.add("kiro", "/m").unwrap();
    assert_eq!(
        text(&file),
        "{\n\t\"mcpServers\": {\n\t\t\"b\": {}, // not\n\t\t\"mindfern\": {\n\
         \t\t\t\"command\": \"/m\",\n\t\t\t\"args\": [\"--mcp\", \"--for\", \"kiro\"]\n\
         \t\t}\n\t}\n}\n"
    );
}

#[test]
fn baskalari_eklendikten_sonra_yalniz_bizimki_cikar() {
    let ours = "\"mindfern\": { \"command\": \"/m\" }";
    let cases = [
        // Başta, ortada, sonda.
        (
            format!("{{\"mcpServers\": {{{ours}, \"b\": 1}}}}"),
            "{\"mcpServers\": { \"b\": 1}}",
        ),
        (
            format!("{{\n  \"mcpServers\": {{\n    \"a\": 1,\n    {ours}, // bizim\n    \"b\": 1\n  }}\n}}"),
            "{\n  \"mcpServers\": {\n    \"a\": 1, // bizim\n    \"b\": 1\n  }\n}",
        ),
        (
            format!("{{\"mcpServers\": {{\"a\": 1, {ours}}}}}"),
            "{\"mcpServers\": {\"a\": 1}}",
        ),
        // Satır yorumu arkadan gelen kaydı yutmaz.
        (
            format!("{{\"mcpServers\": {{ // not\n{ours}, \"b\": 1}}}}"),
            "{\"mcpServers\": { // not\n \"b\": 1}}",
        ),
        // İki kez yazılmışsa ikisi de çıkar.
        (
            format!("{{\"mcpServers\": {{{ours}, \"b\": 1, {ours}}}}}"),
            "{\"mcpServers\": { \"b\": 1}}",
        ),
        // Notumuz yokken boş kalan başlık kullanıcınındır.
        (
            format!("{{\"mcpServers\": {{\n  {ours}\n}}}}"),
            "{\"mcpServers\": {}}",
        ),
    ];
    for (before, after) in cases {
        let room = Room::new();
        let file = room.put("kiro", &before);
        room.remove("kiro").unwrap();
        assert_eq!(text(&file), after);
    }

    let ours =
        "[mcp_servers.mindfern]\ncommand = \"/m\"\n\n[mcp_servers.mindfern.env]\nA = \"1\"\n";
    let cases = [
        (
            format!("a = 1\n\n{ours}\n# b için\n[b]\nc = 1\n"),
            "a = 1\n\n# b için\n[b]\nc = 1\n",
        ),
        (
            format!("{ours}\n[b]\nc = 1\n\n[mcp_servers.mindfern.tools.x]\nd = 1\n"),
            "\n[b]\nc = 1\n",
        ),
        (
            "[mcp_servers]\nmindfern = { command = \"/m\" }\nb = { command = \"x\" }\n".into(),
            "[mcp_servers]\nb = { command = \"x\" }\n",
        ),
        (
            "mcp_servers.mindfern.command = \"/m\"\nmcp_servers.b.command = \"x\"\n".into(),
            "mcp_servers.b.command = \"x\"\n",
        ),
        (
            "mcp_servers = { a = {}, mindfern = { command = \"/m\" }, b = {} }\n".into(),
            "mcp_servers = { a = {}, b = {} }\n",
        ),
        (
            "mcp_servers = { a = {}, mindfern = { command = \"/m\" } }\n".into(),
            "mcp_servers = { a = {} }\n",
        ),
    ];
    for (before, after) in cases {
        let room = Room::new();
        let file = room.put("codex", &before);
        room.remove("codex").unwrap();
        assert_eq!(text(&file), after);
    }
}

#[test]
fn bizden_sonra_eklenenler_kalir() {
    // Uygulama dosyayı kendi biçimiyle yeniden yazsa da açtığımız başlık bilinir.
    let room = Room::new();
    let file = room.put("cursor", "{\"a\":1}");
    room.add("cursor", PROGRAM).unwrap();
    let mut root: Value = serde_json::from_str(&text(&file)).unwrap();
    root["yeni"] = json!(2);
    fs::write(&file, serde_json::to_string_pretty(&root).unwrap()).unwrap();
    room.remove("cursor").unwrap();
    let root: Value = serde_json::from_str(&text(&file)).unwrap();
    assert_eq!(root, json!({ "a": 1, "yeni": 2 }));

    // Kullanıcının boş başlığı ise kalır.
    let file = room.put("cursor", "{\"mcpServers\":{}}");
    room.add("cursor", PROGRAM).unwrap();
    let mut root: Value = serde_json::from_str(&text(&file)).unwrap();
    root["yeni"] = json!(2);
    fs::write(&file, serde_json::to_string_pretty(&root).unwrap()).unwrap();
    room.remove("cursor").unwrap();
    let root: Value = serde_json::from_str(&text(&file)).unwrap();
    assert_eq!(root, json!({ "mcpServers": {}, "yeni": 2 }));

    // Açtığımız dosyaya başkası bir şey koyduysa dosya silinmez.
    fs::remove_file(&file).unwrap();
    room.add("cursor", PROGRAM).unwrap();
    let mut root: Value = serde_json::from_str(&text(&file)).unwrap();
    root["mcpServers"]["b"] = json!({ "command": "x" });
    fs::write(&file, root.to_string()).unwrap();
    room.remove("cursor").unwrap();
    let root: Value = serde_json::from_str(&text(&file)).unwrap();
    assert_eq!(root, json!({ "mcpServers": { "b": { "command": "x" } } }));

    let file = room.put("codex", "a = 1\n");
    room.add("codex", PROGRAM).unwrap();
    fs::write(&file, text(&file) + "\n[b]\nc = 1\n").unwrap();
    room.remove("codex").unwrap();
    assert_eq!(text(&file), "a = 1\n\n[b]\nc = 1\n");
}

#[test]
fn yenileme_kullanicinin_eklediklerini_korur() {
    let room = Room::new();
    let file = room.put(
        "kiro",
        "{ \"mcpServers\": { \"mindfern\": { \"command\": \"/eski\", \"args\": [], \"disabled\": true } } }",
    );
    room.add("kiro", "/m").unwrap();
    assert_eq!(
        text(&file),
        "{ \"mcpServers\": { \"mindfern\": { \"command\": \"/m\", \
         \"args\": [\"--mcp\", \"--for\", \"kiro\"], \"disabled\": true } } }"
    );

    let file = room.put(
        "codex",
        "[mcp_servers.mindfern]\ncommand = \"/eski\" # yer\nargs = []\nenabled = false\n",
    );
    room.add("codex", "/m").unwrap();
    assert_eq!(
        text(&file),
        "[mcp_servers.mindfern]\ncommand = \"/m\" # yer\n\
         args = [\"--mcp\", \"--for\", \"codex\"]\nenabled = false\n"
    );

    // Bambaşka bir kayıtsa bütünüyle değişir.
    for value in ["3", "null", "{ \"url\": \"http://x\" }", "{}"] {
        let start = format!("{{\n  \"mcpServers\": {{\n    \"mindfern\": {value}\n  }}\n}}\n");
        let file = room.put("kiro", &start);
        room.add("kiro", "/m").unwrap();
        let root: Value = serde_json::from_str(&text(&file)).unwrap();
        assert_eq!(
            root["mcpServers"]["mindfern"],
            json!({ "command": "/m", "args": ["--mcp", "--for", "kiro"] })
        );
    }
    for start in [
        "[mcp_servers.mindfern]\nurl = \"http://x\"\n",
        "[mcp_servers]\nmindfern = 3\n",
    ] {
        room.put("codex", start);
        room.add("codex", "/m").unwrap();
        assert_eq!(room.state("codex", "/m").status, Status::On);
    }
}

#[test]
fn bozuk_dosyaya_dokunulmaz() {
    let json = [
        "{",
        "[]",
        "3",
        "{\"a\":1} x",
        "{\"a\" 1}",
        "{\"a\":1,,}",
        "{'a':1}",
        "{\"a\":01}",
        "{/* bitmeyen }",
        "{\"mcpServers\":[]}",
        "{\"mcpServers\":null}",
        "{\"mcpServers\":\"x\"}",
        "{\"a\":\"bitmeyen}",
    ];
    let toml = [
        "a = ",
        "[a\n",
        "mcp_servers = 3\n",
        "[[mcp_servers]]\na = 1\n",
        "a = 1\na = 2\n",
    ];
    let all = json
        .iter()
        .map(|text| ("kiro", *text))
        .chain(toml.iter().map(|text| ("codex", *text)));
    for (id, original) in all {
        let room = Room::new();
        let file = room.put(id, original);
        assert_eq!(room.state(id, PROGRAM).status, Status::Broken, "{original}");
        assert_eq!(room.add(id, PROGRAM).unwrap_err(), Problem::Broken);
        assert_eq!(room.remove(id).unwrap_err(), Problem::Broken);
        assert_eq!(text(&file), original);
        assert!(!room.backups().exists());
    }

    let room = Room::new();
    let file = room.put("kiro", "");
    fs::write(&file, b"{\"a\":\"\xff\"}").unwrap();
    assert_eq!(room.add("kiro", PROGRAM).unwrap_err(), Problem::Broken);
    fs::write(&file, "[".repeat(100_000)).unwrap();
    assert_eq!(room.add("kiro", PROGRAM).unwrap_err(), Problem::Broken);
}

#[test]
fn yedek_eski_dosyanin_aynisidir_ve_gizlidir() {
    let room = Room::new();
    let original = "{\"gizli\":\"anahtar\"}";
    let file = room.put("cursor", original);
    #[cfg(unix)]
    set_mode(&file, 0o644);
    let backup = room.add("cursor", PROGRAM).unwrap().backup.unwrap();
    assert_eq!(text(&backup), original);
    assert_eq!(backup.extension().unwrap(), "json");
    #[cfg(unix)]
    {
        assert_eq!(mode(&backup), 0o600);
        assert_eq!(mode(&room.backups()), 0o700);
        assert_eq!(mode(&file), 0o644);
    }
    // Geride geçici dosya kalmaz.
    assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 1);
}

#[test]
fn uygulama_basina_son_bes_yedek_kalir() {
    let room = Room::new();
    room.put("cursor", "{}");
    room.put("codex", "a = 1\n");
    room.add("codex", PROGRAM).unwrap();
    let mut last = PathBuf::new();
    for turn in 0..9 {
        last = room
            .add("cursor", &format!("/m{turn}"))
            .unwrap()
            .backup
            .unwrap();
    }
    let copies = room.copies("cursor");
    assert_eq!(copies.len(), 5);
    assert_eq!(copies.last(), Some(&last));
    assert_eq!(room.copies("codex").len(), 1);
    // Eski yedekler gitse de kullanıcının boş dosyası geri gelir.
    room.remove("cursor").unwrap();
    assert_eq!(text(&room.file("cursor")), "{}");
}

#[test]
fn izinler_ve_baglanti_korunur() {
    let room = Room::new();
    let link = room.file("claude-code");
    let real = room.home().join("ayarlar").join("claude.json");
    fs::create_dir(real.parent().unwrap()).unwrap();
    fs::write(&real, "{\"a\":1}").unwrap();
    #[cfg(unix)]
    set_mode(&real, 0o640);
    symlink(Path::new("ayarlar").join("claude.json"), &link).unwrap();

    room.add("claude-code", PROGRAM).unwrap();
    assert!(link.is_symlink());
    assert!(text(&real).contains("mindfern"));
    #[cfg(unix)]
    assert_eq!(mode(&real), 0o640);
    room.remove("claude-code").unwrap();
    assert!(link.is_symlink());
    assert_eq!(text(&real), "{\"a\":1}");

    // Hedefi olmayan bağlantının üstüne yazılmaz.
    fs::remove_file(&real).unwrap();
    assert_eq!(
        room.add("claude-code", PROGRAM).unwrap_err(),
        Problem::Missing
    );
    assert!(link.is_symlink());
}

#[test]
fn yazma_izni_yoksa_dokunulmaz() {
    let room = Room::new();
    let file = room.put("cursor", "{}");
    let before = fs::metadata(&file).unwrap().permissions();
    let mut locked = before.clone();
    locked.set_readonly(true);
    fs::set_permissions(&file, locked).unwrap();
    assert_eq!(room.add("cursor", PROGRAM).unwrap_err(), Problem::Denied);
    fs::set_permissions(&file, before).unwrap();
    // Windows'ta klasörün salt okunur işareti yazmayı engellemez.
    #[cfg(unix)]
    {
        let folder = file.parent().unwrap();
        set_mode(folder, 0o555);
        let denied = room.add("cursor", PROGRAM);
        set_mode(folder, 0o755);
        assert_eq!(denied.unwrap_err(), Problem::Denied);
    }
    assert_eq!(text(&file), "{}");
}

#[test]
fn arada_degisen_dosyanin_ustune_yazilmaz() {
    let room = Room::new();
    let file = room.put("cursor", "{}");
    let old = connect::read_file(&file).unwrap();
    fs::write(&file, "{\"yeni\":1}").unwrap();
    let done = connect::replace_file(&file, old.as_ref(), b"bizim");
    assert_eq!(done.unwrap_err(), Problem::Changed);
    assert_eq!(
        connect::replace_file(&file, None, b"bizim").unwrap_err(),
        Problem::Changed
    );
    fs::remove_file(&file).unwrap();
    let done = connect::replace_file(&file, old.as_ref(), b"bizim");
    assert_eq!(done.unwrap_err(), Problem::Changed);
    assert_eq!(fs::read_dir(file.parent().unwrap()).unwrap().count(), 0);
}

#[test]
fn kullanilan_dosya_secilir() {
    let room = Room::new();
    let devin = if cfg!(windows) {
        "AppData/Roaming/devin"
    } else {
        ".config/devin"
    };
    assert_eq!(
        room.file("windsurf"),
        room.home().join(devin).join("mcp_config.json")
    );
    let old = room.home().join(".codeium/windsurf");
    fs::create_dir_all(&old).unwrap();
    assert_eq!(room.file("windsurf"), old.join("mcp_config.json"));
    // Eski yere eklenen kayıt, uygulama yenilendikten sonra da çıkarılabilir.
    room.add("windsurf", PROGRAM).unwrap();
    fs::create_dir_all(room.home().join(devin)).unwrap();
    assert_eq!(room.state("windsurf", PROGRAM).status, Status::Off);
    room.remove("windsurf").unwrap();
    assert!(!old.join("mcp_config.json").exists());

    let folder = room.home().join(".config/opencode");
    fs::create_dir_all(&folder).unwrap();
    assert_eq!(room.file("opencode"), folder.join("opencode.json"));
    fs::write(folder.join("opencode.jsonc"), "{}").unwrap();
    assert_eq!(room.file("opencode"), folder.join("opencode.jsonc"));
}

#[test]
fn secilen_dosyaya_eklenir() {
    let room = Room::new();
    let one = room.home().join("bir.json");
    let two = room.home().join("iki.json");
    fs::write(&two, "{\"mcpServers\":{}}").unwrap();
    for file in [&one, &two] {
        assert!(
            connect::add_to(file, PROGRAM, &room.backups())
                .unwrap()
                .changed
        );
        let root: Value = serde_json::from_str(&text(file)).unwrap();
        assert_eq!(root["mcpServers"]["mindfern"]["args"][2], "other");
    }
    for file in [&one, &two] {
        connect::remove_from(file, &room.backups()).unwrap();
    }
    assert!(!one.exists());
    assert_eq!(text(&two), "{\"mcpServers\":{}}");
    let far = room.home().join("yok/mcp.json");
    assert_eq!(
        connect::add_to(&far, PROGRAM, &room.backups()).unwrap_err(),
        Problem::Missing
    );
}

#[test]
fn kopyalanacak_metin() {
    let root: Value = serde_json::from_str(&connect::snippet(MOVED)).unwrap();
    assert_eq!(
        root,
        json!({ "mcpServers": { "mindfern": { "command": MOVED, "args": ["--mcp", "--for", "other"] } } })
    );
    assert!(connect::snippet(PROGRAM).starts_with("{\n  \"mcpServers\": {\n"));
}

#[test]
fn sorunlar_kisa_adla_gider() {
    assert_eq!(json!(Problem::Broken), json!({ "kind": "broken" }));
    let message = "x".to_string();
    assert_eq!(
        json!(Problem::Other { message }),
        json!({ "kind": "other", "message": "x" })
    );
    let state = json!(Room::new().state("zed", PROGRAM));
    assert_eq!(state["status"], "off");
    let zed = if cfg!(windows) {
        "~/AppData/Roaming/Zed/settings.json"
    } else {
        "~/.config/zed/settings.json"
    };
    assert_eq!(state["file"], zed);
}

#[cfg(windows)]
#[test]
fn claude_paketi_windowsta_programi_dogrudan_baslatir() {
    let program = r"C:\Users\Emre'nin yeri\Mindfern\mindfern.exe";
    let mut zip = zip::ZipArchive::new(Cursor::new(connect::extension(program))).unwrap();
    let manifest: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
    assert_eq!(
        manifest["server"]["mcp_config"],
        json!({ "command": program, "args": ["--mcp", "--for", "claude"], "env": {} })
    );
    assert_eq!(manifest["compatibility"]["platforms"], json!(["win32"]));
    let entry = manifest["server"]["entry_point"].as_str().unwrap();
    assert!(zip.by_name(entry).is_ok());
}

#[cfg(unix)]
#[test]
fn claude_paketi_kurulu_programi_baslatir() {
    let room = Room::new();
    let program = room.home().join("Emre'nin $HOME \"x\"");
    fs::write(&program, "#!/bin/sh\necho \"$@\"\n").unwrap();
    fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
    let bytes = connect::extension(program.to_str().unwrap());

    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut manifest = String::new();
    zip.by_name("manifest.json")
        .unwrap()
        .read_to_string(&mut manifest)
        .unwrap();
    let manifest: Value = serde_json::from_str(&manifest).unwrap();
    assert_eq!(manifest["manifest_version"], "0.3");
    for key in ["name", "version", "description"] {
        assert!(manifest[key].is_string());
    }
    assert!(manifest["author"]["name"].is_string());
    assert!(zip.by_name(manifest["icon"].as_str().unwrap()).is_ok());
    let entry = manifest["server"]["entry_point"].as_str().unwrap();
    assert_eq!(
        manifest["server"]["mcp_config"]["args"],
        json!([format!("${{__dirname}}/{entry}")])
    );
    let mut launcher = zip.by_name(entry).unwrap();
    assert_eq!(launcher.unix_mode().unwrap() & 0o777, 0o755);
    let mut script = String::new();
    launcher.read_to_string(&mut script).unwrap();

    let path = room.home().join("baslat");
    fs::write(&path, script).unwrap();
    let run = || {
        std::process::Command::new("/bin/sh")
            .arg(&path)
            .output()
            .unwrap()
    };
    let done = run();
    assert!(done.status.success());
    assert_eq!(done.stdout, b"--mcp --for claude\n");
    fs::remove_file(&program).unwrap();
    let done = run();
    assert!(!done.status.success() && done.stdout.is_empty());
}

#[test]
fn claude_uzantisinin_durumu_gorunur() {
    let room = Room::new();
    let claude = room.home().join(if cfg!(windows) {
        "AppData/Roaming/Claude"
    } else {
        "Library/Application Support/Claude"
    });
    let status = |program: &str| json!(room.state("claude", program))["status"].clone();
    assert_eq!(status(PROGRAM), "off");

    // Claude'un kurduğu hâliyle: paket kendi klasörüne açılır, açık olduğu ayrı dosyada durur.
    let name = "local.mcpb.mindfern.mindfern";
    let folder = claude.join("Claude Extensions").join(name);
    fs::create_dir_all(claude.join("Claude Extensions/local.mcpb.baska.baska")).unwrap();
    assert_eq!(status(PROGRAM), "off");
    zip::ZipArchive::new(Cursor::new(connect::extension(PROGRAM)))
        .unwrap()
        .extract(&folder)
        .unwrap();
    assert_eq!(status(PROGRAM), "on");
    assert_eq!(status(MOVED), "stale");

    let settings = claude.join("Claude Extensions Settings");
    fs::create_dir_all(&settings).unwrap();
    let file = settings.join(format!("{name}.json"));
    fs::write(&file, r#"{ "isEnabled": false }"#).unwrap();
    assert_eq!(status(PROGRAM), "off");
    fs::write(&file, r#"{ "isEnabled": true }"#).unwrap();
    assert_eq!(status(PROGRAM), "on");
}
