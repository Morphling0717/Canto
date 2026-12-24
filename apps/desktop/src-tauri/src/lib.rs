mod commands;
pub mod crash;
mod diagnostics;
pub mod douyin_webview;
mod hotkeys;
mod single_instance;
mod smtc;

use commands::{
    current_desktop_danmaku_status, current_desktop_lyrics_status,
    set_desktop_danmaku_click_through_state, set_desktop_lyrics_click_through_state,
    to_spout_runtime_config, toggle_desktop_danmaku_window, toggle_desktop_lyrics_window,
    AppState, DESKTOP_DANMAKU_LABEL, DESKTOP_DANMAKU_STATE_EVENT, DESKTOP_LYRICS_LABEL,
    DESKTOP_LYRICS_STATE_EVENT,
};
use firefly_core::event::EngineEvent;
use firefly_core::logging::DailyLogWriter;
use firefly_core::model::{PlaybackMode, PlayerStatus, StageSnapshot};
use firefly_core::FireflyEngine;

fn snapshot_needs_spout_video(snap: &StageSnapshot) -> bool {
    let now_video = snap
        .now_playing
        .as_ref()
        .is_some_and(|np| np.effective_mode == PlaybackMode::VideoStage);
    let queued_video = snap.config.global_video_enabled
        && snap
            .queue
            .iter()
            .take(2)
            .any(|q| q.playback_mode == PlaybackMode::VideoStage);
    now_video || queued_video
}
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

fn locate_overlay_dist_dir(app: &tauri::App) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    {
        // In debug dev builds, prefer live workspace `apps/desktop/dist` first
        let dev_dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist");
        if dev_dist.is_dir() {
            return Some(dev_dist);
        }
    }
    // In release builds, always prefer bundled resource dir over compile-time manifest path!
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("dist");
        if bundled.is_dir() {
            return Some(bundled);
        }
        if res_dir.join("overlay.html").is_file() {
            return Some(res_dir);
        }
    }
    #[cfg(not(debug_assertions))]
    {
        let dev_dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../dist");
        if dev_dist.is_dir() {
            return Some(dev_dist);
        }
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // If relaunched via `restart_as_admin --wait-pid <PID>`, wait for old instance to exit first
    single_instance::wait_for_parent_exit_if_requested();

    // Enforce single running desktop instance (auto-restores existing tray window on duplicate launch)
    let single_instance_guard = match single_instance::acquire_or_focus_existing() {
        Some(guard) => guard,
        None => return,
    };
    let single_instance_slot = std::sync::Mutex::new(Some(single_instance_guard));

    let logs_dir = FireflyEngine::default_data_dir().join("logs");
    crash::install(logs_dir.clone(), "desktop");
    firefly_core::logging::record_breadcrumb(format!(
        "boot: desktop v{} ({}/{}) pid={}",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        std::process::id()
    ));
    let log_writer = DailyLogWriter::new(logs_dir, 7);
    tracing_subscriber::fmt()
        .with_ansi(false)
        .with_writer(move || log_writer.make_guard())
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| {
                "firefly_core=info,firefly_server=info,firefly_liveroom=info,firefly_miaosic=info,firefly_capture=info,firefly_audiocap=info,firefly_spout=info,canto_remote_diag=info,firefly_stage_desktop=info".into()
            }),
        )
        .init();

    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        os = std::env::consts::OS,
        arch = std::env::consts::ARCH,
        pid = std::process::id(),
        "Canto desktop booting with crash blackbox enabled"
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(move |app| {
            let engine = tauri::async_runtime::block_on(async {
                FireflyEngine::new(None).expect("failed to initialize FireflyEngine")
            });

            // Non-destructively refresh installed official example packs when app bundles updates
            {
                let mut example_candidates: Vec<std::path::PathBuf> = Vec::new();
                #[cfg(debug_assertions)]
                {
                    example_candidates.push(
                        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                            .join("../../../theme-packs/examples"),
                    );
                }
                if let Ok(rdir) = app.path().resource_dir() {
                    example_candidates.push(rdir.join("theme-packs/examples"));
                    example_candidates.push(rdir.join("examples"));
                }
                #[cfg(not(debug_assertions))]
                {
                    if let Ok(exe_path) = std::env::current_exe() {
                        if let Some(exe_dir) = exe_path.parent() {
                            example_candidates.push(exe_dir.join("theme-packs/examples"));
                        }
                    }
                    example_candidates.push(
                        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                            .join("../../../theme-packs/examples"),
                    );
                }
                if let Some(examples_dir) = example_candidates.into_iter().find(|p| p.is_dir()) {
                    let synced = firefly_core::theme_packs::sync_bundled_official_theme_packs(
                        &engine.data_dir(),
                        &examples_dir,
                    );
                    if synced > 0 {
                        tracing::info!(
                            synced,
                            dir = %examples_dir.display(),
                            "Synced updated bundled official theme packs"
                        );
                    }
                }
            }

            // Register lazy native Windows WebView2 Douyin collector driver (zero processes spawned
            // until a DouyinWebview room slot actually connects!).
            let douyin_driver = Arc::new(douyin_webview::TauriDouyinWebviewDriver::new(
                app.handle().clone(),
                engine.data_dir(),
            ));
            engine.set_douyin_webview_driver(Arc::clone(&douyin_driver) as Arc<dyn firefly_liveroom::DouyinWebviewDriver>);
            app.manage(douyin_driver);

            let snap = engine.snapshot();
            let audio_devices = firefly_core::player::list_audio_output_devices();
            let dev_summary: Vec<String> = audio_devices
                .iter()
                .map(|d| {
                    if d.is_default {
                        format!("[DEFAULT] {}", d.name)
                    } else {
                        d.name.clone()
                    }
                })
                .collect();
            tracing::info!(
                audio_backend = ?snap.config.audio_backend,
                configured_device = ?snap.config.audio_output_device,
                smtc_enabled = snap.config.smtc_enabled,
                loudness_enabled = snap.config.loudness.enabled,
                global_video_enabled = snap.config.global_video_enabled,
                detected_output_devices = ?dev_summary,
                "Startup audio & playback environment fingerprint"
            );
            firefly_core::logging::record_breadcrumb(format!(
                "env: backend={:?} dev={:?} smtc={} loud={} devices={}",
                snap.config.audio_backend,
                snap.config.audio_output_device,
                snap.config.smtc_enabled,
                snap.config.loudness.enabled,
                dev_summary.len()
            ));
            let dist_dir = locate_overlay_dist_dir(app);
            let server_engine = Arc::clone(&engine);
            let playercap_rt =
                firefly_server::playercap::PlayerCapRuntime::new(Arc::clone(&engine));
            let server_pc_rt = Arc::clone(&playercap_rt);
            let port = snap.config.server_port;
            engine.set_runtime_port(port);
            let allow_lan = snap.config.allow_lan_remote;
            let remote_hub = firefly_server::remote::RemoteHub::new(
                engine.data_dir().to_path_buf(),
                port,
                allow_lan,
            );
            let server_remote_hub = Arc::clone(&remote_hub);

            let spout = Arc::new(firefly_spout::SpoutManager::new(
                engine.data_dir().to_path_buf(),
                Arc::clone(&engine.spectrum),
                port,
            ));
            spout.set_external_spectrum(Arc::clone(&engine.external_spectrum));
            spout.set_effect_mode(&snap.config.overlay.effect.mode);
            spout.set_effect_transparent(snap.config.overlay.effect.transparent);
            spout.set_effective_lyric_plane(match snap.effective_lyric_plane {
                firefly_core::config::CompositePlane::Back => firefly_spout::CompositePlane::Back,
                firefly_core::config::CompositePlane::Front => firefly_spout::CompositePlane::Front,
            });
            spout.notify_video_stage_needed(snapshot_needs_spout_video(&snap));

            let (server_ready_tx, server_ready_rx) = tokio::sync::oneshot::channel::<bool>();
            tauri::async_runtime::spawn(async move {
                firefly_server::spawn_server_with_remote_and_ready(
                    server_engine,
                    port,
                    allow_lan,
                    dist_dir,
                    server_pc_rt,
                    server_remote_hub,
                    Some(server_ready_tx),
                );
            });

            // Auto-start configured Spout2 channels immediately after local Axum server binds its port
            // (replaces hardcoded 1200ms sleep so fast boots start instantly and slow boots never race).
            let spout_config_commit_lock = Arc::new(parking_lot::Mutex::new(()));
            let spout_config_seq = Arc::new(std::sync::atomic::AtomicU64::new(0));
            let last_spout_cfg = Arc::new(parking_lot::Mutex::new(snap.config.spout.clone()));
            if snap.config.spout.master_enabled && snap.config.spout.any_channel_enabled() {
                let boot_spout = Arc::clone(&spout);
                let boot_cfg = to_spout_runtime_config(&snap.config.spout);
                let boot_ver = spout_config_seq.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                tauri::async_runtime::spawn(async move {
                    let bound = tokio::time::timeout(
                        std::time::Duration::from_secs(10),
                        server_ready_rx,
                    )
                    .await;
                    match bound {
                        Ok(Ok(true)) => {}
                        Ok(Ok(false)) => {
                            tracing::warn!(
                                "Skipping Spout2 auto-start because local server failed to bind"
                            );
                            return;
                        }
                        Ok(Err(_)) | Err(_) => {
                            tracing::warn!(
                                "Timed out waiting for local server bind; skipping Spout2 auto-start"
                            );
                            return;
                        }
                    }
                    let res = tokio::task::spawn_blocking(move || {
                        boot_spout.apply_config_versioned(boot_ver, boot_cfg)
                    })
                    .await;
                    match res {
                        Ok(Ok(status)) => {
                            tracing::info!(
                                senders = status.active_sender_count,
                                webviews = status.active_webview_count,
                                "Spout2 auto-started successfully"
                            );
                        }
                        Ok(Err(err)) => {
                            tracing::warn!(%err, "Spout2 auto-start failed");
                        }
                        Err(err) => {
                            tracing::warn!(%err, "Spout2 auto-start task panicked");
                        }
                    }
                });
            }

            let desktop_lyrics_click_through = Arc::new(AtomicBool::new(false));
            let desktop_lyrics_lock = Arc::new(parking_lot::Mutex::new(()));
            let desktop_danmaku_click_through = Arc::new(AtomicBool::new(false));
            let desktop_danmaku_lock = Arc::new(parking_lot::Mutex::new(()));

            // Create native system tray items early so `GlobalHotkeyManager` can live-sync the
            // hotkey-lock menu text whenever manual lock or fullscreen auto-avoidance changes.
            let show_i = MenuItem::with_id(app, "show", "打开歌匣 · Canto", true, None::<&str>)?;
            let lyrics_i = MenuItem::with_id(
                app,
                "toggle_desktop_lyrics",
                "显示 / 隐藏桌面提词窗",
                true,
                None::<&str>,
            )?;
            let unlock_lyrics_i = MenuItem::with_id(
                app,
                "unlock_desktop_lyrics",
                "解锁提词窗鼠标穿透",
                true,
                None::<&str>,
            )?;
            let danmaku_i = MenuItem::with_id(
                app,
                "toggle_desktop_danmaku",
                "显示 / 隐藏桌面弹幕窗",
                true,
                None::<&str>,
            )?;
            let unlock_danmaku_i = MenuItem::with_id(
                app,
                "unlock_desktop_danmaku",
                "解锁弹幕窗鼠标穿透",
                true,
                None::<&str>,
            )?;
            let lock_hotkeys_i = MenuItem::with_id(
                app,
                "toggle_hotkey_lock",
                "🔒 锁定快捷键（打游戏防误触）",
                true,
                None::<&str>,
            )?;
            let pause_i = MenuItem::with_id(app, "toggle_pause", "播放 / 暂停", true, None::<&str>)?;
            let next_i = MenuItem::with_id(app, "play_next", "切下一首", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[
                    &show_i,
                    &lock_hotkeys_i,
                    &lyrics_i,
                    &unlock_lyrics_i,
                    &danmaku_i,
                    &unlock_danmaku_i,
                    &pause_i,
                    &next_i,
                    &quit_i,
                ],
            )?;

            let hotkeys = hotkeys::GlobalHotkeyManager::start(
                snap.config.shortcuts.clone(),
                hotkeys::HotkeyRuntimeDeps {
                    app: app.handle().clone(),
                    engine: Arc::clone(&engine),
                    spout: Arc::clone(&spout),
                    desktop_lyrics_click_through: Arc::clone(&desktop_lyrics_click_through),
                    desktop_lyrics_lock: Arc::clone(&desktop_lyrics_lock),
                    desktop_danmaku_click_through: Arc::clone(&desktop_danmaku_click_through),
                    desktop_danmaku_lock: Arc::clone(&desktop_danmaku_lock),
                    tray_lock_item: Some(lock_hotkeys_i),
                },
            );
            let last_shortcuts_cfg =
                Arc::new(parking_lot::Mutex::new(snap.config.shortcuts.clone()));

            // Forward core EngineEvents directly to the Tauri frontend window & sync SpoutManager + Hotkeys.
            // Every `ev_spout.*` call below is a non-blocking O(1) mailbox update on `SpoutCoordinator`,
            // eliminating blocking event-loop stalls, out-of-order `spawn_blocking` races, and duplicate
            // `apply_config` conflicts with `commands.rs` / `hotkeys.rs`.
            let app_handle = app.handle().clone();
            let ev_engine = Arc::clone(&engine);
            let ev_spout = Arc::clone(&spout);
            let ev_hotkeys = Arc::clone(&hotkeys);
            let ev_last_spout = Arc::clone(&last_spout_cfg);
            let ev_spout_seq = Arc::clone(&spout_config_seq);
            let ev_last_shortcuts = Arc::clone(&last_shortcuts_cfg);
            let ev_last_video_needed = Arc::new(AtomicBool::new(snapshot_needs_spout_video(&snap)));
            let ev_ct = Arc::clone(&desktop_lyrics_click_through);
            let ev_lyrics_lock = Arc::clone(&desktop_lyrics_lock);
            let mut ev_rx = engine.events.subscribe();
            tauri::async_runtime::spawn(async move {
                let sync_video_standby = |mgr: &Arc<firefly_spout::SpoutManager>,
                                          prev_flag: &Arc<AtomicBool>,
                                          needed: bool| {
                    let prev = prev_flag.swap(needed, std::sync::atomic::Ordering::SeqCst);
                    if prev != needed {
                        // Coordinator natively schedules the 15s cooldown expiration via Condvar.
                        mgr.notify_video_stage_needed(needed);
                    }
                };

                loop {
                    match ev_rx.recv().await {
                        Ok(EngineEvent::FocusMainWindow) => {
                            if let Some(w) = app_handle.get_webview_window("main") {
                                let _ = w.unminimize();
                                let _ = w.show();
                                let _ = w.set_focus();
                            }
                        }
                        Ok(EngineEvent::ToggleDesktopLyricsWindow) => {
                            let h = app_handle.clone();
                            let ct = Arc::clone(&ev_ct);
                            let lock = Arc::clone(&ev_lyrics_lock);
                            std::thread::spawn(move || {
                                if let Err(err) = toggle_desktop_lyrics_window(&h, &ct, &lock) {
                                    tracing::warn!(%err, "Remote toggle desktop-lyrics failed");
                                }
                            });
                        }
                        Ok(ev) => {
                            // Keep SpoutCoordinator idle/playing state, video standby & config synchronized
                            // strictly in event order without blocking the async runtime.
                            let map_plane = |p: firefly_core::config::CompositePlane| match p {
                                firefly_core::config::CompositePlane::Back => {
                                    firefly_spout::CompositePlane::Back
                                }
                                firefly_core::config::CompositePlane::Front => {
                                    firefly_spout::CompositePlane::Front
                                }
                            };
                            match &ev {
                                EngineEvent::NowPlayingChanged(np_opt) => {
                                    if let Some(np) = np_opt {
                                        ev_spout.set_track_palette_seed(&format!(
                                            "{}|{}",
                                            np.item.media.title, np.item.media.artist
                                        ));
                                    }
                                    let snap = ev_engine.snapshot();
                                    ev_spout
                                        .set_effective_lyric_plane(map_plane(snap.effective_lyric_plane));
                                    sync_video_standby(
                                        &ev_spout,
                                        &ev_last_video_needed,
                                        snapshot_needs_spout_video(&snap),
                                    );
                                }
                                EngineEvent::QueueUpdated(_) => {
                                    let snap = ev_engine.snapshot();
                                    sync_video_standby(
                                        &ev_spout,
                                        &ev_last_video_needed,
                                        snapshot_needs_spout_video(&snap),
                                    );
                                }
                                EngineEvent::StatusChanged(status) => {
                                    ev_spout.notify_playback_active(*status == PlayerStatus::Playing);
                                    let snap = ev_engine.snapshot();
                                    sync_video_standby(
                                        &ev_spout,
                                        &ev_last_video_needed,
                                        snapshot_needs_spout_video(&snap),
                                    );
                                }
                                EngineEvent::Snapshot(s) => {
                                    if let Some(ref np) = s.now_playing {
                                        ev_spout.set_track_palette_seed(&format!(
                                            "{}|{}",
                                            np.item.media.title, np.item.media.artist
                                        ));
                                    }
                                    ev_spout.set_effect_mode(&s.config.overlay.effect.mode);
                                    ev_spout.set_effect_transparent(s.config.overlay.effect.transparent);
                                    ev_spout
                                        .set_effective_lyric_plane(map_plane(s.effective_lyric_plane));
                                    let ext_playing = s
                                        .stage_output
                                        .as_ref()
                                        .is_some_and(|v| v.status == PlayerStatus::Playing);
                                    ev_spout.notify_playback_active(
                                        s.status == PlayerStatus::Playing || ext_playing,
                                    );
                                    sync_video_standby(
                                        &ev_spout,
                                        &ev_last_video_needed,
                                        snapshot_needs_spout_video(s),
                                    );
                                }
                                EngineEvent::StageOutputChanged { auto_view, .. } => {
                                    if let Some(ref view) = auto_view {
                                        if !view.title.is_empty() {
                                            ev_spout.set_track_palette_seed(&format!(
                                                "{}|{}",
                                                view.title, view.artist
                                            ));
                                        }
                                    }
                                    let ext_playing = auto_view
                                        .as_ref()
                                        .is_some_and(|v| v.status == PlayerStatus::Playing);
                                    let snap = ev_engine.snapshot();
                                    let int_playing = snap.status == PlayerStatus::Playing;
                                    ev_spout.notify_playback_active(int_playing || ext_playing);
                                    ev_spout
                                        .set_effective_lyric_plane(map_plane(snap.effective_lyric_plane));
                                }
                                EngineEvent::StageLyricPlaneChanged { effective_plane, .. } => {
                                    ev_spout.set_effective_lyric_plane(map_plane(*effective_plane));
                                }
                                EngineEvent::ConfigUpdated(_) => {
                                    // Always read the latest authoritative `snap.config` rather than the
                                    // broadcast payload so a delayed `ConfigUpdated(A)` can never roll back
                                    // a newer `apply_spout_config(B)`.
                                    let snap = ev_engine.snapshot();
                                    let latest_cfg = &snap.config;
                                    ev_spout.set_effect_mode(&latest_cfg.overlay.effect.mode);
                                    ev_spout
                                        .set_effect_transparent(latest_cfg.overlay.effect.transparent);
                                    ev_spout
                                        .set_effective_lyric_plane(map_plane(snap.effective_lyric_plane));
                                    sync_video_standby(
                                        &ev_spout,
                                        &ev_last_video_needed,
                                        snapshot_needs_spout_video(&snap),
                                    );
                                    let next_spout_ver = {
                                        let mut guard = ev_last_spout.lock();
                                        if *guard != latest_cfg.spout {
                                            *guard = latest_cfg.spout.clone();
                                            Some(
                                                ev_spout_seq
                                                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                                                    + 1,
                                            )
                                        } else {
                                            None
                                        }
                                    };
                                    if let Some(ver) = next_spout_ver {
                                        ev_spout.enqueue_config_versioned(
                                            ver,
                                            to_spout_runtime_config(&latest_cfg.spout),
                                        );
                                    }
                                    let shortcuts_changed = {
                                        let mut guard = ev_last_shortcuts.lock();
                                        if *guard != latest_cfg.shortcuts {
                                            *guard = latest_cfg.shortcuts.clone();
                                            true
                                        } else {
                                            false
                                        }
                                    };
                                    if shortcuts_changed {
                                        ev_hotkeys.apply_config(latest_cfg.shortcuts.clone());
                                    }
                                }
                                _ => {}
                            }
                            // Emit exclusively to `"main"` — `"desktop-lyrics"` consumes events directly
                            // via local WebSocket `/ws` (same zero-stall transport as OBS, avoiding UI-thread
                            // WebView2 ExecuteScript contention across windows!).
                            let _ = app_handle.emit_to("main", "firefly://event", &ev);
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            tracing::warn!(
                                skipped,
                                "Tauri event forwarder lagged; resyncing UI, Spout2, and Hotkeys from fresh Snapshot"
                            );
                            let snap = ev_engine.snapshot();
                            let map_plane = |p: firefly_core::config::CompositePlane| match p {
                                firefly_core::config::CompositePlane::Back => {
                                    firefly_spout::CompositePlane::Back
                                }
                                firefly_core::config::CompositePlane::Front => {
                                    firefly_spout::CompositePlane::Front
                                }
                            };
                            if let Some(ref np) = snap.now_playing {
                                ev_spout.set_track_palette_seed(&format!(
                                    "{}|{}",
                                    np.item.media.title, np.item.media.artist
                                ));
                            } else if let Some(ref view) = snap.stage_output {
                                if !view.title.is_empty() {
                                    ev_spout.set_track_palette_seed(&format!(
                                        "{}|{}",
                                        view.title, view.artist
                                    ));
                                }
                            }
                            ev_spout.set_effect_mode(&snap.config.overlay.effect.mode);
                            ev_spout.set_effect_transparent(snap.config.overlay.effect.transparent);
                            ev_spout
                                .set_effective_lyric_plane(map_plane(snap.effective_lyric_plane));
                            let ext_playing = snap
                                .stage_output
                                .as_ref()
                                .is_some_and(|v| v.status == PlayerStatus::Playing);
                            ev_spout.notify_playback_active(
                                snap.status == PlayerStatus::Playing || ext_playing,
                            );
                            sync_video_standby(
                                &ev_spout,
                                &ev_last_video_needed,
                                snapshot_needs_spout_video(&snap),
                            );
                            let next_spout_ver = {
                                let mut guard = ev_last_spout.lock();
                                if *guard != snap.config.spout {
                                    *guard = snap.config.spout.clone();
                                    Some(
                                        ev_spout_seq
                                            .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                                            + 1,
                                    )
                                } else {
                                    None
                                }
                            };
                            if let Some(ver) = next_spout_ver {
                                ev_spout.enqueue_config_versioned(
                                    ver,
                                    to_spout_runtime_config(&snap.config.spout),
                                );
                            }
                            let shortcuts_changed = {
                                let mut guard = ev_last_shortcuts.lock();
                                if *guard != snap.config.shortcuts {
                                    *guard = snap.config.shortcuts.clone();
                                    true
                                } else {
                                    false
                                }
                            };
                            if shortcuts_changed {
                                ev_hotkeys.apply_config(snap.config.shortcuts.clone());
                            }
                            let fresh = EngineEvent::Snapshot(snap);
                            let _ = app_handle.emit_to("main", "firefly://event", &fresh);
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });

            // Setup native system tray for Windows/macOS streamers
            let tray_engine = Arc::clone(&engine);
            let tray_hotkeys = Arc::clone(&hotkeys);
            let tray_click_through = Arc::clone(&desktop_lyrics_click_through);
            let tray_lyrics_lock = Arc::clone(&desktop_lyrics_lock);
            let tray_danmaku_click_through = Arc::clone(&desktop_danmaku_click_through);
            let tray_danmaku_lock = Arc::clone(&desktop_danmaku_lock);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("歌匣 · Canto — 左键还原窗口 / 右键快捷控制")
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                })
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.unminimize();
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "toggle_hotkey_lock" => {
                        let hk = Arc::clone(&tray_hotkeys);
                        std::thread::spawn(move || {
                            let _ = hk.toggle_lock();
                        });
                    }
                    "toggle_desktop_lyrics" => {
                        let app_handle = app.clone();
                        let ct = Arc::clone(&tray_click_through);
                        let lock = Arc::clone(&tray_lyrics_lock);
                        std::thread::spawn(move || {
                            if let Err(err) = toggle_desktop_lyrics_window(&app_handle, &ct, &lock)
                            {
                                tracing::warn!(%err, "Tray toggle desktop-lyrics failed");
                            }
                        });
                    }
                    "unlock_desktop_lyrics" => {
                        let app_handle = app.clone();
                        let ct = Arc::clone(&tray_click_through);
                        let lock = Arc::clone(&tray_lyrics_lock);
                        std::thread::spawn(move || {
                            if let Err(err) = set_desktop_lyrics_click_through_state(
                                &app_handle,
                                &ct,
                                &lock,
                                false,
                            ) {
                                tracing::warn!(%err, "Tray unlock desktop-lyrics failed");
                            }
                        });
                    }
                    "toggle_desktop_danmaku" => {
                        let app_handle = app.clone();
                        let ct = Arc::clone(&tray_danmaku_click_through);
                        let lock = Arc::clone(&tray_danmaku_lock);
                        std::thread::spawn(move || {
                            if let Err(err) = toggle_desktop_danmaku_window(&app_handle, &ct, &lock)
                            {
                                tracing::warn!(%err, "Tray toggle desktop-danmaku failed");
                            }
                        });
                    }
                    "unlock_desktop_danmaku" => {
                        let app_handle = app.clone();
                        let ct = Arc::clone(&tray_danmaku_click_through);
                        let lock = Arc::clone(&tray_danmaku_lock);
                        std::thread::spawn(move || {
                            if let Err(err) = set_desktop_danmaku_click_through_state(
                                &app_handle,
                                &ct,
                                &lock,
                                false,
                            ) {
                                tracing::warn!(%err, "Tray unlock desktop-danmaku failed");
                            }
                        });
                    }
                    "toggle_pause" => {
                        let snap = tray_engine.snapshot();
                        let is_manual = snap.config.diange.effective_auto_play_mode()
                            == firefly_core::config::AutoPlayMode::ManualAll;
                        if matches!(snap.status, PlayerStatus::Idle | PlayerStatus::Error) {
                            if !is_manual {
                                let eng = Arc::clone(&tray_engine);
                                tauri::async_runtime::spawn(async move {
                                    let _ = eng.play_next().await;
                                });
                            }
                        } else {
                            tray_engine.toggle_pause();
                        }
                    }
                    "play_next" => {
                        let eng = Arc::clone(&tray_engine);
                        tauri::async_runtime::spawn(async move {
                            let _ = eng.play_next().await;
                        });
                    }
                    "quit" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            commands::shutdown_desktop_subsystems(app, &state);
                        } else {
                            if let Some(w) = app.get_webview_window(DESKTOP_DANMAKU_LABEL) {
                                let _ = w.destroy();
                            }
                            if let Some(w) = app.get_webview_window(DESKTOP_LYRICS_LABEL) {
                                let _ = w.destroy();
                            }
                            tray_engine.prepare_shutdown();
                            single_instance::cleanup_runtime_session_files(&tray_engine.data_dir());
                        }
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app);

            // Initialize Windows SMTC / OS Media Transport Controls
            #[cfg(target_os = "windows")]
            let hwnd_ptr = app
                .get_webview_window("main")
                .and_then(|w| w.hwnd().ok())
                .map(|h| h.0);
            #[cfg(not(target_os = "windows"))]
            let hwnd_ptr: Option<*mut std::ffi::c_void> = None;

            if let Some(smtc_ctrl) = smtc::SmtcController::init(Arc::clone(&engine), hwnd_ptr) {
                app.manage(smtc_ctrl);
            }

            let taken_guard = single_instance_slot.lock().ok().and_then(|mut g| g.take());
            app.manage(AppState {
                engine,
                spout,
                spout_config_commit_lock,
                spout_config_seq,
                last_spout_cfg,
                hotkeys,
                playercap_rt,
                remote_hub,
                desktop_lyrics_click_through,
                desktop_lyrics_lock,
                desktop_danmaku_click_through,
                desktop_danmaku_lock,
                single_instance: parking_lot::Mutex::new(taken_guard),
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                if window.label() == DESKTOP_LYRICS_LABEL {
                    api.prevent_close();
                    let _ = window.hide();
                    let status = current_desktop_lyrics_status(
                        window.app_handle(),
                        &state.desktop_lyrics_click_through,
                    );
                    let _ = window.app_handle().emit(DESKTOP_LYRICS_STATE_EVENT, status);
                    return;
                }
                if window.label() == DESKTOP_DANMAKU_LABEL {
                    api.prevent_close();
                    let _ = window.hide();
                    let status = current_desktop_danmaku_status(
                        window.app_handle(),
                        &state.desktop_danmaku_click_through,
                    );
                    let _ = window.app_handle().emit(DESKTOP_DANMAKU_STATE_EVENT, status);
                    return;
                }
                if state.engine.snapshot().config.close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    commands::shutdown_desktop_subsystems(window.app_handle(), &state);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::search_media,
            commands::enqueue_media,
            commands::play_next,
            commands::toggle_pause,
            commands::stop_playback,
            commands::seek_playback,
            commands::set_volume,
            commands::set_video_volume,
            commands::set_muted,
            commands::set_global_video_enabled,
            commands::toggle_item_mode,
            commands::remove_queue_item,
            commands::promote_queue_item,
            commands::reorder_queue,
            commands::clear_queue,
            commands::import_idle_playlist,
            commands::remove_idle_item,
            commands::clear_idle_playlist,
            commands::add_blacklist,
            commands::remove_blacklist,
            commands::update_config,
            commands::set_lyric_offset_ms,
            commands::search_lyric_candidates,
            commands::apply_lyric_candidate,
            commands::reset_auto_lyrics,
            commands::set_track_lyric_offset_ms,
            commands::set_pitch,
            commands::adjust_pitch,
            commands::reset_pitch,
            commands::connect_room,
            commands::disconnect_room,
            commands::connect_room_profile,
            commands::disconnect_room_slot,
            commands::remove_room_profile,
            commands::inject_mock_danmaku,
            commands::get_auth_statuses,
            commands::qr_login_start,
            commands::qr_login_poll,
            commands::set_provider_cookie,
            commands::logout_provider,
            commands::report_video_progress,
            commands::report_video_ended,
            commands::list_audio_devices,
            commands::set_audio_output_device,
            commands::rescan_local_library,
            commands::set_play_order_mode,
            commands::create_playlist,
            commands::reorder_playlists,
            commands::duplicate_playlist_as_local,
            commands::detach_playlist_source,
            commands::rename_playlist,
            commands::delete_playlist,
            commands::set_active_playlist,
            commands::import_playlist_to,
            commands::add_media_to_playlist,
            commands::refresh_playlist,
            commands::play_playlist_item,
            commands::remove_playlist_item,
            commands::sync_netease_daily,
            commands::probe_mpv,
            commands::check_for_updates,
            commands::download_update,
            commands::cancel_update_download,
            commands::install_downloaded_update,
            commands::set_manual_only_mode,
            commands::set_auto_play_mode,
            commands::play_queue_item,
            commands::open_external_url,
            commands::set_video_playback_rate,
            commands::set_video_quality,
            commands::list_system_fonts,
            commands::probe_obs,
            commands::inject_obs_sources,
            commands::refresh_obs_sources,
            commands::export_backup,
            commands::import_backup,
            commands::open_logs_dir,
            commands::open_data_dir,
            commands::export_diagnostics_bundle,
            commands::toggle_desktop_lyrics,
            commands::set_desktop_lyrics_click_through,
            commands::get_desktop_lyrics_state,
            commands::toggle_desktop_danmaku,
            commands::set_desktop_danmaku_click_through,
            commands::get_desktop_danmaku_state,
            commands::clear_chat_feed,
            commands::reset_chat_stats,
            commands::inject_mock_chat_event,
            commands::resolve_douyin_room_input,
            commands::open_douyin_companion_window,
            commands::hide_douyin_companion_window,
            commands::get_douyin_diagnostics,
            commands::set_douyin_recording_path,
            commands::replay_douyin_jsonl,
            commands::restart_as_admin,
            commands::get_playercap_status,
            commands::list_effect_mods,
            commands::import_effect_mod_zip,
            commands::toggle_effect_mod,
            commands::delete_effect_mod,
            commands::list_theme_packs,
            commands::inspect_theme_pack_zip,
            commands::import_theme_pack_zip,
            commands::import_theme_pack_dir,
            commands::reload_dev_theme_pack,
            commands::export_theme_pack_zip,
            commands::open_theme_workshop_dir,
            commands::scaffold_reference_theme_pack,
            commands::open_custom_emotes_dir,
            commands::reload_custom_emotes,
            commands::toggle_theme_pack,
            commands::delete_theme_pack,
            commands::clear_album_queue,
            commands::reset_developer_priority,
            commands::resync_video_now,
            commands::get_remote_pairing_info,
            commands::refresh_remote_pairing_code,
            commands::set_remote_preferred_ip,
            commands::revoke_remote_device,
            commands::rename_remote_device,
            commands::repair_windows_firewall,
            commands::get_spout_status,
            commands::apply_spout_config,
            commands::list_spout_gpu_adapters,
            commands::list_active_spout_senders,
            commands::apply_spout_preset,
            commands::toggle_stage_lyric_plane,
            commands::notify_spout_layout_editing,
            commands::open_windows_graphics_settings,
            commands::get_global_hotkey_status,
            commands::set_global_hotkeys_suspended,
            commands::set_hotkey_lock,
            commands::toggle_hotkey_lock,
            commands::list_running_window_apps,
        ])
        .build(tauri::generate_context!())
        .expect("error while building FireflyStage desktop application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<AppState>() {
                    commands::shutdown_desktop_subsystems(app_handle, &state);
                } else {
                    if let Some(w) = app_handle.get_webview_window(DESKTOP_DANMAKU_LABEL) {
                        let _ = w.destroy();
                    }
                    if let Some(w) = app_handle.get_webview_window(DESKTOP_LYRICS_LABEL) {
                        let _ = w.destroy();
                    }
                }
            }
        });
}
