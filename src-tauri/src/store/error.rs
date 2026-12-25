use rusqlite::ErrorCode;
use serde::Serialize;

/// Arayüzün farklı davranması gereken hata türleri.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// Diskte yer yok.
    Full,
    /// Veri dosyası okunamıyor.
    Corrupt,
    /// Veri daha yeni bir Mindfern sürümüyle yazılmış.
    TooNew,
    /// Notların klasörü yerinde değil; disk takılı olmayabilir.
    Missing,
    /// Aynı notlar başka bir Mindfern'de açık.
    Busy,
    /// İstek kurallara uymuyor; yeniden denemek işe yaramaz.
    Invalid,
    /// Geçici olabilir; yeniden denenir.
    Other,
}

#[derive(Debug, Clone, Serialize)]
pub struct StoreError {
    pub kind: ErrorKind,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, StoreError>;

impl StoreError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self {
            kind: ErrorKind::Invalid,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for StoreError {}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        let kind = match error.sqlite_error_code() {
            Some(ErrorCode::DiskFull) => ErrorKind::Full,
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => ErrorKind::Corrupt,
            Some(ErrorCode::ConstraintViolation) => ErrorKind::Invalid,
            _ => ErrorKind::Other,
        };
        Self {
            kind,
            message: error.to_string(),
        }
    }
}

impl From<std::io::Error> for StoreError {
    fn from(error: std::io::Error) -> Self {
        let kind = match error.kind() {
            std::io::ErrorKind::StorageFull => ErrorKind::Full,
            _ => ErrorKind::Other,
        };
        Self {
            kind,
            message: error.to_string(),
        }
    }
}
