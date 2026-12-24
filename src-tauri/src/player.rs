//! YouTube oynatıcısının ara sayfası.
//!
//! YouTube, kendisini açan sayfanın web adresini ister; uygulamanın iç adresi
//! bunun yerine geçmez. Yalnız bu bilgisayardan görünen bu küçük sunucu, içinde
//! oynatıcıdan başka bir şey olmayan tek bir sayfa verir. İlk video yüklenene
//! dek başlamaz.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

static ADDRESS: Mutex<Option<String>> = Mutex::new(None);

/// Sunucunun adresi; ilk çağrıda başlatır.
pub fn address() -> io::Result<String> {
    let mut known = ADDRESS.lock().unwrap_or_else(|broken| broken.into_inner());
    if let Some(address) = known.as_ref() {
        return Ok(address.clone());
    }
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let host = listener.local_addr()?.to_string();
    let address = format!("http://{host}");
    std::thread::Builder::new()
        .name("player".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let host = host.clone();
                std::thread::spawn(move || {
                    let _ = answer(stream, &host);
                });
            }
        })?;
    *known = Some(address.clone());
    Ok(address)
}

fn answer(mut stream: TcpStream, host: &str) -> io::Result<()> {
    let wait = Some(Duration::from_secs(5));
    stream.set_read_timeout(wait)?;
    stream.set_write_timeout(wait)?;
    let mut lines = BufReader::new((&stream).take(16 * 1024)).lines();
    let first = lines.next().transpose()?.unwrap_or_default();
    let mut known_host = false;
    for line in lines {
        let line = line?;
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            // Başka bir sitenin, adını bu bilgisayara yönlendirip sormasını engeller.
            known_host |= name.eq_ignore_ascii_case("host") && value.trim() == host;
        }
    }
    let page = known_host.then(|| page(&first)).flatten();
    let (status, body) = match &page {
        Some(body) => ("200 OK", body.as_str()),
        None => ("404 Not Found", ""),
    };
    write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; \
         frame-src https://www.youtube-nocookie.com\r\n\
         Referrer-Policy: strict-origin-when-cross-origin\r\nX-Content-Type-Options: nosniff\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// `GET /youtube/<video>?…start=<saniye>` isteğinin sayfası; başkasında `None`.
pub fn page(request: &str) -> Option<String> {
    let mut parts = request.split(' ');
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return None;
    };
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let id = path.strip_prefix("/youtube/")?;
    let safe = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if id.len() != 11 || !id.chars().all(safe) {
        return None;
    }
    let start: u32 = query
        .split('&')
        .find_map(|pair| pair.strip_prefix("start="))
        .and_then(|seconds| seconds.parse().ok())
        .unwrap_or(0);
    Some(
        PAGE.replace("{id}", id)
            .replace("{start}", &start.to_string()),
    )
}

/// Oynatıcı ile uygulama arasındaki iletileri olduğu gibi aktarır.
const PAGE: &str = r#"<!doctype html>
<meta charset="utf-8">
<title>YouTube</title>
<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;overflow:hidden}</style>
<iframe id="p" src="https://www.youtube-nocookie.com/embed/{id}?enablejsapi=1&amp;start={start}"
  allow="fullscreen; encrypted-media; picture-in-picture" allowfullscreen
  referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>
const player = document.getElementById("p");
const site = "https://www.youtube-nocookie.com";
const listen = () => player.contentWindow.postMessage('{"event":"listening","id":"p","channel":"widget"}', site);
player.addEventListener("load", listen);
addEventListener("message", ({ source, origin, data }) => {
  if (source === player.contentWindow && origin === site) parent.postMessage(data, "*");
  else if (source === parent) player.contentWindow.postMessage(data, site);
});
</script>
"#;
