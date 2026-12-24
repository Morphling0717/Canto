pub mod capture_effects;
pub mod config_system;
pub mod playback;
pub mod playlists;
pub mod queue;
pub mod remote_hotkeys;
pub mod rooms_auth;
pub mod spout_obs;

pub use capture_effects::*;
pub use config_system::*;
pub use playback::*;
pub use playlists::*;
pub use queue::*;
pub use remote_hotkeys::*;
pub use rooms_auth::*;
pub use spout_obs::*;

use firefly_core::FireflyEngine;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager};

pub const DESKTOP_LYRICS_LABEL: &str = "desktop-lyrics";
pub const DESKTOP_LYRICS_STATE_EVENT: &str = "firefly://desktop-lyrics-state";
pub const DESKTOP_DANMAKU_LABEL: &str = "desktop-danmaku";
pub const DESKTOP_DANMAKU_STATE_EVENT: &str = "firefly://desktop-danmaku-state";
/// Must match `tauri.conf.json` `windows[0].additionalBrowserArgs` byte-for-byte so both
/// `"main"`, `"desktop-lyrics"`, and `"desktop-danmaku"` share the same WebView2 Environment without occlusion/background throttling.
const WEBVIEW2_NO_THROTTLE_ARGS: &str = "--disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

#[derive(Debug, Clone, Copy, Serialize)]
pub struct DesktopLyricsStatus {
    pub visible: bool,
    pub click_through: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct DesktopDanmakuStatus {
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
    pub desktop_danmaku_click_through: Arc<AtomicBool>,
    /// Serializes lazy creation/show/hide/click-through changes for `"desktop-danmaku"`.
    pub desktop_danmaku_lock: Arc<parking_lot::Mutex<()>>,
    /// Held for the process lifetime and released cleanly before `restart_as_admin` relaunches.
    pub single_instance: parking_lot::Mutex<Option<crate::single_instance::SingleInstanceGuard>>,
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

pub fn current_desktop_danmaku_status(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
) -> DesktopDanmakuStatus {
    let visible = app
        .get_webview_window(DESKTOP_DANMAKU_LABEL)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    DesktopDanmakuStatus {
        visible,
        click_through: click_through.load(Ordering::Relaxed),
    }
}

/// Ordered, idempotent shutdown of all native desktop subsystems:
/// `hotkeys` -> `spout` -> `smtc` -> `remote_hub` -> `desktop-danmaku` -> `desktop-lyrics` -> `engine` -> runtime session files.
pub fn shutdown_desktop_subsystems(app: &tauri::AppHandle, state: &AppState) {
    state.hotkeys.shutdown();
    state.spout.shutdown();
    if let Some(smtc) = app.try_state::<Arc<crate::smtc::SmtcController>>() {
        smtc.shutdown();
    }
    if let Some(douyin) = app.try_state::<Arc<crate::douyin_webview::TauriDouyinWebviewDriver>>() {
        douyin.shutdown();
    }
    state.remote_hub.shutdown();
    if let Some(w) = app.get_webview_window(DESKTOP_DANMAKU_LABEL) {
        let _ = w.destroy();
    }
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
            tracing::info!(
                click_through = ct,
                "Showing existing desktop-lyrics teleprompter window"
            );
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

fn ensure_desktop_danmaku_on_screen(app: &tauri::AppHandle, w: &tauri::WebviewWindow) {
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
    let min_overlap_y = (size.height as i32).clamp(40, 120);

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
            let win_w = (size.width as f64 / scale).clamp(280.0, (mon_w - 40.0).max(280.0));
            let win_h = (size.height as f64 / scale).clamp(240.0, (mon_h - 80.0).max(240.0));
            let x = mon_x + (mon_w - win_w - 28.0).max(20.0);
            let y = mon_y + ((mon_h - win_h) / 2.0).max(32.0);
            tracing::info!(
                old_x = pos.x,
                old_y = pos.y,
                new_x = x,
                new_y = y,
                "Desktop-danmaku window was off-screen after monitor change; recentering on primary display"
            );
            let _ = w.set_position(tauri::LogicalPosition::new(x, y));
        }
    }
}

pub fn toggle_desktop_danmaku_window(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
) -> Result<DesktopDanmakuStatus, String> {
    let _guard = lock.lock();
    if let Some(w) = app.get_webview_window(DESKTOP_DANMAKU_LABEL) {
        let is_vis = w.is_visible().unwrap_or(false);
        if is_vis {
            tracing::info!("Hiding desktop-danmaku floating window");
            let _ = w.hide();
        } else {
            let ct = click_through.load(Ordering::Acquire);
            tracing::info!(
                click_through = ct,
                "Showing existing desktop-danmaku floating window"
            );
            ensure_desktop_danmaku_on_screen(app, &w);
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_always_on_top(true);
            let _ = w.set_ignore_cursor_events(ct);
        }
    } else {
        tracing::info!("Creating new desktop-danmaku WebviewWindow off UI thread");
        let (init_w, init_h, init_pos) = if let Ok(Some(mon)) = app.primary_monitor() {
            let scale = mon.scale_factor().max(0.5);
            let mon_w = mon.size().width as f64 / scale;
            let mon_h = mon.size().height as f64 / scale;
            let mon_x = mon.position().x as f64 / scale;
            let mon_y = mon.position().y as f64 / scale;
            let w = 380.0_f64.min((mon_w - 40.0).max(280.0));
            let h = 620.0_f64.min((mon_h - 100.0).max(320.0));
            let x = mon_x + (mon_w - w - 28.0).max(20.0);
            let y = mon_y + ((mon_h - h) / 2.0).max(32.0);
            (w, h, Some((x, y)))
        } else {
            (380.0, 620.0, None)
        };

        let mut builder = tauri::WebviewWindowBuilder::new(
            app,
            DESKTOP_DANMAKU_LABEL,
            tauri::WebviewUrl::App("desktop-danmaku.html".into()),
        )
        .title("歌匣 · Canto 桌面悬浮弹幕姬")
        .inner_size(init_w, init_h)
        .min_inner_size(280.0, 240.0)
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
            .map_err(|e| format!("创建桌面弹幕窗失败: {e}"))?;
        let ct = click_through.load(Ordering::Relaxed);
        let _ = win.set_always_on_top(true);
        let _ = win.set_ignore_cursor_events(ct);
        let _ = win.show();
    }

    let status = current_desktop_danmaku_status(app, click_through);
    let _ = app.emit(DESKTOP_DANMAKU_STATE_EVENT, status);
    Ok(status)
}

pub fn set_desktop_danmaku_click_through_state(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
    ignore: bool,
) -> Result<DesktopDanmakuStatus, String> {
    let _guard = lock.lock();
    apply_desktop_danmaku_click_through_locked(app, click_through, ignore)
}

pub fn toggle_desktop_danmaku_click_through_state(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    lock: &parking_lot::Mutex<()>,
) -> Result<DesktopDanmakuStatus, String> {
    let _guard = lock.lock();
    let next = !click_through.load(Ordering::Acquire);
    apply_desktop_danmaku_click_through_locked(app, click_through, next)
}

fn apply_desktop_danmaku_click_through_locked(
    app: &tauri::AppHandle,
    click_through: &AtomicBool,
    ignore: bool,
) -> Result<DesktopDanmakuStatus, String> {
    if let Some(w) = app.get_webview_window(DESKTOP_DANMAKU_LABEL) {
        w.set_ignore_cursor_events(ignore)
            .map_err(|e| format!("设置弹幕窗鼠标穿透失败: {e}"))?;
        if !ignore && w.is_visible().unwrap_or(false) {
            let _ = w.set_always_on_top(true);
        }
    }
    click_through.store(ignore, Ordering::Release);
    let status = current_desktop_danmaku_status(app, click_through);
    let _ = app.emit(DESKTOP_DANMAKU_STATE_EVENT, status);
    Ok(status)
}
