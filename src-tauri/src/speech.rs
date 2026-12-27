//! Sesi bu bilgisayarda yazıya çevirme: modeli indirme, sesi parçalara bölme ve okuma.

use crate::commands::Data;
use crate::fetch::Remote;
use crate::place::{other, run};
use crate::store::{Result, StoreError};
use serde::Serialize;
use std::{
    fs::{self, File},
    io::Write,
    ops::Range,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Mutex, PoisonError,
    },
};
use tauri::{AppHandle, Emitter, Manager};
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperState,
};

/// Whisper large-v3-turbo, 5 bit. MIT lisanslı. Adres tek bir sürüme sabitlidir; özeti tutmazsa kullanılmaz.
const MODEL: Remote = Remote {
    address: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin",
    name: "ggml-large-v3-turbo-q5_0.bin",
    size: 574_041_195,
    digest: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
};

/// Sesin saniyedeki örnek sayısı.
pub const RATE: usize = 16_000;

#[derive(Default)]
pub struct Speech {
    loading: Mutex<()>,
    stop_loading: AtomicBool,
    writing: Mutex<()>,
    stop_writing: AtomicBool,
}

impl Speech {
    /// Süren yazıya çevirmeyi bırakır.
    pub fn stop(&self) {
        self.stop_writing.store(true, SeqCst);
    }

    /// Uygulama kapanmadan süren işi durdurur; model bellekteyken çıkmak çökmeye yol açar.
    pub fn finish(&self) {
        self.stop_loading.store(true, SeqCst);
        self.stop_writing.store(true, SeqCst);
        drop(self.writing.lock().unwrap_or_else(PoisonError::into_inner));
    }
}

#[derive(Serialize)]
pub struct Model {
    ready: bool,
    loading: bool,
    size: u64,
}

pub fn folder(data: &Data) -> PathBuf {
    data.base.join("models")
}

#[tauri::command]
pub async fn speech_model(app: AppHandle) -> Result<Model> {
    run(app, |app, data| {
        Ok(Model {
            ready: MODEL.is_ready(&folder(data)),
            loading: app.state::<Speech>().loading.try_lock().is_err(),
            size: MODEL.size,
        })
    })
    .await
}

/// Modeli indirir; yarım kalan indirme kaldığı yerden sürer. Durdurulduysa `false` döner.
#[tauri::command]
pub async fn speech_load(app: AppHandle) -> Result<bool> {
    run(app, |app, data| {
        let speech = app.state::<Speech>();
        let Ok(_busy) = speech.loading.try_lock() else {
            return Err(StoreError::invalid("model zaten iniyor"));
        };
        speech.stop_loading.store(false, SeqCst);
        let mut shown = 101;
        MODEL.load(&folder(data), &speech.stop_loading, &mut |done| {
            let percent = done * 100 / MODEL.size;
            if percent != shown {
                shown = percent;
                let _ = app.emit_to("main", "speech-load", percent);
            }
        })
    })
    .await
}

#[tauri::command]
pub fn speech_load_stop(speech: tauri::State<Speech>) {
    speech.stop_loading.store(true, SeqCst);
}

#[tauri::command]
pub async fn speech_remove(app: AppHandle) -> Result<()> {
    run(app, |app, data| {
        let speech = app.state::<Speech>();
        let (Ok(_loading), Ok(_writing)) = (speech.loading.try_lock(), speech.writing.try_lock())
        else {
            return Err(StoreError::invalid("model kullanılıyor"));
        };
        MODEL.remove(&folder(data))
    })
    .await
}

/// Yazıya çevrilen bir parça ve sesin kaçıncı saniyesinde başladığı.
#[derive(Clone, Debug, Serialize)]
pub struct Part {
    pub at: f32,
    pub text: String,
}

#[derive(Clone, Serialize)]
struct Heard {
    percent: usize,
    part: Option<Part>,
}

/// Gövdedeki sesi yazıya çevirir; ses 16 kHz, tek kanallı ve 16 bittir. Parçalar bittikçe
/// `speech-part` ile bildirilir. `x-language` boşsa dil sesten anlaşılır.
/// Durdurulduysa o ana kadar çevrilenler döner.
#[tauri::command]
pub async fn speech_write(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<Vec<Part>> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(StoreError::invalid("ses verisi yok"));
    };
    let sound: Vec<f32> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32768.0)
        .collect();
    let language = request
        .headers()
        .get("x-language")
        .and_then(|value| value.to_str().ok())
        .filter(|code| whisper_rs::get_lang_id(code).is_some())
        .map(str::to_owned);
    run(app, move |app, data| {
        let speech = app.state::<Speech>();
        let Ok(_busy) = speech.writing.try_lock() else {
            return Err(StoreError::invalid("başka bir ses yazılıyor"));
        };
        speech.stop_writing.store(false, SeqCst);
        if !MODEL.is_ready(&folder(data)) {
            return Err(StoreError::invalid("model yok"));
        }
        let model = folder(data).join(MODEL.name);
        listen(
            &model,
            &sound,
            language.as_deref(),
            &speech.stop_writing,
            &mut |percent, part| {
                let part = part.cloned();
                let _ = app.emit_to("main", "speech-part", Heard { percent, part });
            },
        )
    })
    .await
}

#[tauri::command]
pub fn speech_stop(speech: tauri::State<Speech>) {
    speech.stop();
}

const FRAME: usize = RATE / 50;
/// Bundan kısa susmalar konuşmanın içinden sayılır.
const PAUSE: usize = 15;
/// Bu kadar susulursa yeni parça başlar.
const LONG_PAUSE: usize = 150;
/// Parçanın başında ve sonunda bırakılan pay.
const MARGIN: usize = 30;
const SHORTEST: usize = 18 * 50;
const LONGEST: usize = 28 * 50;

/// Sesi, sessiz yerlerinden 18-30 saniyelik parçalara böler. Konuşma olmayan yerler atlanır.
pub fn pieces(sound: &[f32]) -> Vec<Range<usize>> {
    let loud: Vec<f32> = sound
        .chunks(FRAME)
        .map(|frame| (frame.iter().map(|v| v * v).sum::<f32>() / frame.len() as f32).sqrt())
        .collect();
    let mut sorted = loud.clone();
    sorted.sort_by(f32::total_cmp);
    let at = |share: usize| {
        sorted
            .get(sorted.len() * share / 100)
            .copied()
            .unwrap_or(0.0)
    };
    // Konuşma inişli çıkışlıdır; hep aynı düzeyde duran ses gürültüdür.
    if at(95) < at(10) * 1.7 {
        return Vec::new();
    }
    // Eşik bilerek düşüktür: biraz sessizlik okumak, kısık söylenen sözü atlamaktan iyidir.
    let line = (at(10) * 1.8).min(at(95) * 0.06).max(0.0015);
    let mut spoken: Vec<Range<usize>> = Vec::new();
    for (i, _) in loud.iter().enumerate().filter(|(_, v)| **v > line) {
        match spoken.last_mut() {
            Some(last) if i - last.end <= PAUSE => last.end = i + 1,
            _ => spoken.push(i..i + 1),
        }
    }
    // Tıkırtı gibi çok kısa sesler konuşma değildir.
    spoken.retain(|part| part.len() >= 4);
    let mut found: Vec<Range<usize>> = Vec::new();
    for part in spoken {
        match found.last_mut() {
            Some(last)
                if part.start - last.end < LONG_PAUSE
                    && last.len() < SHORTEST
                    && part.end - last.start <= LONGEST =>
            {
                last.end = part.end;
            }
            _ => found.push(part),
        }
        // Hiç susulmayan uzun konuşma en sessiz anından kesilir.
        while found.last().is_some_and(|last| last.len() > LONGEST) {
            let last = found.pop().expect("az önce bakıldı");
            let cut = (last.start + SHORTEST..last.start + LONGEST)
                .min_by(|a, b| loud[*a].total_cmp(&loud[*b]))
                .expect("aralık boş değil");
            found.push(last.start..cut);
            found.push(cut..last.end);
        }
    }
    let mut end = 0;
    found
        .iter()
        .enumerate()
        .map(|(i, part)| {
            let next = found.get(i + 1).map_or(loud.len(), |next| next.start);
            let from = part.start.saturating_sub(MARGIN).max(end);
            end = (part.end + MARGIN).min(next);
            from * FRAME..(end * FRAME).min(sound.len())
        })
        .collect()
}

/// Model, sessizlik ya da gürültü duyunca eğitimindeki altyazılardan kalma bu sözleri uydurur.
const MADE_UP: &[&str] = &[
    "altyazı m.k.",
    "altyazı m.k",
    "izlediğiniz için teşekkür ederim.",
    "izlediğiniz için teşekkürler.",
    "abone olmayı unutmayın.",
    "thank you for watching.",
    "thanks for watching!",
    "you",
    ".",
    "...",
];

/// Ses düzeyi düşükse yükseltir; çok yükseltilen sessizlik gürültüye döneceği için sınırı vardır.
fn even(sound: &[f32]) -> Vec<f32> {
    let peak = sound.iter().fold(0.0_f32, |most, v| most.max(v.abs()));
    let gain = (0.7 / peak.max(0.001)).clamp(1.0, 12.0);
    let mut out: Vec<f32> = sound.iter().map(|v| v * gain).collect();
    // Bir saniyeden kısa sesi model okumaz.
    out.resize(out.len().max(RATE * 11 / 10), 0.0);
    out
}

fn threads() -> usize {
    std::thread::available_parallelism().map_or(4, |count| count.get().clamp(2, 8) / 2 + 1)
}

fn language_of(state: &mut WhisperState, sound: &[f32]) -> Option<&'static str> {
    state.pcm_to_mel(sound, threads()).ok()?;
    let (id, _) = state.lang_detect(0, threads()).ok()?;
    whisper_rs::get_lang_str(id)
}

unsafe extern "C" fn stopped(flag: *mut std::ffi::c_void) -> bool {
    // SAFETY: `listen` buraya kendi `stop` işaretini verir.
    unsafe { &*flag.cast::<AtomicBool>() }.load(SeqCst)
}

pub fn listen(
    model: &Path,
    sound: &[f32],
    language: Option<&str>,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(usize, Option<&Part>),
) -> Result<Vec<Part>> {
    whisper_rs::install_logging_hooks();
    let cuts = pieces(sound);
    let Some(longest) = cuts.iter().max_by_key(|cut| cut.len()) else {
        return Ok(Vec::new());
    };
    progress(0, None);
    let context = WhisperContext::new_with_params(model, WhisperContextParameters::default())
        .map_err(other)?;
    let mut state = context.create_state().map_err(other)?;
    // Dil bir kez, en uzun parçadan anlaşılır; kısa parçalarda yanılmasın.
    let language = language.or_else(|| language_of(&mut state, &even(&sound[longest.clone()])));
    let mut parts = Vec::new();
    for (i, cut) in cuts.iter().enumerate() {
        if stop.load(SeqCst) {
            break;
        }
        let mut params = FullParams::new(SamplingStrategy::BeamSearch {
            beam_size: 5,
            patience: -1.0,
        });
        params.set_n_threads(threads() as i32);
        params.set_language(language);
        params.set_no_context(true);
        params.set_suppress_nst(true);
        // Durdurma, parçanın bitmesini beklemez. `stop` bu çağrıdan uzun yaşar.
        unsafe {
            params.set_abort_callback(Some(stopped));
            params.set_abort_callback_user_data(std::ptr::from_ref(stop).cast_mut().cast());
        }
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_special(false);
        params.set_print_timestamps(false);
        let done = state.full(params, &even(&sound[cut.clone()]));
        if stop.load(SeqCst) {
            break;
        }
        done.map_err(other)?;
        let text = state
            .as_iter()
            .filter_map(|segment| segment.to_str_lossy().ok().map(|text| text.into_owned()))
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let percent = (i + 1) * 100 / cuts.len();
        if text.is_empty() || MADE_UP.contains(&text.to_lowercase().as_str()) {
            progress(percent, None);
            continue;
        }
        let part = Part {
            at: cut.start as f32 / RATE as f32,
            text,
        };
        progress(percent, Some(&part));
        parts.push(part);
    }
    Ok(parts)
}

/// Kaydın kurtarma kopyası. Kayıt sürerken birkaç saniyede bir buraya eklenir;
/// uygulama kapanırsa kayıt buradan geri gelir.
fn rescue(data: &Data) -> (PathBuf, PathBuf) {
    let dir = data.dir();
    (dir.join("recording.part"), dir.join("recording.json"))
}

static RESCUE: Mutex<()> = Mutex::new(());

/// Gövdedeki ses parçasını ekler. `x-about` verilirse yeni bir kayıt başlar.
#[tauri::command]
pub async fn voice_keep(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(StoreError::invalid("ses verisi yok"));
    };
    let bytes = bytes.clone();
    let about = request
        .headers()
        .get("x-about")
        .map(|value| value.as_bytes().to_vec());
    run(app, move |_, data| {
        let _one = RESCUE.lock().unwrap_or_else(PoisonError::into_inner);
        let (part, note) = rescue(data);
        if let Some(about) = &about {
            fs::write(&part, [])?;
            fs::write(note, about)?;
        }
        let mut file = File::options().append(true).open(part)?;
        file.write_all(&bytes)?;
        file.sync_data()?;
        Ok(())
    })
    .await
}

/// Yarım kalmış kaydın bilgisi; `x-about` ile verilen yazının aynısı.
#[tauri::command]
pub async fn voice_left(app: AppHandle) -> Result<Option<String>> {
    run(app, |_, data| {
        let _one = RESCUE.lock().unwrap_or_else(PoisonError::into_inner);
        let (part, note) = rescue(data);
        let some = fs::metadata(part).is_ok_and(|file| file.len() > 0);
        Ok(some.then(|| fs::read_to_string(note).ok()).flatten())
    })
    .await
}

#[tauri::command]
pub async fn voice_take(app: AppHandle) -> Result<tauri::ipc::Response> {
    run(app, |_, data| {
        let _one = RESCUE.lock().unwrap_or_else(PoisonError::into_inner);
        Ok(tauri::ipc::Response::new(fs::read(rescue(data).0)?))
    })
    .await
}

/// Kayıt sayfaya yerleşti; kurtarma kopyası kalkar.
#[tauri::command]
pub async fn voice_drop(app: AppHandle) -> Result<()> {
    run(app, |_, data| {
        let _one = RESCUE.lock().unwrap_or_else(PoisonError::into_inner);
        let (part, note) = rescue(data);
        for path in [note, part] {
            match fs::remove_file(path) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into())
                }
                _ => {}
            }
        }
        Ok(())
    })
    .await
}

/// Mikrofon izninin verildiği yeri Sistem Ayarları'nda açar.
#[tauri::command]
pub fn voice_settings() -> Result<()> {
    #[cfg(target_os = "macos")]
    tauri_plugin_opener::open_url(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
        None::<&str>,
    )
    .map_err(other)?;
    #[cfg(windows)]
    tauri_plugin_opener::open_url("ms-settings:privacy-microphone", None::<&str>).map_err(other)?;
    Ok(())
}
