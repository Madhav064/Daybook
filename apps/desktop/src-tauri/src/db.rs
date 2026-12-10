//! The app's single connection to `daybook.db`.
//!
//! Both windows (main and widget) used to call `Database.load()` themselves.
//! tauri-plugin-sql opens a new pool of up to 10 connections on every `load`,
//! so the file had several connections writing and checkpointing at once. On
//! the SQLite version bundled before (3.46.0), that is exactly the setup that can
//! hit SQLite's "WAL-reset" bug (fixed in 3.51.3), which silently drops pages
//! of a transaction. On 2026-12-04 it lost two pages of the `items` table while
//! its id index kept them: `integrity_check` then reported "wrong # of entries
//! in index" and upserts for those ids hit the conflict branch and saved nothing.
//!
//! So now:
//! - SQLite is new enough to have the fix (see `libsqlite3-sys` in Cargo.toml).
//! - The app opens the file once, here, with exactly one connection that stays
//!   open, and registers it with the plugin. The windows only use it
//!   (`Database.get`); they can no longer load or close their own.
//! - Every start runs `PRAGMA integrity_check`. If it fails, the files are
//!   backed up, the tables are rebuilt from their rows, and the sync position
//!   is reset so anything lost is downloaded from the server again.
//!
//! On 2026-12-09 a damaged file also had the same id in two rows (an index that
//! has lost entries lets an upsert insert a second row). `REINDEX` refuses
//! that ("UNIQUE constraint failed"), so the old repair gave up before it reset
//! the sync position. The repair now copies the rows into fresh tables, keeping
//! the newest copy of each item, and resets the sync position whatever happens.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_sql::{DbInstances, DbPool};
use tokio::sync::OnceCell;

/// The name the windows pass to `Database.get()`.
pub const DB_NAME: &str = "sqlite:daybook.db";
const FILE_NAME: &str = "daybook.db";
/// Must match `CURSOR_KEY` in packages/core/src/sync.ts.
const SYNC_CURSOR_KEY: &str = "sync.cursor";
/// Must match `PUSHED_KEY` in packages/core/src/sync.ts.
const SYNC_PUSHED_KEY: &str = "sync.lastPushed";
const HEALTH_LOG: &str = "db-health.log";

static OPENED: OnceCell<Result<(), String>> = OnceCell::const_new();

/// Called by each window before it touches the database. The first call opens
/// and checks the file; every other call waits for that and gets the same result.
#[tauri::command]
pub async fn open_db<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    OPENED.get_or_init(|| open_and_register(app)).await.clone()
}

async fn open_and_register<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(FILE_NAME);

    let pool = open(&path).await.map_err(|e| format!("opening {}: {e}", path.display()))?;
    match check_and_repair(&pool, &path).await {
        Ok(Health::Ok) => {}
        Ok(report) => log_loudly(&dir, &report.describe()),
        // Don't keep the app from starting: the data is also on the sync server.
        Err(e) => log_loudly(&dir, &format!("repair could not run: {e}")),
    }

    let instances = app.state::<DbInstances>();
    instances.0.write().await.insert(DB_NAME.to_string(), DbPool::Sqlite(pool));
    Ok(())
}

/// One connection, kept open for the life of the app.
pub async fn open(path: &Path) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(10));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .min_connections(1)
        .idle_timeout(None)
        .max_lifetime(None)
        .connect_with(options)
        .await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, hlc TEXT NOT NULL, data TEXT NOT NULL)")
        .execute(&pool)
        .await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        .execute(&pool)
        .await?;
    Ok(pool)
}

#[derive(Debug, PartialEq)]
pub enum Health {
    Ok,
    /// `integrity_check` failed, and passed again after rebuilding the tables.
    Repaired { problems: Vec<String>, backup: Option<PathBuf> },
    /// `integrity_check` still fails after rebuilding (or the rebuild failed).
    StillBroken { problems: Vec<String>, after: Vec<String>, backup: Option<PathBuf> },
}

impl Health {
    fn describe(&self) -> String {
        let backup = |b: &Option<PathBuf>| match b {
            Some(p) => format!("backup of the damaged files: {}", p.display()),
            None => "could not back up the damaged files".into(),
        };
        match self {
            Health::Ok => "integrity check ok".into(),
            Health::Repaired { problems, backup: b } => format!(
                "DATABASE WAS DAMAGED and its tables have been rebuilt. The sync position was reset, so \
                 everything is sent and downloaded again.\n  problems: {}\n  {}",
                problems.join(" | "),
                backup(b)
            ),
            Health::StillBroken { problems, after, backup: b } => format!(
                "DATABASE IS DAMAGED and rebuilding did not fix it. The sync position was reset.\n  \
                 problems: {}\n  after rebuilding: {}\n  {}",
                problems.join(" | "),
                after.join(" | "),
                backup(b)
            ),
        }
    }
}

async fn integrity_problems(pool: &SqlitePool) -> Result<Vec<String>, sqlx::Error> {
    let rows: Vec<(String,)> = sqlx::query_as("PRAGMA integrity_check(50)").fetch_all(pool).await?;
    let lines: Vec<String> = rows.into_iter().map(|(s,)| s).collect();
    Ok(if lines == ["ok"] { Vec::new() } else { lines })
}

/// Checks the file and, if it's damaged, backs it up and rebuilds the tables.
///
/// The damage seen so far is an index that disagrees with its table: it lists
/// rows the table no longer has, or misses rows the table does have (and then
/// an upsert adds a second row with the same id). Copying the rows into fresh
/// tables fixes both, but rows that were lost are still gone locally. So the
/// sync position is reset: the next sync sends every item and downloads every
/// item again, and merging keeps the newest copy of each.
pub async fn check_and_repair(pool: &SqlitePool, path: &Path) -> Result<Health, sqlx::Error> {
    let problems = match integrity_problems(pool).await {
        Ok(p) if p.is_empty() => return Ok(Health::Ok),
        Ok(p) => p,
        Err(e) => vec![format!("integrity check could not run: {e}")],
    };
    let backup = back_up(pool, path).await;
    let rebuilt = rebuild(pool).await;
    // Even if the rebuild failed, a full sync is the best chance of getting back what was lost.
    if rebuilt.is_err() {
        let _ = sqlx::query("DELETE FROM meta WHERE key IN ($1, $2)")
            .bind(SYNC_CURSOR_KEY)
            .bind(SYNC_PUSHED_KEY)
            .execute(pool)
            .await;
    }
    let after = match rebuilt {
        Ok(()) => integrity_problems(pool).await.unwrap_or_else(|e| vec![format!("integrity check: {e}")]),
        Err(e) => vec![format!("rebuild failed: {e}")],
    };
    Ok(if after.is_empty() {
        Health::Repaired { problems, backup }
    } else {
        Health::StillBroken { problems, after, backup }
    })
}

/// Copies every row into new tables (reading the tables themselves, never
/// their indexes), keeps the newest copy of each item, and drops the sync
/// position. One transaction: either all of it happens or none of it.
async fn rebuild(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    for sql in [
        "DROP TABLE IF EXISTS items_rebuilt",
        "CREATE TABLE items_rebuilt (id TEXT PRIMARY KEY, hlc TEXT NOT NULL, data TEXT NOT NULL)",
        // Oldest first, and a later copy of the same id replaces an earlier one,
        // so the newest copy wins. (`WHERE true` lets SQLite read the ON CONFLICT.)
        "INSERT INTO items_rebuilt (id, hlc, data)
           SELECT id, hlc, data FROM items NOT INDEXED WHERE true ORDER BY hlc
           ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data",
        "DROP TABLE items",
        "ALTER TABLE items_rebuilt RENAME TO items",
        "DROP TABLE IF EXISTS meta_rebuilt",
        "CREATE TABLE meta_rebuilt (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        "INSERT INTO meta_rebuilt (key, value)
           SELECT key, value FROM meta NOT INDEXED WHERE true
           ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        "DROP TABLE meta",
        "ALTER TABLE meta_rebuilt RENAME TO meta",
    ] {
        sqlx::query(sql).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM meta WHERE key IN ($1, $2)")
        .bind(SYNC_CURSOR_KEY)
        .bind(SYNC_PUSHED_KEY)
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

/// Copies the damaged files next to the original, for a closer look later.
async fn back_up(pool: &SqlitePool, path: &Path) -> Option<PathBuf> {
    // Put everything from the WAL into the main file first, so one file is
    // enough. (If that fails, the -wal copy below still has it.)
    let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(pool).await;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let dir = path.parent()?.join(format!("damaged-{stamp}"));
    std::fs::create_dir_all(&dir).ok()?;
    let name = path.file_name()?.to_string_lossy().into_owned();
    std::fs::copy(path, dir.join(&name)).ok()?;
    let wal = path.with_file_name(format!("{name}-wal"));
    if wal.exists() {
        let _ = std::fs::copy(&wal, dir.join(format!("{name}-wal")));
    }
    Some(dir)
}

/// Release builds have no console, so this also goes to a file next to the database.
fn log_loudly(dir: &Path, message: &str) {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let line = format!("[{stamp}] daybook.db: {message}\n");
    eprintln!("{line}");
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(HEALTH_LOG)) {
        let _ = f.write_all(line.as_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: usize = 4096;

    /// A scratch folder, deleted again when the test ends.
    struct TempDir(PathBuf);

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    impl std::ops::Deref for TempDir {
        type Target = Path;
        fn deref(&self) -> &Path {
            &self.0
        }
    }

    fn temp_dir(name: &str) -> TempDir {
        let dir = std::env::temp_dir().join(format!("daybook-db-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }

    async fn upsert(pool: &SqlitePool, id: &str, data: &str) -> u64 {
        try_upsert(pool, id, data).await.unwrap()
    }

    async fn try_upsert(pool: &SqlitePool, id: &str, data: &str) -> Result<u64, sqlx::Error> {
        Ok(sqlx::query(
            "INSERT INTO items (id, hlc, data) VALUES ($1, $2, $3)
             ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data",
        )
        .bind(id)
        .bind("0001-0000-test")
        .bind(data)
        .execute(pool)
        .await?
        .rows_affected())
    }

    async fn count(pool: &SqlitePool, id: &str) -> i64 {
        // NOT INDEXED: read the table itself, not the (possibly stale) id index.
        sqlx::query_as::<_, (i64,)>("SELECT count(*) FROM items NOT INDEXED WHERE id = $1")
            .bind(id)
            .fetch_one(pool)
            .await
            .unwrap()
            .0
    }

    /// Recreates the damage found on 2026-12-04: a write to the `items` table
    /// page is lost while the matching write to its id index is kept.
    async fn damaged_db(dir: &Path) -> PathBuf {
        let path = dir.join(FILE_NAME);
        let pool = open(&path).await.unwrap();
        sqlx::query("INSERT INTO meta (key, value) VALUES ('sync.cursor', '77')").execute(&pool).await.unwrap();
        upsert(&pool, "a", "first").await;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&pool).await.unwrap();
        let table_root = page_of(&pool, "items").await;
        let old_table_page = read_page(&path, table_root);
        upsert(&pool, "lost", "second").await;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&pool).await.unwrap();
        pool.close().await;
        // Put the table page back as it was before "lost" was inserted.
        write_page(&path, table_root, &old_table_page);
        path
    }

    async fn page_of(pool: &SqlitePool, name: &str) -> usize {
        sqlx::query_as::<_, (i64,)>("SELECT rootpage FROM sqlite_master WHERE name = $1")
            .bind(name)
            .fetch_one(pool)
            .await
            .unwrap()
            .0 as usize
    }

    fn read_page(path: &Path, page: usize) -> Vec<u8> {
        std::fs::read(path).unwrap()[(page - 1) * PAGE..page * PAGE].to_vec()
    }

    fn write_page(path: &Path, page: usize, bytes: &[u8]) {
        let mut all = std::fs::read(path).unwrap();
        all[(page - 1) * PAGE..page * PAGE].copy_from_slice(bytes);
        std::fs::write(path, all).unwrap();
    }

    #[tokio::test]
    async fn healthy_database_is_left_alone() {
        let dir = temp_dir("healthy");
        let path = dir.join(FILE_NAME);
        let pool = open(&path).await.unwrap();
        upsert(&pool, "a", "x").await;
        assert_eq!(check_and_repair(&pool, &path).await.unwrap(), Health::Ok);
        pool.close().await;
        assert!(!std::fs::read_dir(&*dir).unwrap().any(|e| e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("damaged-")));
    }

    #[tokio::test]
    async fn stale_index_entry_swallows_upserts_until_repaired() {
        let dir = temp_dir("repair");
        let path = damaged_db(&dir).await;
        let pool = open(&path).await.unwrap();

        // The save can't store the row. SQLite 3.46 (what users had) took the
        // conflict branch, updated nothing and reported success; newer SQLite
        // notices and returns SQLITE_CORRUPT. Either way, nothing is stored.
        assert_eq!(count(&pool, "lost").await, 0);
        match try_upsert(&pool, "lost", "third").await {
            Ok(_) => {}
            Err(sqlx::Error::Database(e)) if e.message().contains("malformed") => {}
            Err(e) => panic!("unexpected error: {e}"),
        }
        assert_eq!(count(&pool, "lost").await, 0, "the damaged index should swallow the upsert");

        let health = check_and_repair(&pool, &path).await.unwrap();
        let Health::Repaired { problems, backup } = health else { panic!("expected a repair, got {health:?}") };
        assert!(problems.iter().any(|p| p.contains("wrong # of entries in index")), "{problems:?}");
        assert!(backup.unwrap().join(FILE_NAME).exists());

        // Saving works again, and the next sync downloads everything.
        upsert(&pool, "lost", "fourth").await;
        assert_eq!(count(&pool, "lost").await, 1);
        let cursor: Option<(String,)> = sqlx::query_as("SELECT value FROM meta WHERE key = 'sync.cursor'")
            .fetch_optional(&pool)
            .await
            .unwrap();
        assert_eq!(cursor, None);
        assert_eq!(check_and_repair(&pool, &path).await.unwrap(), Health::Ok);
        pool.close().await;
    }

    /// Recreates the damage found on 2026-12-09: the id index loses an entry
    /// its table still has, so the next save of that id adds a second row.
    async fn duplicated_db(dir: &Path) -> PathBuf {
        let path = dir.join(FILE_NAME);
        let pool = open(&path).await.unwrap();
        for (k, v) in [("deviceId", "dev1"), ("sync.cursor", "41"), ("sync.lastPushed", "0005-0000-x")] {
            sqlx::query("INSERT INTO meta (key, value) VALUES ($1, $2)").bind(k).bind(v).execute(&pool).await.unwrap();
        }
        upsert_at(&pool, "a", "0001-0000-x", "a1").await;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&pool).await.unwrap();
        let index_root = page_of(&pool, "sqlite_autoindex_items_1").await;
        let old_index_page = read_page(&path, index_root);
        upsert_at(&pool, "b", "0002-0000-x", "b-old").await;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&pool).await.unwrap();
        pool.close().await;
        // Put the index page back as it was before "b" was inserted.
        write_page(&path, index_root, &old_index_page);

        // The index can't find "b", so saving it again adds a second row.
        let pool = open(&path).await.unwrap();
        upsert_at(&pool, "b", "0003-0000-x", "b-new").await;
        assert_eq!(count(&pool, "b").await, 2, "expected the damage to duplicate b");
        pool.close().await;
        path
    }

    async fn upsert_at(pool: &SqlitePool, id: &str, hlc: &str, data: &str) {
        sqlx::query(
            "INSERT INTO items (id, hlc, data) VALUES ($1, $2, $3)
             ON CONFLICT(id) DO UPDATE SET hlc = excluded.hlc, data = excluded.data",
        )
        .bind(id)
        .bind(hlc)
        .bind(data)
        .execute(pool)
        .await
        .unwrap();
    }

    async fn meta(pool: &SqlitePool, key: &str) -> Option<String> {
        sqlx::query_as::<_, (String,)>("SELECT value FROM meta WHERE key = $1")
            .bind(key)
            .fetch_optional(pool)
            .await
            .unwrap()
            .map(|r| r.0)
    }

    #[tokio::test]
    async fn duplicate_rows_are_merged_and_sync_starts_over() {
        let dir = temp_dir("duplicates");
        let path = duplicated_db(&dir).await;
        let pool = open(&path).await.unwrap();

        // This is what made the old repair give up.
        let reindex = sqlx::query("REINDEX").execute(&pool).await;
        assert!(reindex.is_err_and(|e| e.to_string().contains("UNIQUE")), "REINDEX should refuse duplicates");

        let health = check_and_repair(&pool, &path).await.unwrap();
        assert!(matches!(health, Health::Repaired { .. }), "{health:?}");

        // One row per id, and the newest copy won.
        assert_eq!(count(&pool, "b").await, 1);
        assert_eq!(count(&pool, "a").await, 1);
        let (hlc, data): (String, String) =
            sqlx::query_as("SELECT hlc, data FROM items WHERE id = 'b'").fetch_one(&pool).await.unwrap();
        assert_eq!((hlc.as_str(), data.as_str()), ("0003-0000-x", "b-new"));

        // The next sync sends and downloads everything; this device keeps its id.
        assert_eq!(meta(&pool, "sync.cursor").await, None);
        assert_eq!(meta(&pool, "sync.lastPushed").await, None);
        assert_eq!(meta(&pool, "deviceId").await.as_deref(), Some("dev1"));

        // Saving works normally again, and the file stays healthy after a reopen.
        upsert_at(&pool, "b", "0004-0000-x", "b-newer").await;
        assert_eq!(count(&pool, "b").await, 1);
        pool.close().await;
        let pool = open(&path).await.unwrap();
        assert_eq!(check_and_repair(&pool, &path).await.unwrap(), Health::Ok);
        pool.close().await;
    }

    /// Runs the startup check on a copy of a real damaged file:
    /// `DAYBOOK_DAMAGED_DB=path\to\daybook.db cargo test --lib -- --ignored`
    /// (a `-wal` next to it is copied too). The original is never opened.
    #[tokio::test]
    #[ignore]
    async fn repairs_a_copy_of_a_real_file() {
        let src = PathBuf::from(std::env::var("DAYBOOK_DAMAGED_DB").expect("set DAYBOOK_DAMAGED_DB"));
        let dir = temp_dir("real");
        let path = dir.join(FILE_NAME);
        std::fs::copy(&src, &path).unwrap();
        let wal = src.with_file_name(format!("{FILE_NAME}-wal"));
        if wal.exists() {
            std::fs::copy(&wal, dir.join(format!("{FILE_NAME}-wal"))).unwrap();
        }
        let pool = open(&path).await.unwrap();
        let health = check_and_repair(&pool, &path).await.unwrap();
        println!("{}", health.describe());
        assert!(matches!(health, Health::Repaired { .. }), "{health:?}");
        assert_eq!(check_and_repair(&pool, &path).await.unwrap(), Health::Ok);
        pool.close().await;
    }

    #[tokio::test]
    async fn uses_a_fixed_sqlite() {
        let dir = temp_dir("version");
        let pool = open(&dir.join(FILE_NAME)).await.unwrap();
        let (v,): (String,) = sqlx::query_as("SELECT sqlite_version()").fetch_one(&pool).await.unwrap();
        let parts: Vec<u32> = v.split('.').map(|p| p.parse().unwrap()).collect();
        // The WAL-reset bug is fixed in 3.51.3.
        assert!(parts >= vec![3, 51, 3], "SQLite {v} still has the WAL-reset bug");
        pool.close().await;
    }
}
