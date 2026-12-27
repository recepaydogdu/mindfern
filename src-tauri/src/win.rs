//! Windows'a özel parçaların ortak işleri.

use std::{
    io::{Error, Result},
    os::windows::process::CommandExt,
    process::Command,
};
use windows::{
    core::{HSTRING, PWSTR},
    Win32::{
        Foundation::{
            CloseHandle, GetLastError, LocalFree, SetHandleInformation, ERROR_ALREADY_EXISTS,
            HANDLE, HANDLE_FLAGS, HANDLE_FLAG_INHERIT, HLOCAL,
        },
        Security::{
            Authorization::ConvertSidToStringSidW, GetTokenInformation, TokenUser, TOKEN_QUERY,
            TOKEN_USER,
        },
        System::{
            Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
                SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            },
            Threading::{
                CreateMutexW, GetCurrentProcess, OpenProcess, OpenProcessToken, CREATE_NO_WINDOW,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Shell::SetCurrentProcessExplicitAppUserModelID,
            WindowsAndMessaging::{AllowSetForegroundWindow, ASFW_ANY},
        },
    },
};

/// Kurulum, başlat menüsündeki kısayola da aynı kimliği yazar; bildirimler ona göre çıkar.
pub const IDENTITY: &str = "app.mindfern.desktop";

pub fn other(error: windows::core::Error) -> Error {
    Error::other(error.to_string())
}

/// Arka plandaki komut siyah bir pencere açmasın.
pub fn quiet(command: &mut Command) -> &mut Command {
    command.creation_flags(CREATE_NO_WINDOW.0)
}

/// Bu süreci, kapanınca içindekileri de kapatan bir gruba koyar. Sonradan başlatılanlar da gruptadır;
/// süreç nasıl biterse bitsin arkada kimse kalmaz.
pub fn die_together() -> bool {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: grubun kulpu bilerek kapatılmaz; süreçle birlikte sistem kapatır. Yapının boyu doğrudur.
    unsafe {
        let Ok(job) = CreateJobObjectW(None, None) else {
            return false;
        };
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            size_of_val(&limits) as u32,
        )
        .and_then(|()| AssignProcessToJobObject(job, GetCurrentProcess()))
        .is_ok()
    }
}

/// Sonradan başlatılan uygulama, bizi başlatanın borularını açık tutmasın.
pub fn keep_pipes_private() {
    for name in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: yalnız bu sürecin kendi kulplarının işareti değişir.
        unsafe {
            if let Ok(handle) = GetStdHandle(name) {
                let _ = SetHandleInformation(handle, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
            }
        }
    }
}

/// Sürecin sahibinin güvenlik kimliği (`S-1-5-21-...`).
fn owner(process: HANDLE) -> Result<String> {
    let mut token = HANDLE::default();
    // SAFETY: kulplar bir kez kapatılır; bilgi, hizası doğru ve yeterince büyük bir tampona yazılır.
    unsafe {
        OpenProcessToken(process, TOKEN_QUERY, &mut token).map_err(other)?;
        let mut room = [0_u64; 32];
        let mut size = 0;
        let told = GetTokenInformation(
            token,
            TokenUser,
            Some(room.as_mut_ptr().cast()),
            size_of_val(&room) as u32,
            &mut size,
        );
        let _ = CloseHandle(token);
        told.map_err(other)?;
        let user = &*room.as_ptr().cast::<TOKEN_USER>();
        let mut text = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut text).map_err(other)?;
        let sid = text.to_string().map_err(Error::other);
        LocalFree(Some(HLOCAL(text.0.cast())));
        sid
    }
}

pub fn me() -> Result<String> {
    // SAFETY: kapatılması gerekmeyen, hep geçerli bir kulp verir.
    owner(unsafe { GetCurrentProcess() })
}

/// O süreç de aynı kullanıcının mı? Sorulamıyorsa değildir.
pub fn is_mine(process: u32) -> bool {
    // SAFETY: açılan kulp bir kez kapatılır.
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, process) else {
            return false;
        };
        let theirs = owner(handle);
        let _ = CloseHandle(handle);
        matches!((theirs, me()), (Ok(theirs), Ok(me)) if theirs == me)
    }
}

/// Mindfern zaten açıksa isteği ona iletir ve `true` döner; bu kopya kapanır.
pub fn hand_over() -> bool {
    // SAFETY: yazı çağrı boyunca yaşar.
    let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(IDENTITY)) };
    let Some(base) = crate::mcp::base() else {
        return false;
    };
    let name = format!("Local\\{}", crate::mcp::place_name(&base));
    // SAFETY: kulp bilerek kapatılmaz; uygulama açık kaldıkça ad bizdedir.
    let first = unsafe {
        let mutex = CreateMutexW(None, false, &HSTRING::from(name));
        mutex.is_err() || GetLastError() != ERROR_ALREADY_EXISTS
    };
    let args: Vec<String> = std::env::args().collect();
    if first {
        return false;
    }
    if args.iter().any(|arg| arg == crate::mcp::QUIET) {
        return true;
    }
    // Kullanıcı bizi başlattı; öne gelme hakkı açık olan kopyaya verilir.
    // SAFETY: değer almayan bir izin çağrısı.
    let _ = unsafe { AllowSetForegroundWindow(ASFW_ANY) };
    let wanted = args
        .into_iter()
        .find(|arg| arg.starts_with(crate::notices::ADDRESS))
        .unwrap_or_default();
    // Öbür kopya yeni açılıyor olabilir. Hiç yanıt vermezse bu kopya kendisi açılır; notların kilidi
    // iki kopyanın birlikte yazmasını yine engeller.
    (0..50).any(|_| {
        let told = crate::mcp::knock(&base, &wanted).is_ok();
        if !told {
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        told
    })
}

/// Pencere küçük ekrana sığmıyorsa görev çubuğunun üstünde kalan yere göre küçülür.
pub fn fit(app: &tauri::AppHandle) {
    use tauri::{Manager, PhysicalPosition, PhysicalSize};
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let (Ok(Some(screen)), Ok(outer), Ok(inner)) = (
        window.current_monitor(),
        window.outer_size(),
        window.inner_size(),
    ) else {
        return;
    };
    let area = screen.work_area();
    if outer.width <= area.size.width && outer.height <= area.size.height {
        return;
    }
    let (wide, high) = (
        outer.width.min(area.size.width),
        outer.height.min(area.size.height),
    );
    // Boy çerçevesiz verilir; çerçevenin payı ikisinin farkıdır.
    let _ = window.set_size(PhysicalSize::new(
        wide.saturating_sub(outer.width - inner.width),
        high.saturating_sub(outer.height - inner.height),
    ));
    let _ = window.set_position(PhysicalPosition::new(
        area.position.x + (area.size.width - wide) as i32 / 2,
        area.position.y + (area.size.height - high) as i32 / 2,
    ));
}
