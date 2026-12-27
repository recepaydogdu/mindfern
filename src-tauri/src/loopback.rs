//! Tarayıcıdaki girişin uygulamaya dönüşü: yalnız bu bilgisayardan ulaşılan geçici bir kapı.
//! Eklentilerin girişi de Mindfern hesabına bağlanma da bunu kullanır.

use serde::Deserialize;
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::{Duration, Instant},
};

/// Kullanıcının tarayıcıda işini bitirmesi için beklenen süre.
const SIGNING: Duration = Duration::from_secs(300);

/// Giriş bitince tarayıcıda görünen yazılar.
#[derive(Clone, Deserialize)]
pub struct Words {
    pub done: String,
    pub failed: String,
}

/// Bekleme yanıt gelmeden bitti.
pub enum Ended {
    Stopped,
    Slow,
}

pub struct Gate {
    listener: TcpListener,
    address: SocketAddr,
}

impl Gate {
    pub fn open() -> std::io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let address = listener.local_addr()?;
        Ok(Self { listener, address })
    }
    pub fn port(&self) -> u16 {
        self.address.port()
    }
    pub fn back(&self) -> String {
        format!("http://{}/callback", self.address)
    }

    /// Bizim başlattığımız girişin yanıtını bekler; başka istekler beklemeyi bozmaz. `read`
    /// yanıttaki değerleri okur; tarayıcıda onun sonucuna göre "bitti" ya da "olmadı" görünür.
    pub fn wait<T, E: From<Ended>>(
        &self,
        state: &str,
        words: &Words,
        stop: &AtomicBool,
        read: impl FnOnce(&dyn Fn(&str) -> Option<String>) -> Result<T, E>,
    ) -> Result<T, E> {
        let host = self.address.to_string();
        let end = Instant::now() + SIGNING;
        loop {
            if stop.load(SeqCst) {
                return Err(Ended::Stopped.into());
            }
            if Instant::now() >= end {
                return Err(Ended::Slow.into());
            }
            let Ok((mut stream, _)) = self.listener.accept() else {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            };
            let Some(query) = asked(&mut stream, &host) else {
                answer(&mut stream, "404 Not Found", "");
                continue;
            };
            let value = |name: &str| {
                let mut pairs = query.split('&').filter_map(|pair| pair.split_once('='));
                pairs
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| decode(value))
            };
            if value("state").as_deref() != Some(state) {
                answer(&mut stream, "400 Bad Request", &words.failed);
                continue;
            }
            let result = read(&value);
            let said = if result.is_ok() {
                &words.done
            } else {
                &words.failed
            };
            answer(&mut stream, "200 OK", said);
            return result;
        }
    }
}

fn decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let code = (bytes[at] == b'%')
            .then(|| text.get(at + 1..at + 3))
            .flatten()
            .and_then(|code| u8::from_str_radix(code, 16).ok());
        out.push(match (code, bytes[at]) {
            (Some(code), _) => code,
            (None, b'+') => b' ',
            (None, byte) => byte,
        });
        at += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Beklenen adrese gelen isteğin soru kısmı.
fn asked(stream: &mut TcpStream, host: &str) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let since = Instant::now();
    let mut head = Vec::new();
    let mut part = [0; 2048];
    while !head.windows(4).any(|end| end == b"\r\n\r\n") {
        let count = stream.read(&mut part).ok()?;
        head.extend(&part[..count]);
        if count == 0 || head.len() > 16 * 1024 || since.elapsed() > Duration::from_secs(5) {
            return None;
        }
    }
    let head = String::from_utf8(head).ok()?;
    let mut lines = head.split("\r\n");
    let target = lines.next()?.strip_prefix("GET ")?.split(' ').next()?;
    let ours = lines.any(|line| {
        line.split_once(':')
            .is_some_and(|(name, value)| name.eq_ignore_ascii_case("host") && value.trim() == host)
    });
    let query = target.strip_prefix("/callback?")?;
    ours.then(|| query.to_owned())
}

fn answer(stream: &mut TcpStream, status: &str, said: &str) {
    let said = said.replace('&', "&amp;").replace('<', "&lt;");
    let body = format!("<!doctype html><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"light dark\"><title>Mindfern</title><p style=\"font:18px system-ui;margin:20vh auto;max-width:30em;text-align:center\">{said}</p>");
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nreferrer-policy: no-referrer\r\ncontent-security-policy: default-src 'none'; style-src 'unsafe-inline'\r\nconnection: close\r\n\r\n{body}",
        body.len()
    );
}
