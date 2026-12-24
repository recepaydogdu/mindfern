//! Resimler: türünü tanıma ve adresten indirme.

use crate::store::{ErrorKind, Result, StoreError, MAX_FILE_SIZE};
use std::time::Duration;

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

/// Yalnız http ve https adreslerini kabul eder.
pub fn web_address(url: &str) -> Result<ureq::http::Uri> {
    let uri: ureq::http::Uri = url
        .parse()
        .map_err(|_| StoreError::invalid("adres geçersiz"))?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) {
        return Err(StoreError::invalid("adres http veya https olmalı"));
    }
    Ok(uri)
}

/// Adresteki dosyanın adını ve içeriğini getirir.
pub fn fetch(url: &str) -> Result<(String, Vec<u8>)> {
    let uri = web_address(url)?;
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
