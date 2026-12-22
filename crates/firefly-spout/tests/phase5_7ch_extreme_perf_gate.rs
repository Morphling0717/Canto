//! Phase 5 Extreme 7-Channel Spout2 Performance & Pixel-Accuracy Verification Gate.
//!
//! Verifies end-to-end on real D3D11 GPU + WebView2 + WinRT WGC hardware:
//! 1. All 7 Spout2 channels enabled simultaneously (`Full` Effect mode):
//!    - All 7 senders live (`active_sender_count == 7`)
//!    - Only **2** offscreen WebView2s running (`effect` + `_hud_atlas_0`, down from 6!)
//!    - `Canto - Video` runs in zero-WebView2 transparent standby (`uses_webview == false`, 0% GPU)
//! 2. All 7 Spout2 channels enabled with `SplitBgFg` (8 Spout2 senders!):
//!    - Only **3** offscreen WebView2s running (`effect_bg` + `effect_fg` + `_hud_atlas_0`, down from 8!)
//!    - `stage_composite.reused_effect_surface == true` (no 3rd WebGL engine!)
//! 3. Special-mode fidelity safeguard (`machi`):
//!    - Switching to `machi` automatically preserves `_stage_effect_underlay` (`active_webview_count == 4`)
//!      so 3D street text in `Canto - Stage` never regresses, then returns to 3 on `classic`!
//! 4. Persistent-handle `Canto - Video` Standby <-> Live <-> Standby transitions:
//!    - DX11 `shareHandle` stays 100% identical across wake & sleep (zero receiver disconnect!)
//!    - Returning to standby clears texture back to pure transparent `(0,0,0,0)`!
//! 5. Real pixel readback across packed `SpoutHudAtlas` outputs (`stage_composite`, `board`, `lyrics`, `spectrum`),
//!    `effect_bg`, `effect_fg`, and `stage_light`.

#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use firefly_audiocap::SpectrumHub;
use firefly_spout::gpu_fx::GpuContext;
use firefly_spout::protocol::{get_shared_info, SpoutReceiver};
use firefly_spout::{
    FrameCountPolicy, SpoutAlphaMode, SpoutCompositeConfig, SpoutEffectLayerMode, SpoutManager,
    SpoutRuntimeConfig,
};
use parking_lot::RwLock;
use serde_json::{json, Value};
use tower_http::services::ServeDir;

#[derive(Clone)]
struct MockStageServer {
    effect_mode: Arc<RwLock<String>>,
    composite_opts: Arc<RwLock<SpoutCompositeConfig>>,
    port: u16,
    started_at: Instant,
}

impl MockStageServer {
    fn build_snapshot(&self) -> Value {
        let mode = self.effect_mode.read().clone();
        let comp = self.composite_opts.read().clone();
        let pos = 1.8 + (self.started_at.elapsed().as_secs_f64() % 18.0);
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        let overlay = json!({
            "theme": "cyber",
            "separate_video_source": true,
            "show_lyrics": true,
            "show_queue": true,
            "max_queue_items": 5,
            "card_width": 500,
            "scale": 1.3,
            "lyrics": {
                "theme": "stage_ribbon",
                "effect_style": "kinetic_slant",
                "word_motion": "float",
                "width": 1140,
                "scale": 1.0,
                "font_scale": 1.5,
                "accent_color": "#38bdf8",
                "text_color": "#f0f9ff"
            },
            "spectrum": {
                "style": "mirror",
                "width": 760,
                "height": 120,
                "bar_count": 32,
                "glow": true
            },
            "video": {
                "fill_canvas": true,
                "show_hud": true
            },
            "effect": {
                "mode": mode,
                "background_mode": "latent",
                "transparent": true,
                "is_daylight": false,
                "color_mode": "custom",
                "custom_primary_color": "#ffffff",
                "custom_accent_color": "#38bdf8",
                "custom_bg_color": "#0b1020",
                "opacity": 1.0,
                "audio_reactive": true,
                "static_mode": false,
                "render_scale": 1.0,
                "antialias": "auto",
                "font_weight": 700,
                "lyrics_font_scale": 1.15,
                "subtitle_font_scale": 1.0,
                "subtitle_content_mode": "translation",
                "subtitle_overlay_background": true,
                "show_now_playing_card": false,
                "mode_tunings": {}
            }
        });

        json!({
            "status": "playing",
            "now_playing": {
                "item": {
                    "id": "p5-extreme-track",
                    "media": {
                        "title": "群青",
                        "artist": "YOASOBI",
                        "artists": ["YOASOBI"],
                        "album": "THE BOOK 2",
                        "duration_secs": 248.0,
                        "cover": { "url": "" },
                        "media_kind": "audio",
                        "meta": { "provider": "netease", "identifier": "1472480890" }
                    },
                    "requester": { "uid": "10086", "name": "萤火虫观众", "is_admin": false, "guard_level": 3 },
                    "playback_mode": "audio_only",
                    "priority": "captain",
                    "requested_at_ms": now_ms,
                    "is_idle": false
                },
                "effective_mode": "audio_only",
                "duration_secs": 248.0,
                "position_secs": pos,
                "position_at_ms": now_ms,
                "lyrics": [
                    {
                        "lang": "orig",
                        "lines": [
                            {
                                "time": 0.5,
                                "end_time": 6.0,
                                "text": "ああ いつもの様に 過ぎる日々にあくびが出る",
                                "words": [
                                    { "start": 0.5, "duration": 1.2, "text": "ああ " },
                                    { "start": 1.7, "duration": 2.0, "text": "いつもの様に " },
                                    { "start": 3.7, "duration": 2.3, "text": "過ぎる日々にあくびが出る" }
                                ]
                            },
                            {
                                "time": 6.0,
                                "end_time": 12.0,
                                "text": "さんざめく夜 越え 今日も",
                                "words": [
                                    { "start": 6.0, "duration": 2.5, "text": "さんざめく夜 " },
                                    { "start": 8.5, "duration": 3.5, "text": "越え 今日も" }
                                ]
                            },
                            {
                                "time": 12.0,
                                "end_time": 22.0,
                                "text": "知らず知らず隠してた 本当の声を響かせてよ",
                                "words": [
                                    { "start": 12.0, "duration": 4.5, "text": "知らず知らず隠してた " },
                                    { "start": 16.5, "duration": 5.5, "text": "本当の声を響かせてよ" }
                                ]
                            }
                        ]
                    }
                ],
                "lyric_now": {
                    "now": { "time": 0.5, "end_time": 6.0, "text": "ああ いつもの様に 過ぎる日々にあくびが出る" },
                    "index": 0,
                    "total": 3,
                    "prev": [],
                    "next": [{ "time": 6.0, "end_time": 12.0, "text": "さんざめく夜 越え 今日も" }]
                },
                "lyric_trans": null,
                "lyric_roma": null
            },
            "queue": [
                {
                    "id": "p5-q1",
                    "media": {
                        "title": "アイドル",
                        "artist": "YOASOBI",
                        "artists": ["YOASOBI"],
                        "album": "THE BOOK 3",
                        "duration_secs": 213.0,
                        "cover": { "url": "" },
                        "media_kind": "audio",
                        "meta": { "provider": "netease", "identifier": "2034742057" }
                    },
                    "requester": { "uid": "2", "name": "星野爱", "is_admin": false, "guard_level": 2 },
                    "playback_mode": "audio_only",
                    "priority": "admiral",
                    "requested_at_ms": now_ms,
                    "is_idle": false
                }
            ],
            "idle_playlist": [],
            "config": {
                "server_port": self.port,
                "volume": 0.8,
                "muted": false,
                "lyric_offset_ms": 0,
                "video_playback_rate": 1.0,
                "video_audio_output": "desktop_preview",
                "diange": {
                    "enabled": true,
                    "song_commands": "点歌|点播",
                    "video_commands": "点视频",
                    "sources": {}
                },
                "qiege": { "enabled": true, "commands": "切歌", "vote_skip_threshold": 0 },
                "overlay": overlay,
                "spout": {
                    "master_enabled": true,
                    "composite_options": comp
                }
            }
        })
    }
}

async fn ws_stage(ws: WebSocketUpgrade, State(st): State<MockStageServer>) -> impl IntoResponse {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let snap = json!({ "event": "snapshot", "data": st.build_snapshot() });
        let _ = socket.send(Message::Text(snap.to_string().into())).await;
        let mut tick = tokio::time::interval(Duration::from_millis(250));
        loop {
            tokio::select! {
                _ = tick.tick() => {
                    let pos = 1.8 + (st.started_at.elapsed().as_secs_f64() % 18.0);
                    let ev = json!({
                        "event": "progress_tick",
                        "data": { "position_secs": pos, "duration_secs": 248.0 }
                    });
                    if socket.send(Message::Text(ev.to_string().into())).await.is_err() {
                        break;
                    }
                }
                msg = socket.recv() => {
                    if msg.is_none() { break; }
                }
            }
        }
    })
}

async fn ws_spectrum(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut tick = tokio::time::interval(Duration::from_millis(33));
        let mut step = 0u64;
        loop {
            tick.tick().await;
            step += 1;
            let t = (step as f64) * 0.033;
            let pulse = ((t * 2.4).sin().max(0.0).powi(2) * 230.0) as u8;
            let bands: Vec<u8> = (0..32)
                .map(|i| {
                    let wave = ((t * 4.0 + i as f64 * 0.3).sin() * 0.5 + 0.5) * 200.0;
                    (wave as u8).saturating_add(pulse / 4)
                })
                .collect();
            let frame = json!({
                "ts_ms": step * 33,
                "bands": bands,
                "rms": 165,
                "bass": 195,
                "low_mid": 140,
                "mid": 130,
                "vocal": 160,
                "treble": 125,
                "beat_pulse": pulse,
                "downbeat_pulse": pulse / 2,
                "beat_seq": step / 15,
                "downbeat_seq": step / 60,
                "vocal_onset_seq": step / 10,
                "peak_l": 190,
                "peak_r": 185,
                "active": true
            });
            if socket.send(Message::Text(frame.to_string().into())).await.is_err() {
                break;
            }
        }
    })
}

#[test]
#[ignore = "Live GPU + WebView2 7-channel extreme performance gate (run with --ignored --nocapture)"]
fn phase5_7ch_all_on_atlas_standby_and_split_reuse_gate() {
    let dist_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/dist");
    assert!(
        dist_dir.join("overlay.html").is_file() && dist_dir.join("effect.html").is_file(),
        "Run `pnpm build` in apps/desktop first!"
    );

    let rt = tokio::runtime::Runtime::new().unwrap();
    let effect_mode = Arc::new(RwLock::new("classic".to_string()));
    let composite_opts = Arc::new(RwLock::new(SpoutCompositeConfig::default()));

    let (port, _srv) = rt.block_on({
        let effect_mode = Arc::clone(&effect_mode);
        let composite_opts = Arc::clone(&composite_opts);
        let srv_dist = dist_dir.clone();
        async move {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let state = MockStageServer {
                effect_mode,
                composite_opts,
                port,
                started_at: Instant::now(),
            };
            let app = Router::new()
                .route(
                    "/api/snapshot",
                    get(|State(st): State<MockStageServer>| async move { Json(st.build_snapshot()) }),
                )
                .route("/api/effect-mods", get(|| async { Json(json!({ "mods": [] })) }))
                .route("/ws", get(ws_stage))
                .route("/ws/spectrum", get(ws_spectrum))
                .fallback_service(ServeDir::new(srv_dist))
                .with_state(state);
            let handle = tokio::spawn(async move {
                let _ = axum::serve(listener, app).await;
            });
            (port, handle)
        }
    });

    let pid = std::process::id();
    let data_dir = std::env::temp_dir().join(format!("canto_p5_extreme_{pid}"));
    let spectrum = Arc::new(SpectrumHub::new());
    let mgr = SpoutManager::new(data_dir.clone(), spectrum, port);
    mgr.set_effect_mode("classic");
    mgr.notify_playback_active(true);

    // =========================================================================
    // 1. ALL 7 CHANNELS ENABLED SIMULTANEOUSLY (Full Effect Mode)
    // =========================================================================
    let mut cfg = SpoutRuntimeConfig {
        master_enabled: true,
        effect_layer_mode: SpoutEffectLayerMode::Full,
        ..SpoutRuntimeConfig::default()
    };
    cfg.stage_composite.enabled = true;
    cfg.stage_composite.sender_name = format!("CantoP5Stage_{pid}");
    cfg.stage_composite.fx.alpha_mode = SpoutAlphaMode::Straight;
    cfg.effect.enabled = true;
    cfg.effect.sender_name = format!("CantoP5Effect_{pid}");
    cfg.effect.fx.alpha_mode = SpoutAlphaMode::Straight;
    cfg.stage_light.enabled = true;
    cfg.stage_light.sender_name = format!("CantoP5Light_{pid}");
    cfg.board.enabled = true;
    cfg.board.sender_name = format!("CantoP5Board_{pid}");
    cfg.lyrics.enabled = true;
    cfg.lyrics.sender_name = format!("CantoP5Lyrics_{pid}");
    cfg.spectrum.enabled = true;
    cfg.spectrum.sender_name = format!("CantoP5Spectrum_{pid}");
    cfg.video.enabled = true;
    cfg.video.sender_name = format!("CantoP5Video_{pid}");

    let st_full = mgr.apply_config(cfg.clone()).expect("apply 7ch Full");
    println!(
        "[7ch Full] senders={} webviews={}",
        st_full.active_sender_count, st_full.active_webview_count
    );
    assert_eq!(st_full.active_sender_count, 7, "All 7 senders must be running");
    assert_eq!(
        st_full.active_webview_count, 2,
        "7-ch Full MUST run only 2 WebView2s (effect + SpoutHudAtlas), NOT 6!"
    );

    let vid_st = st_full
        .channels
        .iter()
        .find(|c| c.channel_id == "video")
        .unwrap();
    assert!(vid_st.running, "Standby video channel must report running=true");
    assert!(
        !vid_st.uses_webview,
        "Standby video channel must report uses_webview=false when no video plays"
    );
    let vid_info_standby = get_shared_info(&vid_st.sender_name)
        .expect("Canto - Video SharedTextureInfo must be immediately registered in standby");
    assert_ne!(vid_info_standby.share_handle, 0);
    let persistent_video_handle = vid_info_standby.share_handle;

    // Verify standby video outputs crisp transparent (0,0,0,0) pixels
    let rx_gpu = GpuContext::new(st_full.active_adapter.as_ref().map(|a| a.luid)).unwrap();
    let mut rx_vid = SpoutReceiver::connect(
        rx_gpu.device().clone(),
        rx_gpu.context().clone(),
        &vid_st.sender_name,
        FrameCountPolicy::ForceDisabled,
    )
    .expect("Connect to standby Canto - Video");
    let standby_bgra = rx_vid.receive_bgra_bytes().unwrap().unwrap();
    assert!(
        standby_bgra.iter().all(|&b| b == 0),
        "Standby video shared texture must be pure transparent (0,0,0,0)"
    );

    // =========================================================================
    // 2. ALL 7 CHANNELS ENABLED IN `SplitBgFg` MODE (8 SPOUT2 SENDERS!)
    // =========================================================================
    cfg.effect_layer_mode = SpoutEffectLayerMode::SplitBgFg;
    let st_split = mgr.apply_config(cfg.clone()).expect("apply 7ch SplitBgFg");
    println!(
        "[7ch SplitBgFg classic] senders={} webviews={}",
        st_split.active_sender_count, st_split.active_webview_count
    );
    assert_eq!(st_split.active_sender_count, 8, "SplitBgFg 7-ch must expose 8 live senders");
    assert_eq!(
        st_split.active_webview_count, 3,
        "7-ch SplitBgFg (classic) MUST run only 3 WebView2s (effect_bg + effect_fg + SpoutHudAtlas), NOT 8!"
    );
    let stage_split = st_split
        .channels
        .iter()
        .find(|c| c.channel_id == "stage_composite")
        .unwrap();
    assert!(
        stage_split.reused_effect_surface,
        "stage_composite must reuse effect_bg + effect_fg without spawning a 3rd effect WebView2"
    );

    // Wait for WebView2 + WGC to settle and publish real frames across all 8 senders!
    std::thread::sleep(Duration::from_millis(4000));
    let st_live = mgr.status();
    for ch in &st_live.channels {
        let mut rx_vis = -1i64;
        if let Ok(mut rx) = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            &ch.sender_name,
            FrameCountPolicy::ForceDisabled,
        ) {
            if let Ok(Some(bgra)) = rx.receive_bgra_bytes() {
                rx_vis = bgra
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .filter(|p| p[3] >= 12)
                    .count() as i64;
            }
        }
        println!(
            "[7ch Live] {:<16} {}x{} fps={:>5.1} frames={:>4} webview={} reused={} vis_px={} err={:?}",
            ch.channel_id,
            ch.width,
            ch.height,
            ch.fps,
            ch.frames_published,
            ch.uses_webview,
            ch.reused_effect_surface,
            rx_vis,
            ch.last_error
        );
    }
    for ch_id in [
        "stage_composite",
        "board",
        "lyrics",
        "spectrum",
        "effect_bg",
        "effect_fg",
        "stage_light",
    ] {
        let ch = st_live
            .channels
            .iter()
            .find(|c| c.channel_id == ch_id)
            .expect(ch_id);
        assert!(
            ch.frames_published >= 15,
            "{ch_id} must actively publish frames (got {})",
            ch.frames_published
        );
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            &ch.sender_name,
            FrameCountPolicy::ForceDisabled,
        )
        .expect("SpoutReceiver connect");
        let bgra = rx.receive_bgra_bytes().unwrap().expect("bgra frame");
        let visible = bgra
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[3] >= 12)
            .count();
        assert!(visible > 200, "{ch_id} rendered blank (visible={visible})");

        if ch_id == "board" || ch_id == "lyrics" {
            let (w, h) = (ch.width, ch.height);
            let mut min_x = w;
            let mut min_y = h;
            let mut max_x = 0u32;
            let mut max_y = 0u32;
            for y in 0..h {
                for x in 0..w {
                    let a = bgra[((y * w + x) * 4 + 3) as usize];
                    if a >= 12 {
                        if x < min_x { min_x = x; }
                        if y < min_y { min_y = y; }
                        if x > max_x { max_x = x; }
                        if y > max_y { max_y = y; }
                    }
                }
            }
            let bw = max_x.saturating_sub(min_x) + 1;
            let bh = max_y.saturating_sub(min_y) + 1;
            println!(
                "[HiDPI Fill Check] {ch_id} tex={w}x{h} bbox=({min_x},{min_y})-({max_x},{max_y}) content={bw}x{bh}"
            );
            if ch_id == "board" {
                // HiDPI auto-fill must fill most of the 960x960 canvas width (not stay cramped at ~500px!)
                assert!(
                    bw >= 700,
                    "board HiDPI auto-fill width too small ({bw}px on {w}x{h})"
                );
                assert!(min_y >= 10, "board must not clip top edge (min_y={min_y})");
            }
            if ch_id == "lyrics" {
                // K-09 kinetic_slant giant watermark MUST NOT shoot out top edge (`y == 0`) or bottom edge (`y == h-1`)!
                assert!(
                    bw >= 1400,
                    "lyrics HiDPI auto-fill width too small ({bw}px on {w}x{h})"
                );
                assert!(
                    min_y >= 8 && max_y + 8 < h,
                    "kinetic_slant lyrics clipped at vertical edge! min_y={min_y} max_y={max_y} h={h}"
                );
            }
            if let Ok(dump_dir) = std::env::var("CANTO_SPOUT_DUMP_DIR") {
                let _ = std::fs::create_dir_all(&dump_dir);
                write_bgra_png(
                    &PathBuf::from(&dump_dir).join(format!("p5_{ch_id}_{w}x{h}_1to1.png")),
                    w,
                    h,
                    &bgra,
                );
            }
        }
    }

    // =========================================================================
    // 3. SPECIAL-MODE SAFEGUARD (`machi` preserves `_stage_effect_underlay`)
    // =========================================================================
    mgr.set_effect_mode("machi");
    let st_machi = mgr.sync_barrier();
    println!(
        "[7ch SplitBgFg machi] senders={} webviews={}",
        st_machi.active_sender_count, st_machi.active_webview_count
    );
    assert_eq!(
        st_machi.active_webview_count, 4,
        "Special 3D mode `machi` must automatically spawn `_stage_effect_underlay` (4 WebView2s) for 100% fidelity"
    );
    mgr.set_effect_mode("classic");
    let st_back = mgr.sync_barrier();
    assert_eq!(
        st_back.active_webview_count, 3,
        "Switching back to `classic` must immediately drop back to 3 WebView2s"
    );

    // =========================================================================
    // 4. `Canto - Video` STANDBY -> LIVE -> STANDBY PERSISTENT HANDLE CHECK
    // =========================================================================
    mgr.set_video_stage_needed_immediate(true);
    let st_vid_live = mgr.status();
    assert_eq!(st_vid_live.active_webview_count, 4, "Waking video adds 1 WebView2");
    let vid_live_ch = st_vid_live
        .channels
        .iter()
        .find(|c| c.channel_id == "video")
        .unwrap();
    assert!(vid_live_ch.uses_webview);
    let handle_when_live = get_shared_info(&vid_live_ch.sender_name)
        .unwrap()
        .share_handle;
    assert_eq!(
        handle_when_live, persistent_video_handle,
        "Waking Canto - Video from standby MUST preserve the EXACT same DX11 shareHandle!"
    );

    mgr.set_video_stage_needed_immediate(false);
    let st_vid_sleep = mgr.status();
    assert_eq!(
        st_vid_sleep.active_webview_count, 3,
        "Returning video to standby must reclaim its WebView2 cleanly"
    );
    let vid_sleep_ch = st_vid_sleep
        .channels
        .iter()
        .find(|c| c.channel_id == "video")
        .unwrap();
    assert!(!vid_sleep_ch.uses_webview);
    let handle_after_sleep = get_shared_info(&vid_sleep_ch.sender_name)
        .unwrap()
        .share_handle;
    assert_eq!(
        handle_after_sleep, persistent_video_handle,
        "Returning Canto - Video to standby MUST keep the EXACT same DX11 shareHandle!"
    );
    let cleared_bgra = rx_vid.receive_bgra_bytes().unwrap().unwrap();
    assert!(
        cleared_bgra.iter().all(|&b| b == 0),
        "Returning video to standby must clear texture back to pure transparent (0,0,0,0)"
    );

    // =========================================================================
    // 5. WGC CONSECUTIVE MULTI-FRAME NON-BLANK / NON-TEAR STRESS CHECK
    // =========================================================================
    for ch_id in ["stage_composite", "lyrics", "effect_bg", "effect_fg"] {
        let ch = st_live
            .channels
            .iter()
            .find(|c| c.channel_id == ch_id)
            .expect(ch_id);
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            &ch.sender_name,
            FrameCountPolicy::ForceDisabled,
        )
        .expect("SpoutReceiver consecutive connect");
        for sample_idx in 0..10 {
            let bgra = rx.receive_bgra_bytes().unwrap().expect("consecutive frame");
            let visible = bgra
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|p| p[3] >= 12)
                .count();
            assert!(
                visible > 200,
                "WGC consecutive sample #{sample_idx} on {ch_id} flashed blank (visible={visible})"
            );
            std::thread::sleep(Duration::from_millis(16));
        }
    }

    // =========================================================================
    // 6. PAUSED/IDLE STATIC CHANNEL INSTANT POST-FX SLIDER RESPONSE CHECK
    // =========================================================================
    mgr.notify_playback_active(false);
    std::thread::sleep(Duration::from_millis(150));
    let board_name = cfg.board.sender_name.clone();
    let mut rx_board = SpoutReceiver::connect(
        rx_gpu.device().clone(),
        rx_gpu.context().clone(),
        &board_name,
        FrameCountPolicy::ForceDisabled,
    )
    .expect("Connect to board for idle Post-FX check");
    let before_bgra = rx_board.receive_bgra_bytes().unwrap().unwrap();
    let luma_of = |buf: &[u8]| -> f64 {
        let mut sum = 0f64;
        let mut cnt = 0f64;
        for px in buf.as_chunks::<4>().0 {
            if px[3] >= 20 {
                sum += (px[0] as f64 + px[1] as f64 + px[2] as f64) / 3.0;
                cnt += 1.0;
            }
        }
        if cnt > 0.0 { sum / cnt } else { 0.0 }
    };
    let luma_before = luma_of(&before_bgra);

    // Drag Brightness up + Gamma up (`pow(rgb, 1/gamma)` brightens when gamma > 1.0) while paused
    // — must re-render immediately from persistent owned_capture_rt!
    cfg.board.fx.brightness = 1.75;
    cfg.board.fx.gamma = 1.6;
    let _ = mgr.apply_config(cfg.clone()).expect("apply paused board FX brighten");
    std::thread::sleep(Duration::from_millis(200));
    let after_bgra = rx_board.receive_bgra_bytes().unwrap().unwrap();
    let luma_after = luma_of(&after_bgra);
    println!(
        "[Idle Static FX] board luma before={luma_before:.2} brighten={luma_after:.2} (brightness=1.75, gamma=1.6)"
    );
    assert!(
        luma_after > luma_before + 15.0,
        "Paused static board Post-FX slider must immediately brighten output from owned_capture_rt (before={luma_before:.2}, brighten={luma_after:.2})"
    );

    // Drag Brightness down + Gamma down while paused — must immediately darken!
    cfg.board.fx.brightness = 0.5;
    cfg.board.fx.gamma = 0.6;
    let _ = mgr.apply_config(cfg.clone()).expect("apply paused board FX darken");
    std::thread::sleep(Duration::from_millis(200));
    let dark_bgra = rx_board.receive_bgra_bytes().unwrap().unwrap();
    let luma_dark = luma_of(&dark_bgra);
    println!(
        "[Idle Static FX] board luma darken={luma_dark:.2} (brightness=0.5, gamma=0.6)"
    );
    assert!(
        luma_dark + 10.0 < luma_before,
        "Paused static board Post-FX slider must immediately darken output from owned_capture_rt (before={luma_before:.2}, darken={luma_dark:.2})"
    );

    // Verify lock-free `list_active_senders()` sees all 8 senders cleanly
    let probed = mgr.list_active_senders();
    assert!(probed.len() >= 8);

    mgr.shutdown();
    let _ = std::fs::remove_dir_all(&data_dir);
}

fn write_bgra_png(path: &std::path::Path, w: u32, h: u32, bgra: &[u8]) {
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    fn crc32(data: &[u8]) -> u32 {
        let mut c = 0xFFFF_FFFFu32;
        for &b in data {
            c ^= b as u32;
            for _ in 0..8 {
                c = if (c & 1) != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
            }
        }
        !c
    }
    fn push_chunk(out: &mut Vec<u8>, tag: &[u8; 4], body: &[u8]) {
        out.extend_from_slice(&(body.len() as u32).to_be_bytes());
        out.extend_from_slice(tag);
        out.extend_from_slice(body);
        let mut crc_in = Vec::with_capacity(4 + body.len());
        crc_in.extend_from_slice(tag);
        crc_in.extend_from_slice(body);
        out.extend_from_slice(&crc32(&crc_in).to_be_bytes());
    }

    let mut raw = Vec::with_capacity(((w * 4 + 1) * h) as usize);
    for y in 0..h as usize {
        raw.push(0);
        let row = &bgra[y * (w as usize) * 4..(y + 1) * (w as usize) * 4];
        for px in row.as_chunks::<4>().0 {
            raw.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
        }
    }
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::fast());
    enc.write_all(&raw).unwrap();
    let idat = enc.finish().unwrap();

    let mut png = Vec::new();
    png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    push_chunk(&mut png, b"IHDR", &ihdr);
    push_chunk(&mut png, b"IDAT", &idat);
    push_chunk(&mut png, b"IEND", &[]);
    let _ = std::fs::write(path, png);
}
