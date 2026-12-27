//! Bu bilgisayarda çalışan sunucu: komutu ara süreçle başlatır ve borulardan konuşur.

use super::{hold, reply, wait, Result, Server, Trouble, CHANGED, MOST_BYTES};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

pub const TEND: &str = "--tend-plug";
pub use system::tend;
use system::{find, folders};

#[cfg(unix)]
mod system {
    use super::{Result, Trouble};
    use std::{
        io::{Read, Write},
        os::unix::process::CommandExt,
        path::{Path, PathBuf},
        process::{Command, Stdio},
        sync::{
            atomic::{AtomicBool, Ordering::SeqCst},
            Arc,
        },
        time::{Duration, Instant},
    };

    pub const ENVIRONMENT: &[&str] = &["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"];
    pub fn home() -> PathBuf {
        PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| "/".into()))
    }
    /// Komut ve başlattıkları birlikte kapatılabilsin.
    pub fn apart(command: &mut Command) {
        command.process_group(0);
    }
    pub fn end_all(child: &mut std::process::Child) {
        signal_group(child.id(), libc::SIGKILL);
    }

    /// Uygulama Finder'dan açılınca kabuğun yolu bilinmez; komutlar bilinen yerlerde aranır.
    pub fn folders(home: &Path) -> Vec<PathBuf> {
        let mut all: Vec<PathBuf> = ["/opt/homebrew/bin", "/usr/local/bin"]
            .map(PathBuf::from)
            .into();
        all.extend(
            [
                ".local/bin",
                ".cargo/bin",
                ".bun/bin",
                ".deno/bin",
                ".volta/bin",
            ]
            .map(|one| home.join(one)),
        );
        // nvm ile kurulmuş en yeni Node.
        let number = |path: &PathBuf| -> Vec<u32> {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            name.trim_start_matches('v')
                .split('.')
                .map(|part| part.parse().unwrap_or(0))
                .collect()
        };
        let nodes = std::fs::read_dir(home.join(".nvm/versions/node"))
            .into_iter()
            .flatten()
            .flatten();
        all.extend(
            nodes
                .map(|one| one.path())
                .max_by_key(number)
                .map(|path| path.join("bin")),
        );
        all.extend(["/usr/bin", "/bin", "/usr/sbin", "/sbin"].map(PathBuf::from));
        all
    }

    fn runs(path: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|about| about.is_file() && about.permissions().mode() & 0o111 != 0)
    }

    pub fn find(command: &str, home: &Path) -> Result<PathBuf> {
        let missing = || Trouble::new("missing", command);
        let path = match command.strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None if command.starts_with('/') => PathBuf::from(command),
            None if command.is_empty() || command.contains('/') => return Err(missing()),
            None => {
                return folders(home)
                    .iter()
                    .map(|dir| dir.join(command))
                    .find(|path| runs(path))
                    .ok_or_else(missing)
            }
        };
        runs(&path).then_some(path).ok_or_else(missing)
    }

    fn signal_group(group: u32, signal: libc::c_int) {
        // SAFETY: yalnız kendi başlattığımız sürecin grubuna gönderilir.
        unsafe {
            libc::killpg(group as libc::pid_t, signal);
        }
    }

    /// Aynı Mindfern dosyasının ara süreç hâli. Komutu başlatır, yazılanları ona aktarır; giriş
    /// kapanınca ya da Mindfern ölünce komutu ve onun başlattıklarını kapatır.
    pub fn tend() {
        let mut words = std::env::args_os().skip(2);
        let Some(path) = words.next() else { return };
        let Ok(mut child) = Command::new(path).args(words).stdin(Stdio::piped()).spawn() else {
            std::process::exit(127);
        };
        let parent = std::os::unix::process::parent_id();
        // SAFETY: gruba gönderilen kapanma isteği bu süreci kapatmasın; komut çoktan başladı.
        let own = unsafe {
            libc::signal(libc::SIGTERM, libc::SIG_IGN);
            libc::getpgrp() as u32 == std::process::id()
        };
        let ended = Arc::new(AtomicBool::new(false));
        if let Some(mut into) = child.stdin.take() {
            let ended = ended.clone();
            std::thread::spawn(move || {
                let mut from = std::io::stdin().lock();
                let mut part = [0; 16 * 1024];
                while let Ok(count @ 1..) = from.read(&mut part) {
                    if into.write_all(&part[..count]).is_err() {
                        break;
                    }
                }
                drop(into);
                ended.store(true, SeqCst);
            });
        }
        let mut leaving: Option<Instant> = None;
        let mut asked = false;
        while matches!(child.try_wait(), Ok(None)) {
            if leaving.is_none()
                && (ended.load(SeqCst) || std::os::unix::process::parent_id() != parent)
            {
                leaving = Some(Instant::now());
            }
            match leaving.map(|since| since.elapsed()) {
                Some(past) if past > Duration::from_secs(3) => break,
                Some(past) if past > Duration::from_secs(2) && !asked && own => {
                    asked = true;
                    signal_group(std::process::id(), libc::SIGTERM);
                }
                _ => {}
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
        if own {
            signal_group(std::process::id(), libc::SIGKILL);
        }
    }
}

#[cfg(windows)]
mod system {
    use super::{Result, Trouble};
    use std::{
        io::{Read, Write},
        path::{Path, PathBuf},
        process::{Child, Command, Stdio},
        sync::{
            atomic::{AtomicBool, Ordering::SeqCst},
            Arc,
        },
        time::{Duration, Instant},
    };

    /// Bunlar olmadan Node, Python ve Windows'un kendi parçaları çalışmaz.
    pub const ENVIRONMENT: &[&str] = &[
        "SystemRoot",
        "SystemDrive",
        "windir",
        "ComSpec",
        "PATHEXT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "HOMEDRIVE",
        "HOMEPATH",
        "USERNAME",
        "APPDATA",
        "LOCALAPPDATA",
        "ProgramData",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "PROCESSOR_ARCHITECTURE",
        "NUMBER_OF_PROCESSORS",
        "OS",
        "LANG",
    ];
    pub fn home() -> PathBuf {
        std::env::var_os("USERPROFILE").map_or_else(|| PathBuf::from("C:\\"), PathBuf::from)
    }
    /// Grubu ara süreç kendi kurar.
    pub fn apart(command: &mut Command) {
        crate::win::quiet(command);
    }
    /// Ara süreç kapanınca grubundaki herkes de kapanır.
    pub fn end_all(child: &mut Child) {
        let _ = child.kill();
    }

    /// Windows'ta kullanıcının yolu uygulamalara da gelir; sonuna bilinen birkaç yer eklenir.
    pub fn folders(home: &Path) -> Vec<PathBuf> {
        let own = std::env::var_os("PATH").unwrap_or_default();
        // Göreli bir yer, o an bulunulan klasördeki bir dosyayı çalıştırabilirdi.
        let mut all: Vec<PathBuf> = std::env::split_paths(&own)
            .filter(|dir| dir.is_absolute())
            .collect();
        let known = [
            ("ProgramFiles", "nodejs"),
            ("APPDATA", "npm"),
            ("LOCALAPPDATA", "Volta\\bin"),
            ("LOCALAPPDATA", "Microsoft\\WinGet\\Links"),
        ];
        all.extend(
            known
                .iter()
                .filter_map(|(base, rest)| Some(PathBuf::from(std::env::var_os(base)?).join(rest))),
        );
        all.extend(
            [
                ".local\\bin",
                ".cargo\\bin",
                ".bun\\bin",
                ".deno\\bin",
                "scoop\\shims",
            ]
            .map(|one| home.join(one)),
        );
        all
    }

    /// Yazıldığı gibi ya da uzantısı eklenince bulunan program. `npx` aslında `npx.cmd`dir.
    fn program(path: PathBuf) -> Option<PathBuf> {
        const KINDS: [&str; 4] = ["exe", "com", "cmd", "bat"];
        let runs = path.extension().is_some_and(|end| {
            let end = end.to_string_lossy().to_lowercase();
            KINDS.contains(&end.as_str())
        });
        if runs && path.is_file() {
            return Some(path);
        }
        KINDS.iter().find_map(|kind| {
            let mut name = path.clone().into_os_string();
            name.push(format!(".{kind}"));
            let path = PathBuf::from(name);
            path.is_file().then_some(path)
        })
    }

    pub fn find(command: &str, home: &Path) -> Result<PathBuf> {
        let missing = || Trouble::new("missing", command);
        let path = match command.strip_prefix("~/").or(command.strip_prefix("~\\")) {
            Some(rest) => home.join(rest),
            None if Path::new(command).is_absolute() => PathBuf::from(command),
            None if command.is_empty() || command.contains(['/', '\\', ':']) => {
                return Err(missing())
            }
            None => {
                return folders(home)
                    .into_iter()
                    .find_map(|dir| program(dir.join(command)))
                    .ok_or_else(missing)
            }
        };
        program(path).ok_or_else(missing)
    }

    /// Aynı Mindfern dosyasının ara süreç hâli. Komutu başlatır, yazılanları ona aktarır; giriş
    /// kapanınca (Mindfern kapanınca ya da ölünce) komutu ve onun başlattıklarını kapatır.
    pub fn tend() {
        let mut words = std::env::args_os().skip(2);
        let Some(path) = words.next() else { return };
        if !crate::win::die_together() {
            std::process::exit(126);
        }
        let mut command = Command::new(path);
        let started = crate::win::quiet(&mut command)
            .args(words)
            .stdin(Stdio::piped())
            .spawn();
        let Ok(mut child) = started else {
            std::process::exit(127);
        };
        let ended = Arc::new(AtomicBool::new(false));
        if let Some(mut into) = child.stdin.take() {
            let ended = ended.clone();
            std::thread::spawn(move || {
                let mut from = std::io::stdin().lock();
                let mut part = [0; 16 * 1024];
                while let Ok(count @ 1..) = from.read(&mut part) {
                    if into.write_all(&part[..count]).is_err() {
                        break;
                    }
                }
                drop(into);
                ended.store(true, SeqCst);
            });
        }
        let mut leaving: Option<Instant> = None;
        while matches!(child.try_wait(), Ok(None)) {
            if leaving.is_none() && ended.load(SeqCst) {
                leaving = Some(Instant::now());
            }
            if leaving.is_some_and(|since| since.elapsed() > Duration::from_secs(3)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        // Çıkınca grup da kapanır; komutun arkada bıraktıkları yaşamaz.
        std::process::exit(0);
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn commands_are_found_by_their_windows_names() {
            let dir = tempfile::tempdir().unwrap();
            for name in ["npx", "npx.cmd", "araç.exe", "not.txt"] {
                std::fs::write(dir.path().join(name), "").unwrap();
            }
            let find =
                |name: &str| super::find(&dir.path().join(name).to_string_lossy(), dir.path());
            // Uzantısız `npx` bir kabuk betiğidir, Windows onu çalıştıramaz.
            assert!(find("npx").unwrap().ends_with("npx.cmd"));
            assert!(find("araç").unwrap().ends_with("araç.exe"));
            assert!(find("not.txt").is_err() && find("yok").is_err());
            assert!(super::find("cmd", dir.path()).unwrap().is_absolute());
            for bad in ["", "a/b", "..\\cmd", "C:cmd"] {
                assert!(super::find(bad, dir.path()).is_err(), "{bad}");
            }
        }
    }
}

/// Komutla konuşulan borular.
pub struct Pipe {
    child: Option<Child>,
    shared: Arc<Shared>,
}
#[derive(Default)]
struct Shared {
    /// Boşalınca komutun girişi kapanır.
    out: Mutex<Option<SyncSender<String>>>,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    ended: AtomicBool,
    /// Sınırı aşan ileti geldi.
    big: AtomicBool,
    changed: AtomicBool,
    /// Komutun hata çıkışının sonu.
    said: Mutex<Vec<u8>>,
}

impl Shared {
    /// Sıra doluysa komut okumuyordur; beklenmez.
    fn say(&self, message: &Value) -> bool {
        hold(&self.out)
            .as_ref()
            .is_some_and(|out| out.try_send(format!("{message}\n")).is_ok())
    }

    fn listen(&self, from: impl Read) {
        let mut from = BufReader::new(from);
        let mut line = Vec::new();
        loop {
            line.clear();
            let read = from
                .by_ref()
                .take(MOST_BYTES + 1)
                .read_until(b'\n', &mut line);
            if !matches!(read, Ok(1..)) {
                break;
            }
            if line.len() as u64 > MOST_BYTES {
                self.big.store(true, SeqCst);
                break;
            }
            // Çıkışa günlük yazan sunucuların o satırları atlanır.
            let Ok(message) = serde_json::from_slice::<Value>(&line) else {
                continue;
            };
            if message["method"].is_string() {
                if message["method"] == json!(CHANGED) {
                    self.changed.store(true, SeqCst);
                }
                if let Some(answer) = reply(&message) {
                    self.say(&answer);
                }
            } else if let Some(send) = message["id"]
                .as_u64()
                .and_then(|id| hold(&self.waiting).remove(&id))
            {
                let _ = send.send(message);
            }
        }
        self.ended.store(true, SeqCst);
        hold(&self.out).take();
        hold(&self.waiting).clear();
    }
}

impl Pipe {
    pub fn start(program: &Path, server: &Server, env: &BTreeMap<String, String>) -> Result<Self> {
        let home = system::home();
        let path = find(&server.command, &home)?;
        let mut dirs = folders(&home);
        dirs.extend(path.parent().map(Path::to_owned));
        let mut command = Command::new(program);
        command.arg(TEND).arg(path).args(&server.args);
        // Komuta yalnız çalışması için gerekenler ve kullanıcının yazdıkları verilir.
        command
            .env_clear()
            .env("PATH", std::env::join_paths(dirs).unwrap_or_default());
        for name in system::ENVIRONMENT {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command.envs(env).current_dir(&home);
        system::apart(&mut command);
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command
            .spawn()
            .map_err(|error| Trouble::new("start", error))?;
        let (send, lines) = mpsc::sync_channel::<String>(256);
        let shared = Arc::new(Shared {
            out: Mutex::new(Some(send)),
            ..Shared::default()
        });
        if let Some(mut into) = child.stdin.take() {
            std::thread::spawn(move || {
                for line in lines {
                    if into.write_all(line.as_bytes()).is_err() {
                        break;
                    }
                }
            });
        }
        if let Some(from) = child.stdout.take() {
            let shared = shared.clone();
            std::thread::spawn(move || shared.listen(from));
        }
        if let Some(mut errors) = child.stderr.take() {
            let shared = shared.clone();
            std::thread::spawn(move || {
                let mut part = [0; 1024];
                while let Ok(count @ 1..) = errors.read(&mut part) {
                    let mut said = hold(&shared.said);
                    said.extend(&part[..count]);
                    let extra = said.len().saturating_sub(2048);
                    said.drain(..extra);
                }
            });
        }
        Ok(Self {
            child: Some(child),
            shared,
        })
    }

    pub fn alive(&self) -> bool {
        !self.shared.ended.load(SeqCst)
    }
    /// Araç listesinin değiştiği söylendiyse bir kez `true` döner.
    pub fn changed(&self) -> bool {
        self.shared.changed.swap(false, SeqCst)
    }
    pub fn tell(&self, message: &Value) {
        self.shared.say(message);
    }

    pub fn ask(
        &self,
        id: u64,
        message: &Value,
        patience: Duration,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let (send, answer) = mpsc::channel();
        hold(&self.shared.waiting).insert(id, send);
        let sent = self.alive() && self.shared.say(message);
        let result = if sent {
            wait(&answer, patience, stop)
        } else {
            Err(Trouble::bare(if self.alive() { "busy" } else { "gone" }))
        };
        hold(&self.shared.waiting).remove(&id);
        result.map_err(|error| match error.kind {
            "gone" if self.shared.big.load(SeqCst) => Trouble::bare("big"),
            "gone" => {
                // Son sözleri başka bir iş parçacığı okuyor; yetişmesi için kısa bir pay.
                std::thread::sleep(Duration::from_millis(50));
                let said = String::from_utf8_lossy(&hold(&self.shared.said)).trim().to_owned();
                let last: Vec<char> = said.chars().rev().take(300).collect();
                Trouble::new("gone", last.into_iter().rev().collect::<String>())
            }
            _ => {
                if message["method"] != json!("initialize") {
                    self.tell(&json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": id, "reason": error.kind } }));
                }
                error
            }
        })
    }
}

impl Drop for Pipe {
    fn drop(&mut self) {
        hold(&self.shared.out).take();
        let Some(mut child) = self.child.take() else {
            return;
        };
        // Ara süreç kendi kapanır; takılırsa bütün grup kapatılır.
        std::thread::spawn(move || {
            let since = Instant::now();
            while matches!(child.try_wait(), Ok(None)) {
                if since.elapsed() > Duration::from_secs(5) {
                    system::end_all(&mut child);
                    let _ = child.wait();
                    return;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
        });
    }
}
