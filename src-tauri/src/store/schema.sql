-- Sürüm 1. Her kayıtta değişiklik numarası (rev), zamanı ve cihazı tutulur;
-- senkron eklendiğinde tabloların değişmesi gerekmez.

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO meta VALUES ('device', lower(hex(randomblob(8)))), ('rev', '0');

-- Sayfa, veritabanı, satır, tahta ve hesap tablosu aynı türden kayıttır.
-- n: arama dizininin bağlandığı kalıcı numara.
CREATE TABLE pages (
  n INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'page',
  title TEXT NOT NULL DEFAULT '',
  icon TEXT,
  cover TEXT,
  parent TEXT,
  position TEXT NOT NULL DEFAULT 'a0',
  props TEXT,
  fields TEXT,
  views TEXT,
  style TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  template INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  edited_at INTEGER NOT NULL DEFAULT 0,
  trashed_at INTEGER,
  rev INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX pages_parent ON pages (parent);

-- İçerik ayrı durur: sayfa ağacı açılırken bütün metinler okunmaz.
CREATE TABLE contents (
  page TEXT PRIMARY KEY REFERENCES pages (id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  text TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE links (
  source TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  PRIMARY KEY (source, target)
) WITHOUT ROWID;
CREATE INDEX links_target ON links (target);

CREATE TABLE tasks (
  page TEXT NOT NULL REFERENCES pages (id) ON DELETE CASCADE,
  block TEXT NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL,
  PRIMARY KEY (page, block)
) WITHOUT ROWID;

CREATE VIRTUAL TABLE search USING fts5 (title, body, tokenize = 'trigram');

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL DEFAULT '' REFERENCES pages (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  parent TEXT,
  anchor TEXT,
  text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  resolved_at INTEGER,
  rev INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;
CREATE INDEX comments_page ON comments (page);

CREATE TABLE versions (
  id TEXT PRIMARY KEY,
  page TEXT NOT NULL DEFAULT '' REFERENCES pages (id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT 'null',
  created_at INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;
CREATE INDEX versions_page ON versions (page, created_at);

CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  page TEXT,
  messages TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL DEFAULT 0,
  edited_at INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;

CREATE TABLE settings (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT 'null',
  rev INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;

-- Dosyanın kendisi files/ klasöründe, içeriğinin özetiyle adlandırılır.
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Kalıcı silinen kayıtların izi.
CREATE TABLE erased (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  changed_at INTEGER NOT NULL,
  device TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
