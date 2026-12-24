//! Sayfalarda arama: başlık ve yazı, Türkçe harf farkı gözetmeden.

use super::{fold, Result, Store};
use rusqlite::OptionalExtension;
use serde::Serialize;

const MOST: usize = 40;
const LINES: usize = 14;
/// Bundan uzun satırın yalnız eşleşen yeri gösterilir.
const LONG_LINE: usize = 600;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Hit {
    pub id: String,
    /// Eşleşen yerden başlayan birkaç satır. Yalnız başlık eşleştiyse sayfanın başı.
    pub lines: Vec<String>,
    /// Gösterilen satırların üstünde yazı var.
    pub cut: bool,
    /// Yazının içinde de eşleşme var.
    pub inside: bool,
}

impl Store {
    /// Bütün sözcükleri içeren sayfalar; önce başlığı eşleşenler, sonra yeni düzenlenenler.
    pub fn search(&self, query: &str) -> Result<Vec<Hit>> {
        let plain = fold(query);
        let words: Vec<&str> = plain.split_whitespace().collect();
        if words.is_empty() {
            return Ok(vec![]);
        }
        let phrase = words.join(" ");
        let mut values = vec![phrase];
        let mut tests = Vec::new();
        let mut in_title = Vec::new();
        // Dizin en az üç harfli parçaları bilir; kısa sözcükler tek tek bakılarak bulunur.
        let (long, short): (Vec<&str>, Vec<&str>) =
            words.iter().partition(|w| w.chars().count() >= 3);
        for word in &words {
            values.push((*word).into());
            in_title.push(format!("instr(s.title, ?{}) > 0", values.len()));
        }
        for word in &short {
            values.push((*word).into());
            let n = values.len();
            tests.push(format!(
                "(instr(s.title, ?{n}) > 0 OR instr(s.body, ?{n}) > 0)"
            ));
        }
        if !long.is_empty() {
            let phrases: Vec<_> = long
                .iter()
                .map(|w| format!("\"{}\"", w.replace('"', "\"\"")))
                .collect();
            values.push(phrases.join(" AND "));
            tests.push(format!("search MATCH ?{}", values.len()));
        }
        // Tek sözcükte yazıya bakmak gerekmez: dizin eşleştiğini zaten söyledi.
        let in_body = if words.len() > 1 {
            "instr(s.body, ?1) > 0"
        } else {
            "1"
        };
        // Eşzamanlı içerik kendi başına açılmaz; onu gösteren sayfalar bulunur.
        let sql = format!(
            "SELECT host.id, p.id, min(CASE
               WHEN p.kind = 'synced' THEN CASE WHEN {in_body} THEN 5 ELSE 6 END
               WHEN s.title = ?1 THEN 0
               WHEN instr(s.title, ?1) = 1 THEN 1
               WHEN instr(' ' || s.title, ' ' || ?1) > 0 THEN 2
               WHEN instr(s.title, ?1) > 0 THEN 3
               WHEN {all_in_title} THEN 4
               WHEN {in_body} THEN 5
               ELSE 6 END) AS tier
             FROM search s
             JOIN pages p ON p.n = s.rowid
             LEFT JOIN links l ON p.kind = 'synced' AND l.target = p.id
             JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN l.source ELSE p.id END
             WHERE {tests} AND host.trashed_at IS NULL AND host.kind <> 'synced'
             GROUP BY host.id
             ORDER BY tier, host.edited_at DESC, host.id LIMIT {MOST}",
            all_in_title = in_title.join(" AND "),
            tests = tests.join(" AND "),
        );
        let found: Vec<(String, String)> = self
            .db
            .prepare(&sql)?
            .query_map(rusqlite::params_from_iter(values), |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        found
            .into_iter()
            .map(|(id, source)| self.look_inside(id, &source, &words))
            .collect()
    }

    /// Sayfanın ilk satırları.
    pub fn page_start(&self, id: &str) -> Result<Vec<String>> {
        Ok(self.look_inside(id.into(), id, &[])?.lines)
    }

    fn look_inside(&self, id: String, source: &str, words: &[&str]) -> Result<Hit> {
        let row: Option<(String, String)> = self
            .db
            .query_row(
                "SELECT c.text, s.body FROM contents c JOIN pages p ON p.id = c.page
                 JOIN search s ON s.rowid = p.n WHERE c.page = ?1",
                [source],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (text, body) = row.unwrap_or_default();
        // Sadeleştirme satır sonlarını değiştirmez; satır numarası iki metinde de aynıdır.
        let best = body
            .lines()
            .enumerate()
            .map(|(i, line)| (words.iter().filter(|w| line.contains(**w)).count(), i, line))
            .filter(|(count, ..)| *count > 0)
            .reduce(|best, next| if next.0 > best.0 { next } else { best });
        let (at, start) = best.map_or((0, 0), |(_, i, line)| {
            let first = words.iter().filter_map(|w| line.find(w)).min();
            (i, first.map_or(0, |b| line[..b].chars().count()))
        });
        let lines = text
            .lines()
            .skip(at)
            .take(LINES)
            .enumerate()
            .map(|(i, line)| shorten(line, if i == 0 { start } else { 0 }))
            .collect();
        Ok(Hit {
            id,
            lines,
            cut: at > 0,
            inside: best.is_some(),
        })
    }
}

fn shorten(line: &str, around: usize) -> String {
    if line.chars().count() <= LONG_LINE {
        return line.into();
    }
    let from = around.saturating_sub(LONG_LINE / 4);
    let part: String = line.chars().skip(from).take(LONG_LINE).collect();
    format!("{}{part}…", if from > 0 { "…" } else { "" })
}
