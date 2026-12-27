//! Web'deki Mindfern hesabı: bağlanma (`account`) ve seçilen alanın eşitlenmesi.
//!
//! Eşitleme bağlanmamış alanda hiç çalışmaz: istek çıkmaz, notların dosyasına satır eklenmez.
//! Hakem sunucudur (`server/src/store.ts`); burada neyin gideceği (`diff`) ve gelenin nasıl
//! yazılacağı (`take`) bulunur. İkisini `pass` sırayla yürütür, dosyaları `files` taşır; ne zaman
//! çalışacaklarını `engine` bilir, uygulamaya `host` bağlar.

pub mod account;
mod diff;
pub mod engine;
pub mod files;
pub mod host;
pub mod merge;
pub mod pass;
pub(crate) mod tables;
mod take;
pub mod wire;

pub use tables::{bind, hold_restored, link, resume, stop, unlink, Link};
