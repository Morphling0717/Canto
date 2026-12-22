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
    toggle_desktop_danmaku_click_through_state, toggle_desktop_danmaku_window,
    toggle_desktop_lyrics_click_through_state, toggle_desktop_lyrics_window,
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
    pub is_elevated: bool,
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
/// On Windows, OEM punctuation keys resolve against the active keyboard layout (`VkKeyScanExW`)
/// with safe US-ANSI physical fallback so JIS / QWERTZ / AZERTY layouts never collide with digits.
#[cfg(test)]
pub fn parse_win32_hotkey(raw: &str, repeatable: bool) -> Option<(u32, u32)> {
    #[cfg(target_os = "windows")]
    let hkl = win_impl::active_keyboard_layout();
    #[cfg(not(target_os = "windows"))]
    let hkl = 0usize;
    parse_win32_hotkey_for_layout(raw, repeatable, hkl)
}

pub fn parse_win32_hotkey_for_layout(
    raw: &str,
    repeatable: bool,
    hkl: usize,
) -> Option<(u32, u32)> {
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

    let vk = canonical_key_to_vk(main_key?, hkl)?;
    if !repeatable {
        mods |= MOD_NOREPEAT;
    }
    Some((mods, vk))
}

fn canonical_key_to_vk(key: &str, hkl: usize) -> Option<u32> {
    if key.len() == 1 {
        let b = key.as_bytes()[0];
        if b.is_ascii_uppercase() || b.is_ascii_digit() {
            return Some(b as u32);
        }
        let us_fallback = match b {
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
        #[cfg(target_os = "windows")]
        if let Some(fallback) = us_fallback {
            if let Some(layout_vk) = win_impl::resolve_oem_vk_via_vkkeyscan(b as char, hkl) {
                return Some(layout_vk);
            }
            return Some(fallback);
        }
        #[cfg(not(target_os = "windows"))]
        let _ = hkl;
        return us_fallback;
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
    pub desktop_danmaku_click_through: Arc<AtomicBool>,
    pub desktop_danmaku_lock: Arc<Mutex<()>>,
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
                is_elevated: {
                    #[cfg(target_os = "windows")]
                    {
                        firefly_spout::is_process_elevated()
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        false
                    }
                },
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
    let dm_ct = Arc::clone(&deps.desktop_danmaku_click_through);
    let dm_lock = Arc::clone(&deps.desktop_danmaku_lock);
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
                    spout.set_effective_lyric_plane(sp_plane);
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
                let h = app.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = toggle_desktop_lyrics_click_through_state(&h, &ct, &lyrics_lock);
                })
                .await;
            }
            "toggle_desktop_danmaku" => {
                let h = app.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = toggle_desktop_danmaku_window(&h, &dm_ct, &dm_lock);
                })
                .await;
            }
            "toggle_desktop_danmaku_lock" => {
                let h = app.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = toggle_desktop_danmaku_click_through_state(&h, &dm_ct, &dm_lock);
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
                // Atomically mutate authoritative config under the write lock (never clobbering
                // concurrent volume/rules edits with a stale `snap.config`).
                let _ = eng.mutate_config(|cfg| {
                    cfg.spout.master_enabled = !cfg.spout.master_enabled;
                });
            }
            "toggle_global_video" => {
                let current = eng.config().global_video_enabled;
                let _ = eng.set_global_video_enabled(!current).await;
            }
            "effect_next_mode" | "effect_prev_mode" => {
                let eng_mods = Arc::clone(&eng);
                let mod_modes = tokio::task::spawn_blocking(move || {
                    eng_mods.list_enabled_effect_mod_modes()
                })
                .await
                .unwrap_or_default();
                let mut modes: Vec<String> = BUILTIN_EFFECT_MODES
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect();
                for mode in mod_modes {
                    if !modes.iter().any(|existing| existing == &mode) {
                        modes.push(mode);
                    }
                }
                let is_next = action == "effect_next_mode";
                let _ = eng.mutate_config(move |cfg| {
                    let cur = cfg.overlay.effect.mode.as_str();
                    if cur.starts_with("mod:")
                        && cur.split(':').count() == 3
                        && !modes.iter().any(|existing| existing == cur)
                    {
                        modes.push(cur.to_string());
                    }
                    if !modes.is_empty() {
                        let idx = modes.iter().position(|m| m == cur).unwrap_or(0);
                        let next_idx = if is_next {
                            (idx + 1) % modes.len()
                        } else {
                            (idx + modes.len() - 1) % modes.len()
                        };
                        cfg.overlay.effect.mode = modes[next_idx].clone();
                    }
                });
            }
            "toggle_diange_enabled" => {
                let _ = eng.mutate_config(|cfg| {
                    cfg.diange.enabled = !cfg.diange.enabled;
                });
            }
            "cycle_auto_play_mode" => {
                let next = match eng.config().diange.effective_auto_play_mode() {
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
    const WM_INPUTLANGCHANGE: u32 = 0x0051;
    const WM_POWERBROADCAST: u32 = 0x0218;
    const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
    const PBT_APMRESUMESUSPEND: usize = 0x0007;
    const PBT_APMRESUMEAUTOMATIC: usize = 0x0012;
    const WTS_CONSOLE_CONNECT: usize = 0x0001;
    const WTS_REMOTE_CONNECT: usize = 0x0003;
    const WTS_SESSION_UNLOCK: usize = 0x0008;
    const NOTIFY_FOR_THIS_SESSION: u32 = 0;
    const WS_POPUP: u32 = 0x8000_0000;
    const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
    const WM_APP_RECONCILE: u32 = 0x8001;
    const WM_APP_FOREGROUND_CHANGED: u32 = 0x8002;
    const WM_APP_SHUTDOWN: u32 = 0x8003;
    const HOTKEY_SINK_CLASS: &str = "CantoGlobalHotkeySink";
    const TIMER_ID_FG_FALLBACK: usize = 1;
    const TIMER_FALLBACK_MS: u32 = 1500;
    const ERROR_HOTKEY_ALREADY_REGISTERED: u32 = 1409;
    const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
    const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;
    const WINEVENT_SKIPOWNPROCESS: u32 = 0x0002;
    const MONITOR_DEFAULTTONEAREST: u32 = 0x0000_0002;
    const DWMWA_EXTENDED_FRAME_BOUNDS: u32 = 9;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const GWL_STYLE: i32 = -16;
    const WS_CAPTION: u32 = 0x00C0_0000;
    const QUNS_RUNNING_D3D_FULL_SCREEN: i32 = 3;
    const SYSTEM_PROCESS_ID_INFORMATION_CLASS: u32 = 88;
    const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004u32 as i32;
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;

    static HOOK_WORKER_TID: AtomicU32 = AtomicU32::new(0);

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct UNICODE_STRING {
        length: u16,
        maximum_length: u16,
        buffer: *mut u16,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct SYSTEM_PROCESS_ID_INFORMATION {
        process_id: usize,
        image_name: UNICODE_STRING,
    }

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct PROCESSENTRY32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    type NtQuerySystemInformationFn = unsafe extern "system" fn(
        system_information_class: u32,
        system_information: *mut c_void,
        system_information_length: u32,
        return_length: *mut u32,
    ) -> i32;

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

    type WndProc = unsafe extern "system" fn(
        hwnd: *mut c_void,
        msg: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize;

    #[repr(C)]
    #[allow(clippy::upper_case_acronyms)]
    struct WNDCLASSW {
        style: u32,
        lpfn_wnd_proc: Option<WndProc>,
        cb_cls_extra: i32,
        cb_wnd_extra: i32,
        h_instance: *mut c_void,
        h_icon: *mut c_void,
        h_cursor: *mut c_void,
        hbr_background: *mut c_void,
        lpsz_menu_name: *const u16,
        lpsz_class_name: *const u16,
    }

    type EnumWindowsProc = unsafe extern "system" fn(hwnd: *mut c_void, l_param: isize) -> i32;

    #[link(name = "user32")]
    extern "system" {
        fn RegisterClassW(lp_wnd_class: *const WNDCLASSW) -> u16;
        fn CreateWindowExW(
            dw_ex_style: u32,
            lp_class_name: *const u16,
            lp_window_name: *const u16,
            dw_style: u32,
            x: i32,
            y: i32,
            n_width: i32,
            n_height: i32,
            h_wnd_parent: *mut c_void,
            h_menu: *mut c_void,
            h_instance: *mut c_void,
            lp_param: *mut c_void,
        ) -> *mut c_void;
        fn DestroyWindow(hwnd: *mut c_void) -> i32;
        fn DefWindowProcW(hwnd: *mut c_void, msg: u32, w_param: usize, l_param: isize) -> isize;
        fn GetKeyboardLayout(id_thread: u32) -> *mut c_void;
        fn VkKeyScanExW(ch: u16, dwhkl: *mut c_void) -> i16;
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
        fn IsZoomed(hwnd: *mut c_void) -> i32;
        fn GetWindowLongW(hwnd: *mut c_void, n_index: i32) -> i32;
        fn MonitorFromWindow(hwnd: *mut c_void, dw_flags: u32) -> *mut c_void;
        fn GetMonitorInfoW(h_monitor: *mut c_void, lpmi: *mut MONITORINFO) -> i32;
        fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: isize) -> i32;
        fn EnumChildWindows(
            hwnd_parent: *mut c_void,
            lp_enum_func: EnumWindowsProc,
            l_param: isize,
        ) -> i32;
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHQueryUserNotificationState(pquns: *mut i32) -> i32;
    }

    #[link(name = "wtsapi32")]
    extern "system" {
        fn WTSRegisterSessionNotification(hwnd: *mut c_void, dw_flags: u32) -> i32;
        fn WTSUnRegisterSessionNotification(hwnd: *mut c_void) -> i32;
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
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
        fn GetProcAddress(
            h_module: *mut c_void,
            lp_proc_name: *const std::ffi::c_char,
        ) -> *const c_void;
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
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut PROCESSENTRY32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut PROCESSENTRY32W) -> i32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    /// Read the active keyboard layout (`HKL`) from the foreground thread (falling back to the
    /// current thread's layout) so OEM punctuation keys map accurately on JIS / QWERTZ / AZERTY.
    pub(super) fn active_keyboard_layout() -> usize {
        unsafe {
            let fg = GetForegroundWindow();
            if !fg.is_null() {
                let mut pid = 0u32;
                let fg_tid = GetWindowThreadProcessId(fg, &mut pid);
                if fg_tid != 0 {
                    let hkl = GetKeyboardLayout(fg_tid);
                    if !hkl.is_null() {
                        return hkl as usize;
                    }
                }
            }
            GetKeyboardLayout(0) as usize
        }
    }

    /// Resolve an OEM punctuation character (`[`, `]`, `-`, `=`, `,`, `.`, `/`, `;`, `'`, `\`, `` ` ``)
    /// against `hkl` via `VkKeyScanExW`. Only accepts results landing on a genuine OEM virtual key
    /// (`0xBA..=0xE2`) without AltGr/Ctrl so non-US AltGr combinations (e.g. QWERTZ `[` = AltGr+8)
    /// never silently collide with `Ctrl+Alt+8`.
    pub(super) fn resolve_oem_vk_via_vkkeyscan(ch: char, hkl: usize) -> Option<u32> {
        let hkl_ptr = if hkl != 0 {
            hkl as *mut c_void
        } else {
            unsafe { GetKeyboardLayout(0) }
        };
        if hkl_ptr.is_null() {
            return None;
        }
        let scan = unsafe { VkKeyScanExW(ch as u16, hkl_ptr) };
        if scan == -1 {
            return None;
        }
        let vk = (scan & 0xFF) as u32;
        let shift_state = ((scan >> 8) & 0xFF) as u32;
        // Accept unshifted or Shift-only mappings on OEM keys (`VK_OEM_1..VK_OEM_102`).
        if shift_state <= 1 && (0xBA..=0xE2).contains(&vk) {
            Some(vk)
        } else {
            None
        }
    }

    unsafe extern "system" fn hotkey_sink_wnd_proc(
        hwnd: *mut c_void,
        msg: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize {
        let trigger_reconcile = match msg {
            WM_POWERBROADCAST => {
                w_param == PBT_APMRESUMEAUTOMATIC || w_param == PBT_APMRESUMESUSPEND
            }
            WM_WTSSESSION_CHANGE => {
                w_param == WTS_SESSION_UNLOCK
                    || w_param == WTS_CONSOLE_CONNECT
                    || w_param == WTS_REMOTE_CONNECT
            }
            WM_INPUTLANGCHANGE => true,
            _ => false,
        };
        if trigger_reconcile {
            let tid = HOOK_WORKER_TID.load(Ordering::Acquire);
            if tid != 0 {
                let _ = PostThreadMessageW(tid, WM_APP_RECONCILE, 0, 0);
            }
        }
        DefWindowProcW(hwnd, msg, w_param, l_param)
    }

    fn create_hotkey_message_window() -> *mut c_void {
        let class_wide: Vec<u16> = HOTKEY_SINK_CLASS
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let title_wide: Vec<u16> = "Canto Hotkey Events"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        unsafe {
            let h_instance = GetModuleHandleW(std::ptr::null());
            let wc = WNDCLASSW {
                style: 0,
                lpfn_wnd_proc: Some(hotkey_sink_wnd_proc),
                cb_cls_extra: 0,
                cb_wnd_extra: 0,
                h_instance,
                h_icon: std::ptr::null_mut(),
                h_cursor: std::ptr::null_mut(),
                hbr_background: std::ptr::null_mut(),
                lpsz_menu_name: std::ptr::null(),
                lpsz_class_name: class_wide.as_ptr(),
            };
            let _ = RegisterClassW(&wc);
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                class_wide.as_ptr(),
                title_wide.as_ptr(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                h_instance,
                std::ptr::null_mut(),
            );
            if !hwnd.is_null() {
                let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);
            }
            hwnd
        }
    }

    fn destroy_hotkey_message_window(hwnd: *mut c_void) {
        if hwnd.is_null() {
            return;
        }
        unsafe {
            let _ = WTSUnRegisterSessionNotification(hwnd);
            let _ = DestroyWindow(hwnd);
        }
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

    fn extract_basename(path: &str) -> Option<String> {
        path.rsplit(['\\', '/'])
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
    }

    /// Handle-less process image name lookup via `NtQuerySystemInformation(SystemProcessIdInformation = 88)`.
    /// Works even when anti-cheat (Vanguard / EAC / ACE / mhyprot) or elevated processes deny `OpenProcess`.
    fn query_process_basename_via_ntdll(pid: u32) -> Option<String> {
        static NT_QUERY_FN: std::sync::OnceLock<Option<NtQuerySystemInformationFn>> =
            std::sync::OnceLock::new();
        let func = (*NT_QUERY_FN.get_or_init(|| unsafe {
            let ntdll: Vec<u16> = "ntdll.dll\0".encode_utf16().collect();
            let module = GetModuleHandleW(ntdll.as_ptr());
            if module.is_null() {
                return None;
            }
            let proc = GetProcAddress(module, c"NtQuerySystemInformation".as_ptr());
            if proc.is_null() {
                return None;
            }
            Some(std::mem::transmute::<
                *const c_void,
                NtQuerySystemInformationFn,
            >(proc))
        }))?;

        unsafe {
            let mut buf = vec![0u16; 512];
            let mut info = SYSTEM_PROCESS_ID_INFORMATION {
                process_id: pid as usize,
                image_name: UNICODE_STRING {
                    length: 0,
                    maximum_length: (buf.len() * 2) as u16,
                    buffer: buf.as_mut_ptr(),
                },
            };
            let mut ret_len = 0u32;
            let mut status = func(
                SYSTEM_PROCESS_ID_INFORMATION_CLASS,
                (&mut info as *mut SYSTEM_PROCESS_ID_INFORMATION).cast::<c_void>(),
                std::mem::size_of::<SYSTEM_PROCESS_ID_INFORMATION>() as u32,
                &mut ret_len,
            );
            if status == STATUS_INFO_LENGTH_MISMATCH && info.image_name.maximum_length > 0 {
                let needed_u16 = (info.image_name.maximum_length as usize / 2) + 2;
                buf.resize(needed_u16.min(4096), 0);
                info.image_name.length = 0;
                info.image_name.maximum_length = (buf.len() * 2).min(u16::MAX as usize) as u16;
                info.image_name.buffer = buf.as_mut_ptr();
                status = func(
                    SYSTEM_PROCESS_ID_INFORMATION_CLASS,
                    (&mut info as *mut SYSTEM_PROCESS_ID_INFORMATION).cast::<c_void>(),
                    std::mem::size_of::<SYSTEM_PROCESS_ID_INFORMATION>() as u32,
                    &mut ret_len,
                );
            }
            if status < 0 || info.image_name.length == 0 {
                return None;
            }
            let char_len = (info.image_name.length as usize / 2).min(buf.len());
            let full = String::from_utf16_lossy(&buf[..char_len]);
            extract_basename(&full)
        }
    }

    /// Short-cached `CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS)` fallback for PID -> exe basename.
    fn query_process_basename_via_toolhelp(pid: u32) -> Option<String> {
        struct Cache {
            updated_at: std::time::Instant,
            map: HashMap<u32, String>,
        }
        static TOOLHELP_CACHE: std::sync::OnceLock<Mutex<Option<Cache>>> =
            std::sync::OnceLock::new();
        let cache = TOOLHELP_CACHE.get_or_init(|| Mutex::new(None));
        let now = std::time::Instant::now();

        {
            let guard = cache.lock();
            if let Some(ref c) = *guard {
                let age = now.saturating_duration_since(c.updated_at);
                if let Some(name) = c.map.get(&pid) {
                    if age < std::time::Duration::from_secs(2) {
                        return Some(name.clone());
                    }
                } else if age < std::time::Duration::from_millis(400) {
                    return None;
                }
            }
        }

        let mut fresh = HashMap::new();
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            let invalid = (-1isize) as *mut c_void;
            if snap.is_null() || snap == invalid {
                return None;
            }
            let mut entry = std::mem::zeroed::<PROCESSENTRY32W>();
            entry.dw_size = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    let nul = entry
                        .sz_exe_file
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.sz_exe_file.len());
                    if nul > 0 {
                        let name = String::from_utf16_lossy(&entry.sz_exe_file[..nul]);
                        if let Some(base) = extract_basename(&name) {
                            fresh.insert(entry.th32_process_id, base);
                        }
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }

        let found = fresh.get(&pid).cloned();
        *cache.lock() = Some(Cache {
            updated_at: now,
            map: fresh,
        });
        found
    }

    fn query_process_basename(pid: u32) -> Option<String> {
        if pid == 0 {
            return None;
        }
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !h.is_null() {
                let mut buf = vec![0u16; 512];
                let mut len = buf.len() as u32;
                let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len);
                let _ = CloseHandle(h);
                if ok != 0 && len > 0 {
                    let full = String::from_utf16_lossy(&buf[..len as usize]);
                    if let Some(base) = extract_basename(&full) {
                        return Some(base);
                    }
                }
            }
        }
        query_process_basename_via_ntdll(pid).or_else(|| query_process_basename_via_toolhelp(pid))
    }

    /// Unwrap UWP `ApplicationFrameWindow` (hosted by `ApplicationFrameHost.exe`) to its actual
    /// child window's PID so Microsoft Store / UWP games are properly identified.
    fn resolve_effective_window_pid(hwnd: *mut c_void, class_name: &str, host_pid: u32) -> u32 {
        if class_name != "ApplicationFrameWindow" {
            return host_pid;
        }
        struct ChildPidCtx {
            host_pid: u32,
            found_pid: u32,
        }
        unsafe extern "system" fn enum_child_cb(child: *mut c_void, l_param: isize) -> i32 {
            let ctx = &mut *(l_param as *mut ChildPidCtx);
            let mut cpid: u32 = 0;
            let _ = GetWindowThreadProcessId(child, &mut cpid);
            if cpid != 0 && cpid != ctx.host_pid {
                ctx.found_pid = cpid;
                return 0; // stop enumeration
            }
            1
        }
        let mut ctx = ChildPidCtx {
            host_pid,
            found_pid: 0,
        };
        unsafe {
            let _ = EnumChildWindows(hwnd, enum_child_cb, (&mut ctx as *mut ChildPidCtx) as isize);
        }
        if ctx.found_pid != 0 {
            ctx.found_pid
        } else {
            host_pid
        }
    }

    fn query_user_notification_state() -> Option<i32> {
        let mut state: i32 = 0;
        let hr = unsafe { SHQueryUserNotificationState(&mut state) };
        if hr == 0 {
            Some(state)
        } else {
            None
        }
    }

    fn should_trigger_fullscreen_avoidance(
        covers_full_monitor: bool,
        is_zoomed: bool,
        window_style: u32,
        is_d3d_fullscreen: bool,
    ) -> bool {
        if !covers_full_monitor {
            return false;
        }
        if is_d3d_fullscreen {
            return true;
        }
        let has_standard_caption = (window_style & WS_CAPTION) == WS_CAPTION;
        !(is_zoomed && has_standard_caption)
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
                | "TaskListThumbnailWnd"
        )
    }

    fn is_system_shell_process(proc_name: &str) -> bool {
        matches!(
            proc_name.to_ascii_lowercase().as_str(),
            "explorer.exe"
                | "applicationframehost.exe"
                | "shellexperiencehost.exe"
                | "startmenuexperiencehost.exe"
                | "searchhost.exe"
                | "searchapp.exe"
                | "lockapp.exe"
                | "textinputhost.exe"
                | "systemsettings.exe"
                | "screenclippinghost.exe"
                | "widgets.exe"
        )
    }

    fn evaluate_foreground_lock(cfg: &ShortcutsConfig) -> Option<(isize, String)> {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_null() || IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return None;
            }
            let mut host_pid: u32 = 0;
            let _ = GetWindowThreadProcessId(hwnd, &mut host_pid);
            if host_pid == 0 || host_pid == std::process::id() {
                return None;
            }
            let cls = query_window_class(hwnd);
            if is_desktop_shell_class(&cls) {
                return None;
            }

            let pid = resolve_effective_window_pid(hwnd, &cls, host_pid);
            if pid == 0 || pid == std::process::id() {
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

            // 2. Windows shell processes & live companion exempt allowlist (e.g. obs64.exe, Shoost.exe)
            if let Some(ref pname) = proc_name {
                if is_system_shell_process(pname)
                    || cfg
                        .auto_lock_exempt_apps
                        .iter()
                        .any(|item| item.eq_ignore_ascii_case(pname))
                {
                    return None;
                }
            }

            // 3. Accurate visible bounds vs physical monitor bounds, plus SHQueryUserNotificationState
            //    and WS_CAPTION + IsZoomed guard so maximized desktop apps on auto-hide taskbar or
            //    secondary monitors without a taskbar never false-lock.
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
            let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
            let is_zoomed = IsZoomed(hwnd) != 0;
            let is_d3d_fullscreen =
                query_user_notification_state() == Some(QUNS_RUNNING_D3D_FULL_SCREEN);

            if should_trigger_fullscreen_avoidance(
                covers_full_monitor,
                is_zoomed,
                style,
                is_d3d_fullscreen,
            ) {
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
            let mut host_pid: u32 = 0;
            let _ = GetWindowThreadProcessId(hwnd, &mut host_pid);
            if host_pid == 0 || host_pid == ctx.self_pid {
                return 1;
            }
            let cls = query_window_class(hwnd);
            if is_desktop_shell_class(&cls) {
                return 1;
            }
            let pid = resolve_effective_window_pid(hwnd, &cls, host_pid);
            if pid == 0 || pid == ctx.self_pid {
                return 1;
            }
            if let Some(pname) = query_process_basename(pid) {
                if is_system_shell_process(&pname) {
                    return 1;
                }
                let lower = pname.to_ascii_lowercase();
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
            // When unlocking while currently inside a lockable game/fullscreen window, evaluate
            // foreground BEFORE taking `state.lock()` so we can immediately record
            // `auto_lock_bypass_hwnd` and prevent the 1.5s fallback timer from re-locking.
            let unlock_fg = if !locked {
                let (was_manual, cfg) = {
                    let g = self.state.lock();
                    (g.manual_locked, g.config.clone())
                };
                if was_manual {
                    evaluate_foreground_lock(&cfg)
                } else {
                    None
                }
            } else {
                None
            };

            let target_gen = {
                let mut guard = self.state.lock();
                let changed = guard.manual_locked != locked
                    || (!locked && guard.auto_locked_app.is_some());
                if !changed {
                    return guard.status.clone();
                }
                let was_manual = guard.manual_locked;
                guard.manual_locked = locked;
                if !locked {
                    if was_manual {
                        if let Some((fg_hwnd, fg_label)) = unlock_fg {
                            guard.auto_locked_hwnd = Some(fg_hwnd);
                            guard.auto_locked_app = Some(fg_label);
                            guard.auto_lock_bypass_hwnd = Some(fg_hwnd);
                        } else if guard.auto_locked_hwnd.is_some() {
                            guard.auto_lock_bypass_hwnd = guard.auto_locked_hwnd;
                        }
                    } else if guard.auto_locked_hwnd.is_some() {
                        guard.auto_lock_bypass_hwnd = guard.auto_locked_hwnd;
                    }
                } else {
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
        // Hidden top-level message sink receiving `WM_POWERBROADCAST`, `WM_WTSSESSION_CHANGE`,
        // and `WM_INPUTLANGCHANGE` so hotkeys recover after sleep/unlock and adapt to layout switches.
        let sink_hwnd = create_hotkey_message_window();
        let mut last_hkl = active_keyboard_layout();

        let unregister_all = |ids: &mut HashSet<i32>, map: &mut HashMap<i32, String>| {
            for &id in ids.iter() {
                unsafe {
                    let _ = UnregisterHotKey(sink_hwnd, id);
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
            let current_hkl = active_keyboard_layout();
            // Track physical `(mods without MOD_NOREPEAT, vk)` already claimed by an earlier
            // Canto action in this reconcile pass so in-app duplicates never misreport as external OS conflicts.
            let mut claimed_combos: HashMap<(u32, u32), String> = HashMap::new();
            const MOD_NOREPEAT_BIT: u32 = 0x4000;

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
                let Some((mods, vk)) = parse_win32_hotkey_for_layout(&combo, repeatable, current_hkl)
                else {
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Invalid,
                        message: Some("组合键不受系统热键支持（不支持 F12 或裸按键）".into()),
                    });
                    continue;
                };

                let physical_key = (mods & !MOD_NOREPEAT_BIT, vk);
                if let Some(prev_action) = claimed_combos.get(&physical_key) {
                    conflict_count += 1;
                    entries.push(GlobalHotkeyEntryStatus {
                        action_id,
                        combo,
                        state: GlobalHotkeyItemState::Conflict,
                        message: Some(format!(
                            "与歌匣内另一动作（{prev_action}）重复绑定，请修改其中一个组合键"
                        )),
                    });
                    continue;
                }

                let id = next_id;
                next_id += 1;
                let ok = unsafe { RegisterHotKey(sink_hwnd, id, mods, vk) };
                if ok != 0 {
                    ids.insert(id);
                    map.insert(id, action_id.clone());
                    claimed_combos.insert(physical_key, action_id.clone());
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
                is_elevated: firefly_spout::is_process_elevated(),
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
                        last_hkl = active_keyboard_layout();
                        reconcile(
                            &mut registered_ids,
                            &mut id_to_action,
                            &mut fg_hook,
                            &mut fg_timer,
                            true,
                        );
                    }
                    WM_APP_FOREGROUND_CHANGED | WM_TIMER => {
                        let cur_hkl = active_keyboard_layout();
                        let hkl_changed = cur_hkl != 0 && cur_hkl != last_hkl;
                        if hkl_changed {
                            last_hkl = cur_hkl;
                        }
                        // Fast check OUTSIDE `state.lock()` so Win32 queries never block callers!
                        let (cfg, prev_app, prev_hwnd, want_check) = {
                            let g = state.lock();
                            (
                                g.config.clone(),
                                g.auto_locked_app.clone(),
                                g.auto_locked_hwnd,
                                g.config.global_enabled && !g.suspended && !g.manual_locked,
                            )
                        };
                        if hkl_changed && cfg.global_enabled {
                            reconcile(
                                &mut registered_ids,
                                &mut id_to_action,
                                &mut fg_hook,
                                &mut fg_timer,
                                want_check,
                            );
                        } else if want_check {
                            let next = evaluate_foreground_lock(&cfg);
                            let need_reconcile = match next {
                                Some((h, label)) => {
                                    prev_hwnd != Some(h) || prev_app.as_deref() != Some(&label)
                                }
                                None => prev_hwnd.is_some() || prev_app.is_some(),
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
                    }
                    WM_HOTKEY => {
                        let id = msg.w_param as i32;
                        if let Some(action_id) = id_to_action.get(&id).cloned() {
                            if action_id == TOGGLE_HOTKEY_LOCK_ACTION {
                                let unlock_fg = {
                                    let (is_manual, cfg) = {
                                        let g = state.lock();
                                        (g.manual_locked, g.config.clone())
                                    };
                                    if is_manual {
                                        evaluate_foreground_lock(&cfg)
                                    } else {
                                        None
                                    }
                                };
                                {
                                    let mut g = state.lock();
                                    let auto_active = g.auto_locked_app.is_some()
                                        && g.auto_lock_bypass_hwnd != g.auto_locked_hwnd;
                                    if g.manual_locked {
                                        g.manual_locked = false;
                                        if let Some((fg_hwnd, fg_label)) = unlock_fg {
                                            g.auto_locked_hwnd = Some(fg_hwnd);
                                            g.auto_locked_app = Some(fg_label);
                                            g.auto_lock_bypass_hwnd = Some(fg_hwnd);
                                        } else if g.auto_locked_hwnd.is_some() {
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
        destroy_hotkey_message_window(sink_hwnd);
    }

    #[cfg(test)]
    mod win_integration_tests {
        use super::*;

        /// Serializes tests that register shared OS-global Win32 hotkeys (`Ctrl+Alt+U` / `Ctrl+Alt+F10`)
        /// so parallel `cargo test` execution never collides on OS hotkey slots.
        static WIN32_HOTKEY_TEST_LOCK: Mutex<()> = Mutex::new(());

        /// RAII cleanup guard ensuring test-registered Win32 hotkeys are ALWAYS unregistered
        /// even if an assertion panics mid-test.
        struct ScopedWin32Hotkeys {
            ids: Vec<i32>,
        }

        impl ScopedWin32Hotkeys {
            fn new() -> Self {
                Self { ids: Vec::new() }
            }

            fn register(&mut self, id: i32, mods: u32, vk: u32) -> bool {
                let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), id, mods, vk) };
                if ok != 0 {
                    self.ids.push(id);
                    true
                } else {
                    false
                }
            }

            fn unregister(&mut self, id: i32) -> bool {
                if let Some(pos) = self.ids.iter().position(|&x| x == id) {
                    self.ids.swap_remove(pos);
                }
                unsafe { UnregisterHotKey(std::ptr::null_mut(), id) != 0 }
            }
        }

        impl Drop for ScopedWin32Hotkeys {
            fn drop(&mut self) {
                for id in self.ids.drain(..) {
                    unsafe {
                        let _ = UnregisterHotKey(std::ptr::null_mut(), id);
                    }
                }
            }
        }

        #[test]
        fn win32_live_global_pack_registers_all_14_combos_and_releases_on_lock() {
            let _guard = WIN32_HOTKEY_TEST_LOCK.lock();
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
                ("toggle_desktop_lyrics", "Ctrl+Alt+K", false),
                ("toggle_desktop_lyrics_lock", "Ctrl+Alt+Shift+K", false),
                ("toggle_diange_enabled", "Ctrl+Alt+Q", false),
                ("toggle_main_window", "Ctrl+Alt+H", false),
                (TOGGLE_HOTKEY_LOCK_ACTION, "Ctrl+Alt+F10", false),
            ];

            // 1. Every single one of the 14 default pack combos must parse cleanly with zero
            //    internal duplicates (independent of unrelated third-party desktop apps).
            let mut seen_physical = HashSet::new();
            let mut parsed_pack: Vec<(&str, &str, u32, u32)> = Vec::with_capacity(live_pack.len());
            for (action_id, combo, repeatable) in live_pack {
                let (mods, vk) = parse_win32_hotkey(combo, repeatable)
                    .unwrap_or_else(|| panic!("failed to parse {action_id} => {combo}"));
                let phys = (mods & !0x4000, vk);
                assert!(
                    seen_physical.insert(phys),
                    "Duplicate physical hotkey in default live pack: {action_id} => {combo}"
                );
                parsed_pack.push((action_id, combo, mods, vk));
            }
            assert_eq!(parsed_pack.len(), 14);

            // 2. Live Win32 registration + lock-release test with RAII cleanup guard.
            let mut scoped = ScopedWin32Hotkeys::new();
            let mut registered: Vec<(i32, &str, u32, u32)> = Vec::new();
            let base_id = 7100;
            for (idx, (action_id, _combo, mods, vk)) in parsed_pack.iter().enumerate() {
                let id = base_id + idx as i32;
                if scoped.register(id, *mods, *vk) {
                    registered.push((id, *action_id, *mods, *vk));
                }
            }

            // Require at least the lock key + primary control combos to register on any desktop;
            // on CI / clean Windows desktops without third-party global hijackers all 14 register.
            assert!(
                registered.len() >= 12,
                "Expected >= 12/14 live global pack hotkeys to register cleanly on Windows, got {}/14",
                registered.len()
            );
            let sample_regular = registered
                .iter()
                .find(|(_, act, _, _)| *act != TOGGLE_HOTKEY_LOCK_ACTION)
                .copied()
                .expect("at least one regular live pack hotkey must register");
            let lock_entry = registered
                .iter()
                .find(|(_, act, _, _)| *act == TOGGLE_HOTKEY_LOCK_ACTION)
                .copied()
                .expect("unlock key Ctrl+Alt+F10 must register cleanly");

            // Confirm OS holds `sample_regular` (duplicate on new ID MUST fail with 1409)
            let dup_ok = scoped.register(7299, sample_regular.2, sample_regular.3);
            let dup_err = unsafe { GetLastError() };
            assert!(!dup_ok, "Duplicate RegisterHotKey should fail while held");
            assert_eq!(dup_err, ERROR_HOTKEY_ALREADY_REGISTERED);

            // Simulate Manual Lock: unregister all regular hotkeys, keep ONLY Ctrl+Alt+F10
            for (id, action_id, _, _) in &registered {
                if *action_id != TOGGLE_HOTKEY_LOCK_ACTION {
                    assert!(scoped.unregister(*id));
                }
            }

            // Regular hotkey MUST now be genuinely released back to Windows/games!
            assert!(
                scoped.register(7298, sample_regular.2, sample_regular.3),
                "Regular hotkey must be genuinely unregistered during lock so games receive it"
            );
            assert!(scoped.unregister(7298));

            // Lock/Unlock key Ctrl+Alt+F10 MUST STILL be held!
            let lock_dup = scoped.register(7297, lock_entry.2, lock_entry.3);
            let lock_err = unsafe { GetLastError() };
            assert!(
                !lock_dup,
                "Unlock key Ctrl+Alt+F10 must remain registered while locked"
            );
            assert_eq!(lock_err, ERROR_HOTKEY_ALREADY_REGISTERED);

            // Explicit cleanup (Drop also guards against panics)
            assert!(scoped.unregister(lock_entry.0));
        }

        #[test]
        fn win32_rebind_same_id_leaves_zero_ghost_hotkeys_after_explicit_unregister() {
            let _guard = WIN32_HOTKEY_TEST_LOCK.lock();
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

        #[test]
        fn ntdll_and_toolhelp_resolve_current_process_basename_without_openprocess() {
            let pid = std::process::id();
            let expected = std::env::current_exe()
                .ok()
                .and_then(|p| p.file_name().map(|s| s.to_string_lossy().to_string()))
                .expect("current_exe should have a filename");

            let via_ntdll = query_process_basename_via_ntdll(pid)
                .expect("NtQuerySystemInformation(SystemProcessIdInformation) must resolve own PID");
            assert!(
                via_ntdll.eq_ignore_ascii_case(&expected),
                "ntdll returned `{via_ntdll}`, expected `{expected}`"
            );

            let via_toolhelp = query_process_basename_via_toolhelp(pid)
                .expect("CreateToolhelp32Snapshot must resolve own PID");
            assert!(
                via_toolhelp.eq_ignore_ascii_case(&expected),
                "toolhelp returned `{via_toolhelp}`, expected `{expected}`"
            );
        }

        #[test]
        fn fullscreen_avoidance_ignores_maximized_caption_window_but_locks_borderless_and_d3d_games()
        {
            const WS_POPUP: u32 = 0x8000_0000;
            // Normal maximized Chrome/OBS/VSCode on auto-hide taskbar or secondary monitor:
            // covers full monitor, zoomed, has WS_CAPTION, NOT D3D fullscreen -> MUST NOT lock!
            assert!(!should_trigger_fullscreen_avoidance(
                true,
                true,
                WS_CAPTION,
                false
            ));
            // Borderless fullscreen game (WS_POPUP, no WS_CAPTION) -> MUST lock!
            assert!(should_trigger_fullscreen_avoidance(
                true,
                false,
                WS_POPUP,
                false
            ));
            assert!(should_trigger_fullscreen_avoidance(
                true,
                true,
                WS_POPUP,
                false
            ));
            // Exclusive D3D fullscreen game (even if engine kept WS_CAPTION) -> MUST lock!
            assert!(should_trigger_fullscreen_avoidance(
                true,
                true,
                WS_CAPTION,
                true
            ));
            // Windowed non-covering app -> never triggers fullscreen rule
            assert!(!should_trigger_fullscreen_avoidance(
                false,
                false,
                WS_POPUP,
                true
            ));
        }

        #[test]
        fn hidden_message_window_lifecycle_and_vkkeyscan_oem_mapping_work_cleanly() {
            let _guard = WIN32_HOTKEY_TEST_LOCK.lock();
            // 1. Verify hidden message window registers WTS notifications, accepts RegisterHotKey,
            //    and destroys cleanly without leaking handles.
            let hwnd = create_hotkey_message_window();
            assert!(!hwnd.is_null(), "hidden hotkey sink window must create cleanly");
            let (mods, vk) = parse_win32_hotkey("Ctrl+Alt+F10", false).unwrap();
            unsafe {
                assert_ne!(RegisterHotKey(hwnd, 7601, mods, vk), 0);
                assert_ne!(UnregisterHotKey(hwnd, 7601), 0);
            }
            destroy_hotkey_message_window(hwnd);

            // 2. Verify active HKL lookup + VkKeyScanExW resolution always yields a valid OEM VK
            //    (never colliding with digits `0-9` or letters `A-Z`) for all 11 OEM symbols.
            let hkl = active_keyboard_layout();
            assert_ne!(hkl, 0, "active_keyboard_layout should return a non-null HKL");
            for sym in ["[", "]", "-", "=", ",", ".", "/", ";", "'", "\\", "`"] {
                let combo = format!("Ctrl+Alt+{sym}");
                let (_, mapped_vk) = parse_win32_hotkey_for_layout(&combo, false, hkl)
                    .unwrap_or_else(|| panic!("OEM hotkey {combo} must resolve cleanly"));
                assert!(
                    (0xBA..=0xE2).contains(&mapped_vk),
                    "OEM hotkey {combo} resolved to non-OEM VK 0x{mapped_vk:02X}"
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
