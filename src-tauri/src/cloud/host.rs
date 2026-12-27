//! Motorun uygulamaya bağlandığı yer ve arayüzün çağırdığı işler.

use super::account::Cloud;
use super::engine::{Engine, Home, Named, Preview, Said, Shut, Status};
use super::pass::News;
use super::wire::Http;
use crate::commands::Data;
use crate::store::{place, records, ErrorKind, Result, Store, StoreError, Table};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::sync::PoisonError;
use tauri::{async_runtime::spawn_blocking, AppHandle, Emitter, Manager};

pub struct Host(AppHandle);
pub type Sync = Engine<Host>;

fn gone() -> StoreError {
    StoreError {
        kind: ErrorKind::Missing,
        message: "alan artık yok".into(),
    }
}

impl Home for Host {
    type Wire = Http;

    fn spaces(&self) -> Vec<Named> {
        self.0
            .state::<Data>()
            .spaces(|_, spaces| {
                Ok(spaces
                    .list
                    .iter()
                    .map(|space| Named {
                        id: space.id.clone(),
                        name: space.name.clone(),
                        icon: space.icon.clone(),
                    })
                    .collect())
            })
            .unwrap_or_default()
    }
    fn is_open(&self, id: &str) -> bool {
        self.0
            .state::<Data>()
            .spaces(|_, spaces| Ok(spaces.open == id))
            .unwrap_or(false)
    }
    fn with(
        &self,
        id: &str,
        shut: &mut Shut,
        work: &mut dyn FnMut(&mut Store) -> Result<()>,
    ) -> Result<()> {
        let data = self.0.state::<Data>();
        // Alan değişirken ve notlar taşınırken de tutulan kilit; açık olmayan alana yazarken de bu alınır.
        let mut store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
        let (open, root, dir) = data.spaces(|root, spaces| {
            if !spaces.list.iter().any(|space| space.id == id) {
                return Err(gone());
            }
            Ok((spaces.open == id, root.to_owned(), spaces.dir(root, id)?))
        })?;
        if open {
            *shut = None;
            return work(store.as_mut().ok_or_else(gone)?);
        }
        if shut.as_ref().is_none_or(|(old, _)| *old != dir) {
            place::check_present(&root, &dir)?;
            *shut = Some((dir.clone(), Store::open(&dir)?));
        }
        work(&mut shut.as_mut().ok_or_else(gone)?.1)
    }
    fn reader(&self, id: &str) -> Result<Store> {
        let dir = self
            .0
            .state::<Data>()
            .spaces(|root, spaces| spaces.dir(root, id))?;
        Store::reader(&dir)
    }
    fn session(&self) -> (u64, bool) {
        self.0.state::<Cloud>().session()
    }
    fn wire(&self) -> Option<(String, Http)> {
        self.0.state::<Cloud>().wire()
    }
    fn signed_out(&self) {
        self.0.state::<Cloud>().check();
    }
    fn tell(&self, all: &[Status]) {
        let _ = self.0.emit("cloud-spaces", all);
    }
    fn news(&self, space: &str, news: &News) {
        if self.is_open(space) {
            let _ = self
                .0
                .emit("cloud-news", json!({ "space": space, "news": news }));
        }
    }
    fn arrived(&self, space: &str, files: &[String]) {
        if self.is_open(space) {
            let _ = self
                .0
                .emit("cloud-files", json!({ "space": space, "files": files }));
        }
    }
}

/// Motoru kurar ve kendi iş parçacığında başlatır. Notlar açılana kadar uyur.
pub fn start(app: &AppHandle) {
    let tab = format!("mac-{:x}", rand());
    app.manage(Sync::new(Host(app.clone()), tab));
    let app = app.clone();
    std::thread::spawn(move || app.state::<Sync>().work());
}
/// Her başlayışta başka bir ad; veritabanı kopyalanmış iki Mac birbirini görsün.
fn rand() -> u128 {
    use std::hash::{BuildHasher, Hasher, RandomState};
    let half = || u128::from(RandomState::new().build_hasher().finish());
    half() << 64 | half()
}
/// Alanlar değişmiş olabilir.
pub fn look(app: &AppHandle) {
    if let Some(sync) = app.try_state::<Sync>() {
        sync.look();
    }
}

// ---- Arayüzün çağırdığı işler ----

async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Sync) -> Said<T> + Send + 'static,
) -> Said<T> {
    spawn_blocking(move || work(&app.state::<Sync>()))
        .await
        .unwrap_or(Err("other"))
}

#[tauri::command]
pub fn cloud_spaces(app: AppHandle) -> Vec<Status> {
    app.state::<Sync>().status()
}
#[tauri::command]
pub async fn cloud_preview(app: AppHandle, space: String) -> Said<Preview> {
    run(app, move |sync| sync.preview(&space)).await
}
#[tauri::command]
pub async fn cloud_bind(app: AppHandle, space: String, name: String) -> Said<()> {
    run(app, move |sync| sync.bind(&space, &name)).await
}
#[tauri::command]
pub async fn cloud_unbind(
    app: AppHandle,
    space: String,
    erase: bool,
) -> Said<Option<&'static str>> {
    run(app, move |sync| sync.unbind(&space, erase)).await
}
#[tauri::command]
pub async fn cloud_answer(app: AppHandle, space: String, erase: bool) -> Said<()> {
    run(app, move |sync| sync.answer(&space, erase)).await
}
#[tauri::command]
pub fn cloud_retry(app: AppHandle, space: String) {
    app.state::<Sync>().retry(&space);
}

/// Web'den gelenlerden sonra ekrana konacak kayıtlar. İstenip de burada olmayan silinmiştir.
#[derive(Serialize)]
pub struct Fresh {
    pages: Vec<Map<String, Value>>,
    settings: Map<String, Value>,
    /// İstenen sayfaların bütün kenar notları.
    comments: Vec<Map<String, Value>>,
}
#[tauri::command]
pub async fn cloud_fresh(
    app: AppHandle,
    space: String,
    pages: Vec<String>,
    settings: Vec<String>,
    comments: Vec<String>,
) -> Result<Fresh> {
    let ended = |error: tauri::Error| StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    };
    spawn_blocking(move || {
        let data = app.state::<Data>();
        let store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
        data.spaces(|_, spaces| {
            if spaces.open == space {
                Ok(())
            } else {
                Err(gone())
            }
        })?;
        let store = store.as_ref().ok_or_else(gone)?;
        fresh(store, &pages, &settings, &comments)
    })
    .await
    .map_err(ended)?
}

pub fn fresh(
    store: &Store,
    pages: &[String],
    settings: &[String],
    comments: &[String],
) -> Result<Fresh> {
    let db = store.connection();
    let mut found = Fresh {
        pages: vec![],
        settings: Map::new(),
        comments: vec![],
    };
    for id in pages {
        found
            .pages
            .extend(records(db, Table::Pages, Some(("id", id)))?);
    }
    for id in settings {
        for mut one in records(db, Table::Settings, Some(("id", id)))? {
            let value = one.remove("value").unwrap_or_default();
            found.settings.insert(id.clone(), value);
        }
    }
    for id in comments {
        found
            .comments
            .extend(store.page_records(Table::Comments, id)?);
    }
    Ok(found)
}
