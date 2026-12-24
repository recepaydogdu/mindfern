//! Arayüzün çağırabildiği işler.

use crate::store::{ErrorKind, FileInfo, Op, Result, Snapshot, Store, StoreError, Table};
use crate::{files, images};
use serde_json::{Map, Value};
use std::{
    path::PathBuf,
    sync::{Mutex, PoisonError},
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

pub struct Data {
    pub dir: PathBuf,
    pub store: Mutex<Option<Store>>,
}

/// Disk işini arayüzü bekletmeden, ayrı bir iş parçacığında yapar.
async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&PathBuf, &mut Option<Store>) -> Result<T> + Send + 'static,
) -> Result<T> {
    spawn_blocking(move || {
        let data: State<Data> = app.state();
        let mut store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
        work(&data.dir, &mut store)
    })
    .await
    .map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })?
}

fn opened(store: &mut Option<Store>) -> Result<&mut Store> {
    store.as_mut().ok_or(StoreError {
        kind: ErrorKind::Other,
        message: "depo açık değil".into(),
    })
}

#[tauri::command]
pub async fn store_open(app: AppHandle) -> Result<Snapshot> {
    run(app, |dir, store| {
        if let Some(store) = store {
            return store.snapshot();
        }
        // Yalnız içi de okunabilen depo açık sayılır; yoksa kurtarma ekranı çalışmazdı.
        let fresh = Store::open(dir)?;
        let snapshot = fresh.snapshot()?;
        *store = Some(fresh);
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn store_start_fresh(app: AppHandle) -> Result<Snapshot> {
    run(app, |dir, store| {
        if store.is_some() {
            return Err(StoreError::invalid("depo zaten açık"));
        }
        *store = Some(Store::start_fresh(dir)?);
        opened(store)?.snapshot()
    })
    .await
}

#[tauri::command]
pub async fn store_apply(app: AppHandle, ops: Vec<Op>) -> Result<()> {
    run(app, move |_, store| opened(store)?.apply(&ops)).await
}

#[tauri::command]
pub async fn page_content(app: AppHandle, id: String) -> Result<Option<Value>> {
    run(app, move |_, store| opened(store)?.content(&id)).await
}

#[tauri::command]
pub async fn page_records(
    app: AppHandle,
    table: Table,
    page: String,
) -> Result<Vec<Map<String, Value>>> {
    run(app, move |_, store| {
        opened(store)?.page_records(table, &page)
    })
    .await
}

/// Gövdede gelen resmi saklar.
#[tauri::command]
pub async fn image_add(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<FileInfo> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(StoreError::invalid("resim verisi yok"));
    };
    let bytes = bytes.clone();
    run(app, move |_, store| save_image(store, "", &bytes)).await
}

/// Adresteki resmi bir kez indirir ve saklar; sayfa açılırken internete çıkılmaz.
#[tauri::command]
pub async fn image_fetch(app: AppHandle, url: String) -> Result<FileInfo> {
    let (name, bytes) = spawn_blocking(move || images::fetch(&url))
        .await
        .map_err(|e| StoreError {
            kind: ErrorKind::Other,
            message: e.to_string(),
        })??;
    run(app, move |_, store| save_image(store, &name, &bytes)).await
}

fn save_image(store: &mut Option<Store>, name: &str, bytes: &[u8]) -> Result<FileInfo> {
    let mime = images::mime(bytes).ok_or_else(|| StoreError::invalid("dosya bir resim değil"))?;
    opened(store)?.add_file(name, mime, bytes)
}

/// Gövdede gelen dosyayı saklar. Adı, Türkçe harfler bozulmasın diye kodlanmış başlıkta gelir.
#[tauri::command]
pub async fn file_add(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<FileInfo> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(StoreError::invalid("dosya verisi yok"));
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-name")
        .and_then(|value| value.to_str().ok())
        .map(percent_decode)
        .unwrap_or_default();
    run(app, move |_, store| {
        opened(store)?.add_file(&name, files::mime(&name, &bytes), &bytes)
    })
    .await
}

fn percent_decode(text: &str) -> String {
    let mut bytes = Vec::new();
    let mut rest = text.as_bytes();
    while let Some((&first, after)) = rest.split_first() {
        let code = (first == b'%' && after.len() >= 2)
            .then(|| std::str::from_utf8(&after[..2]).ok())
            .flatten()
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        bytes.push(code.unwrap_or(first));
        rest = if code.is_some() { &after[2..] } else { after };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn stored_path(store: &mut Option<Store>, id: &str) -> Result<PathBuf> {
    opened(store)?.file_path(id)
}

#[tauri::command]
pub async fn file_exists(app: AppHandle, id: String) -> Result<bool> {
    run(app, move |_, store| Ok(stored_path(store, &id)?.is_file())).await
}

/// Saklanan dosyanın salt okunur bir kopyasını kendi uygulamasında açar.
#[tauri::command]
pub async fn file_open(app: AppHandle, id: String, name: String) -> Result<()> {
    let name = files::safe_name(&name);
    if !files::can_open(&name) {
        return Err(StoreError::invalid("bu tür dosya buradan açılmaz"));
    }
    let cache = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("mindfern"));
    let copy = run(app, move |_, store| {
        let source = stored_path(store, &id)?;
        let dir = cache.join("opened").join(&id);
        let copy = dir.join(&name);
        if !copy.is_file() {
            std::fs::create_dir_all(&dir)?;
            std::fs::write(&copy, std::fs::read(source)?)?;
            let mut access = std::fs::metadata(&copy)?.permissions();
            access.set_readonly(true);
            std::fs::set_permissions(&copy, access)?;
        }
        Ok(copy)
    })
    .await?;
    tauri_plugin_opener::open_path(copy, None::<&str>).map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })
}

fn downloads(app: &AppHandle) -> Result<PathBuf> {
    // Denemelerde asıl İndirilenler klasörüne dokunulmaz.
    if let Some(dir) = std::env::var_os("MINDFERN_DATA").filter(|_| cfg!(debug_assertions)) {
        return Ok(PathBuf::from(dir).join("downloads"));
    }
    app.path().download_dir().map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })
}

/// Dosyayı İndirilenler'e kopyalar ve yerini döndürür.
#[tauri::command]
pub async fn file_save(app: AppHandle, id: String, name: String) -> Result<PathBuf> {
    let dir = downloads(&app)?;
    run(app, move |_, store| {
        files::copy_to(&dir, &name, &stored_path(store, &id)?)
    })
    .await
}

#[tauri::command]
pub async fn file_reveal(app: AppHandle, path: PathBuf) -> Result<()> {
    if path.parent() != Some(downloads(&app)?.as_path()) {
        return Err(StoreError::invalid("yalnız kaydedilen dosya gösterilir"));
    }
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })
}

/// Yer imi kartı için siteyi okur. Yanıtın ilk satırı adres ve tür, kalanı sayfanın kendisidir.
#[tauri::command]
pub async fn site_read(url: String) -> Result<tauri::ipc::Response> {
    let (address, kind, bytes) = spawn_blocking(move || files::read_site(&url))
        .await
        .map_err(|e| StoreError {
            kind: ErrorKind::Other,
            message: e.to_string(),
        })??;
    let mut answer = serde_json::json!({ "address": address, "kind": kind })
        .to_string()
        .into_bytes();
    answer.push(b'\n');
    answer.extend(bytes);
    Ok(tauri::ipc::Response::new(answer))
}

/// YouTube oynatıcısını taşıyan ara sayfanın adresi.
#[tauri::command]
pub fn player_address() -> Result<String> {
    crate::player::address().map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })
}
