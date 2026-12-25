//! İnternetten indirilen büyük model dosyaları: yarım kalan sürer, özeti tutmayan kullanılmaz.

use crate::place::other;
use crate::store::{ErrorKind, Result, StoreError};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::Path,
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::Duration,
};

/// Adres tek bir sürüme sabitlidir.
pub struct Remote {
    pub address: &'static str,
    pub name: &'static str,
    pub size: u64,
    pub digest: &'static str,
}

/// Bir istekte en çok bu kadar indirilir; takılan bağlantı böylece sonsuza dek beklenmez.
const STEP: u64 = 8 * 1024 * 1024;

impl Remote {
    pub fn is_ready(&self, dir: &Path) -> bool {
        fs::metadata(dir.join(self.name)).is_ok_and(|file| file.len() == self.size)
    }

    /// Yarım kalmış indirmenin boyu.
    pub fn part(&self, dir: &Path) -> u64 {
        fs::metadata(dir.join(format!("{}.part", self.name))).map_or(0, |file| file.len())
    }

    pub fn remove(&self, dir: &Path) -> Result<()> {
        for name in [self.name.to_owned(), format!("{}.part", self.name)] {
            match fs::remove_file(dir.join(name)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into())
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Dosyayı indirir. Durdurulduysa `false` döner; yarısı bir sonraki denemeye kalır.
    pub fn load(
        &self,
        dir: &Path,
        stop: &AtomicBool,
        progress: &mut dyn FnMut(u64),
    ) -> Result<bool> {
        if self.is_ready(dir) {
            return Ok(true);
        }
        fs::create_dir_all(dir)?;
        let part = dir.join(format!("{}.part", self.name));
        let mut file = File::options().create(true).append(true).open(&part)?;
        let mut done = file.metadata()?.len();
        if done > self.size {
            file.set_len(0)?;
            done = 0;
        }
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(180)))
            .build()
            .into();
        let mut buffer = vec![0; 64 * 1024];
        while done < self.size {
            progress(done);
            let last = (done + STEP).min(self.size) - 1;
            let mut answer = agent
                .get(self.address)
                .header("range", format!("bytes={done}-{last}"))
                .call()
                .map_err(other)?;
            if answer.status() != 206 {
                return Err(other("sunucu parça vermedi"));
            }
            let mut body = answer.body_mut().as_reader().take(last - done + 1);
            loop {
                if stop.load(SeqCst) {
                    return Ok(false);
                }
                let read = body.read(&mut buffer)?;
                if read == 0 {
                    break;
                }
                file.write_all(&buffer[..read])?;
                done += read as u64;
                progress(done);
            }
        }
        file.sync_all()?;
        drop(file);
        let mut digest = Sha256::new();
        let mut file = File::open(&part)?;
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            digest.update(&buffer[..read]);
        }
        let found: String = digest
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if found != self.digest {
            fs::remove_file(&part)?;
            return Err(StoreError {
                kind: ErrorKind::Corrupt,
                message: "inen model bozuk".into(),
            });
        }
        fs::rename(part, dir.join(self.name))?;
        Ok(true)
    }
}
