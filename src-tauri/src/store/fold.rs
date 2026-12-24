use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

/// Aramada fark sayılmayan harfleri eşitler: İ, I ve ı → i; ş → s; ğ → g; é → e.
pub fn fold(text: &str) -> String {
    text.nfkd()
        .filter(|c| !is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .map(|c| if c == 'ı' { 'i' } else { c })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::fold;

    #[test]
    fn turkish_letters_match_plain_ones() {
        assert_eq!(
            fold("Işıklar İstanbul ILIK ığüşöç"),
            "isiklar istanbul ilik igusoc"
        );
        assert_eq!(fold("Café"), "cafe");
    }
}
