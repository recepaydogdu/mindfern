//! Sayfalarda arama: başlık ve yazı, Türkçe harf farkı gözetmeden.

use super::{fold, Result, Store};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};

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

/// "+" ile gelip dokunulmamış örnek sayfa ya da satır. Aramada ve haritada yoktur; kullanıcı
/// değiştirince arayüz işareti kaldırır. Yazısının örnek kısmı dizine zaten girmez.
const NOT_SAMPLE: &str = "coalesce(json_extract(host.style, '$.sample'), 0) = 0";

/// Aramada seçilebilen türler.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum What {
    Page,
    Table,
    Cards,
    Board,
    Sheet,
    Ink,
    Voice,
}

/// Aramayı zaman ve türle daraltır. Sayfa bu arada oluştuysa ya da en son bu arada değiştiyse uyar.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Narrow {
    pub since: Option<i64>,
    /// Bu an dışarıda kalır.
    pub until: Option<i64>,
    pub what: Option<What>,
}

/// İçerikte bu türden bir blok var mı? Yazının içindeki tırnaklar kaçışlı saklandığı için karışmaz.
fn block(kind: &str) -> String {
    format!("instr(k.content, '\"type\":\"{kind}\"') > 0")
}

/// Sayfanın kendisinde ya da gösterdiği eşzamanlı içerikte.
fn holds(kind: &str) -> String {
    let block = block(kind);
    format!(
        "host.kind = 'page' AND (
           EXISTS (SELECT 1 FROM contents k WHERE k.page = host.id AND {block})
           OR EXISTS (SELECT 1 FROM links m JOIN pages q ON q.id = m.target AND q.kind = 'synced'
             JOIN contents k ON k.page = q.id WHERE m.source = host.id AND {block}))"
    )
}

impl What {
    fn test(self) -> String {
        match self {
            Self::Page => "host.kind = 'page'".into(),
            Self::Table => format!("(host.kind = 'database' OR {})", holds("table")),
            Self::Cards => {
                "host.kind = 'database' AND instr(host.views, '\"type\":\"board\"') > 0".into()
            }
            Self::Board => "host.kind = 'board'".into(),
            Self::Sheet => "host.kind = 'sheet'".into(),
            Self::Ink => format!("(host.kind = 'ink' OR {})", holds("ink")),
            Self::Voice => holds("audio"),
        }
    }
}

/// Başlığı geçen ama bağlanmamış sayfa.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Mention {
    pub id: String,
    pub line: String,
    /// Yazı sayfanın kendisinde; `false` ise eşzamanlı bir bloğun içindedir.
    pub own: bool,
}

/// Sayfalardaki işaretlenmemiş bir yapılacak.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenTask {
    /// Göründüğü sayfa.
    pub host: String,
    /// Yazıldığı içerik; eşzamanlı bloktaysa göründüğü sayfadan başkadır.
    pub page: String,
    pub block: String,
    pub text: String,
}

/// Son yazılan, çözülmemiş kenar notu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RecentNote {
    pub id: String,
    pub page: String,
    pub text: String,
    pub created_at: i64,
}

const MOST_MENTIONS: usize = 20;
const MOST_TASKS: i64 = 1000;
/// Bundan uzun sayfada yapılacaklar sayfadaki sırasıyla dizilmez; aramak uzun sürerdi.
const LONG_PAGE: i64 = 200_000;

/// `word`, satırda bütün bir sözcük olarak nerede geçiyor? Baytla sayılır.
fn whole_word(line: &str, word: &str) -> Option<usize> {
    line.match_indices(word).map(|(at, _)| at).find(|at| {
        let before = line[..*at].chars().next_back();
        let after = line[at + word.len()..].chars().next();
        ![before, after]
            .into_iter()
            .flatten()
            .any(char::is_alphanumeric)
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
        let mut query = self.db.prepare(&format!(
            "SELECT host.id, p.kind <> 'synced', s.body, c.text FROM search s
             JOIN pages p ON p.n = s.rowid
             JOIN contents c ON c.page = p.id
             LEFT JOIN links h ON p.kind = 'synced' AND h.target = p.id
             JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN h.source ELSE p.id END
             WHERE search MATCH ?1 AND host.id <> ?2 AND host.trashed_at IS NULL
               AND host.kind <> 'synced' AND host.template = 0 AND {NOT_SAMPLE}
             ORDER BY host.edited_at DESC, host.id",
        ))?;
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

    /// İşaretlenmemiş yapılacaklar, yeni düzenlenen sayfanınkiler başta.
    pub fn open_tasks(&self) -> Result<Vec<OpenTask>> {
        let found = self
            .db
            .prepare(
                // Önce gösterilecek işler seçilir; yalnız onların sayfaları okunup sıraya bakılır.
                "WITH shown AS (
                   SELECT host.id AS host, host.edited_at AS edited, t.page, t.block, t.text FROM tasks t
                   JOIN pages p ON p.id = t.page
                   LEFT JOIN links h ON p.kind = 'synced' AND h.target = p.id
                   JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN h.source ELSE p.id END
                   WHERE t.done = 0 AND trim(t.text) <> '' AND host.trashed_at IS NULL
                     AND host.kind <> 'synced' AND host.template = 0
                   GROUP BY t.page, t.block
                   ORDER BY host.edited_at DESC, host.id, t.block LIMIT ?2)
                 SELECT s.host, s.page, s.block, s.text FROM shown s
                 JOIN contents c ON c.page = s.page
                 ORDER BY s.edited DESC, s.host,
                   CASE WHEN length(c.content) < ?1 THEN instr(c.content, s.block) ELSE 0 END, s.block",
            )?
            .query_map([LONG_PAGE, MOST_TASKS], |r| {
                Ok(OpenTask {
                    host: r.get(0)?,
                    page: r.get(1)?,
                    block: r.get(2)?,
                    text: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

    pub fn recent_notes(&self) -> Result<Vec<RecentNote>> {
        let found = self
            .db
            .prepare(
                "SELECT c.id, c.page, c.text, c.created_at FROM comments c JOIN pages p ON p.id = c.page
                 WHERE c.resolved_at IS NULL AND c.parent IS NULL AND p.trashed_at IS NULL
                 ORDER BY c.created_at DESC, c.id LIMIT 4",
            )?
            .query_map([], |r| {
                Ok(RecentNote {
                    id: r.get(0)?,
                    page: r.get(1)?,
                    text: r.get(2)?,
                    created_at: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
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

    /// Yalnız sayfaların içine bakınca bilinen türlerden bu defterde olanlar.
    pub fn held(&self) -> Result<Vec<What>> {
        let mut found = Vec::new();
        for (what, kind) in [
            (What::Table, "table"),
            (What::Ink, "ink"),
            (What::Voice, "audio"),
        ] {
            let sql = format!(
                "SELECT 1 FROM contents k JOIN pages p ON p.id = k.page
                 WHERE p.kind IN ('page', 'synced') AND p.trashed_at IS NULL AND {} LIMIT 1",
                block(kind)
            );
            if self.db.prepare(&sql)?.exists([])? {
                found.push(what);
            }
        }
        Ok(found)
    }

    /// Bütün sözcükleri içeren sayfalar; önce başlığı eşleşenler, sonra yeni düzenlenenler.
    pub fn search(&self, query: &str) -> Result<Vec<Hit>> {
        self.search_in(query, None)
    }

    /// Daraltılmışsa sözcük olmadan da arar; seçilen zamanda oluşan sayfa oluştuğu günle, öbürleri
    /// değiştiği günle dizilir.
    pub fn search_in(&self, query: &str, narrow: Option<&Narrow>) -> Result<Vec<Hit>> {
        let plain = fold(query);
        let words: Vec<&str> = plain.split_whitespace().collect();
        if words.is_empty() && narrow.is_none() {
            return Ok(vec![]);
        }
        let phrase = words.join(" ");
        let mut values: Vec<rusqlite::types::Value> = vec![phrase.into()];
        let mut only = vec![NOT_SAMPLE.to_owned()];
        let mut order = "host.edited_at".to_owned();
        if let Some(narrow) = narrow {
            if narrow.since.is_some() || narrow.until.is_some() {
                values.push(narrow.since.unwrap_or(0).into());
                values.push(narrow.until.unwrap_or(i64::MAX).into());
                let made = "(host.created_at >= ?2 AND host.created_at < ?3)";
                only.push(format!(
                    "({made} OR (host.edited_at >= ?2 AND host.edited_at < ?3))"
                ));
                order =
                    format!("CASE WHEN {made} THEN host.created_at ELSE host.edited_at END");
            }
            if let Some(what) = narrow.what {
                only.push(format!("({})", what.test()));
            }
        }
        let only = only.join(" AND ");
        if words.is_empty() {
            let sql = format!(
                "SELECT host.id FROM pages host
                 WHERE ?1 = '' AND host.trashed_at IS NULL AND host.kind <> 'synced'
                   AND host.template = 0 AND {only}
                 ORDER BY {order} DESC, host.id LIMIT {MOST}"
            );
            let found: Vec<String> = self
                .db
                .prepare(&sql)?
                .query_map(rusqlite::params_from_iter(values), |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            return found
                .into_iter()
                .map(|id| self.look_inside(id.clone(), &id, &[]))
                .collect();
        }
        let mut tests = Vec::new();
        let mut in_title = Vec::new();
        // Dizin en az üç harfli parçaları bilir; kısa sözcükler tek tek bakılarak bulunur.
        let (long, short): (Vec<&str>, Vec<&str>) =
            words.iter().partition(|w| w.chars().count() >= 3);
        for word in &words {
            values.push((*word).to_owned().into());
            in_title.push(format!("instr(s.title, ?{}) > 0", values.len()));
        }
        for word in &short {
            values.push((*word).to_owned().into());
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
            values.push(phrases.join(" AND ").into());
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
             WHERE {tests} AND host.trashed_at IS NULL AND host.kind <> 'synced' AND {only}
             GROUP BY host.id
             ORDER BY tier, {order} DESC, host.id LIMIT {MOST}",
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

    /// Arama dizininin içi tutarlı mı? Büyük arşivde bir saniye kadar sürer.
    pub fn search_is_sound(&self) -> Result<bool> {
        let health: rusqlite::Result<String> =
            self.db
                .query_row("PRAGMA quick_check(search)", [], |r| r.get(0));
        Ok(health.is_ok_and(|health| health == "ok"))
    }

    /// Bozulan arama dizinini notlardan baştan kurar.
    pub fn rebuild_search(&mut self) -> Result<()> {
        let tx = self.db.transaction()?;
        let sql: String = tx.query_row(
            "SELECT sql FROM sqlite_schema WHERE name = 'search'",
            [],
            |r| r.get(0),
        )?;
        tx.execute_batch("DROP TABLE search")?;
        tx.execute_batch(&sql)?;
        {
            let mut pages = tx.prepare(
                "SELECT n, title, coalesce(text, '') FROM pages LEFT JOIN contents ON page = id",
            )?;
            let mut add =
                tx.prepare("INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)")?;
            let mut rows = pages.query([])?;
            while let Some(row) = rows.next()? {
                let (n, title, text): (i64, String, String) =
                    (row.get(0)?, row.get(1)?, row.get(2)?);
                add.execute(rusqlite::params![n, fold(&title), fold(&text)])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Notların kaçıncı değişiklikte olduğu.
    pub fn rev(&self) -> Result<i64> {
        Ok(self.db.query_row(
            "SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'rev'",
            [],
            |r| r.get(0),
        )?)
    }

    /// Aramada bulunabilen içerikler ve son değişiklikleri; çöptekiler yoktur.
    pub fn sources(&self) -> Result<Vec<(String, [i64; 2])>> {
        let found = self
            .db
            .prepare(&format!(
                "SELECT p.id, p.rev, p.changed_at FROM pages p
                 LEFT JOIN links l ON p.kind = 'synced' AND l.target = p.id
                 JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN l.source ELSE p.id END
                 WHERE host.trashed_at IS NULL AND host.kind <> 'synced' AND {NOT_SAMPLE}
                 GROUP BY p.id ORDER BY max(host.edited_at) DESC, p.id",
            ))?
            .query_map([], |r| Ok((r.get(0)?, [r.get(1)?, r.get(2)?])))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

    /// İçeriğin göründüğü, çöpte olmayan sayfalar.
    pub fn hosts_of(&self, id: &str) -> Result<Vec<String>> {
        let found = self
            .db
            .prepare(
                "SELECT DISTINCT host.id FROM pages p
                 LEFT JOIN links l ON p.kind = 'synced' AND l.target = p.id
                 JOIN pages host ON host.id = CASE WHEN p.kind = 'synced' THEN l.source ELSE p.id END
                 WHERE p.id = ?1 AND host.trashed_at IS NULL AND host.kind <> 'synced'
                 ORDER BY host.edited_at DESC, host.id",
            )?
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(found)
    }

    pub fn title_and_text(&self, id: &str) -> Result<(String, String)> {
        let found = self
            .db
            .query_row(
                "SELECT title, coalesce(text, '') FROM pages LEFT JOIN contents ON page = id WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        Ok(found.unwrap_or_default())
    }

    /// Verilen satırdan başlayan birkaç satır.
    pub fn lines_from(&self, id: String, source: &str, line: usize) -> Result<Hit> {
        let (_, text) = self.title_and_text(source)?;
        let lines = text.lines().skip(line).take(LINES);
        Ok(Hit {
            id,
            lines: lines.map(|line| shorten(line, 0)).collect(),
            cut: line > 0,
            inside: true,
        })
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
