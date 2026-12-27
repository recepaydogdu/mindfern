//! Programa verilen sözcükler. Ne yapılacağını yalnız ilki söyler, sonrakiler o işin kendisine aittir.
//!
//! Bildirim adresi dışarıdan gelir: herhangi bir site ya da kısayol onu açtırabilir ve içindeki tırnak
//! Windows'ta yeni sözcükler doğurur. O yüzden adresten sonra gelen hiçbir şeye bakılmaz.

use std::ffi::OsString;

/// Bildirime basılınca Windows'un açtığı adresin başı.
pub const ADDRESS: &str = "mindfern-notice:";

#[derive(Debug, PartialEq, Eq)]
pub enum Job {
    /// Eklentinin komutunu tutan ara süreç.
    TendPlug,
    /// Yerel modeli tutan ara süreç.
    TendModel,
    /// Bağlanan uygulamayla konuşan ara süreç.
    Serve,
    /// Pencere öne çıkmadan açılış.
    Quiet,
    /// Basılan bildirim.
    Notice(String),
    Open,
}

pub fn job(first: Option<OsString>) -> Job {
    let Some(first) = first.and_then(|word| word.into_string().ok()) else {
        return Job::Open;
    };
    match first.as_str() {
        crate::plugs::TEND => Job::TendPlug,
        crate::assistant::TEND => Job::TendModel,
        "--mcp" => Job::Serve,
        crate::mcp::QUIET => Job::Quiet,
        word if word.starts_with(ADDRESS) => Job::Notice(first),
        _ => Job::Open,
    }
}

/// Bu süreç ne için başlatıldı?
pub fn asked() -> Job {
    job(std::env::args_os().nth(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(words: &[&str]) -> Job {
        job(words.iter().map(OsString::from).next())
    }

    #[test]
    fn only_the_first_word_chooses_the_job() {
        assert_eq!(of(&[]), Job::Open);
        assert_eq!(of(&["--tend", "llama", "--model", "x"]), Job::TendModel);
        assert_eq!(of(&["--tend-plug", "node"]), Job::TendPlug);
        assert_eq!(of(&["--mcp", "--for", "cursor"]), Job::Serve);
        assert_eq!(of(&["--quiet"]), Job::Quiet);
        for inner in ["--tend", "--tend-plug", "--mcp", "--quiet"] {
            assert_eq!(of(&["başka", inner, "calc.exe"]), Job::Open, "{inner}");
            assert_eq!(of(&["", inner, "calc.exe"]), Job::Open, "{inner}");
        }
    }

    /// Windows'un kayıtlı komutu `"mindfern.exe" "%1"`; adresteki tırnak onu böler.
    #[cfg(windows)]
    fn split(line: &str) -> Vec<String> {
        use windows::{core::HSTRING, Win32::UI::Shell::CommandLineToArgvW};
        let mut count = 0;
        // SAFETY: dönen yazılar okunup kopyalanır; küçük bellek süreç bitince bırakılır.
        unsafe {
            let words = CommandLineToArgvW(&HSTRING::from(line), &mut count);
            (1..count as usize)
                .map(|at| (*words.add(at)).to_string().unwrap())
                .collect()
        }
    }
    #[cfg(not(windows))]
    fn split(line: &str) -> Vec<String> {
        // Bu örneklerde ters bölüden sonra tırnak gelmez; tırnağı saymak yeter.
        let (mut words, mut inside) = (vec![String::new()], false);
        for letter in line.chars() {
            match letter {
                '"' => inside = !inside,
                ' ' if !inside => words.push(String::new()),
                letter => words.last_mut().unwrap().push(letter),
            }
        }
        words.split_off(1)
    }

    #[test]
    fn a_quote_in_the_address_starts_nothing() {
        for inner in ["--tend", "--tend-plug", "--mcp", "--quiet"] {
            let address = format!(r#"{ADDRESS}x" {inner} "C:\Windows\System32\calc.exe"#);
            let words = split(&format!(r#""C:\Mindfern\mindfern.exe" "{address}""#));
            assert_eq!(words[1], inner, "saldırı gerçekten bölünmeli");
            let words: Vec<&str> = words.iter().map(String::as_str).collect();
            assert_eq!(of(&words), Job::Notice(format!("{ADDRESS}x")));
        }
    }
}
