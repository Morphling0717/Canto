use base64::Engine as _;
use firefly_core::config::{AppConfig, AutoPlayMode, PlayOrderMode};
use firefly_core::effect_mods::EffectModInfo;
use firefly_core::model::{
    BlacklistEntry, BlacklistKind, FireflyBackupBundle, PlaybackMode, QueueItem, SavedPlaylist,
    StageSnapshot,
};
use firefly_core::mpv::MpvProbeResult;
use firefly_core::obs::{ObsInjectResult, ObsProbeStatus};
use firefly_core::player::AudioDeviceInfo;
use firefly_core::updater::UpdateCheckResult;
use firefly_core::FireflyEngine;
use firefly_liveroom::SavedRoomProfile;
use firefly_miaosic::{MediaInfo, ProviderAuthStatus, QrLoginPollResult, QrLoginSession};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

pub const DESKTOP_LYRICS_LABEL: &str = "desktop-lyrics";
pub const DESKTOP_LYRICS_STATE_EVENT: &str = "firefly://desktop-lyrics-state";
/// Must match `tauri.conf.json` `windows[0].additionalBrowserArgs` byte-for-byte so both
/// `"main"` and `"desktop-lyrics"` share the same WebView2 Environment without occlusion/background throttling.
const WEBVIEW2_NO_THROTTLE_ARGS: &str = "--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

#[derive(Debug, Clone, Copy, Serialize)]
pub struct DesktopLyricsStatus {
    pub visible: bool,
    pub click_through: bool,
}

pub struct AppState {
    pub engine: Arc<FireflyEngine>,
    pub spout: Arc<firefly_spout::SpoutManager>,
    /// Serializes `apply_spout_config` / `apply_spout_preset` read-modify-write commits so
    /// concurrent UI actions and `ConfigUpdated` never race or apply stale Spout configs.
    pub spout_config_commit_lock: Arc<parking_lot::Mutex<()>>,
    /// Monotonic version counter shared with `lib.rs` `ConfigUpdated` forwarder.
    pub spout_config_seq: Arc<AtomicU64>,
    /// Last SpoutConfig already dispatched to `SpoutCoordinator` (dedupes `ConfigUpdated`).
    pub last_spout_cfg: Arc<parking_lot::Mutex<firefly_core::config::SpoutConfig>>,
    pub hotkeys: Arc<crate::hotkeys::GlobalHotkeyManager>,
    pub playercap_rt: Arc<firefly_server::playercap::PlayerCapRuntime>,
    pub remote_hub: Arc<firefly_server::remote::RemoteHub>,
    pub desktop_lyrics_click_through: Arc<AtomicBool>,
    /// Serializes lazy creation/show/hide/click-through changes so rapid double-clicks
    /// can never race to create two `"desktop-lyrics"` windows simultaneously.
    pub desktop_lyrics_lock: Arc<parking_lot::Mutex<()>>,
    /// Held for the process lifetime and released cleanly before `restart_as_admin` relaunches.
    pub single_instance: parking_lot::Mutex<Option<crate::single_instance::SingleInstanceGuard>>,
}

/// Convert persisted `firefly-core` `SpoutConfig` into `firefly-spout` runtime config.
pub fn to_spout_runtime_config(
    cfg: &firefly_core::config::SpoutConfig,
) -> firefly_spout::SpoutRuntimeConfig {
    let map_alpha = |a: firefly_core::config::SpoutAlphaMode| match a {
        firefly_core::config::SpoutAlphaMode::Straight => firefly_spout::SpoutAlphaMode::Straight,
        firefly_core::config::SpoutAlphaMode::Premultiplied => {
            firefly_spout::SpoutAlphaMode::Premultiplied
        }
        firefly_core::config::SpoutAlphaMode::UnityBlendCompat => {
            firefly_spout::SpoutAlphaMode::UnityBlendCompat
        }
    };
    let map_fx = |fx: &firefly_core::config::SpoutFxConfig| firefly_spout::PostFxParams {
        alpha_mode: map_alpha(fx.alpha_mode),
        flip_y: fx.flip_y,
        gamma: fx.gamma,
        saturation: fx.saturation,
        brightness: fx.brightness,
        opacity: fx.opacity,
        edge_feather: fx.edge_feather,
        bloom_intensity: fx.bloom_intensity,
        bloom_threshold: fx.bloom_threshold,
        bass_chromatic: fx.bass_chromatic,
    };
    let map_ch =
        |ch: &firefly_core::config::SpoutChannelConfig| firefly_spout::SpoutChannelRuntimeConfig {
            enabled: ch.enabled,
            sender_name: ch.sender_name.clone(),
            width: ch.width,
            height: ch.height,
            target_fps: ch.target_fps,
            source_route: ch.source_route.clone(),
            test_pattern: ch.test_pattern,
            demo_when_idle: ch.demo_when_idle,
            fx: map_fx(&ch.fx),
        };

    let map_placement = |p: &firefly_core::config::CompositeWidgetPlacement| {
        firefly_spout::CompositeWidgetPlacement {
            x: p.x,
            y: p.y,
            scale: p.scale,
            opacity: p.opacity,
            z_index: p.z_index,
        }
    };
    let map_layout = |l: &firefly_core::config::CompositeLayoutSet| {
        firefly_spout::CompositeLayoutSet {
            board: map_placement(&l.board),
            lyrics: map_placement(&l.lyrics),
            spectrum: map_placement(&l.spectrum),
            video: map_placement(&l.video),
            video_fullscreen: l.video_fullscreen,
        }
    };

    let map_plane = |p: firefly_core::config::CompositePlane| match p {
        firefly_core::config::CompositePlane::Back => firefly_spout::CompositePlane::Back,
        firefly_core::config::CompositePlane::Front => firefly_spout::CompositePlane::Front,
    };
    let map_rule = |r: firefly_core::config::CompositeLyricAutoPlaneRule| match r {
        firefly_core::config::CompositeLyricAutoPlaneRule::Manual => {
            firefly_spout::CompositeLyricAutoPlaneRule::Manual
        }
        firefly_core::config::CompositeLyricAutoPlaneRule::SingingSourceFront => {
            firefly_spout::CompositeLyricAutoPlaneRule::SingingSourceFront
        }
        firefly_core::config::CompositeLyricAutoPlaneRule::QueueFrontIdleBack => {
            firefly_spout::CompositeLyricAutoPlaneRule::QueueFrontIdleBack
        }
    };
    let pa = &cfg.composite_options.plane_assignments;

    firefly_spout::SpoutRuntimeConfig {
        master_enabled: cfg.master_enabled,
        gpu_adapter_luid: cfg.gpu_adapter_luid,
        gpu_adapter_name: cfg.gpu_adapter_name.clone(),
        effect_layer_mode: match cfg.effect_layer_mode {
            firefly_core::config::SpoutEffectLayerMode::Full => {
                firefly_spout::SpoutEffectLayerMode::Full
            }
            firefly_core::config::SpoutEffectLayerMode::SplitBgFg => {
                firefly_spout::SpoutEffectLayerMode::SplitBgFg
            }
        },
        stage_light_style: match cfg.stage_light_style {
            firefly_core::config::SpoutStageLightStyle::Aurora => {
                firefly_spout::SpoutStageLightStyle::Aurora
            }
            firefly_core::config::SpoutStageLightStyle::StageRim => {
                firefly_spout::SpoutStageLightStyle::StageRim
            }
            firefly_core::config::SpoutStageLightStyle::PulseWash => {
                firefly_spout::SpoutStageLightStyle::PulseWash
            }
        },
        composite_options: firefly_spout::SpoutCompositeConfig {
            include_effect: cfg.composite_options.include_effect,
            include_effect_bg: cfg.composite_options.include_effect_bg,
            include_effect_lyrics: cfg.composite_options.include_effect_lyrics,
            effect_layer_mode: match cfg.composite_options.effect_layer_mode {
                firefly_core::config::CompositeEffectLayerMode::Full => {
                    firefly_spout::CompositeEffectLayerMode::Full
                }
                firefly_core::config::CompositeEffectLayerMode::FgOnly => {
                    firefly_spout::CompositeEffectLayerMode::FgOnly
                }
            },
            plane_assignments: firefly_spout::CompositePlaneAssignments {
                effect_bg: map_plane(pa.effect_bg),
                effect_lyrics: map_plane(pa.effect_lyrics),
                stage_light: map_plane(pa.stage_light),
                board: map_plane(pa.board),
                lyrics: map_plane(pa.lyrics),
                spectrum: map_plane(pa.spectrum),
                video: map_plane(pa.video),
            },
            lyric_auto_plane_rule: map_rule(cfg.composite_options.lyric_auto_plane_rule),
            include_stage_light: cfg.composite_options.include_stage_light,
            include_lyrics: cfg.composite_options.include_lyrics,
            allow_lyrics_with_effect: cfg.composite_options.allow_lyrics_with_effect,
            include_board: cfg.composite_options.include_board,
            include_spectrum: cfg.composite_options.include_spectrum,
            include_video: cfg.composite_options.include_video,
            clamp_to_safe_bounds: cfg.composite_options.clamp_to_safe_bounds,
            board_corner: cfg.composite_options.board_corner.clone(),
            board_scale: cfg.composite_options.board_scale,
            landscape_layout: Some(map_layout(&cfg.composite_options.effective_landscape_layout())),
            portrait_layout: Some(map_layout(&cfg.composite_options.effective_portrait_layout())),
        },
        stage_composite: map_ch(&cfg.stage_composite),
        board: map_ch(&cfg.board),
        video: map_ch(&cfg.video),
        lyrics: map_ch(&cfg.lyrics),
        spectrum: map_ch(&cfg.spectrum),
        effect: map_ch(&cfg.effect),
        stage_light: map_ch(&cfg.stage_light),
    }
}

pub fn current_desktop_lyrics_status(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
) -> DesktopLyricsStatus {
    let visible = app
        .get_webview_window(DESKTOP_LYRICS_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    DesktopLyricsStatus {
        visible,
        click_through: click_through.load(Ordering::Relaxed),
    }
}

/// Ordered, idempotent shutdown of all native desktop subsystems:
/// `hotkeys` -> `spout` -> `desktop-lyrics` window -> `engine` -> runtime session files.
pub fn shutdown_desktop_subsystems(app: &tauri::AppHandle, state: &AppState) {
    state.hotkeys.shutdown();
    state.spout.shutdown();
    if let Some(w) = app.get_webview_window(DESKTOP_LYRICS_LABEL) {
        let _ = w.destroy();
    }
    state.engine.prepare_shutdown();
    crate::single_instance::cleanup_runtime_session_files(&state.engine.data_dir());
}

/// Ensure a previously positioned desktop-lyrics window still intersects at least one currently
/// connected monitor (e.g. after unplugging a secondary display). If off-screen, recenter it at
/// the bottom of the primary monitor so the user never loses the teleprompter window.
fn ensure_desktop_lyrics_on_screen(app: &tauri::AppHandle, w: &tauri::WebviewWindow) {
    let Ok(pos) = w.outer_position() else {
        return;
    };
    let Ok(size) = w.outer_size() else {
        return;
    };
    let Ok(monitors) = app.available_monitors() else {
        return;
    };
    if monitors.is_empty() {
        return;
    }

    let win_left = pos.x;
    let win_top = pos.y;
    let win_right = pos.x.saturating_add(size.width as i32);
    let win_bottom = pos.y.saturating_add(size.height as i32);
    let min_overlap_x = (size.width as i32).clamp(40, 120);
    let min_overlap_y = (size.height as i32).clamp(40, 80);

    let on_any_monitor = monitors.iter().any(|m| {
        let mx = m.position().x;
        let my = m.position().y;
        let mr = mx.saturating_add(m.size().width as i32);
        let mb = my.saturating_add(m.size().height as i32);
        let overlap_x = win_right.min(mr) - win_left.max(mx);
        let overlap_y = win_bottom.min(mb) - win_top.max(my);
        overlap_x >= min_overlap_x && overlap_y >= min_overlap_y
    });

    if !on_any_monitor {
        if let Ok(Some(mon)) = app.primary_monitor() {
            let scale = mon.scale_factor().max(0.5);
            let mon_w = mon.size().width as f64 / scale;
            let mon_h = mon.size().height as f64 / scale;
            let mon_x = mon.position().x as f64 / scale;
            let mon_y = mon.position().y as f64 / scale;
            let win_w = (size.width as f64 / scale).clamp(440.0, (mon_w - 40.0).max(440.0));
            let win_h = (size.height as f64 / scale).clamp(140.0, (mon_h - 80.0).max(140.0));
            let x = mon_x + ((mon_w - win_w) / 2.0).max(20.0);
            let y = mon_y + (mon_h - win_h - 40.0).max(40.0);
            tracing::info!(
                old_x = pos.x,
                old_y = pos.y,
                new_x = x,
                new_y = y,
                "Desktop-lyrics window was off-screen after monitor change; recentering on primary display"
            );
            let _ = w.set_position(tauri::LogicalPosition::new(x, y));
        }
    }
}

pub fn toggle_desktop_lyrics_window(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
) -> Result<DesktopLyricsStatus, String> {
    let _guard = lock.lock();
    if let Some(w) = app.get_webview_window(DESKTOP_LYRICS_LABEL) {
        let is_vis = w.is_visible().unwrap_or(false);
        if is_vis {
            tracing::info!("Hiding desktop-lyrics teleprompter window");
            let _ = w.hide();
        } else {
            let ct = click_through.load(Ordering::Acquire);
            tracing::info!(click_through = ct, "Showing existing desktop-lyrics teleprompter window");
            ensure_desktop_lyrics_on_screen(app, &w);
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(ct);
        }
    } else {
        tracing::info!("Creating new desktop-lyrics teleprompter WebviewWindow off UI thread");
        let (init_w, init_h, init_pos) = if let Ok(Some(mon)) = app.primary_monitor() {
            let scale = mon.scale_factor().max(0.5);
            let mon_w = mon.size().width as f64 / scale;
            let mon_h = mon.size().height as f64 / scale;
            let mon_x = mon.position().x as f64 / scale;
            let mon_y = mon.position().y as f64 / scale;
            let w = (mon_w - 40.0).clamp(440.0, 920.0);
            let h = (mon_h - 80.0).clamp(140.0, 290.0);
            let x = mon_x + ((mon_w - w) / 2.0).max(20.0);
            let y = mon_y + (mon_h - h - 40.0).max(40.0);
            (w, h, Some((x, y)))
        } else {
            (920.0, 290.0, None)
        };

        let mut builder = tauri::WebviewWindowBuilder::new(
            app,
            DESKTOP_LYRICS_LABEL,
            tauri::WebviewUrl::App("desktop-lyrics.html".into()),
        )
        .title("歌匣 · Canto 桌面悬浮提词台")
        .inner_size(init_w, init_h)
        .min_inner_size(440.0, 140.0)
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(false)
        .resizable(true)
        .visible(true)
        .additional_browser_args(WEBVIEW2_NO_THROTTLE_ARGS);

        if let Some((x, y)) = init_pos {
            builder = builder.position(x, y);
        } else {
            builder = builder.center();
        }

        let win = builder
            .build()
            .map_err(|e| format!("创建桌面提词窗失败: {e}"))?;
        let ct = click_through.load(Ordering::Relaxed);
        let _ = win.set_always_on_top(true);
        let _ = win.set_ignore_cursor_events(ct);
        let _ = win.show();
    }

    let status = current_desktop_lyrics_status(app, click_through);
    let _ = app.emit(DESKTOP_LYRICS_STATE_EVENT, status);
    Ok(status)
}

pub fn set_desktop_lyrics_click_through_state(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
    ignore: bool,
) -> Result<DesktopLyricsStatus, String> {
    let _guard = lock.lock();
    apply_desktop_lyrics_click_through_locked(app, click_through, ignore)
}

pub fn toggle_desktop_lyrics_click_through_state(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
) -> Result<DesktopLyricsStatus, String> {
    let _guard = lock.lock();
    let next = !click_through.load(Ordering::Acquire);
    apply_desktop_lyrics_click_through_locked(app, click_through, next)
}

fn apply_desktop_lyrics_click_through_locked(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    ignore: bool,
) -> Result<DesktopLyricsStatus, String> {
    if let Some(w) = app.get_webview_window(DESKTOP_LYRICS_LABEL) {
        w.set_ignore_cursor_events(ignore)
            .map_err(|e| format!("设置提词窗鼠标穿透失败: {e}"))?;
        if !ignore && w.is_visible().unwrap_or(false) {
            let _ = w.set_always_on_top(true);
        }
    }
    click_through.store(ignore, Ordering::Release);
    let status = current_desktop_lyrics_status(app, click_through);
    let _ = app.emit(DESKTOP_LYRICS_STATE_EVENT, status);
    Ok(status)
}

#[tauri::command]
pub fn get_snapshot(state: State<'_, AppState>) -> StageSnapshot {
    state.engine.snapshot()
}

#[tauri::command]
pub async fn search_media(
    state: State<'_, AppState>,
    provider: String,
    keyword: String,
    page: Option<usize>,
    size: Option<usize>,
) -> Result<Vec<MediaInfo>, String> {
    state
        .engine
        .search(&provider, &keyword, page.unwrap_or(1), size.unwrap_or(15))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn enqueue_media(
    state: State<'_, AppState>,
    media: MediaInfo,
    mode: PlaybackMode,
    play_now: bool,
) -> Result<QueueItem, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.enqueue_manual_nowait(media, mode, play_now))
        .await
        .map_err(|e| format!("加入待播列表任务异常: {e}"))
}

#[tauri::command]
pub async fn play_next(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.play_next_nowait())
        .await
        .map_err(|e| format!("切歌任务异常: {e}"))
}

#[tauri::command]
pub fn toggle_pause(state: State<'_, AppState>) {
    state.engine.toggle_pause();
}

#[tauri::command]
pub fn stop_playback(state: State<'_, AppState>) {
    state.engine.stop();
}

#[tauri::command]
pub fn seek_playback(state: State<'_, AppState>, secs: f64) {
    state.engine.seek(secs);
}

#[tauri::command]
pub fn set_video_playback_rate(state: State<'_, AppState>, rate: f32) {
    state.engine.set_video_playback_rate(rate);
}

#[tauri::command]
pub async fn set_video_quality(
    state: State<'_, AppState>,
    quality: String,
) -> Result<(), String> {
    state
        .engine
        .set_video_quality(quality)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_system_fonts(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_system_fonts())
        .await
        .map_err(|e| format!("读取系统字体列表任务异常: {e}"))
}

#[tauri::command]
pub async fn probe_obs(
    state: State<'_, AppState>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
) -> Result<ObsProbeStatus, String> {
    Ok(state.engine.probe_obs(host, port, password).await)
}

#[tauri::command]
pub async fn inject_obs_sources(
    state: State<'_, AppState>,
    scene_name: Option<String>,
    widgets: Vec<String>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
    source: Option<String>,
) -> Result<ObsInjectResult, String> {
    state
        .engine
        .inject_obs_sources(scene_name, widgets, host, port, password, source)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn refresh_obs_sources(
    state: State<'_, AppState>,
    host: Option<String>,
    port: Option<u16>,
    password: Option<String>,
) -> Result<Vec<String>, String> {
    state
        .engine
        .refresh_obs_sources(host, port, password)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_volume(state: State<'_, AppState>, volume: f32) {
    state.engine.set_volume(volume);
}

#[tauri::command]
pub fn set_video_volume(state: State<'_, AppState>, volume: f32) {
    state.engine.set_video_volume(volume);
}

#[tauri::command]
pub async fn set_muted(state: State<'_, AppState>, muted: bool) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_muted(muted))
        .await
        .map_err(|e| format!("切换静音状态任务异常: {e}"))
}

#[tauri::command]
pub async fn set_global_video_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), String> {
    state
        .engine
        .set_global_video_enabled(enabled)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_item_mode(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    state
        .engine
        .toggle_item_playback_mode(&item_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_queue_item(&item_id))
        .await
        .map_err(|e| format!("移除待播项任务异常: {e}"))
}

#[tauri::command]
pub async fn promote_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.promote_queue_item(&item_id))
        .await
        .map_err(|e| format!("置顶待播项任务异常: {e}"))
}

#[tauri::command]
pub async fn reorder_queue(
    state: State<'_, AppState>,
    from: usize,
    to: usize,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.reorder_queue(from, to))
        .await
        .map_err(|e| format!("调整队列顺序任务异常: {e}"))
}

#[tauri::command]
pub async fn clear_queue(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.clear_queue())
        .await
        .map_err(|e| format!("清空待播列表任务异常: {e}"))
}

#[tauri::command]
pub async fn import_idle_playlist(
    state: State<'_, AppState>,
    uri: String,
) -> Result<usize, String> {
    state
        .engine
        .import_playlist_to_idle(&uri)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn remove_idle_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_idle_item(&item_id))
        .await
        .map_err(|e| format!("移除空闲歌单项任务异常: {e}"))
}

#[tauri::command]
pub async fn clear_idle_playlist(state: State<'_, AppState>) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.clear_idle_playlist())
        .await
        .map_err(|e| format!("清空空闲歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn add_blacklist(
    state: State<'_, AppState>,
    kind: BlacklistKind,
    value: String,
    exact: bool,
    reason: String,
) -> Result<BlacklistEntry, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.add_blacklist(kind, value, exact, reason)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("添加黑名单任务异常: {e}"))?
}

#[tauri::command]
pub async fn remove_blacklist(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_blacklist(&id))
        .await
        .map_err(|e| format!("移除黑名单任务异常: {e}"))
}

#[tauri::command]
pub async fn update_config(state: State<'_, AppState>, config: AppConfig) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.update_config(config).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("保存配置任务异常: {e}"))?
}

#[tauri::command]
pub async fn set_lyric_offset_ms(
    state: State<'_, AppState>,
    offset_ms: i32,
) -> Result<i32, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.set_lyric_offset_ms(offset_ms)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("保存歌词偏移任务异常: {e}"))?
}

#[tauri::command]
pub async fn search_lyric_candidates(
    state: State<'_, AppState>,
    query: String,
    target_duration_secs: Option<u64>,
) -> Result<Vec<firefly_miaosic::LyricCandidateSummary>, String> {
    Ok(state
        .engine
        .search_lyric_candidates(query, target_duration_secs)
        .await)
}

#[tauri::command]
pub async fn apply_lyric_candidate(
    state: State<'_, AppState>,
    candidate: firefly_miaosic::LyricCandidateSummary,
    target_source_id: Option<String>,
) -> Result<(), String> {
    state
        .engine
        .apply_manual_lyrics(candidate, target_source_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reset_auto_lyrics(
    state: State<'_, AppState>,
    target_source_id: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.reset_auto_lyrics(target_source_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("恢复自动歌词任务异常: {e}"))?
}

#[tauri::command]
pub fn set_track_lyric_offset_ms(
    state: State<'_, AppState>,
    offset_ms: i32,
    target_source_id: Option<String>,
) -> i32 {
    state
        .engine
        .set_track_lyric_offset_ms(offset_ms, target_source_id)
}

#[derive(serde::Serialize)]
pub struct PitchStateResponse {
    pub semitones: i8,
    pub preserve_formants: bool,
    pub capability: firefly_core::model::PitchCapability,
}

#[tauri::command]
pub fn set_pitch(
    state: State<'_, AppState>,
    semitones: i8,
    preserve_formants: Option<bool>,
) -> Result<PitchStateResponse, String> {
    state
        .engine
        .set_pitch(semitones, preserve_formants)
        .map(|(semitones, preserve_formants, capability)| PitchStateResponse {
            semitones,
            preserve_formants,
            capability,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn adjust_pitch(
    state: State<'_, AppState>,
    delta: i8,
) -> Result<PitchStateResponse, String> {
    state
        .engine
        .adjust_pitch(delta)
        .map(|(semitones, preserve_formants, capability)| PitchStateResponse {
            semitones,
            preserve_formants,
            capability,
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_pitch(state: State<'_, AppState>) -> PitchStateResponse {
    let (semitones, preserve_formants, capability) = state.engine.reset_pitch();
    PitchStateResponse {
        semitones,
        preserve_formants,
        capability,
    }
}

#[tauri::command]
pub async fn connect_room(
    state: State<'_, AppState>,
    room_id: u64,
    cookie: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.connect_room(room_id, cookie))
        .await
        .map_err(|e| format!("连接直播间任务异常: {e}"))
}

#[tauri::command]
pub fn disconnect_room(state: State<'_, AppState>) {
    state.engine.disconnect_room();
}

#[tauri::command]
pub async fn connect_room_profile(
    state: State<'_, AppState>,
    profile: SavedRoomProfile,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.connect_room_profile(profile))
        .await
        .map_err(|e| format!("连接直播间配置任务异常: {e}"))
}

#[tauri::command]
pub fn disconnect_room_slot(state: State<'_, AppState>, slot_id: String) {
    state.engine.disconnect_room_slot(&slot_id);
}

#[tauri::command]
pub async fn remove_room_profile(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_room_profile(&slot_id))
        .await
        .map_err(|e| format!("移除直播间配置任务异常: {e}"))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn inject_mock_danmaku(
    state: State<'_, AppState>,
    username: String,
    uid: Option<String>,
    is_anchor: Option<bool>,
    is_admin: bool,
    guard_level: u8,
    medal_name: Option<String>,
    medal_level: Option<u32>,
    medal_lighted: Option<bool>,
    text: String,
    sc_price_cny: Option<u64>,
) {
    state.engine.inject_mock_danmaku_full(
        username,
        uid,
        is_anchor.unwrap_or(false),
        is_admin,
        guard_level,
        medal_name,
        medal_level,
        medal_lighted,
        text,
        sc_price_cny,
    );
}

#[tauri::command]
pub async fn get_auth_statuses(state: State<'_, AppState>) -> Result<Vec<ProviderAuthStatus>, String> {
    Ok(state.engine.auth_statuses().await)
}

#[tauri::command]
pub async fn qr_login_start(
    state: State<'_, AppState>,
    provider: String,
    channel: Option<String>,
) -> Result<QrLoginSession, String> {
    state
        .engine
        .qr_login_start_channel(&provider, channel.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn qr_login_poll(
    state: State<'_, AppState>,
    session: QrLoginSession,
) -> Result<QrLoginPollResult, String> {
    state
        .engine
        .qr_login_poll(&session)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_provider_cookie(
    state: State<'_, AppState>,
    provider: String,
    cookie: String,
) -> Result<ProviderAuthStatus, String> {
    state
        .engine
        .set_provider_cookie(&provider, &cookie)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn logout_provider(state: State<'_, AppState>, provider: String) -> Result<(), String> {
    state
        .engine
        .logout_provider(&provider)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn report_video_progress(
    state: State<'_, AppState>,
    track_id: String,
    position_secs: f64,
    duration_secs: f64,
) {
    state
        .engine
        .report_video_progress_with_origin(&track_id, position_secs, duration_secs, false);
}

#[tauri::command]
pub async fn report_video_ended(
    state: State<'_, AppState>,
    track_id: String,
) -> Result<(), String> {
    state
        .engine
        .report_video_ended(&track_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_audio_devices(
    state: State<'_, AppState>,
) -> Result<Vec<AudioDeviceInfo>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_audio_devices())
        .await
        .map_err(|e| format!("枚举音频设备任务异常: {e}"))
}

#[tauri::command]
pub async fn set_audio_output_device(
    state: State<'_, AppState>,
    device_name: Option<String>,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_audio_output_device(device_name))
        .await
        .map_err(|e| format!("切换音频设备任务异常: {e}"))
}

#[tauri::command]
pub async fn rescan_local_library(state: State<'_, AppState>) -> Result<usize, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.rescan_local_library())
        .await
        .map_err(|e| format!("扫描本地曲库任务异常: {e}"))
}

#[tauri::command]
pub async fn set_play_order_mode(
    state: State<'_, AppState>,
    mode: PlayOrderMode,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_play_order_mode(mode))
        .await
        .map_err(|e| format!("切换播放顺序任务异常: {e}"))
}

#[tauri::command]
pub async fn create_playlist(
    state: State<'_, AppState>,
    name: String,
) -> Result<SavedPlaylist, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.create_playlist(name))
        .await
        .map_err(|e| format!("创建歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn rename_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
    name: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.rename_playlist(&playlist_id, name))
        .await
        .map_err(|e| format!("重命名歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn delete_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.delete_playlist(&playlist_id))
        .await
        .map_err(|e| format!("删除歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn set_active_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_active_playlist(&playlist_id))
        .await
        .map_err(|e| format!("切换活动歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn import_playlist_to(
    state: State<'_, AppState>,
    playlist_id: Option<String>,
    uri: String,
) -> Result<usize, String> {
    state
        .engine
        .import_playlist_to(playlist_id.as_deref(), &uri)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_media_to_playlist(
    state: State<'_, AppState>,
    playlist_id: Option<String>,
    media: MediaInfo,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.add_media_to_playlist(playlist_id.as_deref(), media))
        .await
        .map_err(|e| format!("添加歌曲到歌单任务异常: {e}"))
}

#[tauri::command]
pub async fn refresh_playlist(
    state: State<'_, AppState>,
    playlist_id: String,
) -> Result<usize, String> {
    state
        .engine
        .refresh_playlist(&playlist_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn play_playlist_item(
    state: State<'_, AppState>,
    playlist_id: String,
    item_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.play_playlist_item_nowait(&playlist_id, &item_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("播放歌单曲目任务异常: {e}"))?
}

#[tauri::command]
pub async fn remove_playlist_item(
    state: State<'_, AppState>,
    playlist_id: String,
    item_id: String,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.remove_playlist_item(&playlist_id, &item_id))
        .await
        .map_err(|e| format!("移除歌单曲目任务异常: {e}"))
}

#[tauri::command]
pub async fn sync_netease_daily(state: State<'_, AppState>) -> Result<usize, String> {
    state
        .engine
        .sync_netease_daily_recommend(true)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn probe_mpv(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<MpvProbeResult, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.probe_mpv(path.as_deref()))
        .await
        .map_err(|e| format!("检测 mpv 任务异常: {e}"))
}

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    Ok(state.engine.check_for_updates().await)
}

#[tauri::command]
pub async fn download_update(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    state.engine.download_update().await
}

#[tauri::command]
pub fn cancel_update_download(state: State<'_, AppState>) -> bool {
    state.engine.cancel_update_download()
}

/// Live-safe installer launcher: re-verifies SHA-256 on disk (TOCTOU guard), launches the verified
/// NSIS installer with CWD set to the updates folder (never inheriting the install directory handle),
/// cleanly tears down audio/OBS/danmaku & single-instance mutex, and exits FireflyStage.
#[tauri::command]
pub async fn install_downloaded_update(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let eng = Arc::clone(&state.engine);
        let installer_path = tokio::task::spawn_blocking(move || {
            eng.prepare_verified_installer_path()
        })
        .await
        .map_err(|e| format!("校验安装包任务异常: {e}"))??;

        let installer_dir = installer_path
            .parent()
            .ok_or_else(|| "无法解析安装包所在目录".to_string())?
            .to_path_buf();

        // Release single-instance mutex before spawning the installer so the upgraded app can launch cleanly.
        let prev_guard = state.single_instance.lock().take();
        drop(prev_guard);

        let ret = tokio::task::spawn_blocking(move || {
            let verb: Vec<u16> = OsStr::new("runas")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let file: Vec<u16> = installer_path
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let dir: Vec<u16> = installer_dir
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    std::ptr::null(),
                    dir.as_ptr(),
                    1, // SW_SHOWNORMAL
                )
            }
        })
        .await
        .map_err(|e| format!("启动安装程序任务异常: {e}"))?;

        if ret <= 32 {
            *state.single_instance.lock() = crate::single_instance::reacquire_mutex_only();
            return Err("启动安装程序失败或已取消管理员授权弹窗".into());
        }

        shutdown_desktop_subsystems(&app, &state);
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
        Err("应用内自动安装目前仅支持 Windows 平台".into())
    }
}

#[tauri::command]
pub async fn set_manual_only_mode(state: State<'_, AppState>, enabled: bool) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_manual_only_mode(enabled))
        .await
        .map_err(|e| format!("切换点歌模式任务异常: {e}"))
}

#[tauri::command]
pub async fn set_auto_play_mode(
    state: State<'_, AppState>,
    mode: AutoPlayMode,
) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.set_auto_play_mode(mode))
        .await
        .map_err(|e| format!("切换连播模式任务异常: {e}"))
}

#[tauri::command]
pub async fn play_queue_item(state: State<'_, AppState>, item_id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.play_queue_item_nowait(&item_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("插播待播项任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("仅支持打开 http/https 外部链接".into());
    }
    tokio::task::spawn_blocking(move || {
        use tauri_plugin_shell::ShellExt;
        #[allow(deprecated)]
        app.shell()
            .open(&trimmed, None)
            .map_err(|e| format!("打开系统浏览器失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开外部链接任务异常: {e}"))?
}

#[tauri::command]
pub async fn export_backup(state: State<'_, AppState>) -> Result<FireflyBackupBundle, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.export_backup())
        .await
        .map_err(|e| format!("导出备份任务异常: {e}"))
}

#[tauri::command]
pub async fn import_backup(
    state: State<'_, AppState>,
    bundle: FireflyBackupBundle,
) -> Result<String, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.import_backup(bundle).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("导入备份任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_logs_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.engine.logs_dir();
    tokio::task::spawn_blocking(move || {
        firefly_core::logging::open_directory_in_os(&dir)
            .map_err(|e| format!("打开日志目录失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开日志目录任务异常: {e}"))?
}

#[tauri::command]
pub async fn open_data_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.engine.data_dir();
    tokio::task::spawn_blocking(move || {
        firefly_core::logging::open_directory_in_os(&dir)
            .map_err(|e| format!("打开数据目录失败: {e}"))
    })
    .await
    .map_err(|e| format!("打开数据目录任务异常: {e}"))?
}

/// IMPORTANT: Must be `async` + off the main UI thread on Windows!
/// Calling `WebviewWindowBuilder::build()` synchronously in a Tauri command deadlocks
/// WebView2 COM STA initialization (`wry#583`), leaving a blank transparent HWND that blocks clicks.
#[tauri::command]
pub async fn toggle_desktop_lyrics(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<DesktopLyricsStatus, String> {
    let ct = Arc::clone(&state.desktop_lyrics_click_through);
    let lock = Arc::clone(&state.desktop_lyrics_lock);
    tauri::async_runtime::spawn_blocking(move || toggle_desktop_lyrics_window(&app, &ct, &lock))
        .await
        .map_err(|e| format!("切换桌面提词窗任务异常: {e}"))?
}

#[tauri::command]
pub async fn set_desktop_lyrics_click_through(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    ignore: bool,
) -> Result<DesktopLyricsStatus, String> {
    let ct = Arc::clone(&state.desktop_lyrics_click_through);
    let lock = Arc::clone(&state.desktop_lyrics_lock);
    tauri::async_runtime::spawn_blocking(move || {
        set_desktop_lyrics_click_through_state(&app, &ct, &lock, ignore)
    })
    .await
    .map_err(|e| format!("设置提词窗鼠标穿透任务异常: {e}"))?
}

#[tauri::command]
pub fn get_desktop_lyrics_state(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> DesktopLyricsStatus {
    current_desktop_lyrics_status(&app, &state.desktop_lyrics_click_through)
}

/// Defense-in-depth fallback command: relaunch FireflyStage elevated via Windows `ShellExecuteW("runas")`.
#[tauri::command]
pub async fn restart_as_admin(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut std::ffi::c_void,
                lp_operation: *const u16,
                lp_file: *const u16,
                lp_parameters: *const u16,
                lp_directory: *const u16,
                n_show_cmd: i32,
            ) -> isize;
        }

        let exe = std::env::current_exe().map_err(|e| format!("无法获取当前程序路径: {e}"))?;
        let pid = std::process::id();

        // Release our single-instance mutex BEFORE launching the elevated child; if the user
        // cancels the UAC prompt, re-acquire cleanly without exiting.
        let prev_guard = state.single_instance.lock().take();
        drop(prev_guard);

        let ret = tokio::task::spawn_blocking(move || {
            let verb: Vec<u16> = OsStr::new("runas")
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let file: Vec<u16> = exe
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let params_str = format!("--wait-pid {pid}");
            let params: Vec<u16> = OsStr::new(&params_str)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    params.as_ptr(),
                    std::ptr::null(),
                    1, // SW_SHOWNORMAL
                )
            }
        })
        .await
        .map_err(|e| format!("管理员重启任务异常: {e}"))?;

        if ret <= 32 {
            *state.single_instance.lock() = crate::single_instance::reacquire_mutex_only();
            return Err("未获得管理员权限或用户取消了 UAC 提权弹窗".into());
        }
        shutdown_desktop_subsystems(&app, &state);
        app.exit(0);
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, state);
        Err("管理员权限重启仅支持 Windows 平台".into())
    }
}

#[tauri::command]
pub fn get_playercap_status(
    state: State<'_, AppState>,
) -> firefly_server::playercap::PlayerCapRuntimeStatus {
    state.playercap_rt.status()
}

#[tauri::command]
pub async fn list_effect_mods(state: State<'_, AppState>) -> Result<Vec<EffectModInfo>, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.list_effect_mods())
        .await
        .map_err(|e| format!("读取特效模组列表任务异常: {e}"))
}

#[tauri::command]
pub async fn import_effect_mod_zip(
    state: State<'_, AppState>,
    zip_base64: String,
) -> Result<EffectModInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(zip_base64.trim())
            .map_err(|_| "无效的 ZIP Base64 数据".to_string())?;
        eng.import_effect_mod_zip(&bytes).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("导入特效模组任务异常: {e}"))?
}

#[tauri::command]
pub async fn toggle_effect_mod(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
    expected_sha256: Option<String>,
) -> Result<EffectModInfo, String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || {
        eng.toggle_effect_mod_verified(&id, enabled, expected_sha256.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("切换特效模组任务异常: {e}"))?
}

#[tauri::command]
pub async fn delete_effect_mod(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let eng = Arc::clone(&state.engine);
    tokio::task::spawn_blocking(move || eng.delete_effect_mod(&id).map_err(|e| e.to_string()))
        .await
        .map_err(|e| format!("删除特效模组任务异常: {e}"))?
}

#[tauri::command]
pub async fn clear_album_queue(state: State<'_, AppState>) -> Result<(), String> {
    state
        .engine
        .clear_album_queue()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reset_developer_priority(state: State<'_, AppState>) {
    state.engine.reset_developer_priority();
}

#[tauri::command]
pub fn resync_video_now(state: State<'_, AppState>) {
    state.engine.resync_video_now();
}

#[tauri::command]
pub async fn get_remote_pairing_info(
    state: State<'_, AppState>,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let snap = state.engine.snapshot();
    let allow_lan = snap.config.allow_lan_remote;
    let port = snap.config.server_port;
    tokio::task::spawn_blocking(move || hub.pairing_info(allow_lan, port))
        .await
        .map_err(|e| format!("获取手机遥控信息失败: {e}"))
}

#[tauri::command]
pub async fn refresh_remote_pairing_code(
    state: State<'_, AppState>,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let snap = state.engine.snapshot();
    let allow_lan = snap.config.allow_lan_remote;
    let port = snap.config.server_port;
    tokio::task::spawn_blocking(move || {
        hub.refresh_pairing_ticket();
        hub.pairing_info(allow_lan, port)
    })
    .await
    .map_err(|e| format!("刷新配对二维码失败: {e}"))
}

#[tauri::command]
pub async fn set_remote_preferred_ip(
    state: State<'_, AppState>,
    ip: String,
) -> Result<firefly_server::remote::RemotePairingInfo, String> {
    let hub = Arc::clone(&state.remote_hub);
    let snap = state.engine.snapshot();
    let allow_lan = snap.config.allow_lan_remote;
    let port = snap.config.server_port;
    tokio::task::spawn_blocking(move || {
        hub.set_preferred_ip(ip);
        hub.pairing_info(allow_lan, port)
    })
    .await
    .map_err(|e| format!("切换推荐网卡失败: {e}"))
}

#[tauri::command]
pub async fn revoke_remote_device(
    state: State<'_, AppState>,
    device_id: String,
) -> Result<bool, String> {
    let hub = Arc::clone(&state.remote_hub);
    tokio::task::spawn_blocking(move || hub.revoke_device(&device_id))
        .await
        .map_err(|e| format!("吊销遥控设备任务异常: {e}"))
}

#[tauri::command]
pub async fn rename_remote_device(
    state: State<'_, AppState>,
    device_id: String,
    name: String,
) -> Result<bool, String> {
    let hub = Arc::clone(&state.remote_hub);
    tokio::task::spawn_blocking(move || hub.rename_device(&device_id, &name))
        .await
        .map_err(|e| format!("重命名遥控设备任务异常: {e}"))
}

#[tauri::command]
pub async fn repair_windows_firewall(state: State<'_, AppState>) -> Result<String, String> {
    let port = state.engine.snapshot().config.server_port;
    tokio::task::spawn_blocking(move || firefly_server::remote::repair_windows_firewall_rule(port))
        .await
        .map_err(|e| format!("防火墙放行任务异常: {e}"))?
}

#[tauri::command]
pub async fn get_spout_status(
    state: State<'_, AppState>,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    // Nanosecond `Arc::clone` from `SpoutCoordinator`'s lock-free snapshot cache (never blocks).
    Ok(state.spout.status())
}

#[tauri::command]
pub async fn apply_spout_config(
    state: State<'_, AppState>,
    mut spout: firefly_core::config::SpoutConfig,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    spout.sanitize();
    let engine = Arc::clone(&state.engine);
    let mgr = Arc::clone(&state.spout);
    let commit_lock = Arc::clone(&state.spout_config_commit_lock);
    let seq = Arc::clone(&state.spout_config_seq);
    let last_cfg = Arc::clone(&state.last_spout_cfg);

    tokio::task::spawn_blocking(move || {
        let (ver, runtime_cfg) = {
            let _commit_guard = commit_lock.lock();
            let mut cfg = engine.snapshot().config;
            cfg.spout = spout.clone();
            engine
                .update_config(cfg)
                .map_err(|e| format!("保存 Spout2 配置失败: {e}"))?;
            let ver = seq.fetch_add(1, Ordering::SeqCst) + 1;
            *last_cfg.lock() = spout.clone();
            (ver, to_spout_runtime_config(&spout))
        };
        mgr.apply_config_versioned(ver, runtime_cfg)
            .map_err(|e| format!("启动或更新 Spout2 输出失败: {e}"))
    })
    .await
    .map_err(|e| format!("应用 Spout2 配置任务异常: {e}"))?
}

#[tauri::command]
pub async fn list_spout_gpu_adapters(
    state: State<'_, AppState>,
) -> Result<Vec<firefly_spout::GpuAdapterInfo>, String> {
    let spout = Arc::clone(&state.spout);
    tokio::task::spawn_blocking(move || spout.list_gpu_adapters())
        .await
        .map_err(|e| format!("枚举 DXGI 显卡失败: {e}"))
}

#[tauri::command]
pub async fn list_active_spout_senders(
    state: State<'_, AppState>,
) -> Result<Vec<firefly_spout::ExternalSpoutSenderInfo>, String> {
    let spout = Arc::clone(&state.spout);
    tokio::task::spawn_blocking(move || spout.list_active_senders())
        .await
        .map_err(|e| format!("探测系统 Spout2 活跃源失败: {e}"))
}

#[tauri::command]
pub async fn apply_spout_preset(
    state: State<'_, AppState>,
    preset: String,
) -> Result<firefly_spout::SpoutStatusSnapshot, String> {
    let engine = Arc::clone(&state.engine);
    let mgr = Arc::clone(&state.spout);
    let commit_lock = Arc::clone(&state.spout_config_commit_lock);
    let seq = Arc::clone(&state.spout_config_seq);
    let last_cfg = Arc::clone(&state.last_spout_cfg);

    tokio::task::spawn_blocking(move || {
        let (ver, runtime_cfg) = {
            let _commit_guard = commit_lock.lock();
            let mut cfg = engine.snapshot().config;
            if !cfg.spout.apply_preset(&preset) {
                return Err(format!("未知的 Spout2 场景预设: {preset}"));
            }
            let updated_spout = cfg.spout.clone();
            engine
                .update_config(cfg)
                .map_err(|e| format!("保存 Spout2 预设失败: {e}"))?;
            let ver = seq.fetch_add(1, Ordering::SeqCst) + 1;
            *last_cfg.lock() = updated_spout.clone();
            (ver, to_spout_runtime_config(&updated_spout))
        };
        mgr.apply_config_versioned(ver, runtime_cfg)
            .map_err(|e| format!("应用 Spout2 预设失败: {e}"))
    })
    .await
    .map_err(|e| format!("应用 Spout2 预设任务异常: {e}"))?
}

#[derive(serde::Serialize)]
pub struct StageLyricPlaneResponse {
    pub effective_plane: firefly_core::config::CompositePlane,
    pub overridden: bool,
}

#[tauri::command]
pub async fn toggle_stage_lyric_plane(
    state: State<'_, AppState>,
    plane: Option<firefly_core::config::CompositePlane>,
) -> Result<StageLyricPlaneResponse, String> {
    let (effective_plane, overridden) = state
        .engine
        .toggle_stage_lyric_plane(plane)
        .map_err(|e| format!("切换舞台歌词前后景失败: {e}"))?;
    let spout_plane = match effective_plane {
        firefly_core::config::CompositePlane::Back => firefly_spout::CompositePlane::Back,
        firefly_core::config::CompositePlane::Front => firefly_spout::CompositePlane::Front,
    };
    state.spout.set_effective_lyric_plane(spout_plane);
    Ok(StageLyricPlaneResponse {
        effective_plane,
        overridden,
    })
}

#[tauri::command]
pub fn notify_spout_layout_editing(state: State<'_, AppState>) {
    // Non-blocking mailbox update; `SpoutCoordinator` natively schedules the 3s expiry deadline.
    state.spout.notify_layout_editing_pulse();
}

#[tauri::command]
pub async fn open_windows_graphics_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        tokio::task::spawn_blocking(move || {
            std::process::Command::new("cmd")
                .args(["/C", "start", "", "ms-settings:display-advancedgraphics"])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("无法打开 Windows 图形性能设置页: {e}"))?;
            Ok(())
        })
        .await
        .map_err(|e| format!("打开 Windows 图形设置任务异常: {e}"))?
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("图形性能设置仅在 Windows 10/11 上可用".into())
    }
}

#[tauri::command]
pub fn get_global_hotkey_status(
    state: State<'_, AppState>,
) -> crate::hotkeys::GlobalHotkeyStatusSnapshot {
    state.hotkeys.status()
}

#[tauri::command]
pub fn set_global_hotkeys_suspended(state: State<'_, AppState>, suspended: bool) {
    state.hotkeys.set_suspended(suspended);
}

#[tauri::command]
pub async fn set_hotkey_lock(
    state: State<'_, AppState>,
    locked: bool,
) -> Result<crate::hotkeys::GlobalHotkeyStatusSnapshot, String> {
    let hk = Arc::clone(&state.hotkeys);
    tokio::task::spawn_blocking(move || hk.set_manual_lock(locked))
        .await
        .map_err(|e| format!("更新快捷键锁状态失败: {e}"))
}

#[tauri::command]
pub async fn toggle_hotkey_lock(
    state: State<'_, AppState>,
) -> Result<crate::hotkeys::GlobalHotkeyStatusSnapshot, String> {
    let hk = Arc::clone(&state.hotkeys);
    tokio::task::spawn_blocking(move || hk.toggle_lock())
        .await
        .map_err(|e| format!("切换快捷键锁状态失败: {e}"))
}

#[tauri::command]
pub async fn list_running_window_apps(
) -> Result<Vec<crate::hotkeys::RunningAppCandidate>, String> {
    tokio::task::spawn_blocking(crate::hotkeys::list_running_window_apps)
        .await
        .map_err(|e| format!("枚举运行中窗口失败: {e}"))
}
