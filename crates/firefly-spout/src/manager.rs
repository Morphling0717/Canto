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
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    use parking_lot::{Mutex, RwLock};
    use serde::Serialize;

    use crate::gpu_fx::{
        enumerate_gpu_adapters, probe_active_spout_senders, StageLightRenderParams,
    };
    use crate::protocol::{
        is_process_elevated, read_registry_framecount_enabled, SpoutSender,
        SPOUT_BATCH_MUTEX_WAIT_MS, SPOUT_MUTEX_WAIT_MS,
    };
    use crate::types::{
        compute_aspect_fit_dst_rect, sanitize_dimensions, sanitize_sender_name, CalibrationParams,
        CompositeEffectLayerMode, FrameCountPolicy, PostFxParams, SpoutChannelRuntimeConfig,
        SpoutEffectLayerMode, SpoutStageLightStyle,
    };
    use crate::webview_capture::{
        is_wgc_supported, CaptureHostPlan, OffscreenHostMode, OutputSlotSpec, SharedGpuPipeline,
        StageLightOverlaySpec, StandbySenderSpec, SurfacePlanSpec, SurfaceTelemetry,
        UnderlayLayerSpec, WebViewCaptureHost,
    };

    const VIDEO_STANDBY_COOLDOWN_SECS: u64 = 15;
    const LAYOUT_EDIT_BOOST_MS: u64 = 3_000;

    fn now_epoch_ms() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    #[derive(Clone)]
    struct StageLightParams {
        sender_name: String,
        width: u32,
        height: u32,
        target_fps: u32,
        test_pattern: bool,
        style: SpoutStageLightStyle,
        fx: PostFxParams,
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

    /// Dedicated zero-WebView2 pure-GPU Spout2 publisher for `Canto - Stage Light`.
    /// Renders directly into `SpoutSender::shared_rtv` (zero `output_tex`, zero `CopyResource`,
    /// zero per-frame `CreateRTV`, `< 0.1%` CPU, `< 2ms` latency).
    struct PureGpuLightWorker {
        stop: Arc<AtomicBool>,
        params: Arc<RwLock<StageLightParams>>,
        telemetry: Arc<Mutex<StageLightTelemetry>>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl PureGpuLightWorker {
        fn start(
            shared_gpu: Arc<SharedGpuPipeline>,
            spectrum: Arc<SpectrumHub>,
            external_spectrum: Option<Arc<SpectrumHub>>,
            cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
            initial: StageLightParams,
        ) -> Self {
            let stop = Arc::new(AtomicBool::new(false));
            let params = Arc::new(RwLock::new(initial.clone()));
            let telemetry = Arc::new(Mutex::new(StageLightTelemetry {
                sender_name: initial.sender_name.clone(),
                width: initial.width,
                height: initial.height,
                fps: 0.0,
                frames_published: 0,
                last_error: None,
            }));

            let t_stop = Arc::clone(&stop);
            let t_params = Arc::clone(&params);
            let t_tel = Arc::clone(&telemetry);

            let handle = std::thread::Builder::new()
                .name("canto-spout-stage-light".into())
                .spawn(move || {
                    let prim_sub = spectrum.subscribe();
                    let ext_sub = external_spectrum.map(|e| e.subscribe());
                    let start_time = Instant::now();
                    let mut sender_opt: Option<SpoutSender> = None;
                    let mut cur_name = String::new();
                    let mut cur_size = (0u32, 0u32);
                    let mut fps_start = Instant::now();
                    let mut fps_frames = 0u32;
                    let mut smooth_palette = *cover_palette.read();

                    while !t_stop.load(Ordering::Relaxed) {
                        let p = t_params.read().clone();
                        let (w, h) = sanitize_dimensions(p.width, p.height);
                        let target_fps = p.target_fps.clamp(15, 120);
                        let frame_budget = Duration::from_secs_f64(1.0 / (target_fps as f64));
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
                                                let _ = commit.finish();
                                                cur_size = (w, h);
                                            }
                                            Err(err) => {
                                                t_tel.lock().last_error = Some(err.to_string());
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
                                        Ok(commit) => {
                                            if commit.finish() {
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
                                        }
                                        Err(err) => {
                                            t_tel.lock().last_error = Some(err.to_string());
                                        }
                                    }
                                }
                            }
                        }

                        if let Some(rem) = frame_budget.checked_sub(tick_start.elapsed()) {
                            std::thread::sleep(rem);
                        }
                    }
                    drop(sender_opt);
                })
                .ok();

            Self {
                stop,
                params,
                telemetry,
                handle,
            }
        }

        fn update(&self, next: StageLightParams) {
            *self.params.write() = next;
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
            if let Some(h) = self.handle.take() {
                let _ = h.join();
            }
        }
    }

    struct HudCandidate {
        channel_id: String,
        widget: &'static str,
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

    struct ActiveSpoutRuntime {
        gpu_luid: u64,
        shared_gpu: Arc<SharedGpuPipeline>,
        webview_host: WebViewCaptureHost,
        active_surfaces: HashMap<String, SurfacePlanSpec>,
        active_standby: HashMap<String, StandbySenderSpec>,
        reused_effect_for_stage: bool,
        stage_light_worker: Option<PureGpuLightWorker>,
    }

    pub struct SpoutManager {
        data_dir: PathBuf,
        spectrum: Arc<SpectrumHub>,
        external_spectrum: RwLock<Option<Arc<SpectrumHub>>>,
        server_port: AtomicU16,
        is_playing: AtomicBool,
        video_stage_needed: AtomicBool,
        video_cooldown_until: Mutex<Option<Instant>>,
        effect_mode: RwLock<String>,
        effect_transparent: AtomicBool,
        /// Monotonic epoch-ms deadline for temporary 60fps drag-boost during Darkroom layout editing.
        layout_edit_boost_until_ms: AtomicU64,
        cover_palette: Arc<RwLock<[[f32; 3]; 3]>>,
        config: RwLock<SpoutRuntimeConfig>,
        runtime: Mutex<Option<ActiveSpoutRuntime>>,
        last_error: RwLock<Option<String>>,
        apply_seq: AtomicU64,
    }

    impl SpoutManager {
        pub fn new(data_dir: PathBuf, spectrum: Arc<SpectrumHub>, server_port: u16) -> Self {
            Self {
                data_dir,
                spectrum,
                external_spectrum: RwLock::new(None),
                server_port: AtomicU16::new(server_port),
                is_playing: AtomicBool::new(false),
                video_stage_needed: AtomicBool::new(false),
                video_cooldown_until: Mutex::new(None),
                effect_mode: RwLock::new("classic".to_string()),
                effect_transparent: AtomicBool::new(false),
                layout_edit_boost_until_ms: AtomicU64::new(0),
                cover_palette: Arc::new(RwLock::new([
                    [0.96, 0.72, 0.37],
                    [0.22, 0.74, 0.97],
                    [0.65, 0.55, 0.98],
                ])),
                config: RwLock::new(SpoutRuntimeConfig::default()),
                runtime: Mutex::new(None),
                last_error: RwLock::new(None),
                apply_seq: AtomicU64::new(0),
            }
        }

        pub fn set_external_spectrum(&self, ext: Arc<SpectrumHub>) {
            *self.external_spectrum.write() = Some(ext);
        }

        pub fn set_server_port(&self, port: u16) {
            self.server_port.store(port, Ordering::Relaxed);
        }

        pub fn set_cover_palette(&self, palette: [[f32; 3]; 3]) {
            *self.cover_palette.write() = palette;
        }

        pub fn set_track_palette_seed(&self, seed: &str) {
            if !seed.trim().is_empty() {
                *self.cover_palette.write() = palette_from_track_seed(seed);
            }
        }

        /// Track active Folia Effect PV mode (`classic`, `machi`, etc.) so `SplitBgFg` reuse for
        /// `Canto - Stage` automatically preserves `_stage_effect_underlay` for the 4 special
        /// modes (`machi`, `metaphor`, `nebbia`, `still`) and reuses `[effect_bg, effect_fg]`
        /// for all 14 orthogonal dual-layer modes.
        pub fn set_effect_mode(&self, mode: &str) {
            let trimmed = mode.trim();
            if trimmed.is_empty() {
                return;
            }
            let prev_special = is_split_bg_fg_special_mode(&self.effect_mode.read());
            let prev_fg_unsupported = is_fg_only_unsupported_mode(&self.effect_mode.read());
            let next_special = is_split_bg_fg_special_mode(trimmed);
            let next_fg_unsupported = is_fg_only_unsupported_mode(trimmed);
            *self.effect_mode.write() = trimmed.to_string();

            if prev_special != next_special || prev_fg_unsupported != next_fg_unsupported {
                let cfg = self.config.read().clone();
                if cfg.master_enabled
                    && cfg.stage_composite.enabled
                    && cfg.composite_options.include_effect
                {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        /// Track `overlay.effect.transparent` so `Full` `Canto - Stage` NEVER reuses opaque
        /// `effect_bg` when the user wants transparent Effect PV.
        pub fn set_effect_transparent(&self, transparent: bool) {
            let prev = self.effect_transparent.swap(transparent, Ordering::SeqCst);
            if prev != transparent {
                let cfg = self.config.read().clone();
                if cfg.master_enabled
                    && cfg.stage_composite.enabled
                    && cfg.composite_options.include_effect
                    && cfg.effect.enabled
                    && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        /// Renewable 3-second drag-boost pulse called while the user drags/resizes widgets in Darkroom
        /// `06 全包舞台`. Temporarily wakes idle 2fps `stage_composite` to full `target_fps` without
        /// creating overlapping timers or mutating persisted `target_fps`.
        pub fn notify_layout_editing_pulse(&self) {
            let now = now_epoch_ms();
            let prev_until = self
                .layout_edit_boost_until_ms
                .swap(now.saturating_add(LAYOUT_EDIT_BOOST_MS), Ordering::SeqCst);
            if now >= prev_until {
                let cfg = self.config.read().clone();
                if cfg.master_enabled && cfg.stage_composite.enabled && !self.is_playing.load(Ordering::Relaxed) {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        /// Restore `idle_low_power` back to 2fps once the 3-second layout drag-boost pulse expires.
        pub fn flush_expired_layout_boost(&self) {
            let until = self.layout_edit_boost_until_ms.load(Ordering::Relaxed);
            if until == 0 {
                return;
            }
            if now_epoch_ms() >= until
                && self
                    .layout_edit_boost_until_ms
                    .compare_exchange(until, 0, Ordering::SeqCst, Ordering::Relaxed)
                    .is_ok()
            {
                let cfg = self.config.read().clone();
                if cfg.master_enabled && cfg.stage_composite.enabled {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        fn is_video_surface_live(&self) -> bool {
            if self.video_stage_needed.load(Ordering::Relaxed) {
                return true;
            }
            let mut cd = self.video_cooldown_until.lock();
            if let Some(deadline) = *cd {
                if Instant::now() < deadline {
                    return true;
                }
                *cd = None;
            }
            false
        }

        /// Notify whether a Bilibili `video_stage` track is currently active or queued next.
        /// - When `true`: immediately pre-warms `Canto - Video`'s WebView2 on the exact same
        ///   persistent DX11 `shareHandle` (zero receiver disconnect!).
        /// - When `false`: starts a 15-second cooldown before returning `Canto - Video` to
        ///   zero-WebView2 / 0% GPU transparent standby (call `flush_expired_video_cooldown()`
        ///   after 15s to reclaim immediately even while minimized to tray).
        pub fn notify_video_stage_needed(&self, needed: bool) {
            let prev = self.video_stage_needed.swap(needed, Ordering::SeqCst);
            if needed {
                *self.video_cooldown_until.lock() = None;
                if !prev {
                    let cfg = self.config.read().clone();
                    if cfg.master_enabled && cfg.video.enabled {
                        let _ = self.reconcile_live_runtime(&cfg);
                    }
                }
            } else if prev {
                *self.video_cooldown_until.lock() =
                    Some(Instant::now() + Duration::from_secs(VIDEO_STANDBY_COOLDOWN_SECS));
            }
        }

        /// Immediately switch `video_stage_needed` without the 15s cooldown (used for deterministic
        /// tests or explicit stop).
        pub fn set_video_stage_needed_immediate(&self, needed: bool) {
            let was_live = self.is_video_surface_live();
            self.video_stage_needed.store(needed, Ordering::SeqCst);
            *self.video_cooldown_until.lock() = None;
            if was_live != needed {
                let cfg = self.config.read().clone();
                if cfg.master_enabled && cfg.video.enabled {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        /// Reclaim `Canto - Video`'s offscreen WebView2 back into zero-WebView2 persistent-handle
        /// standby once its 15-second cooldown expires.
        pub fn flush_expired_video_cooldown(&self) {
            if self.video_stage_needed.load(Ordering::Relaxed) {
                return;
            }
            let expired = {
                let mut cd = self.video_cooldown_until.lock();
                match *cd {
                    Some(deadline) if Instant::now() >= deadline => {
                        *cd = None;
                        true
                    }
                    _ => false,
                }
            };
            if expired {
                let cfg = self.config.read().clone();
                if cfg.master_enabled && cfg.video.enabled {
                    let _ = self.reconcile_live_runtime(&cfg);
                }
            }
        }

        fn build_host_plan(&self, cfg: &SpoutRuntimeConfig) -> (CaptureHostPlan, bool) {
            let port = self.server_port.load(Ordering::Relaxed);
            let playing = self.is_playing.load(Ordering::Relaxed);
            let layout_boost_active =
                now_epoch_ms() < self.layout_edit_boost_until_ms.load(Ordering::Relaxed);
            let video_live_now = self.is_video_surface_live();
            let effect_mode = self.effect_mode.read().clone();
            let effect_transparent = self.effect_transparent.load(Ordering::Relaxed);

            let mut surfaces: Vec<SurfacePlanSpec> = Vec::new();
            let mut standby: Vec<StandbySenderSpec> = Vec::new();
            let mut hud_candidates: Vec<HudCandidate> = Vec::new();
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

            let stage_wants_fg_only = cfg.stage_composite.enabled
                && cfg.composite_options.include_effect
                && cfg.composite_options.effect_layer_mode == CompositeEffectLayerMode::FgOnly;

            // 1. Standalone Effect channel (`Full` or `SplitBgFg`)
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
                        let bg_name = sanitize_sender_name(
                            &format!("{base_name} BG"),
                            "Canto - Effect BG",
                        );
                        let fg_name = sanitize_sender_name(
                            &format!("{base_name} FG"),
                            "Canto - Effect FG",
                        );

                        let bg_stage_light = if stage_wants_fg_only
                            && cfg.composite_options.include_stage_light
                            && !cfg.stage_light.enabled
                        {
                            Some(StageLightOverlaySpec {
                                style: cfg.stage_light_style,
                                insert_after_underlay_count: 0,
                                on_top_of_self: true,
                                opacity: 1.0,
                            })
                        } else {
                            None
                        };

                        let bg_base = format!(
                            "http://127.0.0.1:{port}/effect.html?spout=1&layer=bg&source={route}{demo_q}"
                        );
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
                                stage_light_overlay: bg_stage_light,
                            }],
                        });

                        let fg_base = format!(
                            "http://127.0.0.1:{port}/effect.html?spout=1&layer=fg&source={route}{demo_q}"
                        );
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

            // 2. Standalone BV Video Stage:
            //    - Zero-WebView2 persistent-handle standby when no BV video is active/queued (95%+ of stream!)
            //    - Wakes seamlessly onto the exact same DX11 shareHandle when a video is playing or queued!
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

            // 3. Single-channel `Canto - Stage` (or VTuber 2-Layer Sandwich `Canto - Effect BG` + `Canto - Stage`)
            if cfg.stage_composite.enabled {
                let (w, h) =
                    sanitize_dimensions(cfg.stage_composite.width, cfg.stage_composite.height);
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
                let mut underlays: Vec<UnderlayLayerSpec> = Vec::new();
                let mut stage_light_overlay: Option<StageLightOverlaySpec> = None;

                let (ew, eh) = sanitize_dimensions(cfg.effect.width, cfg.effect.height);
                let common_effect_match = cfg.effect.enabled
                    && aspect_matches_and_sharp(ew, eh, w, h)
                    && route_of(&cfg.effect) == route
                    && cfg.effect.demo_when_idle == cfg.stage_composite.demo_when_idle;

                match cfg.composite_options.effect_layer_mode {
                    CompositeEffectLayerMode::Full => {
                        let mut sl_insert_after = 0usize;
                        if cfg.composite_options.include_effect {
                            let can_reuse_full = common_effect_match
                                && cfg.effect_layer_mode == SpoutEffectLayerMode::Full;
                            // NEVER reuse opaque `effect_bg` when `overlay.effect.transparent == true`!
                            let can_reuse_split = common_effect_match
                                && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg
                                && !is_split_bg_fg_special_mode(&effect_mode)
                                && !effect_transparent;

                            if can_reuse_full {
                                reused_effect_for_stage = true;
                                underlays.push(UnderlayLayerSpec::full("effect"));
                                sl_insert_after = 1;
                            } else if can_reuse_split {
                                reused_effect_for_stage = true;
                                underlays.push(UnderlayLayerSpec::full("effect_bg"));
                                underlays.push(UnderlayLayerSpec::full("effect_fg"));
                                // Insert Stage Light ABOVE opaque `effect_bg` and BELOW `effect_fg`!
                                sl_insert_after = 1;
                            } else {
                                let base_url = format!(
                                    "http://127.0.0.1:{port}/effect.html?spout=1&source={route}{demo_q}"
                                );
                                surfaces.push(SurfacePlanSpec {
                                    surface_id: "_stage_effect_underlay".into(),
                                    initial_url: format!("{base_url}&fps={init_fps}"),
                                    base_url,
                                    atlas_json: None,
                                    width: w,
                                    height: h,
                                    muted: true,
                                    host_mode: OffscreenHostMode::OffscreenCoords,
                                    outputs: vec![OutputSlotSpec {
                                        channel_id: "_stage_effect_underlay".into(),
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
                                    }],
                                });
                                underlays.push(UnderlayLayerSpec::full("_stage_effect_underlay"));
                                sl_insert_after = 1;
                            }
                        }
                        if cfg.composite_options.include_stage_light {
                            stage_light_overlay = Some(StageLightOverlaySpec {
                                style: cfg.stage_light_style,
                                insert_after_underlay_count: sl_insert_after,
                                on_top_of_self: false,
                                opacity: 1.0,
                            });
                        }
                    }
                    CompositeEffectLayerMode::FgOnly => {
                        if cfg.composite_options.include_effect {
                            // 1. Back layer (`Canto - Effect BG`): only spawn automatically when
                            //    standalone `effect` (SplitBgFg) isn't already publishing it.
                            let standalone_publishes_bg = cfg.effect.enabled
                                && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg;
                            if !standalone_publishes_bg {
                                let bg_base = format!(
                                    "http://127.0.0.1:{port}/effect.html?spout=1&layer=bg&source={route}{demo_q}"
                                );
                                let bg_sl = if cfg.composite_options.include_stage_light {
                                    Some(StageLightOverlaySpec {
                                        style: cfg.stage_light_style,
                                        insert_after_underlay_count: 0,
                                        on_top_of_self: true,
                                        opacity: 1.0,
                                    })
                                } else {
                                    None
                                };
                                surfaces.push(SurfacePlanSpec {
                                    surface_id: "stage_effect_bg".into(),
                                    initial_url: format!("{bg_base}&fps={init_fps}"),
                                    base_url: bg_base,
                                    atlas_json: None,
                                    width: w,
                                    height: h,
                                    muted: true,
                                    host_mode: OffscreenHostMode::OffscreenCoords,
                                    outputs: vec![OutputSlotSpec {
                                        channel_id: "stage_effect_bg".into(),
                                        sender_name: "Canto - Effect BG".to_string(),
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
                                        underlay_channels: Vec::new(),
                                        stage_light_overlay: bg_sl,
                                    }],
                                });
                            }

                            // 2. Front transparent Effect FG underlay inside `Canto - Stage`
                            //    (gracefully skipped for `metaphor`/`nebbia`/`still`/`mod:*`).
                            if !is_fg_only_unsupported_mode(&effect_mode) {
                                let can_reuse_fg = common_effect_match
                                    && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg;
                                if can_reuse_fg {
                                    reused_effect_for_stage = true;
                                    underlays.push(UnderlayLayerSpec::full("effect_fg"));
                                } else {
                                    let fg_base = format!(
                                        "http://127.0.0.1:{port}/effect.html?spout=1&layer=fg&source={route}{demo_q}"
                                    );
                                    surfaces.push(SurfacePlanSpec {
                                        surface_id: "_stage_effect_fg_underlay".into(),
                                        initial_url: format!("{fg_base}&fps={init_fps}"),
                                        base_url: fg_base,
                                        atlas_json: None,
                                        width: w,
                                        height: h,
                                        muted: true,
                                        host_mode: OffscreenHostMode::OffscreenCoords,
                                        outputs: vec![OutputSlotSpec {
                                            channel_id: "_stage_effect_fg_underlay".into(),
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
                                        }],
                                    });
                                    underlays
                                        .push(UnderlayLayerSpec::full("_stage_effect_fg_underlay"));
                                }
                            }
                        } else if cfg.composite_options.include_stage_light {
                            stage_light_overlay = Some(StageLightOverlaySpec {
                                style: cfg.stage_light_style,
                                insert_after_underlay_count: 0,
                                on_top_of_self: false,
                                opacity: 1.0,
                            });
                        }
                    }
                }

                // Single-decoder Video texture reuse with aspect-preserving PiP / fullscreen dst_rect!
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
                    sender_name: sanitize_sender_name(
                        &cfg.stage_composite.sender_name,
                        "Canto - Stage",
                    ),
                    width: w,
                    height: h,
                    target_fps,
                    route: route.to_string(),
                    hud_only: cfg.composite_options.include_effect
                        && !cfg.composite_options.allow_lyrics_with_effect,
                    no_video: reuse_standalone_video,
                    demo_when_idle: cfg.stage_composite.demo_when_idle,
                    test_pattern: cfg.stage_composite.test_pattern,
                    idle_low_power: idle,
                    post_fx: cfg.stage_composite.fx,
                    underlay_channels: underlays,
                    stage_light_overlay,
                });
            }

            // 4. Standalone Board (HUD atlas candidate)
            if cfg.board.enabled {
                let (w, h) = sanitize_dimensions(cfg.board.width, cfg.board.height);
                hud_candidates.push(HudCandidate {
                    channel_id: "board".into(),
                    widget: "board",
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
                    sender_name: sanitize_sender_name(
                        &cfg.spectrum.sender_name,
                        "Canto - Spectrum",
                    ),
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

            // 7. Pack 2+ HUD candidates into `SpoutHudAtlas` (<= 4096x4096, 4px transparent gutter)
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
                        // Single tile bin -> emit direct standalone overlay surface (0 atlas wrapper overhead)
                        let tile = &bin.tiles[0];
                        if let Some(c) = by_id.remove(&tile.id) {
                            let hud_q = if c.hud_only { "&hud_only=1" } else { "" };
                            let no_vid_q = if c.no_video { "&no_video=1" } else { "" };
                            let demo_q = if c.demo_when_idle { "&demo=1" } else { "" };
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
                                "http://127.0.0.1:{port}/overlay.html?widget={}&spout=1{muted_q}{hud_q}{no_vid_q}&source={}{demo_q}",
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
                        // Multi-tile `SpoutHudAtlas` -> 1 WebView2 + 1 WGC session serves all tiles!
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
                        let initial_url =
                            format!("{base_url}&fps={max_init_fps}&atlas={encoded}");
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

            (CaptureHostPlan { surfaces, standby }, reused_effect_for_stage)
        }

        /// Reconcile an already-running `ActiveSpoutRuntime` against `cfg` using fast FX-only
        /// hot updates when topology is unchanged, or atomic `reconcile_plan` otherwise.
        fn reconcile_live_runtime(&self, cfg: &SpoutRuntimeConfig) -> Result<()> {
            let mut rt_slot = self.runtime.lock();
            let Some(rt) = rt_slot.as_mut() else {
                return Ok(());
            };
            self.reconcile_runtime_locked(rt, cfg);
            Ok(())
        }

        fn reconcile_runtime_locked(
            &self,
            rt: &mut ActiveSpoutRuntime,
            cfg: &SpoutRuntimeConfig,
        ) {
            let (plan, reused_effect) = self.build_host_plan(cfg);
            rt.reused_effect_for_stage = reused_effect;

            // Enable Rust `SpectrumHub` subscription on `SharedGpuPipeline` ONLY when any
            // WebView channel uses `bass_chromatic > 0` or inline GPU `stage_light_overlay`!
            let any_audio_fx = plan.surfaces.iter().any(|s| {
                s.outputs.iter().any(|o| {
                    o.publish_spout
                        && (o.post_fx.bass_chromatic > 1e-4 || o.stage_light_overlay.is_some())
                })
            });
            let ext_hub = self.external_spectrum.read().clone();
            rt.shared_gpu.set_audio_reactive_enabled(
                any_audio_fx,
                &self.spectrum,
                ext_hub.as_ref(),
            );

            // Fast-path: check if topology (surface IDs, URLs, dimensions, atlas JSON, slot rects,
            // underlay channel IDs, sender names, and standby set) is 100% unchanged and ONLY
            // FX/FPS/idle/test/underlay-dst-rect/stage-light-overlay changed!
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

            if topology_identical {
                for s in &plan.surfaces {
                    if let Some(prev) = rt.active_surfaces.get(&s.surface_id) {
                        for (old_o, new_o) in prev.outputs.iter().zip(s.outputs.iter()) {
                            let underlays_changed =
                                old_o.underlay_channels != new_o.underlay_channels;
                            let sl_changed =
                                old_o.stage_light_overlay != new_o.stage_light_overlay;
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
                                    underlays_changed
                                        .then(|| new_o.underlay_channels.clone()),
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

                match rt.webview_host.reconcile_plan(plan) {
                    Ok(res) => {
                        rt.active_surfaces = surfaces_map;
                        rt.active_standby = standby_map;
                        *self.last_error.write() = res.first_error;
                    }
                    Err(err) => {
                        tracing::error!(%err, "Spout2 reconcile_plan failed");
                        *self.last_error.write() = Some(err.to_string());
                    }
                }
            }

            // Reconcile pure-GPU `stage_light` worker (zero WebView2!)
            if cfg.stage_light.enabled {
                let p = StageLightParams {
                    sender_name: sanitize_sender_name(
                        &cfg.stage_light.sender_name,
                        "Canto - Stage Light",
                    ),
                    width: cfg.stage_light.width,
                    height: cfg.stage_light.height,
                    target_fps: cfg.stage_light.target_fps,
                    test_pattern: cfg.stage_light.test_pattern,
                    style: cfg.stage_light_style,
                    fx: cfg.stage_light.fx,
                };
                if let Some(worker) = rt.stage_light_worker.as_ref() {
                    worker.update(p);
                } else {
                    rt.stage_light_worker = Some(PureGpuLightWorker::start(
                        Arc::clone(&rt.shared_gpu),
                        Arc::clone(&self.spectrum),
                        self.external_spectrum.read().clone(),
                        Arc::clone(&self.cover_palette),
                        p,
                    ));
                }
            } else {
                rt.stage_light_worker = None;
            }
        }

        /// Reconcile live Spout2 channels, GPU pipeline, and WebView2 host against `cfg`.
        pub fn apply_config(&self, cfg: SpoutRuntimeConfig) -> Result<SpoutStatusSnapshot> {
            let mut rt_slot = self.runtime.lock();
            if rt_slot.is_some()
                && cfg.master_enabled
                && cfg.any_channel_enabled()
                && *self.config.read() == cfg
            {
                drop(rt_slot);
                return Ok(self.status());
            }

            let _seq = self.apply_seq.fetch_add(1, Ordering::SeqCst);
            *self.config.write() = cfg.clone();

            if !cfg.master_enabled || !cfg.any_channel_enabled() {
                if let Some(old) = rt_slot.take() {
                    tracing::info!("Spout2 master disabled or all channels off; releasing GPU & WebView2 resources");
                    drop(old.stage_light_worker);
                    old.webview_host.shutdown();
                }
                *self.last_error.write() = None;
                drop(rt_slot);
                return Ok(self.status());
            }

            let need_new_runtime = match rt_slot.as_ref() {
                None => true,
                Some(rt) => {
                    if let Some(desired_luid) = cfg.gpu_adapter_luid {
                        rt.gpu_luid != desired_luid
                    } else {
                        false
                    }
                }
            };

            if need_new_runtime {
                if let Some(old) = rt_slot.take() {
                    tracing::info!("Switching Spout2 DXGI GPU adapter; recreating runtime");
                    drop(old.stage_light_worker);
                    old.webview_host.shutdown();
                }

                let shared_gpu = match SharedGpuPipeline::new_with_palette(
                    cfg.gpu_adapter_luid,
                    Arc::clone(&self.cover_palette),
                ) {
                    Ok(g) => g,
                    Err(err) => {
                        *self.last_error.write() = Some(err.to_string());
                        return Err(err);
                    }
                };
                let udf = self.data_dir.join("spout_webview2");
                let webview_host = match WebViewCaptureHost::start(Arc::clone(&shared_gpu), udf) {
                    Ok(h) => h,
                    Err(err) => {
                        *self.last_error.write() = Some(err.to_string());
                        return Err(err);
                    }
                };
                let gpu_luid = shared_gpu.gpu.adapter_info().luid;
                *rt_slot = Some(ActiveSpoutRuntime {
                    gpu_luid,
                    shared_gpu,
                    webview_host,
                    active_surfaces: HashMap::new(),
                    active_standby: HashMap::new(),
                    reused_effect_for_stage: false,
                    stage_light_worker: None,
                });
            }

            if let Some(rt) = rt_slot.as_mut() {
                self.reconcile_runtime_locked(rt, &cfg);
            }

            drop(rt_slot);
            Ok(self.status())
        }

        /// Update idle/playing state so silent channels automatically drop both WebView2 rAF AND
        /// WGC publishing to 2fps low-power mode, waking immediately at full FPS on playback.
        pub fn notify_playback_active(&self, playing: bool) {
            let prev = self.is_playing.swap(playing, Ordering::SeqCst);
            if prev == playing {
                return;
            }
            let cfg = self.config.read().clone();
            if !cfg.master_enabled {
                return;
            }
            let _ = self.reconcile_live_runtime(&cfg);
        }

        /// Return complete live Spout2 telemetry snapshot for UI & diagnostics.
        pub fn status(&self) -> SpoutStatusSnapshot {
            // Opportunistically reclaim expired video cooldown & layout drag-boost when status is polled
            self.flush_expired_video_cooldown();
            self.flush_expired_layout_boost();

            let cfg = self.config.read().clone();
            let rt_slot = self.runtime.lock();

            let mut tel_map: HashMap<String, SurfaceTelemetry> = HashMap::new();
            let mut active_adapter = None;
            let mut active_webview_count = 0usize;
            let mut reused_effect = false;
            let mut light_tel: Option<StageLightTelemetry> = None;

            if let Some(rt) = rt_slot.as_ref() {
                active_adapter = Some(rt.shared_gpu.gpu.adapter_info().clone());
                active_webview_count = rt.webview_host.active_surface_count();
                reused_effect = rt.reused_effect_for_stage;
                for t in rt.webview_host.telemetry() {
                    tel_map.insert(t.channel_id.clone(), t);
                }
                light_tel = rt.stage_light_worker.as_ref().map(|w| w.telemetry());
            }

            let mut channels = Vec::new();
            let push_wv = |channels: &mut Vec<SpoutChannelStatus>,
                           id: &str,
                           ch_cfg: &SpoutChannelRuntimeConfig,
                           fallback_name: &str,
                           reused: bool| {
                let t = tel_map.get(id);
                let (w, h) = sanitize_dimensions(ch_cfg.width, ch_cfg.height);
                channels.push(SpoutChannelStatus {
                    channel_id: id.to_string(),
                    sender_name: t
                        .map(|x| x.sender_name.clone())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| sanitize_sender_name(&ch_cfg.sender_name, fallback_name)),
                    enabled: ch_cfg.enabled,
                    running: t.is_some(),
                    width: t.map(|x| x.width).unwrap_or(w),
                    height: t.map(|x| x.height).unwrap_or(h),
                    fps: t.map(|x| x.fps).unwrap_or(0.0),
                    frames_published: t.map(|x| x.frames_published).unwrap_or(0),
                    uses_webview: t.map(|x| x.uses_webview).unwrap_or(true),
                    reused_effect_surface: reused,
                    last_error: t.and_then(|x| x.last_error.clone()),
                });
            };

            push_wv(
                &mut channels,
                "stage_composite",
                &cfg.stage_composite,
                "Canto - Stage",
                reused_effect,
            );
            // When VTuber 2-Layer Sandwich (`FgOnly`) auto-spawns `Canto - Effect BG`, surface its
            // live telemetry in the channel status list so users see exact 2-sender status!
            if tel_map.contains_key("stage_effect_bg")
                || (cfg.stage_composite.enabled
                    && cfg.composite_options.include_effect
                    && cfg.composite_options.effect_layer_mode == CompositeEffectLayerMode::FgOnly
                    && !(cfg.effect.enabled && cfg.effect_layer_mode == SpoutEffectLayerMode::SplitBgFg))
            {
                let mut bg_virtual = cfg.stage_composite.clone();
                bg_virtual.sender_name = "Canto - Effect BG".to_string();
                push_wv(
                    &mut channels,
                    "stage_effect_bg",
                    &bg_virtual,
                    "Canto - Effect BG",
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

            // Stage Light (pure GPU, zero WebView2!)
            let (lw, lh) = sanitize_dimensions(cfg.stage_light.width, cfg.stage_light.height);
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
                supported: is_wgc_supported(),
                master_enabled: cfg.master_enabled,
                running: rt_slot.is_some(),
                active_adapter,
                active_webview_count,
                active_sender_count,
                is_elevated_admin: is_process_elevated(),
                framecount_registry_enabled: read_registry_framecount_enabled(),
                channels,
                last_error: self.last_error.read().clone(),
            }
        }

        pub fn list_gpu_adapters(&self) -> Vec<GpuAdapterInfo> {
            enumerate_gpu_adapters().unwrap_or_default()
        }

        /// Probe live Spout2 senders across the OS without holding `shared_gpu.lock`
        /// (`ID3D11Device::OpenSharedResource` is natively thread-safe and never touches
        /// `ID3D11DeviceContext`, so opening diagnostics never stalls live 60fps Spout frames).
        pub fn list_active_senders(&self) -> Vec<ExternalSpoutSenderInfo> {
            let shared_opt = {
                let rt_slot = self.runtime.lock();
                rt_slot.as_ref().map(|rt| Arc::clone(&rt.shared_gpu))
            };
            if let Some(shared) = shared_opt {
                probe_active_spout_senders(Some(&shared.gpu))
            } else {
                let luid = self.config.read().gpu_adapter_luid;
                let probe_gpu = crate::gpu_fx::GpuContext::new(luid).ok();
                probe_active_spout_senders(probe_gpu.as_ref())
            }
        }

        /// Cleanly release all Spout2 senders, shared memory maps, mutexes, and offscreen WebView2s.
        pub fn shutdown(&self) {
            let mut rt_slot = self.runtime.lock();
            if let Some(old) = rt_slot.take() {
                tracing::info!("Shutting down SpoutManager cleanly");
                drop(old.stage_light_worker);
                old.webview_host.shutdown();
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

        pub fn set_external_spectrum(&self, _ext: Arc<SpectrumHub>) {}
        pub fn set_server_port(&self, _port: u16) {}
        pub fn set_cover_palette(&self, _palette: [[f32; 3]; 3]) {}
        pub fn set_track_palette_seed(&self, _seed: &str) {}
        pub fn set_effect_mode(&self, _mode: &str) {}
        pub fn set_effect_transparent(&self, _transparent: bool) {}
        pub fn notify_layout_editing_pulse(&self) {}
        pub fn flush_expired_layout_boost(&self) {}
        pub fn notify_video_stage_needed(&self, _needed: bool) {}
        pub fn set_video_stage_needed_immediate(&self, _needed: bool) {}
        pub fn flush_expired_video_cooldown(&self) {}

        pub fn apply_config(&self, cfg: SpoutRuntimeConfig) -> Result<SpoutStatusSnapshot> {
            *self.config.write() = cfg;
            Ok(self.status())
        }

        pub fn notify_playback_active(&self, _playing: bool) {}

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
