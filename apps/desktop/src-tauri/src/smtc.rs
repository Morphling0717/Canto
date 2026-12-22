//! Windows SMTC (System Media Transport Controls) & cross-platform OS media key integration.
//! Powers keyboard Play/Pause/Next/Stop multimedia keys and the Windows volume flyout HUD.
//!
//! Automatically yields focus and ignores media keys whenever WeSing or an external GSMTC player
//! owns the active stage or has auto-ducked internal BGM, preventing accidental un-ducking or
//! Windows SMTC focus stealing.

use firefly_core::config::AutoPlayMode;
use firefly_core::event::EngineEvent;
use firefly_core::model::{NowPlaying, PlayerStatus};
use firefly_core::FireflyEngine;
use parking_lot::{Condvar, Mutex};
use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn safe_duration(secs: f64) -> Option<Duration> {
    if secs.is_finite() && (0.0..=86_400.0 * 7.0).contains(&secs) {
        Some(Duration::from_secs_f64(secs))
    } else {
        None
    }
}

struct OwnedMetadata {
    track_id: String,
    title: String,
    artist: String,
    album: String,
    cover_url: Option<String>,
    duration: Option<Duration>,
}

struct SmtcSyncTask {
    enabled: bool,
    status: PlayerStatus,
    position_secs: f64,
    metadata: Option<OwnedMetadata>,
    force_meta: bool,
}

#[derive(Default)]
struct PendingSmtcWork {
    sync: Option<SmtcSyncTask>,
    playback_only: Option<(PlayerStatus, f64)>,
    shutdown: bool,
}

pub struct SmtcController {
    pending: Arc<(Mutex<PendingSmtcWork>, Condvar)>,
    last_progress_push: Mutex<Instant>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl SmtcController {
    /// Idempotently stop the OS media-controls worker thread and release WinRT SMTC handles
    /// strictly before the host HWND is destroyed during desktop shutdown/update/relaunch.
    pub fn shutdown(&self) {
        {
            let mut w = self.pending.0.lock();
            w.shutdown = true;
            self.pending.1.notify_all();
        }
        if let Some(handle) = self.worker.lock().take() {
            let _ = handle.join();
        }
    }
}

impl Drop for SmtcController {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl SmtcController {
    pub fn init(
        engine: Arc<FireflyEngine>,
        #[allow(unused_variables)] hwnd_raw: Option<*mut std::ffi::c_void>,
    ) -> Option<Arc<Self>> {
        #[cfg(target_os = "windows")]
        let hwnd = hwnd_raw;
        #[cfg(not(target_os = "windows"))]
        let hwnd = None;

        let config = PlatformConfig {
            dbus_name: "firefly_stage",
            display_name: "歌匣 · Canto",
            hwnd,
        };

        let mut controls = match MediaControls::new(config) {
            Ok(c) => c,
            Err(err) => {
                tracing::warn!(?err, "Failed to initialize OS SMTC / MediaControls");
                return None;
            }
        };

        let eng_for_cb = Arc::clone(&engine);
        if let Err(err) = controls.attach(move |ev: MediaControlEvent| {
            let (enabled, status, external_active) = eng_for_cb.smtc_playback_state();
            if !enabled || external_active {
                // Yield hardware media keys while WeSing / external GSMTC player is active or ducking BGM!
                return;
            }
            match ev {
                MediaControlEvent::Play => {
                    if matches!(status, PlayerStatus::Idle | PlayerStatus::Error) {
                        if eng_for_cb
                            .snapshot()
                            .config
                            .diange
                            .effective_auto_play_mode()
                            != AutoPlayMode::ManualAll
                        {
                            let e = Arc::clone(&eng_for_cb);
                            tauri::async_runtime::spawn(async move {
                                let _ = e.play_next().await;
                            });
                        }
                    } else {
                        eng_for_cb.resume();
                    }
                }
                MediaControlEvent::Pause => eng_for_cb.pause(),
                MediaControlEvent::Toggle => {
                    if matches!(status, PlayerStatus::Idle | PlayerStatus::Error) {
                        if eng_for_cb
                            .snapshot()
                            .config
                            .diange
                            .effective_auto_play_mode()
                            != AutoPlayMode::ManualAll
                        {
                            let e = Arc::clone(&eng_for_cb);
                            tauri::async_runtime::spawn(async move {
                                let _ = e.play_next().await;
                            });
                        }
                    } else {
                        eng_for_cb.toggle_pause();
                    }
                }
                MediaControlEvent::Next => {
                    let e = Arc::clone(&eng_for_cb);
                    tauri::async_runtime::spawn(async move {
                        let _ = e.play_next().await;
                    });
                }
                MediaControlEvent::Stop => eng_for_cb.stop(),
                MediaControlEvent::SetPosition(MediaPosition(dur)) => {
                    eng_for_cb.seek(dur.as_secs_f64());
                }
                MediaControlEvent::SetVolume(vol) => {
                    eng_for_cb.set_volume(vol as f32);
                }
                _ => {}
            }
        }) {
            tracing::warn!(?err, "Failed to attach SMTC media key handler");
            return None;
        }

        // Move `MediaControls` onto a dedicated coalescing background thread so WinRT SMTC calls
        // NEVER block Tokio async workers, and burst updates collapse to the newest state.
        let pending = Arc::new((Mutex::new(PendingSmtcWork::default()), Condvar::new()));
        let worker_pending = Arc::clone(&pending);
        let worker_handle = std::thread::Builder::new()
            .name("canto-smtc-worker".into())
            .spawn(move || {
                smtc_worker_loop(controls, worker_pending);
            })
            .ok()?;

        let ctrl = Arc::new(Self {
            pending,
            last_progress_push: Mutex::new(Instant::now() - Duration::from_secs(10)),
            worker: Mutex::new(Some(worker_handle)),
        });

        // Push initial state & subscribe to EngineEvent updates
        let snap = engine.snapshot();
        let (_, _, ext_active) = engine.smtc_playback_state();
        ctrl.enqueue_sync(
            snap.config.smtc_enabled && !ext_active,
            snap.status,
            snap.now_playing.as_ref(),
            true,
        );

        let ctrl_for_loop = Arc::clone(&ctrl);
        let eng_for_loop = Arc::clone(&engine);
        let mut rx = engine.events.subscribe();
        tauri::async_runtime::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(EngineEvent::Snapshot(s)) => {
                        let (_, _, ext_active) = eng_for_loop.smtc_playback_state();
                        ctrl_for_loop.enqueue_sync(
                            s.config.smtc_enabled && !ext_active,
                            s.status,
                            s.now_playing.as_ref(),
                            false,
                        );
                    }
                    Ok(EngineEvent::StatusChanged(status)) => {
                        let (enabled, _, ext_active) = eng_for_loop.smtc_playback_state();
                        if !enabled || ext_active {
                            ctrl_for_loop.enqueue_sync(false, status, None, false);
                        } else {
                            let s = eng_for_loop.snapshot();
                            ctrl_for_loop.enqueue_sync(true, status, s.now_playing.as_ref(), false);
                        }
                    }
                    Ok(EngineEvent::NowPlayingChanged(np)) => {
                        let (enabled, status, ext_active) = eng_for_loop.smtc_playback_state();
                        ctrl_for_loop.enqueue_sync(
                            enabled && !ext_active,
                            status,
                            np.as_ref(),
                            true,
                        );
                    }
                    Ok(EngineEvent::StageOutputChanged { .. }) => {
                        let (enabled, status, ext_active) = eng_for_loop.smtc_playback_state();
                        if !enabled || ext_active {
                            ctrl_for_loop.enqueue_sync(false, status, None, false);
                        } else {
                            let s = eng_for_loop.snapshot();
                            ctrl_for_loop.enqueue_sync(true, status, s.now_playing.as_ref(), true);
                        }
                    }
                    Ok(EngineEvent::VideoSeek { position_secs, .. }) => {
                        let (enabled, status, ext_active) = eng_for_loop.smtc_playback_state();
                        if enabled && !ext_active {
                            *ctrl_for_loop.last_progress_push.lock() = Instant::now();
                            ctrl_for_loop.enqueue_playback_only(status, position_secs);
                        }
                    }
                    Ok(EngineEvent::ProgressTick { position_secs, .. }) => {
                        let should_push = {
                            let mut last = ctrl_for_loop.last_progress_push.lock();
                            if last.elapsed() >= Duration::from_millis(1500) {
                                *last = Instant::now();
                                true
                            } else {
                                false
                            }
                        };
                        if should_push {
                            let (enabled, status, ext_active) = eng_for_loop.smtc_playback_state();
                            if enabled && !ext_active {
                                ctrl_for_loop.enqueue_playback_only(status, position_secs);
                            }
                        }
                    }
                    Ok(EngineEvent::ConfigUpdated(cfg)) => {
                        let (_, status, ext_active) = eng_for_loop.smtc_playback_state();
                        if !cfg.smtc_enabled || ext_active {
                            ctrl_for_loop.enqueue_sync(false, status, None, true);
                        } else {
                            let s = eng_for_loop.snapshot();
                            ctrl_for_loop.enqueue_sync(true, status, s.now_playing.as_ref(), true);
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                        let (enabled, status, ext_active) = eng_for_loop.smtc_playback_state();
                        if !enabled || ext_active {
                            ctrl_for_loop.enqueue_sync(false, status, None, false);
                        } else {
                            let s = eng_for_loop.snapshot();
                            ctrl_for_loop.enqueue_sync(true, status, s.now_playing.as_ref(), false);
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    _ => {}
                }
            }
        });

        tracing::info!("Windows SMTC / OS MediaControls initialized");
        Some(ctrl)
    }

    fn enqueue_playback_only(&self, status: PlayerStatus, position_secs: f64) {
        let mut work = self.pending.0.lock();
        work.playback_only = Some((status, position_secs));
        self.pending.1.notify_one();
    }

    fn enqueue_sync(
        &self,
        enabled: bool,
        status: PlayerStatus,
        now_playing: Option<&NowPlaying>,
        force_meta: bool,
    ) {
        let (position_secs, metadata) = if enabled {
            if let Some(np) = now_playing {
                let dur = (np.duration_secs > 0.0)
                    .then(|| safe_duration(np.duration_secs))
                    .flatten();
                let cover_url = if np.item.media.cover.exists() {
                    Some(np.item.media.cover.url.clone())
                } else {
                    None
                };
                let artist = if np.item.media.artist.is_empty() {
                    format!("点播：{}", np.item.requester.name)
                } else {
                    format!("{} · 点播：{}", np.item.media.artist, np.item.requester.name)
                };
                let album = if np.item.media.album.is_empty() {
                    "歌匣 · Canto".to_string()
                } else {
                    np.item.media.album.clone()
                };
                (
                    np.position_secs,
                    Some(OwnedMetadata {
                        track_id: np.item.id.clone(),
                        title: np.item.media.title.clone(),
                        artist,
                        album,
                        cover_url,
                        duration: dur,
                    }),
                )
            } else {
                (0.0, None)
            }
        } else {
            (0.0, None)
        };

        let mut work = self.pending.0.lock();
        // Preserve `force_meta = true` if an earlier unconsumed sync requested it
        let merged_force = force_meta || work.sync.as_ref().is_some_and(|s| s.force_meta);
        work.sync = Some(SmtcSyncTask {
            enabled,
            status,
            position_secs,
            metadata,
            force_meta: merged_force,
        });
        work.playback_only = None;
        self.pending.1.notify_one();
    }
}

fn smtc_worker_loop(
    mut controls: MediaControls,
    pending: Arc<(Mutex<PendingSmtcWork>, Condvar)>,
) {
    let mut last_track_id: Option<String> = None;
    let mut last_status: Option<PlayerStatus> = None;

    loop {
        let (sync_task, playback_task) = {
            let mut guard = pending.0.lock();
            while !guard.shutdown && guard.sync.is_none() && guard.playback_only.is_none() {
                pending.1.wait(&mut guard);
            }
            if guard.shutdown {
                break;
            }
            (guard.sync.take(), guard.playback_only.take())
        };

        if let Some(task) = sync_task {
            if !task.enabled {
                last_track_id = None;
                if last_status != Some(PlayerStatus::Idle) {
                    last_status = Some(PlayerStatus::Idle);
                    firefly_core::logging::record_breadcrumb("smtc: disabled/stopped");
                }
                let _ = controls.set_metadata(MediaMetadata::default());
                let _ = controls.set_playback(MediaPlayback::Stopped);
                continue;
            }

            if let Some(meta) = task.metadata {
                let track_changed = last_track_id.as_deref() != Some(meta.track_id.as_str());
                if track_changed {
                    last_track_id = Some(meta.track_id);
                }
                if track_changed || task.force_meta {
                    firefly_core::logging::record_breadcrumb(format!(
                        "smtc: set_metadata(title='{}', has_cover={}, dur={:?})",
                        meta.title,
                        meta.cover_url.is_some(),
                        meta.duration
                    ));
                    tracing::info!(
                        title = %meta.title,
                        has_cover = meta.cover_url.is_some(),
                        "SMTC pushing metadata"
                    );
                    let _ = controls.set_metadata(MediaMetadata {
                        title: Some(meta.title.as_str()),
                        artist: Some(meta.artist.as_str()),
                        album: Some(meta.album.as_str()),
                        cover_url: meta.cover_url.as_deref(),
                        duration: meta.duration,
                    });
                }

                let pos = safe_duration(task.position_secs).map(MediaPosition);
                let playback = match task.status {
                    PlayerStatus::Playing | PlayerStatus::Loading => {
                        MediaPlayback::Playing { progress: pos }
                    }
                    PlayerStatus::Paused => MediaPlayback::Paused { progress: pos },
                    PlayerStatus::Idle | PlayerStatus::Error => MediaPlayback::Stopped,
                };
                if last_status != Some(task.status) {
                    last_status = Some(task.status);
                    firefly_core::logging::record_breadcrumb(format!(
                        "smtc: status -> {:?}",
                        task.status
                    ));
                }
                let _ = controls.set_playback(playback);
            } else {
                last_track_id = None;
                if last_status != Some(PlayerStatus::Idle) {
                    last_status = Some(PlayerStatus::Idle);
                    firefly_core::logging::record_breadcrumb("smtc: cleared -> Stopped");
                }
                let _ = controls.set_metadata(MediaMetadata::default());
                let _ = controls.set_playback(MediaPlayback::Stopped);
            }
        } else if let Some((status, position_secs)) = playback_task {
            let pos = safe_duration(position_secs).map(MediaPosition);
            let playback = match status {
                PlayerStatus::Playing | PlayerStatus::Loading => {
                    MediaPlayback::Playing { progress: pos }
                }
                PlayerStatus::Paused => MediaPlayback::Paused { progress: pos },
                PlayerStatus::Idle | PlayerStatus::Error => MediaPlayback::Stopped,
            };
            // Record crash breadcrumb ONLY when `PlayerStatus` actually changes — NEVER on every
            // 1.5s `ProgressTick`, preserving the 64-entry crash black-box ring buffer!
            if last_status != Some(status) {
                last_status = Some(status);
                firefly_core::logging::record_breadcrumb(format!("smtc: status -> {status:?}"));
            }
            let _ = controls.set_playback(playback);
        }
    }
}
