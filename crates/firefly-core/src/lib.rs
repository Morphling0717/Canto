pub mod chat_feed;
pub mod config;
pub mod custom_emotes;
pub mod decoder;
pub mod effect_mods;
pub mod event;
pub mod fonts;
pub mod logging;
pub mod loudness;
pub mod model;
pub mod mpv;
pub mod obs;
pub mod official_fx_store;
pub mod player;
pub mod plugins;
pub mod stage_router;
pub mod storage;
pub mod theme_packs;
pub mod updater;

mod engine;

use anyhow::Result;
use config::AppConfig;
use dashmap::DashMap;
use event::EventBus;
use firefly_capture::{fnv1a_64, CaptureManager, CaptureRuntimeSettings};
use firefly_liveroom::{ConnectionState, DanmakuMessage, LiveRoomManager, RoomStatusInfo};
use firefly_miaosic::{MediaRegistry, MediaUrl};
use model::{
    BlacklistEntry, NowPlaying, PausedAlbumTrack, PlayerStatus, QueueItem, RequestPriority,
    SavedPlaylist, StageSourceKind,
};
use parking_lot::{Mutex, RwLock};
use player::AudioController;
use stage_router::StageRouter;
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use storage::Storage;
use tokio::sync::{mpsc as tokio_mpsc, watch, Notify};
use updater::UpdateCheckResult;
use uuid::Uuid;

/// In-memory registry mapping opaque proxy tokens to ordered upstream `MediaUrl` candidates
/// (primary + backup CDN mirrors with Referer/Cookie headers).
/// Uses FIFO ring eviction so long streams never wipe the currently active token.
#[derive(Default)]
pub struct MediaProxyStore {
    entries: DashMap<String, Vec<MediaUrl>>,
    order: Mutex<VecDeque<String>>,
}

impl MediaProxyStore {
    pub fn register(&self, media_url: MediaUrl) -> String {
        self.register_candidates(vec![media_url])
    }

    pub fn register_candidates(&self, candidates: Vec<MediaUrl>) -> String {
        let token = Uuid::new_v4().simple().to_string();
        self.entries.insert(token.clone(), candidates);
        let mut order = self.order.lock();
        order.push_back(token.clone());
        while order.len() > 64 {
            if let Some(oldest) = order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
        token
    }

    pub fn get(&self, token: &str) -> Option<MediaUrl> {
        self.entries
            .get(token)
            .and_then(|r| r.value().first().cloned())
    }

    pub fn get_candidates(&self, token: &str) -> Option<Vec<MediaUrl>> {
        self.entries.get(token).map(|r| r.value().clone())
    }
}

pub(crate) struct EngineState {
    pub(crate) config: AppConfig,
    pub(crate) status: PlayerStatus,
    pub(crate) now_playing: Option<NowPlaying>,
    /// Monotonic instant when `now_playing.position_secs` was last sampled (cleared while paused/idle).
    pub(crate) position_sample_instant: Option<std::time::Instant>,
    /// Monotonic instant & target position of the most recent explicit `seek()` to ignore stale in-flight backend ticks.
    pub(crate) last_seek: Option<(std::time::Instant, f64)>,
    /// Monotonic instant when OBS Overlay last reported BV video progress (leader election over Desktop preview).
    pub(crate) last_obs_video_progress_at: Option<std::time::Instant>,
    /// Monotonic instant when Desktop Backstage Monitor last reported BV video progress.
    pub(crate) last_desktop_video_progress_at: Option<std::time::Instant>,
    pub(crate) queue: Vec<QueueItem>,
    /// Dedicated background album pool (plays when no viewer requests are active; never blocks queue_max).
    pub(crate) album_queue: Vec<QueueItem>,
    /// Suspended album track snapshot waiting to resume once live viewer song requests finish.
    pub(crate) paused_album_track: Option<PausedAlbumTrack>,
    /// Runtime developer song-request priority override set via danmaku command (`None` = Developer default).
    pub(crate) developer_priority_override: Option<RequestPriority>,
    /// Optional simulated SC price when developer sets priority override to `RequestPriority::Gift`.
    pub(crate) developer_sc_price_override: Option<u64>,
    pub(crate) saved_playlists: Vec<SavedPlaylist>,
    pub(crate) idle_cursor: usize,
    pub(crate) last_idle_index: Option<usize>,
    pub(crate) duration_skip_triggered: bool,
    /// Monotonic counter incremented on every `play_item` / `stop` to prevent stale async fetches from overwriting newer tracks.
    pub(crate) play_generation: u64,
    /// Monotonic counter for `set_video_quality` so slower older fetches never overwrite a newer selection.
    pub(crate) video_quality_gen: u64,
    /// Set when the user pauses during `PlayerStatus::Loading` so playback starts paused cleanly.
    pub(crate) pending_pause_on_start: bool,
    /// Track ID for which `report_video_ended` has already been processed (idempotency guard).
    pub(crate) video_ended_for_track: Option<String>,
    /// Consecutive playback errors counter; trips circuit breaker at `MAX_CONSECUTIVE_PLAY_ERRORS`.
    pub(crate) consecutive_play_errors: u32,
    /// Concurrent in-flight danmaku searches reserved before async lookup so spam bursts cannot bypass cooldown/limits.
    pub(crate) in_flight_total: usize,
    pub(crate) in_flight_by_user: HashMap<String, usize>,
    pub(crate) history: Vec<QueueItem>,
    pub(crate) blacklist: Vec<BlacklistEntry>,
    pub(crate) cooldowns: HashMap<String, i64>,
    pub(crate) vote_skip_voters: HashSet<String>,
    pub(crate) recent_danmaku: VecDeque<DanmakuMessage>,
    pub(crate) room_id: Option<u64>,
    pub(crate) room_state: ConnectionState,
    pub(crate) room_message: Option<String>,
    pub(crate) room_statuses: HashMap<String, RoomStatusInfo>,
    pub(crate) last_update_check: Option<UpdateCheckResult>,
    /// Ephemeral per-track pitch shift in semitones (`-6..=+6`, NEVER persisted to config).
    pub(crate) pitch_semitones: i8,
    /// Ephemeral session vocal formant preservation toggle (defaults to `true`, NEVER persisted).
    pub(crate) pitch_preserve_formants: bool,
    /// Ephemeral per-track stage lyric plane override when `lyric_auto_plane_rule != Manual`.
    pub(crate) lyric_plane_override: Option<config::CompositePlane>,
}

/// RAII guard for `/ws/spectrum?source=auto` clients so the WASAPI Process Loopback helper
/// wakes on demand when an auto-routed spectrum connects and sleeps when the last one disconnects.
pub struct AutoSpectrumWatcherGuard {
    pub(crate) counter: Arc<AtomicUsize>,
    pub(crate) wake: Arc<Notify>,
}

impl Drop for AutoSpectrumWatcherGuard {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
        self.wake.notify_one();
    }
}

/// Sniff raster image magic bytes so `/api/capture/cover/{token}` NEVER serves SVG/HTML/JS
/// (preventing localhost Stored XSS from untrusted external media thumbnails).
pub fn sniff_raster_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() < 12 {
        return None;
    }
    if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some("image/gif");
    }
    if bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.starts_with(b"BM") {
        return Some("image/bmp");
    }
    None
}

/// In-memory 64-slot LRU cache for GSMTC embedded thumbnails served at `/api/capture/cover/{token}`.
/// Strictly validates raster image magic bytes to block SVG/HTML XSS payloads.
#[derive(Default)]
pub struct CaptureCoverStore {
    entries: DashMap<String, (String, Vec<u8>)>,
    order: Mutex<VecDeque<String>>,
}

impl CaptureCoverStore {
    /// Validate raster magic bytes and store up to 64 LRU entries. Returns `None` if non-raster/SVG.
    pub fn store(&self, _claimed_mime: String, bytes: Vec<u8>) -> Option<String> {
        let sniffed_mime = sniff_raster_image_mime(&bytes)?;
        let token = format!("{:016x}", fnv1a_64(&bytes));
        let mut order = self.order.lock();
        if self.entries.contains_key(&token) {
            order.retain(|t| t != &token);
            order.push_back(token.clone());
            return Some(token);
        }
        self.entries
            .insert(token.clone(), (sniffed_mime.to_string(), bytes));
        order.push_back(token.clone());
        while order.len() > 64 {
            if let Some(oldest) = order.pop_front() {
                self.entries.remove(&oldest);
            }
        }
        Some(token)
    }

    pub fn get(&self, token: &str) -> Option<(String, Vec<u8>)> {
        self.entries.get(token).map(|r| r.value().clone())
    }
}

pub struct FireflyEngine {
    pub registry: Arc<MediaRegistry>,
    pub proxy_store: Arc<MediaProxyStore>,
    pub capture_covers: Arc<CaptureCoverStore>,
    pub chat_feed: Arc<chat_feed::LiveChatFeed>,
    pub custom_emotes: custom_emotes::CustomEmotesStore,
    pub official_fx: Arc<official_fx_store::OfficialFxStore>,
    pub events: EventBus,
    pub spectrum: Arc<firefly_audiocap::SpectrumHub>,
    pub external_spectrum: Arc<firefly_audiocap::SpectrumHub>,
    pub(crate) loopback: Arc<firefly_audiocap::ExternalLoopbackManager>,
    pub(crate) active_stage_source_tx: watch::Sender<StageSourceKind>,
    pub(crate) auto_spectrum_watchers: Arc<AtomicUsize>,
    pub(crate) wesing_spectrum_watchers: Arc<AtomicUsize>,
    pub(crate) loopback_wake: Arc<Notify>,
    pub(crate) capture_manager: Mutex<Option<CaptureManager>>,
    pub(crate) stage_router: Mutex<StageRouter>,
    pub(crate) song_mid_cover_cache: Arc<DashMap<String, String>>,
    /// Active background lyric enrichment task for internal playback (aborted on track switch/stop/manual lock).
    pub(crate) active_lyric_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
    /// Active background lyric/cover enrichment tasks per external `source_id` (aborted on track switch/manual lock).
    pub(crate) active_external_lyric_tasks: Mutex<HashMap<String, tokio::task::JoinHandle<()>>>,
    pub(crate) runtime_port: std::sync::atomic::AtomicU16,
    pub(crate) shutdown_done: AtomicBool,
    pub(crate) data_dir: PathBuf,
    pub(crate) rt_handle: tokio::runtime::Handle,
    pub(crate) updater: Arc<updater::UpdateManager>,
    pub(crate) storage: Arc<Storage>,
    pub(crate) audio: Arc<AudioController>,
    pub(crate) liveroom: Mutex<LiveRoomManager>,
    pub(crate) state: Arc<RwLock<EngineState>>,
}

impl FireflyEngine {
    pub fn default_data_dir() -> PathBuf {
        if let Some(proj) = directories::ProjectDirs::from("io.github", "Morphling0717", "FireflyStage") {
            proj.data_local_dir().to_path_buf()
        } else {
            PathBuf::from("./firefly_data")
        }
    }

    pub fn new(data_dir: Option<PathBuf>) -> Result<Arc<Self>> {
        Self::new_inner(data_dir, !cfg!(test))
    }

    /// Initialize `FireflyEngine` without spawning OS external player capture threads
    /// (keeps cross-crate integration tests 100% deterministic regardless of apps running on host).
    pub fn new_without_capture(data_dir: Option<PathBuf>) -> Result<Arc<Self>> {
        Self::new_inner(data_dir, false)
    }

    fn new_inner(data_dir: Option<PathBuf>, start_capture: bool) -> Result<Arc<Self>> {
        let rt_handle = tokio::runtime::Handle::current();
        let base_dir = data_dir.unwrap_or_else(Self::default_data_dir);
        std::fs::create_dir_all(&base_dir)?;

        let storage = Arc::new(Storage::open(&base_dir.join("firefly.db"))?);
        let mut config = storage.load_config();
        let mut queue = if config.preserve_queue_on_exit {
            let mut q = storage.load_queue();
            if let Some(last_np) = storage.load_last_now_playing() {
                if !last_np.is_idle && !q.iter().any(|x| x.id == last_np.id) {
                    q.insert(0, last_np);
                }
                let _ = storage.save_last_now_playing(None);
                let _ = storage.save_queue(&q);
            }
            q
        } else {
            let _ = storage.save_queue(&[]);
            let _ = storage.save_last_now_playing(None);
            Vec::new()
        };
        queue.retain(|q| !q.is_idle);
        let saved_playlists = storage.load_saved_playlists();
        if !saved_playlists.iter().any(|p| p.id == config.active_playlist_id) {
            if let Some(first) = saved_playlists.first() {
                config.active_playlist_id = first.id.clone();
            }
        }
        let blacklist = storage.load_blacklist();
        let history = storage.load_history(50);
        let sessions = storage.load_sessions();

        let local_dirs: Vec<PathBuf> = config
            .local_music_dirs
            .iter()
            .map(PathBuf::from)
            .collect();
        let registry = Arc::new(MediaRegistry::with_defaults(local_dirs));
        registry.restore_all_sessions(&sessions);

        let spectrum = Arc::new(firefly_audiocap::SpectrumHub::new());
        let external_spectrum = Arc::new(firefly_audiocap::SpectrumHub::new());
        let loopback = Arc::new(firefly_audiocap::ExternalLoopbackManager::new(Arc::clone(
            &external_spectrum,
        )));
        let (active_stage_source_tx, _) = watch::channel(StageSourceKind::Internal);
        let auto_spectrum_watchers = Arc::new(AtomicUsize::new(0));
        let loopback_wake = Arc::new(Notify::new());
        let (audio_ev_tx, audio_ev_rx) = tokio_mpsc::unbounded_channel();
        let audio = Arc::new(AudioController::spawn(
            base_dir.join("cache"),
            config.audio_output_device.clone(),
            config.audio_backend,
            config.mpv_path.clone(),
            config.mpv_extra_args.clone(),
            config.loudness,
            Arc::clone(&spectrum),
            audio_ev_tx,
            rt_handle.clone(),
        ));

        let mut initial_room_statuses = HashMap::new();
        for prof in &config.saved_rooms {
            initial_room_statuses.insert(
                prof.id.clone(),
                RoomStatusInfo {
                    id: prof.id.clone(),
                    label: prof.label.clone(),
                    kind: prof.target.kind_name().into(),
                    platform: prof.target.platform(),
                    room_id: prof.target.initial_room_id(),
                    display_room_id: prof.target.display_room_id(),
                    state: ConnectionState::Disconnected,
                    message: Some("未连接".into()),
                },
            );
        }

        let liveroom = LiveRoomManager::new_with_handle(rt_handle.clone());
        liveroom.set_emoticon_cache_path(base_dir.join("bilibili_emoticon_index.json"));
        if start_capture {
            liveroom
                .emoticon_catalog()
                .ensure_background_sync_started(&rt_handle);
        }
        let emoticon_catalog = liveroom.emoticon_catalog().clone();
        let liveroom_rx = liveroom.subscribe();

        let initial_capture_settings = CaptureRuntimeSettings {
            enabled: config.capture.enabled,
            wesing_enabled: config.capture.wesing_enabled,
            gsmtc_enabled: config.capture.gsmtc_enabled,
            gsmtc_ignore_browsers: config.capture.gsmtc_ignore_browsers,
            gsmtc_ignored_apps: config.capture.gsmtc_ignored_apps.clone(),
        };

        let (capture_mgr, capture_rx) = if start_capture {
            let (mgr, rx) = CaptureManager::spawn(initial_capture_settings);
            (Some(mgr), Some(rx))
        } else {
            (None, None)
        };

        let updater = Arc::new(updater::UpdateManager::new(
            updater::UpdaterConfig::production(env!("CARGO_PKG_VERSION"), &base_dir),
        ));

        let official_fx_catalog = firefly_liveroom::DynamicOfficialFxCatalog::load_or_new(&base_dir);
        let official_fx = Arc::new(official_fx_store::OfficialFxStore::new(
            &base_dir,
            official_fx_catalog.clone(),
        ));
        if start_capture {
            official_fx_catalog.spawn_background_refresh(
                &rt_handle,
                config.room_id.unwrap_or(1),
                false,
            );
            official_fx.spawn_prewarm_guards(&rt_handle);
        }

        let custom_emotes = custom_emotes::CustomEmotesStore::new(&base_dir);
        let emoticon_updates_rx = emoticon_catalog.subscribe_updates();

        let chat_feed = Arc::new(chat_feed::LiveChatFeed::with_catalogs_and_custom_emotes(
            config.danmaku.clone(),
            emoticon_catalog,
            official_fx_catalog,
            custom_emotes.clone(),
            start_capture.then(|| rt_handle.clone()),
        ));
        if let Some(rid) = config.room_id {
            chat_feed.notify_room_changed(Some(rid));
        }

        // Background watcher: whenever Bilibili's animated emote catalog loads a new batch
        // (initial 4s reverse crawl OR real-time discovery of a newly launched pack), retroactively
        // upgrade any already-displayed static stickers/emots on screen into live animations!
        if start_capture {
            let cf = Arc::clone(&chat_feed);
            let mut rx = emoticon_updates_rx;
            rt_handle.spawn(async move {
                while rx.changed().await.is_ok() {
                    // Coalesce burst updates from concurrent sync workers
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    let _ = rx.borrow_and_update();
                    let upgraded = cf.re_enrich_cached_items();
                    if upgraded > 0 {
                        tracing::debug!(
                            upgraded,
                            "Retroactively upgraded cached live danmaku stickers to animated WebP/GIF"
                        );
                    }
                }
            });
        }

        let engine = Arc::new(Self {
            registry,
            proxy_store: Arc::new(MediaProxyStore::default()),
            capture_covers: Arc::new(CaptureCoverStore::default()),
            chat_feed,
            custom_emotes,
            official_fx,
            events: EventBus::new(2048),
            spectrum,
            external_spectrum,
            loopback,
            active_stage_source_tx,
            auto_spectrum_watchers,
            wesing_spectrum_watchers: Arc::new(AtomicUsize::new(0)),
            loopback_wake,
            capture_manager: Mutex::new(capture_mgr),
            stage_router: Mutex::new(StageRouter::new()),
            song_mid_cover_cache: Arc::new(DashMap::new()),
            active_lyric_task: Mutex::new(None),
            active_external_lyric_tasks: Mutex::new(HashMap::new()),
            runtime_port: std::sync::atomic::AtomicU16::new(config.server_port),
            shutdown_done: AtomicBool::new(false),
            data_dir: base_dir,
            rt_handle,
            updater,
            storage,
            audio,
            liveroom: Mutex::new(liveroom),
            state: Arc::new(RwLock::new(EngineState {
                room_id: config.room_id,
                config,
                status: PlayerStatus::Idle,
                now_playing: None,
                position_sample_instant: None,
                last_seek: None,
                last_obs_video_progress_at: None,
                last_desktop_video_progress_at: None,
                queue,
                album_queue: Vec::new(),
                paused_album_track: None,
                developer_priority_override: None,
                developer_sc_price_override: None,
                saved_playlists,
                idle_cursor: 0,
                last_idle_index: None,
                duration_skip_triggered: false,
                play_generation: 0,
                video_quality_gen: 0,
                pending_pause_on_start: false,
                video_ended_for_track: None,
                consecutive_play_errors: 0,
                in_flight_total: 0,
                in_flight_by_user: HashMap::new(),
                history,
                blacklist,
                cooldowns: HashMap::new(),
                vote_skip_voters: HashSet::new(),
                recent_danmaku: VecDeque::with_capacity(120),
                room_state: ConnectionState::Disconnected,
                room_message: None,
                room_statuses: initial_room_statuses,
                last_update_check: None,
                pitch_semitones: 0,
                pitch_preserve_formants: true,
                lyric_plane_override: None,
            })),
        });

        engine.spawn_audio_event_loop(audio_ev_rx);
        engine.spawn_liveroom_event_loop(liveroom_rx);
        if let Some(cap_rx) = capture_rx {
            engine.spawn_capture_event_loop(cap_rx);
        }

        // Auto-connect saved multi-room profiles (or legacy single room_id)
        let (auto_conn, saved_room, saved_profiles, auto_updates) = {
            let st = engine.state.read();
            (
                st.config.auto_connect_room,
                st.config.room_id,
                st.config.saved_rooms.clone(),
                st.config.auto_check_updates,
            )
        };
        let mut connected_any = false;
        for prof in saved_profiles {
            if prof.auto_connect {
                // Defer DouyinWebview auto-connect until the desktop host attaches `DouyinWebviewDriver`.
                if matches!(
                    prof.target,
                    firefly_liveroom::RoomConnectionKind::DouyinWebview { .. }
                ) {
                    continue;
                }
                engine.connect_room_profile(prof);
                connected_any = true;
            }
        }
        if !connected_any && auto_conn {
            if let Some(rid) = saved_room {
                engine.connect_room(rid, None);
            }
        }

        // Background cleanup of stale downloaded installers from previous upgrades
        {
            let upd = Arc::clone(&engine.updater);
            engine.rt_handle.spawn_blocking(move || {
                let removed = upd.cleanup_stale_installers();
                if !removed.is_empty() {
                    tracing::info!("Cleaned stale update files: {:?}", removed);
                }
            });
        }

        // Background non-blocking China-mirror-first signed update check
        if auto_updates {
            let eng = Arc::clone(&engine);
            engine.rt_handle.spawn(async move {
                tokio::time::sleep(Duration::from_secs(3)).await;
                let res = eng.check_for_updates().await;
                if res.has_update {
                    eng.emit_toast(
                        "info",
                        "发现 歌匣 · Canto 新版本",
                        res.status_message.clone(),
                    );
                }
            });
        }

        // Background auto-sync for NetEase Daily Recommend playlist (startup + hourly daily check)
        {
            let eng = Arc::clone(&engine);
            engine.rt_handle.spawn(async move {
                tokio::time::sleep(Duration::from_secs(2)).await;
                let _ = eng.sync_netease_daily_recommend(false).await;
                let mut ticker = tokio::time::interval_at(
                    tokio::time::Instant::now() + Duration::from_secs(3600),
                    Duration::from_secs(3600),
                );
                loop {
                    ticker.tick().await;
                    let _ = eng.sync_netease_daily_recommend(false).await;
                }
            });
        }

        Ok(engine)
    }


    pub fn data_dir(&self) -> PathBuf {
        self.data_dir.clone()
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.data_dir.join("logs")
    }


    pub fn runtime_port(&self) -> u16 {
        self.runtime_port.load(Ordering::Acquire)
    }

    pub fn set_runtime_port(&self, port: u16) {
        if port > 0 {
            self.runtime_port.store(port, Ordering::Release);
        }
    }

    pub fn liveroom_diagnostics(&self) -> firefly_liveroom::LiveRoomDiagnosticsSnapshot {
        self.liveroom.lock().diagnostics_snapshot()
    }

    /// Rescan `{data_dir}/custom-emotes/` and immediately re-enrich currently displayed danmaku.
    pub fn reload_custom_emotes(&self) -> usize {
        let count = self.custom_emotes.reload();
        let _ = self.chat_feed.re_enrich_cached_items();
        count
    }

    pub(crate) fn cancel_active_lyric_task(&self) {
        if let Some(handle) = self.active_lyric_task.lock().take() {
            handle.abort();
        }
    }

    pub(crate) fn replace_active_lyric_task(&self, handle: tokio::task::JoinHandle<()>) {
        if let Some(prev) = self.active_lyric_task.lock().replace(handle) {
            prev.abort();
        }
    }

    pub(crate) fn cancel_external_lyric_task(&self, source_id: &str) {
        if let Some(handle) = self.active_external_lyric_tasks.lock().remove(source_id) {
            handle.abort();
        }
    }

    pub(crate) fn replace_external_lyric_task(
        &self,
        source_id: String,
        handle: tokio::task::JoinHandle<()>,
    ) {
        if let Some(prev) = self
            .active_external_lyric_tasks
            .lock()
            .insert(source_id, handle)
        {
            prev.abort();
        }
    }

    pub(crate) fn cancel_all_lyric_tasks(&self) {
        self.cancel_active_lyric_task();
        let mut tasks = self.active_external_lyric_tasks.lock();
        for (_, handle) in tasks.drain() {
            handle.abort();
        }
    }

}
