//! Mindfern'in yerel sunucusunu başka uygulamaların ayar dosyalarına ekleme ve çıkarma.
//!
//! Dosyalar yeniden yazılmaz; yalnız bizim kaydımızın metni eklenir ya da çıkarılır.
//! Yorumlar, boşluklar ve başkalarının kayıtları olduğu gibi kalır.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    io::{Cursor, Write},
    path::{Path, PathBuf},
};
use zip::{write::SimpleFileOptions, ZipWriter};

/// Ayar dosyalarındaki adımız.
const NAME: &str = "mindfern";
/// Claude'un masaüstü uygulaması; ayar dosyasıyla değil eklenti paketiyle bağlanır.
pub const CLAUDE: &str = "claude";
/// Kullanıcının seçtiği dosya.
const OTHER: &str = "other";
const BOM: char = '\u{feff}';

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Problem {
    /// Dosya okunamayacak kadar bozuk; dokunulmadı.
    Broken,
    /// Biz çalışırken başkası değiştirdi; dokunulmadı.
    Changed,
    Denied,
    /// Uygulama ya da klasör yok.
    Missing,
    Other {
        message: String,
    },
}

impl From<std::io::Error> for Problem {
    fn from(error: std::io::Error) -> Self {
        use std::io::ErrorKind::{NotFound, PermissionDenied, ReadOnlyFilesystem};
        match error.kind() {
            NotFound => Self::Missing,
            PermissionDenied | ReadOnlyFilesystem => Self::Denied,
            _ => Self::Other {
                message: error.to_string(),
            },
        }
    }
}

fn other(message: &str) -> Problem {
    Problem::Other {
        message: message.into(),
    }
}

type Result<T> = std::result::Result<T, Problem>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Format {
    Json,
    Toml,
}

/// Kaydın uygulamaya göre değişen alanları.
#[derive(Debug, Clone, Copy)]
enum Shape {
    Plain,
    Stdio,
    Copilot,
    Opencode,
    Jan,
}

pub struct App {
    pub id: &'static str,
    pub name: &'static str,
    /// Ayar dosyasının ev klasörüne göre yeri; birden çoksa `locate` seçer.
    files: &'static [&'static str],
    format: Format,
    keys: &'static [&'static str],
    shape: Shape,
    /// Ev klasöründe bunlardan biri varsa uygulama kuruludur.
    signs: &'static [&'static str],
    /// Uygulamalar klasöründeki adları.
    bundles: &'static [&'static str],
    pub download: &'static str,
}

const SERVERS: &[&str] = &["mcpServers"];

pub const APPS: &[App] = &[
    App {
        id: CLAUDE,
        name: "Claude",
        files: &[],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: if cfg!(windows) {
            &[
                "AppData/Local/Packages/Claude_pzs8sxrjxfjjc",
                "AppData/Local/AnthropicClaude",
            ]
        } else {
            &[]
        },
        bundles: &["Claude.app"],
        download: "https://claude.com/download",
    },
    App {
        id: "claude-code",
        name: "Claude Code",
        files: &[".claude.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Stdio,
        signs: &[".claude.json", ".claude", ".local/bin/claude"],
        bundles: &[],
        download: "https://code.claude.com/docs/en/setup",
    },
    App {
        id: "codex",
        name: "ChatGPT / Codex",
        files: &[".codex/config.toml"],
        format: Format::Toml,
        keys: &["mcp_servers"],
        shape: Shape::Plain,
        signs: &[".codex"],
        bundles: &["ChatGPT.app", "Codex.app"],
        download: "https://chatgpt.com/download",
    },
    App {
        // Uygulamanın yeni adı Grok Build; ayar klasörü aynı kaldı.
        id: "cursor",
        name: "Cursor",
        files: &[".cursor/mcp.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Stdio,
        signs: &[".cursor"],
        bundles: &["Cursor.app", "Grok Build.app"],
        download: "https://cursor.com/download",
    },
    App {
        id: "vscode",
        name: "VS Code",
        files: if cfg!(windows) {
            &["AppData/Roaming/Code/User/mcp.json"]
        } else {
            &["Library/Application Support/Code/User/mcp.json"]
        },
        format: Format::Json,
        keys: &["servers"],
        shape: Shape::Stdio,
        signs: if cfg!(windows) {
            &["AppData/Roaming/Code/User"]
        } else {
            &["Library/Application Support/Code/User"]
        },
        bundles: &["Visual Studio Code.app"],
        download: "https://code.visualstudio.com/download",
    },
    App {
        id: "copilot",
        name: "GitHub Copilot CLI",
        files: &[".copilot/mcp-config.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Copilot,
        signs: &[".copilot"],
        bundles: &[],
        download: "https://github.com/features/copilot/cli",
    },
    App {
        // Uygulamanın yeni adı Devin; eski Windsurf öbür dosyayı kullanıyordu.
        id: "windsurf",
        name: "Windsurf (Devin)",
        files: if cfg!(windows) {
            &[
                "AppData/Roaming/devin/mcp_config.json",
                ".codeium/windsurf/mcp_config.json",
            ]
        } else {
            &[
                ".config/devin/mcp_config.json",
                ".codeium/windsurf/mcp_config.json",
            ]
        },
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: if cfg!(windows) {
            &["AppData/Roaming/devin", ".codeium/windsurf"]
        } else {
            &[".config/devin", ".codeium/windsurf"]
        },
        bundles: &["Devin.app", "Windsurf.app"],
        download: "https://devin.ai/download",
    },
    App {
        id: "kiro",
        name: "Kiro",
        files: &[".kiro/settings/mcp.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[".kiro"],
        bundles: &["Kiro.app"],
        download: "https://kiro.dev/downloads/",
    },
    App {
        id: "cline",
        name: "Cline",
        files: &[".cline/data/settings/cline_mcp_settings.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[".cline"],
        bundles: &[],
        download: "https://cline.bot",
    },
    App {
        id: "zed",
        name: "Zed",
        files: if cfg!(windows) {
            &["AppData/Roaming/Zed/settings.json"]
        } else {
            &[".config/zed/settings.json"]
        },
        format: Format::Json,
        keys: &["context_servers"],
        shape: Shape::Plain,
        signs: if cfg!(windows) {
            &["AppData/Roaming/Zed"]
        } else {
            &[".config/zed"]
        },
        bundles: &["Zed.app"],
        download: "https://zed.dev/download",
    },
    App {
        // Sürüm 2 `mcp.servers` altını öneriyor ama bu yeri de okuyor; sürüm 1 yalnız bunu tanır.
        id: "opencode",
        name: "OpenCode",
        files: &[
            ".config/opencode/opencode.json",
            ".config/opencode/opencode.jsonc",
        ],
        format: Format::Json,
        keys: &["mcp"],
        shape: Shape::Opencode,
        signs: &[".config/opencode", ".opencode/bin/opencode"],
        bundles: &["OpenCode.app"],
        download: "https://opencode.ai/download",
    },
    App {
        id: "qwen",
        name: "Qwen Code",
        files: &[".qwen/settings.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[".qwen"],
        bundles: &[],
        download: "https://github.com/QwenLM/qwen-code",
    },
    App {
        id: "jan",
        name: "Jan",
        files: if cfg!(windows) {
            &["AppData/Roaming/Jan/data/mcp_config.json"]
        } else {
            &["Library/Application Support/Jan/data/mcp_config.json"]
        },
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Jan,
        signs: if cfg!(windows) {
            &["AppData/Roaming/Jan/data"]
        } else {
            &["Library/Application Support/Jan/data"]
        },
        bundles: &["Jan.app"],
        download: "https://www.jan.ai/download",
    },
    App {
        id: "lmstudio",
        name: "LM Studio",
        files: &[".lmstudio/mcp.json", ".cache/lm-studio/mcp.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[".lmstudio", ".cache/lm-studio"],
        bundles: &["LM Studio.app"],
        download: "https://lmstudio.ai/download",
    },
    App {
        // `.gemini` klasörünü Antigravity de açtığı için tek başına işaret sayılmaz.
        id: "gemini",
        name: "Gemini CLI",
        files: &[".gemini/settings.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[".gemini/settings.json", ".gemini/oauth_creds.json"],
        bundles: &[],
        download: "https://geminicli.com",
    },
    App {
        id: "antigravity",
        name: "Antigravity",
        files: &[".gemini/config/mcp_config.json"],
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        signs: &[
            ".gemini/antigravity",
            ".gemini/antigravity-ide",
            ".gemini/antigravity-cli",
        ],
        bundles: &["Antigravity.app", "Antigravity IDE.app"],
        download: "https://antigravity.google/download",
    },
];

impl App {
    fn find(id: &str) -> Result<&'static Self> {
        APPS.iter()
            .find(|app| app.id == id && !app.files.is_empty())
            .ok_or_else(|| other("bilinmeyen uygulama"))
    }

    fn installed(&self, home: &Path, applications: &Path) -> bool {
        self.signs.iter().any(|sign| home.join(sign).exists())
            || self.bundles.iter().any(|bundle| {
                // Windows'ta programın klasörü aynı adı uzantısız taşır.
                let bundle = match bundle.strip_suffix(".app") {
                    Some(name) if cfg!(windows) => name,
                    _ => bundle,
                };
                applications.join(bundle).exists()
                    || home.join("Applications").join(bundle).exists()
            })
    }

    /// Kullanılan ayar dosyası: klasörü var olan ilk yer, orada da var olan ilk dosya.
    fn locate(&self, home: &Path) -> Option<PathBuf> {
        let files: Vec<PathBuf> = self.files.iter().map(|file| home.join(file)).collect();
        let folder = files
            .iter()
            .filter_map(|file| file.parent())
            .find(|folder| folder.exists());
        files
            .iter()
            .filter(|file| file.parent() == folder)
            .find(|file| file.exists())
            .or_else(|| files.iter().find(|file| file.parent() == folder))
            .or(files.first())
            .cloned()
    }

    fn target(&self, file: PathBuf) -> Target {
        Target {
            id: self.id,
            format: self.format,
            keys: self.keys,
            shape: self.shape,
            file,
        }
    }
}

/// Düzenlenecek dosya ve kaydın içindeki yeri.
struct Target {
    id: &'static str,
    format: Format,
    keys: &'static [&'static str],
    shape: Shape,
    file: PathBuf,
}

type Fields = Vec<(&'static str, Value)>;

fn args(id: &str) -> [&str; 3] {
    ["--mcp", "--for", id]
}

fn fields(shape: Shape, program: &str, id: &str) -> Fields {
    let command = ("command", json!(program));
    let args = args(id);
    match shape {
        Shape::Plain => vec![command, ("args", json!(args))],
        Shape::Stdio => vec![("type", json!("stdio")), command, ("args", json!(args))],
        Shape::Copilot => vec![
            ("type", json!("local")),
            command,
            ("args", json!(args)),
            ("tools", json!(["*"])),
        ],
        Shape::Opencode => vec![
            ("type", json!("local")),
            ("command", json!([program, args[0], args[1], args[2]])),
            ("enabled", json!(true)),
        ],
        Shape::Jan => vec![
            command,
            ("args", json!(args)),
            ("env", json!({})),
            ("active", json!(true)),
        ],
    }
}

/// Neyin çalışacağını belirleyen alanlar. Ötekiler (açık/kapalı, izinler) kullanıcınındır.
fn vital(key: &str) -> bool {
    matches!(key, "type" | "command" | "args")
}

/// Kayıt bizim istediğimiz programı mı başlatıyor?
fn current(entry: &Value, fields: &Fields) -> bool {
    fields
        .iter()
        .filter(|(key, _)| vital(key))
        .all(|(key, value)| match entry.get(key) {
            Some(found) => found == value,
            // Türü yazılmamış kayıt da aynı işi görür.
            None => *key == "type",
        })
}

/// Eklerken ne yaptığımız. Çıkarırken yalnız bizim açtıklarımız geri alınsın diye saklanır.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Note {
    /// Bizim eklediğimiz dış başlıkların sayısı.
    created: usize,
    /// Eklediğimiz yer boşken içindeki boşluk.
    gap: Option<String>,
    /// Dosya boşken içindeki metin.
    blank: Option<String>,
    /// Dosya yoktu.
    made: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub id: String,
    pub name: String,
    pub installed: bool,
    pub status: Status,
    /// Gösterilecek yol; ev klasörü `~` ile kısaltılır.
    pub file: Option<String>,
    pub download: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Off,
    On,
    /// Kaydımız var ama başka bir programı gösteriyor.
    Stale,
    /// Dosya okunamıyor.
    Broken,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub file: String,
    /// Eski dosyanın kopyası; dosya yeni açıldıysa yok.
    pub backup: Option<PathBuf>,
    /// Kayıt zaten doğruysa `false`.
    pub changed: bool,
}

pub fn list(home: &Path, applications: &Path, program: &str) -> Vec<State> {
    APPS.iter()
        .map(|app| {
            let file = app.locate(home);
            State {
                id: app.id.into(),
                name: app.name.into(),
                installed: app.installed(home, applications),
                status: match &file {
                    Some(file) => status(&app.target(file.clone()), program),
                    None if app.id == CLAUDE => extension_status(home, program),
                    None => Status::Off,
                },
                file: file.map(|file| shown(home, &file)),
                download: app.download.into(),
            }
        })
        .collect()
}

fn shown(home: &Path, file: &Path) -> String {
    match file.strip_prefix(home) {
        Ok(inside) => format!("~/{}", inside.display()),
        Err(_) => file.display().to_string(),
    }
}

fn status(target: &Target, program: &str) -> Status {
    let found = (|| {
        let Some(old) = files::read(&target.file)? else {
            return Ok(None);
        };
        let (_, text) = split(&old.bytes)?;
        entry(&value(target.format, text)?, target.keys).map(|found| found.cloned())
    })();
    match found {
        Err(_) => Status::Broken,
        Ok(None) => Status::Off,
        Ok(Some(entry)) if current(&entry, &fields(target.shape, program, target.id)) => Status::On,
        Ok(Some(_)) => Status::Stale,
    }
}

/// Uygulamanın ayar dosyasına ekler. Klasörü yalnız uygulama kuruluysa açılır.
pub fn add(
    home: &Path,
    applications: &Path,
    id: &str,
    program: &str,
    backups: &Path,
) -> Result<Added> {
    let app = App::find(id)?;
    let file = app.locate(home).ok_or(Problem::Missing)?;
    if !file.exists() {
        if !app.installed(home, applications) {
            return Err(Problem::Missing);
        }
        if let Some(folder) = file.parent() {
            std::fs::create_dir_all(folder)?;
        }
    }
    let mut added = insert(&app.target(file), program, backups)?;
    added.file = shown(home, Path::new(&added.file));
    Ok(added)
}

pub fn remove(home: &Path, id: &str, backups: &Path) -> Result<()> {
    let app = App::find(id)?;
    // Uygulama sonradan yer değiştirmiş olabilir; kaydımız hangi dosyadaysa oradan çıkarılır.
    for file in app.files.iter().map(|file| home.join(file)) {
        take(&app.target(file), backups)?;
    }
    Ok(())
}

fn chosen(file: &Path) -> Target {
    Target {
        id: OTHER,
        format: Format::Json,
        keys: SERVERS,
        shape: Shape::Plain,
        file: file.to_owned(),
    }
}

/// Kullanıcının seçtiği `mcp.json` dosyasına ekler.
pub fn add_to(file: &Path, program: &str, backups: &Path) -> Result<Added> {
    insert(&chosen(file), program, backups)
}

pub fn remove_from(file: &Path, backups: &Path) -> Result<()> {
    take(&chosen(file), backups)
}

/// Baştaki işareti ve asıl metni ayırır.
fn split(bytes: &[u8]) -> Result<(&str, &str)> {
    let text = std::str::from_utf8(bytes).map_err(|_| Problem::Broken)?;
    let start = if text.starts_with(BOM) {
        BOM.len_utf8()
    } else {
        0
    };
    Ok(text.split_at(start))
}

fn value(format: Format, text: &str) -> Result<Value> {
    if text.trim().is_empty() {
        return Ok(json!({}));
    }
    match format {
        Format::Json => json::value(text),
        Format::Toml => toml::value(text),
    }
}

/// Kaydımız. Yolundaki bir başlık beklenen türde değilse dosya bozuk sayılır.
fn entry<'a>(root: &'a Value, keys: &[&str]) -> Result<Option<&'a Value>> {
    let mut at = root;
    for key in keys {
        match at.get(key) {
            None => return Ok(None),
            Some(found) if found.is_object() => at = found,
            Some(_) => return Err(Problem::Broken),
        }
    }
    Ok(at.get(NAME))
}

/// Kaydımız ve boş kalan `created` kadar dış başlık olmadan kalan her şey.
fn without(mut root: Value, keys: &[&str], created: usize) -> Value {
    fn inside<'a>(root: &'a mut Value, keys: &[&str]) -> Option<&'a mut Value> {
        keys.iter().try_fold(root, |at, key| at.get_mut(key))
    }
    fn drop_key(at: Option<&mut Value>, key: &str) {
        if let Some(map) = at.and_then(Value::as_object_mut) {
            map.remove(key);
        }
    }
    drop_key(inside(&mut root, keys), NAME);
    for depth in (keys.len() - created..keys.len()).rev() {
        let empty = inside(&mut root, &keys[..=depth])
            .and_then(|at| at.as_object())
            .is_some_and(|map| map.is_empty());
        if empty {
            drop_key(inside(&mut root, &keys[..depth]), keys[depth]);
        }
    }
    root
}

fn insert(target: &Target, program: &str, backups: &Path) -> Result<Added> {
    let fields = fields(target.shape, program, target.id);
    let old = files::read(&target.file)?;
    let (mark, text) = split(old.as_ref().map_or(&[], |old| &old.bytes))?;
    let before = value(target.format, text)?;
    let found = entry(&before, target.keys)?;
    let mut added = Added {
        file: target.file.display().to_string(),
        backup: None,
        changed: false,
    };
    if found.is_some_and(|entry| current(entry, &fields)) {
        return Ok(added);
    }

    let blank = text.trim().is_empty();
    let (new, note) = if found.is_some() {
        let new = match target.format {
            Format::Json => json::update(text, target.keys, &fields)?,
            Format::Toml => toml::update(text, target.keys, &fields)?,
        };
        (new, None)
    } else {
        let (new, mut note) = match target.format {
            Format::Json if blank => {
                let (new, note) = json::insert("{}", target.keys, &fields)?;
                (new + "\n", note)
            }
            Format::Json => json::insert(text, target.keys, &fields)?,
            Format::Toml if blank => toml::insert("", target.keys, &fields)?,
            Format::Toml => toml::insert(text, target.keys, &fields)?,
        };
        note.made = old.is_none();
        note.blank = blank.then(|| text.to_owned());
        (new, Some(note))
    };

    // Bizimki dışında bir şey değiştiyse hiç yazılmaz.
    let after = value(target.format, &new)?;
    let created = note.as_ref().map_or(0, |note| note.created);
    let ours = entry(&after, target.keys)?.is_some_and(|entry| current(entry, &fields));
    let kept = match note {
        Some(_) => without(after, target.keys, created) == before,
        None => without(after, target.keys, 0) == without(before, target.keys, 0),
    };
    if !ours || !kept {
        return Err(other("düzenleme denetimden geçmedi"));
    }

    if let Some(old) = &old {
        added.backup = Some(files::back_up(
            backups,
            target.id,
            &target.file,
            &old.bytes,
        )?);
    }
    if let Some(note) = &note {
        files::keep_note(backups, target.id, &target.file, note)?;
    }
    files::replace(
        &target.file,
        old.as_ref(),
        (mark.to_owned() + &new).as_bytes(),
    )?;
    added.changed = true;
    Ok(added)
}

fn take(target: &Target, backups: &Path) -> Result<()> {
    let Some(old) = files::read(&target.file)? else {
        return Ok(());
    };
    let (mark, text) = split(&old.bytes)?;
    let before = value(target.format, text)?;
    if entry(&before, target.keys)?.is_none() {
        return Ok(());
    }
    let note = files::note(backups, target.id, &target.file);
    let (new, removed) = match target.format {
        Format::Json => json::remove(text, target.keys, &note)?,
        Format::Toml => (toml::remove(text, target.keys)?, target.keys.len()),
    };
    let after = value(target.format, &new)?;
    // TOML'da dış başlık ayrıca yazılmadıysa kaydımızla birlikte kendiliğinden kalkar.
    let kept = after == without(before.clone(), target.keys, removed)
        || (target.format == Format::Toml && after == without(before, target.keys, 0));
    if !kept {
        return Err(other("düzenleme denetimden geçmedi"));
    }

    let empty = match target.format {
        Format::Json => new.trim() == "{}",
        Format::Toml => new.trim().is_empty(),
    };
    files::back_up(backups, target.id, &target.file, &old.bytes)?;
    match note.blank.filter(|_| empty) {
        Some(_) if note.made => files::delete(&target.file, &old)?,
        Some(blank) => files::replace(
            &target.file,
            Some(&old),
            (mark.to_owned() + &blank).as_bytes(),
        )?,
        None => files::replace(
            &target.file,
            Some(&old),
            (mark.to_owned() + &new).as_bytes(),
        )?,
    }
    files::forget_note(backups, target.id, &target.file);
    Ok(())
}

/// Kopyalanıp başka bir uygulamaya elle yapıştırılacak metin.
pub fn snippet(program: &str) -> String {
    let (text, _) = json::insert("{}", SERVERS, &fields(Shape::Plain, program, OTHER))
        .expect("boş nesneye eklenir");
    text
}

/// Claude kurduğu uzantıyı kendi klasöründe tutar. Oraya yalnız bakılır; hiçbir şey değiştirilmez.
fn extension_status(home: &Path, program: &str) -> Status {
    let places: &[&str] = if cfg!(windows) {
        &[
            "AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude",
            "AppData/Roaming/Claude",
        ]
    } else {
        &["Library/Application Support/Claude"]
    };
    let Some((claude, all)) = places.iter().find_map(|place| {
        let claude = home.join(place);
        let all = std::fs::read_dir(claude.join("Claude Extensions")).ok()?;
        Some((claude, all))
    }) else {
        return Status::Off;
    };
    // Adı Claude verir: "local.mcpb.<yapan>.<paket>".
    let ours = format!(".{NAME}.{NAME}");
    let Some(name) = all
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .find(|name| name.starts_with("local.") && name.ends_with(&ours))
    else {
        return Status::Off;
    };
    let enabled = std::fs::read(claude.join(format!("Claude Extensions Settings/{name}.json")))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|settings| settings.get("isEnabled")?.as_bool());
    if enabled == Some(false) {
        return Status::Off;
    }
    let script = claude.join("Claude Extensions").join(name).join(LAUNCHER);
    match std::fs::read_to_string(script) {
        Ok(text) if text == launcher(program) => Status::On,
        _ => Status::Stale,
    }
}

const LAUNCHER: &str = "server/mindfern";

fn launcher(program: &str) -> String {
    // Windows'ta Claude programı doğrudan başlatır; bu dosya yalnız hangisi olduğunu söyler.
    if cfg!(windows) {
        return format!("{program}\n");
    }
    let quoted = program.replace('\'', r"'\''");
    format!(
        "#!/bin/sh\nprogram='{quoted}'\nif [ ! -x \"$program\" ]; then\n  \
         echo \"Mindfern not found: $program\" >&2\n  exit 1\nfi\n\
         exec \"$program\" {}\n",
        args(CLAUDE).join(" ")
    )
}

/// Claude'un masaüstü uygulamasına kurulan `.mcpb` paketi.
/// İçinde yalnız kurulu Mindfern'i başlatan küçük bir betik var.
pub fn extension(program: &str) -> Vec<u8> {
    let (start, computer, platform) = if cfg!(windows) {
        (
            json!({ "command": program, "args": args(CLAUDE), "env": {} }),
            "computer",
            "win32",
        )
    } else {
        // Paket açılırken çalıştırma izni kaybolsa da kabuk betiği okuyabilir.
        (
            json!({
                "command": "/bin/sh",
                "args": [format!("${{__dirname}}/{LAUNCHER}")],
                "env": {},
            }),
            "Mac",
            "darwin",
        )
    };
    let manifest = json!({
        "manifest_version": "0.3",
        "name": NAME,
        "display_name": "Mindfern",
        "version": env!("CARGO_PKG_VERSION"),
        "description": format!("Search, read and write your Mindfern notes on this {computer}."),
        "author": { "name": "Mindfern" },
        "icon": "icon.png",
        "server": {
            "type": "binary",
            "entry_point": LAUNCHER,
            "mcp_config": start,
        },
        "tools_generated": true,
        "compatibility": { "platforms": [platform] },
    });
    let launcher = launcher(program);
    let files: [(&str, u32, &[u8]); 3] = [
        (
            "manifest.json",
            0o644,
            &serde_json::to_vec_pretty(&manifest).expect("sabit yapı"),
        ),
        (LAUNCHER, 0o755, launcher.as_bytes()),
        ("icon.png", 0o644, include_bytes!("../icons/icon.png")),
    ];
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, mode, bytes) in files {
        zip.start_file(name, SimpleFileOptions::default().unix_permissions(mode))
            .expect("bellekteki paket");
        zip.write_all(bytes).expect("bellekteki paket");
    }
    zip.finish().expect("bellekteki paket").into_inner()
}

#[doc(hidden)]
pub use files::{read as read_file, replace as replace_file};

/// JSON ve yorumlu JSON üzerinde metin düzenleme.
mod json {
    use super::{current, vital, Fields, Note, Problem, Result, NAME};
    use serde_json::{Map, Value};
    use std::ops::Range;

    const DEEPEST: usize = 200;

    struct Node {
        span: Range<usize>,
        kind: Kind,
    }

    enum Kind {
        Object(Vec<Member>),
        Array(Vec<Node>),
        Plain(Value),
    }

    struct Member {
        key: String,
        start: usize,
        value: Node,
    }

    impl Node {
        fn value(&self) -> Value {
            match &self.kind {
                Kind::Object(members) => members
                    .iter()
                    .map(|member| (member.key.clone(), member.value.value()))
                    .collect::<Map<_, _>>()
                    .into(),
                Kind::Array(items) => items.iter().map(Self::value).collect(),
                Kind::Plain(value) => value.clone(),
            }
        }

        fn members(&self) -> Result<&[Member]> {
            match &self.kind {
                Kind::Object(members) => Ok(members),
                _ => Err(Problem::Broken),
            }
        }

        /// Aynı anahtar iki kez yazıldıysa uygulamalar sonuncuyu okur.
        fn find(&self, key: &str) -> Result<Option<usize>> {
            Ok(self.members()?.iter().rposition(|member| member.key == key))
        }
    }

    /// Boşluk ve yorumlardan sonraki yer.
    struct Gap {
        next: usize,
        /// Son yorumun bittiği yer; yorum yoksa başlangıç.
        solid: usize,
        /// Son yorum satır sonuna kadar mı sürüyor?
        line: bool,
    }

    fn gap(text: &str, from: usize) -> Result<Gap> {
        let bytes = text.as_bytes();
        let mut found = Gap {
            next: from,
            solid: from,
            line: false,
        };
        loop {
            let rest = &text[found.next..];
            match bytes.get(found.next) {
                Some(b' ' | b'\t' | b'\r' | b'\n') => {
                    found.next += 1;
                    continue;
                }
                Some(b'/') if rest.starts_with("//") => {
                    let comment = rest.split('\n').next().unwrap_or(rest);
                    found.next += comment.trim_end_matches('\r').len();
                    found.line = true;
                }
                Some(b'/') if rest.starts_with("/*") => {
                    found.next += 2 + rest[2..].find("*/").ok_or(Problem::Broken)? + 2;
                    found.line = false;
                }
                _ => return Ok(found),
            }
            found.solid = found.next;
        }
    }

    fn parse(text: &str) -> Result<Node> {
        let node = node(text, gap(text, 0)?.next, 0)?;
        if gap(text, node.span.end)?.next != text.len() {
            return Err(Problem::Broken);
        }
        Ok(node)
    }

    fn node(text: &str, start: usize, depth: usize) -> Result<Node> {
        if depth > DEEPEST {
            return Err(Problem::Broken);
        }
        let bytes = text.as_bytes();
        let (kind, end) = match bytes.get(start) {
            Some(b'{') => {
                let mut members = Vec::new();
                let mut at = gap(text, start + 1)?.next;
                while bytes.get(at) != Some(&b'}') {
                    let key = scalar(text, at)?;
                    let Value::String(name) = key.1 else {
                        return Err(Problem::Broken);
                    };
                    let colon = gap(text, key.0)?.next;
                    if bytes.get(colon) != Some(&b':') {
                        return Err(Problem::Broken);
                    }
                    let value = node(text, gap(text, colon + 1)?.next, depth + 1)?;
                    let end = value.span.end;
                    members.push(Member {
                        key: name,
                        start: at,
                        value,
                    });
                    at = separator(text, end, b'}')?;
                }
                (Kind::Object(members), at + 1)
            }
            Some(b'[') => {
                let mut items = Vec::new();
                let mut at = gap(text, start + 1)?.next;
                while bytes.get(at) != Some(&b']') {
                    let item = node(text, at, depth + 1)?;
                    at = separator(text, item.span.end, b']')?;
                    items.push(item);
                }
                (Kind::Array(items), at + 1)
            }
            _ => {
                let (end, value) = scalar(text, start)?;
                (Kind::Plain(value), end)
            }
        };
        Ok(Node {
            span: start..end,
            kind,
        })
    }

    /// Virgülden sonraki öğenin ya da kapanışın yeri.
    fn separator(text: &str, from: usize, close: u8) -> Result<usize> {
        let next = gap(text, from)?.next;
        match text.as_bytes().get(next) {
            Some(b',') => Ok(gap(text, next + 1)?.next),
            Some(found) if *found == close => Ok(next),
            _ => Err(Problem::Broken),
        }
    }

    /// Yazı, sayı, `true`, `false` ya da `null`; bittiği yerle birlikte.
    fn scalar(text: &str, start: usize) -> Result<(usize, Value)> {
        let rest = &text[start..];
        let length = if rest.starts_with('"') {
            let mut escaped = false;
            rest.bytes()
                .skip(1)
                .position(|byte| {
                    let closes = byte == b'"' && !escaped;
                    escaped = byte == b'\\' && !escaped;
                    closes
                })
                .ok_or(Problem::Broken)?
                + 2
        } else {
            rest.find(|c: char| !(c.is_ascii_alphanumeric() || "+-.".contains(c)))
                .unwrap_or(rest.len())
        };
        let value = serde_json::from_str(&rest[..length]).map_err(|_| Problem::Broken)?;
        Ok((start + length, value))
    }

    pub fn value(text: &str) -> Result<Value> {
        let root = parse(text)?;
        root.members()?;
        Ok(root.value())
    }

    /// Yazılacak değer. Alanların sırası korunsun diye ayrı tutulur.
    enum Tree<'a> {
        Leaf(&'a Value),
        Map(Vec<(&'a str, Tree<'a>)>),
    }

    fn tree(fields: &Fields) -> Tree<'_> {
        Tree::Map(
            fields
                .iter()
                .map(|(key, value)| (*key, Tree::Leaf(value)))
                .collect(),
        )
    }

    /// Satırlara bölünen yazım; `None` ise tek satır.
    struct Lines<'a> {
        newline: &'a str,
        indent: String,
        unit: &'a str,
    }

    fn leaf(value: &Value, comma: &str) -> String {
        match value {
            Value::Array(items) => {
                let items: Vec<String> = items.iter().map(Value::to_string).collect();
                format!("[{}]", items.join(comma))
            }
            _ => value.to_string(),
        }
    }

    fn write(tree: &Tree, lines: Option<&Lines>) -> String {
        let members = match tree {
            Tree::Leaf(value) => return leaf(value, if lines.is_some() { ", " } else { "," }),
            Tree::Map(members) => members,
        };
        let Some(lines) = lines else {
            let members: Vec<String> = members
                .iter()
                .map(|(key, value)| format!("\"{key}\":{}", write(value, None)))
                .collect();
            return format!("{{{}}}", members.join(","));
        };
        let inner = Lines {
            indent: format!("{}{}", lines.indent, lines.unit),
            ..*lines
        };
        let start = format!("{}{}", lines.newline, inner.indent);
        let members: Vec<String> = members
            .iter()
            .map(|(key, value)| format!("{start}\"{key}\": {}", write(value, Some(&inner))))
            .collect();
        format!("{{{}{}{}}}", members.join(","), lines.newline, lines.indent)
    }

    fn newline(text: &str) -> &'static str {
        match text.find('\n') {
            Some(at) if text[..at].ends_with('\r') => "\r\n",
            _ => "\n",
        }
    }

    /// `at` yerinin bulunduğu satırın başındaki boşluk.
    fn indent(text: &str, at: usize) -> &str {
        let line = &text[text[..at].rfind('\n').map_or(0, |found| found + 1)..at];
        &line[..line.len() - line.trim_start_matches([' ', '\t']).len()]
    }

    /// Dosyanın bir basamaklık girintisi.
    fn unit<'a>(text: &'a str, root: &Node) -> &'a str {
        let first = root.members().ok().and_then(|members| members.first());
        first
            .filter(|member| text[root.span.start..member.start].contains('\n'))
            .map(|member| indent(text, member.start))
            .filter(|found| !found.is_empty())
            .unwrap_or("  ")
    }

    /// `index` sırasındaki üyeden önceki `{` ya da virgülün hemen ardı.
    fn anchor(text: &str, object: &Node, index: usize) -> Result<usize> {
        if index == 0 {
            return Ok(object.span.start + 1);
        }
        Ok(gap(text, object.members()?[index - 1].value.span.end)?.next + 1)
    }

    pub fn insert(text: &str, keys: &[&str], fields: &Fields) -> Result<(String, Note)> {
        let root = parse(text)?;
        let mut object = &root;
        let mut depth = 0;
        while let Some(key) = keys.get(depth) {
            let Some(index) = object.find(key)? else {
                break;
            };
            object = &object.members()?[index].value;
            depth += 1;
        }
        let members = object.members()?;

        // Eksik başlıklar kaydımızı saracak biçimde birlikte eklenir.
        let mut names = keys[depth..].to_vec();
        names.push(NAME);
        let name = names.remove(0);
        let mut added = tree(fields);
        for name in names.into_iter().rev() {
            added = Tree::Map(vec![(name, added)]);
        }

        let mut note = Note {
            created: keys.len() - depth,
            ..Note::default()
        };
        let newline = newline(text);
        let unit = unit(text, &root);
        let lines = |indent: &str| Lines {
            newline,
            indent: indent.into(),
            unit,
        };
        let outer = indent(text, object.span.start);

        let Some(last) = members.last() else {
            let inside = gap(text, object.span.start + 1)?;
            let left = &text[inside.solid..inside.next];
            note.gap = Some(left.into());
            let (start, end) = (&text[..inside.solid], &text[inside.next..]);
            // Tek satırlık dosya tek satır kalır; bomboş dosya satırlara bölünür.
            if depth > 0 && !text.contains('\n') {
                let value = write(&added, None);
                return Ok((format!("{start}\"{name}\":{value}{left}{end}"), note));
            }
            let lines = lines(&format!("{outer}{unit}"));
            let value = write(&added, Some(&lines));
            let close = if left.contains('\n') {
                left.into()
            } else {
                format!("{newline}{outer}")
            };
            let new = format!(
                "{start}{newline}{}\"{name}\": {value}{close}{end}",
                lines.indent
            );
            return Ok((new, note));
        };

        let before = anchor(text, object, members.len() - 1)?;
        let own_line = text[before..last.start].contains('\n');
        let after = gap(text, last.value.span.end)?;
        let trailing = text.as_bytes().get(after.next) == Some(&b',');
        let place = if trailing {
            gap(text, after.next + 1)?
        } else {
            after
        };
        let value;
        let space;
        if own_line || place.line {
            let lines = lines(&if own_line {
                indent(text, last.start).to_owned()
            } else {
                format!("{outer}{unit}")
            });
            value = format!("\"{name}\": {}", write(&added, Some(&lines)));
            space = format!("{newline}{}", lines.indent);
        } else {
            value = format!("\"{name}\":{}", write(&added, None));
            let gap = &text[before..last.start];
            space = gap[gap.trim_end().len()..].to_owned();
        }
        // Virgül değerin hemen ardına konur; aradaki yorum yerinde kalır.
        let end = last.value.span.end;
        let (first, second) = if trailing { ("", ",") } else { (",", "") };
        let new = format!(
            "{}{first}{}{space}{value}{second}{}",
            &text[..end],
            &text[end..place.solid],
            &text[place.solid..]
        );
        Ok((new, note))
    }

    /// Kayıt başka bir programı gösteriyor: yalnız gereken alanları değişir.
    pub fn update(text: &str, keys: &[&str], fields: &Fields) -> Result<String> {
        let root = parse(text)?;
        let mut object = &root;
        for key in keys {
            let index = object.find(key)?.ok_or(Problem::Broken)?;
            object = &object.members()?[index].value;
        }
        let index = object.find(NAME)?.ok_or(Problem::Broken)?;
        let entry = &object.members()?[index];

        let mut spans = Vec::new();
        for (key, value) in fields.iter().filter(|(key, _)| vital(key)) {
            if let Ok(Some(index)) = entry.value.find(key) {
                let span = entry.value.members()?[index].value.span.clone();
                spans.push((span, leaf(value, ", ")));
            }
        }
        spans.sort_by_key(|(span, _)| std::cmp::Reverse(span.start));
        let mut new = text.to_owned();
        for (span, value) in spans {
            new.replace_range(span, &value);
        }
        let done = value(&new)?;
        let found = super::entry(&done, keys)?;
        // Adresle bağlanan kayıtta komut yazsak da uygulama adresi kullanabilir.
        if found.is_some_and(|entry| current(entry, fields) && entry.get("url").is_none()) {
            return Ok(new);
        }

        let own_line = text[anchor(text, object, index)?..entry.start].contains('\n');
        let lines = Lines {
            newline: newline(text),
            indent: indent(text, entry.start).into(),
            unit: unit(text, &root),
        };
        let mut new = text.to_owned();
        new.replace_range(
            entry.value.span.clone(),
            &write(&tree(fields), own_line.then_some(&lines)),
        );
        Ok(new)
    }

    /// Kaydımızı ve bizim açıp boş kalan başlıkları çıkarır; kaç başlığın kalktığını da verir.
    pub fn remove(text: &str, keys: &[&str], note: &Note) -> Result<(String, usize)> {
        let mut text = text.to_owned();
        while let Some(new) = cut(&text, keys, NAME, false)? {
            text = new;
        }
        let mut depth = keys.len();
        while depth > keys.len().saturating_sub(note.created) {
            let Some(new) = cut(&text, &keys[..depth - 1], keys[depth - 1], true)? else {
                break;
            };
            text = new;
            depth -= 1;
        }

        let root = parse(&text)?;
        let mut object = &root;
        for key in &keys[..depth] {
            let index = object.find(key)?.ok_or(Problem::Broken)?;
            object = &object.members()?[index].value;
        }
        if object.members()?.is_empty() {
            let start = object.span.start + 1;
            let inside = gap(&text, start)?;
            let whole = keys.len() - depth == note.created;
            let left = match &note.gap {
                Some(left) if whole => Some(left.as_str()),
                _ => (inside.solid == start).then_some(""),
            };
            if let Some(left) = left {
                text.replace_range(inside.solid..inside.next, left);
            }
        }
        Ok((text, keys.len() - depth))
    }

    /// Bir üyeyi virgülüyle birlikte çıkarır. `empty` ise yalnız içi bomboşsa.
    fn cut(text: &str, keys: &[&str], name: &str, empty: bool) -> Result<Option<String>> {
        let root = parse(text)?;
        let mut object = &root;
        for key in keys {
            let Some(index) = object.find(key)? else {
                return Ok(None);
            };
            object = &object.members()?[index].value;
        }
        let Some(index) = object.find(name)? else {
            return Ok(None);
        };
        let member = &object.members()?[index];
        let span = &member.value.span;
        if empty && !text[span.start + 1..span.end - 1].trim().is_empty() {
            return Ok(None);
        }

        let before = anchor(text, object, index)?;
        let place = gap(text, before)?;
        let after = gap(text, span.end)?.next;
        let comma = text.as_bytes().get(after) == Some(&b',');
        let rest = &text[if comma { after + 1 } else { span.end }..];
        // Önceki satır yorumu, arkadan gelen metni yutmasın.
        let swallows = place.line && !rest.trim_start_matches([' ', '\t', '\r']).starts_with('\n');
        let start = if swallows { member.start } else { place.solid };

        let mut new = text.to_owned();
        if comma {
            new.remove(after);
        }
        new.replace_range(start..span.end, "");
        if !comma && index > 0 {
            new.remove(before - 1);
        }
        Ok(Some(new))
    }
}

/// TOML üzerinde metin düzenleme. Yapıyı `toml_edit` okur.
mod toml {
    use super::{Fields, Note, Problem, Result, NAME};
    use serde_json::{json, Value};
    use std::ops::Range;
    use toml_edit::{Document, Item, Key, Value as Scalar};

    fn parse(text: &str) -> Result<Document<&str>> {
        Document::parse(text).map_err(|_| Problem::Broken)
    }

    pub fn value(text: &str) -> Result<Value> {
        Ok(plain(parse(text)?.as_item()))
    }

    fn plain(item: &Item) -> Value {
        match item {
            Item::None => Value::Null,
            Item::Value(value) => scalar(value),
            Item::Table(table) => table
                .iter()
                .map(|(key, item)| (key.to_owned(), plain(item)))
                .collect::<serde_json::Map<_, _>>()
                .into(),
            Item::ArrayOfTables(tables) => tables
                .iter()
                .map(|table| plain(&Item::Table(table.clone())))
                .collect(),
        }
    }

    /// JSON'da karşılığı olmayan değerler türleriyle birlikte dizi içinde tutulur.
    fn scalar(value: &Scalar) -> Value {
        match value {
            Scalar::String(value) => json!(value.value()),
            Scalar::Integer(value) => json!(value.value()),
            Scalar::Boolean(value) => json!(value.value()),
            Scalar::Float(value) => json!(["float", value.value().to_bits()]),
            Scalar::Datetime(value) => json!(["datetime", value.value().to_string()]),
            Scalar::Array(items) => items.iter().map(scalar).collect(),
            Scalar::InlineTable(table) => table
                .iter()
                .map(|(key, value)| (key.to_owned(), scalar(value)))
                .collect::<serde_json::Map<_, _>>()
                .into(),
        }
    }

    fn newline(text: &str) -> &'static str {
        if text.contains("\r\n") {
            "\r\n"
        } else {
            "\n"
        }
    }

    /// TOML yazıları JSON ile aynı kaçışları kullanır.
    fn written(value: &Value) -> String {
        match value {
            Value::Array(items) => {
                let items: Vec<String> = items.iter().map(Value::to_string).collect();
                format!("[{}]", items.join(", "))
            }
            _ => value.to_string(),
        }
    }

    fn container<'a>(root: &'a Item, keys: &[&str]) -> Option<&'a Item> {
        keys.iter().try_fold(root, |at, key| at.get(key))
    }

    pub fn insert(text: &str, keys: &[&str], fields: &Fields) -> Result<(String, Note)> {
        let doc = parse(text)?;
        let note = Note {
            created: usize::from(container(doc.as_item(), keys).is_none()),
            ..Note::default()
        };
        let newline = newline(text);
        let lines: Vec<String> = fields
            .iter()
            .map(|(key, value)| format!("{key} = {}", written(value)))
            .collect();
        if let Some(Item::Value(Scalar::InlineTable(table))) = container(doc.as_item(), keys) {
            let start = table.span().ok_or(Problem::Broken)?.start + 1;
            let comma = if table.is_empty() { "" } else { "," };
            let entry = format!(" {NAME} = {{ {} }}{comma}", lines.join(", "));
            let new = format!("{}{entry}{}", &text[..start], &text[start..]);
            return Ok((new, note));
        }
        let block = format!(
            "[{}.{NAME}]{newline}{}",
            keys.join("."),
            lines.join(newline)
        );
        // Son satırı bitmemiş dosyanın yenisi de bitmemiş kalır; çıkarırken buradan anlaşılır.
        let new = if text.is_empty() {
            format!("{block}{newline}")
        } else if text.ends_with('\n') {
            format!("{text}{newline}{block}{newline}")
        } else {
            format!("{text}{newline}{newline}{block}")
        };
        Ok((new, note))
    }

    /// Kayıt başka bir programı gösteriyor: yalnız gereken alanları değişir.
    pub fn update(text: &str, keys: &[&str], fields: &Fields) -> Result<String> {
        let doc = parse(text)?;
        let entry = container(doc.as_item(), keys)
            .and_then(|servers| servers.get(NAME))
            .and_then(Item::as_table_like)
            .filter(|entry| !entry.contains_key("url"));
        let spans: Option<Vec<_>> = fields
            .iter()
            .map(|(key, value)| {
                let span = entry?.get(key)?.as_value()?.span()?;
                Some((span, written(value)))
            })
            .collect();
        let Some(mut spans) = spans else {
            return Ok(insert(&remove(text, keys)?, keys, fields)?.0);
        };
        spans.sort_by_key(|(span, _)| std::cmp::Reverse(span.start));
        let mut new = text.to_owned();
        for (span, value) in spans {
            new.replace_range(span, &value);
        }
        Ok(new)
    }

    /// Bir başlık ya da `anahtar = değer`; satırlarının tamamıyla.
    struct Statement {
        lines: Range<usize>,
        header: bool,
        path: Vec<String>,
    }

    /// Tırnakların dışında `wanted` ilk nerede geçiyor? `nested` ise ayraç içleri de atlanır.
    fn seek(text: &str, from: usize, nested: bool, wanted: u8) -> usize {
        let bytes = text.as_bytes();
        let mut at = from;
        let mut depth = 0;
        while let Some(&byte) = bytes.get(at) {
            if byte == wanted && depth == 0 {
                break;
            }
            match byte {
                b'"' | b'\'' => at = string_end(text, at),
                b'#' => at += text[at..].find('\n').unwrap_or(text.len() - at),
                _ => {
                    match byte {
                        b'[' | b'{' if nested => depth += 1,
                        b']' | b'}' if nested => depth -= 1,
                        _ => {}
                    }
                    at += 1;
                }
            }
        }
        at
    }

    fn string_end(text: &str, start: usize) -> usize {
        let bytes = text.as_bytes();
        let quote = bytes[start];
        let long = bytes[start..].starts_with(&[quote; 3]);
        let mut at = start + if long { 3 } else { 1 };
        while at < bytes.len() {
            if bytes[at] == b'\\' && quote == b'"' {
                at += 2;
            } else if bytes[at] != quote {
                at += 1;
            } else if !long {
                return at + 1;
            } else if bytes[at..].starts_with(&[quote; 3]) {
                // Kapanıştan hemen önce bir iki tırnak daha olabilir.
                let run = bytes[at..].iter().take_while(|byte| **byte == quote);
                return at + run.count().min(5);
            } else {
                at += 1;
            }
        }
        bytes.len()
    }

    fn statements(text: &str) -> Result<Vec<Statement>> {
        let bytes = text.as_bytes();
        let mut found = Vec::new();
        let mut section: Vec<String> = Vec::new();
        let mut start = 0;
        while start < text.len() {
            let at =
                start + text[start..].len() - text[start..].trim_start_matches([' ', '\t']).len();
            let header = bytes.get(at) == Some(&b'[');
            let stop = seek(text, at, !header, b'\n');
            let lines = start..(stop + 1).min(text.len());
            start = lines.end;
            if matches!(bytes.get(at), None | Some(b'#' | b'\r' | b'\n')) {
                continue;
            }
            let name = if header {
                let open = at + text[at..].len() - text[at..].trim_start_matches('[').len();
                &text[open..seek(text, open, false, b']')]
            } else {
                &text[at..seek(text, at, false, b'=')]
            };
            let name = Key::parse(name.trim()).map_err(|_| Problem::Broken)?;
            let name = name.iter().map(|key| key.get().to_owned());
            let path = if header {
                section = name.collect();
                section.clone()
            } else {
                section.iter().cloned().chain(name).collect()
            };
            found.push(Statement {
                lines,
                header,
                path,
            });
        }
        Ok(found)
    }

    pub fn remove(text: &str, keys: &[&str]) -> Result<String> {
        let ours = |statement: &Statement| {
            let mut wanted = keys.iter().copied().chain([NAME]);
            let mut path = statement.path.iter();
            wanted.all(|key| path.next().is_some_and(|found| found == key))
        };
        let all = statements(text)?;
        let mut new = text.to_owned();
        // Arka arkaya gelen satırlarımız, aralarındaki yorumlarla birlikte bir kerede çıkar.
        for run in all.chunk_by(|a, b| ours(a) == ours(b)).rev() {
            if !ours(&run[0]) {
                continue;
            }
            let mut start = run[0].lines.start;
            let end = run[run.len() - 1].lines.end;
            if run[0].header {
                let line = if text[..start].ends_with("\r\n") {
                    "\r\n"
                } else {
                    "\n"
                };
                let open = !text[..end].ends_with('\n');
                let before = &text[..start];
                if let Some(once) = before.strip_suffix(line) {
                    if open && once.ends_with(line) {
                        start = once.len() - line.len();
                    } else if !open && (once.is_empty() || once.ends_with('\n')) {
                        start = once.len();
                    }
                }
            }
            new.replace_range(start..end, "");
        }

        let doc = parse(&new)?;
        let span = match container(doc.as_item(), keys) {
            Some(Item::Value(Scalar::InlineTable(table))) => inline(&new, table)?,
            _ => None,
        };
        drop(doc);
        if let Some(span) = span {
            new.replace_range(span, "");
        }
        Ok(new)
    }

    /// `{ ... }` içindeki kaydımızın, virgülüyle birlikte yeri.
    fn inline(text: &str, table: &toml_edit::InlineTable) -> Result<Option<Range<usize>>> {
        let mut spans = Vec::new();
        for (key, value) in table.iter() {
            spans.push((value.span().ok_or(Problem::Broken)?, key == NAME));
        }
        spans.sort_by_key(|(span, _)| span.start);
        let Some(index) = spans.iter().position(|(_, ours)| *ours) else {
            return Ok(None);
        };
        let open = table.span().ok_or(Problem::Broken)?.start + 1;
        let end = spans[index].0.end;
        let comma = seek(text, end, false, b',');
        let start = match index {
            0 => open,
            _ if index + 1 < spans.len() => seek(text, spans[index - 1].0.end, false, b',') + 1,
            _ => spans[index - 1].0.end,
        };
        Ok(Some(if index + 1 < spans.len() {
            start..comma + 1
        } else {
            start..end
        }))
    }
}

/// Okuma, yedekleme ve yerine koyma.
mod files {
    use super::{other, Note, Problem, Result};
    use sha2::{Digest, Sha256};
    use std::{
        fs::{self, File, OpenOptions},
        io::{ErrorKind, Write},
        path::{Path, PathBuf},
        time::{SystemTime, UNIX_EPOCH},
    };

    /// Uygulama başına saklanan yedek sayısı.
    const KEPT: usize = 5;

    /// Dosyanın okunduğu andaki hâli.
    pub struct Old {
        /// Bağlantı izlendikten sonraki asıl yer.
        real: PathBuf,
        pub bytes: Vec<u8>,
        permissions: fs::Permissions,
    }

    pub fn read(file: &Path) -> Result<Option<Old>> {
        let real = match fs::canonicalize(file) {
            Ok(real) => real,
            // Hedefi olmayan bağlantı "dosya yok" sayılmaz; üstüne yazılırsa bağlantı kaybolur.
            Err(error) if error.kind() == ErrorKind::NotFound && !file.is_symlink() => {
                return Ok(None)
            }
            Err(error) => return Err(error.into()),
        };
        Ok(Some(Old {
            bytes: fs::read(&real)?,
            permissions: fs::metadata(&real)?.permissions(),
            real,
        }))
    }

    /// Yalnız kullanıcının okuyabildiği yeni dosya; ayarlarda gizli anahtarlar olabilir.
    fn create(path: &Path) -> std::io::Result<File> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        options.open(path)
    }

    fn unchanged(file: &Path, old: Option<&Old>) -> Result<()> {
        let same = match (old, read(file)?) {
            (None, None) => true,
            (Some(old), Some(now)) => old.real == now.real && old.bytes == now.bytes,
            _ => false,
        };
        if same {
            Ok(())
        } else {
            Err(Problem::Changed)
        }
    }

    /// Yeni metni aynı klasörde yazıp tek seferde yerine koyar.
    pub fn replace(file: &Path, old: Option<&Old>, bytes: &[u8]) -> Result<()> {
        if old.is_some_and(|old| old.permissions.readonly()) {
            return Err(Problem::Denied);
        }
        let real = old.map_or(file, |old| &old.real);
        let folder = real.parent().ok_or(Problem::Missing)?;
        let part = folder.join(format!(".mindfern-{}-{}", std::process::id(), stamp()));
        let mut written = create(&part)?;
        let done = (|| {
            written.write_all(bytes)?;
            if let Some(old) = old {
                written.set_permissions(old.permissions.clone())?;
            }
            written.sync_all()?;
            unchanged(file, old)?;
            Ok(fs::rename(&part, real)?)
        })();
        if done.is_err() {
            let _ = fs::remove_file(&part);
        }
        done
    }

    /// Bizim açtığımız, içinde başka bir şey kalmamış dosyayı siler.
    pub fn delete(file: &Path, old: &Old) -> Result<()> {
        unchanged(file, Some(old))?;
        Ok(fs::remove_file(&old.real)?)
    }

    fn stamp() -> u128 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |time| time.as_millis())
    }

    fn folder(backups: &Path) -> Result<()> {
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        Ok(builder.create(backups)?)
    }

    pub fn back_up(backups: &Path, id: &str, file: &Path, bytes: &[u8]) -> Result<PathBuf> {
        folder(backups)?;
        let kind = file.extension().and_then(|kind| kind.to_str());
        let kind = kind.unwrap_or("txt");
        let mut time = stamp();
        let (path, mut copy) = loop {
            let path = backups.join(format!("{id}-{time}.{kind}"));
            match create(&path) {
                Ok(copy) => break (path, copy),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => time += 1,
                Err(error) => return Err(error.into()),
            }
        };
        copy.write_all(bytes)?;
        copy.sync_all()?;

        let mut all: Vec<(u128, PathBuf)> = fs::read_dir(backups)?
            .filter_map(|entry| {
                let path = entry.ok()?.path();
                let time = path.file_stem()?.to_str()?.strip_prefix(id)?;
                Some((time.strip_prefix('-')?.parse().ok()?, path))
            })
            .collect();
        all.sort();
        for (_, path) in all.iter().rev().skip(KEPT) {
            let _ = fs::remove_file(path);
        }
        Ok(path)
    }

    /// Notlar dosyanın yoluna göre ayrılır; kullanıcı birden çok dosya seçebilir.
    fn note_path(backups: &Path, id: &str, file: &Path) -> PathBuf {
        let hash = Sha256::digest(file.as_os_str().as_encoded_bytes());
        let hash: String = hash[..6].iter().map(|byte| format!("{byte:02x}")).collect();
        backups.join(format!("{id}-not-{hash}"))
    }

    pub fn keep_note(backups: &Path, id: &str, file: &Path, note: &Note) -> Result<()> {
        folder(backups)?;
        let path = note_path(backups, id, file);
        let text = serde_json::to_vec(note).map_err(|error| other(&error.to_string()))?;
        Ok(fs::write(path, text)?)
    }

    /// Not yoksa hiçbir şeyi biz açmamışız sayılır.
    pub fn note(backups: &Path, id: &str, file: &Path) -> Note {
        fs::read(note_path(backups, id, file))
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default()
    }

    pub fn forget_note(backups: &Path, id: &str, file: &Path) {
        let _ = fs::remove_file(note_path(backups, id, file));
    }
}
