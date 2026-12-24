//! Arayüzün çağırabildiği işler.

use crate::store::{ErrorKind, Op, Result, Snapshot, Store, StoreError, Table};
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
