//! Lyrics cache in SQLite (PROMPT.md §5.2): `%APPDATA%\Nocturne\nocturne.db`.
//!
//! One row per song version: the lyrics key (clean title + primary artist)
//! plus the track length, so a radio edit and an extended mix keep separate
//! timings. A lookup takes the row whose length is within 3 s, because
//! players refine the length mid-song (probe finding D). Songs LRCLIB doesn't
//! have are remembered for 24 h so they aren't asked for on every play.
//! Per-song sync offsets live in `offsets`.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, Row, params};

/// Lengths closer than this are the same version of a song.
pub const DURATION_TOLERANCE_MS: i64 = 3_000;
/// How long a "LRCLIB doesn't have it" answer is trusted.
pub const NOT_FOUND_TTL_MS: i64 = 24 * 60 * 60 * 1_000;

#[derive(Clone, Debug, PartialEq)]
pub struct CacheEntry {
    pub lyrics_key: String,
    /// The playing track's length; 0 when it wasn't known.
    pub duration_ms: i64,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub lrclib_id: Option<i64>,
    pub synced_lrc: Option<String>,
    pub plain: Option<String>,
    pub instrumental: bool,
    /// `false` records that LRCLIB had nothing (trusted for 24 h).
    pub found: bool,
    pub fetched_at_ms: i64,
}

pub struct Cache {
    conn: Mutex<Connection>,
}

impl Cache {
    /// Opens (and creates or upgrades) the cache file.
    pub fn open(path: &Path) -> rusqlite::Result<Cache> {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        Self::init(Connection::open(path)?)
    }

    /// A throwaway cache, for tests and as a fallback if the file can't open.
    pub fn open_in_memory() -> rusqlite::Result<Cache> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> rusqlite::Result<Cache> {
        let version: i64 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version < 1 {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS tracks (
                     lyrics_key    TEXT    NOT NULL,
                     duration_ms   INTEGER NOT NULL DEFAULT 0,
                     title         TEXT    NOT NULL,
                     artist        TEXT    NOT NULL,
                     album         TEXT,
                     lrclib_id     INTEGER,
                     synced_lrc    TEXT,
                     plain         TEXT,
                     instrumental  INTEGER NOT NULL DEFAULT 0,
                     found         INTEGER NOT NULL,
                     fetched_at_ms INTEGER NOT NULL,
                     PRIMARY KEY (lyrics_key, duration_ms)
                 );
                 CREATE TABLE IF NOT EXISTS offsets (
                     lyrics_key TEXT PRIMARY KEY,
                     offset_ms  INTEGER NOT NULL
                 );
                 PRAGMA user_version = 1;",
            )?;
        }
        Ok(Cache {
            conn: Mutex::new(conn),
        })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic elsewhere can't leave SQLite half-written; keep going.
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The closest stored version within 3 s (any length if unknown).
    /// Expired "not found" answers count as a miss.
    pub fn get(
        &self,
        key: &str,
        duration_ms: Option<i64>,
        now_ms: i64,
    ) -> rusqlite::Result<Option<CacheEntry>> {
        let duration = duration_ms.unwrap_or(0);
        let entry = self
            .conn()
            .query_row(
                "SELECT lyrics_key, duration_ms, title, artist, album, lrclib_id, synced_lrc,
                        plain, instrumental, found, fetched_at_ms
                   FROM tracks
                  WHERE lyrics_key = ?1
                    AND (?2 = 0 OR duration_ms = 0 OR ABS(duration_ms - ?2) <= ?3)
                  ORDER BY found DESC, CASE WHEN ?2 = 0 THEN 0 ELSE ABS(duration_ms - ?2) END
                  LIMIT 1",
                params![key, duration, DURATION_TOLERANCE_MS],
                entry_from_row,
            )
            .optional()?;
        Ok(entry.filter(|e| e.found || now_ms - e.fetched_at_ms < NOT_FOUND_TTL_MS))
    }

    pub fn put(&self, e: &CacheEntry) -> rusqlite::Result<()> {
        self.conn().execute(
            "INSERT OR REPLACE INTO tracks
                 (lyrics_key, duration_ms, title, artist, album, lrclib_id, synced_lrc, plain,
                  instrumental, found, fetched_at_ms)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                e.lyrics_key,
                e.duration_ms,
                e.title,
                e.artist,
                e.album,
                e.lrclib_id,
                e.synced_lrc,
                e.plain,
                e.instrumental,
                e.found,
                e.fetched_at_ms
            ],
        )?;
        Ok(())
    }

    /// The song's sync offset in ms (0 if never set).
    pub fn offset(&self, key: &str) -> rusqlite::Result<i64> {
        Ok(self
            .conn()
            .query_row(
                "SELECT offset_ms FROM offsets WHERE lyrics_key = ?1",
                params![key],
                |row| row.get(0),
            )
            .optional()?
            .unwrap_or(0))
    }

    /// Saves the song's sync offset; 0 removes it.
    pub fn set_offset(&self, key: &str, offset_ms: i64) -> rusqlite::Result<()> {
        let conn = self.conn();
        if offset_ms == 0 {
            conn.execute("DELETE FROM offsets WHERE lyrics_key = ?1", params![key])?;
        } else {
            conn.execute(
                "INSERT OR REPLACE INTO offsets (lyrics_key, offset_ms) VALUES (?1, ?2)",
                params![key, offset_ms],
            )?;
        }
        Ok(())
    }
}

fn entry_from_row(row: &Row<'_>) -> rusqlite::Result<CacheEntry> {
    Ok(CacheEntry {
        lyrics_key: row.get(0)?,
        duration_ms: row.get(1)?,
        title: row.get(2)?,
        artist: row.get(3)?,
        album: row.get(4)?,
        lrclib_id: row.get(5)?,
        synced_lrc: row.get(6)?,
        plain: row.get(7)?,
        instrumental: row.get(8)?,
        found: row.get(9)?,
        fetched_at_ms: row.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * 60 * 1_000;

    fn entry(key: &str, duration_ms: i64, found: bool, at: i64) -> CacheEntry {
        CacheEntry {
            lyrics_key: key.into(),
            duration_ms,
            title: "Song".into(),
            artist: "Artist".into(),
            album: None,
            lrclib_id: found.then_some(42),
            synced_lrc: found.then(|| "[00:01.00]hello".into()),
            plain: None,
            instrumental: false,
            found,
            fetched_at_ms: at,
        }
    }

    #[test]
    fn finds_the_same_version_within_three_seconds() {
        let cache = Cache::open_in_memory().unwrap();
        cache.put(&entry("k", 171_000, true, 0)).unwrap();
        // The player refined 171.000 s to 170.813 s mid-song.
        assert!(cache.get("k", Some(170_813), 0).unwrap().is_some());
        assert!(cache.get("k", Some(173_900), 0).unwrap().is_some());
        assert!(cache.get("k", Some(174_100), 0).unwrap().is_none());
        // Length unknown: any version will do.
        assert!(cache.get("k", None, 0).unwrap().is_some());
        assert!(cache.get("other", Some(171_000), 0).unwrap().is_none());
    }

    #[test]
    fn keeps_versions_apart_and_picks_the_closest() {
        let cache = Cache::open_in_memory().unwrap();
        cache.put(&entry("k", 210_000, true, 0)).unwrap();
        let mut extended = entry("k", 240_000, true, 0);
        extended.lrclib_id = Some(99);
        cache.put(&extended).unwrap();
        assert_eq!(
            cache.get("k", Some(239_000), 0).unwrap().unwrap().lrclib_id,
            Some(99)
        );
        assert_eq!(
            cache.get("k", Some(211_000), 0).unwrap().unwrap().lrclib_id,
            Some(42)
        );
    }

    #[test]
    fn not_found_answers_expire_after_a_day() {
        let cache = Cache::open_in_memory().unwrap();
        cache.put(&entry("k", 200_000, false, 0)).unwrap();
        let hit = cache.get("k", Some(200_000), 23 * HOUR).unwrap().unwrap();
        assert!(!hit.found);
        assert!(cache.get("k", Some(200_000), 25 * HOUR).unwrap().is_none());
    }

    #[test]
    fn a_found_version_beats_a_not_found_one() {
        let cache = Cache::open_in_memory().unwrap();
        cache.put(&entry("k", 200_000, false, 0)).unwrap();
        cache.put(&entry("k", 202_000, true, 0)).unwrap();
        assert!(cache.get("k", Some(200_000), 0).unwrap().unwrap().found);
    }

    #[test]
    fn offsets_default_to_zero_and_persist() {
        let cache = Cache::open_in_memory().unwrap();
        assert_eq!(cache.offset("k").unwrap(), 0);
        cache.set_offset("k", -250).unwrap();
        assert_eq!(cache.offset("k").unwrap(), -250);
        cache.set_offset("k", 0).unwrap();
        assert_eq!(cache.offset("k").unwrap(), 0);
    }

    #[test]
    fn reopening_a_file_keeps_its_rows() {
        let dir = std::env::temp_dir().join(format!("nocturne-cache-test-{}", std::process::id()));
        let path = dir.join("nested").join("test.db");
        {
            let cache = Cache::open(&path).unwrap();
            cache.put(&entry("k", 200_000, true, 0)).unwrap();
        }
        let cache = Cache::open(&path).unwrap();
        assert!(cache.get("k", Some(200_000), 0).unwrap().is_some());
        drop(cache);
        let _ = std::fs::remove_dir_all(dir);
    }
}
