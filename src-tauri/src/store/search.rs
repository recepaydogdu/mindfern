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

/// Başlığı geçen ama bağlanmamış sayfa.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Mention {
    pub id: String,
    pub line: String,
    /// Yazı sayfanın kendisinde; `false` ise eşzamanlı bir bloğun içindedir.
    pub own: bool,
}

const MOST_MENTIONS: usize = 20;

/// `word`, satırda bütün bir sözcük olarak nerede geçiyor? Baytla sayılır.
fn whole_word(line: &str, word: &str) -> Option<usize> {
    line.match_indices(word).map(|(at, _)| at).find(|at| {
        let before = line[..*at].chars().next_back();
        let after = line[at + word.len()..].chars().next();
        ![before, after].into_iter().flatten().any(char::is_alphanumeric)
    })
}

impl Store {
    /// Bu sayfaya bağlantı veren sayfalar, yeni düzenlenen başta.
    pub fn links_to(&self, id: &str) -> Result<Vec<String>> {
        let found = self
            .db
            .prepare(
                "SELECT host.id FROM links l
                 JOIN pages p ON p.id = l.source
                 LEFT JOIN links h ON p.kind = 'synced' AND h.target = p.id
                 JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN h.source ELSE p.id END
                 WHERE l.target = ?1 AND host.id <> ?1
                   AND host.trashed_at IS NULL AND host.kind <> 'synced'
                 GROUP BY host.id ORDER BY host.edited_at DESC, host.id",
            )?
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

    /// Bu sayfanın adı geçen ama ona bağlanmamış sayfalar.
    pub fn mentions_of(&self, id: &str) -> Result<Vec<Mention>> {
        let title: Option<String> = self
            .db
            .query_row("SELECT title FROM pages WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        let word = fold(title.unwrap_or_default().trim());
        // Çok kısa ad her yerde geçer; dizin de üç harften kısasını bilmez.
        if word.chars().count() < 3 {
            return Ok(vec![]);
        }
        let linked = self.links_to(id)?;
        let mut query = self.db.prepare(
            "SELECT host.id, p.kind <> 'synced', s.body, c.text FROM search s
             JOIN pages p ON p.n = s.rowid
             JOIN contents c ON c.page = p.id
             LEFT JOIN links h ON p.kind = 'synced' AND h.target = p.id
             JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN h.source ELSE p.id END
             WHERE search MATCH ?1 AND host.id <> ?2 AND host.trashed_at IS NULL
               AND host.kind <> 'synced' AND host.template = 0
             ORDER BY host.edited_at DESC, host.id",
        )?;
        let phrase = format!("body : \"{}\"", word.replace('"', "\"\""));
        let mut rows = query.query([phrase.as_str(), id])?;
        let mut found: Vec<Mention> = Vec::new();
        while let Some(row) = rows.next()? {
            let host: String = row.get(0)?;
            if linked.contains(&host) || found.iter().any(|m| m.id == host) {
                continue;
            }
            let (body, text): (String, String) = (row.get(2)?, row.get(3)?);
            let Some((n, at)) = body
                .lines()
                .enumerate()
                .find_map(|(n, line)| Some((n, line[..whole_word(line, &word)?].chars().count())))
            else {
                continue;
            };
            found.push(Mention {
                id: host,
                line: shorten(text.lines().nth(n).unwrap_or_default(), at),
                own: row.get(1)?,
            });
            if found.len() == MOST_MENTIONS {
                break;
            }
        }
        Ok(found)
    }

    /// Çöpte olmayan sayfaların arasındaki bütün bağlantılar.
    pub fn graph(&self) -> Result<Vec<(String, String)>> {
        let found = self
            .db
            .prepare(
                "SELECT source, target FROM links
                 JOIN pages a ON a.id = source JOIN pages b ON b.id = target
                 WHERE a.trashed_at IS NULL AND b.trashed_at IS NULL AND source <> target
                 ORDER BY source, target",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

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
