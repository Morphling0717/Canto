//! Native Windows OS-wide Global Hotkeys & Fullscreen/App Auto-Avoidance Guard.
//!
//! Zero external crate dependencies: uses standard Win32 `RegisterHotKey` / `UnregisterHotKey`,
//! out-of-context `SetWinEventHook(EVENT_SYSTEM_FOREGROUND)` (zero DLL injection, zero keyboard hook,
//! zero anti-cheat conflict), and `DwmGetWindowAttribute(DWMWA_EXTENDED_FRAME_BOUNDS)` for accurate
//! physical monitor fullscreen detection.
//!
//! Strict Win32 lifecycle invariant:
//! Every config/lock/suspend/foreground transition performs an atomic
//! `unregister_all -> compute desired set -> register desired set` cycle so Windows can never
//! retain ghost hotkeys for a previously registered `(hwnd, id)` pair.

use crate::commands::{
    set_desktop_lyrics_click_through_state, to_spout_runtime_config, toggle_desktop_lyrics_window,
};
use firefly_core::config::{
    is_valid_global_hotkey, normalize_shortcut_combo, AutoPlayMode, CompositePlane, PlayOrderMode,
    ShortcutsConfig,
};
use firefly_core::model::{PlaybackMode, PlayerStatus};
use firefly_core::FireflyEngine;
use parking_lot::{Condvar, Mutex};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use tauri::{Emitter, Manager};

pub const HOTKEYS_STATUS_EVENT: &str = "firefly://hotkeys-status";
pub const HOTKEY_TRIGGERED_EVENT: &str = "firefly://hotkey-triggered";
pub const TOGGLE_HOTKEY_LOCK_ACTION: &str = "toggle_hotkey_lock";

const BUILTIN_EFFECT_MODES: &[&str] = &[
    "fume",
    "cadenza",
    "pendolo",
    "monet",
    "sonnet",
    "tempera",
    "lumiere",
    "hanabi",
    "nebbia",
    "metaphor",
    "machi",
    "diorama",
    "classic",
    "partita",
    "tilt",
    "claddagh",
    "cappella",
    "still",
];

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GlobalHotkeyItemState {
    Ok,
    Conflict,
    Locked,
    Suspended,
    Invalid,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GlobalHotkeyEntryStatus {
    pub action_id: String,
    pub combo: String,
    pub state: GlobalHotkeyItemState,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GlobalHotkeyStatusSnapshot {
    pub supported: bool,
    pub global_enabled: bool,
    pub suspended: bool,
    pub manual_locked: bool,
    pub auto_locked_app: Option<String>,
    pub auto_lock_bypassed: bool,
    pub effective_locked: bool,
    pub registered_count: usize,
    pub conflict_count: usize,
    pub entries: Vec<GlobalHotkeyEntryStatus>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct RunningAppCandidate {
    pub process_name: String,
    pub window_title: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct HotkeyTriggeredPayload {
    pub action_id: String,
    pub from_global: bool,
}

/// Actions allowed to key-repeat when held down continuously.
pub fn is_repeatable_action(action_id: &str) -> bool {
    matches!(
        action_id,
        "volume_up"
            | "volume_down"
            | "video_volume_up"
            | "video_volume_down"
            | "seek_backward"
            | "seek_forward"
            | "lyric_offset_earlier"
            | "lyric_offset_later"
    )
}

/// Parse a canonical shortcut string into Win32 `(modifiers, virtual_key)`.
/// Automatically applies `MOD_NOREPEAT` for discrete actions and rejects unsafe or reserved keys
/// (including Windows debugger-reserved `F12` and bare typing keys).
pub fn parse_win32_hotkey(raw: &str, repeatable: bool) -> Option<(u32, u32)> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;
    const MOD_NOREPEAT: u32 = 0x4000;

    let norm = normalize_shortcut_combo(raw)?;
    if !is_valid_global_hotkey(&norm) {
        return None;
    }

    let mut mods: u32 = 0;
    let mut main_key: Option<&str> = None;
    for part in norm.split('+') {
        match part {
            "Ctrl" => mods |= MOD_CONTROL,
            "Alt" => mods |= MOD_ALT,
            "Shift" => mods |= MOD_SHIFT,
            "Meta" => mods |= MOD_WIN,
            other => main_key = Some(other),
        }
    }

    let vk = canonical_key_to_vk(main_key?)?;
    if !repeatable {
        mods |= MOD_NOREPEAT;
    }
    Some((mods, vk))
}

fn canonical_key_to_vk(key: &str) -> Option<u32> {
    if key.len() == 1 {
        let b = key.as_bytes()[0];
        if b.is_ascii_uppercase() || b.is_ascii_digit() {
            return Some(b as u32);
        }
        return match b {
            b'[' => Some(0xDB),  // VK_OEM_4
            b']' => Some(0xDD),  // VK_OEM_6
            b'-' => Some(0xBD),  // VK_OEM_MINUS
            b'=' => Some(0xBB),  // VK_OEM_PLUS
            b',' => Some(0xBC),  // VK_OEM_COMMA
            b'.' => Some(0xBE),  // VK_OEM_PERIOD
            b'/' => Some(0xBF),  // VK_OEM_2
            b';' => Some(0xBA),  // VK_OEM_1
            b'\'' => Some(0xDE), // VK_OEM_7
            b'\\' => Some(0xDC), // VK_OEM_5
            b'`' => Some(0xC0),  // VK_OEM_3
            _ => None,
        };
    }

    if let Some(rest) = key.strip_prefix('F') {
        if let Ok(n) = rest.parse::<u32>() {
            if (1..=24).contains(&n) && n != 12 {
                return Some(0x70 + (n - 1)); // VK_F1..VK_F24
            }
        }
        return None;
    }

    if let Some(rest) = key.strip_prefix("Numpad") {
        if rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit() {
            return Some(0x60 + (rest.as_bytes()[0] - b'0') as u32);
        }
        return match rest {
            "Multiply" => Some(0x6A),
            "Add" => Some(0x6B),
            "Subtract" => Some(0x6D),
            "Decimal" => Some(0x6E),
            "Divide" => Some(0x6F),
            _ => None,
        };
    }

    let vk = match key {
        "Space" => 0x20,
        "Enter" => 0x0D,
        "Backspace" => 0x08,
        "Tab" => 0x09,
        "Delete" => 0x2E,
        "Insert" => 0x2D,
        "Home" => 0x24,
        "End" => 0x23,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "ArrowLeft" => 0x25,
        "ArrowUp" => 0x26,
        "ArrowRight" => 0x27,
        "ArrowDown" => 0x28,
        "ScrollLock" => 0x91,
        "Pause" => 0x13,
        "VolumeMute" => 0xAD,
        "VolumeDown" => 0xAE,
        "VolumeUp" => 0xAF,
        "MediaNextTrack" => 0xB0,
        "MediaPreviousTrack" => 0xB1,
        "MediaStop" => 0xB2,
        "MediaPlayPause" => 0xB3,
        _ => return None,
    };
    Some(vk)
}

#[derive(Clone)]
pub struct HotkeyRuntimeDeps {
    pub app: tauri::AppHandle,
    pub engine: Arc<FireflyEngine>,
    pub spout: Arc<firefly_spout::SpoutManager>,
    pub desktop_lyrics_click_through: Arc<AtomicBool>,
    pub desktop_lyrics_lock: Arc<Mutex<()>>,
    pub tray_lock_item: Option<tauri::menu::MenuItem<tauri::Wry>>,
}

struct HotkeyControlState {
    config: ShortcutsConfig,
    suspended: bool,
    manual_locked: bool,
    auto_locked_app: Option<String>,
    auto_locked_hwnd: Option<isize>,
    auto_lock_bypass_hwnd: Option<isize>,
    desired_gen: u64,
    applied_gen: u64,
    status: GlobalHotkeyStatusSnapshot,
}

impl HotkeyControlState {
    fn new(config: ShortcutsConfig, supported: bool) -> Self {
        let global_enabled = config.global_enabled;
        Self {
            config,
            suspended: false,
            manual_locked: false,
            auto_locked_app: None,
            auto_locked_hwnd: None,
            auto_lock_bypass_hwnd: None,
            desired_gen: 0,
            applied_gen: 0,
            status: GlobalHotkeyStatusSnapshot {
                supported,
                global_enabled,
                suspended: false,
                manual_locked: false,
                auto_locked_app: None,
                auto_lock_bypassed: false,
                effective_locked: false,
                registered_count: 0,
                conflict_count: 0,
                entries: Vec::new(),
            },
        }
    }
}

/// Dispatch a global hotkey action directly in Rust (30 core live-control actions)
/// or forward UI-only actions (16 actions) to the `"main"` WebView2 window.
fn dispatch_triggered_action(action_id: &str, deps: &HotkeyRuntimeDeps) {
    let eng = Arc::clone(&deps.engine);
    let app = deps.app.clone();
    let spout = Arc::clone(&deps.spout);
    let ct = Arc::clone(&deps.desktop_lyrics_click_through);
    let lyrics_lock = Arc::clone(&deps.desktop_lyrics_lock);
    let action = action_id.to_string();

    tauri::async_runtime::spawn(async move {
        let snap = eng.snapshot();
        match action.as_str() {
            "play_pause" => {
                let is_manual = snap.config.diange.effective_auto_play_mode()
                    == AutoPlayMode::ManualAll;
                if matches!(snap.status, PlayerStatus::Idle | PlayerStatus::Error) {
                    if !is_manual {
                        let _ = eng.play_next().await;
                    }
                } else {
                    eng.toggle_pause();
                }
            }
            "next_track" => {
                let _ = eng.play_next().await;
            }
            "stop_playback" => {
                eng.stop();
            }
            "restart_track" => {
                if let Some(ref np) = snap.now_playing {
                    eng.seek(0.0);
                    if np.effective_mode == PlaybackMode::VideoStage {
                        let _ = app.emit_to(
                            "main",
                            HOTKEY_TRIGGERED_EVENT,
                            HotkeyTriggeredPayload {
                                action_id: "sync_video_seek_0".into(),
                                from_global: true,
                            },
                        );
                    }
                }
            }
            "seek_backward" => {
                if let Some(ref np) = snap.now_playing {
                    let target = (np.position_secs - 5.0).max(0.0);
                    eng.seek(target);
                    if np.effective_mode == PlaybackMode::VideoStage {
                        let _ = app.emit_to(
                            "main",
                            HOTKEY_TRIGGERED_EVENT,
                            HotkeyTriggeredPayload {
                                action_id: format!("sync_video_seek:{target:.3}"),
                                from_global: true,
                            },
                        );
                    }
                }
            }
            "seek_forward" => {
                if let Some(ref np) = snap.now_playing {
                    let dur = np
                        .duration_secs
                        .max(np.item.media.duration_secs.unwrap_or(0) as f64);
                    let target = if dur > 0.0 {
                        (np.position_secs + 5.0).min(dur)
                    } else {
                        np.position_secs + 5.0
                    };
                    eng.seek(target);
                    if np.effective_mode == PlaybackMode::VideoStage {
                        let _ = app.emit_to(
                            "main",
                            HOTKEY_TRIGGERED_EVENT,
                            HotkeyTriggeredPayload {
                                action_id: format!("sync_video_seek:{target:.3}"),
                                from_global: true,
                            },
                        );
                    }
                }
            }
            "cycle_play_order" => {
                let next = match snap.config.play_order_mode {
                    PlayOrderMode::Sequential => PlayOrderMode::Shuffle,
                    PlayOrderMode::Shuffle => PlayOrderMode::RepeatOne,
                    PlayOrderMode::RepeatOne => PlayOrderMode::Sequential,
                };
                eng.set_play_order_mode(next);
            }
            "volume_up" => {
                let is_video = snap
                    .now_playing
                    .as_ref()
                    .is_some_and(|np| np.effective_mode == PlaybackMode::VideoStage);
                if is_video {
                    eng.set_video_volume((snap.config.video_volume + 0.05).min(1.0));
                } else {
                    eng.set_volume((snap.config.volume + 0.05).min(1.0));
                }
            }
            "volume_down" => {
                let is_video = snap
                    .now_playing
                    .as_ref()
                    .is_some_and(|np| np.effective_mode == PlaybackMode::VideoStage);
                if is_video {
                    eng.set_video_volume((snap.config.video_volume - 0.05).max(0.0));
                } else {
                    eng.set_volume((snap.config.volume - 0.05).max(0.0));
                }
            }
            "video_volume_up" => {
                eng.set_video_volume((snap.config.video_volume + 0.05).min(1.0));
            }
            "video_volume_down" => {
                eng.set_video_volume((snap.config.video_volume - 0.05).max(0.0));
            }
            "toggle_mute" => {
                eng.set_muted(!snap.config.muted);
            }
            "pitch_down" => {
                let _ = eng.adjust_pitch(-1);
            }
            "pitch_up" => {
                let _ = eng.adjust_pitch(1);
            }
            "pitch_reset" => {
                eng.reset_pitch();
            }
            "toggle_stage_lyric_plane" => {
                if let Ok((effective_plane, _)) = eng.toggle_stage_lyric_plane(None) {
                    let sp_plane = match effective_plane {
                        CompositePlane::Back => firefly_spout::CompositePlane::Back,
                        CompositePlane::Front => firefly_spout::CompositePlane::Front,
                    };
                    let _ = tokio::task::spawn_blocking(move || {
                        spout.set_effective_lyric_plane(sp_plane);
                    })
                    .await;
                }
            }
            "toggle_desktop_lyrics" => {
                let h = app.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = toggle_desktop_lyrics_window(&h, &ct, &lyrics_lock);
                })
                .await;
            }
            "toggle_desktop_lyrics_lock" => {
                let next_ct = !ct.load(Ordering::SeqCst);
                let h = app.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = set_desktop_lyrics_click_through_state(&h, &ct, &lyrics_lock, next_ct);
                })
                .await;
            }
            "lyric_offset_earlier" | "lyric_offset_later" | "lyric_offset_reset" => {
                let cur = snap
                    .stage_output
                    .as_ref()
                    .map(|s| s.track_lyric_offset_ms)
                    .or_else(|| snap.now_playing.as_ref().map(|np| np.track_lyric_offset_ms))
                    .unwrap_or(0);
                let next = match action.as_str() {
                    "lyric_offset_earlier" => cur.saturating_add(100),
                    "lyric_offset_later" => cur.saturating_sub(100),
                    _ => 0,
                };
                eng.set_track_lyric_offset_ms(next, None);
            }
            "toggle_spout_master" => {
                let mut cfg = snap.config;
                cfg.spout.master_enabled = !cfg.spout.master_enabled;
                let updated_spout = cfg.spout.clone();
                if eng.update_config(cfg).is_ok() {
                    let rcfg = to_spout_runtime_config(&updated_spout);
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = spout.apply_config(rcfg);
                    })
                    .await;
                }
            }
            "toggle_global_video" => {
                let _ = eng
                    .set_global_video_enabled(!snap.config.global_video_enabled)
                    .await;
            }
            "effect_next_mode" | "effect_prev_mode" => {
                let mut modes: Vec<String> = BUILTIN_EFFECT_MODES
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect();
                for m in eng.list_effect_mods() {
                    if m.enabled {
                        modes.push(format!("mod:{}", m.id));
                    }
                }
                if !modes.is_empty() {
                    let cur = snap.config.overlay.effect.mode.as_str();
                    let idx = modes.iter().position(|m| m == cur).unwrap_or(0);
                    let next_idx = if action == "effect_next_mode" {
                        (idx + 1) % modes.len()
                    } else {
                        (idx + modes.len() - 1) % modes.len()
                    };
                    let mut cfg = snap.config;
                    cfg.overlay.effect.mode = modes[next_idx].clone();
                    let _ = eng.update_config(cfg);
                }
            }
            "toggle_diange_enabled" => {
                let mut cfg = snap.config;
                cfg.diange.enabled = !cfg.diange.enabled;
                let _ = eng.update_config(cfg);
            }
            "cycle_auto_play_mode" => {
                let next = match snap.config.diange.effective_auto_play_mode() {
                    AutoPlayMode::AutoAll => AutoPlayMode::AudioOnlyAuto,
                    AutoPlayMode::AudioOnlyAuto => AutoPlayMode::ManualAll,
                    AutoPlayMode::ManualAll => AutoPlayMode::AutoAll,
                };
                eng.set_auto_play_mode(next);
            }
            "clear_queue" => {
                eng.clear_queue();
            }
            "toggle_main_window" => {
                if let Some(w) = app.get_webview_window("main") {
                    let visible = w.is_visible().unwrap_or(false);
                    let minimized = w.is_minimized().unwrap_or(false);
                    let focused = w.is_focused().unwrap_or(false);
                    if visible && !minimized && focused {
                        if snap.config.close_to_tray {
                            let _ = w.hide();
                        } else {
                            let _ = w.minimize();
                        }
                    } else {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            }
            // UI-handled actions: restore main window if needed and forward event
            _ => {
                let needs_focus = !matches!(action.as_str(), "open_video_in_browser" | "toggle_theme");
                if needs_focus {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.unminimize();
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
                let _ = app.emit_to(
                    "main",
                    HOTKEY_TRIGGERED_EVENT,
                    HotkeyTriggeredPayload {
                        action_id: action,
                        from_global: true,
                    },
                );
            }
        }
    });
}

fn sync_tray_lock_label(
    deps: &HotkeyRuntimeDeps,
    status: &GlobalHotkeyStatusSnapshot,
    shutting_down: &Arc<AtomicBool>,
) {
    if shutting_down.load(Ordering::Acquire) {
        return;
    }
    let Some(item) = deps.tray_lock_item.clone() else {
        return;
    };
    let label = if status.manual_locked {
        "🔓 解锁快捷键（当前已手动锁定）".to_string()
    } else if let Some(ref app_name) = status.auto_locked_app {
        if status.auto_lock_bypassed {
            "🔒 锁定快捷键（已临时放行当前窗口）".to_string()
        } else {
            format!("🔓 临时放行热键（避让中：{app_name}）")
        }
    } else {
        "🔒 锁定快捷键（打游戏防误触）".to_string()
    };
    let sd = Arc::clone(shutting_down);
    // Fire-and-forget onto Tauri's main thread so `canto-global-hotkeys` NEVER blocks in
    // `MenuItem::set_text()`'s internal `rx.recv()` while the main thread is in `shutdown().join()`.
    let _ = deps.app.run_on_main_thread(move || {
        if !sd.load(Ordering::Acquire) {
            let _ = item.set_text(label);
        }
    });
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ffi::c_void;
    use std::thread::JoinHandle;

    const WM_HOTKEY: u32 = 0x0312;
    const WM_TIMER: u32 = 0x0113;
    const WM_APP_RECONCILE: u32 = 0x8001;
    const WM_APP_FOREGROUND_CHANGED: u32 = 0x8002;
    const WM_APP_SHUTDOWN: u32 = 0x8003;
    const TIMER_ID_FG_FALLBACK: usize = 1;
    const TIMER_FALLBACK_MS: u32 = 1500;
    const ERROR_HOTKEY_ALREADY_REGISTERED: u32 = 1409;
    const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
    const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;
    const MONITOR_DEFAULTTONEAREST: u32 = 0x0000_0002;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;

    static HOOK_WORKER_TID: AtomicU32 = AtomicU32::new(0);

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    #[derive(Clone, Copy, Default)]
    struct POINT {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    #[derive(Clone, Copy, Default)]
    struct RECT {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct MSG {
        hwnd: *mut c_void,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: POINT,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct MONITORINFO {
        cb_size: u32,
        rc_monitor: RECT,
        rc_work: RECT,
        dw_flags: u32,
    }

    type WinEventProc = unsafe extern "system" fn(
        h_win_event_hook: *mut c_void,
        event: u32,
        hwnd: *mut c_void,
        id_object: i32,
        id_child: i32,
        id_event_thread: u32,
        dwms_event_time: u32,
    );

    type EnumWindowsProc = unsafe extern "system" fn(hwnd: *mut c_void, l_param: isize) -> i32;

    #[link(name = "user32")]
    extern "system" {
        fn RegisterHotKey(hwnd: *mut c_void, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: *mut c_void, id: i32) -> i32;
        fn GetMessageW(lp_msg: *mut MSG, hwnd: *mut c_void, min: u32, max: u32) -> i32;
        fn DispatchMessageW(lp_msg: *const MSG) -> isize;
        fn PeekMessageW(
            lp_msg: *mut MSG,
            hwnd: *mut c_void,
            min: u32,
            max: u32,
            w_remove_msg: u32,
        ) -> i32;
        fn PostThreadMessageW(
            id_thread: u32,
            msg: u32,
            w_param: usize,
            l_param: isize,
        ) -> i32;
        fn SetTimer(
            hwnd: *mut c_void,
            n_id_event: usize,
            u_elapse: u32,
            lp_timer_func: *const c_void,
        ) -> usize;
        fn KillTimer(hwnd: *mut c_void, u_id_event: usize) -> i32;
        fn SetWinEventHook(
            event_min: u32,
            event_max: u32,
            hmod_win_event_proc: *mut c_void,
            pfn_win_event_proc: WinEventProc,
            id_process: u32,
            id_thread: u32,
            dw_flags: u32,
        ) -> *mut c_void;
        fn UnhookWinEvent(h_win_event_hook: *mut c_void) -> i32;
        fn GetForegroundWindow() -> *mut c_void;
        fn GetWindowThreadProcessId(hwnd: *mut c_void, lpdw_process_id: *mut u32) -> u32;
        fn GetWindowRect(hwnd: *mut c_void, lp_rect: *mut RECT) -> i32;
        fn GetClassNameW(hwnd: *mut c_void, lp_class_name: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextW(hwnd: *mut c_void, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn GetWindowTextLengthW(hwnd: *mut c_void) -> i32;
        fn IsWindowVisible(hwnd: *mut c_void) -> i32;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn MonitorFromWindow(hwnd: *mut c_void, dw_flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(h_monitor: *mut c_void, lpmi: *mut MONITORINFO) -> i32;
        fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: isize) -> i32;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: *mut c_void,
            dw_attribute: u32,
            pv_attribute: *mut c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn GetLastError() -> u32;
        fn OpenProcess(
            dw_desired_access: u32,
            b_inherit_handle: i32,
            dw_process_id: u32,
        ) -> *mut c_void;
        fn QueryFullProcessImageNameW(
            h_process: *mut c_void,
            dw_flags: u32,
            lp_exe_name: *mut u16,
            lpdw_size: *mut u32,
        ) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    unsafe extern "system" fn foreground_event_proc(
        _hook: *mut c_void,
        _event: u32,
        _hwnd: *mut c_void,
        _id_object: i32,
        _id_child: i32,
        _id_event_thread: u32,
        _dwms_event_time: u32,
    ) {
        let tid = HOOK_WORKER_TID.load(Ordering::Acquire);
        if tid != 0 {
            let _ = PostThreadMessageW(tid, WM_APP_FOREGROUND_CHANGED, 0, 0);
        }
    }

    fn query_process_basename(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return None;
            }
            let mut buf = vec![0u16; 512];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
            let _ = CloseHandle(h);
            if ok == 0 || len == 0 {
                return None;
            }
            let full = String::from_utf16_lossy(&buf[..len as usize]);
            std::path::Path::new(&full)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .filter(|s| !s.is_empty())
        }
    }

    fn query_window_class(hwnd: *mut c_void) -> String {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }

    fn query_window_title(hwnd: *mut c_void) -> String {
        let len = unsafe { GetWindowTextLengthW(hwnd) };
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len as usize).min(256) + 1];
        let written = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if written <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..written as usize])
    }

    fn query_visible_bounds(hwnd: *mut c_void) -> Option<RECT> {
        unsafe {
            let mut rect = RECT::default();
            let hr = DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS,
                (&mut rect as *mut RECT).cast::<c_void>(),
                std::mem::size_of::<RECT>() as u32,
            );
            if hr == 0 && rect.right > rect.left && rect.bottom > rect.top {
                return Some(rect);
            }
            if GetWindowRect(hwnd, &mut rect) != 0 && rect.right > rect.left && rect.bottom > rect.top
            {
                return Some(rect);
            }
            None
        }
    }

    fn is_desktop_shell_class(class_name: &str) -> bool {
        matches!(
            class_name,
            "Progman"
                | "WorkerW"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "NotifyIconOverflowWindow"
                | "Windows.UI.Core.CoreWindow"
        )
    }

    fn evaluate_foreground_lock(cfg: &ShortcutsConfig) -> Option<(isize, String)> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return None;
            }
            let mut pid: u32 = 0;
            let _ = GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 || pid == std::process::id() {
                return None;
            }
            let cls = query_window_class(hwnd);
            if is_desktop_shell_class(&cls) {
                return None;
            }

            let proc_name = query_process_basename(pid);
            let hwnd_val = hwnd as isize;

            // 1. Explicit windowed/fullscreen game blocklist always locks when foreground
            if let Some(ref pname) = proc_name {
                if cfg
                    .auto_lock_apps
                    .iter()
                    .any(|item| item.eq_ignore_ascii_case(pname))
                {
                    return Some((hwnd_val, pname.clone()));
                }
            }

            if !cfg.auto_lock_fullscreen_game {
                return None;
            }

            // 2. Live companion exempt allowlist (e.g. obs64.exe, VTube Studio.exe, Shoost.exe)
            if let Some(ref pname) = proc_name {
                if pname.eq_ignore_ascii_case("explorer.exe")
                    || cfg
                        .auto_lock_exempt_apps
                        .iter()
                        .any(|item| item.eq_ignore_ascii_case(pname))
                {
                    return None;
                }
            }

            // 3. Accurate visible bounds vs physical monitor bounds (normal maximized windows stop at rcWork)
            let rect = query_visible_bounds(hwnd)?;
            let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
            if hmon.is_null() {
                return None;
            }
            let mut mi = MONITORINFO {
                cb_size: std::mem::size_of::<MONITORINFO>() as u32,
                rc_monitor: RECT::default(),
                rc_work: RECT::default(),
                dw_flags: 0,
            };
            if GetMonitorInfoW(hmon, &mut mi) == 0 {
                return None;
            }
            let mon = mi.rc_monitor;
            let tol = 2;
            let covers_full_monitor = rect.left <= mon.left + tol
                && rect.top <= mon.top + tol
                && rect.right >= mon.right - tol
                && rect.bottom >= mon.bottom - tol
                && (rect.right - rect.left) >= (mon.right - mon.left) - tol * 2
                && (rect.bottom - rect.top) >= (mon.bottom - mon.top) - tol * 2;
            if covers_full_monitor {
                let label = proc_name.unwrap_or_else(|| {
                    let t = query_window_title(hwnd);
                    if t.trim().is_empty() {
                        "全屏前台窗口".to_string()
                    } else {
                        t
                    }
                });
                return Some((hwnd_val, label));
            }
            None
        }
    }

    pub fn list_running_window_apps_impl() -> Vec<RunningAppCandidate> {
        struct CollectCtx {
            self_pid: u32,
            seen: HashSet<String>,
            out: Vec<RunningAppCandidate>,
        }
        unsafe extern "system" fn enum_cb(hwnd: *mut c_void, l_param: isize) -> i32 {
            let ctx = &mut *(l_param as *mut CollectCtx);
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let title = query_window_title(hwnd);
            let title_trimmed = title.trim();
            if title_trimmed.is_empty() {
                return 1;
            }
            let mut pid: u32 = 0;
            let _ = GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 || pid == ctx.self_pid {
                return 1;
            }
            let cls = query_window_class(hwnd);
            if is_desktop_shell_class(&cls) {
                return 1;
            }
            if let Some(pname) = query_process_basename(pid) {
                let lower = pname.to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    "explorer.exe"
                        | "applicationframehost.exe"
                        | "textinputhost.exe"
                        | "shellexperiencehost.exe"
                        | "searchhost.exe"
                        | "systemsettings.exe"
                ) {
                    return 1;
                }
                if ctx.seen.insert(lower) {
                    ctx.out.push(RunningAppCandidate {
                        process_name: pname,
                        window_title: title_trimmed.chars().take(60).collect(),
                    });
                }
            }
            1
        }

        let mut ctx = CollectCtx {
            self_pid: std::process::id(),
            seen: HashSet::new(),
            out: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(enum_cb, (&mut ctx as *mut CollectCtx) as isize);
        }
        ctx.out.sort_by(|a, b| {
            a.process_name
                .to_ascii_lowercase()
                .cmp(&b.process_name.to_ascii_lowercase())
        });
        ctx.out
    }

    pub struct GlobalHotkeyManager {
        state: Arc<Mutex<HotkeyControlState>>,
        reconcile_cv: Arc<Condvar>,
        worker_tid: Arc<AtomicU32>,
        shutting_down: Arc<AtomicBool>,
        worker_handle: Mutex<Option<JoinHandle<()>>>,
    }

    impl GlobalHotkeyManager {
        pub fn start(initial_cfg: ShortcutsConfig, deps: HotkeyRuntimeDeps) -> Arc<Self> {
            let state = Arc::new(Mutex::new(HotkeyControlState::new(initial_cfg, true)));
            let reconcile_cv = Arc::new(Condvar::new());
            let worker_tid = Arc::new(AtomicU32::new(0));
            let shutting_down = Arc::new(AtomicBool::new(false));
            let (ready_tx, ready_rx) = std::sync::mpsc::channel::<u32>();

            let st_bg = Arc::clone(&state);
            let cv_bg = Arc::clone(&reconcile_cv);
            let tid_bg = Arc::clone(&worker_tid);
            let sd_bg = Arc::clone(&shutting_down);
            let handle = std::thread::Builder::new()
                .name("canto-global-hotkeys".into())
                .spawn(move || {
                    let tid = unsafe { GetCurrentThreadId() };
                    // Force Win32 message queue creation BEFORE signaling readiness
                    unsafe {
                        let mut dummy = std::mem::zeroed::<MSG>();
                        let _ = PeekMessageW(&mut dummy, std::ptr::null_mut(), 0, 0, 0);
                    }
                    tid_bg.store(tid, Ordering::Release);
                    HOOK_WORKER_TID.store(tid, Ordering::Release);
                    let _ = ready_tx.send(tid);

                    worker_loop(st_bg, cv_bg, sd_bg, deps);

                    HOOK_WORKER_TID.store(0, Ordering::Release);
                    tid_bg.store(0, Ordering::Release);
                })
                .expect("failed to spawn global hotkeys worker thread");

            let _ = ready_rx.recv();

            let mgr = Arc::new(Self {
                state,
                reconcile_cv,
                worker_tid,
                shutting_down,
                worker_handle: Mutex::new(Some(handle)),
            });
            mgr.wake(WM_APP_RECONCILE);
            mgr
        }

        fn wake(&self, msg: u32) {
            let tid = self.worker_tid.load(Ordering::Acquire);
            if tid != 0 {
                unsafe {
                    let _ = PostThreadMessageW(tid, msg, 0, 0);
                }
            }
        }

        pub fn status(&self) -> GlobalHotkeyStatusSnapshot {
            self.state.lock().status.clone()
        }

        pub fn apply_config(&self, cfg: ShortcutsConfig) {
            {
                let mut guard = self.state.lock();
                guard.config = cfg;
                // Reset any active auto-lock bypass if user edited rules
                guard.auto_lock_bypass_hwnd = None;
                guard.desired_gen = guard.desired_gen.wrapping_add(1);
            }
            self.wake(WM_APP_RECONCILE);
        }

        pub fn set_suspended(&self, suspended: bool) {
            {
                let mut guard = self.state.lock();
                if guard.suspended == suspended {
                    return;
                }
                guard.suspended = suspended;
                guard.desired_gen = guard.desired_gen.wrapping_add(1);
            }
            self.wake(WM_APP_RECONCILE);
        }

        pub fn set_manual_lock(&self, locked: bool) -> GlobalHotkeyStatusSnapshot {
            let target_gen = {
                let mut guard = self.state.lock();
                let changed = guard.manual_locked != locked
                    || (!locked && guard.auto_locked_app.is_some());
                if !changed {
                    return guard.status.clone();
                }
                guard.manual_locked = locked;
                if !locked && guard.auto_locked_hwnd.is_some() {
                    guard.auto_lock_bypass_hwnd = guard.auto_locked_hwnd;
                } else if locked {
                    guard.auto_lock_bypass_hwnd = None;
                }
                guard.desired_gen = guard.desired_gen.wrapping_add(1);
                guard.desired_gen
            };

            self.wake(WM_APP_RECONCILE);

            // Wait briefly for the Win32 worker thread to finish UnregisterHotKey / RegisterHotKey
            // so the command returns the true post-reconcile snapshot (zero stale-overwrite race).
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
            let mut guard = self.state.lock();
            while guard.applied_gen < target_gen {
                if self.reconcile_cv.wait_until(&mut guard, deadline).timed_out() {
                    break;
                }
            }
            guard.status.clone()
        }

        pub fn toggle_lock(&self) -> GlobalHotkeyStatusSnapshot {
            let target_lock = {
                let guard = self.state.lock();
                let auto_active = guard.auto_locked_app.is_some()
                    && guard.auto_lock_bypass_hwnd != guard.auto_locked_hwnd;
                !(guard.manual_locked || auto_active)
            };
            self.set_manual_lock(target_lock)
        }

        pub fn shutdown(&self) {
            self.shutting_down.store(true, Ordering::Release);
            self.wake(WM_APP_SHUTDOWN);
            if let Some(handle) = self.worker_handle.lock().take() {
                let _ = handle.join();
            }
        }
    }

    fn worker_loop(
        state: Arc<Mutex<HotkeyControlState>>,
        reconcile_cv: Arc<Condvar>,
        shutting_down: Arc<AtomicBool>,
        deps: HotkeyRuntimeDeps,
    ) {
        let mut registered_ids: HashSet<i32> = HashSet::new();
        let mut id_to_action: HashMap<i32, String> = HashMap::new();
        let mut fg_hook: *mut c_void = std::ptr::null_mut();
        let mut fg_timer: usize = 0;

        let unregister_all = |ids: &mut HashSet<i32>, map: &mut HashMap<i32, String>| {
            for &id in ids.iter() {
                unsafe {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), id);
                }
            }
            ids.clear();
            map.clear();
        };

        let update_fg_watcher = |need_watch: bool, hook: &mut *mut c_void, timer: &mut usize| {
            if need_watch {
                if hook.is_null() {
                    *hook = unsafe {
                        SetWinEventHook(
                            EVENT_SYSTEM_FOREGROUND,
                            EVENT_SYSTEM_FOREGROUND,
                            std::ptr::null_mut(),
                            foreground_event_proc,
                            0,
                            0,
                            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
                        )
                    };
                }
                if *timer == 0 {
                    *timer = unsafe {
                        SetTimer(
                            std::ptr::null_mut(),
                            TIMER_ID_FG_FALLBACK,
                            TIMER_FALLBACK_MS,
                            std::ptr::null(),
                        )
                    };
                }
            } else {
                if !hook.is_null() {
                    unsafe {
                        let _ = UnhookWinEvent(*hook);
                    }
                    *hook = std::ptr::null_mut();
                }
                if *timer != 0 {
                    unsafe {
                        let _ = KillTimer(std::ptr::null_mut(), *timer);
                    }
                    *timer = 0;
                }
            }
        };

        let reconcile = |ids: &mut HashSet<i32>,
                         map: &mut HashMap<i32, String>,
                         hook: &mut *mut c_void,
                         timer: &mut usize,
                         refresh_fg: bool| {
            // Snapshot config & lock flags
            let (
                cfg,
                suspended,
                manual_locked,
                mut auto_app,
                mut auto_hwnd,
                mut bypass_hwnd,
                target_gen,
            ) = {
                let g = state.lock();
                (
                    g.config.clone(),
                    g.suspended,
                    g.manual_locked,
                    g.auto_locked_app.clone(),
                    g.auto_locked_hwnd,
                    g.auto_lock_bypass_hwnd,
                    g.desired_gen,
                )
            };

            let mut sorted_globals: Vec<(String, String)> = cfg
                .bindings
                .iter()
                .filter_map(|(action_id, binding)| {
                    let combo = binding.global.as_deref()?.trim();
                    if combo.is_empty() {
                        None
                    } else {
                        Some((action_id.clone(), combo.to_string()))
                    }
                })
                .collect();
            sorted_globals.sort_by(|a, b| a.0.cmp(&b.0));

            let has_regular_globals = sorted_globals
                .iter()
                .any(|(id, _)| id != TOGGLE_HOTKEY_LOCK_ACTION);

            let want_fg_watch = cfg.global_enabled
                && !suspended
                && !manual_locked
                && has_regular_globals
                && (cfg.auto_lock_fullscreen_game || !cfg.auto_lock_apps.is_empty());

            update_fg_watcher(want_fg_watch, hook, timer);

            if !want_fg_watch {
                auto_app = None;
                auto_hwnd = None;
                bypass_hwnd = None;
            } else if refresh_fg {
                match evaluate_foreground_lock(&cfg) {
                    Some((hwnd_val, label)) => {
                        if bypass_hwnd != Some(hwnd_val) {
                            bypass_hwnd = None;
                        }
                        auto_app = Some(label);
                        auto_hwnd = Some(hwnd_val);
                    }
                    None => {
                        auto_app = None;
                        auto_hwnd = None;
                        bypass_hwnd = None;
                    }
                }
            }

            let auto_bypassed =
                auto_app.is_some() && auto_hwnd.is_some() && bypass_hwnd == auto_hwnd;
            let effective_locked = manual_locked || (auto_app.is_some() && !auto_bypassed);

            // STRICT INVARIANT: always unregister ALL previous hotkeys before registering new set!
            unregister_all(ids, map);

            let mut entries = Vec::with_capacity(sorted_globals.len());
            let mut registered_count = 0usize;
            let mut conflict_count = 0usize;
            let mut next_id: i32 = 1;

            for (action_id, combo) in sorted_globals {
                let is_lock_key = action_id == TOGGLE_HOTKEY_LOCK_ACTION;

                if !cfg.global_enabled {
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Suspended,
                        message: Some("全局热键总开关已关闭".into()),
                    });
                    continue;
                }
                if suspended {
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Suspended,
                        message: Some("录制按键中，已临时暂停".into()),
                    });
                    continue;
                }
                if effective_locked && !is_lock_key {
                    let reason = if manual_locked {
                        "快捷键已手动锁定（按键已归还给游戏）".to_string()
                    } else if let Some(ref app_label) = auto_app {
                        format!("避让全屏/游戏窗口：{app_label}")
                    } else {
                        "快捷键已锁定".to_string()
                    };
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Locked,
                        message: Some(reason),
                    });
                    continue;
                }

                let repeatable = is_repeatable_action(&action_id);
                let Some((mods, vk)) = parse_win32_hotkey(&combo, repeatable) else {
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Invalid,
                        message: Some("组合键不受系统热键支持（不支持 F12 或裸按键）".into()),
                    });
                    continue;
                };

                let id = next_id;
                next_id += 1;
                let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), id, mods, vk) };
                if ok != 0 {
                    ids.insert(id);
                    map.insert(id, action_id.clone());
                    registered_count += 1;
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Ok,
                        message: None,
                    });
                } else {
                    let err = unsafe { GetLastError() };
                    conflict_count += 1;
                    let msg = if err == ERROR_HOTKEY_ALREADY_REGISTERED {
                        "已被其他软件或系统占用，请更换组合键".to_string()
                    } else {
                        format!("系统注册失败 (Win32 错误码 {err})")
                    };
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Conflict,
                        message: Some(msg),
                    });
                }
            }

            let next_status = GlobalHotkeyStatusSnapshot {
                supported: true,
                global_enabled: cfg.global_enabled,
                suspended,
                manual_locked,
                auto_locked_app: auto_app.clone(),
                auto_lock_bypassed: auto_bypassed,
                effective_locked,
                registered_count,
                conflict_count,
                entries,
            };

            let changed = {
                let mut g = state.lock();
                g.auto_locked_app = auto_app;
                g.auto_locked_hwnd = auto_hwnd;
                g.auto_lock_bypass_hwnd = bypass_hwnd;
                if g.applied_gen < target_gen {
                    g.applied_gen = target_gen;
                }
                let status_changed = if g.status != next_status {
                    g.status = next_status.clone();
                    true
                } else {
                    false
                };
                reconcile_cv.notify_all();
                status_changed
            };

            if changed && !shutting_down.load(Ordering::Acquire) {
                sync_tray_lock_label(&deps, &next_status, &shutting_down);
                let _ = deps.app.emit_to("main", HOTKEYS_STATUS_EVENT, &next_status);
            }
        };

        // Initial registration
        reconcile(
            &mut registered_ids,
            &mut id_to_action,
            &mut fg_hook,
            &mut fg_timer,
            true,
        );

        unsafe {
            let mut msg = std::mem::zeroed::<MSG>();
            loop {
                let ret = GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0);
                if ret <= 0 {
                    break;
                }
                match msg.message {
                    WM_APP_SHUTDOWN => break,
                    WM_APP_RECONCILE => {
                        reconcile(
                            &mut registered_ids,
                            &mut id_to_action,
                            &mut fg_hook,
                            &mut fg_timer,
                            true,
                        );
                    }
                    WM_APP_FOREGROUND_CHANGED | WM_TIMER => {
                        // Fast check: only reconcile if foreground lock evaluation actually changed!
                        let need_reconcile = {
                            let g = state.lock();
                            let prev_app = g.auto_locked_app.clone();
                            let prev_hwnd = g.auto_locked_hwnd;
                            let next = evaluate_foreground_lock(&g.config);
                            match next {
                                Some((h, label)) => {
                                    prev_hwnd != Some(h) || prev_app.as_deref() != Some(&label)
                                }
                                None => prev_hwnd.is_some() || prev_app.is_some(),
                            }
                        };
                        if need_reconcile {
                            reconcile(
                                &mut registered_ids,
                                &mut id_to_action,
                                &mut fg_hook,
                                &mut fg_timer,
                                true,
                            );
                        }
                    }
                    WM_HOTKEY => {
                        let id = msg.w_param as i32;
                        if let Some(action_id) = id_to_action.get(&id).cloned() {
                            if action_id == TOGGLE_HOTKEY_LOCK_ACTION {
                                {
                                    let mut g = state.lock();
                                    let auto_active = g.auto_locked_app.is_some()
                                        && g.auto_lock_bypass_hwnd != g.auto_locked_hwnd;
                                    if g.manual_locked {
                                        g.manual_locked = false;
                                        if g.auto_locked_hwnd.is_some() {
                                            g.auto_lock_bypass_hwnd = g.auto_locked_hwnd;
                                        }
                                    } else if auto_active {
                                        g.auto_lock_bypass_hwnd = g.auto_locked_hwnd;
                                    } else {
                                        g.manual_locked = true;
                                        g.auto_lock_bypass_hwnd = None;
                                    }
                                }
                                reconcile(
                                    &mut registered_ids,
                                    &mut id_to_action,
                                    &mut fg_hook,
                                    &mut fg_timer,
                                    false,
                                );
                            } else {
                                dispatch_triggered_action(&action_id, &deps);
                            }
                        }
                    }
                    _ => {
                        // Pump system messages so WINEVENT_OUTOFCONTEXT callbacks stay responsive
                        let _ = DispatchMessageW(&msg);
                    }
                }
            }
        }

        update_fg_watcher(false, &mut fg_hook, &mut fg_timer);
        unregister_all(&mut registered_ids, &mut id_to_action);
    }

    #[cfg(test)]
    mod win_integration_tests {
        use super::*;

        #[test]
        fn win32_live_global_pack_registers_all_14_combos_and_releases_on_lock() {
            let live_pack: [(&str, &str, bool); 14] = [
                ("play_pause", "Ctrl+Alt+Space", false),
                ("next_track", "Ctrl+Alt+ArrowRight", false),
                ("volume_up", "Ctrl+Alt+ArrowUp", true),
                ("volume_down", "Ctrl+Alt+ArrowDown", true),
                ("toggle_mute", "Ctrl+Alt+U", false),
                ("pitch_down", "Ctrl+Alt+[", false),
                ("pitch_up", "Ctrl+Alt+]", false),
                ("pitch_reset", "Ctrl+Alt+0", false),
                ("toggle_stage_lyric_plane", "Ctrl+Alt+P", false),
                ("toggle_desktop_lyrics", "Ctrl+Alt+T", false),
                ("toggle_desktop_lyrics_lock", "Ctrl+Alt+Shift+T", false),
                ("toggle_diange_enabled", "Ctrl+Alt+Q", false),
                ("toggle_main_window", "Ctrl+Alt+H", false),
                (TOGGLE_HOTKEY_LOCK_ACTION, "Ctrl+Alt+F10", false),
            ];

            let mut registered: Vec<(i32, &str, u32, u32)> = Vec::new();
            let base_id = 7100;

            for (idx, (action_id, combo, repeatable)) in live_pack.iter().enumerate() {
                let (mods, vk) = parse_win32_hotkey(combo, *repeatable)
                    .unwrap_or_else(|| panic!("failed to parse {action_id} => {combo}"));
                let id = base_id + idx as i32;
                let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), id, mods, vk) };
                if ok != 0 {
                    registered.push((id, *action_id, mods, vk));
                }
            }

            // On a clean desktop, at minimum the lock key + primary combos must register;
            // verify the full 14/14 pack parsed and registered cleanly with our zero-conflict defaults.
            let reg_count = registered.len();
            assert_eq!(
                reg_count,
                14,
                "Expected all 14 live global pack hotkeys to register cleanly on Windows, got {reg_count}/14"
            );

            // Confirm OS actually holds `Ctrl+Alt+Space` (duplicate registration on new ID must fail with 1409)
            let (space_mods, space_vk) = parse_win32_hotkey("Ctrl+Alt+Space", false).unwrap();
            let dup_ok = unsafe { RegisterHotKey(std::ptr::null_mut(), 7299, space_mods, space_vk) };
            let dup_err = unsafe { GetLastError() };
            if dup_ok != 0 {
                unsafe {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), 7299);
                }
            }
            assert_eq!(dup_ok, 0, "Duplicate RegisterHotKey should fail while held");
            assert_eq!(dup_err, ERROR_HOTKEY_ALREADY_REGISTERED);

            // Simulate Manual Lock: unregister all 13 regular hotkeys, keep ONLY Ctrl+Alt+F10
            let mut lock_entry = None;
            for (id, action_id, mods, vk) in registered {
                if action_id == TOGGLE_HOTKEY_LOCK_ACTION {
                    lock_entry = Some((id, mods, vk));
                } else {
                    unsafe {
                        assert_ne!(UnregisterHotKey(std::ptr::null_mut(), id), 0);
                    }
                }
            }

            // Regular hotkey MUST now be genuinely released back to Windows/games!
            let probe_ok = unsafe { RegisterHotKey(std::ptr::null_mut(), 7298, space_mods, space_vk) };
            if probe_ok != 0 {
                unsafe {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), 7298);
                }
            }
            assert_ne!(
                probe_ok, 0,
                "Ctrl+Alt+Space must be genuinely unregistered during lock so games receive it"
            );

            // Lock/Unlock key Ctrl+Alt+F10 MUST STILL be held!
            let (lock_id, lock_mods, lock_vk) = lock_entry.expect("lock key should be registered");
            let lock_dup = unsafe { RegisterHotKey(std::ptr::null_mut(), 7297, lock_mods, lock_vk) };
            let lock_err = unsafe { GetLastError() };
            if lock_dup != 0 {
                unsafe {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), 7297);
                }
            }
            assert_eq!(lock_dup, 0, "Unlock key Ctrl+Alt+F10 must remain registered while locked");
            assert_eq!(lock_err, ERROR_HOTKEY_ALREADY_REGISTERED);

            // Cleanup lock key
            unsafe {
                assert_ne!(UnregisterHotKey(std::ptr::null_mut(), lock_id), 0);
            }
        }

        #[test]
        fn win32_rebind_same_id_leaves_zero_ghost_hotkeys_after_explicit_unregister() {
            let (mods_a, vk_a) = parse_win32_hotkey("Ctrl+Alt+U", false).unwrap();
            let (mods_b, vk_b) = parse_win32_hotkey("Ctrl+Alt+B", false).unwrap();
            let id = 7401;

            unsafe {
                assert_ne!(RegisterHotKey(std::ptr::null_mut(), id, mods_a, vk_a), 0);
                // Atomic unregister before re-registering same ID with new combo
                assert_ne!(UnregisterHotKey(std::ptr::null_mut(), id), 0);
                assert_ne!(RegisterHotKey(std::ptr::null_mut(), id, mods_b, vk_b), 0);

                // Old combo A must be completely free (no ghost hotkey retained by Windows)
                let probe_a = RegisterHotKey(std::ptr::null_mut(), 7402, mods_a, vk_a);
                if probe_a != 0 {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), 7402);
                }
                assert_ne!(probe_a, 0, "Old combo A must be released after explicit unregister");

                // New combo B must be actively held
                let probe_b = RegisterHotKey(std::ptr::null_mut(), 7403, mods_b, vk_b);
                let err_b = GetLastError();
                if probe_b != 0 {
                    let _ = UnregisterHotKey(std::ptr::null_mut(), 7403);
                }
                assert_eq!(probe_b, 0);
                assert_eq!(err_b, ERROR_HOTKEY_ALREADY_REGISTERED);

                assert_ne!(UnregisterHotKey(std::ptr::null_mut(), id), 0);
            }
        }

        #[test]
        fn win32_enum_windows_and_foreground_avoidance_rules_work_on_real_desktop() {
            let apps = list_running_window_apps_impl();
            // Every listed candidate must be clean, non-shell, and sorted case-insensitively
            for app in &apps {
                assert!(!app.process_name.trim().is_empty());
                assert!(!app.window_title.trim().is_empty());
                assert!(!app.process_name.eq_ignore_ascii_case("explorer.exe"));
            }

            // If a non-self, non-shell foreground window exists right now, verify blocklist & exempt rules live
            let fg_proc = unsafe {
                let hwnd = GetForegroundWindow();
                if hwnd.is_null() || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                    None
                } else {
                    let mut pid = 0u32;
                    let _ = GetWindowThreadProcessId(hwnd, &mut pid);
                    let cls = query_window_class(hwnd);
                    if pid == 0 || pid == std::process::id() || is_desktop_shell_class(&cls) {
                        None
                    } else {
                        query_process_basename(pid)
                    }
                }
            };

            if let Some(proc_name) = fg_proc {
                // 1. Explicit windowed game blocklist must trigger immediate avoidance
                let mut cfg_block = ShortcutsConfig {
                    auto_lock_fullscreen_game: false,
                    auto_lock_apps: vec![proc_name.clone()],
                    ..Default::default()
                };
                cfg_block.sanitize();
                let locked = evaluate_foreground_lock(&cfg_block);
                assert!(
                    locked.is_some(),
                    "Foreground app {proc_name} in auto_lock_apps must immediately trigger avoidance"
                );
                assert_eq!(locked.unwrap().1.to_ascii_lowercase(), proc_name.to_ascii_lowercase());

                // 2. Live companion exempt allowlist must prevent fullscreen auto-lock
                let mut cfg_exempt = ShortcutsConfig {
                    auto_lock_fullscreen_game: true,
                    auto_lock_apps: Vec::new(),
                    auto_lock_exempt_apps: vec![proc_name.clone()],
                    ..Default::default()
                };
                cfg_exempt.sanitize();
                assert_eq!(
                    evaluate_foreground_lock(&cfg_exempt),
                    None,
                    "Foreground app {proc_name} in auto_lock_exempt_apps must never be auto-locked"
                );
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_impl {
    use super::*;

    pub fn list_running_window_apps_impl() -> Vec<RunningAppCandidate> {
        Vec::new()
    }

    pub struct GlobalHotkeyManager {
        state: Mutex<HotkeyControlState>,
    }

    impl GlobalHotkeyManager {
        pub fn start(initial_cfg: ShortcutsConfig, _deps: HotkeyRuntimeDeps) -> Arc<Self> {
            Arc::new(Self {
                state: Mutex::new(HotkeyControlState::new(initial_cfg, false)),
            })
        }

        pub fn status(&self) -> GlobalHotkeyStatusSnapshot {
            self.state.lock().status.clone()
        }

        pub fn apply_config(&self, cfg: ShortcutsConfig) {
            let mut g = self.state.lock();
            g.status.global_enabled = cfg.global_enabled;
            g.config = cfg;
        }

        pub fn set_suspended(&self, suspended: bool) {
            let mut g = self.state.lock();
            g.suspended = suspended;
            g.status.suspended = suspended;
        }

        pub fn set_manual_lock(&self, locked: bool) -> GlobalHotkeyStatusSnapshot {
            let mut g = self.state.lock();
            g.manual_locked = locked;
            g.status.manual_locked = locked;
            g.status.effective_locked = locked;
            g.status.clone()
        }

        pub fn toggle_lock(&self) -> GlobalHotkeyStatusSnapshot {
            let next = !self.state.lock().manual_locked;
            self.set_manual_lock(next)
        }

        pub fn shutdown(&self) {}
    }
}

pub use win_impl::{list_running_window_apps_impl as list_running_window_apps, GlobalHotkeyManager};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win32_hotkey_parser_handles_modifiers_oem_keys_repeat_and_rejects_f12_or_bare_keys() {
        const MOD_ALT: u32 = 0x0001;
        const MOD_CONTROL: u32 = 0x0002;
        const MOD_SHIFT: u32 = 0x0004;
        const MOD_NOREPEAT: u32 = 0x4000;

        // Discrete toggle adds MOD_NOREPEAT
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+P", false),
            Some((MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, b'P' as u32))
        );
        // Repeatable volume step omits MOD_NOREPEAT
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+ArrowUp", true),
            Some((MOD_CONTROL | MOD_ALT, 0x26))
        );
        // Lock key Ctrl+Alt+F10 succeeds cleanly
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+F10", false),
            Some((MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 0x79))
        );
        // OEM punctuation maps consistently
        assert_eq!(
            parse_win32_hotkey("Ctrl+Alt+[", false),
            Some((MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, 0xDB))
        );
        assert_eq!(
            parse_win32_hotkey("Alt+Shift+T", false),
            Some((MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, b'T' as u32))
        );
        // Media key & bare F9 allowed without modifier
        assert_eq!(
            parse_win32_hotkey("F9", false),
            Some((MOD_NOREPEAT, 0x78))
        );
        assert_eq!(
            parse_win32_hotkey("MediaPlayPause", false),
            Some((MOD_NOREPEAT, 0xB3))
        );

        // Windows debugger-reserved F12 (bare or modified) MUST be rejected
        assert_eq!(parse_win32_hotkey("F12", false), None);
        assert_eq!(parse_win32_hotkey("Ctrl+Alt+F12", false), None);
        // Bare typing keys / Shift+letter MUST be rejected
        assert_eq!(parse_win32_hotkey("Space", false), None);
        assert_eq!(parse_win32_hotkey("M", false), None);
        assert_eq!(parse_win32_hotkey("Shift+M", false), None);
    }
}
