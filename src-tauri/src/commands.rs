//! Arayüzün çağırabildiği işler.

use crate::store::backup::{self, Attachment, Day, Restored, TextFile};
use crate::store::place;
use crate::store::spaces::{self, Spaces};
use crate::store::{
    ErrorKind, FileInfo, Hit, Mention, Narrow, Op, OpenTask, RecentNote, Result, SeenOp, Snapshot, Store, What,
    StoreError, Table,
};
use crate::{cloud, files, images};
use serde_json::{Map, Value};
use std::{
    fs::File,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError, RwLock},
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State};

pub struct Data {
    /// Uygulamanın asıl klasörü.
    pub base: PathBuf,
    /// Notların klasörü; kullanıcı başka yere taşıdıysa asıl klasörden ayrıdır.
    pub place: RwLock<PathBuf>,
    /// Açık alanın deposu. İkisi birden gerekince önce bu, sonra `spaces` kilitlenir.
    pub store: Mutex<Option<Store>>,
    /// Notlar ilk açılana kadar boştur.
    spaces: Mutex<Option<Spaces>>,
    /// Notları bu uygulamaya ayıran dosya kilidi.
    lock: Mutex<Option<File>>,
}

impl Data {
    pub fn new(base: PathBuf) -> Self {
        Self {
            place: RwLock::new(place::find(&base)),
            store: Mutex::new(None),
            spaces: Mutex::new(None),
            lock: Mutex::new(None),
            base,
        }
    }

    /// Bütün alanların durduğu klasör.
    pub fn root(&self) -> PathBuf {
        self.place
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub fn set_root(&self, dir: PathBuf) {
        *self.place.write().unwrap_or_else(PoisonError::into_inner) = dir;
    }

    /// Açık alanın klasörü.
    pub fn dir(&self) -> PathBuf {
        let root = self.root();
        self.held()
            .as_ref()
            .and_then(|spaces| spaces.dir(&root, &spaces.open).ok())
            .unwrap_or(root)
    }

    pub fn space_dirs(&self) -> Vec<PathBuf> {
        let root = self.root();
        self.held()
            .as_ref()
            .map(|spaces| spaces.dirs(&root))
            .unwrap_or_else(|| vec![root])
    }

    fn held(&self) -> MutexGuard<'_, Option<Spaces>> {
        self.spaces.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Alan listesiyle çalışır.
    pub fn spaces<T>(&self, work: impl FnOnce(&Path, &mut Spaces) -> Result<T>) -> Result<T> {
        let root = self.root();
        work(&root, self.held().as_mut().ok_or_else(closed)?)
    }

    /// Notları bu uygulamaya ayırır ve alan listesini okur.
    fn load(&self) -> Result<()> {
        let mut lock = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        if lock.is_none() {
            *lock = Some(spaces::lock(&self.base)?);
        }
        let root = self.root();
        place::check_present(&self.base, &root)?;
        let mut held = self.held();
        if held.is_none() {
            *held = Some(Spaces::load(&root)?);
        }
        Ok(())
    }

    /// Açık alanın bütün hâli, ortak ayarlarla birlikte.
    fn snapshot(&self, store: &Store) -> Result<Snapshot> {
        let mut snapshot = store.snapshot()?;
        self.spaces(|root, spaces| {
            spaces::share(root, &mut snapshot.settings)?;
            snapshot.space = spaces.open.clone();
            Ok(snapshot)
        })
    }
}

fn closed() -> StoreError {
    StoreError {
        kind: ErrorKind::Other,
        message: "depo açık değil".into(),
    }
}

/// Disk işini arayüzü bekletmeden, ayrı bir iş parçacığında yapar.
async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&PathBuf, &mut Option<Store>) -> Result<T> + Send + 'static,
) -> Result<T> {
    spawn_blocking(move || {
        let data: State<Data> = app.state();
        let mut store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
        work(&data.dir(), &mut store)
    })
    .await
    .map_err(|e| StoreError {
        kind: ErrorKind::Other,
        message: e.to_string(),
    })?
}

fn opened(store: &mut Option<Store>) -> Result<&mut Store> {
    store.as_mut().ok_or_else(closed)
}

#[tauri::command]
pub async fn store_open(app: AppHandle) -> Result<Snapshot> {
    let handle = app.clone();
    run(app, move |_, store| {
        let data = handle.state::<Data>();
        if let Some(store) = store {
            return data.snapshot(store);
        }
        data.load()?;
        let dir = data.dir();
        place::check_present(&data.root(), &dir)?;
        // Yalnız içi de okunabilen depo açık sayılır; yoksa kurtarma ekranı çalışmazdı.
        let fresh = Store::open(&dir)?;
        let snapshot = data.snapshot(&fresh)?;
        *store = Some(fresh);
        cloud::host::look(&handle);
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn store_start_fresh(app: AppHandle) -> Result<Snapshot> {
    let handle = app.clone();
    run(app, move |_, store| {
        if store.is_some() {
            return Err(StoreError::invalid("depo zaten açık"));
        }
        let data = handle.state::<Data>();
        let fresh = match data.load() {
            // Klasör yerinde değilse bozuk bir dosya da yoktur; asıl klasörde başlanır.
            Err(error) if error.kind == ErrorKind::Missing => {
                place::forget(&data.base)?;
                data.set_root(data.base.clone());
                data.load()?;
                Store::open(&data.dir())?
            }
            // Alanlara geçmeden önce bozulmuş notlar.
            Err(error) if error.kind == ErrorKind::Corrupt => {
                drop(Store::start_fresh(&data.root())?);
                data.load()?;
                Store::open(&data.dir())?
            }
            Err(error) => return Err(error),
            Ok(()) => Store::start_fresh(&data.dir())?,
        };
        let snapshot = data.snapshot(&fresh)?;
        *store = Some(fresh);
        cloud::host::look(&handle);
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn store_apply(app: AppHandle, space: String, ops: Vec<SeenOp>) -> Result<()> {
    let handle = app.clone();
    run(app, move |_, store| {
        let store = opened(store)?;
        handle.state::<Data>().spaces(|root, spaces| {
            // Geçiş sırasında geciken bir yazı öbür alana karışmasın.
            if spaces.open != space {
                return Err(closed());
            }
            store.apply_seen(&ops)?;
            spaces::keep_shared(root, ops.iter().map(|seen| &seen.op))
        })
    })
    .await
}

#[tauri::command]
pub async fn space_list(app: AppHandle) -> Result<Spaces> {
    change_spaces(app, |_, _, _| Ok(())).await
}

/// Listeyi değiştirir ve yeni hâlini verir. Bu sırada nota yazılmaz.
async fn change_spaces(
    app: AppHandle,
    work: impl FnOnce(&Path, &mut Spaces, &mut Option<Store>) -> Result<()> + Send + 'static,
) -> Result<Spaces> {
    let handle = app.clone();
    run(app, move |_, store| {
        let done = handle.state::<Data>().spaces(|root, spaces| {
            work(root, spaces, store)?;
            Ok(spaces.clone())
        });
        // Alan açılmış, silinmiş ya da geri getirilmiş olabilir.
        cloud::host::look(&handle);
        done
    })
    .await
}

/// Alanı hazır sayfalarıyla açar; yarıda kalırsa alan hiç görünmez.
#[tauri::command]
pub async fn space_add(
    app: AppHandle,
    id: String,
    name: String,
    icon: Value,
    ops: Vec<Op>,
) -> Result<Spaces> {
    change_spaces(app, move |root, spaces, _| {
        spaces.add_filled(root, &id, &name, icon, &ops)
    })
    .await
}

#[tauri::command]
pub async fn space_change(
    app: AppHandle,
    id: String,
    name: Option<String>,
    icon: Option<Value>,
) -> Result<Spaces> {
    change_spaces(app, move |root, spaces, _| {
        spaces.change(root, &id, name.as_deref(), icon)
    })
    .await
}

/// Öbür alana geçer. O alan açılamazsa şimdiki açık kalır.
#[tauri::command]
pub async fn space_open(app: AppHandle, id: String) -> Result<Spaces> {
    let handle = app.clone();
    change_spaces(app, move |root, spaces, store| {
        let dir = spaces.dir(root, &id)?;
        place::check_present(root, &dir)?;
        let fresh = Store::open(&dir)?;
        fresh.snapshot()?;
        spaces.open(root, &id)?;
        *store = Some(fresh);
        // Kapanan alanın asistanı, eklentileri ve yazıya çevirmesi öbür alanda sürmez.
        handle.state::<crate::assistant::Assistant>().stop_asked();
        handle.state::<crate::plugs::Plugs>().finish();
        handle.state::<crate::speech::Speech>().stop();
        Ok(())
    })
    .await
}

/// Kapalı bir alanın hatırlatmalar için gereken hâli.
#[derive(serde::Serialize)]
pub struct Look {
    #[serde(flatten)]
    snapshot: Snapshot,
    tasks: Vec<OpenTask>,
}

/// Kapalı alanı açmadan okur.
#[tauri::command]
pub async fn space_look(app: AppHandle, id: String) -> Result<Look> {
    let handle = app.clone();
    run(app, move |_, _| {
        handle.state::<Data>().spaces(|root, spaces| {
            let store = Store::reader(&spaces.dir(root, &id)?)?;
            let mut snapshot = store.snapshot()?;
            spaces::share(root, &mut snapshot.settings)?;
            snapshot.space = id;
            Ok(Look {
                snapshot,
                tasks: store.open_tasks()?,
            })
        })
    })
    .await
}

/// Bildirimden verilen yanıtı kapalı alana yazar.
#[tauri::command]
pub async fn space_apply(app: AppHandle, id: String, ops: Vec<Op>) -> Result<()> {
    change_spaces(app, move |root, spaces, _| {
        if spaces.open == id {
            return Err(StoreError::invalid("bu alan açık"));
        }
        let dir = spaces.dir(root, &id)?;
        place::check_present(root, &dir)?;
        Store::open(&dir)?.apply(&ops)
    })
    .await
    .map(|_| ())
}

#[tauri::command]
pub async fn space_delete(app: AppHandle, id: String) -> Result<Spaces> {
    let handle = app.clone();
    change_spaces(app, move |root, spaces, _| {
        let dir = spaces.dir(root, &id)?;
        spaces.delete(root, &id)?;
        crate::meaning::forget(&handle.state::<Data>(), root, &dir)
    })
    .await
}

#[tauri::command]
pub async fn space_restore(app: AppHandle, id: String) -> Result<Spaces> {
    change_spaces(app, move |root, spaces, _| spaces.restore(root, &id)).await
}

/// Silinmiş alanı Çöp Sepeti'ne taşır. Ad verilmezse süresi dolanların hepsini.
#[tauri::command]
pub async fn space_erase(app: AppHandle, id: Option<String>) -> Result<Spaces> {
    change_spaces(app, move |root, spaces, _| {
        let gone = id.map_or_else(|| spaces.expired(crate::store::now()), |id| vec![id]);
        gone.iter()
            .try_for_each(|id| spaces.erase(root, id, &crate::place::discard))
    })
    .await
}

/// İçerik, web'den en son alınan hâlinin numarası ve numarayı veren defter; yazarken `base` ve `born` olarak geri verilir.
#[tauri::command]
pub async fn page_seen(app: AppHandle, id: String) -> Result<(Option<Value>, i64, String)> {
    run(app, move |_, store| opened(store)?.content_seen(&id)).await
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

#[tauri::command]
pub async fn chat_list(app: AppHandle) -> Result<Vec<Map<String, Value>>> {
    run(app, |_, store| opened(store)?.chats()).await
}

#[tauri::command]
pub async fn page_search(
    app: AppHandle,
    query: String,
    narrow: Option<Narrow>,
) -> Result<Vec<Hit>> {
    run(app, move |_, store| {
        opened(store)?.search_in(&query, narrow.as_ref())
    })
    .await
}

#[tauri::command]
pub async fn page_held(app: AppHandle) -> Result<Vec<What>> {
    run(app, |_, store| opened(store)?.held()).await
}

#[tauri::command]
pub async fn page_links(app: AppHandle, id: String) -> Result<Vec<String>> {
    run(app, move |_, store| opened(store)?.links_to(&id)).await
}

#[tauri::command]
pub async fn page_mentions(app: AppHandle, id: String) -> Result<Vec<Mention>> {
    run(app, move |_, store| opened(store)?.mentions_of(&id)).await
}

#[tauri::command]
pub async fn page_graph(app: AppHandle) -> Result<Vec<(String, String)>> {
    run(app, move |_, store| opened(store)?.graph()).await
}

#[tauri::command]
pub async fn open_tasks(app: AppHandle) -> Result<Vec<OpenTask>> {
    run(app, move |_, store| opened(store)?.open_tasks()).await
}

#[tauri::command]
pub async fn recent_notes(app: AppHandle) -> Result<Vec<RecentNote>> {
    run(app, move |_, store| opened(store)?.recent_notes()).await
}

/// Aramadaki önizleme için sayfanın ilk satırları.
#[tauri::command]
pub async fn page_start(app: AppHandle, id: String) -> Result<Vec<String>> {
    run(app, move |_, store| opened(store)?.page_start(&id)).await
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
        files::copy_to_open(&cache.join("opened").join(&id), &name, &source)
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

/// Bağlı uygulamanın verdiği yoldaki dosyayı okur.
#[tauri::command]
pub async fn path_read(app: AppHandle, path: PathBuf) -> Result<tauri::ipc::Response> {
    // Denemelerde asıl ev klasörü okunmaz.
    let trial = std::env::var_os("MINDFERN_HOME").filter(|_| cfg!(debug_assertions));
    let home = match trial {
        Some(home) => PathBuf::from(home),
        None => app.path().home_dir().map_err(|e| StoreError {
            kind: ErrorKind::Other,
            message: e.to_string(),
        })?,
    };
    let bytes = spawn_blocking(move || files::read_shared(&home, &path))
        .await
        .map_err(|e| StoreError {
            kind: ErrorKind::Other,
            message: e.to_string(),
        })??;
    Ok(tauri::ipc::Response::new(bytes))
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

/// Hiçbir yerde kalmamış dosyaları temizler; açılışta bir kez çağrılır.
#[tauri::command]
pub async fn store_clean(app: AppHandle) -> Result<()> {
    // Önce ayrı bir bağlantıyla bakılır; iş yoksa depo hiç kilitlenmez.
    let (loose, sound) = read(app.clone(), |store| {
        Ok((store.needs_clean()?, store.search_is_sound()?))
    })
    .await?;
    if !sound {
        eprintln!("Arama dizini bozulmuş, yeniden kuruluyor");
        run(app.clone(), |_, store| opened(store)?.rebuild_search()).await?;
    }
    if loose {
        run(app, |_, store| opened(store)?.clean()).await?;
    }
    Ok(())
}

/// Depoyu yalnız okuyan işler; bu sırada yazmak beklemez.
async fn read<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Store) -> Result<T> + Send + 'static,
) -> Result<T> {
    let dir = app.state::<Data>().dir();
    spawn_blocking(move || work(&Store::reader(&dir)?))
        .await
        .map_err(|e| StoreError {
            kind: ErrorKind::Other,
            message: e.to_string(),
        })?
}

/// Bugünün yedeği yoksa alır.
#[tauri::command]
pub async fn backup_today(app: AppHandle) -> Result<bool> {
    read(app, |store| store.back_up_today()).await
}

#[tauri::command]
pub async fn backup_days(app: AppHandle) -> Result<Vec<Day>> {
    let dir = app.state::<Data>().dir();
    run(app, move |_, _| backup::days(&dir)).await
}

const UPLOADED: &str = "gelen-yedek";

/// Seçilen yedek dosyası parça parça gelir; büyük dosya belleğe bütün olarak alınmaz.
#[tauri::command]
pub async fn backup_upload(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(StoreError::invalid("yedek verisi yok"));
    };
    let bytes = bytes.clone();
    let first = request.headers().get("x-first").is_some();
    run(app, move |dir, _| {
        use std::io::Write;
        let mut file = std::fs::File::options()
            .create(true)
            .write(true)
            .append(!first)
            .truncate(first)
            .open(dir.join(UPLOADED))?;
        file.write_all(&bytes)?;
        Ok(())
    })
    .await
}

/// Bir günün yedeğini, gün verilmezse az önce gelen dosyayı geri yükler.
#[tauri::command]
pub async fn backup_restore(app: AppHandle, day: Option<String>) -> Result<Restored> {
    let handle = app.clone();
    run(app, move |dir, store| {
        let store = opened(store)?;
        cloud::host::look(&handle);
        match day {
            Some(day) => store.restore_day(&day),
            None => {
                let path = dir.join(UPLOADED);
                let done = store.restore(&path);
                let _ = std::fs::remove_file(path);
                done
            }
        }
    })
    .await
}

/// Metni İndirilenler'e kaydeder ve yerini döndürür.
#[tauri::command]
pub async fn export_text(app: AppHandle, name: String, text: String) -> Result<PathBuf> {
    let dir = downloads(&app)?;
    run(app, move |_, _| {
        files::save_to(&dir, &name, text.as_bytes())
    })
    .await
}

/// Metinleri ve ekleri tek zip'te verir. `all` ise geri yüklenebilir veriyi de ekler.
#[tauri::command]
pub async fn export_zip(
    app: AppHandle,
    name: String,
    texts: Vec<TextFile>,
    attachments: Vec<Attachment>,
    all: bool,
) -> Result<PathBuf> {
    let dir = downloads(&app)?;
    read(app, move |store| {
        let path = files::save_to(&dir, &name, &[])?;
        let written = if all {
            store.export_all(&path, &texts, &attachments)
        } else {
            store.export_some(&path, &texts, &attachments)
        };
        // İçindeki ekler zip açılınca işareti ondan alır.
        let written = written.and_then(|()| files::mark_outside(&path));
        if let Err(error) = written {
            let _ = std::fs::remove_file(&path);
            return Err(error);
        }
        Ok(path)
    })
    .await
}

/// Gövdede gelen hazır sayfayı yazdırır. Başlıkta ad verilirse yazdırma penceresi açılmadan
/// İndirilenler'e PDF olarak kaydedilir ve yeri döner.
#[tauri::command]
pub async fn paper_print(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<PathBuf>> {
    let tauri::ipc::InvokeBody::Raw(html) = request.body() else {
        return Err(StoreError::invalid("sayfa verisi yok"));
    };
    let html = html.clone();
    let name = request
        .headers()
        .get("x-name")
        .and_then(|value| value.to_str().ok())
        .map(percent_decode);
    let dir = downloads(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(name) = name else {
            crate::print::run(&app, html, None)?;
            return Ok(None);
        };
        // Yarım kalan PDF İndirilenler'de görünmesin diye önce geçici yere yazılır.
        let temp = tempfile_path(&app)?;
        let made = crate::print::run(&app, html, Some(temp.clone()))
            .and_then(|_| Ok(std::fs::read(&temp)?))
            .and_then(|bytes| files::save_to(&dir, &name, &bytes));
        let _ = std::fs::remove_file(&temp);
        made.map(Some)
    })
    .await
    .map_err(|error| StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    })?
}

fn tempfile_path(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_cache_dir().map_err(|error| StoreError {
        kind: ErrorKind::Other,
        message: error.to_string(),
    })?;
    std::fs::create_dir_all(&dir)?;
    let moment = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|time| time.as_nanos())
        .unwrap_or_default();
    Ok(dir.join(format!("{moment}.pdf")))
}
