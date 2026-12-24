//! High-level multi-channel Spout2 orchestrator (`SpoutManager`).
//!
//! Lazily initializes the shared DX11 `SharedGpuPipeline` and offscreen `WebViewCaptureHost`
//! ONLY when `master_enabled && any_channel_enabled`, keeping idle VRAM/GPU cost strictly zero.
//!
//! Extreme-performance multi-channel engine:
//! - `SpoutHudAtlas` Shelf Bin-Packer (max `4096x4096`, 4px safety gutter): merges up to 4
//!   lightweight `overlay.html` HUD channels (`stage_composite` HUD, `board`, `lyrics`, `spectrum`)
//!   into ONE offscreen Chromium WebView2 + ONE WinRT WGC capture session while still publishing
//!   independent full-res, independent-FPS, independent-FX Spout2 senders.
//! - Zero-WebView2 persistent-handle standby for `Canto - Video`: registers immediately with a
//!   crisp transparent DX11 shared texture (0 WebView2, 0 WGC, 0% GPU) during audio singing,
//!   pre-warms on the exact same `shareHandle` when a Bilibili video is active/queued, and shares
//!   its decoded GPU texture with `Canto - Stage` (eliminating duplicate hardware `<video>` decodes).
//! - Cross-channel GPU `Effect` & `SplitBgFg` (`effect_bg` + `effect_fg`) underlay reuse for
//!   `Canto - Stage` (eliminating the 3rd WebGL/PixiJS engine for all 14 orthogonal Folia modes,
//!   while faithfully preserving `_stage_effect_underlay` for the 4 special self-scene modes).
//! - Direct-to-shared-RTV `PureGpuLightWorker` (zero intermediate `output_tex`) and lock-free
//!   diagnostic sender probing (`list_active_senders` never blocks the live D3D11 render mutex).

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Result;
use firefly_audiocap::SpectrumHub;

use crate::types::{
    ExternalSpoutSenderInfo, GpuAdapterInfo, SpoutChannelStatus, SpoutRuntimeConfig,
    SpoutStatusSnapshot,
};

/// Maximum single `SpoutHudAtlas` width/height (safe within DirectComposition SwapChain limits).
pub const MAX_HUD_ATLAS_DIM: u32 = 4096;
/// Transparent safety gutter (px, even-aligned) inserted between packed atlas tiles.
pub const HUD_ATLAS_GUTTER: u32 = 4;

/// A candidate HUD widget rect input to the deterministic shelf bin-packer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtlasPackInput {
    pub id: String,
    pub width: u32,
    pub height: u32,
}

/// Placed tile rectangle inside one packed atlas bin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtlasPlacedTile {
    pub id: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// One packed atlas bin (`width <= max_dim`, `height <= max_dim` unless a single tile exceeds `max_dim`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtlasBin {
    pub width: u32,
    pub height: u32,
    pub tiles: Vec<AtlasPlacedTile>,
}

/// Deterministic Shelf Bin-Packer with `gutter` px separation and `max_dim` cap.
/// Sorts tiles by `(height DESC, width DESC, id ASC)` so identical configs always yield
/// identical coordinates without triggering unnecessary WebView2 resizes.
pub fn pack_hud_atlas_bins(
    mut inputs: Vec<AtlasPackInput>,
    max_dim: u32,
    gutter: u32,
) -> Vec<AtlasBin> {
    if inputs.is_empty() {
        return Vec::new();
    }
    let gutter = (gutter + 1) & !1;
    inputs.sort_by(|a, b| {
        b.height
            .cmp(&a.height)
            .then_with(|| b.width.cmp(&a.width))
            .then_with(|| a.id.cmp(&b.id))
    });

    struct OpenShelf {
        y: u32,
        height: u32,
        cursor_x: u32,
    }

    struct OpenBin {
        used_w: u32,
        used_h: u32,
        shelves: Vec<OpenShelf>,
        tiles: Vec<AtlasPlacedTile>,
    }

    let mut bins: Vec<OpenBin> = Vec::new();

    for item in inputs {
        let tw = (item.width.max(2) + 1) & !1;
        let th = (item.height.max(2) + 1) & !1;

        // Oversized tile (> max_dim in either axis) gets its own dedicated single-tile bin
        if tw > max_dim || th > max_dim {
            bins.push(OpenBin {
                used_w: tw,
                used_h: th,
                shelves: vec![OpenShelf {
                    y: 0,
                    height: th,
                    cursor_x: tw,
                }],
                tiles: vec![AtlasPlacedTile {
                    id: item.id,
                    x: 0,
                    y: 0,
                    width: item.width,
                    height: item.height,
                }],
            });
            continue;
        }

        let mut placed = false;
        'bin_loop: for bin in &mut bins {
            // 1. Try existing shelf with enough height & remaining horizontal space
            for shelf in &mut bin.shelves {
                let next_x = if shelf.cursor_x == 0 {
                    0
                } else {
                    shelf.cursor_x + gutter
                };
                if th <= shelf.height && next_x + tw <= max_dim {
                    bin.tiles.push(AtlasPlacedTile {
                        id: item.id.clone(),
                        x: next_x,
                        y: shelf.y,
                        width: item.width,
                        height: item.height,
                    });
                    shelf.cursor_x = next_x + tw;
                    bin.used_w = bin.used_w.max(shelf.cursor_x);
                    placed = true;
                    break 'bin_loop;
                }
            }
            // 2. Try opening a new shelf below existing shelves in this bin
            let next_y = if bin.used_h == 0 {
                0
            } else {
                bin.used_h + gutter
            };
            if next_y + th <= max_dim {
                bin.tiles.push(AtlasPlacedTile {
                    id: item.id.clone(),
                    x: 0,
                    y: next_y,
                    width: item.width,
                    height: item.height,
                });
                bin.shelves.push(OpenShelf {
                    y: next_y,
                    height: th,
                    cursor_x: tw,
                });
                bin.used_w = bin.used_w.max(tw);
                bin.used_h = next_y + th;
                placed = true;
                break 'bin_loop;
            }
        }

        if !placed {
            bins.push(OpenBin {
                used_w: tw,
                used_h: th,
                shelves: vec![OpenShelf {
                    y: 0,
                    height: th,
                    cursor_x: tw,
                }],
                tiles: vec![AtlasPlacedTile {
                    id: item.id,
                    x: 0,
                    y: 0,
                    width: item.width,
                    height: item.height,
                }],
            });
        }
    }

    bins.into_iter()
        .map(|b| AtlasBin {
            width: ((b.used_w.max(256) + 1) & !1),
            height: ((b.used_h.max(256) + 1) & !1),
            tiles: b.tiles,
        })
        .collect()
}

/// True for the 4 Folia modes whose `SplitBgFg` split intentionally diverges from `Full`
/// (`machi` swaps 3D street text for 2D `classic` lyrics on FG; `metaphor` / `nebbia` render
/// self-contained scenes on BG; `still` adds an animated backdrop in SplitBgFg).
/// For all other 14 dual-layer modes, `SrcOver(effect_bg, effect_fg)` is mathematically identical
/// to `Full` so `Canto - Stage` can reuse them directly without spawning a 3rd WebGL engine!
pub fn is_split_bg_fg_special_mode(mode: &str) -> bool {
    matches!(
        mode.trim().to_ascii_lowercase().as_str(),
        "machi" | "metaphor" | "nebbia" | "still"
    )
}

/// True for Folia modes (or external mods) that do NOT have a meaningful split `layer=fg`
/// foreground texture for VTuber `FgOnly` 2-layer sandwich mode.
/// Note: `machi` swaps 3D street lyrics for crisp 2D `classic` foreground lyrics on `layer=fg`,
/// so `machi` IS supported in `FgOnly`; `metaphor`, `nebbia`, `still`, and unverified `mod:*`
/// gracefully skip `effect_fg` so `Canto - Stage` remains cleanly transparent above the avatar.
pub fn is_fg_only_unsupported_mode(mode: &str) -> bool {
    let lower = mode.trim().to_ascii_lowercase();
    matches!(lower.as_str(), "metaphor" | "nebbia" | "still") || lower.starts_with("mod:")
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::{HashMap, HashSet, VecDeque};
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use parking_lot::{Condvar, Mutex, RwLock};
    use serde::Serialize;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Threading::{
        CreateEventW, CreateWaitableTimerExW, SetEvent, SetWaitableTimer, WaitForMultipleObjects,
        CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, INFINITE,
    };

    use crate::gpu_fx::{
        enumerate_gpu_adapters, probe_active_spout_senders, StageLightRenderParams,
    };
    use crate::protocol::{
        is_process_elevated, read_registry_framecount_enabled, GpuFenceWaitResult, SpoutSender,
        SPOUT_BATCH_MUTEX_WAIT_MS, SPOUT_MUTEX_WAIT_MS,
    };
    use crate::types::{
        compute_aspect_fit_dst_rect, sanitize_dimensions, sanitize_sender_name, CalibrationParams,
        CompositeEffectLayerMode, CompositeLyricAutoPlaneRule, CompositePlane, FrameCountPolicy,
        PostFxParams, SpoutChannelRuntimeConfig, SpoutEffectLayerMode, SpoutStageLightStyle,
    };
    use crate::webview_capture::{
        is_wgc_supported, CaptureHostPlan, DeviceLostCallback, DeviceRecoveryReason,
        OffscreenHostMode, OutputSlotSpec, SharedGpuPipeline, StageLightOverlaySpec,
        StandbySenderSpec, SurfacePlanSpec, SurfaceTelemetry, UnderlayLayerSpec,
        WebViewCaptureHost,
    };

    const VIDEO_STANDBY_COOLDOWN_SECS: u64 = 15;
    const LAYOUT_EDIT_BOOST_MS: u64 = 3_000;
    const TELEMETRY_REFRESH_INTERVAL_MS: u64 = 500;
    const DEFAULT_RECOVERY_BACKOFF_MS: [u64; 3] = [1_000, 2_000, 5_000];

    #[derive(Debug, Clone)]
    pub(crate) struct StageLightParams {
        pub sender_name: String,
        pub width: u32,
        pub height: u32,
        pub target_fps: u32,
        pub idle_low_power: bool,
        pub test_pattern: bool,
        pub style: SpoutStageLightStyle,
        pub fx: PostFxParams,
    }

    struct StageLightTelemetry {
        sender_name: String,
        width: u32,
        height: u32,
        fps: f32,
        frames_published: u64,
        last_error: Option<String>,
    }

    #[derive(Serialize)]
    struct JsAtlasTileSpec<'a> {
        id: &'a str,
        widget: &'a str,
        x: u32,
        y: u32,
        w: u32,
        h: u32,
        source: &'a str,
        plane: &'a str,
        hud_only: bool,
        no_video: bool,
        demo: bool,
    }

    fn percent_encode_query_value(s: &str) -> String {
        let mut out = String::with_capacity(s.len() * 2);
        for &b in s.as_bytes() {
            if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
                out.push(b as char);
            } else {
                out.push('%');
                const HEX: &[u8; 16] = b"0123456789ABCDEF";
                out.push(HEX[(b >> 4) as usize] as char);
                out.push(HEX[(b & 0x0F) as usize] as char);
            }
        }
        out
    }

    fn aspect_matches_and_sharp(src_w: u32, src_h: u32, dst_w: u32, dst_h: u32) -> bool {
        if src_w < dst_w || src_h < dst_h {
            return false;
        }
        let lhs = (src_w as u64) * (dst_h as u64);
        let rhs = (dst_w as u64) * (src_h as u64);
        lhs.abs_diff(rhs) * 100 <= rhs.max(1)
    }

    /// Convert an OKLCH perceptual color (`L`, `C`, `h` radians) into sRGB `[0..1; 3]`.
    fn oklch_to_srgb(l: f32, c: f32, h_rad: f32) -> [f32; 3] {
        let a = c * h_rad.cos();
        let b = c * h_rad.sin();
        let l_ = l + 0.396_337_78 * a + 0.215_803_76 * b;
        let m_ = l - 0.105_561_35 * a - 0.063_854_17 * b;
        let s_ = l - 0.089_484_18 * a - 1.291_485_5 * b;
        let l3 = l_ * l_ * l_;
        let m3 = m_ * m_ * m_;
        let s3 = s_ * s_ * s_;
        let lin_r = 4.076_741_7 * l3 - 3.307_711_6 * m3 + 0.230_969_94 * s3;
        let lin_g = -1.268_438 * l3 + 2.609_757_4 * m3 - 0.341_319_4 * s3;
        let lin_b = -0.004_196_086_3 * l3 - 0.703_418_6 * m3 + 1.707_614_7 * s3;
        let enc = |v: f32| -> f32 {
            let x = v.clamp(0.0, 1.0);
            if x <= 0.003_130_8 {
                12.92 * x
            } else {
                1.055 * x.powf(1.0 / 2.4) - 0.055
            }
        };
        [enc(lin_r), enc(lin_g), enc(lin_b)]
    }

    /// Generate a perceptually harmonized 3-color OKLab concert lighting palette from a track seed.
    pub fn palette_from_track_seed(seed: &str) -> [[f32; 3]; 3] {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        for &b in seed.as_bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(0x0100_0000_01b3);
        }
        let base_deg = (h % 360) as f32;
        let shift1 = 38.0 + ((h >> 12) % 42) as f32;
        let shift2 = 155.0 + ((h >> 24) % 55) as f32;
        let rad = |deg: f32| deg.to_radians();
        [
            oklch_to_srgb(0.76, 0.16, rad(base_deg)),
            oklch_to_srgb(0.73, 0.17, rad(base_deg + shift1)),
            oklch_to_srgb(0.70, 0.15, rad(base_deg + shift2)),
        ]
    }

    /// RAII wrapper around a Win32 `HANDLE` for cross-thread wake signaling (`SetEvent`).
    struct SharedWin32Event(HANDLE);
    unsafe impl Send for SharedWin32Event {}
    unsafe impl Sync for SharedWin32Event {}

    impl SharedWin32Event {
        fn new() -> Option<Self> {
            unsafe { CreateEventW(None, false, false, None).ok().map(Self) }
        }

        fn signal(&self) {
            unsafe {
                let _ = SetEvent(self.0);
            }
        }
    }

    impl Drop for SharedWin32Event {
        fn drop(&mut self) {
            if !self.0.is_invalid() && !self.0.0.is_null() {
                unsafe {
                    let _ = CloseHandle(self.0);
                }
            }
        }
    }

    /// High-resolution sub-millisecond frame pacer backed by `CreateWaitableTimerExW`
    /// (`CREATE_WAITABLE_TIMER_HIGH_RESOLUTION`) + a wake event, eliminating Windows's 15.6ms
    /// `thread::sleep` jitter (~32 FPS cap) while waking instantaneously on param updates or stop.
    struct HighResFramePacer {
        timer: Option<HANDLE>,
        wake_event: Option<Arc<SharedWin32Event>>,
    }

    impl HighResFramePacer {
        fn new(wake_event: Option<Arc<SharedWin32Event>>) -> Self {
            const TIMER_ALL_ACCESS: u32 = 0x001F_0003;
            let timer = unsafe {
                CreateWaitableTimerExW(
                    None,
                    None,
                    CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                    TIMER_ALL_ACCESS,
                )
                .or_else(|_| CreateWaitableTimerExW(None, None, 0, TIMER_ALL_ACCESS))
                .ok()
            };
            Self { timer, wake_event }
        }

        fn wait(&self, dur: Duration) {
            if dur.is_zero() {
                return;
            }
            if let Some(timer) = self.timer {
                // Relative negative due time in 100-nanosecond intervals
                let ticks_100ns = -((dur.as_nanos() / 100).max(1) as i64);
                let set_ok =
                    unsafe { SetWaitableTimer(timer, &ticks_100ns, 0, None, None, false).is_ok() };
                if set_ok {
                    if let Some(ref ev) = self.wake_event {
                        let handles = [timer, ev.0];
                        unsafe {
                            let _ = WaitForMultipleObjects(&handles, false, INFINITE);
                        }
                    } else {
                        let handles = [timer];
                        unsafe {
                            let _ = WaitForMultipleObjects(&handles, false, INFINITE);
                        }
                    }
                    return;
                }
            }
            std::thread::sleep(dur);
        }
    }

    impl Drop for HighResFramePacer {
        fn drop(&mut self) {
            if let Some(h) = self.timer.take() {
                if !h.is_invalid() && !h.0.is_null() {
                    unsafe {
                        let _ = CloseHandle(h);
                    }
                }
            }
        }
    }

    /// Dedicated zero-WebView2 pure-GPU Spout2 publisher for `Canto - Stage Light`.
    /// Renders directly into `SpoutSender::shared_rtv` (zero `output_tex`, zero `CopyResource`,
    /// zero per-frame `CreateRTV`, `< 0.1%` CPU, `< 2ms` latency) with high-resolution
    /// `CreateWaitableTimerExW` pacing, idle 2fps throttling, and exact `shareHandle` handoff.
    struct PureGpuLightWorker {
        stop: Arc<AtomicBool>,
        wake_event: Option<Arc<SharedWin32Event>>,
        params: Arc<RwLock<StageLightParams>>,
        telemetry: Arc<Mutex<StageLightTelemetry>>,
        handle: Option<std::thread::JoinHandle<Option<SpoutSender>>>,
    }

    impl PureGpuLightWorker {
        fn start(
            shared_gpu: Arc<SharedGpuPipeline>,
            spectrum: Arc<SpectrumHub>,
            external_spectrum: Option<Arc<SpectrumHub>>,
            cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
            initial: StageLightParams,
            initial_sender: Option<SpoutSender>,
        ) -> Self {
            let stop = Arc::new(AtomicBool::new(false));
            let wake_event = SharedWin32Event::new().map(Arc::new);
            let params = Arc::new(RwLock::new(initial.clone()));
            let initial_name = initial_sender
                .as_ref()
                .map(|s| s.name().to_string())
                .unwrap_or_else(|| initial.sender_name.clone());
            let telemetry = Arc::new(Mutex::new(StageLightTelemetry {
                sender_name: initial_name,
                width: initial.width,
                height: initial.height,
                fps: 0.0,
                frames_published: 0,
                last_error: None,
            }));

            let t_stop = Arc::clone(&stop);
            let t_wake = wake_event.clone();
            let t_params = Arc::clone(&params);
            let t_tel = Arc::clone(&telemetry);

            let handle = std::thread::Builder::new()
                .name("canto-spout-stage-light".into())
                .spawn(move || -> Option<SpoutSender> {
                    let pacer = HighResFramePacer::new(t_wake);
                    let prim_sub = spectrum.subscribe();
                    let ext_sub = external_spectrum.map(|e| e.subscribe());
                    let start_time = Instant::now();
                    let mut cur_name = initial_sender
                        .as_ref()
                        .map(|s| s.name().to_string())
                        .unwrap_or_default();
                    let mut cur_size = initial_sender
                        .as_ref()
                        .map(|s| s.dimensions())
                        .unwrap_or((0, 0));
                    let mut sender_opt: Option<SpoutSender> = initial_sender;
                    let mut fps_start = Instant::now();
                    let mut fps_frames = 0u32;
                    let mut smooth_palette = *cover_palette.read();

                    while !t_stop.load(Ordering::Acquire) && shared_gpu.is_current_generation() {
                        let p = t_params.read().clone();
                        let (w, h) = sanitize_dimensions(p.width, p.height);
                        let eff_fps = if p.idle_low_power && !p.test_pattern {
                            2
                        } else {
                            p.target_fps.clamp(15, 120)
                        };
                        let frame_budget = Duration::from_secs_f64(1.0 / (eff_fps as f64));
                        let tick_start = Instant::now();

                        // Smoothly cross-fade OKLab cover palette on song switch (no hard lighting flash!)
                        let target_pal = *cover_palette.read();
                        for c in 0..3 {
                            for ch in 0..3 {
                                smooth_palette[c][ch] +=
                                    (target_pal[c][ch] - smooth_palette[c][ch]) * 0.06;
                            }
                        }

                        // Read lock-free 5-band FFT + beat pulses (external loopback prioritized if active)
                        let spec_frame = ext_sub
                            .as_ref()
                            .map(|s| s.latest())
                            .filter(|f| f.active)
                            .unwrap_or_else(|| prim_sub.latest());

                        let (bass, mid, vocal, treble, rms, beat_pulse, downbeat_pulse) =
                            if spec_frame.active {
                                (
                                    spec_frame.bass as f32 / 255.0,
                                    spec_frame.mid as f32 / 255.0,
                                    spec_frame.vocal as f32 / 255.0,
                                    spec_frame.treble as f32 / 255.0,
                                    spec_frame.rms as f32 / 255.0,
                                    spec_frame.beat_pulse as f32 / 255.0,
                                    spec_frame.downbeat_pulse as f32 / 255.0,
                                )
                            } else {
                                let t = start_time.elapsed().as_secs_f32();
                                let breathe = 0.14 + 0.08 * (t * 0.9).sin();
                                (breathe, 0.12, breathe * 0.9, 0.10, 0.14, 0.05, 0.04)
                            };

                        {
                            if t_stop.load(Ordering::Acquire)
                                || !shared_gpu.is_current_generation()
                            {
                                break;
                            }
                            let need_recreate = sender_opt.is_none() || cur_name != p.sender_name;
                            if need_recreate {
                                sender_opt = None;
                                let create_res = {
                                    let _gpu_guard = shared_gpu.lock.lock();
                                    SpoutSender::create(
                                        shared_gpu.gpu.device().clone(),
                                        shared_gpu.gpu.context().clone(),
                                        &p.sender_name,
                                        w,
                                        h,
                                        FrameCountPolicy::FromRegistry,
                                    )
                                };
                                match create_res {
                                    Ok(snd) => {
                                        cur_name = p.sender_name.clone();
                                        cur_size = (w, h);
                                        let mut tel = t_tel.lock();
                                        tel.sender_name = snd.name().to_string();
                                        tel.last_error = None;
                                        sender_opt = Some(snd);
                                    }
                                    Err(err) => {
                                        t_tel.lock().last_error = Some(err.to_string());
                                        if shared_gpu.gpu.is_device_lost() {
                                            shared_gpu.report_device_lost(
                                                DeviceRecoveryReason::D3d11DeviceRemoved,
                                            );
                                            break;
                                        }
                                    }
                                }
                            } else if cur_size != (w, h) {
                                if let Some(snd) = sender_opt.as_mut() {
                                    if snd.try_lock_mutex_timeout(SPOUT_MUTEX_WAIT_MS) {
                                        let resize_res = {
                                            let _gpu_guard = shared_gpu.lock.lock();
                                            snd.resize_prelocked(w, h)
                                        };
                                        match resize_res {
                                            Ok(commit) => {
                                                if commit.finish_status()
                                                    == GpuFenceWaitResult::DeviceLost
                                                {
                                                    shared_gpu.report_device_lost(
                                                        DeviceRecoveryReason::D3d11FenceDeviceLost,
                                                    );
                                                    break;
                                                }
                                                cur_size = (w, h);
                                            }
                                            Err(err) => {
                                                t_tel.lock().last_error = Some(err.to_string());
                                                if shared_gpu.gpu.is_device_lost() {
                                                    shared_gpu.report_device_lost(
                                                        DeviceRecoveryReason::D3d11DeviceRemoved,
                                                    );
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            if let Some(snd) = sender_opt.as_mut() {
                                // Acquire cross-process `SpoutAccessMutex` OUTSIDE `shared_gpu.lock`
                                // (8ms timeout so a stalled receiver never stalls sibling channels!).
                                if snd.try_lock_mutex_timeout(SPOUT_BATCH_MUTEX_WAIT_MS) {
                                    let elapsed_secs = start_time.elapsed().as_secs_f32();
                                    let begin_res = {
                                        let _gpu_guard = shared_gpu.lock.lock();
                                        snd.begin_render_into_shared_prelocked(|_, rtv| {
                                            if p.test_pattern {
                                                shared_gpu.fx.render_calibration_to_rtv(
                                                    shared_gpu.gpu.context(),
                                                    rtv,
                                                    w,
                                                    h,
                                                    CalibrationParams {
                                                        alpha_mode: p.fx.alpha_mode,
                                                        flip_y: p.fx.flip_y,
                                                        gamma: p.fx.gamma,
                                                        time_secs: elapsed_secs,
                                                    },
                                                )
                                            } else {
                                                shared_gpu.fx.render_stage_light_to_rtv(
                                                    shared_gpu.gpu.context(),
                                                    rtv,
                                                    w,
                                                    h,
                                                    StageLightRenderParams {
                                                        style: p.style,
                                                        time_secs: elapsed_secs,
                                                        palette: smooth_palette,
                                                        bass,
                                                        mid,
                                                        vocal,
                                                        treble,
                                                        rms,
                                                        beat_pulse,
                                                        downbeat_pulse,
                                                        fx: p.fx,
                                                    },
                                                )
                                            }
                                        })
                                    }; // <--- `shared_gpu.lock` RELEASED BEFORE GPU EVENT WAIT!
                                    match begin_res {
                                        Ok(commit) => match commit.finish_status() {
                                            GpuFenceWaitResult::Completed => {
                                                fps_frames += 1;
                                                let mut tel = t_tel.lock();
                                                tel.width = w;
                                                tel.height = h;
                                                tel.frames_published += 1;
                                                tel.last_error = None;
                                                let el = fps_start.elapsed().as_secs_f32();
                                                if el >= 0.5 {
                                                    tel.fps = (fps_frames as f32) / el;
                                                    fps_frames = 0;
                                                    fps_start = Instant::now();
                                                }
                                            }
                                            GpuFenceWaitResult::DeviceLost => {
                                                shared_gpu.report_device_lost(
                                                    DeviceRecoveryReason::D3d11FenceDeviceLost,
                                                );
                                                break;
                                            }
                                            GpuFenceWaitResult::TimedOut => {}
                                        },
                                        Err(err) => {
                                            t_tel.lock().last_error = Some(err.to_string());
                                            if shared_gpu.gpu.is_device_lost() {
                                                shared_gpu.report_device_lost(
                                                    DeviceRecoveryReason::D3d11DeviceRemoved,
                                                );
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        if let Some(rem) = frame_budget.checked_sub(tick_start.elapsed()) {
                            pacer.wait(rem);
                        }
                    }
                    sender_opt
                })
                .ok();

            Self {
                stop,
                wake_event,
                params,
                telemetry,
                handle,
            }
        }

        fn update(&self, next: StageLightParams) {
            let wake = {
                let mut cur = self.params.write();
                let changed_rate =
                    cur.idle_low_power != next.idle_low_power || cur.target_fps != next.target_fps;
                *cur = next;
                changed_rate
            };
            if wake {
                if let Some(ref ev) = self.wake_event {
                    ev.signal();
                }
            }
        }

        /// Stop the worker cleanly and return its live `SpoutSender` for cross-mode `shareHandle`
        /// handoff into `WebViewCaptureHost` (zero receiver disconnect!).
        fn stop_and_take_sender(mut self) -> Option<SpoutSender> {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(ref ev) = self.wake_event {
                ev.signal();
            }
            self.handle.take().and_then(|h| h.join().ok().flatten())
        }

        fn telemetry(&self) -> StageLightTelemetry {
            let t = self.telemetry.lock();
            StageLightTelemetry {
                sender_name: t.sender_name.clone(),
                width: t.width,
                height: t.height,
                fps: t.fps,
                frames_published: t.frames_published,
                last_error: t.last_error.clone(),
            }
        }
    }

    impl Drop for PureGpuLightWorker {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            if let Some(ref ev) = self.wake_event {
                ev.signal();
            }
            if let Some(h) = self.handle.take() {
                let _ = h.join();
            }
        }
    }

    struct HudCandidate {
        channel_id: String,
        widget: &'static str,
        plane: &'static str,
        sender_name: String,
        width: u32,
        height: u32,
        target_fps: u32,
        route: String,
        hud_only: bool,
        no_video: bool,
        demo_when_idle: bool,
        test_pattern: bool,
        idle_low_power: bool,
        post_fx: PostFxParams,
        underlay_channels: Vec<UnderlayLayerSpec>,
        stage_light_overlay: Option<StageLightOverlaySpec>,
    }

    pub(crate) struct PlannedSpoutHost {
        pub host_plan: CaptureHostPlan,
        pub light_workers: HashMap<String, StageLightParams>,
        pub reused_effect_for_stage: bool,
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn plan_spout_host(
        cfg: &SpoutRuntimeConfig,
        port: u16,
        playing: bool,
        layout_boost_active: bool,
        video_live_now: bool,
        effect_mode: &str,
        effect_transparent: bool,
        effective_lyric_plane_override: Option<CompositePlane>,
    ) -> PlannedSpoutHost {
        let mut surfaces: Vec<SurfacePlanSpec> = Vec::new();
        let mut standby: Vec<StandbySenderSpec> = Vec::new();
        let mut hud_candidates: Vec<HudCandidate> = Vec::new();
        let mut light_workers: HashMap<String, StageLightParams> = HashMap::new();
        let mut reused_effect_for_stage = false;

        let idle_for = |ch: &SpoutChannelRuntimeConfig| -> bool {
            !playing && !ch.demo_when_idle && !ch.test_pattern
        };
        let idle_for_stage = |ch: &SpoutChannelRuntimeConfig| -> bool {
            !playing && !layout_boost_active && !ch.demo_when_idle && !ch.test_pattern
        };
        let eff_fps_of = |ch: &SpoutChannelRuntimeConfig, idle: bool| -> u32 {
            if idle && !ch.test_pattern {
                2
            } else {
                ch.target_fps.clamp(15, 120)
            }
        };
        let route_of = |ch: &SpoutChannelRuntimeConfig| -> &'static str {
            match ch.source_route.as_str() {
                "internal" => "internal",
                "wesing" => "wesing",
                _ => "auto",
            }
        };

        // 1. Standalone Effect channel (`Full` or `SplitBgFg`)
        let mut standalone_effect_idx: Option<usize> = None;
        let mut standalone_effect_bg_idx: Option<usize> = None;
        let mut standalone_effect_fg_idx: Option<usize> = None;
        if cfg.effect.enabled {
            let (w, h) = sanitize_dimensions(cfg.effect.width, cfg.effect.height);
            let route = route_of(&cfg.effect);
            let demo_q = if cfg.effect.demo_when_idle {
                "&demo=1"
            } else {
                ""
            };
            let idle = idle_for(&cfg.effect);
            let init_fps = eff_fps_of(&cfg.effect, idle);
            let target_fps = cfg.effect.target_fps.clamp(15, 120);

            match cfg.effect_layer_mode {
                SpoutEffectLayerMode::Full => {
                    let base_url = format!(
                        "http://127.0.0.1:{port}/effect.html?spout=1&source={route}{demo_q}"
                    );
                    let initial_url = format!("{base_url}&fps={init_fps}");
                    standalone_effect_idx = Some(surfaces.len());
                    surfaces.push(SurfacePlanSpec {
                        surface_id: "effect".into(),
                        base_url,
                        initial_url,
                        atlas_json: None,
                        width: w,
                        height: h,
                        muted: true,
                        host_mode: OffscreenHostMode::OffscreenCoords,
                        outputs: vec![OutputSlotSpec {
                            channel_id: "effect".into(),
                            sender_name: sanitize_sender_name(
                                &cfg.effect.sender_name,
                                "Canto - Effect",
                            ),
                            crop_x: 0,
                            crop_y: 0,
                            width: w,
                            height: h,
                            target_fps,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle,
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            publish_spout: true,
                            underlay_channels: Vec::new(),
                            stage_light_overlay: None,
                        }],
                    });
                }
                SpoutEffectLayerMode::SplitBgFg => {
                    let base_name =
                        sanitize_sender_name(&cfg.effect.sender_name, "Canto - Effect");
                    let bg_name =
                        sanitize_sender_name(&format!("{base_name} BG"), "Canto - Effect BG");
                    let fg_name =
                        sanitize_sender_name(&format!("{base_name} FG"), "Canto - Effect FG");

                    let bg_base = format!(
                        "http://127.0.0.1:{port}/effect.html?spout=1&layer=bg&source={route}{demo_q}"
                    );
                    standalone_effect_bg_idx = Some(surfaces.len());
                    surfaces.push(SurfacePlanSpec {
                        surface_id: "effect_bg".into(),
                        initial_url: format!("{bg_base}&fps={init_fps}"),
                        base_url: bg_base,
                        atlas_json: None,
                        width: w,
                        height: h,
                        muted: true,
                        host_mode: OffscreenHostMode::OffscreenCoords,
                        outputs: vec![OutputSlotSpec {
                            channel_id: "effect_bg".into(),
                            sender_name: bg_name,
                            crop_x: 0,
                            crop_y: 0,
                            width: w,
                            height: h,
                            target_fps,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle,
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            publish_spout: true,
                            underlay_channels: Vec::new(),
                            stage_light_overlay: None,
                        }],
                    });

                    let fg_base = format!(
                        "http://127.0.0.1:{port}/effect.html?spout=1&layer=fg&source={route}{demo_q}"
                    );
                    standalone_effect_fg_idx = Some(surfaces.len());
                    surfaces.push(SurfacePlanSpec {
                        surface_id: "effect_fg".into(),
                        initial_url: format!("{fg_base}&fps={init_fps}"),
                        base_url: fg_base,
                        atlas_json: None,
                        width: w,
                        height: h,
                        muted: true,
                        host_mode: OffscreenHostMode::OffscreenCoords,
                        outputs: vec![OutputSlotSpec {
                            channel_id: "effect_fg".into(),
                            sender_name: fg_name,
                            crop_x: 0,
                            crop_y: 0,
                            width: w,
                            height: h,
                            target_fps,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle,
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            publish_spout: true,
                            underlay_channels: Vec::new(),
                            stage_light_overlay: None,
                        }],
                    });
                }
            }
        }

        // 2. Standalone BV Video Stage (persistent-handle standby when no video is active/queued)
        let mut video_is_live_surface = false;
        let (vid_w, vid_h) = sanitize_dimensions(cfg.video.width, cfg.video.height);
        if cfg.video.enabled {
            let video_name = sanitize_sender_name(&cfg.video.sender_name, "Canto - Video");
            if video_live_now {
                video_is_live_surface = true;
                let idle = idle_for(&cfg.video);
                let init_fps = eff_fps_of(&cfg.video, idle);
                let base_url =
                    format!("http://127.0.0.1:{port}/overlay.html?widget=video&spout=1&muted=1");
                surfaces.push(SurfacePlanSpec {
                    surface_id: "video".into(),
                    initial_url: format!("{base_url}&fps={init_fps}"),
                    base_url,
                    atlas_json: None,
                    width: vid_w,
                    height: vid_h,
                    muted: true,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    outputs: vec![OutputSlotSpec {
                        channel_id: "video".into(),
                        sender_name: video_name,
                        crop_x: 0,
                        crop_y: 0,
                        width: vid_w,
                        height: vid_h,
                        target_fps: cfg.video.target_fps.clamp(15, 120),
                        test_pattern: cfg.video.test_pattern,
                        idle_low_power: idle,
                        post_fx: cfg.video.fx,
                        framecount_policy: FrameCountPolicy::FromRegistry,
                        publish_spout: true,
                        underlay_channels: Vec::new(),
                        stage_light_overlay: None,
                    }],
                });
            } else {
                standby.push(StandbySenderSpec {
                    channel_id: "video".into(),
                    sender_name: video_name,
                    width: vid_w,
                    height: vid_h,
                    test_pattern: cfg.video.test_pattern,
                    post_fx: cfg.video.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                });
            }
        }

        // 3. Stage Composite (`Canto - Stage` single-layer OR `Canto - Stage BG` + `Canto - Stage` VTuber 2-layer)
        if cfg.stage_composite.enabled {
            let (w, h) = sanitize_dimensions(cfg.stage_composite.width, cfg.stage_composite.height);
            let route = route_of(&cfg.stage_composite);
            let demo_q = if cfg.stage_composite.demo_when_idle {
                "&demo=1"
            } else {
                ""
            };
            let idle = idle_for_stage(&cfg.stage_composite);
            let target_fps = cfg.stage_composite.target_fps.clamp(15, 120);
            let init_fps = eff_fps_of(&cfg.stage_composite, idle);
            let active_layout = cfg.composite_options.active_layout_for_size(w, h);
            let front_name =
                sanitize_sender_name(&cfg.stage_composite.sender_name, "Canto - Stage");
            let back_name =
                sanitize_sender_name(&format!("{front_name} BG"), "Canto - Stage BG");
            let want_eff_bg = cfg.composite_options.effective_include_effect_bg();
            let want_eff_ly = cfg.composite_options.effective_include_effect_lyrics();
            let hud_only = want_eff_ly && !cfg.composite_options.allow_lyrics_with_effect;
            let show_lw_lyrics = cfg.composite_options.include_lyrics && !hud_only;
            let unsplittable = is_fg_only_unsupported_mode(effect_mode);

            let (ew, eh) = sanitize_dimensions(cfg.effect.width, cfg.effect.height);
            let common_effect_match = cfg.effect.enabled
                && aspect_matches_and_sharp(ew, eh, w, h)
                && route_of(&cfg.effect) == route
                && cfg.effect.demo_when_idle == cfg.stage_composite.demo_when_idle;
            // Direct multi-slot publishing on standalone Effect requires EXACT resolution match so
            // `UvCropRect::from_pixels` never crops a higher-res Effect (e.g. 1440p -> 1080p)!
            let exact_effect_size = common_effect_match && ew == w && eh == h;

            let make_internal_effect_surface =
                |surface_id: &str, layer_q: &str, slot: OutputSlotSpec| -> SurfacePlanSpec {
                    let base_url = format!(
                        "http://127.0.0.1:{port}/effect.html?spout=1{layer_q}&source={route}{demo_q}"
                    );
                    SurfacePlanSpec {
                        surface_id: surface_id.into(),
                        initial_url: format!("{base_url}&fps={init_fps}"),
                        base_url,
                        atlas_json: None,
                        width: w,
                        height: h,
                        muted: true,
                        host_mode: OffscreenHostMode::OffscreenCoords,
                        outputs: vec![slot],
                    }
                };
            let make_underlay_only_slot = |channel_id: &str| -> OutputSlotSpec {
                OutputSlotSpec {
                    channel_id: channel_id.into(),
                    sender_name: String::new(),
                    crop_x: 0,
                    crop_y: 0,
                    width: w,
                    height: h,
                    target_fps,
                    test_pattern: false,
                    idle_low_power: idle,
                    post_fx: PostFxParams::default(),
                    framecount_policy: FrameCountPolicy::ForceDisabled,
                    publish_spout: false,
                    underlay_channels: Vec::new(),
                    stage_light_overlay: None,
                }
            };
            let make_stage_publish_slot = |channel_id: &str,
                                           sender_name: String,
                                           underlays: Vec<UnderlayLayerSpec>,
                                           sl: Option<StageLightOverlaySpec>|
             -> OutputSlotSpec {
                OutputSlotSpec {
                    channel_id: channel_id.into(),
                    sender_name,
                    crop_x: 0,
                    crop_y: 0,
                    width: w,
                    height: h,
                    target_fps,
                    test_pattern: cfg.stage_composite.test_pattern,
                    idle_low_power: idle,
                    post_fx: cfg.stage_composite.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    publish_spout: true,
                    underlay_channels: underlays,
                    stage_light_overlay: sl,
                }
            };

            match cfg.composite_options.effect_layer_mode {
                CompositeEffectLayerMode::Full => {
                    let mut underlays: Vec<UnderlayLayerSpec> = Vec::new();
                    let mut sl_insert_after = 0usize;

                    if want_eff_bg && want_eff_ly {
                        let can_reuse_full = common_effect_match
                            && cfg.effect_layer_mode == SpoutEffectLayerMode::Full;
                        let can_reuse_split = common_effect_match
                            && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                            && !is_split_bg_fg_special_mode(effect_mode)
                            && !effect_transparent;
                        if can_reuse_full {
                            reused_effect_for_stage = true;
                            underlays.push(UnderlayLayerSpec::full("effect"));
                            sl_insert_after = 1;
                        } else if can_reuse_split {
                            reused_effect_for_stage = true;
                            underlays.push(UnderlayLayerSpec::full("effect_bg"));
                            underlays.push(UnderlayLayerSpec::full("effect_fg"));
                            sl_insert_after = 1;
                        } else {
                            surfaces.push(make_internal_effect_surface(
                                "_stage_effect_underlay",
                                "",
                                make_underlay_only_slot("_stage_effect_underlay"),
                            ));
                            underlays.push(UnderlayLayerSpec::full("_stage_effect_underlay"));
                            sl_insert_after = 1;
                        }
                    } else if want_eff_bg {
                        if common_effect_match
                            && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                        {
                            reused_effect_for_stage = true;
                            underlays.push(UnderlayLayerSpec::full("effect_bg"));
                        } else {
                            surfaces.push(make_internal_effect_surface(
                                "_stage_effect_bg",
                                "&layer=bg",
                                make_underlay_only_slot("_stage_effect_bg"),
                            ));
                            underlays.push(UnderlayLayerSpec::full("_stage_effect_bg"));
                        }
                        sl_insert_after = 1;
                    } else if want_eff_ly {
                        if !unsplittable {
                            if common_effect_match
                                && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                            {
                                reused_effect_for_stage = true;
                                underlays.push(UnderlayLayerSpec::full("effect_fg"));
                            } else {
                                surfaces.push(make_internal_effect_surface(
                                    "_stage_effect_fg",
                                    "&layer=fg",
                                    make_underlay_only_slot("_stage_effect_fg"),
                                ));
                                underlays.push(UnderlayLayerSpec::full("_stage_effect_fg"));
                            }
                            sl_insert_after = 0;
                        } else {
                            surfaces.push(make_internal_effect_surface(
                                "_stage_effect_underlay",
                                "",
                                make_underlay_only_slot("_stage_effect_underlay"),
                            ));
                            underlays.push(UnderlayLayerSpec::full("_stage_effect_underlay"));
                            sl_insert_after = 1;
                        }
                    }

                    let stage_light_overlay = cfg.composite_options.include_stage_light.then_some(
                        StageLightOverlaySpec {
                            style: cfg.stage_light_style,
                            insert_after_underlay_count: sl_insert_after,
                            on_top_of_self: false,
                            opacity: 1.0,
                        },
                    );

                    let max_underlays = if stage_light_overlay.is_some() { 3 } else { 4 };
                    let reuse_standalone_video = cfg.composite_options.include_video
                        && video_is_live_surface
                        && underlays.len() < max_underlays;
                    if reuse_standalone_video {
                        let vid_dst = compute_aspect_fit_dst_rect(
                            w,
                            h,
                            vid_w,
                            vid_h,
                            &active_layout.video,
                            active_layout.video_fullscreen,
                            cfg.composite_options.clamp_to_safe_bounds,
                        );
                        underlays.push(UnderlayLayerSpec {
                            channel_id: "video".to_string(),
                            dst_rect: vid_dst,
                            opacity: active_layout.video.opacity.clamp(0.0, 1.0),
                        });
                    }

                    hud_candidates.push(HudCandidate {
                        channel_id: "stage_composite".into(),
                        widget: "composite",
                        plane: "all",
                        sender_name: front_name,
                        width: w,
                        height: h,
                        target_fps,
                        route: route.to_string(),
                        hud_only,
                        no_video: reuse_standalone_video,
                        demo_when_idle: cfg.stage_composite.demo_when_idle,
                        test_pattern: cfg.stage_composite.test_pattern,
                        idle_low_power: idle,
                        post_fx: cfg.stage_composite.fx,
                        underlay_channels: underlays,
                        stage_light_overlay,
                    });
                }
                CompositeEffectLayerMode::FgOnly => {
                    let pa = &cfg.composite_options.plane_assignments;
                    let use_auto_override = cfg.composite_options.lyric_auto_plane_rule
                        != CompositeLyricAutoPlaneRule::Manual;
                    let eff_ly_plane = if want_eff_ly && use_auto_override {
                        effective_lyric_plane_override.unwrap_or(pa.effect_lyrics)
                    } else {
                        pa.effect_lyrics
                    };
                    let lw_ly_plane = if !want_eff_ly && use_auto_override {
                        effective_lyric_plane_override.unwrap_or(pa.lyrics)
                    } else {
                        pa.lyrics
                    };

                    // Track which internal effect surfaces we create so `_stage_effect_bg` always
                    // precedes `_stage_effect_fg`, and both precede HUD surfaces for 0ms Frame-0 compositing.
                    let mut bg_surface_slot: Option<SurfacePlanSpec> = None;
                    let mut fg_surface_slot: Option<SurfacePlanSpec> = None;
                    let mut full_surface_slot: Option<SurfacePlanSpec> = None;

                    let can_reuse_split_underlay = common_effect_match
                        && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg;
                    let can_reuse_full_underlay =
                        common_effect_match && cfg.effect_layer_mode == SpoutEffectLayerMode::Full;

                    for plane in [CompositePlane::Back, CompositePlane::Front] {
                        let (channel_id, sender_name, plane_str) = match plane {
                            CompositePlane::Back => {
                                ("stage_composite_bg", back_name.clone(), "back")
                            }
                            CompositePlane::Front => {
                                ("stage_composite", front_name.clone(), "front")
                            }
                        };

                        let (has_eff_full, has_eff_bg, has_eff_ly) =
                            if unsplittable && (want_eff_bg || want_eff_ly) {
                                // Unsplittable 3D/Mod effects safely stay on Back so opaque scenes never cover avatar
                                (plane == CompositePlane::Back, false, false)
                            } else {
                                (
                                    false,
                                    want_eff_bg && pa.effect_bg == plane,
                                    want_eff_ly && eff_ly_plane == plane,
                                )
                            };

                        let has_light =
                            cfg.composite_options.include_stage_light && pa.stage_light == plane;
                        let has_board =
                            cfg.composite_options.include_board && pa.board == plane;
                        let has_lyrics = show_lw_lyrics && lw_ly_plane == plane;
                        let has_spectrum =
                            cfg.composite_options.include_spectrum && pa.spectrum == plane;
                        let has_video =
                            cfg.composite_options.include_video && pa.video == plane;
                        let has_danmaku =
                            cfg.composite_options.include_danmaku && pa.danmaku == plane;
                        let reuse_standalone_video = has_video && video_is_live_surface;
                        let needs_dom_video = has_video && !reuse_standalone_video;
                        let needs_dom_hud =
                            has_board || has_lyrics || has_spectrum || has_danmaku || needs_dom_video;

                        if needs_dom_hud || reuse_standalone_video {
                            // Form A: Plane HUD (+ optional GPU 5-slot Effect / Light / Video underlays)
                            let mut underlays: Vec<UnderlayLayerSpec> = Vec::new();
                            let mut sl_insert_after = 0usize;

                            if has_eff_full {
                                if can_reuse_full_underlay {
                                    reused_effect_for_stage = true;
                                    underlays.push(UnderlayLayerSpec::full("effect"));
                                } else {
                                    if full_surface_slot.is_none() {
                                        full_surface_slot = Some(make_internal_effect_surface(
                                            "_stage_effect_underlay",
                                            "",
                                            make_underlay_only_slot("_stage_effect_underlay"),
                                        ));
                                    }
                                    underlays
                                        .push(UnderlayLayerSpec::full("_stage_effect_underlay"));
                                }
                                sl_insert_after = 1;
                            } else {
                                if has_eff_bg {
                                    if can_reuse_split_underlay {
                                        reused_effect_for_stage = true;
                                        underlays.push(UnderlayLayerSpec::full("effect_bg"));
                                    } else {
                                        if bg_surface_slot.is_none() {
                                            bg_surface_slot = Some(make_internal_effect_surface(
                                                "_stage_effect_bg",
                                                "&layer=bg",
                                                make_underlay_only_slot("_stage_effect_bg"),
                                            ));
                                        }
                                        underlays.push(UnderlayLayerSpec::full("_stage_effect_bg"));
                                    }
                                    sl_insert_after = 1;
                                }
                                if has_eff_ly {
                                    if can_reuse_split_underlay {
                                        reused_effect_for_stage = true;
                                        underlays.push(UnderlayLayerSpec::full("effect_fg"));
                                    } else {
                                        if fg_surface_slot.is_none() {
                                            fg_surface_slot = Some(make_internal_effect_surface(
                                                "_stage_effect_fg",
                                                "&layer=fg",
                                                make_underlay_only_slot("_stage_effect_fg"),
                                            ));
                                        }
                                        underlays.push(UnderlayLayerSpec::full("_stage_effect_fg"));
                                    }
                                }
                            }

                            let stage_light_overlay = has_light.then_some(StageLightOverlaySpec {
                                style: cfg.stage_light_style,
                                insert_after_underlay_count: sl_insert_after,
                                on_top_of_self: false,
                                opacity: 1.0,
                            });

                            let max_underlays = if stage_light_overlay.is_some() { 3 } else { 4 };
                            let attach_video_underlay =
                                reuse_standalone_video && underlays.len() < max_underlays;
                            if attach_video_underlay {
                                let vid_dst = compute_aspect_fit_dst_rect(
                                    w,
                                    h,
                                    vid_w,
                                    vid_h,
                                    &active_layout.video,
                                    active_layout.video_fullscreen,
                                    cfg.composite_options.clamp_to_safe_bounds,
                                );
                                underlays.push(UnderlayLayerSpec {
                                    channel_id: "video".to_string(),
                                    dst_rect: vid_dst,
                                    opacity: active_layout.video.opacity.clamp(0.0, 1.0),
                                });
                            }

                            hud_candidates.push(HudCandidate {
                                channel_id: channel_id.into(),
                                widget: "composite",
                                plane: plane_str,
                                sender_name,
                                width: w,
                                height: h,
                                target_fps,
                                route: route.to_string(),
                                hud_only,
                                no_video: attach_video_underlay || !has_video,
                                demo_when_idle: cfg.stage_composite.demo_when_idle,
                                test_pattern: cfg.stage_composite.test_pattern,
                                idle_low_power: idle,
                                post_fx: cfg.stage_composite.fx,
                                underlay_channels: underlays,
                                stage_light_overlay,
                            });
                        } else if has_eff_full || has_eff_bg || has_eff_ly {
                            // Form B: Direct Effect Surface Publisher (0 extra HUD WebView2!)
                            if has_eff_full {
                                let sl = has_light.then_some(StageLightOverlaySpec {
                                    style: cfg.stage_light_style,
                                    insert_after_underlay_count: 0,
                                    on_top_of_self: true,
                                    opacity: 1.0,
                                });
                                let pub_slot =
                                    make_stage_publish_slot(channel_id, sender_name, Vec::new(), sl);
                                if exact_effect_size
                                    && cfg.effect_layer_mode == SpoutEffectLayerMode::Full
                                {
                                    if let Some(idx) = standalone_effect_idx {
                                        reused_effect_for_stage = true;
                                        surfaces[idx].outputs.push(pub_slot);
                                    }
                                } else {
                                    full_surface_slot = Some(make_internal_effect_surface(
                                        "_stage_effect_underlay",
                                        "",
                                        pub_slot,
                                    ));
                                }
                            } else if has_eff_bg && has_eff_ly {
                                // Both Effect BG + Effect Lyrics on same plane (e.g. casual BGM Back):
                                // BG is underlay 0 -> optional Stage Light (index 1) -> FG Lyrics is `self`!
                                let bg_underlay_id = if can_reuse_split_underlay {
                                    reused_effect_for_stage = true;
                                    "effect_bg"
                                } else {
                                    if bg_surface_slot.is_none() {
                                        bg_surface_slot = Some(make_internal_effect_surface(
                                            "_stage_effect_bg",
                                            "&layer=bg",
                                            make_underlay_only_slot("_stage_effect_bg"),
                                        ));
                                    }
                                    "_stage_effect_bg"
                                };
                                let sl = has_light.then_some(StageLightOverlaySpec {
                                    style: cfg.stage_light_style,
                                    insert_after_underlay_count: 1,
                                    on_top_of_self: false,
                                    opacity: 1.0,
                                });
                                let pub_slot = make_stage_publish_slot(
                                    channel_id,
                                    sender_name,
                                    vec![UnderlayLayerSpec::full(bg_underlay_id)],
                                    sl,
                                );
                                if exact_effect_size
                                    && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                                {
                                    if let Some(idx) = standalone_effect_fg_idx {
                                        reused_effect_for_stage = true;
                                        surfaces[idx].outputs.push(pub_slot);
                                    }
                                } else {
                                    fg_surface_slot = Some(make_internal_effect_surface(
                                        "_stage_effect_fg",
                                        "&layer=fg",
                                        pub_slot,
                                    ));
                                }
                            } else if has_eff_bg {
                                // Only Effect BG (+ optional Stage Light above it)
                                let sl = has_light.then_some(StageLightOverlaySpec {
                                    style: cfg.stage_light_style,
                                    insert_after_underlay_count: 0,
                                    on_top_of_self: true,
                                    opacity: 1.0,
                                });
                                let pub_slot =
                                    make_stage_publish_slot(channel_id, sender_name, Vec::new(), sl);
                                if exact_effect_size
                                    && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                                {
                                    if let Some(idx) = standalone_effect_bg_idx {
                                        reused_effect_for_stage = true;
                                        surfaces[idx].outputs.push(pub_slot);
                                    }
                                } else {
                                    bg_surface_slot = Some(make_internal_effect_surface(
                                        "_stage_effect_bg",
                                        "&layer=bg",
                                        pub_slot,
                                    ));
                                }
                            } else {
                                // Only Effect Lyrics (+ optional Stage Light underneath it!)
                                let sl = has_light.then_some(StageLightOverlaySpec {
                                    style: cfg.stage_light_style,
                                    insert_after_underlay_count: 0,
                                    on_top_of_self: false,
                                    opacity: 1.0,
                                });
                                let pub_slot =
                                    make_stage_publish_slot(channel_id, sender_name, Vec::new(), sl);
                                if exact_effect_size
                                    && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                                {
                                    if let Some(idx) = standalone_effect_fg_idx {
                                        reused_effect_for_stage = true;
                                        surfaces[idx].outputs.push(pub_slot);
                                    }
                                } else {
                                    fg_surface_slot = Some(make_internal_effect_surface(
                                        "_stage_effect_fg",
                                        "&layer=fg",
                                        pub_slot,
                                    ));
                                }
                            }
                        } else if has_light {
                            // Form C: Pure-GPU Stage Light Worker (0 WebView2, <0.1% CPU!)
                            light_workers.insert(
                                channel_id.to_string(),
                                StageLightParams {
                                    sender_name,
                                    width: w,
                                    height: h,
                                    target_fps,
                                    idle_low_power: idle_for_stage(&cfg.stage_composite),
                                    test_pattern: cfg.stage_composite.test_pattern,
                                    style: cfg.stage_light_style,
                                    fx: cfg.stage_composite.fx,
                                },
                            );
                        } else {
                            // Form D: Empty plane -> zero-WebView2 transparent Standby (Shoost/OBS never drops!)
                            standby.push(StandbySenderSpec {
                                channel_id: channel_id.into(),
                                sender_name,
                                width: w,
                                height: h,
                                test_pattern: cfg.stage_composite.test_pattern,
                                post_fx: cfg.stage_composite.fx,
                                framecount_policy: FrameCountPolicy::FromRegistry,
                            });
                        }
                    }

                    // Push internal Effect surfaces in strict topological order (BG -> FG -> Full)
                    // before HUD surfaces so `latest_captures` is hot on Frame 0!
                    if let Some(s) = bg_surface_slot {
                        surfaces.push(s);
                    }
                    if let Some(s) = fg_surface_slot {
                        surfaces.push(s);
                    }
                    if let Some(s) = full_surface_slot {
                        surfaces.push(s);
                    }
                }
            }
        }

        // 4. Standalone Board (HUD atlas candidate)
        if cfg.board.enabled {
            let (w, h) = sanitize_dimensions(cfg.board.width, cfg.board.height);
            hud_candidates.push(HudCandidate {
                channel_id: "board".into(),
                widget: "board",
                plane: "all",
                sender_name: sanitize_sender_name(&cfg.board.sender_name, "Canto - Board"),
                width: w,
                height: h,
                target_fps: cfg.board.target_fps.clamp(15, 120),
                route: route_of(&cfg.board).to_string(),
                hud_only: false,
                no_video: false,
                demo_when_idle: false,
                test_pattern: cfg.board.test_pattern,
                idle_low_power: false,
                post_fx: cfg.board.fx,
                underlay_channels: Vec::new(),
                stage_light_overlay: None,
            });
        }

        // 5. Standalone Scrolling Lyrics (HUD atlas candidate)
        if cfg.lyrics.enabled {
            let (w, h) = sanitize_dimensions(cfg.lyrics.width, cfg.lyrics.height);
            hud_candidates.push(HudCandidate {
                channel_id: "lyrics".into(),
                widget: "lyrics",
                plane: "all",
                sender_name: sanitize_sender_name(&cfg.lyrics.sender_name, "Canto - Lyrics"),
                width: w,
                height: h,
                target_fps: cfg.lyrics.target_fps.clamp(15, 120),
                route: route_of(&cfg.lyrics).to_string(),
                hud_only: false,
                no_video: false,
                demo_when_idle: cfg.lyrics.demo_when_idle,
                test_pattern: cfg.lyrics.test_pattern,
                idle_low_power: idle_for(&cfg.lyrics),
                post_fx: cfg.lyrics.fx,
                underlay_channels: Vec::new(),
                stage_light_overlay: None,
            });
        }

        // 6. Standalone Audio Spectrum (HUD atlas candidate)
        if cfg.spectrum.enabled {
            let (w, h) = sanitize_dimensions(cfg.spectrum.width, cfg.spectrum.height);
            hud_candidates.push(HudCandidate {
                channel_id: "spectrum".into(),
                widget: "spectrum",
                plane: "all",
                sender_name: sanitize_sender_name(&cfg.spectrum.sender_name, "Canto - Spectrum"),
                width: w,
                height: h,
                target_fps: cfg.spectrum.target_fps.clamp(15, 120),
                route: route_of(&cfg.spectrum).to_string(),
                hud_only: false,
                no_video: false,
                demo_when_idle: cfg.spectrum.demo_when_idle,
                test_pattern: cfg.spectrum.test_pattern,
                idle_low_power: idle_for(&cfg.spectrum),
                post_fx: cfg.spectrum.fx,
                underlay_channels: Vec::new(),
                stage_light_overlay: None,
            });
        }

        // 6b. Standalone Danmaku Assistant Overlay (packed into shared SpoutHudAtlas: 0 extra WebView2!)
        if cfg.danmaku.enabled {
            let (w, h) = sanitize_dimensions(cfg.danmaku.width, cfg.danmaku.height);
            hud_candidates.push(HudCandidate {
                channel_id: "danmaku".into(),
                widget: "danmaku",
                plane: "all",
                sender_name: sanitize_sender_name(&cfg.danmaku.sender_name, "Canto - Danmaku"),
                width: w,
                height: h,
                target_fps: cfg.danmaku.target_fps.clamp(15, 120),
                route: "auto".to_string(),
                hud_only: false,
                no_video: false,
                demo_when_idle: cfg.danmaku.demo_when_idle,
                test_pattern: cfg.danmaku.test_pattern,
                // Danmaku arrives live even when music playback is idle, so never throttle down to 2 FPS!
                idle_low_power: false,
                post_fx: cfg.danmaku.fx,
                underlay_channels: Vec::new(),
                stage_light_overlay: None,
            });
        }

        // 7. Standalone pure-GPU Stage Light
        if cfg.stage_light.enabled {
            light_workers.insert(
                "stage_light".to_string(),
                StageLightParams {
                    sender_name: sanitize_sender_name(
                        &cfg.stage_light.sender_name,
                        "Canto - Stage Light",
                    ),
                    width: cfg.stage_light.width,
                    height: cfg.stage_light.height,
                    target_fps: cfg.stage_light.target_fps,
                    idle_low_power: idle_for(&cfg.stage_light),
                    test_pattern: cfg.stage_light.test_pattern,
                    style: cfg.stage_light_style,
                    fx: cfg.stage_light.fx,
                },
            );
        }

        // 8. Pack 2+ HUD candidates into `SpoutHudAtlas` (<= 4096x4096, 4px transparent gutter)
        if !hud_candidates.is_empty() {
            let mut by_id: HashMap<String, HudCandidate> = hud_candidates
                .into_iter()
                .map(|c| (c.channel_id.clone(), c))
                .collect();
            let pack_inputs: Vec<AtlasPackInput> = by_id
                .values()
                .map(|c| AtlasPackInput {
                    id: c.channel_id.clone(),
                    width: c.width,
                    height: c.height,
                })
                .collect();
            let bins = pack_hud_atlas_bins(pack_inputs, MAX_HUD_ATLAS_DIM, HUD_ATLAS_GUTTER);

            let mut atlas_idx = 0usize;
            for bin in bins {
                if bin.tiles.len() == 1 {
                    let tile = &bin.tiles[0];
                    if let Some(c) = by_id.remove(&tile.id) {
                        let hud_q = if c.hud_only { "&hud_only=1" } else { "" };
                        let no_vid_q = if c.no_video { "&no_video=1" } else { "" };
                        let demo_q = if c.demo_when_idle { "&demo=1" } else { "" };
                        let plane_q = if c.widget == "composite" && c.plane != "all" {
                            format!("&plane={}", c.plane)
                        } else {
                            String::new()
                        };
                        let muted_q = if c.widget == "composite" {
                            "&muted=1"
                        } else {
                            ""
                        };
                        let init_fps = if c.idle_low_power && !c.test_pattern {
                            2
                        } else {
                            c.target_fps
                        };
                        let base_url = format!(
                            "http://127.0.0.1:{port}/overlay.html?widget={}&spout=1{muted_q}{plane_q}{hud_q}{no_vid_q}&source={}{demo_q}",
                            c.widget, c.route
                        );
                        surfaces.push(SurfacePlanSpec {
                            surface_id: c.channel_id.clone(),
                            initial_url: format!("{base_url}&fps={init_fps}"),
                            base_url,
                            atlas_json: None,
                            width: c.width,
                            height: c.height,
                            muted: true,
                            host_mode: OffscreenHostMode::OffscreenCoords,
                            outputs: vec![OutputSlotSpec {
                                channel_id: c.channel_id,
                                sender_name: c.sender_name,
                                crop_x: 0,
                                crop_y: 0,
                                width: c.width,
                                height: c.height,
                                target_fps: c.target_fps,
                                test_pattern: c.test_pattern,
                                idle_low_power: c.idle_low_power,
                                post_fx: c.post_fx,
                                framecount_policy: FrameCountPolicy::FromRegistry,
                                publish_spout: true,
                                underlay_channels: c.underlay_channels,
                                stage_light_overlay: c.stage_light_overlay,
                            }],
                        });
                    }
                } else {
                    let mut js_tiles: Vec<JsAtlasTileSpec<'_>> =
                        Vec::with_capacity(bin.tiles.len());
                    let mut placed_candidates: Vec<(AtlasPlacedTile, HudCandidate)> =
                        Vec::with_capacity(bin.tiles.len());
                    for tile in bin.tiles {
                        if let Some(c) = by_id.remove(&tile.id) {
                            placed_candidates.push((tile, c));
                        }
                    }
                    for (tile, c) in &placed_candidates {
                        js_tiles.push(JsAtlasTileSpec {
                            id: &c.channel_id,
                            widget: c.widget,
                            x: tile.x,
                            y: tile.y,
                            w: tile.width,
                            h: tile.height,
                            source: &c.route,
                            plane: c.plane,
                            hud_only: c.hud_only,
                            no_video: c.no_video,
                            demo: c.demo_when_idle,
                        });
                    }
                    let atlas_json =
                        serde_json::to_string(&js_tiles).unwrap_or_else(|_| "[]".to_string());
                    let mut outputs = Vec::with_capacity(placed_candidates.len());
                    let mut max_init_fps = 2u32;
                    for (tile, c) in placed_candidates {
                        let eff = if c.idle_low_power && !c.test_pattern {
                            2
                        } else {
                            c.target_fps
                        };
                        max_init_fps = max_init_fps.max(eff);
                        outputs.push(OutputSlotSpec {
                            channel_id: c.channel_id,
                            sender_name: c.sender_name,
                            crop_x: tile.x,
                            crop_y: tile.y,
                            width: tile.width,
                            height: tile.height,
                            target_fps: c.target_fps,
                            test_pattern: c.test_pattern,
                            idle_low_power: c.idle_low_power,
                            post_fx: c.post_fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            publish_spout: true,
                            underlay_channels: c.underlay_channels,
                            stage_light_overlay: c.stage_light_overlay,
                        });
                    }

                    let encoded = percent_encode_query_value(&atlas_json);
                    let base_url = format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=spout_atlas&spout=1&muted=1"
                    );
                    let initial_url = format!("{base_url}&fps={max_init_fps}&atlas={encoded}");
                    let surface_id = format!("_hud_atlas_{atlas_idx}");
                    atlas_idx += 1;

                    surfaces.push(SurfacePlanSpec {
                        surface_id,
                        base_url,
                        initial_url,
                        atlas_json: Some(atlas_json),
                        width: bin.width,
                        height: bin.height,
                        muted: true,
                        host_mode: OffscreenHostMode::OffscreenCoords,
                        outputs,
                    });
                }
            }
        }

        PlannedSpoutHost {
            host_plan: CaptureHostPlan { surfaces, standby },
            light_workers,
            reused_effect_for_stage,
        }
    }

    struct ActiveSpoutRuntime {
        gpu_luid: u64,
        shared_gpu: Arc<SharedGpuPipeline>,
        webview_host: WebViewCaptureHost,
        active_surfaces: HashMap<String, SurfacePlanSpec>,
        active_standby: HashMap<String, StandbySenderSpec>,
        reused_effect_for_stage: bool,
        light_workers: HashMap<String, PureGpuLightWorker>,
    }

    #[derive(Clone)]
    struct DesiredSpoutState {
        config: SpoutRuntimeConfig,
        latest_config_version: u64,
        server_port: u16,
        external_spectrum: Option<Arc<SpectrumHub>>,
        is_playing: bool,
        video_stage_needed: bool,
        video_cooldown_until: Option<Instant>,
        effect_mode: String,
        effect_transparent: bool,
        effective_lyric_plane: Option<CompositePlane>,
        layout_edit_boost_until: Option<Instant>,
    }

    impl DesiredSpoutState {
        fn is_video_surface_live(&self, now: Instant) -> bool {
            self.video_stage_needed
                || self.video_cooldown_until.is_some_and(|deadline| now < deadline)
        }

        fn is_layout_boost_active(&self, now: Instant) -> bool {
            self.layout_edit_boost_until
                .is_some_and(|deadline| now < deadline)
        }

        fn next_timer_deadline(&self) -> Option<Instant> {
            let vid = if !self.video_stage_needed {
                self.video_cooldown_until
            } else {
                None
            };
            match (vid, self.layout_edit_boost_until) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            }
        }
    }

    enum BarrierCommand {
        ApplyConfig {
            version: u64,
            cfg: Box<SpoutRuntimeConfig>,
            reply: mpsc::Sender<Result<SpoutStatusSnapshot>>,
        },
        SetVideoImmediate {
            needed: bool,
            reply: mpsc::Sender<()>,
        },
        Sync {
            reply: mpsc::Sender<SpoutStatusSnapshot>,
        },
        Shutdown {
            reply: mpsc::Sender<()>,
        },
    }

    struct CoordinatorMailbox {
        desired: DesiredSpoutState,
        dirty: bool,
        shutdown_requested: bool,
        barriers: VecDeque<BarrierCommand>,
        /// Pending generational recovery signal `(failed_generation, reason)` from Device-Lost /
        /// PowerResume / DisplayChange / WebView ProcessFailed / fault injection.
        pending_recovery: Option<(u64, DeviceRecoveryReason)>,
        /// Configurable exponential backoff schedule (`[1s, 2s, 5s]` in production).
        recovery_backoff_ms: [u64; 3],
    }

    enum CoordinatorWork {
        Shutdown(mpsc::Sender<()>),
        SetVideoImmediate(mpsc::Sender<()>, DesiredSpoutState),
        Sync(mpsc::Sender<SpoutStatusSnapshot>, DesiredSpoutState, bool),
        ApplyBatch {
            replies: Vec<mpsc::Sender<Result<SpoutStatusSnapshot>>>,
            desired: DesiredSpoutState,
        },
        DeviceLostTeardown {
            failed_gen: u64,
            reason: DeviceRecoveryReason,
            backoff_ms: [u64; 3],
            desired: DesiredSpoutState,
        },
        DeviceRecoveryRetry {
            backoff_ms: [u64; 3],
            desired: DesiredSpoutState,
        },
        Reconcile(DesiredSpoutState),
        RefreshTelemetry(DesiredSpoutState),
    }

    fn build_host_plan_for_desired(desired: &DesiredSpoutState) -> PlannedSpoutHost {
        let now = Instant::now();
        plan_spout_host(
            &desired.config,
            desired.server_port,
            desired.is_playing,
            desired.is_layout_boost_active(now),
            desired.is_video_surface_live(now),
            &desired.effect_mode,
            desired.effect_transparent,
            desired.effective_lyric_plane,
        )
    }

    pub(super) fn filter_succeeded_reconcile_maps(
        surfaces_map: HashMap<String, SurfacePlanSpec>,
        standby_map: HashMap<String, StandbySenderSpec>,
        res: &crate::webview_capture::ReconcileResult,
    ) -> (
        HashMap<String, SurfacePlanSpec>,
        HashMap<String, StandbySenderSpec>,
    ) {
        let active_surfaces = surfaces_map
            .into_iter()
            .filter(|(id, _)| res.succeeded_surface_ids.contains(id))
            .collect();
        let active_standby = standby_map
            .into_iter()
            .filter(|(id, _)| res.succeeded_standby_ids.contains(id))
            .collect();
        (active_surfaces, active_standby)
    }

    pub(super) fn recovery_error_is_clear(last_error: Option<&str>) -> bool {
        last_error.is_none()
    }

    fn reconcile_runtime_for_desired(
        rt: &mut ActiveSpoutRuntime,
        desired: &DesiredSpoutState,
        spectrum: &Arc<SpectrumHub>,
        cover_palette: &Arc<RwLock<[[f32; 3]; 3]>>,
        last_error: &mut Option<String>,
    ) {
        let planned = build_host_plan_for_desired(desired);
        let plan = planned.host_plan;
        let desired_light_workers = planned.light_workers;
        rt.reused_effect_for_stage = planned.reused_effect_for_stage;

        // Phase 1: Stop any `PureGpuLightWorker` being removed or migrated to WebViewCaptureHost,
        // harvesting its live `SpoutSender` for exact cross-mode `shareHandle` handoff!
        let plan_sender_names: HashSet<String> = plan
            .surfaces
            .iter()
            .flat_map(|s| s.outputs.iter())
            .filter(|o| o.publish_spout && !o.sender_name.is_empty())
            .map(|o| o.sender_name.clone())
            .chain(plan.standby.iter().map(|sb| sb.sender_name.clone()))
            .collect();
        let remove_light_ids: Vec<String> = rt
            .light_workers
            .iter()
            .filter(|(id, worker)| {
                let cur_name = worker.telemetry().sender_name;
                match desired_light_workers.get(*id) {
                    None => true,
                    Some(next_p) => {
                        next_p.sender_name != cur_name || plan_sender_names.contains(&cur_name)
                    }
                }
            })
            .map(|(id, _)| id.clone())
            .collect();
        let mut handoff_to_host: HashMap<(String, String), SpoutSender> = HashMap::new();
        for id in remove_light_ids {
            if let Some(worker) = rt.light_workers.remove(&id) {
                if let Some(snd) = worker.stop_and_take_sender() {
                    let sname = snd.name().to_string();
                    if plan_sender_names.contains(&sname) {
                        handoff_to_host.insert((id, sname), snd);
                    }
                }
            }
        }

        // Request cross-mode `SpoutSender` export from `WebViewCaptureHost` for any incoming
        // `PureGpuLightWorker` that does not yet have a running worker instance.
        let export_for_light: HashSet<(String, String)> = desired_light_workers
            .iter()
            .filter(|(id, _)| !rt.light_workers.contains_key(*id))
            .map(|(id, p)| (id.clone(), p.sender_name.clone()))
            .collect();

        // Enable Rust `SpectrumHub` subscription on `SharedGpuPipeline` ONLY when any
        // WebView channel uses `bass_chromatic > 0` or inline GPU `stage_light_overlay`!
        let any_audio_fx = plan.surfaces.iter().any(|s| {
            s.outputs.iter().any(|o| {
                o.publish_spout
                    && (o.post_fx.bass_chromatic > 1e-4 || o.stage_light_overlay.is_some())
            })
        });
        rt.shared_gpu.set_audio_reactive_enabled(
            any_audio_fx,
            spectrum,
            desired.external_spectrum.as_ref(),
        );

        // Phase 2: Reconcile `WebViewCaptureHost` (fast FX-only path or atomic `reconcile_plan`)
        let topology_identical = rt.active_surfaces.len() == plan.surfaces.len()
            && rt.active_standby.len() == plan.standby.len()
            && plan.surfaces.iter().all(|s| {
                rt.active_surfaces.get(&s.surface_id).is_some_and(|prev| {
                    prev.base_url == s.base_url
                        && prev.atlas_json == s.atlas_json
                        && prev.width == s.width
                        && prev.height == s.height
                        && prev.muted == s.muted
                        && prev.host_mode == s.host_mode
                        && prev.outputs.len() == s.outputs.len()
                        && prev.outputs.iter().zip(s.outputs.iter()).all(|(a, b)| {
                            a.channel_id == b.channel_id
                                && a.sender_name == b.sender_name
                                && a.crop_x == b.crop_x
                                && a.crop_y == b.crop_y
                                && a.width == b.width
                                && a.height == b.height
                                && a.publish_spout == b.publish_spout
                                && a.underlay_channels.len() == b.underlay_channels.len()
                                && a.underlay_channels
                                    .iter()
                                    .zip(b.underlay_channels.iter())
                                    .all(|(ua, ub)| ua.channel_id == ub.channel_id)
                        })
                })
            })
            && plan.standby.iter().all(|sb| {
                rt.active_standby.get(&sb.channel_id).is_some_and(|prev| {
                    prev.sender_name == sb.sender_name
                        && prev.width == sb.width
                        && prev.height == sb.height
                })
            });

        let mut handoff_from_host: HashMap<(String, String), SpoutSender> = HashMap::new();
        if topology_identical && handoff_to_host.is_empty() {
            for s in &plan.surfaces {
                if let Some(prev) = rt.active_surfaces.get(&s.surface_id) {
                    for (old_o, new_o) in prev.outputs.iter().zip(s.outputs.iter()) {
                        let underlays_changed =
                            old_o.underlay_channels != new_o.underlay_channels;
                        let sl_changed = old_o.stage_light_overlay != new_o.stage_light_overlay;
                        if old_o.post_fx != new_o.post_fx
                            || old_o.test_pattern != new_o.test_pattern
                            || old_o.idle_low_power != new_o.idle_low_power
                            || old_o.target_fps != new_o.target_fps
                            || underlays_changed
                            || sl_changed
                        {
                            rt.webview_host.update_fx_ex(
                                &new_o.channel_id,
                                new_o.post_fx,
                                new_o.test_pattern,
                                new_o.idle_low_power,
                                new_o.target_fps,
                                underlays_changed.then(|| new_o.underlay_channels.clone()),
                                sl_changed.then_some(new_o.stage_light_overlay),
                            );
                        }
                    }
                }
                rt.active_surfaces.insert(s.surface_id.clone(), s.clone());
            }
            for sb in &plan.standby {
                if let Some(prev) = rt.active_standby.get(&sb.channel_id) {
                    if prev.post_fx != sb.post_fx || prev.test_pattern != sb.test_pattern {
                        rt.webview_host.update_fx(
                            &sb.channel_id,
                            sb.post_fx,
                            sb.test_pattern,
                            false,
                            60,
                        );
                    }
                }
                rt.active_standby.insert(sb.channel_id.clone(), sb.clone());
            }
        } else {
            let surfaces_map: HashMap<String, SurfacePlanSpec> = plan
                .surfaces
                .iter()
                .map(|s| (s.surface_id.clone(), s.clone()))
                .collect();
            let standby_map: HashMap<String, StandbySenderSpec> = plan
                .standby
                .iter()
                .map(|s| (s.channel_id.clone(), s.clone()))
                .collect();

            match rt.webview_host.reconcile_plan_with_handoff(
                plan,
                handoff_to_host,
                export_for_light,
            ) {
                Ok((res, exported)) => {
                    // Only record surfaces/standby channels that genuinely reconciled without error.
                    // Any failed surface is excluded so subsequent reconciles never falsely evaluate
                    // `topology_identical == true` and skip rebuilding it.
                    let (active_surfaces, active_standby) =
                        filter_succeeded_reconcile_maps(surfaces_map, standby_map, &res);
                    rt.active_surfaces = active_surfaces;
                    rt.active_standby = active_standby;
                    *last_error = res.first_error;
                    handoff_from_host = exported;
                }
                Err(err) => {
                    tracing::error!(%err, "Spout2 reconcile_plan failed");
                    rt.active_surfaces.clear();
                    rt.active_standby.clear();
                    *last_error = Some(err.to_string());
                }
            }
        }

        // Phase 3: Start or update all desired zero-WebView2 pure-GPU Stage Light workers
        for (channel_id, p) in desired_light_workers {
            if let Some(worker) = rt.light_workers.get(&channel_id) {
                worker.update(p);
            } else {
                let initial_sender =
                    handoff_from_host.remove(&(channel_id.clone(), p.sender_name.clone()));
                rt.light_workers.insert(
                    channel_id,
                    PureGpuLightWorker::start(
                        Arc::clone(&rt.shared_gpu),
                        Arc::clone(spectrum),
                        desired.external_spectrum.clone(),
                        Arc::clone(cover_palette),
                        p,
                        initial_sender,
                    ),
                );
            }
        }
    }

    fn build_status_snapshot(
        cfg: &SpoutRuntimeConfig,
        runtime: Option<&ActiveSpoutRuntime>,
        last_error: Option<&str>,
        wgc_supported: bool,
        elevated_admin: bool,
    ) -> SpoutStatusSnapshot {
        let mut tel_map: HashMap<String, SurfaceTelemetry> = HashMap::new();
        let mut active_adapter = None;
        let mut active_webview_count = 0usize;
        let mut reused_effect = false;
        let mut light_tel_map: HashMap<String, StageLightTelemetry> = HashMap::new();

        if let Some(rt) = runtime {
            active_adapter = Some(rt.shared_gpu.gpu.adapter_info().clone());
            active_webview_count = rt.webview_host.active_surface_count();
            reused_effect = rt.reused_effect_for_stage;
            for t in rt.webview_host.telemetry() {
                tel_map.insert(t.channel_id.clone(), t);
            }
            for (id, w) in &rt.light_workers {
                light_tel_map.insert(id.clone(), w.telemetry());
            }
        }

        let mut channels = Vec::new();
        let push_wv = |channels: &mut Vec<SpoutChannelStatus>,
                       id: &str,
                       ch_cfg: &SpoutChannelRuntimeConfig,
                       fallback_name: &str,
                       reused: bool| {
            let (w, h) = sanitize_dimensions(ch_cfg.width, ch_cfg.height);
            if let Some(t) = tel_map.get(id) {
                channels.push(SpoutChannelStatus {
                    channel_id: id.to_string(),
                    sender_name: if !t.sender_name.is_empty() {
                        t.sender_name.clone()
                    } else {
                        sanitize_sender_name(&ch_cfg.sender_name, fallback_name)
                    },
                    enabled: ch_cfg.enabled,
                    running: true,
                    width: t.width,
                    height: t.height,
                    fps: t.fps,
                    frames_published: t.frames_published,
                    uses_webview: t.uses_webview,
                    reused_effect_surface: reused,
                    last_error: t.last_error.clone(),
                });
            } else if let Some(lt) = light_tel_map.get(id) {
                channels.push(SpoutChannelStatus {
                    channel_id: id.to_string(),
                    sender_name: if !lt.sender_name.is_empty() {
                        lt.sender_name.clone()
                    } else {
                        sanitize_sender_name(&ch_cfg.sender_name, fallback_name)
                    },
                    enabled: ch_cfg.enabled,
                    running: true,
                    width: lt.width,
                    height: lt.height,
                    fps: lt.fps,
                    frames_published: lt.frames_published,
                    uses_webview: false,
                    reused_effect_surface: false,
                    last_error: lt.last_error.clone(),
                });
            } else {
                channels.push(SpoutChannelStatus {
                    channel_id: id.to_string(),
                    sender_name: sanitize_sender_name(&ch_cfg.sender_name, fallback_name),
                    enabled: ch_cfg.enabled,
                    running: false,
                    width: w,
                    height: h,
                    fps: 0.0,
                    frames_published: 0,
                    uses_webview: true,
                    reused_effect_surface: reused,
                    last_error: None,
                });
            }
        };

        let stage_front_name =
            sanitize_sender_name(&cfg.stage_composite.sender_name, "Canto - Stage");
        let stage_back_name =
            sanitize_sender_name(&format!("{stage_front_name} BG"), "Canto - Stage BG");
        push_wv(
            &mut channels,
            "stage_composite",
            &cfg.stage_composite,
            "Canto - Stage",
            reused_effect,
        );
        if tel_map.contains_key("stage_composite_bg")
            || light_tel_map.contains_key("stage_composite_bg")
            || (cfg.stage_composite.enabled
                && cfg.composite_options.effect_layer_mode == CompositeEffectLayerMode::FgOnly)
        {
            let mut bg_virtual = cfg.stage_composite.clone();
            bg_virtual.sender_name = stage_back_name.clone();
            push_wv(
                &mut channels,
                "stage_composite_bg",
                &bg_virtual,
                &stage_back_name,
                false,
            );
        }
        push_wv(&mut channels, "board", &cfg.board, "Canto - Board", false);
        push_wv(&mut channels, "video", &cfg.video, "Canto - Video", false);
        push_wv(&mut channels, "lyrics", &cfg.lyrics, "Canto - Lyrics", false);
        push_wv(
            &mut channels,
            "spectrum",
            &cfg.spectrum,
            "Canto - Spectrum",
            false,
        );
        push_wv(
            &mut channels,
            "danmaku",
            &cfg.danmaku,
            "Canto - Danmaku",
            false,
        );

        match cfg.effect_layer_mode {
            SpoutEffectLayerMode::Full => {
                push_wv(&mut channels, "effect", &cfg.effect, "Canto - Effect", false);
            }
            SpoutEffectLayerMode::SplitBgFg => {
                let base = sanitize_sender_name(&cfg.effect.sender_name, "Canto - Effect");
                let mut bg_cfg = cfg.effect.clone();
                bg_cfg.sender_name = format!("{base} BG");
                let mut fg_cfg = cfg.effect.clone();
                fg_cfg.sender_name = format!("{base} FG");
                push_wv(
                    &mut channels,
                    "effect_bg",
                    &bg_cfg,
                    "Canto - Effect BG",
                    false,
                );
                push_wv(
                    &mut channels,
                    "effect_fg",
                    &fg_cfg,
                    "Canto - Effect FG",
                    false,
                );
            }
        }

        let (lw, lh) = sanitize_dimensions(cfg.stage_light.width, cfg.stage_light.height);
        let light_tel = light_tel_map.remove("stage_light");
        channels.push(SpoutChannelStatus {
            channel_id: "stage_light".into(),
            sender_name: light_tel
                .as_ref()
                .map(|t| t.sender_name.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    sanitize_sender_name(&cfg.stage_light.sender_name, "Canto - Stage Light")
                }),
            enabled: cfg.stage_light.enabled,
            running: light_tel.is_some(),
            width: light_tel.as_ref().map(|t| t.width).unwrap_or(lw),
            height: light_tel.as_ref().map(|t| t.height).unwrap_or(lh),
            fps: light_tel.as_ref().map(|t| t.fps).unwrap_or(0.0),
            frames_published: light_tel
                .as_ref()
                .map(|t| t.frames_published)
                .unwrap_or(0),
            uses_webview: false,
            reused_effect_surface: false,
            last_error: light_tel.and_then(|t| t.last_error),
        });

        let active_sender_count = channels.iter().filter(|c| c.running).count();

        SpoutStatusSnapshot {
            supported: wgc_supported,
            master_enabled: cfg.master_enabled,
            running: runtime.is_some(),
            active_adapter,
            active_webview_count,
            active_sender_count,
            is_elevated_admin: elevated_admin,
            framecount_registry_enabled: read_registry_framecount_enabled(),
            channels,
            last_error: last_error.map(str::to_string),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn coordinator_main(
        data_dir: PathBuf,
        spectrum: Arc<SpectrumHub>,
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
        mailbox: Arc<(Mutex<CoordinatorMailbox>, Condvar)>,
        status_cache: Arc<RwLock<Arc<SpoutStatusSnapshot>>>,
        active_shared_gpu: Arc<RwLock<Option<Arc<SharedGpuPipeline>>>>,
        active_generation: Arc<AtomicU64>,
        recovery_count: Arc<AtomicU64>,
        wgc_supported: bool,
        elevated_admin: bool,
    ) {
        let mut runtime: Option<ActiveSpoutRuntime> = None;
        let mut last_error: Option<String> = None;
        let mut last_telemetry_at = Instant::now();
        let mut recovery_failures: u32 = 0;
        let mut recovery_retry_at: Option<Instant> = None;

        let device_lost_cb: DeviceLostCallback = {
            let mb_arc = Arc::clone(&mailbox);
            Arc::new(move |failed_gen: u64, reason: DeviceRecoveryReason| {
                let (lock, cvar) = &*mb_arc;
                let mut mb = lock.lock();
                if !mb.shutdown_requested {
                    mb.pending_recovery = Some((failed_gen, reason));
                    cvar.notify_one();
                }
            })
        };

        let teardown_runtime = |runtime: &mut Option<ActiveSpoutRuntime>| {
            if let Some(old) = runtime.take() {
                // Advance generation FIRST so any in-flight WGC MTA callback or PureGpuLightWorker
                // immediately drops frames before teardown completes.
                active_generation.fetch_add(1, Ordering::SeqCst);
                *active_shared_gpu.write() = None;
                drop(old.light_workers);
                old.webview_host.shutdown();
            }
        };

        let publish_snapshot = |cfg: &SpoutRuntimeConfig,
                                runtime: Option<&ActiveSpoutRuntime>,
                                last_error: Option<&str>,
                                last_telemetry_at: &mut Instant|
         -> SpoutStatusSnapshot {
            let snap =
                build_status_snapshot(cfg, runtime, last_error, wgc_supported, elevated_admin);
            // Ultra-short critical section: atomic `Arc` pointer replacement only.
            *status_cache.write() = Arc::new(snap.clone());
            *last_telemetry_at = Instant::now();
            snap
        };

        let apply_desired = |desired: &DesiredSpoutState,
                             runtime: &mut Option<ActiveSpoutRuntime>,
                             last_error: &mut Option<String>,
                             last_telemetry_at: &mut Instant|
         -> Result<SpoutStatusSnapshot> {
            let cfg = &desired.config;
            if !cfg.master_enabled || !cfg.any_channel_enabled() {
                if runtime.is_some() {
                    tracing::info!(
                        "Spout2 master disabled or all channels off; releasing GPU & WebView2 resources"
                    );
                    teardown_runtime(runtime);
                }
                *last_error = None;
                return Ok(publish_snapshot(
                    cfg,
                    runtime.as_ref(),
                    last_error.as_deref(),
                    last_telemetry_at,
                ));
            }

            let need_new_runtime = match runtime.as_ref() {
                None => true,
                Some(rt) => cfg
                    .gpu_adapter_luid
                    .is_some_and(|desired_luid| rt.gpu_luid != desired_luid),
            };

            if need_new_runtime {
                if runtime.is_some() {
                    tracing::info!("Switching Spout2 DXGI GPU adapter; recreating runtime");
                    teardown_runtime(runtime);
                }

                let next_gen = active_generation.fetch_add(1, Ordering::SeqCst) + 1;
                let shared_gpu = match SharedGpuPipeline::new_with_recovery(
                    cfg.gpu_adapter_luid,
                    Arc::clone(&cover_palette),
                    next_gen,
                    Arc::clone(&active_generation),
                    Some(Arc::clone(&device_lost_cb)),
                ) {
                    Ok(g) => g,
                    Err(err) => {
                        *last_error = Some(err.to_string());
                        let _ = publish_snapshot(
                            cfg,
                            runtime.as_ref(),
                            last_error.as_deref(),
                            last_telemetry_at,
                        );
                        return Err(err);
                    }
                };
                let udf = data_dir.join("spout_webview2");
                let webview_host = match WebViewCaptureHost::start(Arc::clone(&shared_gpu), udf) {
                    Ok(h) => h,
                    Err(err) => {
                        active_generation.fetch_add(1, Ordering::SeqCst);
                        *last_error = Some(err.to_string());
                        let _ = publish_snapshot(
                            cfg,
                            runtime.as_ref(),
                            last_error.as_deref(),
                            last_telemetry_at,
                        );
                        return Err(err);
                    }
                };
                let gpu_luid = shared_gpu.gpu.adapter_info().luid;
                *active_shared_gpu.write() = Some(Arc::clone(&shared_gpu));
                *runtime = Some(ActiveSpoutRuntime {
                    gpu_luid,
                    shared_gpu,
                    webview_host,
                    active_surfaces: HashMap::new(),
                    active_standby: HashMap::new(),
                    reused_effect_for_stage: false,
                    light_workers: HashMap::new(),
                });
            }

            if let Some(rt) = runtime.as_mut() {
                reconcile_runtime_for_desired(rt, desired, &spectrum, &cover_palette, last_error);
            }

            Ok(publish_snapshot(
                cfg,
                runtime.as_ref(),
                last_error.as_deref(),
                last_telemetry_at,
            ))
        };

        loop {
            let work = {
                let (lock, cvar) = &*mailbox;
                let mut mb = lock.lock();
                loop {
                    let now = Instant::now();
                    if !mb.desired.video_stage_needed
                        && mb
                            .desired
                            .video_cooldown_until
                            .is_some_and(|deadline| now >= deadline)
                    {
                        mb.desired.video_cooldown_until = None;
                        mb.dirty = true;
                    }
                    if mb
                        .desired
                        .layout_edit_boost_until
                        .is_some_and(|deadline| now >= deadline)
                    {
                        mb.desired.layout_edit_boost_until = None;
                        mb.dirty = true;
                    }

                    if let Some(front) = mb.barriers.pop_front() {
                        match front {
                            BarrierCommand::Shutdown { reply } => {
                                mb.pending_recovery = None;
                                while let Some(extra) = mb.barriers.pop_front() {
                                    match extra {
                                        BarrierCommand::ApplyConfig { reply: r, .. } => {
                                            let _ = r.send(Err(anyhow::anyhow!(
                                                "SpoutManager shutting down"
                                            )));
                                        }
                                        BarrierCommand::SetVideoImmediate { reply: r, .. } => {
                                            let _ = r.send(());
                                        }
                                        BarrierCommand::Sync { reply: r } => {
                                            let _ = r.send((*status_cache.read()).as_ref().clone());
                                        }
                                        BarrierCommand::Shutdown { reply: r } => {
                                            let _ = r.send(());
                                        }
                                    }
                                }
                                break CoordinatorWork::Shutdown(reply);
                            }
                            BarrierCommand::SetVideoImmediate { needed, reply } => {
                                mb.desired.video_stage_needed = needed;
                                mb.desired.video_cooldown_until = None;
                                mb.dirty = false;
                                break CoordinatorWork::SetVideoImmediate(
                                    reply,
                                    mb.desired.clone(),
                                );
                            }
                            BarrierCommand::Sync { reply } => {
                                let was_dirty = std::mem::take(&mut mb.dirty);
                                break CoordinatorWork::Sync(reply, mb.desired.clone(), was_dirty);
                            }
                            BarrierCommand::ApplyConfig {
                                version,
                                cfg,
                                reply,
                            } => {
                                if version == 0 || version >= mb.desired.latest_config_version {
                                    mb.desired.config = *cfg;
                                    if version > 0 {
                                        mb.desired.latest_config_version = version;
                                    }
                                }
                                let is_stop = !mb.desired.config.master_enabled
                                    || !mb.desired.config.any_channel_enabled();
                                let mut replies = vec![reply];
                                // Coalesce consecutive active ApplyConfig bursts ONLY; NEVER drop
                                // or coalesce across an explicit Stop or Shutdown barrier.
                                if !is_stop {
                                    while matches!(
                                        mb.barriers.front(),
                                        Some(BarrierCommand::ApplyConfig { cfg: next_cfg, .. })
                                            if next_cfg.master_enabled
                                                && next_cfg.any_channel_enabled()
                                    ) {
                                        if let Some(BarrierCommand::ApplyConfig {
                                            version: nv,
                                            cfg: ncfg,
                                            reply: nreply,
                                        }) = mb.barriers.pop_front()
                                        {
                                            if nv == 0 || nv >= mb.desired.latest_config_version {
                                                mb.desired.config = *ncfg;
                                                if nv > 0 {
                                                    mb.desired.latest_config_version = nv;
                                                }
                                            }
                                            replies.push(nreply);
                                        }
                                    }
                                }
                                mb.dirty = false;
                                break CoordinatorWork::ApplyBatch {
                                    replies,
                                    desired: mb.desired.clone(),
                                };
                            }
                        }
                    }

                    if let Some((failed_gen, reason)) = mb.pending_recovery.take() {
                        break CoordinatorWork::DeviceLostTeardown {
                            failed_gen,
                            reason,
                            backoff_ms: mb.recovery_backoff_ms,
                            desired: mb.desired.clone(),
                        };
                    }

                    if recovery_retry_at.is_some_and(|retry_at| now >= retry_at) {
                        recovery_retry_at = None;
                        break CoordinatorWork::DeviceRecoveryRetry {
                            backoff_ms: mb.recovery_backoff_ms,
                            desired: mb.desired.clone(),
                        };
                    }

                    if mb.dirty && recovery_retry_at.is_none() {
                        mb.dirty = false;
                        break CoordinatorWork::Reconcile(mb.desired.clone());
                    }

                    if runtime.is_some()
                        && last_telemetry_at.elapsed()
                            >= Duration::from_millis(TELEMETRY_REFRESH_INTERVAL_MS)
                    {
                        break CoordinatorWork::RefreshTelemetry(mb.desired.clone());
                    }

                    let timer_deadline = mb.desired.next_timer_deadline();
                    let telemetry_deadline = runtime.is_some().then(|| {
                        last_telemetry_at + Duration::from_millis(TELEMETRY_REFRESH_INTERVAL_MS)
                    });
                    let mut next_wakeup = match (timer_deadline, telemetry_deadline) {
                        (Some(a), Some(b)) => Some(a.min(b)),
                        (Some(a), None) => Some(a),
                        (None, Some(b)) => Some(b),
                        (None, None) => None,
                    };
                    if let Some(retry_at) = recovery_retry_at {
                        next_wakeup = Some(match next_wakeup {
                            Some(cur) => cur.min(retry_at),
                            None => retry_at,
                        });
                    }

                    if let Some(deadline) = next_wakeup {
                        cvar.wait_until(&mut mb, deadline);
                    } else {
                        // Zero-CPU idle park when Spout2 is disabled and no timers are active
                        cvar.wait(&mut mb);
                    }
                }
            };

            match work {
                CoordinatorWork::Shutdown(reply) => {
                    if runtime.is_some() {
                        tracing::info!("Shutting down SpoutManager cleanly");
                        teardown_runtime(&mut runtime);
                    }
                    let cfg = mailbox.0.lock().desired.config.clone();
                    let _ = publish_snapshot(&cfg, None, None, &mut last_telemetry_at);
                    let _ = reply.send(());
                    break;
                }
                CoordinatorWork::SetVideoImmediate(reply, desired) => {
                    if runtime.is_some() {
                        if let Some(rt) = runtime.as_mut() {
                            reconcile_runtime_for_desired(
                                rt,
                                &desired,
                                &spectrum,
                                &cover_palette,
                                &mut last_error,
                            );
                        }
                    }
                    let _ = publish_snapshot(
                        &desired.config,
                        runtime.as_ref(),
                        last_error.as_deref(),
                        &mut last_telemetry_at,
                    );
                    let _ = reply.send(());
                }
                CoordinatorWork::Sync(reply, desired, was_dirty) => {
                    let snap = if was_dirty && recovery_retry_at.is_none() {
                        match apply_desired(
                            &desired,
                            &mut runtime,
                            &mut last_error,
                            &mut last_telemetry_at,
                        ) {
                            Ok(s) => s,
                            Err(_) => (*status_cache.read()).as_ref().clone(),
                        }
                    } else {
                        publish_snapshot(
                            &desired.config,
                            runtime.as_ref(),
                            last_error.as_deref(),
                            &mut last_telemetry_at,
                        )
                    };
                    let _ = reply.send(snap);
                }
                CoordinatorWork::ApplyBatch {
                    mut replies,
                    desired,
                } => {
                    // Explicit user config / Stop supersedes any pending backoff timer
                    recovery_retry_at = None;
                    recovery_failures = 0;
                    match apply_desired(
                        &desired,
                        &mut runtime,
                        &mut last_error,
                        &mut last_telemetry_at,
                    ) {
                        Ok(snap) => {
                            for reply in replies {
                                let _ = reply.send(Ok(snap.clone()));
                            }
                        }
                        Err(err) => {
                            if replies.len() == 1 {
                                if let Some(reply) = replies.pop() {
                                    let _ = reply.send(Err(err));
                                }
                            } else {
                                let msg = err.to_string();
                                for reply in replies {
                                    let _ = reply.send(Err(anyhow::anyhow!("{msg}")));
                                }
                            }
                        }
                    }
                }
                CoordinatorWork::DeviceLostTeardown {
                    failed_gen,
                    reason,
                    backoff_ms,
                    desired,
                } => {
                    // Strictly ignore stale-generation signals so old callbacks never tear down
                    // a healthy rebuilt generation.
                    let matches_active = runtime
                        .as_ref()
                        .is_some_and(|rt| rt.shared_gpu.generation == failed_gen);
                    if !matches_active {
                        continue;
                    }
                    tracing::warn!(
                        failed_gen,
                        ?reason,
                        "SpoutCoordinator executing full generational teardown for Device-Lost recovery"
                    );
                    teardown_runtime(&mut runtime);
                    if !desired.config.master_enabled || !desired.config.any_channel_enabled() {
                        recovery_retry_at = None;
                        recovery_failures = 0;
                        last_error = None;
                        let _ = publish_snapshot(
                            &desired.config,
                            None,
                            None,
                            &mut last_telemetry_at,
                        );
                        continue;
                    }
                    let delay_ms = backoff_ms[(recovery_failures as usize).min(2)];
                    last_error = Some(format!(
                        "Spout2 检测到显卡/渲染会话异常 ({reason:?})，将在 {}ms 后自动重建",
                        delay_ms
                    ));
                    let _ = publish_snapshot(
                        &desired.config,
                        None,
                        last_error.as_deref(),
                        &mut last_telemetry_at,
                    );
                    recovery_retry_at = Some(Instant::now() + Duration::from_millis(delay_ms));
                }
                CoordinatorWork::DeviceRecoveryRetry {
                    backoff_ms,
                    desired,
                } => {
                    if !desired.config.master_enabled || !desired.config.any_channel_enabled() {
                        recovery_failures = 0;
                        last_error = None;
                        let _ = publish_snapshot(
                            &desired.config,
                            None,
                            None,
                            &mut last_telemetry_at,
                        );
                        continue;
                    }
                    // Clear recovery banner before attempting fresh generational rebuild
                    last_error = None;
                    match apply_desired(
                        &desired,
                        &mut runtime,
                        &mut last_error,
                        &mut last_telemetry_at,
                    ) {
                        Ok(snap) if recovery_error_is_clear(snap.last_error.as_deref()) => {
                            recovery_failures = 0;
                            let count = recovery_count.fetch_add(1, Ordering::SeqCst) + 1;
                            tracing::info!(
                                generation = active_generation.load(Ordering::Acquire),
                                recovery_count = count,
                                "Spout2 full generational Device-Lost recovery succeeded"
                            );
                        }
                        Ok(snap) => {
                            let err_msg = snap
                                .last_error
                                .unwrap_or_else(|| "Spout2 partial reconcile failure".to_string());
                            recovery_failures = recovery_failures.saturating_add(1);
                            let delay_ms =
                                backoff_ms[((recovery_failures - 1) as usize).min(2)];
                            tracing::warn!(
                                err = %err_msg,
                                recovery_failures,
                                retry_ms = delay_ms,
                                "Spout2 generational recovery partially failed; scheduling exponential backoff retry"
                            );
                            recovery_retry_at =
                                Some(Instant::now() + Duration::from_millis(delay_ms));
                        }
                        Err(err) => {
                            recovery_failures = recovery_failures.saturating_add(1);
                            let delay_ms =
                                backoff_ms[((recovery_failures - 1) as usize).min(2)];
                            tracing::warn!(
                                %err,
                                recovery_failures,
                                retry_ms = delay_ms,
                                "Spout2 generational recovery failed; scheduling exponential backoff retry"
                            );
                            recovery_retry_at =
                                Some(Instant::now() + Duration::from_millis(delay_ms));
                        }
                    }
                }
                CoordinatorWork::Reconcile(desired) => {
                    if let Err(err) = apply_desired(
                        &desired,
                        &mut runtime,
                        &mut last_error,
                        &mut last_telemetry_at,
                    ) {
                        tracing::warn!(%err, "SpoutCoordinator async reconcile failed");
                    }
                }
                CoordinatorWork::RefreshTelemetry(desired) => {
                    let _ = publish_snapshot(
                        &desired.config,
                        runtime.as_ref(),
                        last_error.as_deref(),
                        &mut last_telemetry_at,
                    );
                }
            }
        }
    }

    /// Thread-safe handle to the Spout2 subsystem backed by a dedicated `SpoutCoordinator`
    /// thread (sole owner of `ActiveSpoutRuntime` and monotonic `generation`) plus a nanosecond
    /// `RwLock<Arc<SpoutStatusSnapshot>>` read cache.
    pub struct SpoutManager {
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
        mailbox: Arc<(Mutex<CoordinatorMailbox>, Condvar)>,
        status_cache: Arc<RwLock<Arc<SpoutStatusSnapshot>>>,
        active_shared_gpu: Arc<RwLock<Option<Arc<SharedGpuPipeline>>>>,
        active_generation: Arc<AtomicU64>,
        recovery_count: Arc<AtomicU64>,
        coordinator_handle: Mutex<Option<std::thread::JoinHandle<()>>>,
    }

    impl SpoutManager {
        pub fn new(data_dir: PathBuf, spectrum: Arc<SpectrumHub>, server_port: u16) -> Self {
            let cover_palette = Arc::new(RwLock::new([
                [0.96, 0.72, 0.37],
                [0.22, 0.74, 0.97],
                [0.65, 0.55, 0.98],
            ]));
            let wgc_supported = is_wgc_supported();
            let elevated_admin = is_process_elevated();
            let default_cfg = SpoutRuntimeConfig::default();
            let initial_snap =
                build_status_snapshot(&default_cfg, None, None, wgc_supported, elevated_admin);
            let status_cache = Arc::new(RwLock::new(Arc::new(initial_snap)));
            let active_shared_gpu = Arc::new(RwLock::new(None));
            let active_generation = Arc::new(AtomicU64::new(0));
            let recovery_count = Arc::new(AtomicU64::new(0));
            let mailbox = Arc::new((
                Mutex::new(CoordinatorMailbox {
                    desired: DesiredSpoutState {
                        config: default_cfg,
                        latest_config_version: 0,
                        server_port,
                        external_spectrum: None,
                        is_playing: false,
                        video_stage_needed: false,
                        video_cooldown_until: None,
                        effect_mode: "classic".to_string(),
                        effect_transparent: false,
                        effective_lyric_plane: None,
                        layout_edit_boost_until: None,
                    },
                    dirty: false,
                    shutdown_requested: false,
                    barriers: VecDeque::new(),
                    pending_recovery: None,
                    recovery_backoff_ms: DEFAULT_RECOVERY_BACKOFF_MS,
                }),
                Condvar::new(),
            ));

            let t_palette = Arc::clone(&cover_palette);
            let t_mailbox = Arc::clone(&mailbox);
            let t_cache = Arc::clone(&status_cache);
            let t_gpu = Arc::clone(&active_shared_gpu);
            let t_gen = Arc::clone(&active_generation);
            let t_rec = Arc::clone(&recovery_count);

            let handle = std::thread::Builder::new()
                .name("canto-spout-coordinator".into())
                .spawn(move || {
                    coordinator_main(
                        data_dir,
                        spectrum,
                        t_palette,
                        t_mailbox,
                        t_cache,
                        t_gpu,
                        t_gen,
                        t_rec,
                        wgc_supported,
                        elevated_admin,
                    );
                })
                .ok();

            Self {
                cover_palette,
                mailbox,
                status_cache,
                active_shared_gpu,
                active_generation,
                recovery_count,
                coordinator_handle: Mutex::new(handle),
            }
        }

        pub fn current_generation(&self) -> u64 {
            self.active_generation.load(Ordering::Acquire)
        }

        pub fn recovery_count(&self) -> u64 {
            self.recovery_count.load(Ordering::Acquire)
        }

        /// Controllable Device-Lost / Reset fault-injection & manual recovery trigger.
        /// Signals the currently active `SharedGpuPipeline` generation to tear down and rebuild.
        pub fn trigger_device_lost_recovery(&self, reason: DeviceRecoveryReason) -> bool {
            let shared = self.active_shared_gpu.read().clone();
            shared.is_some_and(|gpu| gpu.report_device_lost(reason))
        }

        #[cfg(test)]
        pub(crate) fn set_recovery_backoff_ms_for_test(&self, ms: [u64; 3]) {
            self.mailbox.0.lock().recovery_backoff_ms = ms;
        }

        #[cfg(test)]
        pub(crate) fn active_shared_gpu_for_test(&self) -> Option<Arc<SharedGpuPipeline>> {
            self.active_shared_gpu.read().clone()
        }

        pub fn set_external_spectrum(&self, ext: Arc<SpectrumHub>) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            mb.desired.external_spectrum = Some(ext);
            if mb.desired.config.master_enabled {
                mb.dirty = true;
                cvar.notify_one();
            }
        }

        pub fn set_server_port(&self, port: u16) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            if mb.desired.server_port != port {
                mb.desired.server_port = port;
                if mb.desired.config.master_enabled {
                    mb.dirty = true;
                    cvar.notify_one();
                }
            }
        }

        pub fn set_cover_palette(&self, palette: [[f32; 3]; 3]) {
            *self.cover_palette.write() = palette;
        }

        pub fn set_track_palette_seed(&self, seed: &str) {
            if !seed.trim().is_empty() {
                *self.cover_palette.write() = palette_from_track_seed(seed);
            }
        }

        /// Non-blocking update of active Folia Effect PV mode (`classic`, `machi`, etc.).
        pub fn set_effect_mode(&self, mode: &str) {
            let trimmed = mode.trim();
            if trimmed.is_empty() {
                return;
            }
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            let prev_special = is_split_bg_fg_special_mode(&mb.desired.effect_mode);
            let prev_fg_unsupported = is_fg_only_unsupported_mode(&mb.desired.effect_mode);
            let next_special = is_split_bg_fg_special_mode(trimmed);
            let next_fg_unsupported = is_fg_only_unsupported_mode(trimmed);
            mb.desired.effect_mode = trimmed.to_string();

            if (prev_special != next_special || prev_fg_unsupported != next_fg_unsupported)
                && mb.desired.config.master_enabled
                && mb.desired.config.stage_composite.enabled
                && (mb
                    .desired
                    .config
                    .composite_options
                    .effective_include_effect_bg()
                    || mb
                        .desired
                        .config
                        .composite_options
                        .effective_include_effect_lyrics())
            {
                mb.dirty = true;
                cvar.notify_one();
            }
        }

        /// Non-blocking update of `overlay.effect.transparent`.
        pub fn set_effect_transparent(&self, transparent: bool) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            if mb.desired.effect_transparent != transparent {
                mb.desired.effect_transparent = transparent;
                if mb.desired.config.master_enabled
                    && mb.desired.config.stage_composite.enabled
                    && (mb
                        .desired
                        .config
                        .composite_options
                        .effective_include_effect_bg()
                        || mb
                            .desired
                            .config
                            .composite_options
                            .effective_include_effect_lyrics())
                    && mb.desired.config.effect.enabled
                    && mb.desired.config.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                {
                    mb.dirty = true;
                    cvar.notify_one();
                }
            }
        }

        /// Non-blocking update of resolved live stage lyric depth plane (teleports Effect Lyrics
        /// Back <-> Front in <16ms via coordinator).
        pub fn set_effective_lyric_plane(&self, plane: CompositePlane) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            if mb.desired.effective_lyric_plane != Some(plane) {
                mb.desired.effective_lyric_plane = Some(plane);
                if mb.desired.config.master_enabled
                    && mb.desired.config.stage_composite.enabled
                    && mb.desired.config.composite_options.effect_layer_mode
                        == CompositeEffectLayerMode::FgOnly
                    && mb.desired.config.composite_options.lyric_auto_plane_rule
                        != CompositeLyricAutoPlaneRule::Manual
                {
                    mb.dirty = true;
                    cvar.notify_one();
                }
            }
        }

        /// Non-blocking renewable 3-second drag-boost pulse during Darkroom layout editing.
        /// Coordinator automatically schedules the exact expiration deadline via `Condvar::wait_until`.
        pub fn notify_layout_editing_pulse(&self) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            let now = Instant::now();
            let was_active = mb.desired.is_layout_boost_active(now);
            mb.desired.layout_edit_boost_until =
                Some(now + Duration::from_millis(LAYOUT_EDIT_BOOST_MS));
            if !was_active
                && mb.desired.config.master_enabled
                && mb.desired.config.stage_composite.enabled
                && !mb.desired.is_playing
            {
                mb.dirty = true;
                cvar.notify_one();
            } else {
                // Refresh coordinator wait deadline
                cvar.notify_one();
            }
        }

        /// Non-blocking wake for expired layout boost (Coordinator also expires it automatically).
        pub fn flush_expired_layout_boost(&self) {
            let (lock, cvar) = &*self.mailbox;
            let mb = lock.lock();
            if mb.desired.layout_edit_boost_until.is_some() {
                cvar.notify_one();
            }
        }

        /// Non-blocking update of whether a Bilibili `video_stage` track is active or queued next.
        /// Coordinator automatically handles the 15-second cooldown via `Condvar::wait_until`.
        pub fn notify_video_stage_needed(&self, needed: bool) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            let prev = mb.desired.video_stage_needed;
            mb.desired.video_stage_needed = needed;
            if needed {
                mb.desired.video_cooldown_until = None;
                if !prev && mb.desired.config.master_enabled && mb.desired.config.video.enabled {
                    mb.dirty = true;
                    cvar.notify_one();
                }
            } else if prev {
                mb.desired.video_cooldown_until =
                    Some(Instant::now() + Duration::from_secs(VIDEO_STANDBY_COOLDOWN_SECS));
                cvar.notify_one();
            }
        }

        /// Immediately switch `video_stage_needed` without the 15s cooldown (deterministic tests).
        pub fn set_video_stage_needed_immediate(&self, needed: bool) {
            let (reply_tx, reply_rx) = mpsc::channel();
            {
                let (lock, cvar) = &*self.mailbox;
                let mut mb = lock.lock();
                if mb.shutdown_requested {
                    return;
                }
                mb.barriers.push_back(BarrierCommand::SetVideoImmediate {
                    needed,
                    reply: reply_tx,
                });
                cvar.notify_one();
            }
            let _ = reply_rx.recv_timeout(Duration::from_secs(30));
        }

        /// Non-blocking wake for expired video cooldown (Coordinator also expires it automatically).
        pub fn flush_expired_video_cooldown(&self) {
            let (lock, cvar) = &*self.mailbox;
            let mb = lock.lock();
            if !mb.desired.video_stage_needed && mb.desired.video_cooldown_until.is_some() {
                cvar.notify_one();
            }
        }

        /// Non-blocking fire-and-forget coalesced config update (e.g. from `ConfigUpdated`).
        pub fn enqueue_config(&self, cfg: SpoutRuntimeConfig) {
            self.enqueue_config_versioned(0, cfg);
        }

        /// Non-blocking versioned config update that drops out-of-order stale versions.
        pub fn enqueue_config_versioned(&self, version: u64, cfg: SpoutRuntimeConfig) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            if mb.shutdown_requested {
                return;
            }
            if version != 0 && version < mb.desired.latest_config_version {
                return;
            }
            if version > 0 {
                mb.desired.latest_config_version = version;
            }
            if mb.desired.config != cfg {
                mb.desired.config = cfg;
                mb.dirty = true;
                cvar.notify_one();
            }
        }

        /// Reconcile live Spout2 channels, GPU pipeline, and WebView2 host against `cfg`,
        /// waiting for the coordinator barrier and returning the resulting snapshot.
        pub fn apply_config(&self, cfg: SpoutRuntimeConfig) -> Result<SpoutStatusSnapshot> {
            self.apply_config_versioned(0, cfg)
        }

        /// Versioned `apply_config` barrier: drops stale `version < latest_config_version` writes
        /// while still returning the reconciled latest snapshot.
        pub fn apply_config_versioned(
            &self,
            version: u64,
            cfg: SpoutRuntimeConfig,
        ) -> Result<SpoutStatusSnapshot> {
            let (reply_tx, reply_rx) = mpsc::channel();
            {
                let (lock, cvar) = &*self.mailbox;
                let mut mb = lock.lock();
                if mb.shutdown_requested {
                    anyhow::bail!("SpoutManager has already been shut down");
                }
                mb.barriers.push_back(BarrierCommand::ApplyConfig {
                    version,
                    cfg: Box::new(cfg),
                    reply: reply_tx,
                });
                cvar.notify_one();
            }
            reply_rx
                .recv_timeout(Duration::from_secs(45))
                .map_err(|_| anyhow::anyhow!("Timed out waiting for SpoutCoordinator apply_config"))?
        }

        /// Flush all pending coalesced coordinator updates and return the fresh snapshot.
        pub fn sync_barrier(&self) -> SpoutStatusSnapshot {
            let (reply_tx, reply_rx) = mpsc::channel();
            {
                let (lock, cvar) = &*self.mailbox;
                let mut mb = lock.lock();
                if mb.shutdown_requested {
                    return self.status();
                }
                mb.barriers
                    .push_back(BarrierCommand::Sync { reply: reply_tx });
                cvar.notify_one();
            }
            reply_rx
                .recv_timeout(Duration::from_secs(30))
                .unwrap_or_else(|_| self.status())
        }

        /// Non-blocking update of idle/playing state (2fps idle low-power <-> full FPS active).
        pub fn notify_playback_active(&self, playing: bool) {
            let (lock, cvar) = &*self.mailbox;
            let mut mb = lock.lock();
            if mb.desired.is_playing != playing {
                mb.desired.is_playing = playing;
                if mb.desired.config.master_enabled {
                    mb.dirty = true;
                    cvar.notify_one();
                }
            }
        }

        /// Nanosecond read-only snapshot (`Arc::clone` under short critical section; NEVER blocks
        /// on WebView2 STA IPC, D3D11, or WGC locks).
        pub fn status_arc(&self) -> Arc<SpoutStatusSnapshot> {
            Arc::clone(&*self.status_cache.read())
        }

        /// Return complete live Spout2 telemetry snapshot for UI & diagnostics (non-blocking).
        pub fn status(&self) -> SpoutStatusSnapshot {
            self.status_arc().as_ref().clone()
        }

        pub fn list_gpu_adapters(&self) -> Vec<GpuAdapterInfo> {
            enumerate_gpu_adapters().unwrap_or_default()
        }

        /// Probe live Spout2 senders across the OS without holding `shared_gpu.lock`
        /// (`ID3D11Device::OpenSharedResource` is natively thread-safe and never touches
        /// `ID3D11DeviceContext`, so opening diagnostics never stalls live 60fps Spout frames).
        pub fn list_active_senders(&self) -> Vec<ExternalSpoutSenderInfo> {
            let shared_opt = self.active_shared_gpu.read().clone();
            if let Some(shared) = shared_opt {
                probe_active_spout_senders(Some(&shared.gpu))
            } else {
                let luid = self.mailbox.0.lock().desired.config.gpu_adapter_luid;
                let probe_gpu = crate::gpu_fx::GpuContext::new(luid).ok();
                probe_active_spout_senders(probe_gpu.as_ref())
            }
        }

        /// Cleanly release all Spout2 senders, shared memory maps, mutexes, offscreen WebView2s,
        /// and join the `SpoutCoordinator` thread (idempotent).
        pub fn shutdown(&self) {
            let handle = self.coordinator_handle.lock().take();
            if handle.is_none() {
                return;
            }
            let (reply_tx, reply_rx) = mpsc::channel();
            {
                let (lock, cvar) = &*self.mailbox;
                let mut mb = lock.lock();
                mb.shutdown_requested = true;
                mb.barriers
                    .push_back(BarrierCommand::Shutdown { reply: reply_tx });
                cvar.notify_one();
            }
            let _ = reply_rx.recv_timeout(Duration::from_secs(15));
            if let Some(h) = handle {
                let _ = h.join();
            }
        }
    }

    impl Drop for SpoutManager {
        fn drop(&mut self) {
            self.shutdown();
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    use parking_lot::RwLock;

    pub struct SpoutManager {
        config: RwLock<SpoutRuntimeConfig>,
    }

    impl SpoutManager {
        pub fn new(_data_dir: PathBuf, _spectrum: Arc<SpectrumHub>, _server_port: u16) -> Self {
            Self {
                config: RwLock::new(SpoutRuntimeConfig::default()),
            }
        }

        pub fn current_generation(&self) -> u64 {
            0
        }
        pub fn recovery_count(&self) -> u64 {
            0
        }
        pub fn set_external_spectrum(&self, _ext: Arc<SpectrumHub>) {}
        pub fn set_server_port(&self, _port: u16) {}
        pub fn set_cover_palette(&self, _palette: [[f32; 3]; 3]) {}
        pub fn set_track_palette_seed(&self, _seed: &str) {}
        pub fn set_effect_mode(&self, _mode: &str) {}
        pub fn set_effect_transparent(&self, _transparent: bool) {}
        pub fn set_effective_lyric_plane(&self, _plane: crate::types::CompositePlane) {}
        pub fn notify_layout_editing_pulse(&self) {}
        pub fn flush_expired_layout_boost(&self) {}
        pub fn notify_video_stage_needed(&self, _needed: bool) {}
        pub fn set_video_stage_needed_immediate(&self, _needed: bool) {}
        pub fn flush_expired_video_cooldown(&self) {}
        pub fn enqueue_config(&self, cfg: SpoutRuntimeConfig) {
            *self.config.write() = cfg;
        }
        pub fn enqueue_config_versioned(&self, _version: u64, cfg: SpoutRuntimeConfig) {
            *self.config.write() = cfg;
        }

        pub fn apply_config(&self, cfg: SpoutRuntimeConfig) -> Result<SpoutStatusSnapshot> {
            *self.config.write() = cfg;
            Ok(self.status())
        }

        pub fn apply_config_versioned(
            &self,
            _version: u64,
            cfg: SpoutRuntimeConfig,
        ) -> Result<SpoutStatusSnapshot> {
            self.apply_config(cfg)
        }

        pub fn sync_barrier(&self) -> SpoutStatusSnapshot {
            self.status()
        }

        pub fn notify_playback_active(&self, _playing: bool) {}

        pub fn status_arc(&self) -> Arc<SpoutStatusSnapshot> {
            Arc::new(self.status())
        }

        pub fn status(&self) -> SpoutStatusSnapshot {
            let cfg = self.config.read().clone();
            SpoutStatusSnapshot {
                supported: false,
                master_enabled: cfg.master_enabled,
                running: false,
                active_adapter: None,
                active_webview_count: 0,
                active_sender_count: 0,
                is_elevated_admin: false,
                framecount_registry_enabled: None,
                channels: Vec::new(),
                last_error: Some("Spout2 GPU output is supported on Windows 10/11 only".into()),
            }
        }

        pub fn list_gpu_adapters(&self) -> Vec<GpuAdapterInfo> {
            Vec::new()
        }

        pub fn list_active_senders(&self) -> Vec<ExternalSpoutSenderInfo> {
            Vec::new()
        }

        pub fn shutdown(&self) {}
    }
}

pub use imp::SpoutManager;

#[cfg(all(test, windows))]
mod tests {
    use super::imp::plan_spout_host;
    use super::{SpectrumHub, SpoutManager};
    use crate::types::{
        CompositeEffectLayerMode, CompositeLyricAutoPlaneRule, CompositePlane,
        SpoutEffectLayerMode, SpoutRuntimeConfig,
    };
    use std::sync::Arc;

    #[test]
    fn dual_plane_planner_matrix_covers_all_four_execution_forms_and_hot_swap() {
        // 1. Singing state (Effect BG + Light in Back, Effect Lyrics + HUD in Front)
        let mut cfg = SpoutRuntimeConfig {
            master_enabled: true,
            ..Default::default()
        };
        cfg.stage_composite.enabled = true;
        cfg.stage_composite.width = 1920;
        cfg.stage_composite.height = 1080;
        cfg.composite_options.effect_layer_mode = CompositeEffectLayerMode::FgOnly;
        cfg.composite_options.include_effect = true;
        cfg.composite_options.include_effect_bg = Some(true);
        cfg.composite_options.include_effect_lyrics = Some(true);
        cfg.composite_options.include_stage_light = true;
        cfg.composite_options.include_board = true;
        cfg.composite_options.include_spectrum = true;
        cfg.composite_options.include_video = false;

        let p_sing = plan_spout_host(&cfg, 29580, true, false, false, "classic", false, None);
        assert!(p_sing.light_workers.is_empty());
        assert!(p_sing.host_plan.standby.is_empty());
        let bg_surf = p_sing
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_stage_effect_bg")
            .expect("stable _stage_effect_bg surface");
        assert_eq!(bg_surf.outputs[0].channel_id, "stage_composite_bg");
        assert_eq!(bg_surf.outputs[0].sender_name, "Canto - Stage BG");
        assert!(bg_surf.outputs[0].stage_light_overlay.is_some());
        let fg_surf = p_sing
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_stage_effect_fg")
            .expect("stable _stage_effect_fg surface");
        assert!(!fg_surf.outputs[0].publish_spout);
        let front_hud = p_sing
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "stage_composite")
            .expect("front HUD surface");
        assert!(front_hud.base_url.contains("&plane=front"));
        assert_eq!(front_hud.outputs[0].underlay_channels.len(), 1);
        assert_eq!(
            front_hud.outputs[0].underlay_channels[0].channel_id,
            "_stage_effect_fg"
        );

        // 2. Casual BGM state (Effect Lyrics teleports to Back -> SAME stable surface_ids, ZERO reload!)
        let mut cfg_bgm = cfg.clone();
        cfg_bgm.composite_options.plane_assignments.effect_lyrics = CompositePlane::Back;
        let p_bgm = plan_spout_host(&cfg_bgm, 29580, true, false, false, "classic", false, None);
        let bg_surf_bgm = p_bgm
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_stage_effect_bg")
            .expect("_stage_effect_bg stays alive with same surface_id");
        assert!(!bg_surf_bgm.outputs[0].publish_spout);
        let fg_surf_bgm = p_bgm
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_stage_effect_fg")
            .expect("_stage_effect_fg stays alive with same surface_id");
        assert_eq!(fg_surf_bgm.outputs[0].channel_id, "stage_composite_bg");
        assert_eq!(fg_surf_bgm.outputs[0].sender_name, "Canto - Stage BG");
        assert_eq!(fg_surf_bgm.outputs[0].underlay_channels[0].channel_id, "_stage_effect_bg");
        assert_eq!(
            fg_surf_bgm.outputs[0]
                .stage_light_overlay
                .unwrap()
                .insert_after_underlay_count,
            1
        );
        let front_hud_bgm = p_bgm
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "stage_composite")
            .unwrap();
        assert!(front_hud_bgm.outputs[0].underlay_channels.is_empty());

        // 3. Avatar-Front Stage (Board + Spectrum in Back, Lyrics in Front -> 1 packed SpoutHudAtlas!)
        let mut cfg_atlas = cfg.clone();
        cfg_atlas.composite_options.plane_assignments.board = CompositePlane::Back;
        cfg_atlas.composite_options.plane_assignments.spectrum = CompositePlane::Back;
        cfg_atlas.composite_options.allow_lyrics_with_effect = true;
        let p_atlas =
            plan_spout_host(&cfg_atlas, 29580, true, false, false, "classic", false, None);
        let atlas = p_atlas
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_hud_atlas_0")
            .expect("two 1080p composite HUD planes must pack into 1 SpoutHudAtlas");
        assert!(atlas.width <= 4096 && atlas.height <= 4096);
        assert_eq!(atlas.outputs.len(), 2);
        let atlas_json = atlas.atlas_json.as_deref().unwrap();
        assert!(atlas_json.contains("\"plane\":\"back\""));
        assert!(atlas_json.contains("\"plane\":\"front\""));

        // 4. Transparent Effect Lyrics ONLY (Effect BG OFF, Effect Lyrics in Back, no Back HUD)
        let mut cfg_trans = cfg.clone();
        cfg_trans.composite_options.include_effect_bg = Some(false);
        cfg_trans.composite_options.include_effect_lyrics = Some(true);
        cfg_trans.composite_options.include_stage_light = false;
        cfg_trans.composite_options.plane_assignments.effect_lyrics = CompositePlane::Back;
        let p_trans =
            plan_spout_host(&cfg_trans, 29580, true, false, false, "classic", true, None);
        assert!(p_trans
            .host_plan
            .surfaces
            .iter()
            .all(|s| s.surface_id != "_stage_effect_bg"));
        let fg_only = p_trans
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_stage_effect_fg")
            .expect("only _stage_effect_fg should spawn");
        assert_eq!(fg_only.outputs[0].sender_name, "Canto - Stage BG");

        // 6. Phase 2 Pre-Gate: All HUD channels + Dual-Plane Sandwich + Standalone `Canto - Danmaku` (480x720)
        //    MUST pack into ONE single <= 4096x4096 `SpoutHudAtlas` surface (0 extra WebView2 / 0 extra WGC!).
        use super::{pack_hud_atlas_bins, AtlasPackInput, HUD_ATLAS_GUTTER, MAX_HUD_ATLAS_DIM};
        let mut cfg_all_hud = cfg.clone();
        cfg_all_hud.composite_options.plane_assignments.board = CompositePlane::Back;
        cfg_all_hud.composite_options.plane_assignments.danmaku = CompositePlane::Front;
        cfg_all_hud.composite_options.include_danmaku = true;
        cfg_all_hud.board.enabled = true;
        cfg_all_hud.lyrics.enabled = true;
        cfg_all_hud.spectrum.enabled = true;
        cfg_all_hud.danmaku.enabled = true;
        let p_all =
            plan_spout_host(&cfg_all_hud, 29580, true, false, false, "classic", false, None);
        let hud_atlases: Vec<_> = p_all
            .host_plan
            .surfaces
            .iter()
            .filter(|s| s.surface_id.starts_with("_hud_atlas_"))
            .collect();
        assert_eq!(
            hud_atlases.len(),
            1,
            "Dual-plane composite + board + lyrics + spectrum + danmaku must fit in 1 SpoutHudAtlas (0 extra WebView2)"
        );
        let atlas_all = hud_atlases[0];
        assert!(
            atlas_all.width <= MAX_HUD_ATLAS_DIM && atlas_all.height <= MAX_HUD_ATLAS_DIM,
            "SpoutHudAtlas exceeded 4096 cap: {}x{}",
            atlas_all.width,
            atlas_all.height
        );
        assert_eq!(atlas_all.outputs.len(), 6);
        assert!(atlas_all
            .outputs
            .iter()
            .any(|o| o.channel_id == "danmaku" && o.sender_name == "Canto - Danmaku"));
        assert!(atlas_all
            .atlas_json
            .as_deref()
            .unwrap()
            .contains("\"widget\":\"danmaku\""));

        // Also verify 4K single-stage + all standalone HUD channels + 2x Retina danmaku (960x1440) fits in 1 single <=4096 bin!
        let bins_4k = pack_hud_atlas_bins(
            vec![
                AtlasPackInput { id: "stage_composite".into(), width: 3840, height: 2160 },
                AtlasPackInput { id: "board".into(), width: 960, height: 960 },
                AtlasPackInput { id: "danmaku".into(), width: 960, height: 1440 },
                AtlasPackInput { id: "lyrics".into(), width: 1920, height: 480 },
                AtlasPackInput { id: "spectrum".into(), width: 1920, height: 360 },
            ],
            MAX_HUD_ATLAS_DIM,
            HUD_ATLAS_GUTTER,
        );
        assert_eq!(bins_4k.len(), 1);
        assert!(bins_4k[0].width <= MAX_HUD_ATLAS_DIM && bins_4k[0].height <= MAX_HUD_ATLAS_DIM);

        // 5. Light-only Back plane (Effect OFF, Stage Light in Back -> Form C PureGpuLightWorker, 0 WebView2!)
        let mut cfg_light = cfg.clone();
        cfg_light.composite_options.include_effect = false;
        cfg_light.composite_options.include_effect_bg = Some(false);
        cfg_light.composite_options.include_effect_lyrics = Some(false);
        cfg_light.composite_options.include_stage_light = true;
        cfg_light.composite_options.plane_assignments.stage_light = CompositePlane::Back;
        let p_light =
            plan_spout_host(&cfg_light, 29580, true, false, false, "classic", false, None);
        assert!(p_light.light_workers.contains_key("stage_composite_bg"));
        assert_eq!(
            p_light.light_workers["stage_composite_bg"].sender_name,
            "Canto - Stage BG"
        );

        // 6. Empty Back plane (Effect OFF, Stage Light OFF, all HUD in Front -> Form D Standby, never disconnects!)
        let mut cfg_empty = cfg_light.clone();
        cfg_empty.composite_options.include_stage_light = false;
        let p_empty =
            plan_spout_host(&cfg_empty, 29580, true, false, false, "classic", false, None);
        assert_eq!(p_empty.host_plan.standby.len(), 1);
        assert_eq!(p_empty.host_plan.standby[0].channel_id, "stage_composite_bg");
        assert_eq!(p_empty.host_plan.standby[0].sender_name, "Canto - Stage BG");

        // 7. Single-decoder Video reuse in Back + High-Res standalone Effect crop protection + Auto override
        let mut cfg_vid = cfg.clone();
        cfg_vid.video.enabled = true;
        cfg_vid.composite_options.include_video = true;
        cfg_vid.composite_options.plane_assignments.video = CompositePlane::Back;
        cfg_vid.composite_options.lyric_auto_plane_rule =
            CompositeLyricAutoPlaneRule::SingingSourceFront;
        cfg_vid.effect.enabled = true;
        cfg_vid.effect.width = 2560;
        cfg_vid.effect.height = 1440;
        cfg_vid.effect_layer_mode = SpoutEffectLayerMode::SplitBgFg;
        let p_vid = plan_spout_host(
            &cfg_vid,
            29580,
            true,
            false,
            true,
            "classic",
            false,
            Some(CompositePlane::Back),
        );
        // High-res standalone `effect_bg` must NOT get a direct 1920x1080 crop slot attached!
        let standalone_bg = p_vid
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "effect_bg")
            .unwrap();
        assert_eq!(standalone_bg.outputs.len(), 1);
        // Back plane composites `effect_bg`, `effect_fg` (from Back auto override), and `"video"` underlay!
        let atlas_vid = p_vid
            .host_plan
            .surfaces
            .iter()
            .find(|s| s.surface_id == "_hud_atlas_0")
            .unwrap();
        let back_slot = atlas_vid
            .outputs
            .iter()
            .find(|o| o.channel_id == "stage_composite_bg")
            .unwrap();
        let u_ids: Vec<&str> = back_slot
            .underlay_channels
            .iter()
            .map(|u| u.channel_id.as_str())
            .collect();
        assert_eq!(u_ids, vec!["effect_bg", "effect_fg", "video"]);
        assert!(atlas_vid
            .atlas_json
            .as_deref()
            .unwrap()
            .contains("\"no_video\":true"));
    }

    #[test]
    fn coordinator_nonblocking_status_version_ordering_and_idempotent_shutdown() {
        let spectrum = Arc::new(SpectrumHub::new());
        let data_dir =
            std::env::temp_dir().join(format!("canto_spout_coord_test_{}", std::process::id()));
        let mgr = SpoutManager::new(data_dir, spectrum, 29580);

        // 1. Initial status is immediately available without spawning GPU/WebView2
        let s0 = mgr.status_arc();
        assert!(!s0.running);
        assert!(!s0.master_enabled);
        assert_eq!(mgr.current_generation(), 0);

        // 2. Non-blocking bursts of event notifications never stall and preserve ordering
        mgr.notify_playback_active(true);
        mgr.set_effect_mode("machi");
        mgr.set_effect_transparent(true);
        mgr.set_effective_lyric_plane(CompositePlane::Back);
        mgr.notify_layout_editing_pulse();
        mgr.notify_video_stage_needed(true);
        mgr.notify_video_stage_needed(false);

        // 3. Versioned config updates reject out-of-order stale versions cleanly
        let mut cfg_v2 = SpoutRuntimeConfig::default();
        cfg_v2.board.sender_name = "Canto - Board V2".into();
        let mut cfg_v1 = SpoutRuntimeConfig::default();
        cfg_v1.board.sender_name = "Canto - Board STALE V1".into();

        mgr.enqueue_config_versioned(2, cfg_v2);
        mgr.enqueue_config_versioned(1, cfg_v1.clone());
        let st_sync = mgr.sync_barrier();
        let board_ch = st_sync
            .channels
            .iter()
            .find(|c| c.channel_id == "board")
            .unwrap();
        assert_eq!(board_ch.sender_name, "Canto - Board V2");

        // Even a barrier apply_config_versioned(1, stale) must NOT roll back V2!
        let st_stale = mgr.apply_config_versioned(1, cfg_v1).unwrap();
        let board_ch2 = st_stale
            .channels
            .iter()
            .find(|c| c.channel_id == "board")
            .unwrap();
        assert_eq!(board_ch2.sender_name, "Canto - Board V2");

        // 4. Explicit Stop & double Shutdown are strictly idempotent and clean
        let stop_cfg = SpoutRuntimeConfig {
            master_enabled: false,
            ..Default::default()
        };
        let st_stop = mgr.apply_config_versioned(3, stop_cfg).unwrap();
        assert!(!st_stop.running);

        mgr.shutdown();
        mgr.shutdown();
        assert!(!mgr.status().running);
        assert!(mgr.apply_config(SpoutRuntimeConfig::default()).is_err());
    }

    #[test]
    fn device_lost_generational_recovery_rebuilds_cleanly_without_suffix_collision_or_stale_retrigger()
    {
        use crate::webview_capture::DeviceRecoveryReason;
        use std::time::{Duration, Instant};

        let spectrum = Arc::new(SpectrumHub::new());
        let data_dir = std::env::temp_dir().join(format!(
            "canto_spout_recovery_test_{}",
            std::process::id()
        ));
        let mgr = SpoutManager::new(data_dir.clone(), spectrum, 29580);
        // Fast deterministic backoff for test (production uses [1000, 2000, 5000] ms)
        mgr.set_recovery_backoff_ms_for_test([50, 100, 200]);

        let unique_sender = format!("CantoTestRecovery_{}", std::process::id());
        let mut cfg = SpoutRuntimeConfig {
            master_enabled: true,
            ..Default::default()
        };
        cfg.stage_light.enabled = true;
        cfg.stage_light.width = 256;
        cfg.stage_light.height = 256;
        cfg.stage_light.sender_name = unique_sender.clone();

        let st0 = mgr.apply_config(cfg).expect("start stage_light runtime");
        assert!(st0.running);
        let gen0 = mgr.current_generation();
        assert!(gen0 >= 1);

        // Hold an Arc to generation 0's pipeline (simulating a late WGC / worker callback)
        let stale_gen0_gpu = mgr
            .active_shared_gpu_for_test()
            .expect("active SharedGpuPipeline");
        assert_eq!(stale_gen0_gpu.generation, gen0);

        // Wait until PureGpuLightWorker publishes at least one frame on gen0
        let wait_for_sender = |expected_name: &str| {
            let deadline = Instant::now() + Duration::from_secs(10);
            loop {
                let st = mgr.sync_barrier();
                if let Some(ch) = st.channels.iter().find(|c| c.channel_id == "stage_light") {
                    if ch.running && ch.frames_published > 0 {
                        assert_eq!(
                            ch.sender_name, expected_name,
                            "Sender name must remain exact without `_1` suffix collision"
                        );
                        return;
                    }
                }
                assert!(
                    Instant::now() < deadline,
                    "Timed out waiting for PureGpuLightWorker frame publish"
                );
                std::thread::sleep(Duration::from_millis(30));
            }
        };
        wait_for_sender(&unique_sender);

        // Trigger 3 consecutive simulated Device-Lost recoveries
        let mut prev_gen = gen0;
        for round in 1..=3u64 {
            assert!(
                mgr.trigger_device_lost_recovery(DeviceRecoveryReason::SimulatedFault),
                "round {round} should signal active generation"
            );
            let deadline = Instant::now() + Duration::from_secs(15);
            while mgr.recovery_count() < round {
                assert!(
                    Instant::now() < deadline,
                    "Timed out waiting for generational recovery round {round}"
                );
                std::thread::sleep(Duration::from_millis(25));
            }
            let next_gen = mgr.current_generation();
            assert!(
                next_gen > prev_gen,
                "generation must strictly increase after rebuild ({next_gen} > {prev_gen})"
            );
            prev_gen = next_gen;
            wait_for_sender(&unique_sender);
        }

        // Stale gen0 pipeline reporting DeviceLost MUST be ignored and MUST NOT trigger round 4!
        assert!(!stale_gen0_gpu.is_current_generation());
        assert!(!stale_gen0_gpu.report_device_lost(DeviceRecoveryReason::D3d11FenceDeviceLost));
        std::thread::sleep(Duration::from_millis(120));
        assert_eq!(mgr.recovery_count(), 3);
        assert_eq!(mgr.current_generation(), prev_gen);

        mgr.shutdown();
        let _ = std::fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn pure_gpu_light_worker_high_res_pacer_idle_throttle_and_cross_mode_share_handle_handoff() {
        use crate::protocol::get_shared_info;
        use std::time::{Duration, Instant};

        let spectrum = Arc::new(SpectrumHub::new());
        let data_dir = std::env::temp_dir().join(format!(
            "canto_spout_handoff_test_{}",
            std::process::id()
        ));
        let mgr = SpoutManager::new(data_dir.clone(), spectrum, 29580);

        let stage_name = format!("CantoTestHandoff_{}", std::process::id());
        let stage_bg_name = format!("{stage_name} BG");

        // 1. Start in Form C (`stage_composite_bg` = PureGpuLightWorker, 60 FPS playing)
        //    Note: put HUD items disabled so `stage_composite` itself doesn't require an HTTP server,
        //    only `stage_composite_bg` toggles cleanly between Form C (PureGpuLight) <-> Form D (Standby)!
        mgr.notify_playback_active(true);
        let mut cfg = SpoutRuntimeConfig {
            master_enabled: true,
            ..Default::default()
        };
        cfg.stage_composite.enabled = true;
        cfg.stage_composite.sender_name = stage_name.clone();
        cfg.stage_composite.width = 256;
        cfg.stage_composite.height = 256;
        cfg.stage_composite.target_fps = 60;
        cfg.composite_options.effect_layer_mode = CompositeEffectLayerMode::FgOnly;
        cfg.composite_options.include_effect = false;
        cfg.composite_options.include_effect_bg = Some(false);
        cfg.composite_options.include_effect_lyrics = Some(false);
        cfg.composite_options.include_board = false;
        cfg.composite_options.include_spectrum = false;
        cfg.composite_options.include_lyrics = false;
        cfg.composite_options.include_video = false;
        cfg.composite_options.include_stage_light = true;
        cfg.composite_options.plane_assignments.stage_light = CompositePlane::Back;

        let st_c = mgr.apply_config(cfg.clone()).expect("Form C apply_config");
        assert!(st_c.running);

        // Wait ~700ms so high-res timer publishes smoothly at ~60 FPS (must exceed old ~32 FPS jitter ceiling)
        let wait_deadline = Instant::now() + Duration::from_secs(5);
        let mut measured_fps = 0.0f32;
        while Instant::now() < wait_deadline {
            std::thread::sleep(Duration::from_millis(120));
            let st = mgr.sync_barrier();
            if let Some(bg) = st
                .channels
                .iter()
                .find(|c| c.channel_id == "stage_composite_bg")
            {
                if bg.frames_published >= 25 && bg.fps > 0.0 {
                    measured_fps = bg.fps;
                    break;
                }
            }
        }
        let is_software_warp = st_c
            .active_adapter
            .as_ref()
            .is_some_and(|a| a.vendor_id == 0x1414);
        let min_expected_fps = if is_software_warp { 8.0 } else { 42.0 };
        assert!(
            measured_fps >= min_expected_fps,
            "High-resolution waitable timer should exceed {min_expected_fps} fps (measured {measured_fps:.1} fps, warp={is_software_warp})"
        );

        let handle_form_c = get_shared_info(&stage_bg_name)
            .expect("Form C sender info")
            .share_handle;

        // 2. Verify idle low-power throttling (2 FPS when playback stops)
        mgr.notify_playback_active(false);
        let st_idle_start = mgr.sync_barrier();
        let frames_before = st_idle_start
            .channels
            .iter()
            .find(|c| c.channel_id == "stage_composite_bg")
            .unwrap()
            .frames_published;
        std::thread::sleep(Duration::from_millis(650));
        let st_idle_end = mgr.sync_barrier();
        let frames_after = st_idle_end
            .channels
            .iter()
            .find(|c| c.channel_id == "stage_composite_bg")
            .unwrap()
            .frames_published;
        let idle_delta = frames_after.saturating_sub(frames_before);
        assert!(
            idle_delta <= 6,
            "Idle 2fps PureGpuLightWorker should publish <=6 frames in 650ms (got {idle_delta})"
        );

        // 3. Transition Form C (`PureGpuLightWorker`) -> Form D (`StandbySenderSlot` inside WebViewCaptureHost)
        let mut cfg_standby = cfg.clone();
        cfg_standby.composite_options.include_stage_light = false;
        let _ = mgr
            .apply_config(cfg_standby)
            .expect("Form C -> Form D handoff");
        let handle_form_d = get_shared_info(&stage_bg_name)
            .expect("Form D sender info")
            .share_handle;
        assert_eq!(
            handle_form_d, handle_form_c,
            "PureGpuLightWorker -> StandbySenderSlot MUST preserve exact DX11 shareHandle!"
        );

        // 4. Transition Form D (`StandbySenderSlot`) -> Form C (`PureGpuLightWorker`)
        mgr.notify_playback_active(true);
        let _ = mgr.apply_config(cfg).expect("Form D -> Form C handoff");
        let handle_back_to_c = get_shared_info(&stage_bg_name)
            .expect("Form C restored sender info")
            .share_handle;
        assert_eq!(
            handle_back_to_c, handle_form_c,
            "StandbySenderSlot -> PureGpuLightWorker MUST preserve exact DX11 shareHandle!"
        );

        mgr.shutdown();
        let _ = std::fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn partial_reconcile_failure_excludes_failed_surfaces_and_signals_recovery_retry() {
        use std::collections::{HashMap, HashSet};
        use crate::manager::imp;
        use crate::webview_capture::{
            OffscreenHostMode, ReconcileResult, StandbySenderSpec, SurfacePlanSpec,
        };
        use crate::PostFxParams;

        let make_surface = |id: &str| SurfacePlanSpec {
            surface_id: id.to_string(),
            base_url: "http://127.0.0.1:29580/overlay.html".to_string(),
            initial_url: "http://127.0.0.1:29580/overlay.html".to_string(),
            atlas_json: None,
            width: 128,
            height: 128,
            muted: true,
            host_mode: OffscreenHostMode::DwmCloaked,
            outputs: Vec::new(),
        };
        let make_standby = |id: &str| StandbySenderSpec {
            channel_id: id.to_string(),
            sender_name: format!("CantoTest_{id}"),
            width: 128,
            height: 128,
            test_pattern: false,
            post_fx: PostFxParams::default(),
            framecount_policy: crate::types::FrameCountPolicy::FromRegistry,
        };

        let mut desired_surfaces = HashMap::new();
        desired_surfaces.insert("surf_ok".to_string(), make_surface("surf_ok"));
        desired_surfaces.insert("surf_failed".to_string(), make_surface("surf_failed"));

        let mut desired_standby = HashMap::new();
        desired_standby.insert("sb_ok".to_string(), make_standby("sb_ok"));
        desired_standby.insert("sb_failed".to_string(), make_standby("sb_failed"));

        let mut res = ReconcileResult {
            first_error: Some("surf_failed: simulated error".into()),
            active_webview_count: 1,
            succeeded_surface_ids: HashSet::from(["surf_ok".to_string()]),
            succeeded_standby_ids: HashSet::from(["sb_ok".to_string()]),
        };

        let (active_surfaces, active_standby) = imp::filter_succeeded_reconcile_maps(
            desired_surfaces.clone(),
            desired_standby.clone(),
            &res,
        );
        assert_eq!(active_surfaces.len(), 1);
        assert!(active_surfaces.contains_key("surf_ok"));
        assert!(!active_surfaces.contains_key("surf_failed"));
        assert_eq!(active_standby.len(), 1);
        assert!(active_standby.contains_key("sb_ok"));
        assert!(!active_standby.contains_key("sb_failed"));

        assert!(
            !imp::recovery_error_is_clear(res.first_error.as_deref()),
            "Partial reconcile failure MUST NOT be treated as DeviceRecoveryRetry success"
        );

        // Once retry succeeds for all surfaces and standbys, full topology is recorded.
        res.succeeded_surface_ids.insert("surf_failed".to_string());
        res.succeeded_standby_ids.insert("sb_failed".to_string());
        res.first_error = None;
        let (active_surfaces_ok, active_standby_ok) =
            imp::filter_succeeded_reconcile_maps(desired_surfaces, desired_standby, &res);
        assert_eq!(active_surfaces_ok.len(), 2);
        assert_eq!(active_standby_ok.len(), 2);
        assert!(imp::recovery_error_is_clear(res.first_error.as_deref()));
    }
}
