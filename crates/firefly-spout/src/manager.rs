//! High-level multi-channel Spout2 orchestrator (`SpoutManager`).
//!
//! Lazily initializes the shared DX11 `SharedGpuPipeline` and offscreen `WebViewCaptureHost`
//! ONLY when `master_enabled && any_channel_enabled`, keeping idle VRAM/GPU cost strictly zero.
//! Handles GPU LUID switching, automatic Effect WebView2 reuse between `Canto - Stage` and
//! `Canto - Effect`, idle low-power pacing, live telemetry, and clean shutdown.

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Result;
use firefly_audiocap::SpectrumHub;

use crate::types::{
    ExternalSpoutSenderInfo, GpuAdapterInfo, SpoutChannelStatus, SpoutRuntimeConfig,
    SpoutStatusSnapshot,
};

#[cfg(windows)]
mod imp {
    use super::*;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
    use std::time::{Duration, Instant};

    use parking_lot::{Mutex, RwLock};

    use crate::gpu_fx::{
        enumerate_gpu_adapters, probe_active_spout_senders, StageLightRenderParams,
    };
    use crate::protocol::{is_process_elevated, read_registry_framecount_enabled, SpoutSender};
    use crate::types::{
        sanitize_dimensions, sanitize_sender_name, CalibrationParams, FrameCountPolicy,
        PostFxParams, SpoutChannelRuntimeConfig, SpoutEffectLayerMode, SpoutStageLightStyle,
    };
    use crate::webview_capture::{
        is_wgc_supported, OffscreenHostMode, SharedGpuPipeline, SurfaceTelemetry,
        WebViewCaptureHost, WebViewSurfaceSpec,
    };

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
    /// Reads live 5-band FFT & beat pulses directly from Rust `SpectrumHub` (`< 0.1%` CPU, `< 3ms` latency).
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
                    let mut output_tex = None;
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
                                // Gentle idle concert breathing when no music is playing
                                let t = start_time.elapsed().as_secs_f32();
                                let breathe = 0.14 + 0.08 * (t * 0.9).sin();
                                (breathe, 0.12, breathe * 0.9, 0.10, 0.14, 0.05, 0.04)
                            };

                        {
                            let _guard = shared_gpu.lock.lock();
                            let need_recreate = sender_opt.is_none() || cur_name != p.sender_name;
                            if need_recreate {
                                sender_opt = None;
                                match SpoutSender::create(
                                    shared_gpu.gpu.device().clone(),
                                    shared_gpu.gpu.context().clone(),
                                    &p.sender_name,
                                    w,
                                    h,
                                    FrameCountPolicy::FromRegistry,
                                ) {
                                    Ok(snd) => {
                                        cur_name = p.sender_name.clone();
                                        cur_size = (w, h);
                                        t_tel.lock().sender_name = snd.name().to_string();
                                        t_tel.lock().last_error = None;
                                        sender_opt = Some(snd);
                                    }
                                    Err(err) => {
                                        t_tel.lock().last_error = Some(err.to_string());
                                    }
                                }
                            } else if cur_size != (w, h) {
                                if let Some(snd) = sender_opt.as_mut() {
                                    if let Err(err) = snd.resize(w, h) {
                                        t_tel.lock().last_error = Some(err.to_string());
                                    } else {
                                        cur_size = (w, h);
                                    }
                                }
                            }

                            let need_tex = output_tex.is_none() || cur_size != (w, h);
                            if need_tex {
                                output_tex = shared_gpu.gpu.create_render_texture(w, h).ok();
                            }

                            if let (Some(snd), Some(tex)) = (sender_opt.as_mut(), output_tex.as_ref())
                            {
                                let elapsed_secs = start_time.elapsed().as_secs_f32();
                                let render_res = if p.test_pattern {
                                    shared_gpu.fx.render_calibration(
                                        shared_gpu.gpu.device(),
                                        shared_gpu.gpu.context(),
                                        tex,
                                        CalibrationParams {
                                            alpha_mode: p.fx.alpha_mode,
                                            flip_y: p.fx.flip_y,
                                            gamma: p.fx.gamma,
                                            time_secs: elapsed_secs,
                                        },
                                    )
                                } else {
                                    shared_gpu.fx.render_stage_light(
                                        shared_gpu.gpu.device(),
                                        shared_gpu.gpu.context(),
                                        tex,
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
                                };
                                match render_res.and_then(|()| snd.send_texture(tex)) {
                                    Ok(true) => {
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
                                    Ok(false) => {}
                                    Err(err) => {
                                        t_tel.lock().last_error = Some(err.to_string());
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

    struct ActiveSpoutRuntime {
        gpu_luid: u64,
        shared_gpu: Arc<SharedGpuPipeline>,
        webview_host: WebViewCaptureHost,
        active_surfaces: HashMap<String, WebViewSurfaceSpec>,
        reused_effect_for_stage: bool,
        stage_light_worker: Option<PureGpuLightWorker>,
    }

    pub struct SpoutManager {
        data_dir: PathBuf,
        spectrum: Arc<SpectrumHub>,
        external_spectrum: RwLock<Option<Arc<SpectrumHub>>>,
        server_port: AtomicU16,
        is_playing: AtomicBool,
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

        fn build_surface_plan(
            &self,
            cfg: &SpoutRuntimeConfig,
        ) -> (Vec<WebViewSurfaceSpec>, bool) {
            let port = self.server_port.load(Ordering::Relaxed);
            let playing = self.is_playing.load(Ordering::Relaxed);
            let mut specs = Vec::new();
            let mut reused_effect_for_stage = false;

            let idle_for = |ch: &SpoutChannelRuntimeConfig| -> bool {
                !playing && !ch.demo_when_idle && !ch.test_pattern
            };

            let route_of = |ch: &SpoutChannelRuntimeConfig| -> &str {
                match ch.source_route.as_str() {
                    "internal" => "internal",
                    "wesing" => "wesing",
                    _ => "auto",
                }
            };

            // 1. Standalone Effect channel (`Full` or `SplitBgFg`)
            if cfg.effect.enabled {
                let (w, h) = sanitize_dimensions(cfg.effect.width, cfg.effect.height);
                let route = route_of(&cfg.effect);
                let demo_q = if cfg.effect.demo_when_idle {
                    "&demo=1"
                } else {
                    ""
                };
                match cfg.effect_layer_mode {
                    SpoutEffectLayerMode::Full => {
                        specs.push(WebViewSurfaceSpec {
                            channel_id: "effect".into(),
                            sender_name: sanitize_sender_name(
                                &cfg.effect.sender_name,
                                "Canto - Effect",
                            ),
                            url: format!(
                                "http://127.0.0.1:{port}/effect.html?spout=1&source={route}{demo_q}"
                            ),
                            width: w,
                            height: h,
                            target_fps: cfg.effect.target_fps.clamp(15, 120),
                            muted: true,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle_for(&cfg.effect),
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            host_mode: OffscreenHostMode::OffscreenCoords,
                            publish_spout: true,
                            composite_underlay_channel: None,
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
                        specs.push(WebViewSurfaceSpec {
                            channel_id: "effect_bg".into(),
                            sender_name: bg_name,
                            url: format!(
                                "http://127.0.0.1:{port}/effect.html?spout=1&layer=bg&source={route}{demo_q}"
                            ),
                            width: w,
                            height: h,
                            target_fps: cfg.effect.target_fps.clamp(15, 120),
                            muted: true,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle_for(&cfg.effect),
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            host_mode: OffscreenHostMode::OffscreenCoords,
                            publish_spout: true,
                            composite_underlay_channel: None,
                        });
                        specs.push(WebViewSurfaceSpec {
                            channel_id: "effect_fg".into(),
                            sender_name: fg_name,
                            url: format!(
                                "http://127.0.0.1:{port}/effect.html?spout=1&layer=fg&source={route}{demo_q}"
                            ),
                            width: w,
                            height: h,
                            target_fps: cfg.effect.target_fps.clamp(15, 120),
                            muted: true,
                            test_pattern: cfg.effect.test_pattern,
                            idle_low_power: idle_for(&cfg.effect),
                            post_fx: cfg.effect.fx,
                            framecount_policy: FrameCountPolicy::FromRegistry,
                            host_mode: OffscreenHostMode::OffscreenCoords,
                            publish_spout: true,
                            composite_underlay_channel: None,
                        });
                    }
                }
            }

            // 2. Single-channel `Canto - Stage` (optional 0.05ms GPU composite over Effect PV!)
            if cfg.stage_composite.enabled {
                let (w, h) =
                    sanitize_dimensions(cfg.stage_composite.width, cfg.stage_composite.height);
                let route = route_of(&cfg.stage_composite);
                let demo_q = if cfg.stage_composite.demo_when_idle {
                    "&demo=1"
                } else {
                    ""
                };

                let underlay_channel = if cfg.composite_options.include_effect {
                    let can_reuse = cfg.effect.enabled
                        && cfg.effect_layer_mode == SpoutEffectLayerMode::Full
                        && sanitize_dimensions(cfg.effect.width, cfg.effect.height) == (w, h)
                        && route_of(&cfg.effect) == route
                        && cfg.effect.demo_when_idle == cfg.stage_composite.demo_when_idle;

                    if can_reuse {
                        reused_effect_for_stage = true;
                        Some("effect".to_string())
                    } else {
                        specs.push(WebViewSurfaceSpec {
                            channel_id: "_stage_effect_underlay".into(),
                            sender_name: String::new(),
                            url: format!(
                                "http://127.0.0.1:{port}/effect.html?spout=1&source={route}{demo_q}"
                            ),
                            width: w,
                            height: h,
                            target_fps: cfg.stage_composite.target_fps.clamp(15, 120),
                            muted: true,
                            test_pattern: false,
                            idle_low_power: idle_for(&cfg.stage_composite),
                            post_fx: PostFxParams::default(),
                            framecount_policy: FrameCountPolicy::ForceDisabled,
                            host_mode: OffscreenHostMode::OffscreenCoords,
                            publish_spout: false,
                            composite_underlay_channel: None,
                        });
                        Some("_stage_effect_underlay".to_string())
                    }
                } else {
                    None
                };

                let hud_q = if cfg.composite_options.include_effect {
                    "&hud_only=1"
                } else {
                    ""
                };
                specs.push(WebViewSurfaceSpec {
                    channel_id: "stage_composite".into(),
                    sender_name: sanitize_sender_name(
                        &cfg.stage_composite.sender_name,
                        "Canto - Stage",
                    ),
                    url: format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=composite&spout=1&muted=1{hud_q}&source={route}{demo_q}"
                    ),
                    width: w,
                    height: h,
                    target_fps: cfg.stage_composite.target_fps.clamp(15, 120),
                    muted: true,
                    test_pattern: cfg.stage_composite.test_pattern,
                    idle_low_power: idle_for(&cfg.stage_composite),
                    post_fx: cfg.stage_composite.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    publish_spout: true,
                    composite_underlay_channel: underlay_channel,
                });
            }

            // 3. Standalone Board
            if cfg.board.enabled {
                let (w, h) = sanitize_dimensions(cfg.board.width, cfg.board.height);
                let route = route_of(&cfg.board);
                specs.push(WebViewSurfaceSpec {
                    channel_id: "board".into(),
                    sender_name: sanitize_sender_name(&cfg.board.sender_name, "Canto - Board"),
                    url: format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=board&spout=1&source={route}"
                    ),
                    width: w,
                    height: h,
                    target_fps: cfg.board.target_fps.clamp(15, 120),
                    muted: true,
                    test_pattern: cfg.board.test_pattern,
                    idle_low_power: false,
                    post_fx: cfg.board.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    publish_spout: true,
                    composite_underlay_channel: None,
                });
            }

            // 4. Standalone BV Video Stage (muted by default in Spout WebView2 to avoid double audio)
            if cfg.video.enabled {
                let (w, h) = sanitize_dimensions(cfg.video.width, cfg.video.height);
                specs.push(WebViewSurfaceSpec {
                    channel_id: "video".into(),
                    sender_name: sanitize_sender_name(&cfg.video.sender_name, "Canto - Video"),
                    url: format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=video&spout=1&muted=1"
                    ),
                    width: w,
                    height: h,
                    target_fps: cfg.video.target_fps.clamp(15, 120),
                    muted: true,
                    test_pattern: cfg.video.test_pattern,
                    idle_low_power: idle_for(&cfg.video),
                    post_fx: cfg.video.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    publish_spout: true,
                    composite_underlay_channel: None,
                });
            }

            // 5. Standalone Scrolling Lyrics
            if cfg.lyrics.enabled {
                let (w, h) = sanitize_dimensions(cfg.lyrics.width, cfg.lyrics.height);
                let route = route_of(&cfg.lyrics);
                let demo_q = if cfg.lyrics.demo_when_idle {
                    "&demo=1"
                } else {
                    ""
                };
                specs.push(WebViewSurfaceSpec {
                    channel_id: "lyrics".into(),
                    sender_name: sanitize_sender_name(&cfg.lyrics.sender_name, "Canto - Lyrics"),
                    url: format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=lyrics&spout=1&source={route}{demo_q}"
                    ),
                    width: w,
                    height: h,
                    target_fps: cfg.lyrics.target_fps.clamp(15, 120),
                    muted: true,
                    test_pattern: cfg.lyrics.test_pattern,
                    idle_low_power: idle_for(&cfg.lyrics),
                    post_fx: cfg.lyrics.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    publish_spout: true,
                    composite_underlay_channel: None,
                });
            }

            // 6. Standalone Audio Spectrum
            if cfg.spectrum.enabled {
                let (w, h) = sanitize_dimensions(cfg.spectrum.width, cfg.spectrum.height);
                let route = route_of(&cfg.spectrum);
                let demo_q = if cfg.spectrum.demo_when_idle {
                    "&demo=1"
                } else {
                    ""
                };
                specs.push(WebViewSurfaceSpec {
                    channel_id: "spectrum".into(),
                    sender_name: sanitize_sender_name(
                        &cfg.spectrum.sender_name,
                        "Canto - Spectrum",
                    ),
                    url: format!(
                        "http://127.0.0.1:{port}/overlay.html?widget=spectrum&spout=1&source={route}{demo_q}"
                    ),
                    width: w,
                    height: h,
                    target_fps: cfg.spectrum.target_fps.clamp(15, 120),
                    muted: true,
                    test_pattern: cfg.spectrum.test_pattern,
                    idle_low_power: idle_for(&cfg.spectrum),
                    post_fx: cfg.spectrum.fx,
                    framecount_policy: FrameCountPolicy::FromRegistry,
                    host_mode: OffscreenHostMode::OffscreenCoords,
                    publish_spout: true,
                    composite_underlay_channel: None,
                });
            }

            (specs, reused_effect_for_stage)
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

            // Check if we need to boot or switch GPU LUID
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

                let shared_gpu = match SharedGpuPipeline::new(cfg.gpu_adapter_luid) {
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
                    reused_effect_for_stage: false,
                    stage_light_worker: None,
                });
            }

            let Some(rt) = rt_slot.as_mut() else {
                drop(rt_slot);
                return Ok(self.status());
            };

            let (desired_specs, reused_effect) = self.build_surface_plan(&cfg);
            rt.reused_effect_for_stage = reused_effect;

            // Enable Rust `SpectrumHub` subscription on `SharedGpuPipeline` ONLY when any
            // WebView channel actually uses `bass_chromatic > 0` (0% audio DSP cost otherwise!).
            let any_bass_chromatic = desired_specs
                .iter()
                .any(|s| s.publish_spout && s.post_fx.bass_chromatic > 1e-4);
            let ext_hub = self.external_spectrum.read().clone();
            rt.shared_gpu.set_audio_reactive_enabled(
                any_bass_chromatic,
                &self.spectrum,
                ext_hub.as_ref(),
            );

            let desired_ids: HashSet<String> =
                desired_specs.iter().map(|s| s.channel_id.clone()).collect();
            let to_close: Vec<String> = rt
                .active_surfaces
                .keys()
                .filter(|k| !desired_ids.contains(*k))
                .cloned()
                .collect();
            for id in to_close {
                rt.webview_host.close_surface(&id);
                rt.active_surfaces.remove(&id);
            }

            let mut first_err: Option<String> = None;
            for spec in desired_specs {
                let fx_only_change = rt.active_surfaces.get(&spec.channel_id).is_some_and(|prev| {
                    prev.sender_name == spec.sender_name
                        && prev.url == spec.url
                        && prev.width == spec.width
                        && prev.height == spec.height
                        && prev.muted == spec.muted
                        && prev.publish_spout == spec.publish_spout
                        && prev.composite_underlay_channel == spec.composite_underlay_channel
                        && prev.host_mode == spec.host_mode
                });

                if fx_only_change {
                    rt.webview_host.update_fx(
                        &spec.channel_id,
                        spec.post_fx,
                        spec.test_pattern,
                        spec.idle_low_power,
                        spec.target_fps,
                    );
                    rt.active_surfaces.insert(spec.channel_id.clone(), spec);
                } else {
                    match rt.webview_host.upsert_surface(spec.clone()) {
                        Ok(_registered) => {
                            rt.active_surfaces.insert(spec.channel_id.clone(), spec);
                        }
                        Err(err) => {
                            tracing::error!(
                                channel = %spec.channel_id,
                                %err,
                                "Failed to upsert Spout2 WebView surface"
                            );
                            if first_err.is_none() {
                                first_err = Some(format!("{}: {err}", spec.channel_id));
                            }
                        }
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

            *self.last_error.write() = first_err;
            drop(rt_slot);
            Ok(self.status())
        }

        /// Update idle/playing state so silent channels automatically drop to 2fps low-power mode
        /// and wake immediately at full FPS the moment a song starts playing.
        pub fn notify_playback_active(&self, playing: bool) {
            let prev = self.is_playing.swap(playing, Ordering::SeqCst);
            if prev == playing {
                return;
            }
            let cfg = self.config.read().clone();
            if !cfg.master_enabled {
                return;
            }
            let mut rt_slot = self.runtime.lock();
            let Some(rt) = rt_slot.as_mut() else {
                return;
            };
            let (desired_specs, _) = self.build_surface_plan(&cfg);
            for spec in desired_specs {
                if rt.active_surfaces.contains_key(&spec.channel_id) {
                    rt.webview_host.update_fx(
                        &spec.channel_id,
                        spec.post_fx,
                        spec.test_pattern,
                        spec.idle_low_power,
                        spec.target_fps,
                    );
                    rt.active_surfaces.insert(spec.channel_id.clone(), spec);
                }
            }
        }

        /// Return complete live Spout2 telemetry snapshot for UI & diagnostics.
        pub fn status(&self) -> SpoutStatusSnapshot {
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
                    uses_webview: true,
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

        pub fn list_active_senders(&self) -> Vec<ExternalSpoutSenderInfo> {
            let rt_slot = self.runtime.lock();
            if let Some(rt) = rt_slot.as_ref() {
                let _g = rt.shared_gpu.lock.lock();
                probe_active_spout_senders(Some(&rt.shared_gpu.gpu))
            } else {
                drop(rt_slot);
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
