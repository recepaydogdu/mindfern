//! "Bağlı uygulamalar" ayarının komutları: Mindfern'i öbür uygulamaların ayar dosyalarına ekler.

use crate::commands::Data;
use crate::connect::{self, Problem, State};
use std::path::PathBuf;
use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, Problem>;

struct Places {
    home: PathBuf,
    applications: PathBuf,
    /// Değiştirilen ayar dosyalarının eski hâlleri.
    backups: PathBuf,
    program: String,
    /// Deneme klasöründe hiçbir uygulama açılmaz.
    trial: bool,
}

fn other(error: impl std::fmt::Display) -> Problem {
    Problem::Other {
        message: error.to_string(),
    }
}

#[cfg(not(windows))]
fn applications() -> PathBuf {
    PathBuf::from("/Applications")
}
#[cfg(windows)]
fn applications() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default()).join("Programs")
}

async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Places) -> Result<T> + Send + 'static,
) -> Result<T> {
    spawn_blocking(move || {
        let trial = std::env::var_os("MINDFERN_HOME").filter(|_| cfg!(debug_assertions));
        let (home, applications) = match &trial {
            Some(home) => (
                PathBuf::from(home),
                PathBuf::from(home).join("Applications"),
            ),
            None => (app.path().home_dir().map_err(other)?, applications()),
        };
        work(&Places {
            home,
            applications,
            backups: app.state::<Data>().base.join("connections"),
            program: crate::mcp::program().map_err(|error| other(error.message))?,
            trial: trial.is_some(),
        })
    })
    .await
    .map_err(other)?
}

#[tauri::command]
pub async fn connect_list(app: AppHandle) -> Result<Vec<State>> {
    run(app, |at| {
        Ok(connect::list(&at.home, &at.applications, &at.program))
    })
    .await
}

#[tauri::command]
pub async fn connect_add(app: AppHandle, id: String) -> Result<()> {
    run(app, move |at| {
        if id == connect::CLAUDE {
            return install(at);
        }
        connect::add(&at.home, &at.applications, &id, &at.program, &at.backups).map(|_| ())
    })
    .await
}

/// Claude'un masaüstü uygulaması paketi açar ve kurmak için kullanıcıya sorar.
fn install(at: &Places) -> Result<()> {
    std::fs::create_dir_all(&at.backups)?;
    let file = at.backups.join("Mindfern.mcpb");
    std::fs::write(&file, connect::extension(&at.program))?;
    if at.trial {
        return Ok(());
    }
    open(&file)
}

#[cfg(not(windows))]
fn open(file: &std::path::Path) -> Result<()> {
    let opened = std::process::Command::new("/usr/bin/open")
        .args(["-a", "Claude"])
        .arg(file)
        .status()?;
    opened.success().then_some(()).ok_or(Problem::Missing)
}
/// Paketi, o türü üstlenmiş uygulama (Claude) açar; üstlenen yoksa Windows bulunamadığını söyler.
#[cfg(windows)]
fn open(file: &std::path::Path) -> Result<()> {
    tauri_plugin_opener::open_path(file, None::<&str>).map_err(|_| Problem::Missing)
}

#[tauri::command]
pub async fn connect_remove(app: AppHandle, id: String) -> Result<()> {
    run(app, move |at| connect::remove(&at.home, &id, &at.backups)).await
}

/// Kullanıcının seçtiği ayar dosyasına ekler ve dosyanın adını verir. Vazgeçilirse boş döner.
#[tauri::command]
pub async fn connect_file(app: AppHandle, action: String) -> Result<Option<String>> {
    let Some(file) = crate::place::ask(&app, action, false)
        .await
        .map_err(|error| other(error.message))?
    else {
        return Ok(None);
    };
    run(app, move |at| {
        connect::add_to(file.as_ref(), &at.program, &at.backups)?;
        let path = std::path::Path::new(&file);
        Ok(path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned()))
    })
    .await
}

#[tauri::command]
pub async fn connect_snippet(app: AppHandle) -> Result<String> {
    run(app, |at| Ok(connect::snippet(&at.program))).await
}
