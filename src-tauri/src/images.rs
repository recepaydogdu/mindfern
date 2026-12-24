//! Sayfa simgesi ve kapağı olan resimler: tanıma, adresten indirme ve ekrana verme.

use crate::{
    commands::Data,
    store::{ErrorKind, Result, StoreError, MAX_FILE_SIZE},
};
use std::{sync::PoisonError, time::Duration};
use tauri::{
    async_runtime::spawn_blocking,
    http::{header, Request, Response, StatusCode},
    Manager, UriSchemeContext, UriSchemeResponder, Wry,
};

/// Saklanan dosyaların arayüzdeki adresi: `mindfern-file://localhost/<kimlik>`.
pub const SCHEME: &str = "mindfern-file";

/// Resmin türünü adından değil içeriğinden bulur. Kod taşıyabilen SVG kabul edilmez.
pub fn mime(bytes: &[u8]) -> Option<&'static str> {
    let at = |start: usize, text: &[u8]| bytes.get(start..start + text.len()) == Some(text);
    if at(0, b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if at(0, b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if at(0, b"GIF87a") || at(0, b"GIF89a") {
        Some("image/gif")
    } else if at(0, b"RIFF") && at(8, b"WEBP") {
        Some("image/webp")
    } else if at(4, b"ftypavif") || at(4, b"ftypavis") {
        Some("image/avif")
    } else if at(4, b"ftyphei") || at(4, b"ftypmif1") {
        Some("image/heic")
    } else {
        None
    }
}

/// Adresteki dosyanın adını ve içeriğini getirir.
pub fn fetch(url: &str) -> Result<(String, Vec<u8>)> {
    let uri: ureq::http::Uri = url
        .parse()
        .map_err(|_| StoreError::invalid("adres geçersiz"))?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) {
        return Err(StoreError::invalid("adres http veya https olmalı"));
    }
    let name = uri.path().rsplit('/').next().unwrap_or("").to_owned();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into();
    let bytes = agent
        .get(uri)
        .header("accept", "image/*")
        .call()
        .and_then(|mut answer| {
            answer
                .body_mut()
                .with_config()
                .limit(MAX_FILE_SIZE as u64 + 1)
                .read_to_vec()
        })
        .map_err(|error| StoreError {
            kind: match error {
                ureq::Error::BodyExceedsLimit(_) => ErrorKind::Invalid,
                _ => ErrorKind::Other,
            },
            message: error.to_string(),
        })?;
    Ok((name, bytes))
}

pub fn serve(ctx: UriSchemeContext<'_, Wry>, request: Request<Vec<u8>>, reply: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    spawn_blocking(move || {
        let id = request.uri().path().trim_start_matches('/');
        let found = {
            let data = app.state::<Data>();
            let store = data.store.lock().unwrap_or_else(PoisonError::into_inner);
            store
                .as_ref()
                .and_then(|store| store.file(id).ok().flatten())
        };
        let file = found
            .filter(|(_, mime)| mime.starts_with("image/"))
            .and_then(|(path, mime)| Some((std::fs::read(path).ok()?, mime)));
        let answer = match file {
            Some((bytes, mime)) => Response::builder()
                .header(header::CONTENT_TYPE, mime)
                .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
                // Kimlik içeriğin özetidir; aynı adresteki resim hiç değişmez.
                .header(
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable",
                )
                .body(bytes),
            None => Response::builder()
                .status(StatusCode::NOT_FOUND)
                .body(Vec::new()),
        };
        reply.respond(answer.expect("yanıt başlıkları sabittir"));
    });
}
