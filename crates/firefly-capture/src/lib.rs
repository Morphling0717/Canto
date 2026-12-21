pub mod gsmtc_mapper;
pub mod model;
pub mod pe;
pub mod players;
pub mod wesing_parser;
#[cfg(target_os = "windows")]
pub mod winmem;

pub use model::{
    fnv1a_64, CaptureEvent, CapturePermissionState, CapturePhase, CaptureRuntimeSettings,
    CaptureSourceKind, CaptureSourceStatus, CapturedMediaFrame,
};

use parking_lot::{Condvar, Mutex, RwLock};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc;

/// Interruptible shutdown coordinator shared with external capture worker threads so
/// `CaptureManager::shutdown()` / `Drop` wakes sleeping collectors immediately and joins cleanly.
pub struct CaptureShutdown {
    flag: AtomicBool,
    lock: Mutex<()>,
    cv: Condvar,
}

impl CaptureShutdown {
    pub fn new() -> Self {
        Self {
            flag: AtomicBool::new(false),
            lock: Mutex::new(()),
            cv: Condvar::new(),
        }
    }

    #[inline]
    pub fn is_shutdown(&self) -> bool {
        self.flag.load(Ordering::Acquire)
    }

    pub fn signal(&self) {
        let _guard = self.lock.lock();
        self.flag.store(true, Ordering::Release);
        self.cv.notify_all();
    }

    /// Sleep up to `dur`, waking immediately if `signal()` is called.
    pub fn sleep_interruptible(&self, dur: Duration) {
        if self.is_shutdown() {
            return;
        }
        let mut guard = self.lock.lock();
        if !self.is_shutdown() {
            let _ = self.cv.wait_for(&mut guard, dur);
        }
    }
}

impl Default for CaptureShutdown {
    fn default() -> Self {
        Self::new()
    }
}

/// Unified controller supervising all external player collectors (`WeSing`, `GSMTC`).
pub struct CaptureManager {
    settings: Arc<RwLock<CaptureRuntimeSettings>>,
    shutdown: Arc<CaptureShutdown>,
    handles: Mutex<Vec<std::thread::JoinHandle<()>>>,
}

impl CaptureManager {
    pub fn spawn(
        initial_settings: CaptureRuntimeSettings,
    ) -> (Self, mpsc::UnboundedReceiver<CaptureEvent>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let settings = Arc::new(RwLock::new(initial_settings));
        let shutdown = Arc::new(CaptureShutdown::new());

        let wesing_handle = players::wesing::spawn_wesing_collector(
            tx.clone(),
            Arc::clone(&settings),
            Arc::clone(&shutdown),
        );
        let gsmtc_handle = players::gsmtc::spawn_gsmtc_collector(
            tx,
            Arc::clone(&settings),
            Arc::clone(&shutdown),
        );

        let mgr = Self {
            settings,
            shutdown,
            handles: Mutex::new(vec![wesing_handle, gsmtc_handle]),
        };
        (mgr, rx)
    }

    pub fn update_settings(&self, next: CaptureRuntimeSettings) {
        *self.settings.write() = next;
    }

    /// Signal all external capture threads to stop and join them cleanly (bounded by WinRT timeouts).
    pub fn shutdown(&self) {
        self.shutdown.signal();
        let handles: Vec<_> = self.handles.lock().drain(..).collect();
        for h in handles {
            let _ = h.join();
        }
    }
}

impl Drop for CaptureManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_manager_shutdown_and_drop_join_promptly() {
        let cfg = CaptureRuntimeSettings {
            enabled: false,
            wesing_enabled: false,
            gsmtc_enabled: false,
            gsmtc_ignore_browsers: true,
            gsmtc_ignored_apps: Vec::new(),
        };
        let (mgr, _rx) = CaptureManager::spawn(cfg);
        std::thread::sleep(Duration::from_millis(40));
        let started = std::time::Instant::now();
        drop(mgr);
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "CaptureManager::drop must wake & join threads cleanly, took {:?}",
            started.elapsed()
        );
    }
}
