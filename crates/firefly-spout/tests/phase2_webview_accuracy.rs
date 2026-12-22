//! Phase 2 Real-Hardware Verification Suite:
//! 1. `phase2_spike_offscreen_webview2_alpha_dpi_and_host_modes`:
//!    Verifies offscreen transparent WebView2 + `CreateFromVisual` + WGC 2-buffer capture,
//!    strict 1.0 DPI physical pixel lock (`innerWidth/innerHeight/devicePixelRatio`),
//!    pure transparent background (`alpha == 0`), and compares `OffscreenCoords` vs `DwmCloaked`.
//! 2. `phase2_multi_engine_effect_pv_accuracy_gate`:
//!    Serves the REAL built `apps/desktop/dist/effect.html` with live `/ws`, `/ws/spectrum`,
//!    and `/api/snapshot` (rich word-level Japanese/Chinese lyrics), captures across ALL 5
//!    rendering engines (Canvas 2D, PixiJS 8, Raw WebGL, Three.js 3D, DOM) and 3 aspect ratios
//!    (16:9 1920x1080, 9:16 1080x1920, 16:10 2560x1600), reads pixels back from Spout2 shared VRAM,
//!    asserts pixel/alpha accuracy, and saves PNGs for visual inspection!
//!
//! Run on Windows with real DX11 GPU + WebView2 Runtime:
//!   cargo test -p firefly-spout --test phase2_webview_accuracy -- --ignored --nocapture

#![cfg(windows)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::{Html, IntoResponse, Json};
use axum::routing::get;
use axum::Router;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use parking_lot::RwLock;
use serde_json::{json, Value};
use tower_http::services::ServeDir;

use firefly_spout::gpu_fx::GpuContext;
use firefly_spout::protocol::SpoutReceiver;
use firefly_spout::types::{FrameCountPolicy, PostFxParams, SpoutAlphaMode};
use firefly_spout::webview_capture::{
    OffscreenHostMode, SharedGpuPipeline, WebViewCaptureHost, WebViewSurfaceSpec,
};

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// Minimal pure-Rust RGBA PNG writer (converting BGRA -> RGBA) using workspace `flate2`.
/// Also optionally composites transparent pixels over a subtle dark checkerboard when
/// `checker_preview = true`? No — writes exact Straight RGBA with full alpha channel so
/// visual viewers display true transparency cleanly!
fn save_bgra_as_png(path: &Path, width: u32, height: u32, bgra: &[u8]) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let stride = (width as usize) * 4;
    let mut raw = Vec::with_capacity((stride + 1) * (height as usize));
    for y in 0..(height as usize) {
        raw.push(0u8); // filter type 0 (None)
        let row = &bgra[y * stride..(y + 1) * stride];
        for px in row.as_chunks::<4>().0 {
            raw.push(px[2]); // R
            raw.push(px[1]); // G
            raw.push(px[0]); // B
            raw.push(px[3]); // A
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
                if (crc & 1) != 0 {
                    crc = (crc >> 1) ^ 0xEDB8_8320;
                } else {
                    crc >>= 1;
                }
            }
        }
        !crc
    }

    fn write_chunk(out: &mut Vec<u8>, tag: &[u8; 4], payload: &[u8]) {
        out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        let start = out.len();
        out.extend_from_slice(tag);
        out.extend_from_slice(payload);
        let crc = crc32(&out[start..]);
        out.extend_from_slice(&crc.to_be_bytes());
    }

    let mut png = Vec::with_capacity(idat.len() + 128);
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(6); // color type RGBA
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace
    write_chunk(&mut png, b"IHDR", &ihdr);
    write_chunk(&mut png, b"IDAT", &idat);
    write_chunk(&mut png, b"IEND", &[]);

    std::fs::write(path, png)?;
    Ok(())
}

fn temp_webview_dir(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!("canto_spout_test_{}_{}", std::process::id(), tag))
}

fn artifact_out_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("CANTO_SPOUT_TEST_OUT_DIR") {
        return PathBuf::from(custom);
    }
    PathBuf::from(
        r"C:\Users\ASUS\.gemini\antigravity\brain\726fe26f-dcbd-43e4-86db-e0a927097151\phase2_pv_checks",
    )
}

#[test]
#[ignore = "Real Windows WebView2 + WGC + DX11 hardware test"]
fn phase2_spike_offscreen_webview2_alpha_dpi_and_host_modes() {
    let rt = tokio::runtime::Runtime::new().unwrap();

    // Serve a transparent 60fps HTML/Canvas page that verifies exact physical pixel lock:
    // Draws bright GREEN in (40..240, 40..160) ONLY if innerWidth==1280, innerHeight==720, dpr==1.0;
    // otherwise draws bright RED!
    let html_page = r#"<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent !important; overflow: hidden; }
  canvas { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
<canvas id="c" width="1280" height="720"></canvas>
<script>
  const c = document.getElementById('c');
  const ctx = c.getContext('2d');
  let frame = 0;
  function tick() {
    frame++;
    ctx.clearRect(0, 0, 1280, 720);
    const dpiOk = (window.innerWidth === 1280 && window.innerHeight === 720 && Math.abs(window.devicePixelRatio - 1.0) < 0.01);
    ctx.fillStyle = dpiOk ? '#00ff00' : '#ff0000';
    ctx.fillRect(40, 40, 200, 120);
    // Smoothly moving semi-transparent cyan bar at 60fps to drive continuous DWM frames
    const x = 320 + Math.round(Math.sin(frame * 0.12) * 180);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.6)';
    ctx.fillRect(x, 300, 240, 80);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
</script>
</body>
</html>"#;

    let (port, _server_handle) = rt.block_on(async {
        let app = Router::new().route(
            "/spike",
            get(move || async move { Html(html_page) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (port, handle)
    });

    let shared_gpu = SharedGpuPipeline::new(None).expect("SharedGpuPipeline");
    let udf = temp_webview_dir("spike");
    let host = WebViewCaptureHost::start(Arc::clone(&shared_gpu), udf.clone())
        .expect("WebViewCaptureHost::start");

    let rx_gpu = GpuContext::new(Some(shared_gpu.gpu.adapter_info().luid)).unwrap();

    for (label, mode) in [
        ("OffscreenCoords", OffscreenHostMode::OffscreenCoords),
        ("DwmCloaked", OffscreenHostMode::DwmCloaked),
    ] {
        let sender_name = format!("CantoSpike_{}_{}", std::process::id(), label);
        let registered = host
            .upsert_surface(WebViewSurfaceSpec {
                channel_id: "spike".into(),
                sender_name: sender_name.clone(),
                url: format!("http://127.0.0.1:{port}/spike"),
                width: 1280,
                height: 720,
                target_fps: 60,
                muted: true,
                test_pattern: false,
                idle_low_power: false,
                post_fx: PostFxParams {
                    alpha_mode: SpoutAlphaMode::Straight,
                    ..PostFxParams::default()
                },
                framecount_policy: FrameCountPolicy::ForceDisabled,
                host_mode: mode,
                publish_spout: true,
                composite_underlay_channel: None,
            })
            .expect("upsert_surface");

        // Wait up to 4.5s for WebView2 to navigate & render >= 30 frames
        let start = Instant::now();
        let mut latest_tel = None;
        while start.elapsed() < Duration::from_secs(4) {
            std::thread::sleep(Duration::from_millis(200));
            let tels = host.telemetry();
            if let Some(t) = tels.into_iter().find(|t| t.channel_id == "spike") {
                latest_tel = Some(t.clone());
                if t.frames_published >= 40 && start.elapsed() >= Duration::from_millis(1600) {
                    break;
                }
            }
        }

        let tel = latest_tel.expect("telemetry present");
        println!(
            "[Spike {label}] frames_published={}, live_fps={:.1}, err={:?}",
            tel.frames_published, tel.fps, tel.last_error
        );

        let mut rx = SpoutReceiver::connect(
            rx_gpu.device().clone(),
            rx_gpu.context().clone(),
            &registered,
            FrameCountPolicy::ForceDisabled,
        )
        .expect("SpoutReceiver connect");
        let bgra = rx.receive_bgra_bytes().unwrap().expect("captured bytes");

        let px = |x: u32, y: u32| -> [u8; 4] {
            let i = ((y * 1280 + x) * 4) as usize;
            [bgra[i], bgra[i + 1], bgra[i + 2], bgra[i + 3]]
        };
        let dpi_box = px(120, 100);
        let bg_empty = px(1100, 600);
        println!(
            "[Spike {label}] dpi_box(120,100)={dpi_box:?} bg_empty(1100,600)={bg_empty:?}"
        );

        let png_path = artifact_out_dir().join(format!("spike_{label}_1280x720.png"));
        let _ = save_bgra_as_png(&png_path, 1280, 720, &bgra);

        // OffscreenCoords is our primary default — assert strict green DPI lock + pure alpha + steady frames!
        if mode == OffscreenHostMode::OffscreenCoords {
            assert!(
                tel.frames_published >= 20,
                "OffscreenCoords must pump >= 20 frames cleanly (got {})",
                tel.frames_published
            );
            assert_eq!(
                bg_empty,
                [0, 0, 0, 0],
                "Empty background pixel must be pure alpha=0 transparent!"
            );
            assert!(
                dpi_box[1] >= 245 && dpi_box[2] <= 10 && dpi_box[3] >= 250,
                "DPI lock failed! Expected GREEN [0,255,0,255] for 1280x720@1.0x, got {dpi_box:?}"
            );
        }
        host.close_surface("spike");
    }

    host.shutdown();
    let _ = std::fs::remove_dir_all(&udf);
}

#[derive(Clone)]
struct MockStageState {
    effect_mode: Arc<RwLock<String>>,
    transparent: Arc<RwLock<bool>>,
    width: Arc<RwLock<u32>>,
    height: Arc<RwLock<u32>>,
    started_at: Instant,
}

impl MockStageState {
    fn build_snapshot(&self) -> Value {
        let mode = self.effect_mode.read().clone();
        let transparent = *self.transparent.read();
        let width = *self.width.read();
        let height = *self.height.read();
        // Loop playback continuously through our 20s rich chorus window so lyrics are ALWAYS active!
        let pos_secs = 94.6 + (self.started_at.elapsed().as_secs_f64() % 11.0);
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
                            { "start": 90.0, "duration": 0.6, "text": "沈む" },
                            { "start": 90.6, "duration": 0.6, "text": "ように" },
                            { "start": 91.2, "duration": 1.0, "text": "溶けて" },
                            { "start": 92.2, "duration": 1.5, "text": "ゆくように" }
                        ]
                    },
                    {
                        "time": 94.0,
                        "end_time": 98.2,
                        "text": "騒がしい日々に笑えない君に",
                        "words": [
                            { "start": 94.0, "duration": 0.35, "text": "騒" },
                            { "start": 94.35, "duration": 0.25, "text": "が" },
                            { "start": 94.60, "duration": 0.25, "text": "し" },
                            { "start": 94.85, "duration": 0.25, "text": "い" },
                            { "start": 95.10, "duration": 0.30, "text": "日" },
                            { "start": 95.40, "duration": 0.30, "text": "々" },
                            { "start": 95.70, "duration": 0.25, "text": "に" },
                            { "start": 95.95, "duration": 0.35, "text": "笑" },
                            { "start": 96.30, "duration": 0.30, "text": "え" },
                            { "start": 96.60, "duration": 0.30, "text": "な" },
                            { "start": 96.90, "duration": 0.30, "text": "い" },
                            { "start": 97.20, "duration": 0.45, "text": "君" },
                            { "start": 97.65, "duration": 0.45, "text": "に" }
                        ],
                        "furigana": [
                            { "text": "騒", "ruby": "さわ" },
                            { "text": "がしい" },
                            { "text": "日々", "ruby": "ひび" },
                            { "text": "に" },
                            { "text": "笑", "ruby": "わら" },
                            { "text": "えない" },
                            { "text": "君", "ruby": "きみ" },
                            { "text": "に" }
                        ]
                    },
                    {
                        "time": 98.4,
                        "end_time": 102.6,
                        "text": "思い付く限り眩しい明日を",
                        "words": [
                            { "start": 98.4, "duration": 0.9, "text": "思い付く" },
                            { "start": 99.3, "duration": 0.8, "text": "限り" },
                            { "start": 100.1, "duration": 1.1, "text": "眩しい" },
                            { "start": 101.2, "duration": 1.2, "text": "明日を" }
                        ]
                    },
                    {
                        "time": 102.8,
                        "end_time": 107.0,
                        "text": "明けない夜に落ちてゆく前に",
                        "words": [
                            { "start": 102.8, "duration": 0.9, "text": "明けない" },
                            { "start": 103.7, "duration": 0.8, "text": "夜に" },
                            { "start": 104.5, "duration": 1.2, "text": "落ちてゆく" },
                            { "start": 105.7, "duration": 1.2, "text": "前に" }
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
            },
            {
                "lang": "roma",
                "lines": [
                    { "time": 90.0, "end_time": 93.8, "text": "shizumu you ni tokete yuku you ni" },
                    { "time": 94.0, "end_time": 98.2, "text": "sawagashii hibi ni waraenai kimi ni" },
                    { "time": 98.4, "end_time": 102.6, "text": "omoitsuku kagiri mabushii asu wo" },
                    { "time": 102.8, "end_time": 107.0, "text": "akenai yoru ni ochite yuku mae ni" }
                ]
            }
        ]);

        json!({
            "status": "playing",
            "now_playing": {
                "item": {
                    "id": format!("phase2-track-{mode}"),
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
                    "requester": { "uid": "1", "name": "歌匣舰长", "is_admin": false, "guard_level": 3 },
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
                "lyric_now": null,
                "lyric_trans": null,
                "lyric_roma": null
            },
            "queue": [],
            "idle_playlist": [],
            "config": {
                "server_port": 29580,
                "lyric_offset_ms": 0,
                "video_playback_rate": 1.0,
                "overlay": {
                    "effect": {
                        "mode": mode,
                        "transparent": transparent,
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
                        "show_now_playing_card": true,
                        "width": width,
                        "height": height,
                        "mode_tunings": {}
                    }
                }
            }
        })
    }
}

async fn ws_stage_handler(
    ws: WebSocketUpgrade,
    State(st): State<MockStageState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_stage_ws(socket, st))
}

async fn handle_stage_ws(mut socket: WebSocket, st: MockStageState) {
    let init = json!({ "event": "snapshot", "data": st.build_snapshot() });
    if socket
        .send(Message::Text(init.to_string().into()))
        .await
        .is_err()
    {
        return;
    }
    let mut ticker = tokio::time::interval(Duration::from_millis(250));
    loop {
        ticker.tick().await;
        let snap = st.build_snapshot();
        let pos = snap["now_playing"]["position_secs"].as_f64().unwrap_or(95.0);
        let tick_ev = json!({
            "event": "progress_tick",
            "data": {
                "position_secs": pos,
                "duration_secs": 261.0,
                "position_at_ms": now_epoch_ms()
            }
        });
        if socket
            .send(Message::Text(tick_ev.to_string().into()))
            .await
            .is_err()
        {
            break;
        }
    }
}

async fn ws_spectrum_handler(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(handle_spectrum_ws)
}

async fn handle_spectrum_ws(mut socket: WebSocket) {
    let mut ticker = tokio::time::interval(Duration::from_millis(16));
    let start = Instant::now();
    let mut seq = 0u64;
    loop {
        ticker.tick().await;
        let t = start.elapsed().as_secs_f64();
        let phase = (t * 2.15) % 1.0;
        let pulse = (1.0 - phase * 3.2).max(0.0).powi(2);
        seq += 1;
        let bands: Vec<u8> = (0..32)
            .map(|i| {
                let w = ((t * 4.0 + (i as f64) * 0.25).sin() * 0.5 + 0.5) * pulse;
                ((0.2 + 0.75 * w) * 255.0).round().clamp(0.0, 255.0) as u8
            })
            .collect();
        let frame = json!({
            "active": true,
            "rms": ((0.3 + 0.55 * pulse) * 255.0) as u8,
            "bass": ((0.25 + 0.7 * pulse) * 255.0) as u8,
            "low_mid": 120,
            "mid": 135,
            "vocal": 150,
            "treble": 110,
            "beat_pulse": (pulse * 255.0) as u8,
            "downbeat_pulse": (pulse * 220.0) as u8,
            "beat_seq": (t * 2.15) as u64,
            "downbeat_seq": ((t * 2.15) as u64) / 4,
            "vocal_onset_seq": seq / 20,
            "bands": bands
        });
        if socket
            .send(Message::Text(frame.to_string().into()))
            .await
            .is_err()
        {
            break;
        }
    }
}

#[test]
#[ignore = "Real Windows 5-Engine Effect PV Spout2 accuracy & PNG visual gate"]
fn phase2_multi_engine_effect_pv_accuracy_gate() {
    let dist_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../apps/desktop/dist");
    assert!(
        dist_dir.join("effect.html").is_file(),
        "apps/desktop/dist/effect.html missing — run `pnpm build` in apps/desktop first"
    );

    let mock_state = MockStageState {
        effect_mode: Arc::new(RwLock::new("fume".into())),
        transparent: Arc::new(RwLock::new(true)),
        width: Arc::new(RwLock::new(1920)),
        height: Arc::new(RwLock::new(1080)),
        started_at: Instant::now(),
    };

    let rt = tokio::runtime::Runtime::new().unwrap();
    let srv_state = mock_state.clone();
    let srv_dist = dist_dir.clone();
    let (port, _server_handle) = rt.block_on(async move {
        let app = Router::new()
            .route(
                "/api/snapshot",
                get(|State(st): State<MockStageState>| async move { Json(st.build_snapshot()) }),
            )
            .route(
                "/api/effect-mods",
                get(|| async { Json(json!({ "mods": [] })) }),
            )
            .route("/ws", get(ws_stage_handler))
            .route("/ws/spectrum", get(ws_spectrum_handler))
            .fallback_service(ServeDir::new(srv_dist))
            .with_state(srv_state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (port, handle)
    });

    let shared_gpu = SharedGpuPipeline::new(None).expect("SharedGpuPipeline");
    let udf = temp_webview_dir("pv_gate");
    let host = WebViewCaptureHost::start(Arc::clone(&shared_gpu), udf.clone())
        .expect("WebViewCaptureHost::start");
    let rx_gpu = GpuContext::new(Some(shared_gpu.gpu.adapter_info().luid)).unwrap();

    // 5 rendering engines x 3 aspect ratios (16:9 1080p, 9:16 1080x1920, 16:10 2560x1600)!
    let cases: &[(&str, &str, u32, u32, bool)] = &[
        ("Canvas2D", "fume", 1920, 1080, true),
        ("PixiJS8", "sonnet", 1920, 1080, true),
        ("PixiJS8-Portrait", "hanabi", 1080, 1920, true),
        ("WebGL", "nebbia", 1920, 1080, false),
        ("Three3D-16x10", "diorama", 2560, 1600, false),
        ("Three3D", "machi", 1920, 1080, false),
        ("DOM", "classic", 1920, 1080, true),
        ("DOM-Portrait", "partita", 1080, 1920, true),
    ];

    let sender_name = format!("CantoPVGate_{}", std::process::id());
    let mut rx_opt: Option<SpoutReceiver> = None;
    let out_dir = artifact_out_dir();

    for (idx, &(engine_tag, mode, w, h, transparent)) in cases.iter().enumerate() {
        *mock_state.effect_mode.write() = mode.to_string();
        *mock_state.transparent.write() = transparent;
        *mock_state.width.write() = w;
        *mock_state.height.write() = h;

        // Unique query nonce forces clean fresh navigation so each mode mounts cleanly from scratch
        let url = format!("http://127.0.0.1:{port}/effect.html?spout=1&case={idx}_{mode}");
        let registered = host
            .upsert_surface(WebViewSurfaceSpec {
                channel_id: "effect".into(),
                sender_name: sender_name.clone(),
                url,
                width: w,
                height: h,
                target_fps: 60,
                muted: true,
                test_pattern: false,
                idle_low_power: false,
                post_fx: PostFxParams {
                    alpha_mode: SpoutAlphaMode::Straight,
                    ..PostFxParams::default()
                },
                framecount_policy: FrameCountPolicy::ForceDisabled,
                host_mode: OffscreenHostMode::OffscreenCoords,
                publish_spout: true,
                composite_underlay_channel: None,
            })
            .expect("upsert effect surface");

        // Allow shader compilation (Three.js/PixiJS/WebGL2 KHR_parallel_shader_compile) + WebSocket lyrics sync.
        // Poll Spout receiver until stage content is drawn (or timeout), then wait a short extra beat so animation settles.
        let min_settle = if engine_tag.starts_with("Three")
            || engine_tag.starts_with("Pixi")
            || engine_tag.starts_with("WebGL")
        {
            Duration::from_millis(2600)
        } else {
            Duration::from_millis(1800)
        };
        let max_wait = Duration::from_secs(10);
        let case_start = Instant::now();
        std::thread::sleep(min_settle);

        let rx = match rx_opt.as_mut() {
            Some(existing) => {
                let _ = existing.refresh_if_resized();
                existing
            }
            None => {
                let created = SpoutReceiver::connect(
                    rx_gpu.device().clone(),
                    rx_gpu.context().clone(),
                    &registered,
                    FrameCountPolicy::ForceDisabled,
                )
                .expect("SpoutReceiver connect");
                rx_opt.insert(created)
            }
        };

        assert_eq!(rx.dimensions(), (w, h), "dimensions mismatch on {mode}");
        let total_px = (w as usize) * (h as usize);
        let (bgra, vis_pct, trans_pct, rgb_pct, stage_pct) = loop {
            let _ = rx.refresh_if_resized();
            let frame = rx
                .receive_bgra_bytes()
                .expect("receive_bgra_bytes")
                .expect("frame present");

            let mut visible_px = 0usize;
            let mut transparent_px = 0usize;
            let mut non_black_rgb_px = 0usize;
            let mut stage_non_black_px = 0usize;
            for y in 0..h {
                for x in 0..w {
                    let i = ((y * w + x) * 4) as usize;
                    let b = frame[i];
                    let g = frame[i + 1];
                    let r = frame[i + 2];
                    let a = frame[i + 3];
                    if a == 0 {
                        transparent_px += 1;
                    } else if a >= 16 {
                        visible_px += 1;
                        if b > 10 || g > 10 || r > 10 {
                            non_black_rgb_px += 1;
                            // Exclude top-left NowPlaying corner card (<= 380x130) so lyrics/effects
                            // in the actual stage area must genuinely be rendered!
                            if x >= 380 || y >= 130 {
                                stage_non_black_px += 1;
                            }
                        }
                    }
                }
            }
            let vis_pct = (visible_px as f64 / total_px as f64) * 100.0;
            let trans_pct = (transparent_px as f64 / total_px as f64) * 100.0;
            let rgb_pct = (non_black_rgb_px as f64 / total_px as f64) * 100.0;
            let stage_pct = (stage_non_black_px as f64 / total_px as f64) * 100.0;

            if stage_pct >= 0.40 || case_start.elapsed() >= max_wait {
                break (frame, vis_pct, trans_pct, rgb_pct, stage_pct);
            }
            std::thread::sleep(Duration::from_millis(350));
        };

        let tel = host
            .telemetry()
            .into_iter()
            .find(|t| t.channel_id == "effect");
        println!(
            "[PV Gate {engine_tag:<16} | {mode:<8} | {w}x{h} | trans={transparent}] visible={vis_pct:.2}% non_black={rgb_pct:.2}% stage={stage_pct:.2}% alpha0={trans_pct:.2}% fps={:.1} frames={}",
            tel.as_ref().map(|t| t.fps).unwrap_or(0.0),
            tel.as_ref().map(|t| t.frames_published).unwrap_or(0),
        );

        let png_path = out_dir.join(format!("{mode}_{w}x{h}.png"));
        save_bgra_as_png(&png_path, w, h, &bgra).expect("save PNG");

        assert!(
            stage_pct >= 0.30,
            "[{engine_tag}/{mode}] stage lyrics/effects look missing! stage_non_black={stage_pct:.2}% (total={rgb_pct:.2}%)"
        );
        if transparent {
            assert!(
                trans_pct >= 20.0,
                "[{engine_tag}/{mode}] transparent mode lost alpha transparency! alpha0={trans_pct:.2}%"
            );
        }
    }

    host.shutdown();
    let _ = std::fs::remove_dir_all(&udf);
}
