//! Sistem bildirimleri. Hatırlatmalar macOS'e önceden kurulur; uygulama kapalıyken de gelirler.

use serde::{Deserialize, Serialize};
use std::sync::{Mutex, PoisonError};
use tauri::{async_runtime::spawn_blocking, AppHandle, Emitter, Manager};

/// Kurulacak bildirim. Kimliği `sayfa|zaman|özet` biçimindedir; içeriği değişince kimliği de değişir.
#[derive(Clone, Deserialize)]
pub struct Notice {
    id: String,
    /// Yerel saatle `2026-12-25T14:30`; yoksa hemen gösterilir.
    at: Option<String>,
    title: String,
    body: String,
    /// Üstünde hangi düğmeler var: `task`, `event` ya da düğmesiz.
    kind: String,
}

/// Bildirimdeki düğmelerin adları; dil arayüzden gelir.
#[derive(Clone, Deserialize)]
pub struct Labels {
    done: String,
    later: String,
}

/// Kullanıcının bildirime verdiği yanıt. Sayfası olmayan bildirimde `page` boştur.
#[derive(Clone, Serialize)]
pub struct Answer {
    page: String,
    action: String,
}

/// Arayüz henüz açılmamışken gelen yanıtlar burada bekler.
#[derive(Default)]
pub struct Answers(Mutex<Vec<Answer>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
pub enum Allowed {
    Granted,
    Denied,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Undecided,
    /// Uygulama paketinden çalışmıyorsa (geliştirme penceresi) sistem bildirimi yoktur.
    Unsupported,
}

fn answered(app: &AppHandle, page: &str, action: &str) {
    let answers = app.state::<Answers>();
    let mut waiting = answers.0.lock().unwrap_or_else(PoisonError::into_inner);
    waiting.push(Answer {
        page: page.into(),
        action: action.into(),
    });
    drop(waiting);
    if action == "open" {
        crate::menu::show_window(app);
    }
    let _ = app.emit_to("main", "notice-answer", ());
}

/// Bekleyen yanıtları verir ve listeden çıkarır.
#[tauri::command]
pub fn notice_answers(answers: tauri::State<Answers>) -> Vec<Answer> {
    std::mem::take(&mut answers.0.lock().unwrap_or_else(PoisonError::into_inner))
}

async fn work<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    spawn_blocking(job).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn notice_allowed() -> Result<Allowed, String> {
    work(system::allowed).await
}

/// macOS'in izin sorusunu gösterir; kullanıcı daha önce yanıtladıysa yeniden sormaz.
#[tauri::command]
pub async fn notice_ask() -> Result<Allowed, String> {
    work(system::ask).await
}

/// Kurulu bildirimleri verilen listeyle eşitler. Değişmeyenlere ve zamanı `since` ile `until`
/// arasında olanlara dokunulmaz; macOS onları tam o sırada gösteriyor olabilir.
#[tauri::command]
pub async fn notice_plan(
    notices: Vec<Notice>,
    labels: Labels,
    since: String,
    until: String,
) -> Result<(), String> {
    work(move || system::plan(&notices, &labels, &since, &until)).await
}

/// Bildirimi hemen gösterir.
#[tauri::command]
pub async fn notice_show(notice: Notice) -> Result<(), String> {
    work(move || system::add(&notice)).await
}

/// Windows bildirime basılınca bu adresi açar; Mindfern kapalıysa önce o başlar.
#[cfg(windows)]
pub const ADDRESS: &str = "mindfern-notice:";
#[cfg(windows)]
pub use system::arrived;

/// Mindfern'in bildirim izinlerini sistemin ayarlarında açar.
#[tauri::command]
pub fn notice_settings() -> Result<(), String> {
    system::settings()
}

pub fn listen(app: &AppHandle) {
    system::listen(app);
}

#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
/// `2026-12-25T14:30` yazısının parçaları.
fn moment(at: &str) -> Option<[isize; 5]> {
    let parts: Vec<isize> = at
        .split(['-', 'T', ':'])
        .map(|part| part.parse().ok())
        .collect::<Option<_>>()?;
    parts.try_into().ok()
}

/// Kimliğindeki zaman bu iki dakikadan birinde mi?
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn showing(id: &str, since: &str, until: &str) -> bool {
    id.split('|')
        .nth(1)
        .is_some_and(|at| since <= at && at <= until)
}

#[cfg(target_os = "macos")]
mod system {
    use super::{answered, moment, showing, Allowed, Labels, Notice};
    use block2::{DynBlock, RcBlock};
    use objc2::{
        define_class, msg_send,
        rc::Retained,
        runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject},
        AnyThread, DefinedClass,
    };
    use objc2_foundation::{NSArray, NSBundle, NSDateComponents, NSError, NSSet, NSString};
    use objc2_user_notifications::*;
    use std::{
        collections::HashSet,
        ptr::NonNull,
        sync::mpsc::{channel, Receiver},
        time::Duration,
    };
    use tauri::AppHandle;

    const WAIT: Duration = Duration::from_secs(10);

    /// Paket dışından çalışırken bildirim merkezi istenirse macOS uygulamayı kapatıyor.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        let bundle = NSBundle::mainBundle();
        bundle.bundleIdentifier()?;
        bundle
            .bundlePath()
            .to_string()
            .ends_with(".app")
            .then(UNUserNotificationCenter::currentNotificationCenter)
    }

    fn wait<T>(answer: &Receiver<T>) -> Result<T, String> {
        answer
            .recv_timeout(WAIT)
            .map_err(|_| "bildirim merkezi yanıt vermedi".to_owned())
    }

    fn problem(error: *mut NSError) -> Result<(), String> {
        // SAFETY: macOS hata yoksa boş, varsa geçerli bir nesne verir.
        match unsafe { error.as_ref() } {
            Some(error) => Err(error.localizedDescription().to_string()),
            None => Ok(()),
        }
    }

    struct Listener {
        app: AppHandle,
    }

    define_class!(
        // SAFETY: NSObject'in alt sınıflar için özel bir koşulu yok; `Drop` tanımlanmıyor.
        #[unsafe(super(NSObject))]
        #[name = "MindfernNoticeListener"]
        #[ivars = Listener]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// Mindfern öndeyken de bildirim görünür.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notice: &UNNotification,
                done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                done.call((UNNotificationPresentationOptions::Banner
                    | UNNotificationPresentationOptions::List
                    | UNNotificationPresentationOptions::Sound,));
            }

            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                response: &UNNotificationResponse,
                done: &DynBlock<dyn Fn()>,
            ) {
                let id = response.notification().request().identifier().to_string();
                let page = id.split('|').next().unwrap_or("");
                match response.actionIdentifier().to_string().as_str() {
                    action @ ("done" | "later") => answered(&self.ivars().app, page, action),
                    // SAFETY: macOS'in sabit yazısı.
                    other
                        if other
                            == unsafe { UNNotificationDefaultActionIdentifier }.to_string() =>
                    {
                        answered(&self.ivars().app, page, "open");
                    }
                    _ => {}
                }
                done.call(());
            }
        }
    );

    /// Açılış bitmeden bağlanmalı; yoksa uygulamayı açan bildirimin yanıtı kaybolur.
    pub fn listen(app: &AppHandle) {
        let Some(center) = center() else { return };
        let this = Delegate::alloc().set_ivars(Listener { app: app.clone() });
        // SAFETY: NSObject'in `init` yöntemi böyle çağrılır.
        let delegate: Retained<Delegate> = unsafe { msg_send![super(this), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // Merkez dinleyiciyi tutmaz; uygulama açık kaldıkça yaşaması gerekir.
        std::mem::forget(delegate);
    }

    pub fn allowed() -> Result<Allowed, String> {
        let Some(center) = center() else {
            return Ok(Allowed::Unsupported);
        };
        let (send, answer) = channel();
        center.getNotificationSettingsWithCompletionHandler(&RcBlock::new(
            move |settings: NonNull<UNNotificationSettings>| {
                // SAFETY: macOS geçerli bir nesne verir.
                let _ = send.send(unsafe { settings.as_ref() }.authorizationStatus());
            },
        ));
        Ok(match wait(&answer)? {
            UNAuthorizationStatus::NotDetermined => Allowed::Undecided,
            UNAuthorizationStatus::Denied => Allowed::Denied,
            _ => Allowed::Granted,
        })
    }

    pub fn ask() -> Result<Allowed, String> {
        if let Some(center) = center() {
            center.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                // Yanıt dakikalar sonra gelebilir; beklenmez, durum yeniden sorulur.
                &RcBlock::new(|_: Bool, _: *mut NSError| {}),
            );
        }
        allowed()
    }

    fn action(name: &str, label: &str) -> Retained<UNNotificationAction> {
        UNNotificationAction::actionWithIdentifier_title_options(
            &NSString::from_str(name),
            &NSString::from_str(label),
            UNNotificationActionOptions::empty(),
        )
    }

    fn category(
        name: &str,
        actions: &[Retained<UNNotificationAction>],
    ) -> Retained<UNNotificationCategory> {
        UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(
            &NSString::from_str(name),
            &NSArray::from_retained_slice(actions),
            &NSArray::new(),
            UNNotificationCategoryOptions::empty(),
        )
    }

    fn pending(center: &UNUserNotificationCenter) -> Result<HashSet<String>, String> {
        let (send, answer) = channel();
        center.getPendingNotificationRequestsWithCompletionHandler(&RcBlock::new(
            move |requests: NonNull<NSArray<UNNotificationRequest>>| {
                // SAFETY: macOS geçerli bir liste verir.
                let requests = unsafe { requests.as_ref() };
                let ids: HashSet<String> = requests
                    .iter()
                    .map(|each| each.identifier().to_string())
                    .collect();
                let _ = send.send(ids);
            },
        ));
        wait(&answer)
    }

    pub fn plan(
        notices: &[Notice],
        labels: &Labels,
        since: &str,
        until: &str,
    ) -> Result<(), String> {
        let Some(center) = center() else {
            return Ok(());
        };
        let later = action("later", &labels.later);
        center.setNotificationCategories(&NSSet::from_retained_slice(&[
            category("task", &[action("done", &labels.done), later.clone()]),
            category("event", &[later]),
        ]));
        let known = pending(&center)?;
        let wanted: HashSet<&str> = notices.iter().map(|each| each.id.as_str()).collect();
        let old: Vec<_> = known
            .iter()
            .filter(|id| !wanted.contains(id.as_str()) && !showing(id, since, until))
            .map(|id| NSString::from_str(id))
            .collect();
        if !old.is_empty() {
            center.removePendingNotificationRequestsWithIdentifiers(&NSArray::from_retained_slice(
                &old,
            ));
        }
        for notice in notices.iter().filter(|each| !known.contains(&each.id)) {
            add(notice)?;
        }
        Ok(())
    }

    pub fn add(notice: &Notice) -> Result<(), String> {
        let Some(center) = center() else {
            return Err("sistem bildirimi yok".into());
        };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&notice.title));
        content.setBody(&NSString::from_str(&notice.body));
        content.setCategoryIdentifier(&NSString::from_str(&notice.kind));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        let trigger = match &notice.at {
            Some(at) => {
                let [year, month, day, hour, minute] =
                    moment(at).ok_or_else(|| "zaman okunamadı".to_owned())?;
                let when = NSDateComponents::new();
                when.setYear(year);
                when.setMonth(month);
                when.setDay(day);
                when.setHour(hour);
                when.setMinute(minute);
                Some(
                    UNCalendarNotificationTrigger::triggerWithDateMatchingComponents_repeats(
                        &when, false,
                    ),
                )
            }
            None => None,
        };
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&notice.id),
            &content,
            trigger
                .as_deref()
                .map(|each| -> &UNNotificationTrigger { each }),
        );
        let (send, answer) = channel();
        center.addNotificationRequest_withCompletionHandler(
            &request,
            Some(&RcBlock::new(move |error: *mut NSError| {
                let _ = send.send(problem(error));
            })),
        );
        wait(&answer)?
    }

    pub fn settings() -> Result<(), String> {
        let id = NSBundle::mainBundle()
            .bundleIdentifier()
            .map(|id| id.to_string())
            .unwrap_or_default();
        let address =
            format!("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={id}");
        tauri_plugin_opener::open_url(address, None::<&str>).map_err(|e| e.to_string())
    }
}

/// Windows bildirimleri. Zamanı gelince sistem gösterir; Mindfern kapalıyken de çıkarlar.
#[cfg(windows)]
mod system {
    use super::{answered, moment, Allowed, Labels, Notice, ADDRESS};
    use crate::win::IDENTITY;
    use sha2::{Digest, Sha256};
    use std::{
        collections::HashSet,
        path::Path,
        sync::{Mutex, OnceLock, PoisonError},
    };
    use tauri::AppHandle;
    use windows::{
        core::{Result as Found, HSTRING, PCWSTR},
        Data::Xml::Dom::XmlDocument,
        Foundation::DateTime,
        Win32::{
            Foundation::{ERROR_SUCCESS, FILETIME, SYSTEMTIME},
            System::{
                Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ},
                SystemInformation::GetSystemTimeAsFileTime,
                Time::{SystemTimeToFileTime, TzSpecificLocalTimeToSystemTime},
            },
        },
        UI::Notifications::{
            NotificationSetting, ScheduledToastNotification, ToastNotification,
            ToastNotificationManager, ToastNotifier,
        },
    };

    static LABELS: Mutex<Option<Labels>> = Mutex::new(None);
    /// Bildirimlerin adreslerinde taşınır; başkasının (bir web sayfasının) açtığı adres işe yaramaz.
    static WORD: OnceLock<String> = OnceLock::new();

    fn say(error: impl std::fmt::Display) -> String {
        error.to_string()
    }

    /// Kullanıcının kayıt defterine yazı yazar.
    fn write(key: &str, name: Option<&str>, value: &str) -> bool {
        let name = name.map(HSTRING::from);
        let value = HSTRING::from(value);
        // SAFETY: yazılar sıfırla biter ve çağrı boyunca yaşar; boy, sondaki sıfırla birliktedir.
        let done = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(key),
                name.as_ref()
                    .map_or(PCWSTR::null(), |name| PCWSTR(name.as_ptr())),
                REG_SZ.0,
                Some(value.as_ptr().cast()),
                (value.len() as u32 + 1) * 2,
            )
        };
        done == ERROR_SUCCESS
    }

    fn word(base: &Path) -> std::io::Result<String> {
        let file = base.join("bildirim.txt");
        if let Ok(old) = std::fs::read_to_string(&file) {
            if old.len() == 32 && old.bytes().all(|one| one.is_ascii_hexdigit()) {
                return Ok(old);
            }
        }
        let mut bytes = [0_u8; 16];
        crate::chance::fill(&mut bytes)?;
        let fresh: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        std::fs::create_dir_all(base)?;
        std::fs::write(file, &fresh)?;
        Ok(fresh)
    }

    /// Bildirimlerin üstündeki ad ve basılınca açılan adres. Kurulum kaldırılınca ikisi de silinir
    /// (`windows/kurulum.nsh`).
    pub fn listen(app: &AppHandle) {
        // Kurulmadan çalışan geliştirme kopyası kendini sisteme yazmaz.
        if cfg!(debug_assertions) {
            return;
        }
        let (Some(base), Ok(program)) = (crate::mcp::base(), std::env::current_exe()) else {
            return;
        };
        let icon = program.with_file_name("mindfern.png");
        let program = program.display();
        let named = write(
            &format!("Software\\Classes\\AppUserModelId\\{IDENTITY}"),
            Some("DisplayName"),
            "Mindfern",
        ) && write(
            &format!("Software\\Classes\\AppUserModelId\\{IDENTITY}"),
            Some("IconUri"),
            &icon.to_string_lossy(),
        );
        let kind = ADDRESS.trim_end_matches(':');
        let opens = write(&format!("Software\\Classes\\{kind}"), None, "Mindfern")
            && write(
                &format!("Software\\Classes\\{kind}"),
                Some("URL Protocol"),
                "",
            )
            && write(
                &format!("Software\\Classes\\{kind}\\shell\\open\\command"),
                None,
                &format!("\"{program}\" \"%1\""),
            );
        match word(&base) {
            Ok(word) if named && opens => {
                let _ = WORD.set(word);
            }
            _ => eprintln!("Bildirimler kurulamadı"),
        }
        // Uygulamayı bir bildirim açtıysa yanıtı arayüz hazır olunca alır.
        if let Some(address) = std::env::args().find(|arg| arg.starts_with(ADDRESS)) {
            arrived(app, &address);
        }
    }

    fn hex(text: &str) -> String {
        text.bytes().map(|byte| format!("{byte:02x}")).collect()
    }
    fn unhex(text: &str) -> Option<String> {
        if text.len() % 2 != 0 || !text.is_ascii() {
            return None;
        }
        let bytes = (0..text.len()).step_by(2);
        let bytes: Option<Vec<u8>> = bytes
            .map(|at| u8::from_str_radix(&text[at..at + 2], 16).ok())
            .collect();
        String::from_utf8(bytes?).ok()
    }
    fn address(action: &str, page: &str) -> String {
        let word = WORD.get().map_or("", String::as_str);
        format!("{ADDRESS}{word}/{action}/{}", hex(page))
    }
    pub fn read(address: &str, word: &str) -> Option<(String, String)> {
        let mut parts = address.strip_prefix(ADDRESS)?.split('/');
        let (theirs, action, page) = (parts.next()?, parts.next()?, parts.next()?);
        let known = matches!(action, "open" | "done" | "later");
        (!word.is_empty() && theirs == word && known).then_some((action.into(), unhex(page)?))
    }

    /// Basılan bildirimin adresi geldi.
    pub fn arrived(app: &AppHandle, address: &str) {
        if let Some((action, page)) = WORD.get().and_then(|word| read(address, word)) {
            answered(app, &page, &action);
        }
    }

    fn notifier() -> Option<ToastNotifier> {
        WORD.get()?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(IDENTITY)).ok()
    }

    pub fn allowed() -> Result<Allowed, String> {
        let Some(notifier) = notifier() else {
            return Ok(Allowed::Unsupported);
        };
        // Hiç bildirim göstermemiş uygulamanın ayarı henüz yoktur; Windows'ta önceden izin de istenmez.
        Ok(match notifier.Setting() {
            Ok(NotificationSetting::Enabled) | Err(_) => Allowed::Granted,
            Ok(_) => Allowed::Denied,
        })
    }
    pub fn ask() -> Result<Allowed, String> {
        allowed()
    }

    fn escape(text: &str) -> String {
        text.chars()
            .filter(|c| !c.is_control() || *c == '\n')
            .map(|c| match c {
                '&' => "&amp;".into(),
                '<' => "&lt;".into(),
                '>' => "&gt;".into(),
                '"' => "&quot;".into(),
                c => c.to_string(),
            })
            .collect()
    }

    pub fn paper(notice: &Notice, labels: Option<&Labels>) -> String {
        let page = notice.id.split('|').next().unwrap_or("");
        let action = |name: &str, label: &str| {
            format!(
                r#"<action content="{}" activationType="protocol" arguments="{}"/>"#,
                escape(label),
                address(name, page)
            )
        };
        let mut actions = String::new();
        if let Some(labels) = labels {
            if notice.kind == "task" {
                actions += &action("done", &labels.done);
            }
            if matches!(notice.kind.as_str(), "task" | "event") {
                actions += &action("later", &labels.later);
            }
        }
        format!(
            r#"<toast activationType="protocol" launch="{}"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual><actions>{actions}</actions></toast>"#,
            address("open", page),
            escape(&notice.title),
            escape(&notice.body)
        )
    }

    fn document(notice: &Notice) -> Found<XmlDocument> {
        let labels = LABELS.lock().unwrap_or_else(PoisonError::into_inner);
        let document = XmlDocument::new()?;
        document.LoadXml(&HSTRING::from(paper(notice, labels.as_ref())))?;
        Ok(document)
    }

    /// Windows'un etiketi en çok 64 harftir.
    fn tag(id: &str) -> HSTRING {
        let hash = Sha256::digest(id.as_bytes());
        let hash: String = hash[..16]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        HSTRING::from(hash)
    }

    fn ticks(time: FILETIME) -> i64 {
        (i64::from(time.dwHighDateTime) << 32) | i64::from(time.dwLowDateTime)
    }
    /// Yerel saatin evrensel karşılığı.
    pub fn when(at: &str) -> Option<DateTime> {
        let parts = moment(at)?;
        let [year, month, day, hour, minute] = parts.map(|part| part as u16);
        let local = SYSTEMTIME {
            wYear: year,
            wMonth: month,
            wDay: day,
            wHour: hour,
            wMinute: minute,
            ..Default::default()
        };
        let (mut world, mut file) = (SYSTEMTIME::default(), FILETIME::default());
        // SAFETY: yalnız yerel yapılar okunur ve yazılır.
        unsafe {
            TzSpecificLocalTimeToSystemTime(None, &local, &mut world).ok()?;
            SystemTimeToFileTime(&world, &mut file).ok()?;
        }
        Some(DateTime {
            UniversalTime: ticks(file),
        })
    }
    fn now() -> i64 {
        // SAFETY: değer almaz.
        ticks(unsafe { GetSystemTimeAsFileTime() })
    }

    pub fn plan(notices: &[Notice], labels: &Labels, _: &str, _: &str) -> Result<(), String> {
        let Some(notifier) = notifier() else {
            return Ok(());
        };
        *LABELS.lock().unwrap_or_else(PoisonError::into_inner) = Some(labels.clone());
        let wanted: HashSet<HSTRING> = notices.iter().map(|each| tag(&each.id)).collect();
        let mut known = HashSet::new();
        // Zamanı gelmiş olan listede kalmaz; ekrandakine dokunulmuş olmaz.
        let old: Vec<ScheduledToastNotification> = notifier
            .GetScheduledToastNotifications()
            .map_err(say)?
            .into_iter()
            .collect();
        for one in old {
            let tag = one.Tag().map_err(say)?;
            if wanted.contains(&tag) {
                known.insert(tag);
            } else {
                notifier.RemoveFromSchedule(&one).map_err(say)?;
            }
        }
        for notice in notices
            .iter()
            .filter(|each| !known.contains(&tag(&each.id)))
        {
            add(notice)?;
        }
        Ok(())
    }

    pub fn add(notice: &Notice) -> Result<(), String> {
        let notifier = notifier().ok_or("sistem bildirimi yok")?;
        let document = document(notice).map_err(say)?;
        let tag = tag(&notice.id);
        let Some(at) = &notice.at else {
            let toast = ToastNotification::CreateToastNotification(&document).map_err(say)?;
            toast.SetTag(&tag).map_err(say)?;
            return notifier.Show(&toast).map_err(say);
        };
        let at = when(at).ok_or("zaman okunamadı")?;
        // Geçmişteki bir zaman kurulmaz.
        if at.UniversalTime <= now() {
            return Ok(());
        }
        let toast = ScheduledToastNotification::CreateScheduledToastNotification(&document, at)
            .map_err(say)?;
        toast.SetTag(&tag).map_err(say)?;
        notifier.AddToSchedule(&toast).map_err(say)
    }

    pub fn settings() -> Result<(), String> {
        tauri_plugin_opener::open_url("ms-settings:notifications", None::<&str>).map_err(say)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_our_own_addresses_are_heard() {
            let good = format!("{ADDRESS}abc/done/{}", hex("sayfa-ı"));
            assert_eq!(read(&good, "abc"), Some(("done".into(), "sayfa-ı".into())));
            assert_eq!(read(&good, "abd"), None);
            assert_eq!(read(&good, ""), None);
            assert_eq!(read(&format!("{ADDRESS}abc/sil/00"), "abc"), None);
            assert_eq!(read(&format!("{ADDRESS}abc/open/0"), "abc"), None);
        }

        #[test]
        fn the_paper_is_valid_whatever_is_written() {
            let notice = Notice {
                id: "s|2030-01-01T09:00|x".into(),
                at: None,
                title: "<b> & \"tırnak\" \u{1}".into(),
                body: "Çay ☕".into(),
                kind: "task".into(),
            };
            let labels = Labels {
                done: "Bitti".into(),
                later: "1 saat & sonra".into(),
            };
            let document = XmlDocument::new().unwrap();
            let text = paper(&notice, Some(&labels));
            document.LoadXml(&HSTRING::from(text.as_str())).unwrap();
            assert_eq!(text.matches("<action ").count(), 2);
            assert!(when("2030-01-01T09:00").unwrap().UniversalTime > now());
        }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod system {
    use super::{Allowed, Labels, Notice};

    pub fn listen(_: &tauri::AppHandle) {}
    pub fn allowed() -> Result<Allowed, String> {
        Ok(Allowed::Unsupported)
    }
    pub fn ask() -> Result<Allowed, String> {
        allowed()
    }
    pub fn plan(_: &[Notice], _: &Labels, _: &str, _: &str) -> Result<(), String> {
        Ok(())
    }
    pub fn add(_: &Notice) -> Result<(), String> {
        Err("sistem bildirimi yok".into())
    }
    pub fn settings() -> Result<(), String> {
        Err("sistem bildirimi yok".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{moment, showing};

    #[test]
    fn reads_moments() {
        assert_eq!(moment("2026-12-25T09:05"), Some([2026, 12, 25, 9, 5]));
        assert_eq!(moment("2026-12-25"), None);
        assert_eq!(moment("yarın"), None);
    }

    #[test]
    fn a_notice_on_screen_is_left_alone() {
        let id = "sayfa|2026-12-25T09:05|x";
        assert!(showing(id, "2026-12-25T09:04", "2026-12-25T09:05"));
        assert!(!showing(id, "2026-12-25T09:06", "2026-12-25T09:07"));
        assert!(!showing("bozuk", "a", "b"));
    }
}
