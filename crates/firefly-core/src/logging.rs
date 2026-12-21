use chrono::Local;
use parking_lot::Mutex;
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime};

const MAX_BREADCRUMBS: usize = 64;
/// Per-segment daily log rotation cap (20 MiB).
pub const MAX_LOG_SEGMENT_BYTES: u64 = 20 * 1024 * 1024;
/// Maximum daily log segments kept per day (`firefly-YYYY-MM-DD.log` + `.1.log`..`.4.log` = 5 × 20 MiB).
pub const MAX_DAILY_LOG_SEGMENTS: usize = 5;
/// Maximum number of `.dmp` crash minidumps retained on disk.
pub const MAX_CRASH_DUMPS: usize = 10;
/// Total disk budget across all retained `.dmp` crash minidumps (50 MiB).
pub const MAX_CRASH_DUMP_TOTAL_BYTES: u64 = 50 * 1024 * 1024;

fn breadcrumb_ring() -> &'static Mutex<VecDeque<String>> {
    static RING: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();
    RING.get_or_init(|| Mutex::new(VecDeque::with_capacity(MAX_BREADCRUMBS)))
}

/// Record a lightweight timestamped diagnostic breadcrumb into the in-memory ring buffer.
/// Safe to call from playback, audio, and SMTC hot paths; captured automatically on Panic/SEH crash.
pub fn record_breadcrumb(msg: impl AsRef<str>) {
    let ts = Local::now().format("%H:%M:%S%.3f");
    let line = format!("[{ts}] {}", msg.as_ref());
    if let Some(mut ring) = breadcrumb_ring().try_lock() {
        if ring.len() >= MAX_BREADCRUMBS {
            ring.pop_front();
        }
        ring.push_back(line);
    }
}

/// Non-blocking snapshot of recent breadcrumbs (uses `try_lock` so an SEH crash handler never deadlocks).
pub fn snapshot_breadcrumbs() -> String {
    match breadcrumb_ring().try_lock() {
        Some(ring) if !ring.is_empty() => ring.iter().cloned().collect::<Vec<_>>().join("\n"),
        Some(_) => "(no breadcrumbs recorded)".to_string(),
        None => "(breadcrumb ring locked by crashing thread)".to_string(),
    }
}

/// Synchronously append a crash summary line into today's `firefly-YYYY-MM-DD.log` and flush to disk.
pub fn append_crash_banner(logs_dir: &Path, summary: &str) {
    let today = Local::now().format("%Y-%m-%d").to_string();
    if let Some((mut f, _)) = open_log_file(logs_dir, &today) {
        let ts = Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
        let _ = writeln!(f, "\n========== CANTO CRASH BLACKBOX [{ts}] ==========\n{summary}\n==================================================");
        let _ = f.flush();
        let _ = f.sync_all();
    }
}

/// Daily + size-bounded rolling file writer that tees log output to both stderr and
/// `{logs_dir}/firefly-YYYY-MM-DD.log`, rotating within the day at `max_segment_bytes` (default 20 MiB)
/// up to `max_daily_segments` (default 5 -> 100 MiB/day hard cap), and automatically pruning
/// aged logs and excess crash minidumps.
#[derive(Clone)]
pub struct DailyLogWriter {
    inner: Arc<Mutex<DailyLogState>>,
}

struct DailyLogState {
    dir: PathBuf,
    current_date: String,
    file: Option<File>,
    current_bytes: u64,
    retain_days: u64,
    max_segment_bytes: u64,
    max_daily_segments: usize,
    echo_stderr: bool,
}

impl DailyLogWriter {
    pub fn new(logs_dir: impl Into<PathBuf>, retain_days: u64) -> Self {
        Self::with_limits(
            logs_dir,
            retain_days,
            MAX_LOG_SEGMENT_BYTES,
            MAX_DAILY_LOG_SEGMENTS,
            true,
        )
    }

    pub fn with_limits(
        logs_dir: impl Into<PathBuf>,
        retain_days: u64,
        max_segment_bytes: u64,
        max_daily_segments: usize,
        echo_stderr: bool,
    ) -> Self {
        let dir = logs_dir.into();
        let _ = fs::create_dir_all(&dir);
        prune_old_logs(&dir, retain_days);
        prune_crash_dumps(&dir, MAX_CRASH_DUMPS, MAX_CRASH_DUMP_TOTAL_BYTES);

        let today = Local::now().format("%Y-%m-%d").to_string();
        let (file, current_bytes) = match open_log_file(&dir, &today) {
            Some((f, len)) => (Some(f), len),
            None => (None, 0),
        };
        Self {
            inner: Arc::new(Mutex::new(DailyLogState {
                dir,
                current_date: today,
                file,
                current_bytes,
                retain_days,
                max_segment_bytes: max_segment_bytes.max(1024),
                max_daily_segments: max_daily_segments.max(1),
                echo_stderr,
            })),
        }
    }

    pub fn write_bytes(&self, buf: &[u8]) -> io::Result<usize> {
        let mut st = self.inner.lock();
        if st.echo_stderr {
            let _ = io::stderr().write_all(buf);
        }
        let today = Local::now().format("%Y-%m-%d").to_string();
        if st.current_date != today || st.file.is_none() {
            st.current_date = today.clone();
            match open_log_file(&st.dir, &today) {
                Some((f, len)) => {
                    st.file = Some(f);
                    st.current_bytes = len;
                }
                None => {
                    st.file = None;
                    st.current_bytes = 0;
                }
            }
            prune_old_logs(&st.dir, st.retain_days);
            prune_crash_dumps(&st.dir, MAX_CRASH_DUMPS, MAX_CRASH_DUMP_TOTAL_BYTES);
        }

        // Size-bounded intra-day rotation: rotate before exceeding `max_segment_bytes`.
        if st.current_bytes > 0
            && st.current_bytes.saturating_add(buf.len() as u64) > st.max_segment_bytes
        {
            st.file = None;
            rotate_daily_segments(&st.dir, &st.current_date, st.max_daily_segments);
            match open_log_file(&st.dir, &st.current_date) {
                Some((f, len)) => {
                    st.file = Some(f);
                    st.current_bytes = len;
                }
                None => {
                    st.file = None;
                    st.current_bytes = 0;
                }
            }
        }

        if let Some(f) = st.file.as_mut() {
            if f.write_all(buf).is_ok() {
                st.current_bytes = st.current_bytes.saturating_add(buf.len() as u64);
            }
        }
        Ok(buf.len())
    }

    pub fn flush_all(&self) -> io::Result<()> {
        let mut st = self.inner.lock();
        if st.echo_stderr {
            let _ = io::stderr().flush();
        }
        if let Some(f) = st.file.as_mut() {
            let _ = f.flush();
        }
        Ok(())
    }
}

pub struct DailyLogGuard {
    writer: DailyLogWriter,
}

impl Write for DailyLogGuard {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.writer.write_bytes(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.writer.flush_all()
    }
}

impl DailyLogWriter {
    pub fn make_guard(&self) -> DailyLogGuard {
        DailyLogGuard {
            writer: self.clone(),
        }
    }
}

fn segment_path(dir: &Path, date_str: &str, idx: usize) -> PathBuf {
    if idx == 0 {
        dir.join(format!("firefly-{date_str}.log"))
    } else {
        dir.join(format!("firefly-{date_str}.{idx}.log"))
    }
}

/// Shift `firefly-{date}.log` -> `.1.log` -> ... -> `.{max_segments-1}.log`, removing any older segment.
fn rotate_daily_segments(dir: &Path, date_str: &str, max_segments: usize) {
    let max_idx = max_segments.saturating_sub(1);
    if max_idx == 0 {
        let _ = fs::remove_file(segment_path(dir, date_str, 0));
        return;
    }
    let _ = fs::remove_file(segment_path(dir, date_str, max_idx));
    for idx in (0..max_idx).rev() {
        let src = segment_path(dir, date_str, idx);
        let dst = segment_path(dir, date_str, idx + 1);
        if src.exists() {
            let _ = fs::rename(&src, &dst);
        }
    }
}

fn open_log_file(dir: &Path, date_str: &str) -> Option<(File, u64)> {
    let _ = fs::create_dir_all(dir);
    let path = segment_path(dir, date_str, 0);
    let file = OpenOptions::new().create(true).append(true).open(&path).ok()?;
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    Some((file, len))
}

/// Enforce hard retention bounds on SEH `.dmp` minidump files (`max_files` & `max_total_bytes`).
/// Removes oldest dumps first until both count <= `max_files` and total bytes <= `max_total_bytes`.
pub fn prune_crash_dumps(dir: &Path, max_files: usize, max_total_bytes: u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut dumps: Vec<(PathBuf, SystemTime, u64)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if !(name.starts_with("crash-") && name.ends_with(".dmp")) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        dumps.push((path, mtime, meta.len()));
    }

    if dumps.is_empty() {
        return;
    }

    // Newest first so we retain the most recent crash dumps within both count & size caps.
    dumps.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
    let mut kept_count = 0usize;
    let mut kept_bytes = 0u64;

    for (path, _, len) in dumps {
        let within_count = kept_count < max_files;
        let within_bytes = kept_bytes.saturating_add(len) <= max_total_bytes;
        if within_count && within_bytes {
            kept_count += 1;
            kept_bytes = kept_bytes.saturating_add(len);
        } else {
            let _ = fs::remove_file(&path);
        }
    }
}

pub fn prune_old_logs(dir: &Path, retain_days: u64) {
    if retain_days == 0 {
        return;
    }
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(retain_days * 86400))
        .unwrap_or(SystemTime::UNIX_EPOCH);
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        let is_managed = (name.starts_with("firefly-") && name.ends_with(".log"))
            || (name.starts_with("crash-") && (name.ends_with(".log") || name.ends_with(".dmp")));
        if !is_managed {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            if let Ok(modified) = meta.modified() {
                if modified < cutoff {
                    let _ = fs::remove_file(path);
                }
            }
        }
    }
}

/// Open a local directory in the OS file manager (Explorer / Finder / xdg-open).
pub fn open_directory_in_os(dir: &Path) -> anyhow::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer").arg(dir).spawn()?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(dir).spawn()?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(dir).spawn()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn daily_log_writer_creates_and_appends_dated_log_file() {
        let dir = std::env::temp_dir().join(format!("firefly_log_test_{}", Uuid::new_v4().simple()));
        let writer = DailyLogWriter::new(&dir, 7);
        let mut guard = writer.make_guard();
        writeln!(guard, "hello firefly log").unwrap();
        guard.flush().unwrap();

        let today = Local::now().format("%Y-%m-%d").to_string();
        let log_path = dir.join(format!("firefly-{today}.log"));
        let content = fs::read_to_string(&log_path).expect("read dated log file");
        assert!(content.contains("hello firefly log"));

        record_breadcrumb("test: step 1");
        record_breadcrumb("test: step 2");
        let snap = snapshot_breadcrumbs();
        assert!(snap.contains("test: step 1"));
        assert!(snap.contains("test: step 2"));

        append_crash_banner(&dir, "TEST CRASH BANNER");
        let updated = fs::read_to_string(&log_path).expect("read crash banner");
        assert!(updated.contains("TEST CRASH BANNER"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn size_rotation_caps_daily_segments_and_prunes_crash_dumps() {
        let dir = std::env::temp_dir().join(format!("firefly_rot_test_{}", Uuid::new_v4().simple()));
        // 4 KiB segment limit × 5 segments = max 20 KiB total
        let writer = DailyLogWriter::with_limits(&dir, 7, 4096, MAX_DAILY_LOG_SEGMENTS, false);
        let chunk = vec![b'A'; 1024];
        for _ in 0..40 {
            writer.write_bytes(&chunk).unwrap();
        }
        writer.flush_all().unwrap();

        let log_files: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("firefly-"))
            .collect();
        assert!(
            log_files.len() <= MAX_DAILY_LOG_SEGMENTS,
            "expected <= {} daily segments, got {}",
            MAX_DAILY_LOG_SEGMENTS,
            log_files.len()
        );
        let total_log_bytes: u64 = log_files
            .iter()
            .filter_map(|e| e.metadata().ok())
            .map(|m| m.len())
            .sum();
        assert!(
            total_log_bytes <= 4096 * (MAX_DAILY_LOG_SEGMENTS as u64),
            "total log bytes {total_log_bytes} exceeded daily segment cap"
        );

        // Create 15 synthetic 6 KiB dumps -> enforce max 10 files AND max 40 KiB total bytes
        for i in 0..15 {
            let p = dir.join(format!("crash-2026-12-21_{i:02}.dmp"));
            fs::write(&p, vec![b'M'; 6 * 1024]).unwrap();
        }
        prune_crash_dumps(&dir, MAX_CRASH_DUMPS, 40 * 1024);
        let remaining_dumps: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".dmp"))
            .collect();
        assert!(remaining_dumps.len() <= 6, "40 KiB / 6 KiB should retain at most 6 dumps, got {}", remaining_dumps.len());
        let total_dump_bytes: u64 = remaining_dumps
            .iter()
            .filter_map(|e| e.metadata().ok())
            .map(|m| m.len())
            .sum();
        assert!(total_dump_bytes <= 40 * 1024);

        let _ = fs::remove_dir_all(&dir);
    }
}
