//! Klasör aynasının arayüze açılan komutları.

use crate::place::{discard, other, run};
use crate::store::{
    mirror::{self, Entry},
    Result, StoreError,
};
use serde_json::Value;
use std::{path::PathBuf, sync::PoisonError};
use tauri::{ipc::Response, AppHandle};

#[tauri::command]
pub async fn mirror_load(app: AppHandle) -> Result<Option<Value>> {
    run(app, |_, data| mirror::load(&data.dir())).await
}

/// Boş verilirse eşitleme kaydı silinir; klasördeki dosyalar kalır.
#[tauri::command]
pub async fn mirror_save(app: AppHandle, state: Option<Value>) -> Result<()> {
    run(app, move |_, data| {
        mirror::save(&data.dir(), state.as_ref())
    })
    .await
}

/// Seçilen klasörün içinde kullanılacak yer. Uygun değilse boş döner.
#[tauri::command]
pub async fn mirror_target(app: AppHandle, chosen: PathBuf) -> Result<Option<PathBuf>> {
    run(app, move |_, data| {
        if !mirror::fits(&data.root(), &chosen) {
            return Ok(None);
        }
        let target = mirror::target(&chosen)?;
        // İki alan aynı klasöre yazarsa birbirinin dosyalarını siler.
        let (all, here) = (data.space_dirs(), data.dir());
        let taken = all.iter().filter(|dir| **dir != here).any(|dir| {
            mirror::load(dir)
                .ok()
                .flatten()
                .and_then(|state| state["folder"].as_str().map(PathBuf::from))
                .is_some_and(|other| target.starts_with(&other) || other.starts_with(&target))
        });
        Ok((!taken).then_some(target))
    })
    .await
}

#[tauri::command]
pub async fn mirror_list(app: AppHandle, folder: PathBuf) -> Result<Vec<Entry>> {
    run(app, move |_, _| mirror::list(&folder)).await
}

#[tauri::command]
pub async fn mirror_read(app: AppHandle, folder: PathBuf, path: String) -> Result<String> {
    run(app, move |_, _| mirror::read_text(&folder, &path)).await
}

#[tauri::command]
pub async fn mirror_file(app: AppHandle, folder: PathBuf, path: String) -> Result<Response> {
    run(app, move |_, _| {
        mirror::read(&folder, &path, mirror::LARGEST_FILE).map(Response::new)
    })
    .await
}

#[tauri::command]
pub async fn mirror_write(
    app: AppHandle,
    folder: PathBuf,
    path: String,
    text: String,
) -> Result<Entry> {
    run(app, move |_, _| mirror::write(&folder, &path, &text)).await
}

#[tauri::command]
pub async fn mirror_attach(
    app: AppHandle,
    folder: PathBuf,
    path: String,
    id: String,
) -> Result<()> {
    run(app, move |_, data| {
        let from = {
            let store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
            store
                .as_ref()
                .ok_or_else(|| other("depo açık değil"))?
                .file_path(&id)?
        };
        if !from.is_file() {
            return Err(StoreError::invalid("ek bulunamadı"));
        }
        mirror::attach(&folder, &path, &from)
    })
    .await
}

#[tauri::command]
pub async fn mirror_remove(app: AppHandle, folder: PathBuf, path: String) -> Result<bool> {
    run(app, move |_, _| mirror::remove(&folder, &path, &discard)).await
}

#[tauri::command]
pub async fn mirror_reveal(app: AppHandle, folder: PathBuf) -> Result<()> {
    run(app, move |_, _| {
        tauri_plugin_opener::open_path(folder, None::<&str>).map_err(other)
    })
    .await
}
