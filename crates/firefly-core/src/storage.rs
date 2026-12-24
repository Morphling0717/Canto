use crate::config::AppConfig;
use crate::model::{BlacklistEntry, QueueItem, SavedPlaylist};
use anyhow::{anyhow, Result};
use parking_lot::{Condvar, Mutex};
use rusqlite::{params, Connection};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, SyncSender};
use std::sync::Arc;
use std::thread::JoinHandle;

enum WriterOp {
    // Coalescable async persistence ops (latest snapshot wins, preserving commit order)
    SaveConfigAsync {
        seq: u64,
        cfg: Box<AppConfig>,
    },
    SaveConfigIfSeqAsync {
        expected_seq: u64,
        cfg: Box<AppConfig>,
    },
    SaveQueueAsync(Vec<QueueItem>),
    SaveLastNowPlayingAsync(Option<QueueItem>),
    SaveSavedPlaylistsAsync(Vec<SavedPlaylist>),
    SaveIdlePlaylistAsync(Vec<QueueItem>),
    SaveBlacklistAsync(Vec<BlacklistEntry>),
    SaveSessionsAsync(HashMap<String, String>),

    // Ordered append op (never coalesced/dropped)
    AppendHistoryAsync(QueueItem),

    // Synchronous / barrier ops routed through the exact same single writer thread
    SaveConfigSync {
        cfg: Box<AppConfig>,
        reply: SyncSender<Result<()>>,
    },
    SaveConfigIfSeqSync {
        expected_seq: u64,
        cfg: Box<AppConfig>,
        reply: SyncSender<Result<bool>>,
    },
    SaveQueueSync {
        items: Vec<QueueItem>,
        reply: SyncSender<Result<()>>,
    },
    SaveLastNowPlayingSync {
        item: Option<QueueItem>,
        reply: SyncSender<Result<()>>,
    },
    SaveSavedPlaylistsSync {
        playlists: Vec<SavedPlaylist>,
        reply: SyncSender<Result<()>>,
    },
    SaveIdlePlaylistSync {
        items: Vec<QueueItem>,
        reply: SyncSender<Result<()>>,
    },
    SaveBlacklistSync {
        entries: Vec<BlacklistEntry>,
        reply: SyncSender<Result<()>>,
    },
    SaveSessionsSync {
        sessions: HashMap<String, String>,
        reply: SyncSender<Result<()>>,
    },
    AppendHistorySync {
        item: QueueItem,
        reply: SyncSender<Result<()>>,
    },
    Flush(SyncSender<()>),
    CheckpointTruncate(SyncSender<Result<()>>),
}

struct WriterQueueState {
    queue: VecDeque<WriterOp>,
    closed: bool,
}

struct WriterShared {
    conn: Mutex<Connection>,
    config_save_seq: AtomicU64,
    queue_state: Mutex<WriterQueueState>,
    wake: Condvar,
}

pub struct Storage {
    shared: Arc<WriterShared>,
    writer_thread: Mutex<Option<JoinHandle<()>>>,
}

impl Drop for Storage {
    fn drop(&mut self) {
        {
            let mut qs = self.shared.queue_state.lock();
            qs.closed = true;
            self.shared.wake.notify_all();
        }
        if let Some(handle) = self.writer_thread.lock().take() {
            let _ = handle.join();
        }
    }
}

impl Storage {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        Self::from_connection(conn)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::from_connection(conn)
    }

    fn from_connection(conn: Connection) -> Result<Self> {
        Self::init_schema_on_conn(&conn)?;
        let shared = Arc::new(WriterShared {
            conn: Mutex::new(conn),
            config_save_seq: AtomicU64::new(0),
            queue_state: Mutex::new(WriterQueueState {
                queue: VecDeque::new(),
                closed: false,
            }),
            wake: Condvar::new(),
        });
        let worker_shared = Arc::clone(&shared);
        let handle = std::thread::Builder::new()
            .name("canto-sqlite-writer".to_string())
            .spawn(move || writer_loop(worker_shared))
            .map_err(|e| anyhow!("failed to spawn SQLite single-writer thread: {e}"))?;
        Ok(Self {
            shared,
            writer_thread: Mutex::new(Some(handle)),
        })
    }

    fn init_schema_on_conn(conn: &Connection) -> Result<()> {
        // WAL + synchronous = NORMAL is the standard SQLite WAL durability/throughput mode:
        // preserves structural DB integrity and app-crash durability while eliminating per-tx
        // extra WAL fsync stalls on high-frequency config/queue mutations. Normal exit runs
        // `PRAGMA wal_checkpoint(TRUNCATE)` as routine maintenance.
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            CREATE TABLE IF NOT EXISTS kv_store (
                k TEXT PRIMARY KEY,
                v TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS queue_items (
                pos INTEGER NOT NULL,
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS idle_items (
                pos INTEGER NOT NULL,
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS saved_playlists (
                pos INTEGER NOT NULL,
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS blacklist (
                id TEXT PRIMARY KEY,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS play_history (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                id TEXT NOT NULL,
                payload TEXT NOT NULL
            );
            ",
        )?;
        Ok(())
    }

    fn push_op(&self, op: WriterOp) {
        let mut qs = self.shared.queue_state.lock();
        if qs.closed {
            return;
        }
        // Coalesce superseded async latest-snapshot writes so bursts (rapid volume/slider/queue
        // mutations) collapse into a single SQLite write while keeping strict commit ordering.
        match &op {
            WriterOp::SaveConfigAsync { .. } | WriterOp::SaveConfigSync { .. } => {
                qs.queue.retain(|existing| {
                    !matches!(
                        existing,
                        WriterOp::SaveConfigAsync { .. } | WriterOp::SaveConfigIfSeqAsync { .. }
                    )
                });
            }
            WriterOp::SaveConfigIfSeqAsync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveConfigIfSeqAsync { .. }));
            }
            WriterOp::SaveQueueAsync(_) | WriterOp::SaveQueueSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveQueueAsync(_)));
            }
            WriterOp::SaveLastNowPlayingAsync(_) | WriterOp::SaveLastNowPlayingSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveLastNowPlayingAsync(_)));
            }
            WriterOp::SaveSavedPlaylistsAsync(_) | WriterOp::SaveSavedPlaylistsSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveSavedPlaylistsAsync(_)));
            }
            WriterOp::SaveIdlePlaylistAsync(_) | WriterOp::SaveIdlePlaylistSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveIdlePlaylistAsync(_)));
            }
            WriterOp::SaveBlacklistAsync(_) | WriterOp::SaveBlacklistSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveBlacklistAsync(_)));
            }
            WriterOp::SaveSessionsAsync(_) | WriterOp::SaveSessionsSync { .. } => {
                qs.queue
                    .retain(|existing| !matches!(existing, WriterOp::SaveSessionsAsync(_)));
            }
            _ => {}
        }
        qs.queue.push_back(op);
        self.shared.wake.notify_one();
    }

    /// Wait until every previously enqueued SQLite write has committed.
    pub fn flush(&self) {
        let (tx, rx) = mpsc::sync_channel(1);
        {
            let mut qs = self.shared.queue_state.lock();
            if qs.closed {
                return;
            }
            qs.queue.push_back(WriterOp::Flush(tx));
            self.shared.wake.notify_one();
        }
        let _ = rx.recv();
    }

    /// Flush all queued writes and perform routine `PRAGMA wal_checkpoint(TRUNCATE)` on clean exit.
    pub fn flush_and_checkpoint_truncate(&self) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        {
            let mut qs = self.shared.queue_state.lock();
            if qs.closed {
                return Ok(());
            }
            qs.queue.push_back(WriterOp::CheckpointTruncate(tx));
            self.shared.wake.notify_one();
        }
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before checkpoint completed"))?
    }

    /// Reserve a monotonic config persistence ticket (used by debounced volume writes so any
    /// concurrent direct `save_config` / `enqueue_save_config` invalidates stale flushes atomically).
    pub fn bump_config_save_seq(&self) -> u64 {
        self.shared
            .config_save_seq
            .fetch_add(1, Ordering::AcqRel)
            .wrapping_add(1)
    }

    pub fn current_config_save_seq(&self) -> u64 {
        self.shared.config_save_seq.load(Ordering::Acquire)
    }

    // ─── Non-blocking coalescing background write APIs (never block callers or EngineState lock) ─

    pub fn enqueue_save_config(&self, cfg: AppConfig) {
        let seq = self.bump_config_save_seq();
        self.push_op(WriterOp::SaveConfigAsync {
            seq,
            cfg: Box::new(cfg),
        });
    }

    pub fn enqueue_save_config_if_seq(&self, expected_seq: u64, cfg: AppConfig) {
        if self.current_config_save_seq() != expected_seq {
            return;
        }
        self.push_op(WriterOp::SaveConfigIfSeqAsync {
            expected_seq,
            cfg: Box::new(cfg),
        });
    }

    pub fn enqueue_save_queue(&self, items: Vec<QueueItem>) {
        self.push_op(WriterOp::SaveQueueAsync(items));
    }

    pub fn enqueue_save_last_now_playing(&self, item: Option<QueueItem>) {
        self.push_op(WriterOp::SaveLastNowPlayingAsync(item));
    }

    pub fn enqueue_save_saved_playlists(&self, playlists: Vec<SavedPlaylist>) {
        self.push_op(WriterOp::SaveSavedPlaylistsAsync(playlists));
    }

    pub fn enqueue_save_idle_playlist(&self, items: Vec<QueueItem>) {
        self.push_op(WriterOp::SaveIdlePlaylistAsync(items));
    }

    pub fn enqueue_save_blacklist(&self, entries: Vec<BlacklistEntry>) {
        self.push_op(WriterOp::SaveBlacklistAsync(entries));
    }

    pub fn enqueue_save_sessions(&self, sessions: HashMap<String, String>) {
        self.push_op(WriterOp::SaveSessionsAsync(sessions));
    }

    pub fn enqueue_append_history(&self, item: QueueItem) {
        self.push_op(WriterOp::AppendHistoryAsync(item));
    }

    // ─── Synchronous write-before-memory APIs (routed through the same single writer thread) ───

    pub fn save_config(&self, cfg: &AppConfig) -> Result<()> {
        let _ = self.bump_config_save_seq();
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveConfigSync {
            cfg: Box::new(cfg.clone()),
            reply: tx,
        });
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before save_config completed"))?
    }

    /// Persist `cfg` ONLY if no newer config mutation or write has advanced `config_save_seq`
    /// since `expected_seq` was reserved (checked atomically on the single writer thread).
    pub fn save_config_if_seq(&self, expected_seq: u64, cfg: &AppConfig) -> Result<bool> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveConfigIfSeqSync {
            expected_seq,
            cfg: Box::new(cfg.clone()),
            reply: tx,
        });
        rx.recv().map_err(|_| {
            anyhow!("SQLite writer thread closed before save_config_if_seq completed")
        })?
    }

    pub fn save_sessions(&self, sessions: &HashMap<String, String>) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveSessionsSync {
            sessions: sessions.clone(),
            reply: tx,
        });
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before save_sessions completed"))?
    }

    pub fn save_queue(&self, items: &[QueueItem]) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveQueueSync {
            items: items.to_vec(),
            reply: tx,
        });
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before save_queue completed"))?
    }

    /// Persist the currently playing viewer/host item so unfinished playback isn't lost on app restart.
    pub fn save_last_now_playing(&self, item: Option<&QueueItem>) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveLastNowPlayingSync {
            item: item.cloned(),
            reply: tx,
        });
        rx.recv().map_err(|_| {
            anyhow!("SQLite writer thread closed before save_last_now_playing completed")
        })?
    }

    pub fn save_idle_playlist(&self, items: &[QueueItem]) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveIdlePlaylistSync {
            items: items.to_vec(),
            reply: tx,
        });
        rx.recv().map_err(|_| {
            anyhow!("SQLite writer thread closed before save_idle_playlist completed")
        })?
    }

    pub fn save_saved_playlists(&self, playlists: &[SavedPlaylist]) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveSavedPlaylistsSync {
            playlists: playlists.to_vec(),
            reply: tx,
        });
        rx.recv().map_err(|_| {
            anyhow!("SQLite writer thread closed before save_saved_playlists completed")
        })?
    }

    pub fn save_blacklist(&self, entries: &[BlacklistEntry]) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::SaveBlacklistSync {
            entries: entries.to_vec(),
            reply: tx,
        });
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before save_blacklist completed"))?
    }

    pub fn append_history(&self, item: &QueueItem) -> Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.push_op(WriterOp::AppendHistorySync {
            item: item.clone(),
            reply: tx,
        });
        rx.recv()
            .map_err(|_| anyhow!("SQLite writer thread closed before append_history completed"))?
    }

    // ─── Linearizable read APIs (flush pending async writes first) ─────────────────────────────

    pub fn load_config(&self) -> AppConfig {
        self.flush();
        let mut cfg = {
            let conn = self.shared.conn.lock();
            let res: rusqlite::Result<String> = conn.query_row(
                "SELECT v FROM kv_store WHERE k = 'app_config'",
                [],
                |row| row.get(0),
            );
            match res {
                Ok(raw) => match serde_json::from_str::<AppConfig>(&raw) {
                    Ok(parsed) => parsed,
                    Err(err) => {
                        tracing::error!(
                            %err,
                            "Failed to deserialize stored app_config; archiving raw JSON to app_config_corrupt_backup"
                        );
                        let _ = conn.execute(
                            "INSERT INTO kv_store (k, v) VALUES ('app_config_corrupt_backup', ?1)
                             ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                            params![raw],
                        );
                        AppConfig::default()
                    }
                },
                Err(_) => AppConfig::default(),
            }
        };
        // Backfill any newly added providers into existing saved configs
        let defaults = AppConfig::default();
        for (k, v) in defaults.diange.sources {
            cfg.diange.sources.entry(k).or_insert(v);
        }
        let repaired = cfg.repair_mojibake();
        cfg.sanitize();
        if repaired {
            tracing::warn!(
                "Detected and automatically repaired Latin-1/UTF-8 mojibake in stored app_config"
            );
            if let Err(err) = self.save_config(&cfg) {
                tracing::error!(%err, "Failed to persist repaired app_config");
            }
        }
        cfg
    }

    pub fn load_sessions(&self) -> HashMap<String, String> {
        self.flush();
        let conn = self.shared.conn.lock();
        let res: rusqlite::Result<String> = conn.query_row(
            "SELECT v FROM kv_store WHERE k = 'provider_sessions'",
            [],
            |row| row.get(0),
        );
        res.ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    pub fn load_queue(&self) -> Vec<QueueItem> {
        self.flush();
        self.load_items_table("queue_items")
    }

    pub fn load_last_now_playing(&self) -> Option<QueueItem> {
        self.flush();
        let conn = self.shared.conn.lock();
        let res: rusqlite::Result<String> = conn.query_row(
            "SELECT v FROM kv_store WHERE k = 'last_now_playing'",
            [],
            |row| row.get(0),
        );
        res.ok()
            .and_then(|raw| serde_json::from_str::<QueueItem>(&raw).ok())
    }

    pub fn load_idle_playlist(&self) -> Vec<QueueItem> {
        self.flush();
        self.load_items_table("idle_items")
    }

    pub fn load_saved_playlists(&self) -> Vec<SavedPlaylist> {
        self.flush();
        let conn = self.shared.conn.lock();
        let mut playlists: Vec<SavedPlaylist> = conn
            .prepare("SELECT payload FROM saved_playlists ORDER BY pos ASC")
            .and_then(|mut stmt| {
                let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
                Ok(rows
                    .flatten()
                    .filter_map(|raw| serde_json::from_str::<SavedPlaylist>(&raw).ok())
                    .collect())
            })
            .unwrap_or_default();
        drop(conn);

        if playlists.is_empty() {
            let legacy_idle = self.load_idle_playlist();
            playlists.push(SavedPlaylist::new("default", "默认空闲歌单", legacy_idle));
        }
        playlists
    }

    fn load_items_table(&self, table: &str) -> Vec<QueueItem> {
        let conn = self.shared.conn.lock();
        let sql = format!("SELECT payload FROM {table} ORDER BY pos ASC");
        let mut stmt = match conn.prepare(&sql) {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        let rows = match stmt.query_map([], |row| row.get::<_, String>(0)) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        rows.flatten()
            .filter_map(|raw| serde_json::from_str(&raw).ok())
            .collect()
    }

    pub fn load_blacklist(&self) -> Vec<BlacklistEntry> {
        self.flush();
        let conn = self.shared.conn.lock();
        let mut stmt = match conn.prepare("SELECT payload FROM blacklist") {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        let rows = match stmt.query_map([], |row| row.get::<_, String>(0)) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        rows.flatten()
            .filter_map(|raw| serde_json::from_str(&raw).ok())
            .collect()
    }

    pub fn load_history(&self, limit: usize) -> Vec<QueueItem> {
        self.flush();
        let conn = self.shared.conn.lock();
        let mut stmt = match conn
            .prepare("SELECT payload FROM play_history ORDER BY seq DESC LIMIT ?1")
        {
            Ok(s) => s,
            Err(_) => return Vec::new(),
        };
        let rows = match stmt.query_map(params![limit as i64], |row| row.get::<_, String>(0)) {
            Ok(r) => r,
            Err(_) => return Vec::new(),
        };
        rows.flatten()
            .filter_map(|raw| serde_json::from_str(&raw).ok())
            .collect()
    }
}

fn writer_loop(shared: Arc<WriterShared>) {
    loop {
        let op = {
            let mut qs = shared.queue_state.lock();
            while qs.queue.is_empty() && !qs.closed {
                shared.wake.wait(&mut qs);
            }
            if let Some(op) = qs.queue.pop_front() {
                op
            } else {
                // `closed == true` and queue completely drained
                break;
            }
        };

        match op {
            WriterOp::SaveConfigAsync { seq, cfg } => {
                if shared.config_save_seq.load(Ordering::Acquire) != seq {
                    continue;
                }
                if let Err(err) = exec_save_config(&shared, &cfg) {
                    tracing::error!(%err, "Async SQLite save_config failed");
                }
            }
            WriterOp::SaveConfigIfSeqAsync { expected_seq, cfg } => {
                if let Err(err) = exec_save_config_if_seq(&shared, expected_seq, &cfg) {
                    tracing::error!(%err, "Async SQLite save_config_if_seq failed");
                }
            }
            WriterOp::SaveQueueAsync(items) => {
                if let Err(err) = exec_save_items_table(&shared, "queue_items", &items) {
                    tracing::error!(%err, "Async SQLite save_queue failed");
                }
            }
            WriterOp::SaveLastNowPlayingAsync(item) => {
                if let Err(err) = exec_save_last_now_playing(&shared, item.as_ref()) {
                    tracing::error!(%err, "Async SQLite save_last_now_playing failed");
                }
            }
            WriterOp::SaveSavedPlaylistsAsync(playlists) => {
                if let Err(err) = exec_save_saved_playlists(&shared, &playlists) {
                    tracing::error!(%err, "Async SQLite save_saved_playlists failed");
                }
            }
            WriterOp::SaveIdlePlaylistAsync(items) => {
                if let Err(err) = exec_save_items_table(&shared, "idle_items", &items) {
                    tracing::error!(%err, "Async SQLite save_idle_playlist failed");
                }
            }
            WriterOp::SaveBlacklistAsync(entries) => {
                if let Err(err) = exec_save_blacklist(&shared, &entries) {
                    tracing::error!(%err, "Async SQLite save_blacklist failed");
                }
            }
            WriterOp::SaveSessionsAsync(sessions) => {
                if let Err(err) = exec_save_sessions(&shared, &sessions) {
                    tracing::error!(%err, "Async SQLite save_sessions failed");
                }
            }
            WriterOp::AppendHistoryAsync(item) => {
                if let Err(err) = exec_append_history(&shared, &item) {
                    tracing::error!(%err, "Async SQLite append_history failed");
                }
            }
            WriterOp::SaveConfigSync { cfg, reply } => {
                let res = exec_save_config(&shared, &cfg);
                let _ = reply.send(res);
            }
            WriterOp::SaveConfigIfSeqSync {
                expected_seq,
                cfg,
                reply,
            } => {
                let res = exec_save_config_if_seq(&shared, expected_seq, &cfg);
                let _ = reply.send(res);
            }
            WriterOp::SaveQueueSync { items, reply } => {
                let _ = reply.send(exec_save_items_table(&shared, "queue_items", &items));
            }
            WriterOp::SaveLastNowPlayingSync { item, reply } => {
                let _ = reply.send(exec_save_last_now_playing(&shared, item.as_ref()));
            }
            WriterOp::SaveSavedPlaylistsSync { playlists, reply } => {
                let _ = reply.send(exec_save_saved_playlists(&shared, &playlists));
            }
            WriterOp::SaveIdlePlaylistSync { items, reply } => {
                let _ = reply.send(exec_save_items_table(&shared, "idle_items", &items));
            }
            WriterOp::SaveBlacklistSync { entries, reply } => {
                let _ = reply.send(exec_save_blacklist(&shared, &entries));
            }
            WriterOp::SaveSessionsSync { sessions, reply } => {
                let _ = reply.send(exec_save_sessions(&shared, &sessions));
            }
            WriterOp::AppendHistorySync { item, reply } => {
                let _ = reply.send(exec_append_history(&shared, &item));
            }
            WriterOp::Flush(reply) => {
                let _ = reply.send(());
            }
            WriterOp::CheckpointTruncate(reply) => {
                let conn = shared.conn.lock();
                let res = conn
                    .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .map_err(anyhow::Error::from);
                let _ = reply.send(res);
            }
        }
    }
}

fn exec_save_config(shared: &WriterShared, cfg: &AppConfig) -> Result<()> {
    let raw = serde_json::to_string(cfg)?;
    let conn = shared.conn.lock();
    conn.execute(
        "INSERT INTO kv_store (k, v) VALUES ('app_config', ?1)
         ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        params![raw],
    )?;
    Ok(())
}

fn exec_save_config_if_seq(
    shared: &WriterShared,
    expected_seq: u64,
    cfg: &AppConfig,
) -> Result<bool> {
    let raw = serde_json::to_string(cfg)?;
    let conn = shared.conn.lock();
    if shared.config_save_seq.load(Ordering::Acquire) != expected_seq {
        return Ok(false);
    }
    conn.execute(
        "INSERT INTO kv_store (k, v) VALUES ('app_config', ?1)
         ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        params![raw],
    )?;
    Ok(true)
}

fn exec_save_sessions(shared: &WriterShared, sessions: &HashMap<String, String>) -> Result<()> {
    let raw = serde_json::to_string(sessions)?;
    let conn = shared.conn.lock();
    conn.execute(
        "INSERT INTO kv_store (k, v) VALUES ('provider_sessions', ?1)
         ON CONFLICT(k) DO UPDATE SET v = excluded.v",
        params![raw],
    )?;
    Ok(())
}

fn exec_save_last_now_playing(shared: &WriterShared, item: Option<&QueueItem>) -> Result<()> {
    let conn = shared.conn.lock();
    match item {
        Some(it) => {
            let raw = serde_json::to_string(it)?;
            conn.execute(
                "INSERT INTO kv_store (k, v) VALUES ('last_now_playing', ?1)
                 ON CONFLICT(k) DO UPDATE SET v = excluded.v",
                params![raw],
            )?;
        }
        None => {
            conn.execute("DELETE FROM kv_store WHERE k = 'last_now_playing'", [])?;
        }
    }
    Ok(())
}

fn exec_save_saved_playlists(shared: &WriterShared, playlists: &[SavedPlaylist]) -> Result<()> {
    let mut conn = shared.conn.lock();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM saved_playlists", [])?;
    {
        let mut stmt = tx.prepare(
            "INSERT OR REPLACE INTO saved_playlists (pos, id, payload) VALUES (?1, ?2, ?3)",
        )?;
        for (idx, pl) in playlists.iter().enumerate() {
            let raw = serde_json::to_string(pl)?;
            stmt.execute(params![idx as i64, pl.id, raw])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn exec_save_items_table(shared: &WriterShared, table: &str, items: &[QueueItem]) -> Result<()> {
    let mut conn = shared.conn.lock();
    let tx = conn.transaction()?;
    tx.execute(&format!("DELETE FROM {table}"), [])?;
    {
        let sql =
            format!("INSERT OR REPLACE INTO {table} (pos, id, payload) VALUES (?1, ?2, ?3)");
        let mut stmt = tx.prepare(&sql)?;
        for (idx, item) in items.iter().enumerate() {
            let raw = serde_json::to_string(item)?;
            stmt.execute(params![idx as i64, item.id, raw])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn exec_save_blacklist(shared: &WriterShared, entries: &[BlacklistEntry]) -> Result<()> {
    let mut conn = shared.conn.lock();
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM blacklist", [])?;
    {
        let mut stmt =
            tx.prepare("INSERT OR REPLACE INTO blacklist (id, payload) VALUES (?1, ?2)")?;
        for entry in entries {
            let raw = serde_json::to_string(entry)?;
            stmt.execute(params![entry.id, raw])?;
        }
    }
    tx.commit()?;
    Ok(())
}

fn exec_append_history(shared: &WriterShared, item: &QueueItem) -> Result<()> {
    let raw = serde_json::to_string(item)?;
    let conn = shared.conn.lock();
    conn.execute(
        "INSERT INTO play_history (id, payload) VALUES (?1, ?2)",
        params![item.id, raw],
    )?;
    // Keep latest 200 history rows
    conn.execute(
        "DELETE FROM play_history WHERE seq NOT IN (
            SELECT seq FROM play_history ORDER BY seq DESC LIMIT 200
        )",
        [],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{BlacklistKind, PlaybackMode, RequestPriority};
    use firefly_liveroom::LiveUser;
    use firefly_miaosic::{MediaInfo, MediaKind, MediaMeta, Picture};

    #[test]
    fn sqlite_roundtrip_persists_config_queue_and_blacklist() {
        let db = Storage::open_in_memory().unwrap();
        let mut cfg = AppConfig {
            server_port: 30123,
            ..Default::default()
        };
        cfg.overlay.theme = "velvet_lace".into();
        db.save_config(&cfg).unwrap();
        let loaded_cfg = db.load_config();
        assert_eq!(loaded_cfg.server_port, 30123);
        assert_eq!(loaded_cfg.overlay.theme, "velvet_lace");

        let item = QueueItem::new(
            MediaInfo {
                title: "夜曲".into(),
                artist: "周杰伦".into(),
                artists: vec!["周杰伦".into()],
                album: "十一月的萧邦".into(),
                cover: Picture::default(),
                duration_secs: Some(226),
                media_kind: MediaKind::Audio,
                meta: MediaMeta::new("netease", "186016"),
            },
            LiveUser::host(),
            PlaybackMode::AudioOnly,
            RequestPriority::Host,
            false,
        );
        db.save_queue(std::slice::from_ref(&item)).unwrap();
        assert_eq!(db.load_queue().len(), 1);
        assert_eq!(db.load_queue()[0].media.title, "夜曲");

        let bl = BlacklistEntry::new(BlacklistKind::Keyword, "禁忌词", false, "测试");
        db.save_blacklist(&[bl]).unwrap();
        assert_eq!(db.load_blacklist().len(), 1);
    }

    #[test]
    fn single_writer_queue_coalesces_bursts_uses_wal_normal_and_checkpoints_on_shutdown() {
        let dir = std::env::temp_dir().join(format!(
            "canto_storage_wal_test_{}",
            uuid::Uuid::new_v4().simple()
        ));
        let db_path = dir.join("canto.db");
        let db = Storage::open(&db_path).unwrap();

        // Verify PRAGMA journal_mode = wal & PRAGMA synchronous = 1 (NORMAL)
        {
            let conn = db.shared.conn.lock();
            let jm: String = conn
                .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
                .unwrap();
            let sync_mode: i64 = conn
                .query_row("PRAGMA synchronous;", [], |r| r.get(0))
                .unwrap();
            assert_eq!(jm.to_ascii_lowercase(), "wal");
            assert_eq!(sync_mode, 1, "synchronous must be NORMAL (1) under WAL");
        }

        // Fire 200 rapid async config writes -> coalescing queue must converge to latest value (port 30200)
        for i in 1u16..=200 {
            let cfg = AppConfig {
                server_port: 30000 + i,
                ..Default::default()
            };
            db.enqueue_save_config(cfg);
        }
        assert_eq!(db.load_config().server_port, 30200);

        // Stale `enqueue_save_config_if_seq` with an old seq must NEVER overwrite newer config
        let stale_seq = db.current_config_save_seq().saturating_sub(1);
        let stale = AppConfig {
            server_port: 29999,
            ..Default::default()
        };
        db.enqueue_save_config_if_seq(stale_seq, stale);
        assert_eq!(db.load_config().server_port, 30200);

        // Clean shutdown WAL checkpoint(TRUNCATE) must succeed
        db.flush_and_checkpoint_truncate().unwrap();
        drop(db);

        // Reopen and confirm durability after checkpoint
        let db2 = Storage::open(&db_path).unwrap();
        assert_eq!(db2.load_config().server_port, 30200);
        drop(db2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
