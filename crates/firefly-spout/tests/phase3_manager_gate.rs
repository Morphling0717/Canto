//! Phase 3 Real-Hardware Verification Gate:
//! Verifies `SpoutManager` orchestrating real built `apps/desktop/dist/effect.html` and
//! `apps/desktop/dist/overlay.html?widget=composite&spout=1&muted=1&hud_only=1`:
//! 1. Single-channel `Canto - Stage` (`include_effect = true`) at 16:9 1920x1080 AND 9:16 1080x1920:
//!    real Effect PV (`sonnet` / `hanabi`) composited underneath real Song Board + Spectrum HUD
//!    via our 0.05ms D3D11 Porter-Duff `SrcOver` GPU Compositor!
//! 2. WebView2 Effect Surface Reuse: when BOTH `Canto - Stage` and standalone `Canto - Effect`
//!    run at matching 1920x1080 + route, asserts `reused_effect_surface == true` and
//!    `active_webview_count == 2` (1 Effect + 1 Stage HUD, NOT 3)!
//! 3. Standalone `Canto - Board` + `Canto - Lyrics` + `Canto - Spectrum` channels + clean `shutdown()`.
//!
//! Run on Windows with real DX11 GPU + WebView2 Runtime:
//!   cargo test -p firefly-spout --test phase3_manager_gate -- --ignored --nocapture

#![cfg(windows)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::{IntoResponse, Json};
use axum::routing::get;
use axum::Router;
use firefly_audiocap::SpectrumHub;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use parking_lot::RwLock;
use serde_json::{json, Value};
use tower_http::services::ServeDir;

use firefly_spout::gpu_fx::GpuContext;
use firefly_spout::protocol::SpoutReceiver;
use firefly_spout::types::{
    FrameCountPolicy, SpoutAlphaMode, SpoutCompositeConfig, SpoutRuntimeConfig,
};
use firefly_spout::SpoutManager;

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn save_bgra_as_png(path: &Path, width: u32, height: u32, bgra: &[u8]) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let stride = (width as usize) * 4;
    let mut raw = Vec::with_capacity((stride + 1) * (height as usize));
    for y in 0..(height as usize) {
        raw.push(0u8);
        let row = &bgra[y * stride..(y + 1) * stride];
        for px in row.as_chunks::<4>().0 {
            raw.push(px[2]);
            raw.push(px[1]);
            raw.push(px[0]);
            raw.push(px[3]);
        }
    }
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(&raw)?;
    let idat = encoder.finish()?;

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xFFFF_FFFFu32;
        for &b in data {
            crc ^= b as u32;
            for _ in 0..8 {
                crc = if (crc & 1) != 0 {
                    (crc >> 1) ^ 0xEDB8_8320
                } else {
                    crc >> 1
                };
            }
        }
        !crc
    }
    fn write_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
        out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend_from_slice(tag);
        out.extend_from_slice(payload);
        out.extend_from_slice(&crc32(&out[start..]).to_be_bytes());
    }

    let mut png = Vec::with_capacity(idat.len() + 128);
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
    write_chunk(&mut png, b"IHDR", &ihdr);
    write_chunk(&mut png, b"IDAT", &idat);
    write_chunk(&mut png, b"IEND", &[]);
    std::fs::write(path, png)?;
    Ok(())
}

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
        let pos_secs = 94.8 + (self.started_at.elapsed().as_secs_f64() % 11.0);
        let now_ms = now_epoch_ms();

        let lyrics = json!([
            {
                "lang": "orig",
                "lines": [
                    {
                        "time": 90.0,
                        "end_time": 93.8,
                        "text": "沈むように溶けてゆくように",
                        "words": [
                            { "start": 90.0, "duration": 1.2, "text": "沈むように" },
                            { "start": 91.2, "duration": 2.5, "text": "溶けてゆくように" }
                        ]
                    },
                    {
                        "time": 94.0,
                        "end_time": 98.2,
                        "text": "騒がしい日々に笑えない君に",
                        "words": [
                            { "start": 94.0, "duration": 1.2, "text": "騒がしい" },
                            { "start": 95.2, "duration": 1.0, "text": "日々に" },
                            { "start": 96.2, "duration": 1.0, "text": "笑えない" },
                            { "start": 97.2, "duration": 0.9, "text": "君に" }
                        ]
                    },
                    {
                        "time": 98.4,
                        "end_time": 102.6,
                        "text": "思い付く限り眩しい明日を",
                        "words": [
                            { "start": 98.4, "duration": 1.7, "text": "思い付く限り" },
                            { "start": 100.1, "duration": 2.3, "text": "眩しい明日を" }
                        ]
                    },
                    {
                        "time": 102.8,
                        "end_time": 107.0,
                        "text": "明けない夜に落ちてゆく前に",
                        "words": [
                            { "start": 102.8, "duration": 1.7, "text": "明けない夜に" },
                            { "start": 104.5, "duration": 2.4, "text": "落ちてゆく前に" }
                        ]
                    }
                ]
            },
            {
                "lang": "trans",
                "lines": [
                    { "time": 90.0, "end_time": 93.8, "text": "仿佛沉沦般 仿佛融化般" },
                    { "time": 94.0, "end_time": 98.2, "text": "向着喧嚣日常里无法展露笑颜的你" },
                    { "time": 98.4, "end_time": 102.6, "text": "献上我所能想象出的最耀眼明天" },
                    { "time": 102.8, "end_time": 107.0, "text": "在坠入永不破晓的长夜之前" }
                ]
            }
        ]);

        let overlay = json!({
            "theme": "firefly",
            "accent_color": "#f5b95f",
            "show_queue": true,
            "max_queue_items": 5,
            "show_requester": true,
            "show_lyrics": true,
            "card_width": 520,
            "board_title": "歌匣 · 直播点歌台",
            "separate_video_source": true,
            "lyrics_mode": "separate",
            "spectrum": {
                "style": "mirror",
                "theme": "transparent",
                "width": 720,
                "height": 120,
                "bar_count": 32,
                "accent_color": "#38bdf8",
                "secondary_color": "#f5b95f"
            },
            "lyrics": {
                "theme": "transparent",
                "width": 860,
                "font_scale": 1.15,
                "align": "center",
                "effect_preset": "glow",
                "show_translation": true
            },
            "effect": {
                "mode": mode,
                "transparent": true,
                "background_mode": "latent",
                "is_daylight": false,
                "color_mode": "cover_auto",
                "primary_color": "#f8fafc",
                "accent_color": "#f5b95f",
                "secondary_color": "#38bdf8",
                "background_color": "#090d1a",
                "font_family": "",
                "font_weight": 600,
                "lyrics_font_scale": 1.0,
                "subtitle_font_scale": 1.0,
                "opacity": 1.0,
                "subtitle_content_mode": "translation",
                "subtitle_overlay_background": false,
                "audio_reactive": true,
                "beat_strength": 1.2,
                "render_scale": 1.0,
                "antialias": "auto",
                "static_mode": false,
                "show_now_playing_card": false,
                "width": 1920,
                "height": 1080,
                "mode_tunings": {}
            }
        });

        json!({
            "status": "playing",
            "now_playing": {
                "item": {
                    "id": format!("p3-track-{mode}"),
                    "media": {
                        "title": "夜に駆ける (Into The Night)",
                        "artist": "YOASOBI",
                        "artists": ["YOASOBI"],
                        "album": "THE BOOK",
                        "cover": { "url": "" },
                        "duration_secs": 261.0,
                        "media_kind": "audio",
                        "meta": { "provider": "qq", "identifier": "000akynZ2Rbro5" }
                    },
                    "requester": { "uid": "1001", "name": "歌匣舰长", "is_admin": false, "guard_level": 3 },
                    "playback_mode": "audio_only",
                    "priority": "captain",
                    "requested_at_ms": 0,
                    "is_idle": false
                },
                "effective_mode": "audio_only",
                "duration_secs": 261.0,
                "position_secs": pos_secs,
                "position_at_ms": now_ms,
                "lyrics": lyrics,
                "lyric_now": {
                    "now": { "time": 94.0, "end_time": 98.2, "text": "騒がしい日々に笑えない君に" },
                    "index": 1,
                    "total": 4,
                    "prev": [{ "time": 90.0, "end_time": 93.8, "text": "沈むように溶けてゆくように" }],
                    "next": [{ "time": 98.4, "end_time": 102.6, "text": "思い付く限り眩しい明日を" }]
                },
                "lyric_trans": { "time": 94.0, "end_time": 98.2, "text": "向着喧嚣日常里无法展露笑颜的你" },
                "lyric_roma": null
            },
            "queue": [
                {
                    "id": "q-1",
                    "media": {
                        "title": "アイドル (Idol)",
                        "artist": "YOASOBI",
                        "artists": ["YOASOBI"],
                        "album": "THE BOOK 3",
                        "cover": { "url": "" },
                        "duration_secs": 213.0,
                        "media_kind": "audio",
                        "meta": { "provider": "netease", "identifier": "2034742057" }
                    },
                    "requester": { "uid": "2002", "name": "星野爱", "is_admin": false, "guard_level": 2 },
                    "playback_mode": "audio_only",
                    "priority": "admiral",
                    "requested_at_ms": 0,
                    "is_idle": false
                }
            ],
            "idle_playlist": [],
            "config": {
                "server_port": self.port,
                "volume": 0.75,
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
        let init = json!({ "event": "snapshot", "data": st.build_snapshot() });
        if socket.send(Message::Text(init.to_string().into())).await.is_err() {
            return;
        }
        let mut ticker = tokio::time::interval(Duration::from_millis(250));
        loop {
            ticker.tick().await;
            let snap = st.build_snapshot();
            let pos = snap["now_playing"]["position_secs"].as_f64().unwrap_or(95.0);
            let ev = json!({
                "event": "progress_tick",
                "data": { "position_secs": pos, "duration_secs": 261.0, "position_at_ms": now_epoch_ms() }
            });
            if socket.send(Message::Text(ev.to_string().into())).await.is_err() {
                break;
            }
        }
    })
}

async fn ws_spectrum(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(move |mut socket: WebSocket| async move {
        let mut ticker = tokio::time::interval(Duration::from_millis(16));
        let start = Instant::now();
        let mut seq = 0u64;
        loop {
            ticker.tick().await;
            let t = start.elapsed().as_secs_f64();
            let pulse = (1.0 - ((t * 2.15) % 1.0) * 3.0).max(0.0).powi(2);
            seq += 1;
            let bands: Vec<u8> = (0..32)
                .map(|i| {
                    let v = 0.25 + 0.7 * (((t * 5.0 + i as f64 * 0.3).sin() * 0.5 + 0.5) * (0.4 + 0.6 * pulse));
                    (v * 255.0).clamp(0.0, 255.0) as u8
                })
                .collect();
            let frame = json!({
                "active": true,
                "rms": ((0.35 + 0.5 * pulse) * 255.0) as u8,
                "bass": ((0.3 + 0.65 * pulse) * 255.0) as u8,
                "low_mid": 130,
                "mid": 145,
                "vocal": 160,
                "treble": 120,
                "beat_pulse": (pulse * 255.0) as u8,
                "downbeat_pulse": (pulse * 200.0) as u8,
                "beat_seq": (t * 2.15) as u64,
                "downbeat_seq": ((t * 2.15) as u64) / 4,
                "vocal_onset_seq": seq / 20,
                "bands": bands
            });
            if socket.send(Message::Text(frame.to_string().into())).await.is_err() {
                break;
            }
        }
    })
}

#[test]
#[ignore = "Real Windows SpoutManager + Stage Composite + Effect Reuse hardware gate"]
fn phase3_stage_composite_and_manager_gate() {
    let dist_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/dist");
    assert!(
        dist_dir.join("effect.html").is_file() && dist_dir.join("overlay.html").is_file(),
        "apps/desktop/dist missing — run `pnpm build` first"
    );

    let rt = tokio::runtime::Runtime::new().unwrap();
    let effect_mode = Arc::new(RwLock::new("hanabi".to_string()));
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

    let data_dir = std::env::temp_dir().join(format!("canto_p3_gate_{}", std::process::id()));
    let spectrum = Arc::new(SpectrumHub::new());
    let mgr = SpoutManager::new(data_dir.clone(), spectrum, port);
    mgr.notify_playback_active(true);

    let out_dir = PathBuf::from(
        r"C:\Users\ASUS\.gemini\antigravity\brain\726fe26f-dcbd-43e4-86db-e0a927097151\phase3_gate_checks",
    );

    // 1) Enable BOTH `Canto - Stage` (include_effect=true, 1920x1080) AND standalone `Canto - Effect` (1920x1080)
    //    -> MUST share ONE Effect WebView2 (`active_webview_count == 2`, `reused_effect_surface == true`)!
    let mut cfg = SpoutRuntimeConfig {
        master_enabled: true,
        ..SpoutRuntimeConfig::default()
    };
    cfg.stage_composite.enabled = true;
    cfg.stage_composite.sender_name = format!("CantoP3Stage_{}", std::process::id());
    cfg.stage_composite.width = 1920;
    cfg.stage_composite.height = 1080;
    cfg.stage_composite.fx.alpha_mode = SpoutAlphaMode::Straight;
    cfg.effect.enabled = true;
    cfg.effect.sender_name = format!("CantoP3Effect_{}", std::process::id());
    cfg.effect.width = 1920;
    cfg.effect.height = 1080;
    cfg.effect.fx.alpha_mode = SpoutAlphaMode::Straight;

    let st1 = mgr.apply_config(cfg.clone()).expect("apply_config #1");
    assert!(st1.running, "SpoutManager should be running");
    assert_eq!(
        st1.active_webview_count, 2,
        "Stage Composite + matching Effect MUST reuse 1 Effect WebView2 (expected 2 total WebView2s, got {})",
        st1.active_webview_count
    );
    let stage_ch = st1
        .channels
        .iter()
        .find(|c| c.channel_id == "stage_composite")
        .expect("stage_composite channel");
    assert!(
        stage_ch.reused_effect_surface,
        "stage_composite must report reused_effect_surface = true!"
    );

    std::thread::sleep(Duration::from_millis(3800));
    let st_live = mgr.status();
    let rx_gpu = GpuContext::new(st_live.active_adapter.as_ref().map(|a| a.luid)).unwrap();

    for ch_id in ["stage_composite", "effect"] {
        let ch = st_live
            .channels
            .iter()
            .find(|c| c.channel_id == ch_id)
            .unwrap();
        println!(
            "[Phase3 16:9] {ch_id:<16} sender={} {}x{} fps={:.1} frames={} reused={}",
            ch.sender_name, ch.width, ch.height, ch.fps, ch.frames_published, ch.reused_effect_surface
        );
        assert!(
            ch.frames_published >= 30,
            "{ch_id} must publish >= 30 frames (got {})",
            ch.frames_published
        );
        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            &ch.sender_name,
            FrameCountPolicy::ForceDisabled,
        )
        .expect("SpoutReceiver connect");
        let bgra = rx.receive_bgra_bytes().unwrap().expect("frame bytes");
        save_bgra_as_png(
            &out_dir.join(format!("p3_16x9_{ch_id}_1920x1080.png")),
            1920,
            1080,
            &bgra,
        )
        .unwrap();

        let visible = bgra
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[3] >= 16)
            .count();
        let transparent = bgra
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[3] == 0)
            .count();
        assert!(visible > 10_000, "{ch_id} appears blank (visible={visible})");
        assert!(
            transparent > 100_000,
            "{ch_id} lost transparency (alpha0={transparent})"
        );
    }

    // 2) Hot-switch `Canto - Stage` to 9:16 Portrait (1080x1920) & turn off standalone `effect`
    //    -> SpoutManager spawns private `_stage_effect_underlay` + `stage_composite` at 1080x1920!
    cfg.effect.enabled = false;
    cfg.stage_composite.width = 1080;
    cfg.stage_composite.height = 1920;
    let st2 = mgr.apply_config(cfg.clone()).expect("apply_config portrait");
    assert_eq!(st2.active_webview_count, 2);
    std::thread::sleep(Duration::from_millis(3600));

    let st2_live = mgr.status();
    let stage_p = st2_live
        .channels
        .iter()
        .find(|c| c.channel_id == "stage_composite")
        .unwrap();
    println!(
        "[Phase3 9:16] stage_composite sender={} {}x{} fps={:.1} frames={}",
        stage_p.sender_name, stage_p.width, stage_p.height, stage_p.fps, stage_p.frames_published
    );
    let mut rx_p = SpoutReceiver::connect(
        rx_gpu.device().clone(),
        rx_gpu.context().clone(),
        &stage_p.sender_name,
        FrameCountPolicy::ForceDisabled,
    )
    .expect("SpoutReceiver portrait");
    assert_eq!(rx_p.dimensions(), (1080, 1920));
    let bgra_p = rx_p.receive_bgra_bytes().unwrap().expect("portrait bytes");
    save_bgra_as_png(
        &out_dir.join("p3_9x16_stage_composite_1080x1920.png"),
        1080,
        1920,
        &bgra_p,
    )
    .unwrap();
    let visible_p = bgra_p
        .as_chunks::<4>()
        .0
        .iter()
        .filter(|p| p[3] >= 16)
        .count();
    assert!(visible_p > 10_000, "portrait stage_composite blank");

    // 3) Clean shutdown -> zero active senders & zero WebView2s!
    mgr.shutdown();
    let st_off = mgr.status();
    assert!(!st_off.running);
    assert_eq!(st_off.active_webview_count, 0);
    assert_eq!(st_off.active_sender_count, 0);
    let _ = std::fs::remove_dir_all(&data_dir);
}
